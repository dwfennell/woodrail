// Every `woodrail.…` path the e2e suites use (scripts/e2e, tools/e2e) is declared by the debug handle's type
// (src/debug/debug-handle.ts, `DebugHandle`): `npm run check:handle`, and part of `npm run e2e:affected -- --check`.
//
// Each path (`window.woodrail.interaction.openDepotId`, `woodrail.hud.tray`) is written as a property access on a
// `DebugHandle` into a file of its own, and tsc checks that file against the game's sources: a member that isn't there
// (renamed, moved, never set) is an error, named with the script and line that uses it. (Bracket access, so a private
// member a suite reads still counts as declared; `!`, so a nullable member's members can be named; a union's kinds'
// members all count.) A path is read up to its first call or index: `woodrail.progress().coins` checks `progress`.
// A name that holds the handle or a path on it is followed too (`const w = window.woodrail; w.hud`, `const it =
// w.interaction; it.blockMessage(r)`, `const { interaction } = window.woodrail`): its uses in its scope count as the
// paths they name (`aliasPaths`). Not seen: a name set from a call or an index (`const s = w.debugState()`), passed to a
// function, or set again after.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const DIRS = ["scripts/e2e", "tools/e2e"];
/**
 * Paths the suites use that the game has never had (each called or read with `?.`, so it's a no-op or undefined there):
 * found when this check was added (2026-12-10). Listed so they stay seen; one put right comes off the list. A new path
 * that isn't declared fails, whatever it is.
 */
export const NEVER_THERE = new Map([]);

/** A path on the handle, in code (not a storage key in a string: `"woodrail.helpSeen"`). */
const PATH = /(?<!["'`\w$-])woodrail\??\.([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)/g;

/**
 * The source with its comments, strings' text and regex literals blanked to spaces (newlines kept, so a position's line
 * is the source's), leaving the code: a template's `${…}` stays code.
 */
export function blank(src) {
  const out = src.split("");
  const n = src.length;
  const wipe = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = " "; };
  const templates = []; // braces open inside each template's ${…}
  const KEYWORDS = /(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await|instanceof)$/;
  let last = ""; // the last code char that isn't space, to tell a regex from a division
  let i = 0;
  const template = () => {
    // From just after a ` or a }: to the closing ` (true) or a ${ (false, the template's code goes on).
    const a = i;
    while (i < n) {
      if (src[i] === "\\") { i += 2; continue; }
      if (src[i] === "`") { wipe(a, i); i++; last = "`"; return; }
      if (src[i] === "$" && src[i + 1] === "{") { wipe(a, i); i += 2; templates.push(0); last = "{"; return; }
      i++;
    }
    wipe(a, n);
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") { const e = src.indexOf("\n", i); const end = e < 0 ? n : e; wipe(i, end); i = end; continue; }
    if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); const end = e < 0 ? n : e + 2; wipe(i, end); i = end; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      wipe(i + 1, j); i = j + 1; last = c; continue;
    }
    if (c === "`") { i++; template(); continue; }
    if (templates.length && c === "{") { templates[templates.length - 1]++; }
    if (templates.length && c === "}") {
      if (templates[templates.length - 1] === 0) { templates.pop(); i++; template(); continue; }
      templates[templates.length - 1]--;
    }
    if (c === "/" && !/[\w$)\]}`"']/.test(last) || (c === "/" && /[\w$]/.test(last) && KEYWORDS.test(src.slice(Math.max(0, i - 12), i).trimEnd()))) {
      // A regex literal, if it closes on its line (outside a [class]); else it was a division after all.
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== "\n" && (inClass || src[j] !== "/")) {
        if (src[j] === "\\") j++;
        else if (src[j] === "[") inClass = true;
        else if (src[j] === "]") inClass = false;
        j++;
      }
      if (src[j] === "/") { wipe(i + 1, j); i = j + 1; while (/[a-z]/.test(src[i] ?? "")) i++; last = "/"; continue; }
    }
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out.join("");
}

const ID = "[A-Za-z_$][\\w$]*";
/** `.a.b?.c`, after a name: the members it reads, up to a call or an index. */
const MEMBERS = `(?:\\s*\\??\\.\\s*${ID})*`;

/**
 * The paths on the handle a file reads through a name that holds it or a path on it: [{ path, line, as }], `as` the
 * name and members as written. A `const|let|var` set to `window.woodrail`, `woodrail` or such a name, then members
 * (`const it = w.interaction;`) or destructured from it (`const { interaction: it, hud } = window.woodrail`), holds one
 * in its block from there on; its uses there (`it.blockMessage(r)`) are paths, unless a name of its own is bound nearer
 * (a declaration in a block within, or a function's parameter: `(it) => it.x`, which hides it, so it's never a false
 * path). Lexical, not run: the block a declaration is in is its scope, and a name set again after (`w = …`) isn't one.
 */
export function aliasPaths(src) {
  const code = blank(src);
  const n = code.length;
  const uses = [];
  // The innermost bracket ( [ { around each position, and each opener's closer.
  const outer = new Int32Array(n + 1).fill(-1);
  const close = new Map();
  const stack = [];
  for (let i = 0; i < n; i++) {
    outer[i] = stack.length ? stack[stack.length - 1] : -1;
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") stack.push(i);
    else if ((c === ")" || c === "]" || c === "}") && stack.length) close.set(stack.pop(), i);
  }
  outer[n] = -1;
  const end = (open) => (open < 0 ? n : (close.get(open) ?? n));
  /** The block (or the file, -1) a declaration at `i` is scoped to: the innermost { } around it. */
  const block = (i) => { let o = outer[i]; while (o >= 0 && code[o] !== "{") o = outer[o]; return o; };
  const lineStarts = [0];
  for (let i = 0; i < n; i++) if (src[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (i) => { let lo = 0; let hi = lineStarts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (lineStarts[m] <= i) lo = m; else hi = m - 1; } return lo + 1; };

  // Every binding of a name: { from, to, depth (its scope's start: nearer is later), path (a handle path, or null) }.
  const binds = new Map();
  const bind = (name, b) => { if (!binds.has(name)) binds.set(name, []); binds.get(name).push(b); };
  const scopeOf = (i) => { const o = block(i); return { from: i, to: end(o), depth: o }; };
  /** The binding of `name` seen at `i`: the one with the nearest scope, then the latest. */
  const seen = (name, i) => {
    let best = null;
    for (const b of binds.get(name) ?? []) if (b.from <= i && i < b.to && (!best || b.depth > best.depth || (b.depth === best.depth && b.from > best.from))) best = b;
    return best;
  };

  // Parameters (each hides a name for its function): `(a, { b }, c = d) =>`, `a =>`, `function f(a)`, `catch (e)`.
  // (Every name in the list counts, a default's too: more hidden is never a false path.)
  const params = (open, bodyFrom) => {
    const close_ = end(open);
    let to;
    let k = bodyFrom;
    while (k < n && /\s/.test(code[k])) k++;
    if (code[k] === "{") to = end(k);
    else to = end(outer[open]); // an expression body: to the end of what it's in
    for (const m of code.slice(open + 1, close_).matchAll(new RegExp(ID, "g"))) bind(m[0], { from: open, to, depth: k, path: null });
  };
  for (const m of code.matchAll(/=>/g)) {
    let j = m.index - 1;
    while (j >= 0 && /\s/.test(code[j])) j--;
    if (code[j] === ")") {
      // (Its opener is the innermost bracket around it.)
      const o = outer[j];
      if (o >= 0 && code[o] === "(") params(o, m.index + 2);
    } else {
      const w = /([A-Za-z_$][\w$]*)$/.exec(code.slice(Math.max(0, j - 63), j + 1));
      if (w) {
        let k = m.index + 2;
        while (k < n && /\s/.test(code[k])) k++;
        bind(w[1], { from: j - w[1].length + 1, to: code[k] === "{" ? end(k) : end(outer[j]), depth: k, path: null });
      }
    }
  }
  for (const m of code.matchAll(new RegExp(`\\b(?:function\\s*\\*?\\s*(?:${ID})?\\s*|catch\\s*)\\(`, "g"))) {
    const o = m.index + m[0].length - 1;
    params(o, end(o) + 1);
  }

  // Declarations, in order (a name set from another must see that one's path).
  const DECL = new RegExp(`\\b(const|let|var)\\s+(${ID}|\\{[^{}]*\\}|\\[[^\\[\\]]*\\])\\s*(=?)`, "g");
  const RHS = new RegExp(`^\\s*(${ID})(${MEMBERS})`);
  for (const m of code.matchAll(DECL)) {
    const [, kind, target, eq] = m;
    const at = m.index;
    let base = null;
    if (eq) {
      const r = RHS.exec(code.slice(at + m[0].length, at + m[0].length + 400));
      if (r) {
        const after = code.slice(at + m[0].length + r[0].length).match(/^[ \t]*(\S|\n\s*\S)?/)[1] ?? ";";
        // A whole value: ends at ; , ) } or a line that starts a new statement (not .x, (…), [i], ?, an operator).
        const whole = /^[;,)}]$/.test(after) || (after.startsWith("\n") && !/[.([?:+\-*/%&|^<>=!,`]/.test(after.trim()));
        const members = r[2].replace(/\s/g, "").replace(/\?\./g, ".").slice(1);
        const before = at + m[0].length + r[0].length - r[2].length - r[1].length;
        const head = r[1] === "window" && /^woodrail(\.|$)/.test(members) ? "" : r[1] === "woodrail" && code[before - 1] !== "." ? "woodrail" : null;
        if (whole && head === "") base = members.slice("woodrail".length + 1);
        else if (whole && head === "woodrail") base = members;
        else if (whole) {
          const b = seen(r[1], before);
          if (b?.path != null) base = [b.path, members].filter(Boolean).join(".");
        }
        // (`let` set again later isn't one.)
        if (base != null && kind !== "const" && /^[A-Za-z_$]/.test(target) && new RegExp(`(?<![\\w$.])${target.replace(/\$/g, "\\$")}\\s*(?:[-+*/|&?]|\\?\\?)?=(?!=)`).test(code.slice(at + m[0].length))) base = null;
      }
    }
    const scope = scopeOf(at);
    if (target[0] === "{") {
      for (const part of target.slice(1, -1).split(",")) {
        const e = new RegExp(`^\\s*(\\.\\.\\.)?\\s*(${ID})\\s*(?::\\s*(${ID}))?`).exec(part);
        if (!e) continue;
        const name = e[3] ?? e[2];
        const path = base != null && !e[1] ? [base, e[2]].filter(Boolean).join(".") : null;
        bind(name, { ...scope, path });
        if (path != null) uses.push({ path, line: lineOf(at), as: `{ ${e[2]} }` });
      }
    } else if (target[0] === "[") {
      for (const e of target.matchAll(new RegExp(ID, "g"))) bind(e[0], { ...scope, path: null });
    } else bind(target, { ...scope, path: base });
  }

  // The uses: a name, not a member itself (`a.w` isn't `w`; `...w` is), then members.
  const USE = new RegExp(`(?<![\\w$])(?<![^.]\\.)(?<![^.]\\.\\s)(${ID})(${MEMBERS})`, "g");
  for (const m of code.matchAll(USE)) {
    if (!m[2]) continue;
    const b = binds.has(m[1]) ? seen(m[1], m.index) : null;
    if (b?.path == null) continue;
    const members = m[2].replace(/\s/g, "").replace(/\?\./g, ".").slice(1);
    uses.push({ path: [b.path, members].filter(Boolean).join("."), line: lineOf(m.index), as: `${m[1]}.${members}` });
  }
  return uses;
}

/** Each path the suites use, with every place it's used ("file:line, file:line"). */
export function suitePaths(root = ROOT) {
  const found = new Map();
  const walk = (dir) => {
    if (!existsSync(join(root, dir))) return;
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = join(dir, e.name);
      if (e.isDirectory()) walk(rel);
      else if (/\.(mjs|js)$/.test(e.name) && !e.name.endsWith(".test.mjs") && rel !== "scripts/e2e/debug-handle-check.mjs") {
        const src = readFileSync(join(root, rel), "utf8");
        const add = (path, where) => found.set(path, found.has(path) ? `${found.get(path)}, ${where}` : where);
        src.split("\n").forEach((text, i) => {
          for (const m of text.matchAll(PATH)) add(m[1].replace(/\?\./g, "."), `${rel}:${i + 1}`);
        });
        // (A `__` member under the handle is a suite's own scratch, as `DebugScratch` is on the handle: up to it.)
        for (const u of aliasPaths(src)) add(u.path.replace(/(?<=.)\.__.*$/, ""), `${rel}:${u.line} (${u.as})`);
      }
    }
  };
  for (const d of DIRS) walk(d);
  return found;
}

/**
 * Check the paths against `DebugHandle`; returns the failures ("where: woodrail.path: why"), [] if none. (`suites`: where
 * scripts/e2e and tools/e2e are read from, the game's own by default; a test's fixture.)
 */
export function checkHandle(root = ROOT, suites = root) {
  const paths = [...suitePaths(suites)];
  const dir = join(root, "node_modules/.cache/debug-handle-check");
  mkdirSync(dir, { recursive: true });
  const src = relative(dir, join(root, "src")).replaceAll("\\", "/");
  // Each step goes through `f`: a single type as it is (a private member a suite reads still counts: bracket access), a
  // union (`interaction.mode`: `Mode`'s kinds) as one object with every kind's members, since a suite reads a kind's own
  // member once it's checked the kind.
  const head = [
    `import type { DebugHandle } from "${src}/debug/debug-handle";`,
    "type Keys<T> = T extends unknown ? keyof T : never;",
    "type Val<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;",
    "type ToBoth<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;",
    "type Flat<T> = [T] extends [ToBoth<T>] ? T : { [K in Keys<T>]: Val<T, K> };",
    "declare function f<T>(o: T): Flat<T>;",
    // (Through `window.woodrail` as scripts/e2e/lib/woodrail.d.ts declares it, the type the scripts import: a .d.ts isn't
    // checked itself (skipLibCheck), so it's checked here to be DebugHandle, not an `any` from a name it lost.)
    "// @ts-expect-error: a number isn't the handle (unused, this fails: woodrail.d.ts lost the type, and it's any)",
    "export const notAny: Window[\"woodrail\"] = 0;",
    "export const same: [Window[\"woodrail\"]] extends [DebugHandle] ? ([DebugHandle] extends [Window[\"woodrail\"]] ? true : false) : false = true;",
    "const h = window.woodrail;",
  ];
  const body = paths.map(([path]) => `${path.split(".").reduce((acc, k) => `f(${acc})[${JSON.stringify(k)}]!`, "h")};`);
  writeFileSync(join(dir, "paths.ts"), [...head, ...body, ""].join("\n"));
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({ extends: relative(dir, join(root, "tsconfig.json")), compilerOptions: { noUnusedLocals: false }, include: ["paths.ts", `${src}/vite-env.d.ts`, `${src}/build-id.d.ts`, relative(dir, join(root, "scripts/e2e/lib/woodrail.d.ts")).replaceAll("\\", "/")] }),
  );
  const tsc = spawnSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", dir, "--noEmit", "--pretty", "false"], { encoding: "utf8" });
  const out = `${tsc.stdout}${tsc.stderr}`;
  const failures = [];
  const missing = new Map();
  for (const line of out.split("\n")) {
    const m = /paths\.ts\((\d+),\d+\): error TS\d+: (.*)$/.exec(line);
    if (m) missing.set(Number(m[1]) - head.length - 1, m[2]);
    else if (/error TS/.test(line)) failures.push(line.trim());
  }
  for (const [i, why] of missing) {
    // (The check's own lines: the handle's type as the scripts see it.)
    if (i < 0) {
      failures.push(`scripts/e2e/lib/woodrail.d.ts: window.woodrail isn't DebugHandle: ${why}`);
      continue;
    }
    const [path, where] = paths[i];
    if (!NEVER_THERE.has(path)) failures.push(`${where}: woodrail.${path}: ${why}`);
  }
  // (One listed that's there now, or no suite uses any more: off the list.)
  for (const path of NEVER_THERE.keys()) {
    const i = paths.findIndex(([p]) => p === path);
    if (i === -1 || !missing.has(i)) failures.push(`NEVER_THERE: woodrail.${path} is declared now, or no suite uses it: take it off the list`);
  }
  if (tsc.status !== 0 && failures.length === 0 && missing.size === 0) failures.push(`tsc failed: ${out.trim().split("\n").slice(-3).join(" ")}`);
  return { failures, paths: paths.length, members: new Set(paths.map(([p]) => p.split(".")[0])).size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { failures, paths, members } = checkHandle();
  if (failures.length > 0) {
    console.error(`debug handle: ${failures.length} path(s) the suites use aren't declared by DebugHandle (src/debug/debug-handle.ts):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`debug handle: all ${paths} paths (${members} members) the e2e suites use are declared (${NEVER_THERE.size} listed as never there: NEVER_THERE)`);
}

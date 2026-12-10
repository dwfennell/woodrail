// Every `woodrail.…` path the e2e suites use (scripts/e2e, tools/e2e) is declared by the debug handle's type
// (src/debug/debug-handle.ts, `DebugHandle`): `npm run check:handle`, and part of `npm run e2e:affected -- --check`.
//
// Each path (`window.woodrail.interaction.openDepotId`, `woodrail.hud.tray`) is written as a property access on a
// `DebugHandle` into a file of its own, and tsc checks that file against the game's sources: a member that isn't there
// (renamed, moved, never set) is an error, named with the script and line that uses it. (Bracket access, so a private
// member a suite reads still counts as declared; `!`, so a nullable member's members can be named; a union's kinds'
// members all count.) A path is read up to its first call or index: `woodrail.progress().coins` checks `progress`.
// Not seen: a script that keeps the handle in a variable (`const w = window.woodrail; w.hud`) and uses that.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const DIRS = ["scripts/e2e", "tools/e2e"];
/**
 * Paths the suites use that the game has never had (each called or read with `?.`, so it's a no-op or undefined there):
 * found when this check was added (2026-12-10). Listed so they stay seen; one put right comes off the list. A new path
 * that isn't declared fails, whatever it is.
 */
export const NEVER_THERE = new Map([
  ["interaction.pressAt", "touch.mjs: Interaction has no pressAt (SignalHand does): `pressAt?.()` is null, so the check reads no kind"],
  ["interaction.dragKind", "power.mjs: a console.log of a member Interaction doesn't have (always null)"],
  ["interaction.signals.signalCramped", "signals.mjs: SignalHand has no signalCramped (always undefined in the result)"],
  ["hud.closeCards", "civic.mjs: Hud has no closeCards (its handlers' `h.closeCards` is the HUD's caller's): `closeCards?.()` does nothing"],
  ["sim.reverse", "wonders.mjs: Sim has no reverse: `reverse?.()` does nothing"],
  ["save", "feature-tips.mjs: the handle has no save: `save?.()` does nothing"],
  ["flushSave", "life.mjs: the handle has no flushSave: `flushSave?.()` does nothing"],
  ["saveNow", "the handle has no saveNow: `saveNow?.()` does nothing"],
]);

/** A path on the handle, in code (not a storage key in a string: `"woodrail.helpSeen"`). */
const PATH = /(?<!["'`\w$-])woodrail\??\.([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)/g;

/** Each path the suites use, with the first place it's used. */
export function suitePaths(root = ROOT) {
  const found = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = join(dir, e.name);
      if (e.isDirectory()) walk(rel);
      else if (/\.(mjs|js)$/.test(e.name) && !e.name.endsWith(".test.mjs") && rel !== "scripts/e2e/debug-handle-check.mjs") {
        const lines = readFileSync(join(root, rel), "utf8").split("\n");
        lines.forEach((text, i) => {
          for (const m of text.matchAll(PATH)) {
            const path = m[1].replace(/\?\./g, ".");
            if (!found.has(path)) found.set(path, `${rel}:${i + 1}`);
          }
        });
      }
    }
  };
  for (const d of DIRS) walk(d);
  return found;
}

/** Check the paths against `DebugHandle`; returns the failures ("where: woodrail.path: why"), [] if none. */
export function checkHandle(root = ROOT) {
  const paths = [...suitePaths(root)];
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

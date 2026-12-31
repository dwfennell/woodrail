// Words written straight into the code, which no language can translate. unmoved.json lists the ones that were there
// before the game had languages, waiting for their slice; messages.test.mjs fails on any that isn't in it, so new text
// can't be written without `tr`.
//
// What reads as words is a judgement (`readsAsWords`): it looks at every string and template of the game's code but
// those in a `tr`, a `throw`, a `console` call or a type. One that no player sees says so, on its line or the one above:
// `// not shown: <why>`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";
import { isProse } from "../e2e/lib/diff-kind.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LIST = join(ROOT, "scripts/i18n/unmoved.json");
/** Code whose words players don't read: tests and what only they use, our own tools, the wiki (English for now). */
const NOT_THE_GAME = /\.test\.ts$|\.d\.ts$|^src\/(i18n|wiki|debug|play|routing|sim|catalogue\/assets)\/|-(cases|kit|testing|fixtures)\.ts$|\/(dev-checks|test-[a-z]+|clearance)\.ts$|\/fixtures\//;
/** Properties and calls that show a single word ("Go"), which could be a key anywhere else. */
const SHOWN = /^(label|title|name|text|hint|detail|note|what|how|blurb|textContent|placeholder|alt|innerHTML|ariaLabel)$/;
const SHOWS = /^(button|chip|el|toggle|text|check|line|toast|narrow)$/;

/** The small words of a sentence: a phrase all in lower case ("planks to come") has one, a list of classes or keys doesn't. */
const SMALL = /(^|[\s{}])(a|an|the|of|to|and|or|is|are|isn't|it|its|in|on|at|for|with|no|not|from|by|has|have|more|left|too|your|you)([\s,.:]|$)/;

/** Does this read as words for a player? `shown`: it's where one word would be ("Go"). */
export function readsAsWords(text, shown = false) {
  // (Markup's own names aren't words: the text between the tags is, and what's spoken or shown on a hover.)
  const spoken = [...text.matchAll(/\b(?:aria-label|title|alt|placeholder)="([^"]*)"/g)].map((m) => m[1]);
  const plain = /<\/?[a-z][^>]*>?/i.test(text) ? [text.replace(/<[^>]*>?/g, " ").replace(/^[^<>]*"\s*>/, " "), ...spoken].join(" ") : text;
  const words = plain.replace(/\{\}/g, " ").trim();
  if (!/[A-Za-z]{2}/.test(words)) return false;
  if (/^[A-Z][a-z]+$/.test(words)) return shown;
  // Paths, colours, fonts, shaders, selectors, code.
  if (/^(M|m)[\d\s{}.-]|rgba?\(|url\(|gl_|\bvec[234]\b|\d(px|em|ms|%)\b|[;{}]\s*$|^[.#[]|=>|\buniform\b|^https?:|^\W*[\w-]+=/.test(words)) return false;
  return (isProse(words) || (/\s/.test(words) && SMALL.test(words))) && /[a-z]{2}/.test(words) && !/^[a-z]+[A-Z]\w*$/.test(words);
}

/** The words written straight into one file's source: [{ text, line }]. A template's parts are said as "{}". */
export function unmovedIn(source, file = "") {
  const out = [];
  const ast = parseAst(source, { lang: "ts" });
  const lines = source.split("\n");
  const lineOf = (at) => source.slice(0, at).split("\n").length;
  const excused = (line) => /\/\/ not shown: \S/.test(lines[line - 1] ?? "") || /^\s*\/\/ not shown: \S/.test(lines[line - 2] ?? "");
  const walk = (n, shown) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, shown));
    if (n.type === "ImportDeclaration" || n.type === "ThrowStatement" || n.type?.startsWith("TSLiteral")) return;
    const callee = n.type === "CallExpression" ? source.slice(n.callee.start, n.callee.end) : "";
    if (/^console\b|(^|\.)(querySelector(All)?|matches|closest|getItem|setItem|removeItem|getContext)$/.test(callee)) return;
    // (An event's name isn't words; what its handler says is: four toasts said in a click handler were missed, 2026-12-31.)
    if (/(^|\.)addEventListener$/.test(callee)) return n.arguments.slice(1).forEach((a) => walk(a, false));
    if (/^(tr|trn|msg)$/.test(callee)) return n.arguments.forEach((a) => a.type === "ObjectExpression" && walk(a, false));
    const text = n.type === "Literal" && typeof n.value === "string" ? n.value : n.type === "TemplateLiteral" ? n.quasis.map((q) => q.value.cooked).join("{}") : null;
    if (text !== null && readsAsWords(text, shown)) {
      const line = lineOf(n.start);
      if (!excused(line)) out.push({ text, line, file });
    }
    if (n.type === "Literal") return;
    for (const k in n) {
      if (k === "type" || k === "start" || k === "end" || (n.type === "Property" && k === "key")) continue;
      const here =
        n.type === "Property" ? SHOWN.test(n.key.name ?? n.key.value ?? "")
        : n.type === "AssignmentExpression" ? SHOWN.test(n.left.property?.name ?? "")
        : n.type === "CallExpression" && k === "arguments" ? SHOWS.test(callee.split(".").at(-1))
        : n.type === "ConditionalExpression" || n.type === "LogicalExpression" ? shown
        : false;
      walk(n[k], here);
    }
  };
  walk(ast.body, false);
  return out;
}

/** Every such text in the game now (its code, and the CSS's `content`). */
export function allUnmoved(root = ROOT) {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], { cwd: root, encoding: "utf8" }).split("\n").filter((f) => existsSync(join(root, f)));
  const out = files.filter((f) => /\.ts$/.test(f) && !NOT_THE_GAME.test(f)).flatMap((f) => unmovedIn(readFileSync(join(root, f), "utf8"), f));
  readFileSync(join(root, "src/style.css"), "utf8").split("\n").forEach((l, i) => {
    for (const m of l.matchAll(/\bcontent:\s*"([^"]*[A-Za-z]{2}[^"]*)"/g)) out.push({ text: m[1], line: i + 1, file: "src/style.css" });
  });
  return out;
}

/** The texts that were there before (unmoved.json). */
export const known = () => new Set(JSON.parse(readFileSync(LIST, "utf8")));

/** Keep the list to what's still in the code: a slice's own, moved, come off it. Nothing is ever added but at the start. */
export function keepOnly(now, was) {
  const list = [...new Set(now.map((u) => u.text))].filter((t) => !was || was.has(t)).sort();
  writeFileSync(LIST, `${JSON.stringify(list, null, 1)}\n`);
  return list.length;
}

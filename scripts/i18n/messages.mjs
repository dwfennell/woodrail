// The game's sentences, read out of its source: every `tr`, `trn` and `msg` (src/i18n/index.ts), with the file and line
// each is said at. `npm run i18n` prints how many there are and what each language file lacks;
// `npm run i18n -- --todo <code>` prints the sentences it lacks as JSON, to translate; `-- --unmoved [file]` the words
// still written straight into the code (unmoved.mjs), and `-- --moved` takes those that are gone off its list. messages.test.mjs holds the
// source and the language files to what's checked here.
//
// By the syntax tree (Vite's own parser), not by pattern: a sentence can hold anything a string can.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseAst } from "vite";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CALLS = new Set(["tr", "trn", "msg"]);

/** The `{name}`s of a sentence, without the forms a translation asks for ("{place:dat}" → "place"). */
export const namesIn = (text) => new Set([...text.matchAll(/\{(\w+)(?::\w+)?\}/g)].map((m) => m[1]));

/**
 * The sentences in one file's source, and what's wrong with how they're said: { messages: [{ key, names, plural, line }],
 * errors: [string] }. Only the names it imports from src/i18n count (a file with a `tr` of its own is left alone).
 */
export function messagesIn(source, file = "") {
  const messages = [];
  const errors = [];
  const ast = parseAst(source, { lang: file.endsWith(".tsx") ? "tsx" : "ts" });
  const mine = new Set();
  for (const n of ast.body) {
    if (n.type !== "ImportDeclaration" || !/(^|\/)i18n(\/index)?$/.test(n.source.value)) continue;
    for (const s of n.specifiers) {
      const name = s.imported?.name;
      if (!CALLS.has(name)) continue;
      if (s.local.name !== name) errors.push(`${file}: import ${name} by its own name, not as ${s.local.name}`);
      mine.add(name);
    }
  }
  if (mine.size === 0) return { messages, errors };
  const lineOf = (at) => source.slice(0, at).split("\n").length;
  /** `later`: in a function's body or an instance field: run once the game has started, not as the module loads. */
  const walk = (n, later) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, later));
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && mine.has(n.callee.name)) {
      const call = n.callee.name;
      const where = `${file}:${lineOf(n.start)}`;
      const literal = (a) => (a?.type === "Literal" && typeof a.value === "string" ? a.value : a?.type === "TemplateLiteral" && a.expressions.length === 0 ? a.quasis[0].value.cooked : null);
      const said = call === "trn" ? [literal(n.arguments[1]), literal(n.arguments[2])] : [literal(n.arguments[0])];
      if (said.includes(null)) errors.push(`${where}: ${call}'s sentence must be a plain string, written there`);
      else messages.push({ key: said.at(-1), names: new Set(said.flatMap((t) => [...namesIn(t)])), plural: call === "trn", line: lineOf(n.start), file });
      if (call !== "msg" && !later) errors.push(`${where}: ${call} said as the module loads, before the language is in: mark it with msg, and say it where it's shown`);
    }
    const inside = later || /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type) || (n.type === "PropertyDefinition" && !n.static);
    for (const k in n) if (k !== "type" && k !== "start" && k !== "end") walk(n[k], inside);
  };
  walk(ast.body, false);
  return { messages, errors };
}

/** Every sentence of the game (src/, not its tests or this layer), by key: { names, plural, at: ["file:line", …] }. */
export function allMessages(root = ROOT) {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$|\.d\.ts$|^src\/i18n\//.test(f) && existsSync(join(root, f)));
  const byKey = new Map();
  const errors = [];
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8");
    if (!source.includes("i18n")) continue;
    const found = messagesIn(source, file);
    errors.push(...found.errors);
    for (const m of found.messages) {
      const known = byKey.get(m.key);
      if (!known) byKey.set(m.key, { names: m.names, plural: m.plural, at: [`${m.file}:${m.line}`] });
      else {
        known.at.push(`${m.file}:${m.line}`);
        if (known.plural !== m.plural) errors.push(`${m.file}:${m.line}: "${m.key}" is said by number here (or at ${known.at[0]}) and not at the other`);
      }
    }
  }
  return { messages: byKey, errors };
}

/**
 * What's wrong with a language's file, against the game's sentences: { errors, missing }. An error would show a player
 * something broken: a `{name}` the sentence hasn't got, or a number's form its plurals need and it lacks. A sentence it
 * lacks (`missing`) is said in English, and one for English that's gone (`stale`) isn't said: the test wants neither.
 */
export function checkLanguage(language, messages) {
  const errors = [];
  const stale = [];
  // (By the numbers the game counts to: French and Spanish have a "many" for millions alone.)
  const rules = new Intl.PluralRules(language.code);
  const needs = [...new Set(Array.from({ length: 1000 }, (_, n) => rules.select(n)))];
  // The forms its sentences may ask for: its rules', and its phrases' own.
  const known = new Set([...Object.keys(language.forms ?? {}), ...Object.values(language.text).flatMap((e) => (typeof e !== "string" && "nom" in e ? Object.keys(e) : []))]);
  for (const [key, entry] of Object.entries(language.text)) {
    const m = messages.get(key);
    if (!m) {
      stale.push(key);
      continue;
    }
    const forms = typeof entry === "string" ? { "": entry } : entry;
    const byNumber = typeof entry !== "string" && !("nom" in entry);
    if (m.plural && !byNumber && needs.length > 1) errors.push(`"${key}" needs a form for each of ${needs.join(", ")}`);
    if (byNumber) {
      const counted = entry.by ?? "n";
      if (!m.names.has(counted)) errors.push(`"${key}" is counted by {${counted}}, which it hasn't got`);
      for (const c of needs) if (!(c in entry)) errors.push(`"${key}" has no "${c}" form`);
    }
    for (const [form, text] of Object.entries(forms)) if (form !== "by") {
      for (const [, asked] of text.matchAll(/\{\w+:(\w+)\}/g)) if (!known.has(asked)) errors.push(`"${key}" asks for the form "${asked}", which it has no rule for`);
      for (const name of namesIn(text)) if (!m.names.has(name)) errors.push(`"${key}"${form && ` (${form})`} says {${name}}, which it hasn't got`);
    }
  }
  const missing = [...messages.keys()].filter((k) => !Object.hasOwn(language.text, k));
  return { errors, missing, stale };
}

/** The language files (src/i18n/lang/*.ts), by code: each exports its `Language` as the default. */
export async function languageFiles(load = (file) => import(pathToFileURL(file).href), root = ROOT) {
  const dir = join(root, "src/i18n/lang");
  if (!existsSync(dir)) return new Map();
  const out = new Map();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts")).sort()) out.set(f.slice(0, -3), (await load(join(dir, f))).default);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { messages, errors } = allMessages();
  // (Node reads the language files itself: they're types and tables only.)
  const languages = await languageFiles();
  const todo = process.argv.indexOf("--todo");
  const { allUnmoved, keepOnly, known } = await import("./unmoved.mjs");
  const only = process.argv.indexOf("--unmoved");
  if (only !== -1) {
    const file = process.argv[only + 1];
    for (const u of allUnmoved()) if (!file || u.file.includes(file)) console.log(`${u.file}:${u.line}: ${u.text}`);
    process.exit(0);
  }
  if (process.argv.includes("--moved")) console.log(`${keepOnly(allUnmoved(), known())} left to move`);
  if (todo !== -1) {
    const language = languages.get(process.argv[todo + 1]) ?? { code: "en", text: {} };
    const { missing } = checkLanguage(language, messages);
    console.log(JSON.stringify(Object.fromEntries(missing.map((k) => [k, { at: messages.get(k).at, plural: messages.get(k).plural || undefined }])), null, 1));
  } else {
    const words = [...messages.keys()].join(" ").split(/\s+/).length;
    console.log(`${messages.size} sentences, ${words} words, in ${relative(process.cwd(), join(ROOT, "src")) || "src"}`);
    console.log(`${new Set(allUnmoved().map((u) => u.text)).size} more texts not moved to tr yet`);
    for (const [code, language] of languages) {
      const r = checkLanguage(language, messages);
      errors.push(...r.errors.map((e) => `${code}: ${e}`));
      console.log(`${code}: ${messages.size - r.missing.length} translated, ${r.missing.length} still in English, ${r.stale.length} for English that's gone`);
    }
    for (const e of errors) console.error(e);
    if (errors.length > 0) process.exitCode = 1;
  }
}

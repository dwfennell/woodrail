import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "../../src/i18n/choose";
import { otherWords } from "./glossary.mjs";
import { allUnmoved, known, unmovedIn } from "./unmoved.mjs";
import { allMessages, checkLanguage, languageFiles, messagesIn } from "./messages.mjs";

const IMPORT = 'import { msg, say, tr, trn } from "../i18n";\n';
const errorsOf = (code) => messagesIn(IMPORT + code, "a.ts").errors;

describe("the game's sentences", () => {
  const { messages, errors } = allMessages();

  it("are plain strings where they're said, and none is said as its module loads", () => {
    expect(errors).toEqual([]);
    // (It found them: the slice alone has more than this.)
    expect(messages.size).toBeGreaterThan(200);
  });

  const files = languageFiles((f) => import(/* @vite-ignore */ f));

  it("are all sound in every language file, each of the game's words said one way", async () => {
    for (const [code, language] of await files) {
      expect(checkLanguage(language, messages).errors, code).toEqual([]);
      expect(otherWords(language), code).toEqual([]);
    }
  });

  // (Whoever writes a sentence translates it, in the same change: the user asked how we'd be sure new text is.)
  it("are in every language: a new one, or one whose English changed, is translated with it", async () => {
    for (const [code, language] of await files) {
      const { missing, stale } = checkLanguage(language, messages);
      expect(missing, `src/i18n/lang/${code}.ts needs these (docs/agents/languages.md)`).toEqual([]);
      expect(stale, `src/i18n/lang/${code}.ts has these for English that's gone: take them out`).toEqual([]);
    }
  });

  it("go through tr: no new words are written straight into the code", () => {
    const list = known();
    const fresh = allUnmoved().filter((u) => !list.has(u.text)).map((u) => `${u.file}:${u.line}: ${u.text}`);
    expect(fresh, "say these with tr (docs/agents/languages.md), or if no player sees one, put `// not shown: <why>` above it").toEqual([]);
  });

  it("aren't what a style goes by: a button found by its English name loses its look in every other language", () => {
    const css = readFileSync(new URL("../../src/style.css", import.meta.url), "utf8");
    expect(css.match(/\[(?:title|aria-label|alt|placeholder|data-title)[*^$~|]?=[^\]]*\]/g) ?? []).toEqual([]);
  });

  it("are the whole game before a language is offered", () => {
    if (LANGUAGES.some((l) => l.offered && l.load)) expect([...known()]).toEqual([]);
  });
});

describe("the check on how a sentence is said", () => {
  it("wants a literal", () => {
    expect(errorsOf("const f = (x) => tr(x);")).toHaveLength(1);
    expect(errorsOf('const f = (x) => tr(x ? "A" : "B");')).toHaveLength(1);
    expect(errorsOf("const f = (x) => tr(`Loading at ${x}`);")).toHaveLength(1);
    expect(errorsOf('const f = (n) => trn(n, "{n} car", "{n} cars");')).toEqual([]);
  });

  it("wants tr called once the game runs, not as the module loads", () => {
    expect(errorsOf('const A = tr("Close");')).toHaveLength(1);
    expect(errorsOf('const A = { b: [tr("Close")] };')).toHaveLength(1);
    expect(errorsOf('class A { static b = tr("Close"); }')).toHaveLength(1);
    expect(errorsOf('const A = msg("Close"); class B { c = tr("Close"); d() { return tr("Close"); } } const e = () => tr("Close");')).toEqual([]);
  });

  it("leaves a file's own tr alone", () => {
    expect(messagesIn('const tr = (x) => x; tr("Close");', "a.ts")).toEqual({ messages: [], errors: [] });
  });
});

describe("the check on a language", () => {
  const { messages } = messagesIn(`${IMPORT}const f = (n, line) => [tr("On {line}", { line }), trn(n, "{n} car", "{n} cars")];`, "a.ts");
  const game = new Map(messages.map((m) => [m.key, m]));
  const check = (text, code = "de") => checkLanguage({ code, text }, game);

  it("finds a name the sentence hasn't got, and a number's form that's missing", () => {
    expect(check({ "On {line}": "Auf {linie}" }).errors).toHaveLength(1);
    expect(check({ "{n} cars": "{n} Wagen" }).errors).toHaveLength(1);
    expect(check({ "{n} cars": { one: "{n} Wagen", other: "{n} Wagen" }, "On {line}": "Auf {line}" }).errors).toEqual([]);
    expect(check({ "On {line}": "Auf {line:dat}" }).errors).toHaveLength(1);
    // (Polish has four.)
    expect(check({ "{n} cars": { one: "{n} wagon", other: "{n} wagonu" } }, "pl").errors).toHaveLength(2);
  });

  it("counts what's missing, or for English that's gone, without failing", () => {
    expect(check({ "On the {line}": "Auf {line}" })).toEqual({ errors: [], missing: ["On {line}", "{n} cars"], stale: ["On the {line}"] });
  });
});

describe("the check for words written straight into the code", () => {
  const found = (code) => unmovedIn(IMPORT + code, "a.ts").map((u) => u.text);

  it("finds a sentence, a template's, a label's one word and a page's markup", () => {
    expect(found('hud.toast("The bridge is out");')).toEqual(["The bridge is out"]);
    expect(found("hud.toast(`No room in ${town} yet`);")).toEqual(["No room in {} yet"]);
    expect(found('const b = button("Go", x); a.title = "Stop"; const c = { label: "Mill" };')).toEqual(["Go", "Stop", "Mill"]);
    expect(found('box.innerHTML = `<b class="x">${n}</b> planks to come`;')).toHaveLength(1);
    expect(found('tr("On {line}", { line: "the old one" });')).toEqual(["the old one"]);
  });

  it("finds a part of a sentence, all in lower case", () => {
    expect(found("const a = [`${n} planks to come`, 'the old one'];")).toEqual(["{} planks to come", "the old one"]);
  });

  it("leaves alone what no player reads", () => {
    expect(found('tr("The bridge is out"); msg("Mill"); trn(n, "{n} car", "{n} cars");')).toEqual([]);
    expect(found('throw new Error("No such piece"); console.warn("Can\'t load it"); el.className = "card town-card open";')).toEqual([]);
    expect(found('const kind = "Mill"; ctx.font = "800 40px Nunito, sans-serif"; const d = "M0 0 L10 10";')).toEqual([]);
    expect(found('// not shown: a name for the profiler\nconst a = "Shadow pass two";')).toEqual([]);
  });
});

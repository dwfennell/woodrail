import { describe, expect, it } from "vitest";
import { LANGUAGES } from "../../src/i18n/choose";
import { otherWords } from "./glossary.mjs";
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

  it("are all in a language before it's offered to players", async () => {
    for (const l of LANGUAGES) {
      if (!l.offered || !l.load) continue;
      // (All but 2 in 100: a new English sentence is said in English till it's translated, and mustn't stop whoever
      // wrote it. `npm run i18n` lists them. Whether it fits a phone is e2e:languages'.)
      const { missing } = checkLanguage((await files).get(l.code), messages);
      expect(missing.length / messages.size, `${l.code} lacks ${missing.slice(0, 5).join(" | ")} …`).toBeLessThanOrEqual(0.02);
    }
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

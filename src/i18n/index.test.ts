import { afterEach, describe, expect, it } from "vitest";
import { trainLabel } from "../game/engine-status";
import type { Sim } from "../sim";
import { addressFor, type LanguageInfo, LANGUAGES, pickLanguage } from "./choose";
import { PIECE_TYPES } from "../track";
import { pieceInfo } from "../ui/piece-info";
import { englishCases } from "./english-cases";
import { namesCases } from "./names-cases";
import { type Language, languageCode, mid, msg, say, setLanguage, tr, trn } from "./index";
import { PSEUDO, pseudo } from "./pseudo";

afterEach(() => setLanguage(null));

/** Made up for the test: enough German to show what a language file can say. */
const GERMAN: Language = {
  code: "de",
  draft: true,
  text: {
    "Loading at {place}": "Lädt {place:bei}",
    "the {place}": { nom: "{place:der}", bei: "{place:beim}" },
    "Letting {train} by": "Lässt {train:acc} vorbei",
    "the train by {place}": { nom: "der Zug {place:bei}", acc: "den Zug {place:bei}" },
    "{n} cars": { one: "{n} Wagen", other: "{n} Wagen" },
    "{line}: {n} trains have gone first": { one: "{n} Zug fuhr vor ({line})", other: "{n} Züge fuhren vor ({line})" },
    Logs: "Stämme",
    "Open||a sign": "Geöffnet",
  },
  forms: { der: (w) => `die ${w}`, beim: (w) => `bei der ${w}`, bei: (w) => `bei ${w}` },
  mid: (label) => label,
};

describe("tr", () => {
  it("in English, says the words as written, filled in", () => {
    expect(languageCode()).toBe("en");
    expect(tr("Loading at {place}", { place: "the mill" })).toBe("Loading at the mill");
    expect(trn(1, "{n} car", "{n} cars")).toBe("1 car");
    expect(trn(0, "{n} car", "{n} cars")).toBe("0 cars");
    expect(tr("Open||a sign")).toBe("Open");
    expect(say(msg("Logs"))).toBe("Logs");
    expect(mid("Logs")).toBe("logs");
    // (A player's own name for a line is only put in, never read as a sentence.)
    expect(tr("On {line}", { line: "{line} $& {n}" })).toBe("On {line} $& {n}");
  });

  it("has its keys and parameters checked by the type checker", () => {
    const place = "the mill" as string;
    // @ts-expect-error: no place given
    tr("Loading at {place}");
    // @ts-expect-error: not its name
    tr("Loading at {place}", { town: place });
    // @ts-expect-error: one it hasn't got
    tr("Loading at {place}", { place, town: place });
    // @ts-expect-error: not a literal
    tr(place);
    // @ts-expect-error: words with a gap can't be kept in a table: there'd be nothing to fill it
    msg("Loading at {place}");
    // @ts-expect-error: not marked by msg
    expect(say("Logs")).toBe("Logs");
  });

  it("in another language: forms, numbers, notes, and English for what it lacks", () => {
    setLanguage(GERMAN);
    expect(say(msg("Logs"))).toBe("Stämme");
    expect(mid("Stämme")).toBe("Stämme");
    expect(tr("Open||a sign")).toBe("Geöffnet");
    expect(tr("Close")).toBe("Close");
    expect(trn(1, "{line}: {n} train has gone first", "{line}: {n} trains have gone first", { line: "Rot" })).toBe("1 Zug fuhr vor (Rot)");
    expect(trn(3, "{line}: {n} train has gone first", "{line}: {n} trains have gone first", { line: "Rot" })).toBe("3 Züge fuhren vor (Rot)");
    // (Lacking: the English for the number.)
    expect(trn(1, "{n} stop", "{n} stops")).toBe("1 stop");
    // A place in the form its sentence asks for: a phrase's own, else by the language's rule.
    expect(tr("the {place}", { place: "Mühle 2" })).toBe("die Mühle 2");
    expect(tr("Loading at {place}", { place: tr("the {place}", { place: "Mühle 2" }) })).toBe("Lädt bei der Mühle 2");
    expect(tr("Loading at {place}", { place: "Foxley" })).toBe("Lädt bei Foxley");
    // A phrase made of parts, inside another sentence, in its own right form.
    expect(tr("the train by {place}", { place: "Elder" })).toBe("der Zug bei Elder");
    expect(tr("Letting {train} by", { train: tr("the train by {place}", { place: "Elder" }) })).toBe("Lässt den Zug bei Elder vorbei");
  });
});

describe("the pseudo-language", () => {
  it("lengthens a sentence by about 40%, brackets it and keeps its names", () => {
    const en = "Waiting for {train} to clear the line to {place}";
    const said = pseudo(en);
    expect(said).toMatch(/^⟦.*\{train\}.*\{place\}.*⟧$/);
    const letters = (s: string) => s.replace(/\{\w+\}|[^\p{L}~]/gu, "").length;
    expect(letters(said) / letters(en)).toBeGreaterThan(1.3);
    expect(letters(said) / letters(en)).toBeLessThan(1.6);
  });

  it("finds no English left in the status lines and the industry's card", () => {
    setLanguage(PSEUDO);
    // What stands outside brackets: the places, lines and engines the cases name (a player's words, or names not
    // looked at here), and the goods' and wagons' pictures. (A kit's own name isn't moved over yet: "Coal chute".)
    const names = /the (mill|sawmill|sawmill 2|warehouse 2|workshop|school|forest yard)|Foxley|Elder|a dock|Red line|Blue line|Passengers|Goods|A name too long for it|Clover|Bramble|Wren|\(none\)|null/g;
    const left = Object.entries(englishCases()).filter(([, text]) => {
      let bare = text;
      // (Sentences in sentences: the innermost brackets first.)
      for (let was = ""; was !== bare; ) [was, bare] = [bare, bare.replace(/⟦[^⟦⟧]*⟧/g, "")];
      return /[A-Za-z]{2}/.test(bare.replace(names, ""));
    });
    expect(left).toEqual([]);
  });

  it("finds no English left in the names of pieces, things and trains, nor changes a saved key", async () => {
    const english = namesCases();
    setLanguage(PSEUDO);
    const said = namesCases();
    const key = (s: string) => s.split(" | ")[0];
    for (const k of Object.keys(english)) if (k.startsWith("tab ")) expect(key(said[k])).toBe(key(english[k]));
    const left = Object.entries(said).filter(([k, text]) => {
      let bare = k.startsWith("tab ") ? text.split(" | ").slice(1).join(" | ") : text;
      for (let was = ""; was !== bare; ) [was, bare] = [bare, bare.replace(/⟦[^⟦⟧]*⟧/g, "")];
      // (Months are the browser's. "Red line" and "Ashby" are the cases' own.)
      return !k.startsWith("month") && /[A-Za-z]{2}/.test(bare.replace(/Red line|Ashby/g, ""));
    });
    expect(left).toEqual([]);
  });

  it("changes no name a player gave", () => {
    setLanguage(PSEUDO);
    const sim = { findCar: () => ({ train: { cars: [{ id: 1, kind: "engine" }] } }), nameOf: () => "Bramble" } as unknown as Sim;
    expect(trainLabel(sim, 1)).toContain("Bramble");
  });
});

describe("the languages", () => {
  const say3 = async (code: string) => {
    setLanguage(await LANGUAGES.find((l) => l.code === code)!.load!());
    return englishCases();
  };

  it("put a place and a train in the form each sentence asks for", async () => {
    await say3("de");
    expect(tr("Letting {train} by", { train: tr("the train parked by {place}", { place: tr("the {place}", { place: "Mühle" }) }) })).toBe("Lässt den bei der Mühle abgestellten Zug vorbei");
    expect(tr("Letting {train} by", { train: tr("a stopped train") })).toBe("Lässt einen stehenden Zug vorbei");
    expect(tr("On its way to {place}", { place: tr("the {place}", { place: "Mühle 2" }) })).toBe("Unterwegs zur Mühle 2");
    expect(tr("On its way to {place}", { place: "Foxley" })).toBe("Unterwegs nach Foxley");
    await say3("fr");
    expect(tr("Loading at {place}", { place: tr("the {place}", { place: "moulin" }) })).toBe("Chargement au moulin");
    expect(tr("Loading at {place}", { place: tr("the {place}", { place: "scierie 2" }) })).toBe("Chargement à la scierie 2");
    expect(tr("the train by {place}", { place: "Ashby" })).toBe("le train près d'Ashby");
    expect(tr("{town} school", { town: "Harwick" })).toBe("École de Harwick");
    await say3("es");
    expect(tr("On its way to {place}", { place: tr("the {place}", { place: "molino" }) })).toBe("En camino al molino");
    expect(tr("the train by {place}", { place: tr("the {place}", { place: "mina" }) })).toBe("el tren que está cerca de la mina");
    expect(tr("{list} and {last}", { list: "carbón", last: "hierro" })).toBe("carbón y hierro");
  });

  it("keep what a piece does short enough for its card: three lines of it at 360 px, where English has two", async () => {
    for (const l of LANGUAGES) {
      if (!l.load || l.code === "xx") continue;
      setLanguage(await l.load());
      const long = PIECE_TYPES.map((t) => pieceInfo(t).detail).filter((d) => d.length > 80);
      expect(long, l.code).toEqual([]);
    }
  });

  it("leave no gap open in a sentence", async () => {
    for (const l of LANGUAGES) {
      if (!l.load) continue;
      expect(Object.values({ ...(await say3(l.code)), ...namesCases() }).filter((x) => /[{}]/.test(x)), l.code).toEqual([]);
    }
  });
});

describe("which language", () => {
  const load = async () => GERMAN;
  const all: LanguageInfo[] = [
    { code: "en", name: "English", offered: true, byBrowser: true, load: null },
    { code: "de", name: "Deutsch", offered: true, byBrowser: true, load },
    { code: "pt-BR", name: "Português (Brasil)", offered: true, byBrowser: true, load },
    { code: "xx", name: "Pseudo", offered: false, byBrowser: false, load },
  ];
  const pick = (link: string | null, saved: string | null, ...browser: string[]) => pickLanguage(link, saved, browser, all).code;

  it("is the link's, then the player's, then the browser's, then English", () => {
    expect(pick("xx", "de", "pt-BR")).toBe("xx");
    expect(pick(null, "en", "de-AT")).toBe("en");
    expect(pick(null, null, "fr-CA", "de-AT", "en")).toBe("de");
    expect(pick(null, null, "pt-BR")).toBe("pt-BR");
    expect(pick(null, null, "fr")).toBe("en");
    expect(pick(null, null)).toBe("en");
  });

  it("one only for who picks it isn't taken from the browser", () => {
    const only = all.map((l) => (l.code === "de" ? { ...l, byBrowser: false } : l));
    expect(pickLanguage(null, null, ["de-AT", "pt-BR"], only).code).toBe("pt-BR");
    expect(pickLanguage(null, null, ["de"], only).code).toBe("en");
    expect(pickLanguage(null, "de", ["en"], only).code).toBe("de");
  });

  it("is never the testing one unless the link asks", () => {
    expect(pick(null, "xx", "xx")).toBe("en");
    expect(pick("nonsense", null, "de")).toBe("de");
  });

  it("the link's language comes off its address once another is chosen", () => {
    expect(addressFor("en", "https://a.example/game/?lang=xx&dev#seed-7")).toBe("https://a.example/game/?dev=#seed-7");
    expect(addressFor("en", "https://a.example/game/")).toBe("https://a.example/game/");
    // (One not offered yet is only reached by its link.)
    expect(addressFor("xx", "https://a.example/game/#seed-7")).toBe("https://a.example/game/?lang=xx#seed-7");
  });
});

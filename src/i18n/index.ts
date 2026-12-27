/**
 * The game's words in the player's language (docs/superpowers/specs/2026-12-24-localization-design.md).
 *
 * The English sentence, written where it's said, is its own key: `tr("Loading at {place}", { place })`. A language is a
 * file of those sentences and what they are in it (src/i18n/lang/), fetched only when it's played in. A sentence it
 * doesn't have, or whose English has changed since, is said in English. With no language set (English, and every test)
 * `tr` only fills in the names.
 *
 * - `tr`: a sentence, said now. `{name}`s are checked against the parameters by the type checker.
 * - `trn`: a sentence that changes with a number ("1 train has…", "3 trains have…"), `{n}` in it.
 * - `msg` and `say`: words kept in a table or a constant, made before a language is loaded: `msg` marks them, `say` says
 *   them. A `Msg` shown without `say` stays English.
 * - `mid`: a label ("Logs") as it stands inside a sentence ("logs"; German keeps its capital).
 *
 * The first argument is always a plain string literal, and `tr` is never called as a module loads (the language isn't in
 * yet): scripts/i18n/messages.test.mjs holds the source to both.
 *
 * Words after "||" are a note for the translator, never shown: `tr("Open||a shop's sign, not the verb")`. It also keeps
 * two meanings of one English word apart.
 */

/** The `{name}`s in a sentence. */
type Names<S extends string> = S extends `${string}{${infer N}}${infer Rest}` ? N | Names<Rest> : never;
type Params<N extends string> = [N] extends [never] ? [] : [params: Readonly<Record<N, string | number>>];
/** Only a literal is a key: a `string` worked out elsewhere can't be looked up, nor found by the extractor. */
type Literal<S extends string> = S & (string extends S ? never : unknown);

declare const marked: unique symbol;
/** Words marked by `msg`, to be said by `say`. A string still, so code not yet moved over shows its English. */
export type Msg = string & { readonly [marked]: true };

/**
 * A noun or phrase in the forms a language's sentences ask for ("{place:dat}"), each named as that language's file
 * likes; `nom` is the plain one.
 */
export type Forms = { readonly nom: string } & Readonly<Record<string, string>>;
/** A sentence by number, by `Intl.PluralRules`' names. `by`: the parameter counted (default "n"). */
export type Plural = { readonly other: string } & Readonly<Partial<Record<"zero" | "one" | "two" | "few" | "many" | "by", string>>>;

export interface Language {
  /** Its BCP 47 code: the page's `lang`, and its plurals'. */
  readonly code: string;
  /** English to this language. */
  readonly text: Readonly<Record<string, string | Plural | Forms>>;
  /**
   * True till a native speaker has checked it all: a machine's. ☰ says so, with a way to report a mistake (the design,
   * §10); players are never to be told otherwise.
   */
  readonly draft: boolean;
  /**
   * How a word that comes as a parameter is put in the form a sentence asks for: "{place:de}" says `forms.de(place)`
   * ("du moulin", "d'Ashby"). A phrase with that form of its own (`Forms`) says that instead.
   */
  readonly forms?: Readonly<Record<string, (word: string) => string>>;
  /** A label inside a sentence (default: in lower case, as English has it). */
  readonly mid?: (label: string) => string;
  /** Makes a sentence up when `text` has none: the pseudo-language's (pseudo.ts). */
  readonly make?: (en: string) => string;
}

type Values = Readonly<Record<string, string | number>>;

/** The language in use; null: English, as written in the code. */
let now: Language | null = null;
let plurals: Intl.PluralRules | null = null;

/** Phrases said lately that have forms of their own ("the train by Elder"), by their plain form: what it was made from. */
const phrases = new Map<string, { forms: Forms; values: Values }>();
const PHRASES_KEPT = 200;

/** Set the language (null: English). Before anything is said: what's on screen isn't said again. */
export function setLanguage(l: Language | null): void {
  now = l;
  plurals = l && new Intl.PluralRules(l.code);
  phrases.clear();
}

/** The language in use, by its code. */
export const languageCode = (): string => now?.code ?? "en";

/** The words without the translator's note. */
function bare(en: string): string {
  const at = en.indexOf("||");
  return at < 0 ? en : en.slice(0, at);
}

/** `value` in the form a sentence asks for, or as it is. */
function formOf(value: string, form: string): string {
  const phrase = phrases.get(value);
  if (phrase?.forms[form] !== undefined) return fill(phrase.forms[form], phrase.values);
  return now?.forms?.[form]?.(value) ?? value;
}

function fill(text: string, values: Values): string {
  return text.replace(/\{(\w+)(?::(\w+))?\}/g, (whole, name: string, form?: string) => {
    const v = values[name];
    if (v === undefined) return whole;
    return form ? formOf(String(v), form) : String(v);
  });
}

/** `en` in the language in use, filled in; `fallback`: the English to say where it has none. */
function lookUp(en: string, values: Values | undefined, fallback: string): string {
  if (!now) return values ? fill(fallback, values) : fallback;
  // (`Object.hasOwn`: a sentence called "constructor" isn't one.)
  const entry = Object.hasOwn(now.text, en) ? now.text[en] : now.make ? now.make(fallback) : fallback;
  if (typeof entry === "string") return values ? fill(entry, values) : entry;
  if ("nom" in entry) {
    const forms = entry as Forms;
    const said = values ? fill(forms.nom, values) : forms.nom;
    if (phrases.size >= PHRASES_KEPT) phrases.delete(phrases.keys().next().value!);
    phrases.set(said, { forms, values: values ?? {} });
    return said;
  }
  const plural = entry as Plural;
  const rule = plurals!.select(Number(values?.[plural.by ?? "n"]));
  return fill(plural[rule] ?? plural.other, values ?? {});
}

/** Say a sentence: its English (a literal), and what its `{name}`s are. */
export function tr<const S extends string>(en: Literal<S>, ...params: Params<Names<S>>): string {
  return lookUp(en, (params as [Values?])[0], bare(en));
}

/**
 * Say a sentence that changes with `n`, `{n}` in it: its English for one, and for any other number (the key). A
 * language gives as many as it has (`Plural`).
 */
export function trn<const One extends string, const Other extends string>(n: number, one: Literal<One>, other: Literal<Other>, ...params: Params<Exclude<Names<One> | Names<Other>, "n">>): string {
  return lookUp(other, { ...(params as [Values?])[0], n }, bare(n === 1 ? one : other));
}

/** Mark words kept in a table or a constant, for `say`. */
export const msg = <const S extends string>(en: Literal<S> & ([Names<S>] extends [never] ? unknown : never)): Msg => en as unknown as Msg;

/** Say words marked by `msg`. */
export const say = (m: Msg): string => lookUp(m, undefined, bare(m));

/** Months in short, as English has always had them here ("Sep", where `Intl` says "Sept"). */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A month's short name (0 = January): "Mar", "mars", "März". */
export const monthShort = (month: number): string => (now ? new Intl.DateTimeFormat(now.code, { month: "short", timeZone: "UTC" }).format(Date.UTC(2000, month, 15)) : MONTHS[month]);

/** A number as it's read: "1,200", "1.200", "1 200". */
export const num = (n: number): string => n.toLocaleString(now?.code ?? "en-GB");

/** For a time or date by the browser's `toLocale…`: the game's language, or in English the browser's own way. */
export const timeLocale = (): string | [] => now?.code ?? [];

/** A name inside a sentence with only its first letter made small, as English has it ("Sawmill by Ashby"); a language's own `mid` otherwise. */
export const startSmall = (name: string): string => (now?.mid ? now.mid(name) : name.charAt(0).toLowerCase() + name.slice(1));

/** A label as it stands inside a sentence: "Logs" → "logs". */
export const mid = (label: string): string => (now?.mid ? now.mid(label) : label.toLowerCase());

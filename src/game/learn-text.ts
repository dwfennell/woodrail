import { languageCode, mid, tr } from "../i18n";

/** A thing's label in a sentence: "Switch" -> "switch", "Y switch" stays (a letter that's a name); another language's `mid`. */
export function inSentence(label: string): string {
  if (languageCode() !== "en") return mid(label);
  return /^[A-Z](\s|$)/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** "switch" -> "switches", "curved ramp" -> "curved ramps". English only: said in another language, it's as it was. */
export function plural(noun: string): string {
  if (languageCode() !== "en") return noun;
  return /(s|x|z|ch|sh)$/.test(noun) ? `${noun}es` : `${noun}s`;
}

/** "a switch", "an engine shed" (a language may leave the article out). */
const oneOf = (thing: string): string => (/^[aeiou]/i.test(thing) ? tr("an {thing}||to make at the workshop", { thing }) : tr("a {thing}||to make at the workshop", { thing }));

/**
 * What a blueprint lets you make, in a few words: "Make a switch or a Y switch at the workshop", "Make ramps and more
 * at the workshop".
 */
export function makesLine(labels: readonly string[]): string {
  const names = labels.map(inSentence);
  if (names.length === 1) return tr("Make {thing} at the workshop", { thing: oneOf(names[0]) });
  if (names.length === 2) return tr("Make {thing} or {other} at the workshop", { thing: oneOf(names[0]), other: oneOf(names[1]) });
  return tr("Make {things} and more at the workshop", { things: plural(names[0]) });
}

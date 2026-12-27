import type { Language } from "./index";

/**
 * A language for testing (`?lang=xx`; never offered to players): each sentence in ⟦brackets⟧, its letters accented, and
 * about 40% longer, as German and French can be. Text without brackets on screen hasn't been moved to `tr`; text cut off
 * or pushed out won't fit a real language either. It can still be read, so the game can be played in it.
 */

const ACCENTED: Readonly<Record<string, string>> = {
  a: "á", c: "ç", e: "é", g: "ğ", i: "í", n: "ñ", o: "ö", s: "š", u: "ü", y: "ý", z: "ž",
  A: "Å", C: "Ç", E: "É", G: "Ğ", I: "Í", N: "Ñ", O: "Ö", S: "Š", U: "Ü", Y: "Ý", Z: "Ž",
};

/** How much longer a sentence gets: a short label more than a long one, as translations do. */
const extra = (letters: number): number => Math.ceil(letters * (letters <= 10 ? 0.6 : 0.4));

export function pseudo(en: string): string {
  let letters = 0;
  // (Its {name}s are kept as they are.)
  const text = en.replace(/\{[^}]*\}|[A-Za-z]/g, (c) => (c.length > 1 ? c : (letters++, ACCENTED[c] ?? c)));
  // (Padded in short words, so a line can still break: one long run would overflow where no language does.)
  let pad = "";
  for (let k = extra(letters); k > 0; k -= 5) pad += ` ${"~".repeat(Math.min(4, k))}`;
  return `⟦${text}${pad}⟧`;
}

export const PSEUDO: Language = { code: "en-x-pseudo", draft: true, text: {}, make: pseudo, mid: (label) => label };

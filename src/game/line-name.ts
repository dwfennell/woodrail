import { languageCode, type Msg, msg, say, tr } from "../i18n";

/**
 * A line's name and colour as they're shown. A line keeps the name the game gave it in English ("Red line 2": saves,
 * and what a new colour renames), so a railway opened in another language says its lines in that one. A name the player
 * typed is theirs, and stays.
 */
const COLOURS: Readonly<Record<string, { colour: Msg; line: Msg }>> = {
  Red: { colour: msg("Red||a paint colour"), line: msg("Red line") },
  Blue: { colour: msg("Blue||a paint colour"), line: msg("Blue line") },
  Yellow: { colour: msg("Yellow||a paint colour"), line: msg("Yellow line") },
  Green: { colour: msg("Green||a paint colour"), line: msg("Green line") },
  Purple: { colour: msg("Purple||a paint colour"), line: msg("Purple line") },
  Orange: { colour: msg("Orange||a paint colour"), line: msg("Orange line") },
  Teal: { colour: msg("Teal||a paint colour"), line: msg("Teal line") },
  Pink: { colour: msg("Pink||a paint colour"), line: msg("Pink line") },
};
const GIVEN = /^([A-Z][a-z]+) line( \d+)?$/;

/** A line's name, in the player's language if the game gave it. */
export function lineLabel(name: string): string {
  if (languageCode() === "en") return name;
  // (The line a train called home runs: telegraph.ts.)
  if (name === "Home") return tr("Home||the line of a train called home");
  const [, colour, number = ""] = GIVEN.exec(name) ?? [];
  const own = colour ? COLOURS[colour] : undefined;
  return own ? say(own.line) + number : name;
}

/** A line colour's name (`LINE_COLOURS`). */
export const colourLabel = (name: string): string => (COLOURS[name] ? say(COLOURS[name].colour) : name);

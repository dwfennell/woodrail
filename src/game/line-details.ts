/**
 * The line sheet's summary, at its top (line details, 2026-12-06): how many trains run the line and how many stops it
 * has, how long a round trip takes, what it carried and earned lately, and whether it's healthy, with why when it
 * isn't. Pure: the routes controller reads the numbers when its sheet key changes (a few times a second at most while
 * a train runs, never per frame) and these put them in words.
 */
import { type Msg, msg, num, say, startSmall, tr } from "../i18n";
import type { LineHealth } from "./line-health";

/** One figure in the summary: its value, big, and what it is, small ("2", "trains"). */
export interface SummaryTile {
  key: "trains" | "stops" | "lap" | "carried" | "earned";
  value: string;
  label: string;
}

export interface LineSummary {
  tiles: SummaryTile[];
  health: LineHealth;
  /** "Moving", "Waiting", "Stuck: needs you", "No train runs it yet". */
  words: string;
  /** Why, when it isn't moving: the first waiting or stuck train's own words ("Conker: waiting at a red signal"). */
  why: string;
  /** No train runs the line: the sheet says so first and offers Add a train. */
  empty: boolean;
}

export interface SummaryIn {
  trains: number;
  stops: number;
  /** A round trip's time, from the line's own laps (`Spacing.lapSeconds`): 0 until a train has done one. */
  lapSeconds: number;
  /** Goods' units unloaded by its trains over the window (the line tally). */
  loads: number;
  /** People set down by its trains over the window (their delivery history). */
  people: number;
  /** Coins its trains were paid over the window. */
  coins: number;
  health: LineHealth;
  /** The first train that isn't moving, and its status, for `why` ("" when all move). */
  worst?: { name: string; status: string };
}

/** A round trip's time in words: "45 s", "2 min", "2½ min"; "" when no lap is known yet. */
export function lapWords(seconds: number): string {
  if (!(seconds > 0)) return "";
  if (seconds < 90) return `${Math.max(1, Math.round(seconds / 5) * 5)} s`;
  const halves = Math.round(seconds / 30);
  const whole = Math.floor(halves / 2);
  // ("min" and "s" are the same in every language we have.)
  // not shown: no words, a unit
  return halves % 2 === 1 ? `${whole}½ min` : `${whole} min`;
}

/** A count short: 950 → "950", 1200 → "1.2k", 12500 → "13k". */
export function shortCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return `${num(Math.round(n / 100) / 10)}k`;
  return `${Math.round(n / 1000)}k`;
}

/** The health pill's words in the summary: a line with no train says so plainly. */
export const SUMMARY_HEALTH: Readonly<Record<LineHealth, Msg>> = { moving: msg("Running well"), waiting: msg("Waiting"), stuck: msg("Stuck: needs you"), none: msg("No train runs it yet") };

/** The summary in figures and words. */
export function lineSummary(s: SummaryIn): LineSummary {
  const empty = s.trains === 0;
  const tiles: SummaryTile[] = [
    { key: "trains", value: String(s.trains), label: s.trains === 1 ? tr("train||under a big 1") : tr("trains||under a big number") },
    { key: "stops", value: String(s.stops), label: s.stops === 1 ? tr("stop||under a big 1") : tr("stops||under a big number") },
  ];
  if (!empty) {
    const lap = lapWords(s.lapSeconds);
    tiles.push({ key: "lap", value: lap || "–", label: lap ? tr("round trip") : tr("round trip: not yet") });
    const carried = s.people > 0 && s.loads === 0 ? `🧑 ${shortCount(s.people)}` : shortCount(s.loads) + (s.people > 0 ? ` · 🧑 ${shortCount(s.people)}` : "");
    const riders = s.loads === 0 && s.people > 0;
    tiles.push({ key: "carried", value: carried, label: riders ? (s.people === 1 ? tr("rider a month") : tr("riders a month")) : s.loads === 1 && s.people === 0 ? tr("load a month") : tr("loads a month") });
    tiles.push({ key: "earned", value: `🪙 ${shortCount(s.coins)}`, label: tr("a month||coins earned") });
  }
  const why = s.health === "waiting" || s.health === "stuck" ? (s.worst ? tr("{name}: {status}", { name: s.worst.name, status: lowerFirst(s.worst.status) }) : "") : "";
  return { tiles, health: s.health, words: say(SUMMARY_HEALTH[s.health]), why, empty };
}

const lowerFirst = (t: string): string => (t && /^\p{Lu}\p{Ll}/u.test(t) ? startSmall(t) : t);

/** Where a train is on its line, in words: "At Sawmill 2", "To Sawmill 2"; "" when it has no next stop. */
export function whereWords(next: string, here: boolean): string {
  if (!next) return "";
  return here ? tr("At {place}||a train", { place: next }) : tr("To {place}||a train", { place: next });
}

/**
 * What's waiting at a stop for the line to pick up: "🪵 12 ·  4", and people for a coach "🧑 6"; "" for none.
 * `goods`: the goods the line picks up there with the units on the place's piles; `people`: riders waiting (0: none, or
 * the line takes none).
 */
export function waitingWords(goods: readonly { icon: string; n: number }[], people: number): string {
  const parts = goods.filter((g) => g.n > 0).map((g) => `${g.icon} ${shortCount(g.n)}`);
  if (people > 0) parts.push(`🧑 ${shortCount(people)}`);
  return parts.join(" · ");
}

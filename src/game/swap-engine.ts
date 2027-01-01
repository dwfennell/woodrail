import { msg, type Msg, say, tr, trn } from "../i18n";
import type { Economy } from "../economy";
import type { CarLook, Sim, Train } from "../sim";
import { isRack, type Layout } from "../track";
import { tradeBoxed } from "./engine-box";
import { anEngine, ENGINES } from "./engines";
import { speedWord } from "./train-summary";

/**
 * Swap engine (spec 2026-11-23-swap-engine.md): an engine's kind is only its look (`Sim.lookOf`; Game mode reads its
 * pull, speed, power and rack from that look each time it asks), so a swap sets the look on the same car. Same id: the
 * train keeps its line and its place on it, its wagons and loads, the engine's name, paint and lever. In Game mode each
 * kind is counted apart (`engineThing`): the new engine comes out of the toy box, or is made at the workshop there and
 * then, and the old one goes back into the box.
 */

/** The engines a train's engine can become, in the tray's order. (Not the metro's, the Royal Train's or the Flyer's: see `SPECIAL`.) */
export const SWAP_LOOKS: readonly CarLook[] = ["classic", "tank", "diesel", "electric", "express", "goods", "rack"];

/** A train of three cars in one look, with a price or a gift of its own: its engine stays as it is, and none becomes one. */
const SPECIAL: ReadonlySet<CarLook> = new Set<CarLook>(["metro", "royal", "flyer"]);

export type SwapRefusal = "none" | "moving" | "crane" | "special" | "locked" | "short" | "rack" | "same";

/** Why a swap is refused, as the card's greyed button and the sheet say it ("" for the ones nothing need say). */
export const SWAP_WHY: Record<SwapRefusal, Msg | null> = {
  none: null,
  moving: msg("Stop the train first"),
  crane: msg("Not while the crane has it"),
  special: msg("This train keeps its own engine"),
  locked: msg("Not learned yet"),
  short: msg("None left"),
  rack: msg("Bring it off the rack first"),
  same: null,
};

/** What a swap looks at: the sim, the track (racks), and the breakdown cranes' jobs. */
export interface SwapWorld {
  readonly sim: Sim;
  readonly layout: Layout;
  readonly economy: Pick<Economy, "breakdown" | "overhauls">;
}

/**
 * Game mode's rules (null: Sandbox's, where any engine goes anywhere): the blueprint an engine's look still needs, by
 * its name ("Diesel"), or null once it's learned.
 */
export interface SwapRules {
  locked(look: CarLook): string | null;
  /** The next engine in this look: how many are in the toy box; with none, what making one costs, and what's short of it (null: nothing). */
  supply(look: CarLook): { free: number; cost: string; short: string | null };
}

/** Engine `carId`'s train, if it's an engine on the track. */
function trainOf(sim: Sim, carId: number): Train | null {
  const found = sim.findCar(carId);
  return found && found.train.cars[found.index].kind === "engine" ? found.train : null;
}

/**
 * Why engine `carId` can't become `look` now (null: it can). With no `look`, the reasons that don't hang on which
 * engine it becomes (the card's button). Cheap: a few lookups, and the racks only when it stands on one.
 */
export function swapRefusal(w: SwapWorld, carId: number, look: CarLook | null, rules: SwapRules | null): SwapRefusal | null {
  const train = trainOf(w.sim, carId);
  if (!train) return "none";
  if (SPECIAL.has(w.sim.lookOf(carId)) || (look && SPECIAL.has(look))) return "special";
  if (train.derailed || train.cars.some((c) => w.economy.breakdown.jobFor(c.id) || w.economy.breakdown.jobOf(c.id))) return "crane";
  if (!w.sim.standing(train)) return "moving";
  if (!look) return null;
  if (look === w.sim.lookOf(carId)) return "same";
  if (rules && rules.locked(look)) return "locked";
  if (rules) {
    const s = rules.supply(look);
    if (s.free === 0 && s.short) return "short";
  }
  // (Game mode: standing on a rack, it would be stuck there without a rack engine. Sandbox lets any train climb.)
  if (rules && look !== "rack" && !train.cars.some((c) => c.kind === "engine" && c.id !== carId && w.sim.lookOf(c.id) === "rack")) {
    for (const id of w.sim.piecesUnder(train.id)) {
      const p = w.layout.getPiece(id);
      if (p && isRack(p.type)) return "rack";
    }
  }
  return null;
}

/** A row of the sheet: an engine the open one could become, what it does, and what's to say of it. */
export interface SwapChoice {
  readonly look: CarLook;
  /** "Tank engine". */
  readonly label: string;
  /** Game mode: "Pulls 3 · steady" ("" in Sandbox, where every engine runs alike). */
  readonly stats: string;
  /** "This one", "Learn Diesel first", "Too weak for 5 cars", …; "" for nothing. */
  readonly note: string;
  /** current: the engine it is; ok: a tap swaps it; warn: a tap swaps it, the note says what to mind; locked, short (none in the box, and one can't be made now): no tap. */
  readonly state: "current" | "ok" | "warn" | "locked" | "short";
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The sheet's rows for engine `carId`: every engine it could be, in the tray's order. Built when the sheet draws. */
export function swapChoices(w: SwapWorld, carId: number, rules: SwapRules | null): SwapChoice[] {
  const train = trainOf(w.sim, carId);
  const now = w.sim.lookOf(carId);
  // What the train's other engines pull, and its cars (engines aside): what the new one must make up.
  let others = 0;
  let cars = 0;
  for (const c of train?.cars ?? []) {
    if (c.kind !== "engine") cars++;
    else if (c.id !== carId) others += (ENGINES[w.sim.lookOf(c.id)] ?? ENGINES.classic!).pulls;
  }
  return SWAP_LOOKS.map((look) => {
    const e = ENGINES[look]!;
    const label = capital(say(e.label));
    const stats = rules ? tr("Pulls {pulls} · {speed}", { pulls: e.pulls, speed: speedWord(e.speed) }) : "";
    if (look === now) return { look, label, stats, note: tr("This one"), state: "current" };
    const needs = rules?.locked(look);
    if (needs) return { look, label, stats, note: tr("Learn {research} first", { research: needs }), state: "locked" };
    const s = rules?.supply(look);
    if (s && s.free === 0 && s.short) return { look, label, stats, note: s.short, state: "short" };
    // (Where it comes from: the toy box, or made on the tap at its price.)
    const from = s ? (s.free > 0 ? tr("{n} in the tray", { n: s.free }) : tr("Make one: {cost}", { cost: s.cost })) : "";
    const row = (note: string, state: SwapChoice["state"]): SwapChoice => ({ look, label, stats, note: [from, note].filter(Boolean).join(" · "), state });
    if (rules && others + e.pulls < cars) return row(trn(cars, "Too weak for {n} car", "Too weak for {n} cars"), "warn");
    if (rules && e.electric) return row(tr("Needs ⚡ power, else steam speed"), "ok");
    if (e.rack) return row(tr("Climbs racks"), "ok");
    return row("", "ok");
  });
}

/** Swap engine `carId` for `look`, if it may (`swapRefusal`): the look it had, or null where it was refused. */
export function swapEngine(w: SwapWorld, carId: number, look: CarLook, rules: SwapRules | null): CarLook | null {
  if (swapRefusal(w, carId, look, rules) !== null) return null;
  const was = w.sim.lookOf(carId);
  w.sim.setLook(carId, look);
  if (rules) tradeBoxed(w, look, was, rules.supply(look).free);
  return was;
}

/** "Rowan is a goods engine now", and in Game mode where the old one (`was`) went: "· the tank engine is in the tray". */
export function swappedWords(name: string, look: CarLook, was: CarLook | null = null): string {
  const engine = anEngine((ENGINES[look] ?? ENGINES.classic!).label);
  const who = name || tr("The train");
  if (was === null) return tr("{name} is {engine} now", { name: who, engine });
  return tr("{name} is {engine} now · the {old} is in the tray", { name: who, engine, old: say((ENGINES[was] ?? ENGINES.classic!).label) });
}

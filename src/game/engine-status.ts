import { lineLabel } from "./line-name";
import { STUCK_S } from "../economy/stalls";
import { canCarry, RECIPES, type Economy } from "../economy";
import { SIM_DT, type Sim, type Train, type TurnCause } from "../sim";
import { kitOf, type Layout } from "../track";
import { storeSkipText } from "./warehouse-text";
import { keptText, notLoadingText } from "./workshop-text";
import { loadHint, loadHintText } from "./chains";
import { RACK_WAIT } from "./engines";
import { legFromCursor } from "./route-path";
import { flipCursor, type Cursor } from "../sim/cursor";
import { type Msg, msg, say, tr, trn } from "../i18n";

/** Why a train can't move at all: too heavy for its engines, or electric with no power (see `cantMove`). */
export type CantMove = (train: Train) => "too-heavy" | "no-power" | null;

/** What a train is doing, as the engine card and reports see it. */
export type TrainState =
  | { kind: "derailed" }
  | { kind: "worked"; depotId: number; work: "Loading" | "Unloading" | "Loading and unloading"; onPoints?: boolean }
  | { kind: "turning-back"; cause: TurnCause; pieceId: number; done?: boolean; behind?: number }
  /** At a red signal; `holding`: held there by the player's hand, for `STUCK_S` or more (signals spec §6). */
  | { kind: "red-signal"; signalId: number; holding?: boolean; by?: number; gated?: boolean }
  /** Standing at a kit's stop (a platform) for its dwell. */
  | { kind: "at-stop"; pieceId: number }
  /** Carried by a train lift, or waiting for its platform (on it, about to go; or at its far end). */
  | { kind: "lift"; riding: boolean }
  /** Held at a lift bridge's end while its span is up for a boat. */
  | { kind: "lift-bridge" }
  | { kind: "too-heavy" }
  /** Standing short of a rack it has no rack engine to climb (`Sim.rackHeld`). */
  | { kind: "rack"; pieceId: number }
  | { kind: "no-power" }
  | { kind: "slowing" }
  | { kind: "stopped" }
  /** Held at its stop a moment so its line's trains spread out (auto-spacing): `left` seconds at most, or not known. */
  | { kind: "spacing"; line: string; left: number | null }
  /** Waiting in a passing loop or at a line end for a train of its line on the single track ahead (sections); `line`
   * "": for a train not on its line. */
  | { kind: "line-wait"; line: string; parked?: boolean; other?: boolean; by?: number }
  /** Stepped aside into a spare siding or platform to let `by` (another train, its line `line`) by (the user's A1). */
  | { kind: "aside"; line: string; by: number }
  /**
   * Held: its line has more trains than passing loops (lay `more` more for `trains` trains). `spare`: a train not on
   * the line stands on each road of one of its loops; only moving it helps.
   */
  | { kind: "needs-loop"; more: number; trains: number; spare: boolean; parked: boolean; other?: boolean; pinned?: boolean; by?: number }
  /** Waiting on one of its own line its line has no room for (held where it stands): the line is full. */
  | { kind: "full-wait"; full: { more: number; spare: boolean; parked: boolean; other: boolean; pinned: boolean }; by?: number }
  /**
   * A routed train standing short of points set for another train (routing §3.3): that train's line (its name), or ""
   * for one on no line (or a name too long for the card).
   */
  | { kind: "points-wait"; line: string; by: number; points: number }
  /** A routed train standing short of a red (pinned) switch set against its way, with its stop only the other way (§7). */
  | { kind: "red-switch"; points: number }
  /**
   * Stuck for good (economy/stalls.ts; nothing turns it back, routing §16 Q3): in a ring of waits with another train,
   * that train's line (its name; "" for none, or one too long); its line has too many trains for its room; or a parked
   * train (lever off) is in the way.
   */
  | { kind: "stuck"; why: "in-way"; line: string; loop: boolean; by: number }
  | { kind: "stuck"; why: "too-many" }
  | { kind: "stuck"; why: "parked"; by?: number }
  /** …it or the train in its way could step into a siding, but for a one-way signal (the dispatcher on: `Sections.asideShut`). */
  | { kind: "stuck"; why: "one-way"; by: number }
  | { kind: "stuck"; why: "signals"; by: number; headOn?: { loop: boolean; pair?: readonly [number, number] } }
  /** A train (`by`, maybe this one) at a signal inside a passing loop, its tail over the points (`mark`: that signal). */
  /**
   * Kept waiting by trains coming at it on a long single track with no passing place, used by `lines` lines (sections'
   * `singleTrack`): `by`, the one it waits for now; `from` and `to`, the first and last stops on that track as it would
   * run it (depot ids; −1: none there).
   */
  | { kind: "stuck"; why: "single-track"; by: number; from: number; to: number; lines: number }
  /** Standing with its lever on, for want of anything better known: `by`, the train the sim or sections say it's behind. */
  | { kind: "held-up"; by?: number }
  /**
   * Held at a red signal (or short of points) only because sections or the router keep it for another train: `by` (its
   * first engine or car), till that one has cleared the line toward `to` (its next stop's depot; −1: not known). Said
   * "Waiting for Bramble (hopper train) to clear the line to the mill" (`trainLabel`, `placeLabel`). `signalId`: the red
   * signal it stands at, when it does (as `red-signal`'s).
   */
  /** `single`: it waits for that train to clear the single line ahead (the dispatcher, one at a time: spec §2.2a). */
  | { kind: "line-wait-for"; by: number; to: number; holder: "sections" | "router" | "dispatcher"; signalId?: number; single?: boolean }
  | { kind: "starting" }
  | { kind: "running" };

/** How long after turning back at an open end a train's card still says so (s): it's running back the way it came. */
export const TURNED_SHOWN_S = 8;

/** Is this train on a route with somewhere to go (two places or more)? */
function routed(economy: Economy, train: Train): boolean {
  const route = economy.routeOfTrain(train);
  if (!route || route.stops.length < 2) return false;
  const first = route.stops[0].depotId;
  return route.stops.some((s) => s.depotId !== first);
}

/** A train told to go this recently (s) and not moving yet is just starting (the sim hasn't moved it yet). */
const STARTING_S = 0.5;

/**
 * A train told to go is "Starting" till it's up to this speed (mm/s), as long as it was told in the last few seconds
 * (`STARTING_FOR_S`; braking for a red signal later isn't starting).
 */
const STARTING_SPEED = 40;
const STARTING_FOR_S = 4;

/**
 * What a train is doing, and if it's standing with its lever on, why: being worked at a depot, turning back at the end
 * of the line, a red signal, too heavy for its engines or no power (`cantMove`), or held up by something else.
 * Worked out when asked (the card, a report), never per frame.
 */
export function trainState(sim: Sim, economy: Economy, train: Train, lever: number, cantMove: CantMove | null = null): TrainState {
  if (train.derailed) return { kind: "derailed" };
  // Turned back where the track just stops (a gap the player can't see): said first, over a depot's work there, and
  // while it runs back the way it came, so the card doesn't just read "Running".
  const turn = train.lastTurn;
  const turning = train.turnback >= 0 && turn !== undefined;
  // (Once it's running back, only for a train with nowhere to go but on: one on a route says where it's off to, not
  // "the track ends here" mid-line for seconds after, QA 2026-11-03 #12.)
  if (turn?.cause === "open-end" && (turning || ((sim.ticks - turn.tick) * SIM_DT < TURNED_SHOWN_S && !routed(economy, train)))) {
    // `done`: already running back the way it came.
    return { kind: "turning-back", cause: "open-end", pieceId: turn.pieceId, done: !turning };
  }
  // Being worked by a crane comes next: at a depot at the end of the line the train also waits to turn back.
  const depot = economy.servingDepot(train.id);
  if (depot) {
    // What's being done for this train here (a Drop stop only unloads), or else what the depot does.
    const w = economy.workFor(train.id, depot);
    const r = RECIPES[depot.role];
    const loads = w ? w.load : r.gives.length > 0;
    const unloads = w ? w.unload : r.takes.length > 0;
    // not shown: ids, said by `workedText`
    return { kind: "worked", depotId: depot.id, work: loads && unloads ? "Loading and unloading" : unloads ? "Unloading" : "Loading", onPoints: economy.standsOnPoints(train.id) !== null };
  }
  // (No room to turn round, another train in the way, and said stuck: the stuck card below, not "turning back".)
  const turnStuck = train.turnback >= 0 && sim.heldHow(train.id) === "turn" && train.cars.some((c) => c.kind === "engine" && economy.traffic.intentOf(c.id).stuck);
  if (train.turnback >= 0 && !turnStuck) {
    // (Close behind a train standing at the line's end (§16 Q9): that one is its end of the line, said by name.)
    const behind = sim.turnedBehind(train);
    return { kind: "turning-back", cause: turn?.cause ?? "buffer", pieceId: turn?.pieceId ?? -1, ...(behind >= 0 ? { behind } : {}) };
  }
  const stopAt = economy.kitStops.dwellingAt(train.id);
  if (stopAt !== -1) return { kind: "at-stop", pieceId: stopAt };
  const lift = sim.liftState(train.id);
  if (lift) return { kind: "lift", riding: lift === "riding" };
  if (sim.bridgeWait(train.id)) return { kind: "lift-bridge" };
  if (lever !== 0) {
    const rack = sim.rackHeld(train.id);
    if (rack !== -1) return { kind: "rack", pieceId: rack };
  }
  // (At a red that won't clear, said stuck (a ring of signals: each train at a red for the next), the stuck card below
  // says so and what to do, not "Waiting at a red signal". Else the player's own held signal is theirs to let go; and a
  // red only because sections or the router keep it for another train names that train and where it's going (QA
  // 2026-11-06: "Waiting at a red signal", its way clear, for a hopper shuttle).)
  if (sim.atRedSignal(train.id) && !train.cars.some((c) => c.kind === "engine" && economy.traffic.intentOf(c.id).stuck)) {
    // (Why it's red, for the card: the train in its block, or the one sections keep it red for (a car id).)
    // (Held at red by hand: that's the reason, whoever is in the block.)
    const cause = sim.redHeldByHand(train.id) ? { by: -1, gated: false } : sim.redCause(train.id);
    const causeCar = cause.by >= 0 ? (sim.getTrain(cause.by)?.cars[0]?.id ?? -1) : -1;
    const red: TrainState = { kind: "red-signal", signalId: sim.redSignalAhead(train.id), holding: sim.redHeldByHand(train.id) && sim.redWaitSeconds(train.id) >= STUCK_S, ...(causeCar >= 0 ? { by: causeCar, gated: cause.gated } : {}) };
    if (sim.redHeldByHand(train.id)) return red;
    // (The signal it stands at kept, for the card's Show of it.)
    const held = lineWaitFor(economy, train);
    return held?.kind === "line-wait-for" ? { ...held, signalId: red.signalId } : red;
  }
  if (lever === 0) return train.speed > 1 ? { kind: "slowing" } : { kind: "stopped" };
  // Held a moment at its stop so its line's trains spread out.
  for (const car of train.cars) {
    const wait = economy.spacingWait(car.id);
    if (wait) return { kind: "spacing", line: wait.line.name, left: wait.left };
  }
  // Stuck for good: in a ring of waits, or its line's held train in the way (stalls.ts).
  if (train.speed < 1)
    for (const car of train.cars) {
      const s = car.kind === "engine" ? economy.traffic.intentOf(car.id).stuck : null;
      if (!s) continue;
      // (No way on to its stop: said below, `held-up`, naming the stop.)
      if (s.kind === "no-way") break;
      if (s.kind === "too-many") {
        // (A loop taken by a train not on the line: that's what to move. Pinned so no one passes: the line's own card
        // says to unpin, plainer.)
        const full = economy.sections.fullness(car.id);
        if (full && (full.spare || full.parked)) return { kind: "stuck", why: "parked", by: spareBy(economy, car.id) };
        if (full?.pinned) break;
        return { kind: "stuck", why: "too-many" };
      }
      if (s.kind === "parked") return { kind: "stuck", why: "parked", by: s.by };
      if (economy.sections.asideShut(car.id) || economy.sections.asideShut(s.by)) return { kind: "stuck", why: "one-way", by: s.by };
      if (s.kind === "signals") return { kind: "stuck", why: "signals", by: s.by, headOn: s.headOn };
      // (Kept waiting on a long single track that lines share, with nowhere on it to pass: that, and where it runs.)
      const single = economy.sections.singleTrack(car.id);
      if (single) {
        const stops: number[] = [];
        for (const p of single.pieces) {
          const d = economy.depotAtPiece(p);
          if (d && stops[stops.length - 1] !== d.id) stops.push(d.id);
        }
        const from = stops[0] ?? -1;
        const to = stops.length > 1 ? stops[stops.length - 1] : -1;
        return { kind: "stuck", why: "single-track", by: s.by, from, to, lines: single.lines };
      }
      return { kind: "stuck", why: "in-way", line: lineNameOf(sim, economy, s.by), loop: s.loop, by: s.by };
    }
  // Stepped aside into a spare siding or platform, going in or waiting there, to let a train coming the other way by.
  for (const car of train.cars) {
    const by = car.kind === "engine" ? economy.traffic.intentOf(car.id).aside : -1;
    if (by >= 0) return { kind: "aside", line: lineNameOf(sim, economy, by), by };
  }
  // Held by the dispatcher for another train (dispatcher spec §8 step 2, with it on): who it waits for.
  if (train.speed < 1 && train.cars.some((c) => c.kind === "engine" && economy.traffic.dispatches(c.id)))
    for (const car of train.cars) {
      const d = car.kind === "engine" ? economy.traffic.intentOf(car.id).held : null;
      if (d) return { kind: "line-wait-for", by: d.by, to: nextStopOf(economy, car.id), holder: "dispatcher", ...(d.single ? { single: true } : {}) };
    }
  // Waiting short of points: set for another train, or a red switch against its way (the router's wait).
  if (train.speed < 1)
    for (const car of train.cars) {
      const w = car.kind === "engine" ? economy.traffic.intentOf(car.id).points : null;
      if (!w) continue;
      if (w.kind === "pinned") return { kind: "red-switch", points: w.pieceId };
      return { kind: "points-wait", line: lineNameOf(sim, economy, w.by), by: w.by, points: w.pieceId };
    }
  // Waiting for a train of its line on the single track ahead, or held for want of a passing loop (sections).
  if (train.speed < 1)
    for (const car of train.cars) {
      const w = economy.traffic.intentOf(car.id).block;
      if (!w) continue;
      if (w.kind === "room") {
        const by = w.spare || w.parked ? spareBy(economy, car.id) : undefined;
        return { kind: "needs-loop", more: w.more, trains: w.trains, spare: w.spare, parked: w.parked, other: w.other, pinned: w.pinned, by };
      }
      // (One with room waiting a moment for a line-mate: just that, though the line be full.)
      const lineId = economy.lineIdOf.get(car.id);
      const line = lineId === undefined ? undefined : economy.lines.get(lineId);
      // (Waiting on a train not on its line: say so; it isn't one of the line's.)
      const other = w.kind === "section" || w.kind === "slot" || w.kind === "facing" ? w.engine : -1;
      // (Its line looked up by its engine: the id waited on may be any of its cars, a wagon at its front once reversed.)
      const otherCars = other >= 0 ? (sim.findCar(other)?.train.cars ?? []) : [];
      const otherEngine = otherCars.find((c) => economy.lineIdOf.has(c.id))?.id ?? otherCars.find((c) => c.kind === "engine")?.id ?? other;
      if (other >= 0 && economy.lineIdOf.get(otherEngine) !== lineId) {
        // (One left standing, its lever off: only moving it helps.)
        const o = sim.findCar(other)?.train;
        const parked = !!o && o.speed < 1 && !o.cars.some((c) => c.kind === "engine" && c.lever !== 0);
        // (Another line's: "another train", and it'll go.)
        const otherLine = economy.lineIdOf.get(otherEngine);
        if (otherLine !== undefined && !parked) return { kind: "line-wait", line: "", parked, other: true, by: other };
        return { kind: "line-wait", line: "", parked, by: other };
      }
      // (Waiting on one of its own the line has no room for: the line's full, and that's what to do something about.)
      if (other >= 0 && economy.sections.heldForRoom(otherEngine)) {
        const full = economy.sections.fullness(car.id);
        if (full) return { kind: "full-wait", full, by: full.spare || full.parked ? spareBy(economy, car.id) : undefined };
      }
      return { kind: "line-wait", line: line?.name ?? "line" };
    }
  if (train.speed < 1) {
    const why = cantMove?.(train) ?? null;
    if (why) return { kind: why };
    // Getting going (moving, but under 1 mm/s yet), or told to go a moment ago: not held up.
    const justSet = train.leverTick !== undefined && (sim.ticks - train.leverTick) * SIM_DT < STARTING_S;
    if (train.speed > 0 || justSet) return { kind: "starting" };
    // (Behind another train, by the sim's or sections' word: that's who's in the way.)
    const behind = economy.traffic.behindOf(train.id);
    const t = behind === null ? undefined : sim.getTrain(behind);
    return t ? { kind: "held-up", by: carNameOf(t) } : { kind: "held-up" };
  }
  // Gathering speed after Go.
  if (train.speed < STARTING_SPEED && train.leverTick !== undefined && (sim.ticks - train.leverTick) * SIM_DT < STARTING_FOR_S) return { kind: "starting" };
  return { kind: "running" };
}

/**
 * The longest line name the points wait and the stuck card name (two lines at 360 px, every colour's own name fits);
 * longer, they say "another train".
 */
const POINTS_NAME = 12;

/** The name of the line a train (any of its cars) runs, for a short text; "" for none, or one too long. */
function lineNameOf(sim: Sim, economy: Economy, carId: number): string {
  const by = sim.findCar(carId)?.train.cars.find((c) => economy.lineIdOf.has(c.id))?.id;
  const name = by === undefined ? undefined : economy.lines.get(economy.lineIdOf.get(by)!)?.name;
  return name && name.length <= POINTS_NAME ? name : "";
}

/**
 * The toast for a lever tap on points set for a routed train (`by`, an engine): they stay set for it, and go the
 * player's way once it has passed (routing §16 Q1). Three lines at most at 360 px.
 */
export function pointsSetFor(economy: Economy, by: number): string {
  const name = lineNameOf(economy.sim, economy, by);
  return tr("Set for {train}. They'll switch to your way after it passes", { train: name ? lineTrain(name) : tr("a train") });
}

/** A train not on the line stands on each road of a passing loop: no loop laid elsewhere gets past it. */
const SPARE_CUT = msg("a parked train is in the way. Move it");

/**
 * Who's in a waiting or stuck train's way, for its card: the train (a car of it: its engine, or its first car when it
 * has none; −1 for none, a red switch alone), the points it waits at (−1: none), and how that train stands: running a
 * line ("line"), running with no route ("running"), standing with its lever on ("stopped"), or left with its lever off
 * ("parked"). `line`: its line's name ("" none, or too long for the card). From the card's own wait (`trainState`:
 * sections' waits, `Router.waitOf`, `Sim.heldBy`, stalls.ts), so what the card says and what Show shows agree.
 */
export interface Blocker {
  car: number;
  points: number;
  how: "line" | "running" | "stopped" | "parked";
  line: string;
}

/** Held only for another train by sections or the router (a wait naming it): `line-wait-for`, else null. */
function lineWaitFor(economy: Economy, train: Train): TrainState | null {
  for (const car of train.cars) {
    if (car.kind !== "engine") continue;
    // (The dispatcher on (§8 step 2): its holds are the waits.)
    const intent = economy.traffic.intentOf(car.id);
    const on = economy.traffic.dispatches(car.id);
    if (on) {
      const d = intent.held;
      if (d) return { kind: "line-wait-for", by: d.by, to: nextStopOf(economy, car.id), holder: "dispatcher", ...(d.single ? { single: true } : {}) };
    }
    // (Sections' waits are none of its business with the dispatcher on: it holds no one then.)
    const w = on ? null : intent.block;
    const by = w && "engine" in w && w.engine >= 0 ? w.engine : -1;
    const r = by === -1 ? intent.points : null;
    const rb = r && r.kind === "points" ? r.by : -1;
    if (by === -1 && rb === -1) continue;
    return { kind: "line-wait-for", by: by !== -1 ? by : rb, to: nextStopOf(economy, car.id), holder: by !== -1 ? "sections" : "router" };
  }
  return null;
}

/** The depot a routed engine heads for next (its stop, not one it's at); −1: none. */
function nextStopOf(economy: Economy, engineCarId: number): number {
  const r = economy.routeOf(engineCarId);
  if (!r || r.stops.length === 0) return -1;
  let i = r.next % r.stops.length;
  if (r.at) i = (i + 1) % r.stops.length;
  return r.stops[i].depotId;
}

/** What a train is, after its wagons: a car kind's word. */
const TRAIN_WORDS: Partial<Record<string, Msg>> = {
  hopper: msg("hopper train"),
  passenger: msg("passenger train"),
  timber: msg("timber train"),
  van: msg("goods train"),
  tanker: msg("tanker train"),
  oiltank: msg("oil train"),
  reefer: msg("cold-goods train"),
  carrier: msg("car carrier"),
  mailvan: msg("mail train"),
  sortvan: msg("mail train"),
  crane: msg("breakdown crane"),
  cleaner: msg("track cleaner"),
  cage: msg("animal train"),
};

/**
 * A train as the card names it: its engine's name and what it is, "Bramble (hopper train)" (an engine alone: "Bramble
 * (engine)"); with no engine, "the hopper train". Never an id. For any status reason that names another train.
 */
export function trainLabel(sim: Sim, carId: number): string {
  const t = sim.findCar(carId)?.train;
  if (!t) return tr("another train");
  const engine = t.cars.find((c) => c.kind === "engine");
  const wagon = t.cars.find((c) => c.kind !== "engine" && c.kind !== "caboose");
  const what = wagon ? say(TRAIN_WORDS[wagon.kind] ?? msg("train")) : tr("engine");
  const name = engine ? sim.nameOf(engine.id) : "";
  return name ? tr("{name} ({train})", { name, train: what }) : tr("the {train}", { train: what });
}

/** A place as the card names it ("the mill", "Elderwick station"): the card's own naming of a depot; "" when −1. */
export function placeLabel(nameOf: (depotId: number) => string, depotId: number): string {
  return depotId < 0 ? "" : nameOf(depotId);
}

/** The car a train is named by in waits (as sections and stalls name trains): its first engine, or its first car. */
function carNameOf(t: Train): number {
  return t.cars.find((c) => c.kind === "engine")?.id ?? t.cars[0].id;
}

/** A train not on the engine's line standing on a road of one of its loops (the one to move), if sections know it. */
function spareBy(economy: Economy, engine: number): number | undefined {
  const by = economy.sections.spareOn(engine);
  return by === -1 ? undefined : by;
}

/** The blocker named by a car of it (any car: its train is looked up), and the points it's waited for at. */
export function blockerAt(sim: Sim, economy: Economy, car: number | undefined, points = -1): Blocker | null {
  const t = car === undefined || car < 0 ? undefined : sim.findCar(car)?.train;
  if (!t) return points >= 0 ? { car: -1, points, how: "line", line: "" } : null;
  const leverOn = t.cars.some((c) => c.kind === "engine" && c.lever !== 0);
  const onLine = t.cars.some((c) => economy.lineIdOf.has(c.id));
  // (Standing held by something (another train, a signal, too heavy to move) is "stopped"; turning back at the end
  // of the track, or at a stand a moment as it changes way, it's under way.)
  const standing = t.speed < 1 && !(t.turnback >= 0 && sim.heldHow(t.id) !== "turn") && (economy.traffic.behindOf(t.id) !== null || sim.atRedSignal(t.id) || (sim.topSpeed?.(t) ?? 1) === 0 || t.cars.some((c) => {
      if (c.kind !== "engine") return false;
      const i = economy.traffic.intentOf(c.id);
      return i.block !== null || i.points !== null;
    }));
  const how = t.speed < 1 && !leverOn ? "parked" : onLine ? "line" : standing ? "stopped" : "running";
  return { car: carNameOf(t), points, how, line: lineNameOf(sim, economy, t.cars[0].id) };
}

/** Who's in the way of a train in this state (null: nobody it waits on, or not waiting). */
export function blockerOf(sim: Sim, economy: Economy, s: TrainState): Blocker | null {
  switch (s.kind) {
    case "line-wait":
    case "aside":
    case "needs-loop":
    case "full-wait":
    case "held-up":
    case "line-wait-for":
      return blockerAt(sim, economy, s.by);
    case "stuck":
      return s.why === "too-many" ? null : blockerAt(sim, economy, s.by);
    case "points-wait":
      return blockerAt(sim, economy, s.by, s.points);
    case "red-signal":
      return s.by === undefined ? null : blockerAt(sim, economy, s.by);
    case "red-switch":
      return blockerAt(sim, economy, undefined, s.points);
    default:
      return null;
  }
}

/** A train in a head-on as a card names it (`blockerName`), standing, said as under way (it isn't parked). */
function facingName(sim: Sim, economy: Economy, car: number, placeOf: (carId: number) => string): string {
  const b = blockerAt(sim, economy, car);
  if (!b) return tr("another train");
  const place = b.car >= 0 && (!b.line || b.how === "parked" || b.how === "stopped") ? placeOf(b.car) : "";
  return blockerName(b.how === "stopped" ? { ...b, how: "running" } : b, place);
}

/**
 * A line's train as a card names it, by the line's name as the player wrote it: "the train on the Blue line" for a
 * name that says it's a line, else "the Passengers line's train" (it read "the train on the Passengers": Wren's map,
 * 2026-11-18).
 */
export function lineTrain(line: string): string {
  return /\bline$/i.test(line.trim()) ? tr("the train on the {line}", { line: lineLabel(line) }) : tr("the {line} line's train", { line: lineLabel(line) });
}

/**
 * A blocker as the card names it: by its line ("the train on the Blue line", `lineTrain`), else by where it is
 * (`place`: "Elder", "the sawmill"; "" when nowhere's near), and how it stands ("the train parked by Elder"). Never an id.
 */
export function blockerName(b: Blocker, place: string): string {
  if (b.how === "parked") return place ? tr("the train parked by {place}", { place }) : tr("a parked train");
  if (b.how === "stopped") return place ? tr("the train stopped by {place}", { place }) : tr("a stopped train");
  if (b.line) return lineTrain(b.line);
  if (b.how === "running") return place ? tr("the train by {place}", { place }) : tr("a train with no route");
  return tr("another train");
}

/** "… is in the way", and what to do: a train left standing is moved; one running with no route has none to keep to. */
function inTheWay(b: Blocker, place: string): string {
  const train = blockerName(b, place);
  if (b.how === "parked" || b.how === "stopped") return tr("{train} is in the way. Move it", { train });
  if (b.how === "running" && place) return tr("{train} is in the way. It has no route", { train });
  return tr("{train} is in the way", { train });
}

/** Why a full line's train can't get on: lay loops, or (a loop taken by trains not on the line) move one. */
function fullText(full: { more: number; spare: boolean; parked: boolean; other: boolean; pinned: boolean }, who: Blocker | null = null, place = ""): string {
  if (full.spare && who) return inTheWay(who, place);
  if (full.spare) return say(full.other ? OTHER_CUT : SPARE_CUT);
  if (full.pinned) return say(UNPIN);
  const fix = trn(full.more, "the line is full. Lay {n} more passing loop", "the line is full. Lay {n} more passing loops");
  return full.parked ? orMove(fix, full.other) : fix;
}

/** A loop on the line pinned so every train takes the same road: no passing place till it's unpinned. */
const UNPIN = msg("unpin the passing loop's switches so trains can pass");

/** The same, when the train to blame is another line's, running it (it's waiting, not left there): "another train". */
const OTHER_CUT = msg("another train is in the way. Move it");

/**
 * A train not on the line standing in one of its passing loops (`other`: another line's, running it): moving it gives
 * the loop back, as laying one would.
 */
const orMove = (fix: string, other?: boolean): string => (other ? tr("{fix}, or move the other train", { fix }) : tr("{fix}, or move the parked train", { fix }));
/** A line with a train too many: the quick fix, the card's Remove (highlighted beside it). */
const orRemove = (fix: string): string => tr("{fix}, or remove a train", { fix });

/** The fix for a line end too short for a train to turn in and come out the other way (`shortSkipOf`). */
export const SHORT_END_FIX = msg("Lengthen it, or take a car off");


/** A stop passed over, or none in reach, for a line end too short for the train (`Economy.shortSkipOf`): what its card says. */
function shortEndText(short: { depotId: number; at: number }, nameOf: (depotId: number) => string): string {
  const end = placeLabel(nameOf, short.at);
  const place = nameOf(short.depotId);
  const fix = say(SHORT_END_FIX);
  return end
    ? tr("Can't reach {place}: the line end at {end} is too short for it to turn and take the other road. {fix}", { place, end, fix })
    : tr("Can't reach {place}: a line end on the way is too short for it to turn and take the other road. {fix}", { place, fix });
}
/** The fix for a stop on another railway than its line's train (`Economy.apartSkipOf`). */
export const APART_FIX = msg("Join its track to this line's, or take it off the line");

/**
 * The name of a routed train's next stop (standing at one, the stop after) when no way leads from its front to any of
 * its tracks, whatever the switches, the way it would go; null when one does, or it has none. A walk of the track: only
 * for a card saying why a train stands, not per tick.
 */
function noWayTo(sim: Sim, economy: Economy, engineCarId: number, nameOf: (depotId: number) => string): string | null {
  const found = sim.findCar(engineCarId);
  const r = economy.routeOf(engineCarId);
  if (!found || !r || r.stops.length === 0) return null;
  const n = r.stops.length;
  let i = r.next % n;
  if (r.at) {
    const here = r.stops[i].depotId;
    for (let k = 0; k < n && r.stops[i].depotId === here; k++) i = (i + 1) % n;
  }
  const d = economy.liveDepot(r.stops[i].depotId);
  if (!d) return null;
  const t = found.train;
  const engine = t.cars[found.index];
  const way = (engine.lever || 1) * engine.facing;
  const front: Cursor = { ...(way > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]) };
  if (way < 0) flipCursor(economy.layout, front);
  for (const p of economy.reachableTracks(d)) if (front.pieceId === p || legFromCursor(economy.layout, front, p) !== null) return null;
  return nameOf(d.id);
}

/** Held by the dispatcher with no way on round its line from where it stands (`Dispatcher.noWayOn`): what its card says. */
export const NO_WAY_ON = msg("Waiting: no way on round its line from here, though no train is in the way. A stop further on may be out of reach: check its line");

/** A stop passed over as it's on another railway than the train (`Economy.apartSkipOf`): what its card says. */
export function apartText(apart: { depotId: number; none?: true }, nameOf: (depotId: number) => string): string {
  const of = { place: nameOf(apart.depotId), fix: say(APART_FIX) };
  return apart.none ? tr("Can't reach {place}: no track joins it to the track this train is on. {fix}", of) : tr("Skips {place}: no track joins it to the track this train is on. {fix}", of);
}

/** The fix for a signal inside a passing loop holding a train over the points (issue #31): the engine and signal cards. */
/** The fix for a train kept waiting on a long single track lines share (`single-track`): somewhere to pass. */
export const SINGLE_TRACK_FIX = msg("A passing loop in the middle lets trains pass");

/** The lasting fix for two lines' trains nose to nose on track they share: a loop they both fit in. */
export const HEAD_ON_FIX = msg("A longer loop lets them pass");

/** Said once ever, when a line's trains wait for each other on a long stretch a signal could split (signals spec §7). */
export const FOLLOW_TIP = msg("Trains on this line wait for the whole stretch. A signal here lets them follow · Show me where");

/**
 * What a train is doing, in a few words for its engine's card: off the rails, being worked at a depot, turning back,
 * waiting at a red signal, too heavy or without power, stopped, held up, or on its way (to the next stop on its route,
 * if it has one). `nameOf` names a depot (a stop, a town's station).
 */
export function engineStatus(
  sim: Sim,
  economy: Economy,
  engineCarId: number,
  nameOf: (depotId: number) => string,
  cantMove: CantMove | null = null,
  placeOf: (carId: number) => string = () => "",
): string {
  return engineView(sim, economy, engineCarId, nameOf, cantMove, placeOf).status;
}

/** What an engine's card shows of its train (`engineView`). */
export interface EngineView {
  status: string;
  blocker: Blocker | null;
  addStop?: number;
  crowded?: true;
  /** The status says it's just setting off, or it's stuck: for what the card does then (never read off the words). */
  says?: "starting" | "stuck";
}

/**
 * The engine card's status line and who's in the train's way (`blocker`, for its Show button and the fix it offers),
 * worked out together from one `trainState`, so the two always agree. `placeOf` says where a train is ("Elder"), for
 * naming one with no line.
 */
export function engineView(
  sim: Sim,
  economy: Economy,
  engineCarId: number,
  nameOf: (depotId: number) => string,
  cantMove: CantMove | null = null,
  placeOf: (carId: number) => string = () => "",
  loadHints = false,
): EngineView {
  const found = sim.findCar(engineCarId);
  if (!found) return { status: "", blocker: null };
  const s = trainState(sim, economy, found.train, found.train.cars[found.index].lever, cantMove);
  // A breakdown crane's own train at work, or a train one is coming for: what the crane is doing.
  const crane = craneStatus(economy, found.train);
  if (crane) return { status: crane, blocker: null };
  // Standing (or turning back) beside a warehouse it can't trade with: why nothing happens, and what to do (no one is in
  // its way, so no Show).
  if (s.kind === "stopped" || s.kind === "slowing" || s.kind === "held-up" || (s.kind === "turning-back" && s.cause !== "open-end")) {
    if (economy.storeItSkips(found.train.id)) return { status: storeSkipText(!!economy.routeOfTrain(found.train)), blocker: null };
  }
  // Passing (or standing at) a stop that takes goods it carries, and keeping them: why (not on its route, full, set to
  // share, not needed now). Each stop takes what it takes in turn; nothing is held back for one further on.
  // Running on past a stop of its line on another railway (no track joins them): said before the goods it passes, as
  // the line itself needs the player (the user's 2026-11-26 map: "Not loading flour at the mill: the warehouse is full"
  // for a warehouse the train could never get to).
  if (s.kind === "running") {
    const apart = economy.apartSkipOf(engineCarId);
    if (apart) return { status: apartText(apart, nameOf), blocker: null };
  }
  if (s.kind === "running" || s.kind === "stopped" || s.kind === "slowing" || s.kind === "held-up" || s.kind === "starting") {
    const kept = economy.keptAt(found.train.id);
    if (kept) {
      const held = kept.why === "school" ? economy.heldForSchool(found.train.id, kept.kind) : 0;
      // (Not a stop on its line: the card offers to add it, one tap. Audit F15.)
      return { status: keptText(kept.why, kept.kind, kept.depot.role, nameOf(kept.depot.id), held), blocker: null, ...(kept.why === "not-stop" ? { addStop: kept.depot.id } : {}) };
    }
    // Beside goods it won't load: no wagon of its carries them ("Needs a hopper for stone", in both modes: a player
    // with log flatbeds at a quarry wasn't told why nothing happened), or (Sandbox's chain hints) it doesn't stop here
    // or its wagons are set to Off for them.
    if (s.kind !== "starting" && found.train.cars.some((c) => c.kind !== "engine")) {
      const route = economy.routeOfTrain(found.train);
      const hint = loadHint(found.train, (id) => economy.depotAtPiece(id), route ? route.stops.map((x) => x.depotId) : null, (car, kind) => economy.carTakes(car, kind));
      // (Not a stop on its line: the card offers to add it, as for "Not dropping…".)
      // (Outside the chain hints, only wrong wagons, and only for a goods train standing at an industry with nothing
      // else to do there: not a coach train passing, nor one unloading at a town that also gives mail.)
      const plainly = hint?.why === "wagon" && s.kind !== "running" && hint.depot.role !== "town" && found.train.cars.some((c) => canCarry(c.kind)) && !economy.hasWorkAt(found.train.id, hint.depot);
      if (hint && (loadHints || plainly)) return { status: loadHintText(hint, nameOf(hint.depot.id)), blocker: null, ...(hint.why === "not-stop" ? { addStop: hint.depot.id } : {}) };
    }
    // (After the chain hints: they're about goods beside it now.)
    // Heading for (or standing at) a stop where it won't pick up a good it could: why, from the rule that decides it
    // (a later stop with no room, no wagon for it, none there). The user, 2026-11-06: a train passed its sawmill empty.
    // (Not over a held-up train's "Waiting: … in the way": what holds it comes first.)
    if (s.kind === "running" || s.kind === "slowing" || s.kind === "stopped") {
      const not = economy.notLoadingAt(found.train.id);
      if (not) return { status: notLoadingText(not.why, not.kind, nameOf(not.depot.id), not.taker ? nameOf(not.taker.id) : "", not.takerRoom, not.store ? nameOf(not.store.id) : ""), blocker: null };
    }
  }
  // (Itself the train at the signal inside the loop: nobody else to show.)
  const blocker = blockerOf(sim, economy, s);
  // (Where it is, asked only for one with no line to be named by: a train on a line is named by that.)
  const place = blocker && blocker.car >= 0 && (!blocker.line || blocker.how === "parked" || blocker.how === "stopped") ? placeOf(blocker.car) : "";
  // A line with a train too many (no passing loop for it): a loop is the lasting fix, but taking a train off the track
  // is the quick one, offered on the card (QA 2026-11-04: two engines on the starter line). (Leaving the line isn't:
  // the train still stands on its one track.)
  const crowded = (s.kind === "stuck" && s.why === "too-many") || (s.kind === "needs-loop" && !s.spare && !s.pinned && s.more > 0);
  // (Kept waiting on a long single track is a stuck state said as a wait.)
  const says = s.kind === "starting" ? "starting" : s.kind === "stuck" && s.why !== "single-track" ? "stuck" : undefined;
  return { status: statusText(sim, economy, engineCarId, s, nameOf, blocker, place, placeOf), blocker, ...(crowded ? { crowded: true as const } : {}), ...(says ? { says } : {}) };
}

/** What a breakdown crane is doing, said on its own train's card and on the card of the train it's for; null: none. */
export function craneStatus(economy: Economy, train: Train): string | null {
  const b = economy.breakdown;
  if (!b.busy) return null;
  const own = train.cars.find((c) => c.kind === "crane");
  const job = own ? b.jobOf(own.id) : undefined;
  if (job) {
    if (job.phase === "drive") return job.kind === "rerail" ? tr("Breakdown crane: on its way to a derailed train") : tr("Breakdown crane: on its way to a train in the way");
    if (job.phase === "home") return tr("Breakdown crane: going back to where it set out from");
    return job.kind === "rerail" ? tr("Breakdown crane: lifting a train back on the track") : tr("Breakdown crane: lifting a train off the line");
  }
  const coming = b.jobFor(train.cars[0].id);
  if (!coming) return null;
  if (coming.phase === "drive") return coming.kind === "rerail" ? tr("Off the rails: the breakdown crane is on its way") : tr("The breakdown crane is coming to lift it off the line");
  return coming.kind === "rerail" ? tr("The breakdown crane is lifting it back on the track") : tr("The breakdown crane is lifting it off the line");
}

/** Why it waits, or is stuck: `why` a part of a sentence ("a parked train is in the way. Move it"). */
const waiting = (why: string): string => tr("Waiting: {why}", { why });
const stuck = (why: string): string => tr("Stuck: {why}", { why });

/** "Loading at the mill". */
function workText(work: Extract<TrainState, { kind: "worked" }>["work"], place: string): string {
  switch (work) {
    case "Loading":
      return tr("Loading at {place}", { place });
    case "Unloading":
      return tr("Unloading at {place}", { place });
    // not shown: an id
    case "Loading and unloading":
      return tr("Loading and unloading at {place}", { place });
  }
}

/** The words for a state (`engineView`; exported for the check that English is unchanged, src/i18n/english.test.ts). */
export function statusText(sim: Sim, economy: Economy, engineCarId: number, s: TrainState, nameOf: (depotId: number) => string, who: Blocker | null, place: string, placeOf: (carId: number) => string = () => ""): string {
  const found = sim.findCar(engineCarId)!;
  switch (s.kind) {
    case "derailed":
      // (A crane coming for it: `craneStatus`, said first.)
      return tr("Off the rails: Rerail puts it back");
    case "worked":
      // (Load in place: no spot there clears the points, so it stands on them as it loads.)
      return s.onPoints ? tr("{status}: too long for its yard, its tail is on the points", { status: workText(s.work, nameOf(s.depotId)) }) : workText(s.work, nameOf(s.depotId));
    case "turning-back":
      if (s.behind !== undefined && s.behind >= 0) return tr("Turning back: {train} is at the line's end", { train: trainLabel(sim, s.behind) });
      // (Running back, it's no longer where the track ends: "back there".)
      if (s.cause === "open-end") return s.done ? tr("Turned back: the track ends back there") : tr("Turning back: the track ends here");
      // (Its line ends at this stop, though the track runs on: the way to its next stop is back the way it came.)
      if (s.cause === "stop") {
        const d = economy.depotAtPiece(s.pieceId);
        return d ? tr("Turning back: the line ends at {place}", { place: nameOf(d.id) }) : tr("Turning back at the end of the line");
      }
      // (A train on no line among a managed line's trains (one taken off it, say): that line's end is none of its, so
      // plainly the track ends. On its own, a buffer is the end of its line, the player's own choice.)
      return !economy.lineIdOf.has(engineCarId) && economy.sections.managing(engineCarId) ? tr("Turning back: the track ends here") : tr("Turning back at the end of the line");
    case "red-signal":
      if (s.holding) return tr("Waiting at a signal you're holding at red. Tap it, then Auto");
      // (Who it's red for, by name: "the train on the Red line" in the block ahead, or the one it's kept for. A user,
      // 2026-11-16: "why is Dandelion waiting at a red signal? I don't see what that should be red.")
      if (who && who.car >= 0) return s.gated ? tr("Waiting at a red signal kept for {train}", { train: blockerName(who, place) }) : tr("Waiting at a red signal: {train} is in the block ahead", { train: blockerName(who, place) });
      return tr("Waiting at a red signal");
    case "at-stop": {
      const type = economy.layout.getPiece(s.pieceId)?.type;
      const stop = type && kitOf(type)?.name;
      return stop ? tr("Calling at the {stop}", { stop: say(stop) }) : tr("Calling at the stop");
    }
    case "lift":
      return s.riding ? tr("Riding the train lift") : tr("Waiting for the train lift");
    case "lift-bridge":
      return tr("Waiting: the lift bridge is up for a boat");
    case "rack":
      return say(RACK_WAIT);
    case "too-heavy":
      return tr("Too heavy for its engine: take a car off, or add an engine");
    case "no-power":
      return tr("No power: a power station needs coal");
    case "slowing":
      return tr("Slowing to a stop");
    case "starting":
      return tr("Starting");
    case "stopped": {
      // (Stood, its levers off, for none of its stops in reach past a line end too short for it: said, as running.)
      const short = economy.shortSkipOf(engineCarId);
      if (short?.stood) return shortEndText(short, nameOf);
      return tr("Stopped");
    }
    case "spacing":
      // (A countdown, in whole seconds, where it's known: behind another train it waits for that one to go.)
      return s.left !== null && s.left >= 1 ? tr("Spacing out from the other {line} trains · {n} s", { line: lineLabel(s.line), n: Math.ceil(s.left) }) : tr("Spacing out from the other {line} trains", { line: lineLabel(s.line) });
    case "aside":
      if (s.line) return tr("Letting the {line} train by", { line: lineLabel(s.line) });
      return who && who.car >= 0 ? tr("Letting {train} by", { train: blockerName(who.how === "stopped" ? { ...who, how: "running" } : who, place) }) : tr("Letting another train by");
    case "line-wait":
      if (s.line) return tr("Waiting for the {line} train", { line: lineLabel(s.line) });
      if (who && who.car >= 0) return waiting(inTheWay(who, place));
      // (Not parked: running, or another line's train, it'll go; the card says only that it's in the way, meanwhile.)
      if (s.other) return tr("Waiting: another train is in the way");
      return s.parked ? waiting(say(SPARE_CUT)) : tr("Waiting: a train not on the line is in the way");
    case "full-wait":
      return waiting(fullText(s.full, who, place));
    case "points-wait":
      return tr("Waiting for {train} to pass the points", { train: s.line ? lineTrain(s.line) : who && who.car >= 0 ? blockerName(who, place) : tr("another train") });
    case "stuck":
      // (The quick fix named too, the card's Remove: QA 2026-11-04, two engines on the starter line both waited.)
      if (s.why === "too-many") return orRemove(tr("Stuck: this line has a train too many. Add a passing loop"));
      // (Two facing each other between signals: no signal helps. Named, and the fix: move one, or a passing loop.)
      if (s.why === "signals" && s.headOn) {
        const fix = s.headOn.loop ? tr("Add a passing loop here") : tr("Move one of them");
        const ahead = who ? blockerName(who.how === "stopped" ? { ...who, how: "running" } : who, place) : tr("another train");
        if (!s.headOn.pair) {
          // (Two lines' trains: the cause, the track they share with nowhere on it long enough to pass, and the lasting
          // fix, in the single-track card's words. The quick one, moving one, is the player's to see.)
          const lines = [engineCarId, s.by].map((e) => economy.lineIdOf.get(e));
          if (lines[0] !== undefined && lines[1] !== undefined && lines[0] !== lines[1]) {
            const ends = economy.headOnTrack(engineCarId, s.by);
            const from = ends ? placeLabel(nameOf, ends.from) : "";
            const to = ends && ends.to !== ends.from ? placeLabel(nameOf, ends.to) : "";
            const longer = say(HEAD_ON_FIX);
            if (from && to) return tr("Stuck: two lines use the track from {from} to {to} and it has no passing place long enough. {fix}", { from, to, fix: longer });
            if (from || to) return tr("Stuck: two lines use the track by {place} and it has no passing place long enough. {fix}", { place: from || to, fix: longer });
            return tr("Stuck: two lines use the track and it has no passing place long enough. {fix}", { fix: longer });
          }
          return tr("Stuck: {train} faces it between the signals. {fix}", { train: ahead, fix });
        }
        // (Behind the head-on, going the same way: the two that face each other are named, not the one ahead.)
        const [a, b] = s.headOn.pair.map((car) => facingName(sim, economy, car, placeOf));
        return s.headOn.pair[0] === s.by
          ? tr("Stuck behind {train}, which faces {other} between the signals. {fix}", { train: ahead, other: b, fix })
          : tr("Stuck: {train} and {other} face each other between the signals ahead. {fix}", { train: a, other: b, fix });
      }
      if (s.why === "signals") return tr("Stuck: too many trains for these signals. Add a signal");
      if (s.why === "single-track") {
        const from = placeLabel(nameOf, s.from);
        const to = placeLabel(nameOf, s.to);
        const loop = say(SINGLE_TRACK_FIX);
        if (from && to) return tr("Waiting for the single track from {from} to {to}: {lines} lines use it and it has no passing place. {fix}", { from, to, lines: s.lines, fix: loop });
        if (from) return tr("Waiting for the single track past {from}: {lines} lines use it and it has no passing place. {fix}", { from, lines: s.lines, fix: loop });
        return tr("Waiting for the single track: {lines} lines use it and it has no passing place. {fix}", { lines: s.lines, fix: loop });
      }
      if (s.why === "one-way") return tr("Stuck: a one-way signal blocks the siding here. Take it out, or add a passing loop");
      if (s.why === "parked") return stuck(who && who.car >= 0 ? inTheWay(who, place) : say(SPARE_CUT));
      // (Left standing, named by where it is: moving it is the fix. Two lines' trains with no passing loop where they
      // meet: one lets them pass. Else moving one is.)
      // (One with its lever on in a ring waits on this one too: named as running, not as "stopped".)
      if (who?.how === "parked") return stuck(inTheWay(who, place));
      // (The fix, not a button: a train with no route can be given one, or moved; two with routes, one moved.)
      return tr("Stuck: {train} is in the way. {fix}", {
        train: who ? blockerName(who.how === "stopped" ? { ...who, how: "running" } : who, place) : tr("another train"),
        fix: s.loop ? tr("Add a passing loop here") : who?.how === "line" ? tr("Move one of them") : tr("Move it or give it a route"),
      });
    case "red-switch":
      return tr("A red switch is in the way. Tap and hold it to unpin");
    case "needs-loop": {
      if (s.spare && who) return waiting(inTheWay(who, place));
      if (s.spare) return waiting(say(s.other ? OTHER_CUT : SPARE_CUT));
      if (s.pinned) return waiting(say(UNPIN));
      // (Room for them all, its line's ends counted: it waits its turn, and no loop is asked for.)
      if (s.more <= 0) return tr("Waiting its turn on the line");
      const fix = trn(s.more, "Waiting: lay {n} more passing loop for {trains} trains", "Waiting: lay {n} more passing loops for {trains} trains", { trains: s.trains });
      return s.parked ? orMove(fix, s.other) : orRemove(fix);
    }
    case "held-up": {
      if (who) return waiting(inTheWay(who, place));
      // (Held with no train named: where no way leads from it to where it's aimed, said, with the stop: the user's
      // 2026-11-26 map, Clover held at Sawmill 2 by the dispatcher, "this train being stopped makes no sense".)
      const to = noWayTo(sim, economy, engineCarId, nameOf);
      if (to)
        return economy.traffic.intentOf(engineCarId).stuck?.kind === "no-way"
          ? tr("Stuck: no track it can take leads to {place} from here", { place: to })
          : tr("Waiting: no track it can take leads to {place} from here", { place: to });
      // (Held by the dispatcher with no way on round its line from here, no train in it: a stop further on.)
      if (economy.traffic.intentOf(engineCarId).noWay) return say(NO_WAY_ON);
      return tr("Waiting: something's in the way");
    }
    case "line-wait-for": {
      const to = placeLabel(nameOf, s.to);
      // (Others have gone first in this wait: said steadily, with how many, not each one in turn as it holds it (Wren's
      // map, 2026-11-18). The one now in the way is under Show.)
      const gone = s.holder === "sections" ? economy.sections.goneFirst(engineCarId) : 0;
      if (gone > 0)
        return to
          ? trn(gone, "Waiting for the line to {place}: {n} train has gone first", "Waiting for the line to {place}: {n} trains have gone first", { place: to })
          : trn(gone, "Waiting for the line: {n} train has gone first", "Waiting for the line: {n} trains have gone first");
      const train = trainLabel(sim, s.by);
      if (s.single) return tr("Waiting for {train} to clear the single line", { train });
      return to ? tr("Waiting for {train} to clear the line to {place}", { train, place: to }) : tr("Waiting for {train} to clear the line", { train });
    }
    case "running": {
      const route = economy.routeOf(engineCarId);
      if (!route || route.stops.length === 0) return tr("Running");
      // Still on the stop it's leaving, done with (`next` moves on once it's clear): on its way to the one after.
      let i = route.next % route.stops.length;
      const at = economy.depot(route.stops[i].depotId);
      if (route.at && (!at || !economy.hasWorkAt(found.train.id, at))) {
        const here = route.stops[i].depotId;
        for (let k = 0; k < route.stops.length && route.stops[i].depotId === here; k++) i = (i + 1) % route.stops.length;
      }
      // (Gone on past a stop it can't reach for a line end too short for it to turn in and come out the other way: said,
      // naming both, and the fix.)
      const short = economy.shortSkipOf(engineCarId);
      if (short) return shortEndText(short, nameOf);
      // (Gone on past a stop on another railway, never joined to its own: said, naming it, and the fix.)
      const apart = economy.apartSkipOf(engineCarId);
      if (apart) return apartText(apart, nameOf);
      // (Heading for a stop beyond a train its line has no room for: it'll turn back short of it. Say why.)
      const full = economy.sections.unreachable(engineCarId) ? economy.sections.fullness(engineCarId) : null;
      const place = nameOf(route.stops[i].depotId);
      if (full) return tr("Can't reach {place}: {why}", { place, why: fullText(full) });
      return tr("On its way to {place}", { place });
    }
  }
}

/**
 * Each train as a "Send to Claude" report sees it: its cars, its engines' levers, its speed and top speed, the piece its
 * front is on, and what it's doing (with the depot or signal holding it). Small and JSON-able.
 */
export function trainsForReport(sim: Sim, economy: Economy, layout: Layout, cantMove: CantMove | null = null): Record<string, unknown>[] {
  return [...sim.trains()].map((t) => {
    const id = t.id;
    const engines = t.cars.filter((c) => c.kind === "engine");
    const lever = engines.find((c) => c.lever !== 0)?.lever ?? 0;
    const front = t.bogies[0];
    const piece = front ? layout.getPiece(front.pieceId) : undefined;
    return {
      id,
      cars: t.cars.map((c) => `${c.id}:${c.kind}`),
      levers: engines.map((c) => c.lever),
      speed: Math.round(t.speed),
      topSpeed: sim.topSpeed ? Math.round(sim.topSpeed(t)) : null,
      piece: piece ? { id: front.pieceId, type: piece.type, s: Math.round(front.s) } : null,
      state: trainState(sim, economy, t, lever, cantMove),
      lastTurn: t.lastTurn ? { ...t.lastTurn, secondsAgo: Math.round((sim.ticks - t.lastTurn.tick) * SIM_DT) } : null,
    };
  });
}

/**
 * The tip when two trains first meet head on: what lets them pass (a passing loop: trains meet there, each on its own
 * road, whatever their lines; no signals needed), or the blueprint to learn for it first. `learned`: Game mode's
 * blueprints (null in Sandbox, where everything's at hand).
 */
export function headOnTip(learned: ReadonlySet<string> | null): string {
  if (!learned || learned.has("switches")) return tr("Trains met head on. A passing loop lets trains pass");
  return tr("Trains met head on. Learn Switches, so they can pass on a loop");
}

/**
 * Said once a line, when a train is put on it with no room for it: what the line has room for, and what would run
 * them all (or one fewer: taken off the track).
 */
export function fullLineToast(room: number, _trains: number, more: number): string {
  // (No loop yet: "a passing loop", however many trains; with one, its ends count, so 3 trains need only that one.)
  const loops = room <= 1 && more === 1 ? tr("a passing loop") : more === 1 ? tr("another passing loop") : tr("{n} more passing loops", { n: more });
  // (Or one taken off the track: its own card's Remove, or picked up.)
  return trn(room, "This line has room for {n} train. Lay {loops}, or take one off the track.", "This line has room for {n} trains. Lay {loops}, or take one off the track.", { loops });
}

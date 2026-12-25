/**
 * A fuzz seed's layout, trains and lines in the game's own economy, where trains stop, load and unload (test-only:
 * `off-on.test.ts`, `plan-loading.test.ts`). The harness's trains run through their stops, and what two trains lose to
 * each other is mostly while one is worked.
 */
import { Economy } from "../economy/economy";
import { economyChecks } from "../game/dev-checks";
import { editLine, joinLine } from "../game/lines";
import { Sim, SIM_HZ } from "../sim";
import { driveOf } from "../sim/train-cars";
import { Layout } from "../track";
import { INVARIANTS, type Invariant } from "./harness";
import { fuzz } from "./scenarios";

/** What `loading` tells after each tick, for a test that steps in as the player does. */
export interface LoadingWorld {
  tick: number;
  sim: Sim;
  economy: Economy;
  engines: readonly number[];
  stops: readonly number[];
}

export interface LoadingRun {
  economy: Economy;
  engines: number[];
  /** Per train: stops come to, whether it's routed, why it's stuck at the end, its longest stand and its last (s). */
  stops: number[];
  routed: boolean[];
  why: (string | null)[];
  longest: number[];
  standing: number[];
  begun: number;
  firstStall: number | null;
  needless: number;
  broke: Invariant[];
  hash: string;
}

/** A fuzz seed in the game's economy: its stops come to, stalls and longest stands, as `OFFON` lines have them. */
export function loading(seed: number, on: boolean | "step", seconds: number, each?: (w: LoadingWorld) => void, marks = false): LoadingRun {
  const layout = new Layout();
  const built = fuzz(seed, seconds, marks).build(layout);
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const depots = [...layout.pieceIds()].filter((p) => layout.getPiece(p)!.type.startsWith("depot"));
  const depotOf = new Map(depots.map((p, i) => [p, economy.addDepot(i % 2 === 0 ? "forest" : "sawmill", p).id]));
  const lines = new Map<number, number>();
  const engines: number[] = [];
  const routed: boolean[] = [];
  for (const t of built.trains) {
    const r = sim.addTrain(t.cars ?? ["engine", "timber", "timber"], { pieceId: t.pieceId, pathIndex: 0, reversed: !!t.reversed, s: t.s ?? 100 });
    if (r.kind !== "placed") continue;
    const e = sim.getTrain(r.trainId)!.cars[0].id;
    engines.push(e);
    // (A stop on a siding that's plain track in the harness is no depot here: a route of fewer than two is hand-run.)
    const stops = (t.stops ?? []).filter((p) => depotOf.has(p));
    routed.push(stops.length > 1);
    if (stops.length > 1) {
      const line = t.line === undefined ? undefined : lines.get(t.line);
      if (line !== undefined) joinLine(economy, e, line);
      else {
        const l = editLine(economy, e, (st) => st.push(...stops.map((p) => ({ depotId: depotOf.get(p)!, action: "auto" as const }))));
        if (l && t.line !== undefined) lines.set(t.line, l.id);
      }
    }
    sim.setLever(e, 1);
  }
  if (on === "step") economy.traffic.useStepIn(true);
  else economy.useDispatcher(on);
  const checks = economyChecks(economy, { every: 12 });
  const stops = engines.map(() => 0);
  const at = engines.map(() => false);
  const still = engines.map(() => 0);
  const longest = engines.map(() => 0);
  let firstStall: number | null = null;
  const world: LoadingWorld = { tick: 0, sim, economy, engines, stops };
  for (let i = 0; i < seconds * SIM_HZ; i++) {
    sim.tick();
    economy.tick();
    world.tick = i;
    each?.(world);
    if (firstStall === null && economy.stalls.begun > 0) firstStall = Math.round(i / SIM_HZ);
    engines.forEach((e, k) => {
      const t = sim.findCar(e)?.train;
      const r = economy.routeOf(e);
      if (!t) return;
      if (r?.at && !at[k]) stops[k]++;
      at[k] = !!r?.at;
      // (Standing for want of a way, not at its stop.)
      if (t.speed === 0 && driveOf(t) !== 0 && !r?.at) longest[k] = Math.max(longest[k], ++still[k]);
      else still[k] = 0;
    });
  }
  checks.off();
  const sec = (xs: number[]) => xs.map((x) => Math.round(x / SIM_HZ));
  return { economy, engines, stops, routed, begun: economy.stalls.begun, firstStall, why: engines.map((e) => economy.stalls.stuckOf(e)?.kind ?? null), longest: sec(longest), standing: sec(still), needless: 0, broke: INVARIANTS.filter((x) => (checks.broke[x]?.count ?? 0) > 0), hash: stops.join("/") };
}

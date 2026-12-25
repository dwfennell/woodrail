/**
 * What signals ask of a train, checked apart from the plan (test-only): each time a front crosses a signal's joint, or
 * runs against a one-way one, against blocks worked out by the tint's walk (`blocksOf`) and ways by the router's `plan`.
 */
import { blocksOf } from "../game/signal-place";
import { markKey } from "../sim/signals";
import { connectorRef, doubleTrack, getPieceDef } from "../track";
import { againstOneWay, next } from "./graph";
import type { HarnessRun } from "./harness";
import { plan, type PlanState } from "./plan";

export interface SignalWatch {
  /** Signals passed, and one-way ones run against. */
  passed: number;
  against: number;
  /** What was done that shouldn't be, in words. */
  wrong: string[];
}

/** How many one-way signals the router's way from `from` to `target` runs against (the fewest; null: no way). */
function mustGoAgainst(h: HarnessRun, from: PlanState, target: number): number | null {
  const way = plan(h.layout, from, target);
  // (Turning, it goes back out by the end it came in at.)
  return way ? way.steps.filter((s) => againstOneWay(h.layout, s.pieceId, s.reverse ? s.entry : s.exit)).length : null;
}

/** Watch a run's routed trains (`only`: those it says, each tick). */
export function watchSignals(h: HarnessRun, only: (engine: number) => boolean = () => true): SignalWatch {
  const out: SignalWatch = { passed: 0, against: 0, wrong: [] };
  const front = new Map<number, number>();
  const leg = new Map<number, { next: number; from: PlanState; at: boolean; against: number }>();
  const was = h.afterStep;
  h.afterStep = (run) => {
    was?.(run);
    const { sim, layout } = run;
    for (const e of run.engines) {
      const t = sim.findCar(e)?.train;
      const route = run.routes.get(e);
      if (!t || !route) continue;
      const ahead = t.speed >= 0;
      const b = ahead ? t.bogies[0] : t.bogies[t.bogies.length - 1];
      const p0 = front.get(e);
      front.set(e, b.pieceId);
      const n = route.next % route.stops.length;
      const def = getPieceDef(layout.getPiece(b.pieceId)!.type, layout.getPiece(b.pieceId)!.flipped);
      const path = def.paths[b.pathIndex];
      const entry = b.reversed === ahead ? (path.to ?? -1) : path.from;
      // (The leg as it was before this step: the front may have come to its stop with it.)
      const l = leg.get(e);
      if (l?.next !== n || route.at) leg.set(e, { next: n, from: { pieceId: b.pieceId, entry, lead: true }, at: route.at, against: 0 });
      if (p0 === undefined || p0 === b.pieceId || !l) continue;
      const old = layout.getPiece(p0);
      if (!old) continue;
      const cs = getPieceDef(old.type, old.flipped).connectors;
      for (let c = 0; c < cs.length; c++) {
        if (next(layout, p0, c)?.pieceId !== b.pieceId || !only(e)) continue;
        const at = `tick ${sim.ticks}: engine ${e}, piece ${p0} to ${b.pieceId}`;
        if (againstOneWay(layout, p0, c)) {
          out.against++;
          // (Leaving its stop: the next is the one after.)
          const to = route.stops[(l.next + (l.at ? 1 : 0)) % route.stops.length];
          const must = mustGoAgainst(run, l.from, to);
          const n = ++l.against;
          if (must !== null && n > must) out.wrong.push(`${at}: against ${n} one-way signals to its stop ${to} from ${l.from.pieceId}, where ${must} would do`);
        }
        const s = layout.signalAt(connectorRef(p0, c));
        if (!s) continue;
        out.passed++;
        if (s.held) out.wrong.push(`${at}: past a signal held at red`);
        if (s.mode !== "auto") continue;
        const block = blocksOf(layout, s.at, s.id).ahead;
        const points = [...block.keys()].some((p) => {
          const q = layout.getPiece(p)!;
          const d = getPieceDef(q.type, q.flipped);
          return d.paths.length > 1 && !doubleTrack(d);
        });
        // (Called on behind a train at a line's end, to turn behind it: the user's yes, 2026-11-14.)
        if (points || sim.calledOn(markKey(s.id), t.id)) continue;
        for (const o of sim.trains()) if (o !== t && !o.derailed && o.bogies.some((x) => block.has(x.pieceId))) out.wrong.push(`${at}: into a plain block with train ${o.id} in it`);
      }
    }
  };
  return out;
}

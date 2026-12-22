/**
 * What signals ask of a train, checked apart from the plan (test-only): each time a front crosses a signal's joint, or
 * runs against a one-way one, against blocks worked out by the tint's walk (`blocksOf`) and ways by the router's `plan`.
 */
import { blocksOf } from "../game/signal-place";
import { connectorRef, doubleTrack, getPieceDef, type Layout } from "../track";
import { againstOneWay, next } from "./graph";
import type { HarnessRun } from "./harness";
import { plan, type PlanState } from "./plan";

export interface SignalWatch {
  /** Signals passed, and one-way ones run against with other track joining their two sides (`bridge`). */
  passed: number;
  against: number;
  /** What was done that shouldn't be, in words. */
  wrong: string[];
}

/** Does the router's way from `from` to `target` run against a one-way signal (null: no way)? */
function goesAgainst(h: HarnessRun, from: PlanState, target: number): boolean | null {
  const way = plan(h.layout, from, target);
  return way ? way.steps.some((s) => !s.reverse && againstOneWay(h.layout, s.pieceId, s.exit)) : null;
}

/** Is there no track joining these two neighbours but the joint between them (a branch, a single line)? */
function bridge(layout: Layout, a: number, b: number): boolean {
  const seen = new Set([a]);
  const todo = [a];
  while (todo.length > 0) {
    const q = todo.pop()!;
    const p = layout.getPiece(q)!;
    for (let c = 0; c < getPieceDef(p.type, p.flipped).connectors.length; c++) {
      const n = next(layout, q, c)?.pieceId;
      if (n === undefined || seen.has(n) || (q === a && n === b)) continue;
      if (n === b) return false;
      seen.add(n);
      todo.push(n);
    }
  }
  return true;
}

/** Watch a run's routed trains (`only`: those it says, each tick). */
export function watchSignals(h: HarnessRun, only: (engine: number) => boolean = () => true): SignalWatch {
  const out: SignalWatch = { passed: 0, against: 0, wrong: [] };
  const front = new Map<number, number>();
  const leg = new Map<number, { next: number; from: PlanState; at: boolean }>();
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
      if (l?.next !== n || route.at) leg.set(e, { next: n, from: { pieceId: b.pieceId, entry, lead: true }, at: route.at });
      if (p0 === undefined || p0 === b.pieceId || !l) continue;
      const old = layout.getPiece(p0);
      if (!old) continue;
      const cs = getPieceDef(old.type, old.flipped).connectors;
      for (let c = 0; c < cs.length; c++) {
        if (next(layout, p0, c)?.pieceId !== b.pieceId || !only(e)) continue;
        const at = `tick ${sim.ticks}: engine ${e}, piece ${p0} to ${b.pieceId}`;
        if (againstOneWay(layout, p0, c) && !bridge(layout, p0, b.pieceId)) {
          out.against++;
          // (Leaving its stop: the next is the one after.)
          const to = route.stops[(l.next + (l.at ? 1 : 0)) % route.stops.length];
          if (goesAgainst(run, l.from, to) === false) out.wrong.push(`${at}: against a one-way signal, with another way to its stop ${to} from ${l.from.pieceId}`);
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
        if (points) continue;
        for (const o of sim.trains()) if (o !== t && !o.derailed && o.bogies.some((x) => block.has(x.pieceId))) out.wrong.push(`${at}: into a plain block with train ${o.id} in it`);
      }
    }
  };
  return out;
}

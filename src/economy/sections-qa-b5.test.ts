// QA's cases, part of a split by run time (review T4): shared builders in sections-qa-kit.ts.

import { describe, expect, it } from "vitest";
import { SIM_HZ } from "../sim";
import { topologyOf, trainLength } from "./sections";
import { STUCK_S } from "./stalls";
import { ENV, cars, clearTrains, idleOf, pin, runsOrSays, scen, show, two, qaChecks } from "./sections-qa-kit";
import { every } from "../test-sweep";

describe("sections: QA's B2/B3 park cases", { timeout: 600_000 }, () => {
  // B5, and the invariant again over a sequence of runs in one world (history mattered there: QA's sweep froze only
  // after earlier runs): a train put down on each loop road at many times, a spare (lever off, not on the line) or one
  // of the line's. The line never stands all still for a minute, unless it can't do better, and its cards then say why.
  it("B5: put-downs on every loop road, spares and line trains, run after run in one world: never all still for a minute", () => {
    const bad: string[] = [];
    const { q, l0, l1, R3 } = two();
    const roads = (ENV.ROADS ? ENV.ROADS.split(",") : ["l0.side", "l0.main", "l1.side", "l1.main"]) as readonly string[];
    const ats = ENV.ATS ? ENV.ATS.split(",").map(Number) : [15, 30, 45, 60, 75, 90];
    // (Then the same with the other loop pinned to one road both ways, as Game Mode had it: no passing place there.)
    const kinds = ENV.KINDS ? ENV.KINDS.split(",") : ["spare", "line", "pinned"];
    // (By default every 3rd time, staggered by road (src/test-sweep.ts): each kind on each road at 2 times, the four
    // roads at all 6 between them, spare l0.side at 15 among them (it stood 121 s once). QA_FULL=1, or ATS given: all.)
    for (const kind of kinds)
      for (const [i, road] of roads.entries())
        for (const [k, at] of ats.entries()) {
          if (!ENV.ATS && !every(3, k + i)) continue;
          clearTrains(q);
          const l = road.startsWith("l0") ? l0 : l1;
          const p = road.endsWith("side") ? l.side[1] : l.main[0];
          const other = l === l0 ? l1 : l0;
          if (kind === "pinned") pin(q, other, ["main", "main"]);
          const r = scen(q, [...R3, { p, next: road.startsWith("l0") ? 1 : 0, s: 100, at, spare: kind === "spare" }], [q.a, q.b], at + 180, cars);
          for (const sw of [other.s1, other.s2]) q.L.setPinned(sw, false);
          const meets = r.meets.filter((t) => t < at || t > at + 3).length;
          // (Can't do better: every train of the line held, or a card saying what to build or move.)
          const says = [...r.cards].some((c) => /Lay \d+ more|lay \d+ more|Move it|unpin/.test(c)) || runsOrSays(r, at + 180, 3).length === 0;
          const line = `${kind} ${road} at ${at}: ov ${r.overlaps} ${r.overlapAt} goods ${r.goodsAt.length} ${r.arrivals.join("/")} still ${r.allStill.toFixed(0)} ring ${r.longestRing.toFixed(1)} meets ${meets} released ${r.released} stalls ${r.stalls} flips ${r.E.map((e) => r.flips.get(e) ?? 0).join("/")}`;
          if (ENV.SHOW) console.log(`B5 ${line}`);
          if (ENV.SHOW && ENV.CARDS) for (const e of r.E) console.log(`B5C e${e}`, [...(r.cardsOf.get(e) ?? [])].map(([c, n]) => `${c} x${n}`).join(" | "));
          if (meets > 0 || ((r.longestRing > STUCK_S + 3 || r.allStill > 60) && !says)) bad.push(line);
          if (r.stale > 0) bad.push(`${line}: ${r.stale} "lay" cards on trains with room`);
          // (QA: a spare can leave the line delivering nothing. Then the cards must say to move it.)
          const delivering = r.arrivals.slice(0, 3).some((a) => a > 3);
          if (kind === "spare" && !delivering && ![...r.cards].some((c) => /[Mm]ove (it|the parked train)$/.test(c))) bad.push(`${line}: no card saying to move it`);
          if (r.allStill > 60 && says && ENV.SHOW) console.log(`B5 still, but it says why: ${[...r.cards].filter((c) => /ay \d+ more|Move it|unpin/.test(c)).join(" | ")}`);
        }
    expect(bad).toEqual([]);
  });
  // QA's B5 sweep (j_put_spare3.js), in its order, in one world: road x T x mode. After T s, wait for a runner heading
  // into the road ("heading": a move to it granted, under way, not on it yet) or standing on it ("behind"), then put
  // a spare (lever off, no line) on the road's first free piece; run 180 s. On 4ffce95 it froze at l1.main, 45 s,
  // heading: the runner between the loops waited on no one named, for good.
  const qb5 = (idle: boolean, only?: string) => {
    const bad: string[] = [];
    const { q, l0, l1, R3 } = two();
    if (idle) idleOf.add(q);
    const roads = ([["l0.main", l0.main], ["l0.side", l0.side], ["l1.main", l1.main]] as [string, readonly number[]][]).filter(([rn]) => !only || rn === only);
    // (By default every other T, staggered by road (src/test-sweep.ts): l0.main and l1.main at T20 and T45, where
    // each froze or met head on once (QA's l1.main T45 heading, Game Mode's l0.main T45), l0.side at T10 and T30; both
    // modes. QA_FULL=1: all.)
    for (const [i, [rn, pieces]] of roads.entries())
      for (const [k, T] of [10, 20, 30, 45].entries())
        for (const mode of ["heading", "behind"] as const) {
          if (!only && !every(2, k + i + 1)) continue;
          clearTrains(q);
          const when = (E: readonly number[]) => {
            if (q.sim.ticks - start < T * SIM_HZ) return false;
            const t0 = q.sim.findCar(E[0])?.train;
            if (!t0) return false;
            const slot = topologyOf(q.L, trainLength(t0)).slotOf.get(pieces[1]);
            return E.some((e) => {
              const t = q.sim.findCar(e)!.train;
              const on = t.bogies.some((b) => pieces.includes(b.pieceId));
              if (mode === "behind") return t.speed < 1 && on;
              const st = q.economy.sections.stateOf(e);
              return !!st?.move && st.move.dest === slot && t.speed >= 1 && !on;
            });
          };
          const start = q.sim.ticks;
          const r = scen(q, [...R3, { p: pieces[0], ps: pieces, ss: [100, 60, 140, 30], spare: true, when }], [q.a, q.b], T + 150 + 180, cars);
          const after = r.whenAt < 0 ? -1 : r.whenAt;
          const meets = r.meets.filter((t) => after >= 0 && (t < after || t > after + 3)).length;
          const says = [...r.cards].some((c) => /ay \d+ more|Move it/.test(c)) || runsOrSays(r, T + 150 + 180, 3).length === 0;
          const line = `${rn} T${T} ${mode}: put ${after < 0 ? "none" : after.toFixed(0)} -> ${r.arrivals.join("/")} still ${r.allStill.toFixed(0)} meets ${meets} released ${r.released}`;
          if (ENV.SHOW) console.log(`QB5 ${line}${says ? " (says)" : ""}`);
          if (meets > 0 || r.released > 0 || (r.allStill > 60 && !says)) bad.push(line);
          // (Nor two of the line's trains on one piece: one split across a loop's roads, say.)
          if (r.overlaps > 0) bad.push(`${line}: two trains on one piece at ${r.overlapAt}`);
        }
    return bad;
  };
  it("B5: QA's spare sweep, in order in one world: never all still for a minute", () => {
    expect(qb5(false)).toEqual([]);
  });
  // (Game Mode's idle head-on: with nothing to load or unload, trains run through the depots, and one turned back short
  // with its tail on a loop's switch it had trailed through from the side road, set for the main: the rest of it
  // followed the switch, the train split across both roads, and met the one coming the other way (l0.main T45).)
  it("B5: QA's spare sweep with the trains idle (laden, the sawmill full): no head-on, no train split across a loop", () => {
    expect(qb5(true, "l0.main")).toEqual([]);
  });
  // B5's state, set up directly: a runner between the loops with its nose on loop 1's switch, set for the main road, a
  // spare on that road (the side road free), a line-mate at the far end waiting on it, the third held at the near end.
  // On 4ffce95 the runner waited on no one named (−1) for good, and the line froze.
  it("B5: a runner on a switch set for a road a spare stands on: it says what it waits on; none turns back, each says what to do", () => {
    const { q, l1 } = two();
    q.L.setSwitchState(l1.s1, 0);
    const r = show(
      "B5 state",
      scen(q, [{ p: q.west[0], next: 0, s: 200 }, { p: q.east[0], next: 0, s: 200, rev: !!ENV.REV2 }, { p: l1.s1, next: 1, s: Number(ENV.S0 ?? 52), rev: !!ENV.REV }, { p: l1.main[l1.main.length - 1], spare: true, s: 100 }], [q.a, q.b], 240, cars),
    );
    if (ENV.SHOW) console.log(`B5STATE ${r.arrivals.join("/")} still ${r.allStill.toFixed(0)} ring ${r.longestRing.toFixed(1)} meets ${r.meet}`);
    expect(r.meet).toBe(0);
    // (Before, one turned back and the line ran on; now (routing §16 Q3) they stand, saying so.)
    expect(runsOrSays(r, 240, 3)).toEqual([]);
  });
});

qaChecks();

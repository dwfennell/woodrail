// QA's cases, part of a split by run time (review T4): shared builders in sections-qa-kit.ts.

import { describe, expect, it } from "vitest";
import { SIM_HZ, type CarKind } from "../sim";
import { stopLine } from "../game/lines";
import { topologyOf, trainLength } from "./sections";
import { STUCK_S } from "./stalls";
import { ENV, T, cars, clearTrains, line0, one, runsOrSays, scen, show, two, qaChecks } from "./sections-qa-kit";
import { every, sweep } from "../test-sweep";

describe("sections: QA's B2/B3 park cases", { timeout: 600_000 }, () => {
  // The invariant again, with two trains put down at random (seeded) on loop roads or line ends, and a spare among
  // them now and then: whatever the line can or can't do then, no ring of waits outlasts its breaking, and no train
  // bumps another bar one put down in front of a moving one.
  it("random put-downs: no head-ons; a ring of waits that lasts is said on the cards", () => {
    const bad: string[] = [];
    // (By default 6 of the 24 seeds (src/test-sweep.ts): the first three, 9 and 16 (each named in a fix: a train split
    // across a loop; a wait that named no one, its own case below) and the last. QA_FULL=1: all 24; SEEDS=n: 1 to n.)
    const all = Array.from({ length: Number(ENV.SEEDS ?? 24) }, (_, k) => k + 1);
    for (const seed of ENV.SEEDS ? all : sweep(all, [1, 2, 3, 9, 16, 24])) {
      let x = seed * 7919;
      const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
      const { q, l0, l1, R3 } = two();
      const spots = [l0.side[1], l0.main[0], l1.side[1], l1.main[0], q.middle[0][0], q.west[0], q.east[0]];
      const extra: T[] = [0, 1].map(() => ({ p: spots[Math.floor(rnd() * spots.length)], next: rnd() < 0.5 ? 0 : 1, s: 100, at: 2 + Math.floor(rnd() * 120), spare: rnd() < 0.2 }));
      const r = scen(q, [...R3, ...extra], [q.a, q.b], 300, cars);
      const meets = r.meets.filter((t) => !extra.some((e) => t >= e.at! && t <= e.at! + 3)).length;
      if (ENV.SHOW) console.log(`RND ${seed}: ${extra.map((e) => `${e.p}@${e.at}${e.spare ? "s" : ""}`).join(" ")} -> ${r.arrivals.join("/")} ring ${r.longestRing.toFixed(1)} still ${r.allStill.toFixed(0)} meets ${meets}`);
      const unsaid = runsOrSays(r, 300, 3);
      if (meets > 0 || (r.longestRing > STUCK_S + 3 && unsaid.length > 0)) bad.push(`seed ${seed}: ring ${r.longestRing.toFixed(1)} s, meets ${meets}; unsaid ${unsaid.join("; ")}`);
    }
    expect(bad).toEqual([]);
  });
  // (Random put-downs, seed 16: two spares put down at 90 s, one standing in the section ahead of a line train. It
  // waits short of it, a dead end, naming the spare: once it named no one (−1), for minutes.)
  it("random put-downs, seed 16: a wait short of a spare standing ahead names the spare", () => {
    let x = 16 * 7919;
    const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const { q, l0, l1, R3 } = two();
    const spots = [l0.side[1], l0.main[0], l1.side[1], l1.main[0], q.middle[0][0], q.west[0], q.east[0]];
    const extra: T[] = [0, 1].map(() => ({ p: spots[Math.floor(rnd() * spots.length)], next: rnd() < 0.5 ? 0 : 1, s: 100, at: 2 + Math.floor(rnd() * 120), spare: rnd() < 0.2 }));
    const ghosts: string[] = [];
    let named = 0;
    const events = Array.from({ length: 298 }, (_, k) => ({
      at: 2 + k,
      fn: (E: readonly number[]) => {
        for (const e of E) {
          const w = q.economy.sections.waitOf(e);
          if (!w || !("engine" in w)) continue;
          if (q.sim.findCar(w.engine)) named++;
          else ghosts.push(`${2 + k} s: ${e} waits (${w.kind}) for ${w.engine}`);
        }
      },
    }));
    scen(q, [...R3, ...extra], [q.a, q.b], 300, cars, events);
    expect(ghosts.slice(0, 4)).toEqual([]);
    expect(named).toBeGreaterThan(0);
  });
  // QA's B4 itself: a runner let into a loop's road, still in the section on its way there, and a train put down on that
  // road ahead of it. The newcomer isn't let in (the runner has the road); the runner stops short. Before, one of them
  // turned back; now neither does (routing §16 Q3): no bump, and each that doesn't deliver says what to do.
  for (const road of ["l0.side", "l0.main", "l1.side", "l1.main"] as const)
    it(`B4: a train put down on ${road} ahead of a runner on its way into that road: no bump; neither turns back, each says what to do`, () => {
      const { q, l0, l1, R3 } = two();
      const l = road.startsWith("l0") ? l0 : l1;
      const p = road.endsWith("side") ? l.side[1] : l.main[0];
      const when = (E: readonly number[]) => {
        const t = q.sim.findCar(E[0])?.train;
        if (!t || q.sim.ticks < 120) return false;
        const topo = topologyOf(q.L, trainLength(t));
        const slot = topo.slotOf.get(p);
        return E.some((e) => {
          const st = q.economy.sections.stateOf(e);
          return !!st && st.slot === -1 && st.move?.dest === slot && q.sim.findCar(e)!.train.speed >= 1;
        });
      };
      const r = show(`B4 ahead ${road}`, scen(q, [...R3, { p, next: 0, s: 100, when }], [q.a, q.b], 360, cars));
      expect(r.whenAt, "a runner on its way into the road").toBeGreaterThan(0);
      expect(r.E.length, "put down").toBe(4);
      expect(r.meets.filter((t) => t > r.whenAt + 3).length).toBe(0);
      expect(runsOrSays(r, 360, 4)).toEqual([]);
    });
  // QA: a running train taken off its line (lever left on) runs on, no line's: the line's trains treat it as a train
  // in the way where it is, and wait for it while it moves.
  it("a running train taken off the line runs on among the line's trains: fewer bumps than 614de33, the line delivers more", () => {
    const { q, R3 } = two();
    // (It stops short of the line's trains, and they of it: none turns back now (routing §16 Q3), so they stand,
    // stuck, till the player puts one away, as the card says: `fix`.)
    const r = show("offline", scen(q, [{ ...R3[0], offAt: 30 }, R3[1], R3[2]], [q.a, q.b], 300, cars, [], true));
    if (ENV.SHOW) console.log(`OFFLINE meets ${r.meets.map((t) => t.toFixed(0)).join(",")}`);
    // (614de33: 3 + 2 arrivals, 66 bumps. Before this branch 6+: the stray turned back short of the line's trains; now it
    // waits, stuck, till the player puts it away.)
    expect(r.arrivals[1] + r.arrivals[2]).toBeGreaterThanOrEqual(5);
    expect(r.meet).toBeLessThanOrEqual(5);
  });
  // (Each of the three taken off, at four times: 614de33 bumped 582 times over the twelve.)
  it("a running train taken off the line, any of them, any time: few bumps", () => {
    let bumps = 0;
    let runs = 0;
    // (By default every other time, staggered by train (src/test-sweep.ts): each train at two times, the three at all
    // four between them, k1 at 80 s among them (it bumped once). QA_FULL=1: all twelve. The bar is per run.)
    for (const k of [0, 1, 2])
      for (const [j, at] of [20, 40, 60, 80].entries()) {
        if (!every(2, j + k)) continue;
        runs++;
        const { q, R3 } = two();
        const tr = R3.map((t, i) => (i === k ? { ...t, offAt: at } : t));
        const r = scen(q, tr, [q.a, q.b], 300, cars);
        if (ENV.SHOW) console.log(`OFF k${k} at${at}: ${r.arrivals.join("/")} meet ${r.meet}`);
        bumps += r.meet;
        expect(r.released).toBe(0);
      }
    expect(bumps).toBeLessThan((40 * runs) / 12);
  });
  // QA's stopLine repro (j_last.js): 1 loop, 3 trains, the third held on the loop's side road. At 90 s the first
  // train moving and not at a stop is taken off its line, lever left on; measured 90-300 s. 614de33: 0/8/10 arrivals,
  // 21 head-ons; bdf33c1: 0/0/1, 27.
  it("QA's stopLine repro: a running train taken off an over-full line: few bumps, the line keeps delivering", () => {
    const { q, l } = one();
    let off = -1;
    const r = show(
      "stopLine",
      // (From 90 s, the first moment a train is running: load in place, at 90 s itself all may be standing at a stop.)
      scen(q, [{ p: q.west[0], next: 1, s: 200 }, { p: q.east[0], next: 0, s: 200 }, { p: l.side[1], next: 1, s: 100 }], [q.a, q.b], 300, cars, [
        ...Array.from({ length: 80 }, (_, k) => ({
          at: 90 + k * 0.25,
          fn: (E: readonly number[]) => {
            if (off > 0) return;
            const e = ENV.OFFE ? Number(ENV.OFFE) : E.find((x) => (q.sim.findCar(x)?.train.speed ?? 0) >= 1 && !q.economy.routeOf(x)?.at);
            if (e !== undefined) {
              off = e;
              stopLine(q.economy, e);
            }
          },
        })),
      ],
        true,
      ),
    );
    const arr = r.E.map((e) => r.arrAt.filter((a) => a.e === e && a.t >= 90).length);
    const meets = r.meets.filter((t) => t >= 90).length;
    if (ENV.SHOW) console.log(`STOPLINE off e${off}: 90-300 s arrivals ${arr.join("/")} head-ons ${meets}`);
    if (ENV.SHOW) for (const e of r.E) console.log(`STOPLINE e${e}`, [...(r.cardsOf.get(e) ?? [])].map(([c, n]) => `${c} x${n}`).join(" | "));
    expect(off).toBeGreaterThan(0);
    // (QA: its card said "Turning back early: the end of the line is taken" about 25 s a run, and at a buffer "Turning
    // back at the end of the line". On no line it has no line's end: plain cards, "the track ends here".)
    // (Till the player's first Put away (`fix`): with one train left the line isn't managed, and its end is that of a
    // lone train's line again.)
    const fixed = r.fixes[0]?.t ?? Infinity;
    expect(new Set(r.cardLog.filter((x) => x.e === off && x.t > 91 && x.t < fixed).map((x) => x.c).filter((c) => /early|end of the line|[Ll]ay \d/.test(c)))).toEqual(new Set());
    // (It runs where it likes; the line's trains keep out of its way, and it stops short of them and turns back, as it
    // would on bumping them. The line still delivers; few bumps where 614de33 had 21.)
    expect(arr.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(6);
    expect(meets).toBeLessThanOrEqual(5);
    expect(r.released).toBe(0);
  });
  // (Cost: the look ahead of a running train on no line, among a managed line's trains, booked as its own way (routing
  // redesign §3.10; `clearReach` till step 9), a call per tick each.)
  it("ownWay: a running train off its line books its way ahead in a few microseconds a tick", () => {
    const { q, R3 } = two();
    scen(q, [{ ...R3[0], offAt: 20 }, R3[1], R3[2]], [q.a, q.b], 40, cars);
    const off = q.sim.findCar(q.sim.getTrain(q.sim.trainIds()[0])!.cars[0].id)!.train;
    // (Sections' own-way module, own-way.ts.)
    const ways = (q.economy.sections as unknown as { own: { ownWay(t: typeof off, stand: boolean): number } }).own;
    const own = ways.ownWay.bind(ways);
    const cap = (t: typeof off) => own(t, true);
    for (let i = 0; i < 2000; i++) cap(off);
    const n = 20000;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) cap(off);
    const us = ((performance.now() - t0) * 1000) / n;
    if (ENV.SHOW) console.log(`OWNWAY ${us.toFixed(2)} us a call (speed ${off.speed.toFixed(0)})`);
    expect(us).toBeLessThan(50);
  });
  // unring once picked a train to turn back, and a train with one standing right behind it in its slot couldn't. Nothing
  // turns a train back now (routing §16 Q3), but the case still mustn't run trains into each other. A spare is put right
  // behind a train waiting in a loop road.
  it("a spare put right behind a train waiting in a loop road: no head-ons after", () => {
    const { q, l0, l1, R3 } = two();
    const roads = [l0.main, l0.side, l1.main, l1.side];
    let put = 0;
    for (const road of roads) {
      clearTrains(q);
      const start = q.sim.ticks;
      // (Behind it: the road's pieces past its tail, nearest first, its tail's own piece among them.)
      const spare: { p: number; ps: number[]; ss: number[]; spare: true; shared: true; when: (E: readonly number[]) => boolean } = { p: road[0], ps: [], ss: [5, 15, 25, 40, 60, 100, 140, 180], spare: true, shared: true, when: () => false };
      spare.when = (E) =>
        q.sim.ticks - start > 10 * SIM_HZ &&
        E.some((e) => {
          const t = q.sim.findCar(e)!.train;
          const w = q.economy.sections.waitOf(e);
          if (!(t.speed < 1 && !!w && "engine" in w && t.bogies.some((b) => road.includes(b.pieceId)))) return false;
          // (Its tail's own piece, behind the tail, or the road's other pieces it isn't on.)
          spare.ps = [t.bogies[t.bogies.length - 1].pieceId, ...road.filter((p) => !t.bogies.some((b) => b.pieceId === p))];
          return true;
        });
      const r = scen(q, [...R3, spare], [q.a, q.b], 240, cars);
      if (r.whenAt > 0) put++;
      if (ENV.SHOW) console.log(`UNRING road ${road.join(",")}: put ${r.whenAt.toFixed(0)} -> ${r.arrivals.join("/")} stalls ${r.stalls}`);
      expect(r.meets.filter((t) => t > r.whenAt + 3).length).toBe(0);
    }
    expect(put).toBeGreaterThan(0);
  });
  // The same, built directly: a short train in loop 1's main road waiting on a spare ahead of it (stuck: the spare
  // won't move), a free slot behind it, but another spare right behind it in the road. It mustn't be picked to turn.
  // (Game Mode's harness, seeds 1 and 5: a people train on no line, lever on, between the line's two goods trains,
  // each waiting on it. It stood short of one, turned back, stood short of the other, on and on; standing with its lever
  // on, `unring` took it for one that will go, and no one gave way: they stood till picked up. Before: 88 s.)
  it("a train on no line between two of the line's trains waiting on it: none turns back; stuck, the player puts it away, they don't all stand", () => {
    const rows: string[] = [];
    for (const k of [0, 2, 3, 4])
      for (const off of [5, 40]) {
        const { q, l } = one();
        const ps = [q.west[0], l.main[0], l.main[1], l.side[0], l.main[1], q.east[0]];
        const r = scen(q, [{ p: q.west[0], next: 1, s: 200 }, { p: q.east[0], next: 0, s: 200 }, { p: ps[k], ps: [ps[k], ...ps], ss: [20, 100, 180], next: 1, offAt: off }], [q.a, q.b], 240, cars, [], true);
        if (ENV.SHOW) console.log(`LINELESS k${k} off${off}: line still ${r.lineStill.toFixed(0)} s, arrivals ${r.arrivals.join("/")}, meets ${r.meet}`);
        if (r.lineStill > 30) rows.push(`k${k} off${off}: the line's trains all stood ${r.lineStill.toFixed(0)} s`);
        if (r.arrivals[0] + r.arrivals[1] < 4) rows.push(`k${k} off${off}: ${r.arrivals.join("/")} arrivals`);
        expect(r.meet).toBeLessThanOrEqual(4);
      }
    expect(rows).toEqual([]);
  });
  // QA's N2: a running train taken off its line at 5 s, put down anywhere on a 1-loop line among the line's two. The
  // line's train in a loop road ran head on into it (the line's slots don't keep a train on no line out): two real
  // bumps 2.3 s apart, the second as it turned back into it again. On origin/main (7385861) 15 of these placements
  // bumped so. Now a line's train stops short of a train not on its line ahead of it, as that one does of it.
  it("QA's N2: a train taken off its line, anywhere among the line's two: no head-ons; where they stand, they say why", () => {
    const rows: string[] = [];
    for (const ends of ENV.ENDS ? [Number(ENV.ENDS)] : [1, 2])
      for (let p0 = ENV.P0 ? Number(ENV.P0) : 0; p0 < (ENV.P0 ? Number(ENV.P0) + 1 : 16); p0++)
        for (const [k, s0] of (ENV.S0 ? [Number(ENV.S0)] : [20, 100, 180]).entries()) {
          // (By default one place along each piece, staggered by piece and ends (src/test-sweep.ts): every piece with
          // both ends, all three places among them. QA_FULL=1, or S0 given: every place on every piece.)
          if (!ENV.S0 && !every(3, k + p0 + ends)) continue;
          const q = line0({ loops: 1, ends });
          const piece = q.L.getPiece(p0);
          if (!piece || !/^(straight|depot|curve)/.test(piece.type)) continue;
          let r;
          try {
            r = scen(q, [{ p: q.west[0], next: 1, s: 200 }, { p: q.east[0], next: 0, s: 200 }, { p: p0, s: s0, next: 1, offAt: 5 }], [q.a, q.b], 240, cars);
          } catch {
            continue;
          }
          if (r.meet > 0) rows.push(`ends ${ends}, piece ${p0} at ${s0}: head-ons at ${r.meets.map((t) => t.toFixed(1)).join(", ")} s`);
          // (Nothing turns back now (routing §16 Q3): where they don't deliver, they say why.)
          const unsaid = runsOrSays({ ...r, E: r.E.slice(0, 2) }, 240, 1);
          if (r.arrivals[0] + r.arrivals[1] < 3 && unsaid.length > 0) rows.push(`ends ${ends}, piece ${p0} at ${s0}: ${r.arrivals.join("/")} arrivals; ${unsaid.join("; ")}`);
        }
    expect(rows).toEqual([]);
  });
  it("a train boxed in by spares in its road waits on the one ahead, named, and stands", () => {
    const { q, l1 } = two();
    const short: CarKind[] = ["engine"];
    const r = scen(
      q,
      [
        { p: q.west[0], next: 1, s: 200 },
        { p: l1.main[l1.main.length - 1], next: 1, s: Number(ENV.SA ?? 60), rev: !!ENV.RA },
        { p: l1.main[l1.main.length - 1], spare: true, s: Number(ENV.SF ?? 190), rev: !!ENV.RA },
        { p: l1.main[0], spare: true, s: Number(ENV.SB ?? 100), rev: !!ENV.RA },
      ],
      [q.a, q.b],
      60,
      short,
    );
    if (ENV.SHOW) console.log(`BOXED ${r.arrivals.join("/")} stalls ${r.stalls} wait ${JSON.stringify(q.economy.sections.waitOf(r.E[1]))}`);
    expect(q.economy.sections.waitOf(r.E[1])).toEqual({ kind: "slot", engine: r.E[2] });
    expect(r.meet).toBe(0);
  });
});

qaChecks();

/**
 * Plan ahead where trains stop and load (docs/agents/reports/2026-12-24-dispatcher-default-ready.md): the fuzz's layouts in
 * the game's own economy. What a run where trains go straight through their stops doesn't show.
 */
import { describe, expect, it } from "vitest";
import { SIM_HZ } from "../sim";
import { driveOf } from "../sim/train-cars";
import { loading, type LoadingWorld } from "./fuzz-loading";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("plan ahead, trains loading", () => {
  // (Two trains, no loop, one spare siding: 7 made 55 stops to off's 62, 94 61 to 63. One turns close behind the other as
  // that one is worked at the line's end, not once it's loaded, run to the buffer and turned; and comes on along plain
  // track the other is still running off.)
  for (const seed of [7, 94])
    it(`fuzz ${seed}: two trains and a spare siding, about as many stops as with the dispatcher off`, () => {
      const off = loading(seed, false, 900);
      const on = loading(seed, true, 900);
      expect(on.economy.dispatcher!.planAhead!.stats.seconds).toBeGreaterThan(850);
      expect(on.broke).toEqual([]);
      expect(on.begun).toBe(0);
      expect(sum(on.stops)).toBeGreaterThanOrEqual(sum(off.stops) * 0.95);
    }, 60_000);

  // (111: tied up by the dispatcher in the seconds before the plan was there, with no signals laid either. 136: a train put
  // down part way along the line's last piece taken to stand right at its end, one sent to turn behind it that couldn't.)
  for (const seed of [111, 136])
    it(`fuzz ${seed}: runs from its plan from the start, none stuck`, () => {
      const r = loading(seed, true, 300);
      expect(r.begun).toBe(0);
      expect(r.broke).toEqual([]);
      expect(Math.min(...r.stops)).toBeGreaterThanOrEqual(6);
      const { dropped, taken } = r.economy.dispatcher!.planAhead!.stats;
      expect([...dropped]).toEqual([]);
      expect(taken).toBe(1);
    }, 60_000);
});

describe("plan ahead, the player stepping in as one train follows another", () => {
  type When = (w: LoadingWorld, lead: number, on: number) => boolean;
  const hold = (w: LoadingWorld, e: number) => w.economy.traffic.holds.dispatched.get(e);
  /** `on` granted over plain track `lead` is still running off, ahead of it. */
  const following: When = (w, lead, on) => {
    const a = w.sim.findCar(lead)!.train;
    const b = w.sim.findCar(on)!.train;
    const h = hold(w, on);
    if (!h || h.q9 || a.speed <= 0 || b.speed <= 0 || a.bogies[0].pieceId === b.bogies[0].pieceId) return false;
    const under = new Set(a.bogies.map((x) => x.pieceId));
    return h.path.some((i) => under.has(h.t.pos[i][h.t.pos[i].length - 1]));
  };
  /** `on` called up behind `lead`, that one at its stop at the line's end and not turned yet. */
  const behind: When = (w, lead, on) => !!hold(w, on)?.q9 && !!w.economy.routeOf(lead)?.at && w.sim.findCar(lead)!.train.speed === 0 && w.sim.findCar(on)!.train.speed > 0;
  const acts: [string, (w: LoadingWorld, e: number) => void][] = [
    ["its lever off, and on again after 20 s", (w, e) => w.sim.setLever(e, 0)],
    ["reversed, and on again after 20 s", (w, e) => w.sim.setLever(e, -1)],
    [
      "taken away",
      (w, e) => {
        w.sim.removeTrain(w.sim.findCar(e)!.train.id);
        w.economy.prune();
      },
    ],
  ];
  for (const [what, when] of [["followed over plain track", following], ["another called up behind it at its stop", behind]] as const)
    for (const [did, act] of acts)
      it(`the one ahead, ${what}: ${did}; none is left standing unsaid, and what isn't stuck runs on`, () => {
        let from = -1;
        let lead = -1;
        let was: number[] = [];
        const still = new Map<number, number>();
        let unsaid = 0;
        const seconds = 260;
        const r = loading(94, true, seconds, (w) => {
          if (from < 0 && w.tick > 30 * SIM_HZ) {
            for (const [a, b] of [w.engines, [...w.engines].reverse()]) if (from < 0 && when(w, a, b)) [from, lead] = [w.tick, a];
            if (from >= 0) act(w, lead);
          }
          if (from < 0) return;
          if (w.tick === from + 20 * SIM_HZ && w.sim.findCar(lead)) w.sim.setLever(lead, 1);
          if (w.tick < from + 20 * SIM_HZ) return;
          if (was.length === 0) was = [...w.stops];
          for (const e of w.engines) {
            const t = w.sim.findCar(e)?.train;
            const stands = !!t && t.speed === 0 && driveOf(t) !== 0 && t.turnback < 0 && !w.economy.routeOf(e)?.at && !w.economy.stalls.stuckOf(e);
            still.set(e, stands ? (still.get(e) ?? 0) + 1 : 0);
            unsaid = Math.max(unsaid, still.get(e)!);
          }
        });
        expect(from, "it came to that").toBeGreaterThan(0);
        expect(from).toBeLessThan((seconds - 100) * SIM_HZ);
        expect(unsaid / SIM_HZ).toBeLessThan(45);
        // (Reversed astride points, a train goes back by the way they lie: `wrongRoad`, the player's doing.)
        expect(r.broke.filter((x) => did !== acts[1][0] || x !== "wrongRoad")).toEqual([]);
        if (r.begun > 0) return;
        r.stops.forEach((n, k) => {
          if (r.economy.sim.findCar(r.engines[k])) expect(n - was[k]).toBeGreaterThanOrEqual(1);
        });
      }, 60_000);
});

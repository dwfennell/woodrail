import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { HarnessRun, INVARIANTS, type Invariant, type Report, type Scenario, type TrainSpec } from "./harness";
import { boxedConvoy } from "./boxed";
import { fuzz, ringFuzz } from "./scenarios";

/**
 * Seeded fuzz over the loop fixtures (spec §12): random lines (0–2 passing loops, stops on loop roads, a dead-end
 * siding), 1–3 trains on one line or each on its own, switches left either way, lever taps. Every invariant is
 * checked; any today's router doesn't meet would be an expected failure naming the step expected to fix it (none since
 * step 4's restore).
 *
 *   npx vitest run src/routing/harness-fuzz.test.ts                         (8 seeds × 5 min: a few seconds)
 *   ROUTING_FUZZ=200 ROUTING_FUZZ_SECONDS=1800 npx vitest run --silent=false src/routing/harness-fuzz.test.ts
 *                                                                           (long: prints a line per seed that broke one,
 *                                                                           and one per seed where a stall began)
 *   npm run fuzz:long                                                       (the long one, sharded over the cores:
 *                                                                           scripts/fuzz-long.mjs; for release points)
 *
 * ROUTING_FUZZ_FIRST: the first seed (default 1), so a shard runs seeds FIRST .. FIRST + ROUTING_FUZZ − 1.
 */

const ENV: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SEEDS = Number(ENV.ROUTING_FUZZ ?? 8);
const FIRST = Number(ENV.ROUTING_FUZZ_FIRST ?? 1);
const SECONDS = Number(ENV.ROUTING_FUZZ_SECONDS ?? 300);
const LONG = ENV.ROUTING_FUZZ !== undefined;

/** Expected to fail today, and the step expected to fix each (spec §13). */
const FAILS: Partial<Record<Invariant, string>> = {};

/**
 * The routing redesign's step 0 invariants (`NEW_INVARIANTS`: docs/superpowers/specs/2026-11-07-routing-redesign.md §4)
 * known to break on these seeds today, by seed, and why: the plain fuzz's (`KNOWN_NEW`) and with signals
 * (`KNOWN_NEW_SIGNALS`). Found by the long fuzz (`npm run fuzz:long`, 200 seeds × 1800 s). A pinned kind's seed listed
 * that ran and no longer breaks fails the guard below; a counted kind (`COUNTED`) fails when fewer break than listed. So
 * the lists only shrink.
 */
// (From the long fuzz on 2026-11-07, 200 seeds × 1800 s: the old invariants held on every seed; oneOwner and netActed
// broke on none. Each break here comes within the first 30 s of its seed, so a run of 30 s or more sees it.)
// (midTurn's 11 seeds came off with step 1: nothing turns a train round mid-line now.)
// (heldFree, added with step 2b: from the full `npm run fuzz:long` (200 seeds × 1800 s), 2026-11-07. Each a train held by
// sections' slot wait though the booking core would book it a way on: holds too big, step 5's.)
const FREE = "held by sections' slot wait though the booking core would let it go (redesign step 5: sections grant by booking)";
// (2026-11-13, the user's (a): a train stands at a line end for a line-mate following it in to turn behind it
// (`Sections.convoyHold`); the core, foreseeing nothing, would book it on. The full long fuzz against lever-regrant,
// seed for seed: 7, 38, 66, 76, 116, 126, 149 and 165 went on, each its convoy hold (logged: the held engine and its
// time). 152 came off (it no longer stands where the core would book it on). With signals: since the call-on (2026-11-14, the user's yes), a signal guarding a line end lets the one behind
// in (`Sections.callOnAt`): with signals 7, 38, 66, 76, 116, 149 and 165 went on (the full long fuzz, seed for
// seed), the same convoy holds as without.)
// (2026-11-14, the swap planner overruling the room rule (fuzz 19): 19 went on, a train waiting its turn in the plan
// at 22.5 s, the planner's first moves, which the core, planning nothing, would book on.)
const SWAP = "waiting its turn in the swap planner's plan (the user's (a)), the core planning nothing";
const CONVOY = "held at a line end for a line-mate following it in to turn behind it (the user's (a)), the core foreseeing nothing";
/**
 * Seeds that stall with signals where they no longer do without: 19 and 90 (below). The convoys into a line end a signal guards
 * that stalled (7, 52, 93, 100, 105, 149, 151, 158, 189, 192, 197: the full long fuzz) run since the call-on (2026-11-14,
 * the user's yes: `Sections.callOnAt`, a signal letting a line-mate in behind a train at a line end to turn behind it;
 * 52, a signal inside the line end, since the leader is held at its signal only once it stands, `convoyHold`).
 */
/**
 * (2026-11-14, the swap planner overruling the room rule on a loopless line of three ends: 19 and 90 run without
 * signals now, every train delivering; with signals the planner stays off (`stalledForSwap`: no signals), so the room
 * rule still holds their extra train and they stall as they did before.)
 */
const SIGNAL_ROOM = "the room rule holds a train; without signals the swap planner overrules it, with signals it stays off";
const KNOWN_SIGNAL_STALLS: Record<number, string> = { 19: SIGNAL_ROOM, 90: SIGNAL_ROOM };
/** A report's seed, from its name ("fuzz seed 7 with signals"). */
const seedOfName = (name: string): number => Number(/seed (\d+)/.exec(name)?.[1] ?? -1);

const KNOWN_NEW: Partial<Record<Invariant, Record<number, string>>> = {
  // (2026-11-11, the room counting a line's ends (3 trains on one loop run): the full long fuzz against main, seed for
  // seed: 37, 91, 112, 132, 134, 145, 186 and 188 came off (their third train no longer held), nothing went on.)
  heldFree: { 7: CONVOY, 19: SWAP, 22: FREE, 34: FREE, 38: CONVOY, 66: CONVOY, 68: FREE, 69: FREE, 74: FREE, 76: CONVOY, 104: FREE, 113: FREE, 116: CONVOY, 126: CONVOY, 127: FREE, 149: CONVOY, 165: CONVOY, 183: FREE },
};
const KNOWN_NEW_SIGNALS: Partial<Record<Invariant, Record<number, string>>> = {
  // (2026-11-09, booking to the next signal (every signal of a pair a waiting point, sized per train): the full long
  // fuzz, against main seed for seed: 74 came off, 165 went on. The same 53 seeds stalled; nothing else moved.)
  // (2026-11-11, the room counting a line's ends: 37, 91, 112, 132, 134, 145, 165, 186 and 188 came off; 136 went on,
  // a seed that stands still on main too, its three trains in a ring of signals, before and after.)
  // (2026-11-13, a loop's last free road kept for a train coming the other way: 111, 126 and 165 run (no longer three
  // trains standing for good, the loop filled one way); 126 went on: a train held 5 s for the one coming at the loop,
  // which the core, foreseeing nothing, would book on.)
  // (2026-12-06, one-way signals a strong preference in planning: the full long fuzz against v1.1.10, seed for seed: 104
  // came off, 171 went on (a train held 5 s on piece 7, the core booking it 3 pieces on). The same count.)
  heldFree: { 7: CONVOY, 22: FREE, 34: FREE, 38: CONVOY, 66: CONVOY, 68: FREE, 69: FREE, 76: CONVOY, 77: FREE, 89: FREE, 113: FREE, 116: CONVOY, 126: FREE, 127: FREE, 136: FREE, 149: CONVOY, 152: FREE, 165: CONVOY, 171: FREE },
  // (14, 30, 76 and 160 came off on the merged base, before step 3 (2026-11-07, the full long fuzz on both).)
  // (2026-11-11, the room counting a line's ends: 37 came off; 165 went on. On main 165 stood still from the start (1, 0
  // and 0 stops in 30 min, the third train held); now its three run (46, 44, 44 stops), now and then held by sections
  // at a signal showing clear.)
  // (2026-11-13, a train held at its slot's end shows that slot's own signal red (a loop road's, a line end's, not
  // only a waiting point's): 66, 69, 105, 119, 165, 174 and 192 came off, the list with them.)
};

/**
 * Kinds of break that are counted, not pinned by seed. A kind waiting on a later redesign step (heldFree: step 5) breaks
 * on seeds close to chance: any routing change moves trains a little, and a few seeds go on while others come off
 * (2026-12-06: the one-way signal planning took 104 off and put 171 on, with signals). Pinned by seed, every such change
 * turned the long fuzz red for a swap. Counted, a run fails only when more seeds break than its list names (a seed
 * gone on with none come off), or fewer (take the ones come off off the list, so the count only shrinks); a swap is
 * printed and passes. Every other kind stays pinned seed by seed, and a kind with no list fails on its first break.
 * Never lengthen a counted list to make a run pass: that is a worse router.
 */
const COUNTED: ReadonlySet<Invariant> = new Set<Invariant>(["heldFree"]);
/** Set by `npm run fuzz:long` on each shard: counted kinds are then judged over all the shards (scripts/fuzz-long.mjs). */
const SHARD = ENV.ROUTING_FUZZ_SHARD !== undefined;

/** Of these runs (seeds FIRST + k): the seeds that broke `inv`, and the listed ones among the seeds run. */
function breaksOf<R>(runs: R[], inv: Invariant, broke: (r: R) => { count: number; first: string[] }, known: Partial<Record<Invariant, Record<number, string>>>): { broken: number[]; listed: number[]; first: Map<number, string> } {
  const list = known[inv] ?? {};
  const broken: number[] = [];
  const listed: number[] = [];
  const first = new Map<number, string>();
  runs.forEach((r, k) => {
    const seed = FIRST + k;
    const b = broke(r);
    if (b.count > 0) {
      broken.push(seed);
      first.set(seed, b.first[0]);
    }
    if (seed in list) listed.push(seed);
  });
  return { broken, listed, first };
}

/** Checks `inv` against its list: seed by seed, or for a counted kind by how many (see `COUNTED`). */
function checkKnown<R>(runs: R[], inv: Invariant, broke: (r: R) => { count: number; first: string[] }, name: (r: R) => string, known: Partial<Record<Invariant, Record<number, string>>>, variant: string): void {
  const { broken, listed, first } = breaksOf(runs, inv, broke, known);
  const wentOn = broken.filter((s) => !listed.includes(s));
  const cameOff = listed.filter((s) => !broken.includes(s));
  if (!COUNTED.has(inv)) {
    expect(wentOn.map((s) => `${name(runs[s - FIRST])}: ${first.get(s)}`)).toEqual([]);
    expect(cameOff.map((s) => `seed ${s}: ${known[inv]?.[s]}`), "known breaks that no longer break (take them off)").toEqual([]);
    return;
  }
  // (The shard's line for fuzz-long.mjs, which adds the shards up.)
  if (SHARD) console.log(`counted ${inv} ${variant}: broke ${broken.join(",") || "-"}; listed ${listed.join(",") || "-"}`);
  if (SHARD) return;
  if (broken.length === listed.length && wentOn.length > 0) console.log(`${inv} ${variant}: ${broken.length} seeds as listed; went on ${wentOn.join(", ")}, came off ${cameOff.join(", ")} (a swap: update the list)`);
  expect(broken.length, `${inv} ${variant}: more seeds broke than listed (went on: ${wentOn.map((s) => `${s} ${first.get(s)}`).join("; ")}; came off: ${cameOff.join(", ") || "none"})`).toBeLessThanOrEqual(listed.length);
  expect(broken.length, `${inv} ${variant}: fewer seeds broke than listed: take off ${cameOff.join(", ")} (went on: ${wentOn.join(", ") || "none"})`).toBeGreaterThanOrEqual(listed.length);
}

describe(`routing fuzz: ${SEEDS} seeds${FIRST !== 1 ? ` from ${FIRST}` : ""} × ${SECONDS} s`, () => {
  let reports: Report[] | undefined;
  const run = () =>
    (reports ??= Array.from({ length: SEEDS }, (_, k) => {
      const seed = FIRST + k;
      const h = new HarnessRun(new Layout(), { ...fuzz(seed, SECONDS), heldFree: true });
      const r = h.run(SECONDS);
      const broke = INVARIANTS.filter((i) => r.broke[i].count > 0);
      if (LONG && broke.length > 0) console.log(`seed ${seed}: ${broke.map((i) => `${i} ×${r.broke[i].count} (${r.broke[i].first[0]})`).join("; ")}`);
      // (Stalls: waits that can't end now nothing turns a train back (§16 Q3), each seed where one began.)
      if (LONG && r.stalls.begun > 0) console.log(`seed ${seed} stalls: ${r.stalls.begun} begun, stuck ${r.stalls.stuck.map((s) => (s / 120).toFixed(0)).join("/")} s (${r.stalls.why.map((w) => w ?? "-").join("/")}); stops ${r.arrivals.join("/")}; waits ${r.waits}`);
      return r;
    }));
  for (const inv of INVARIANTS) {
    const check = () => checkKnown(run(), inv, (r) => r.broke[inv], (r) => r.name, KNOWN_NEW, "plain");
    const step = FAILS[inv];
    const timeout = LONG ? 24 * 3600_000 : 60_000;
    if (step) it.fails(`${inv} (expected to fail until ${step})`, check, timeout);
    else it(inv, check, timeout);
  }
  // (A layout the fuzz deals that jams from the start (a train too many for the line, two lines head on) delivers
  // nothing now nothing turns a train back (§16 Q3): its trains must then be said to be stuck, on their cards.)
  // A hand-run train (no stops: the fuzz deals one a fifth of the time when lines aren't shared) comes to no stop by
  // design; a run of only such trains delivers by running end to end, so it counts once one has turned at an end. (Seeds 9, 41,
  // 106 and 140 are a lone hand-run train shuttling 57–150 times in 30 min: they failed this check for want of a stop.)
  it("trains deliver: at least one stop come to (or end run to, hand-run) in each run, or its trains are said to be stuck", () => {
    // (With any routed train in the run, as before: a stop come to. Only hand-run trains: an end run to.)
    const delivers = (r: Report) =>
      r.routed.some(Boolean) ? r.arrivals.some((a, k) => r.routed[k] && a > 0) : r.turns.some((t) => t.buffer + t["open-end"] > 0);
    expect(run().filter((r) => !delivers(r) && r.stalls.begun === 0).map((r) => r.name)).toEqual([]);
  });
});

/**
 * The same seeds with 0 to 6 signal marks on random joints (signals spec §10.1): every invariant holds (`redRun` and
 * `blockOne` too), and a stall the seed doesn't have without them is a ring of signals (kind "signals", or "loop-signal":
 * a train held at a signal inside a passing loop's road with its tail over the loop's points, that signal to move).
 */
describe(`routing fuzz with signals: ${SEEDS} seeds${FIRST !== 1 ? ` from ${FIRST}` : ""} × ${SECONDS} s`, () => {
  let reports: { plain: Report; marked: Report }[] | undefined;
  const run = () =>
    (reports ??= Array.from({ length: SEEDS }, (_, k) => {
      // (FIRST + k, as the plain fuzz: a shard of `npm run fuzz:long` once ran seeds 1 .. ROUTING_FUZZ here whatever its
      // FIRST, so every shard ran the same seeds with signals and those past the first shard's never ran.)
      const seed = FIRST + k;
      const marked = new HarnessRun(new Layout(), { ...fuzz(seed, SECONDS, true), heldFree: true }).run(SECONDS);
      const plain = new HarnessRun(new Layout(), fuzz(seed, SECONDS)).run(SECONDS);
      if (LONG) {
        const broke = INVARIANTS.filter((i) => marked.broke[i].count > 0);
        if (broke.length > 0) console.log(`seed ${seed} with signals: ${broke.map((i) => `${i} ×${marked.broke[i].count} (${marked.broke[i].first[0]})`).join("; ")}`);
      }
      return { plain, marked };
    }));
  const timeout = LONG ? 24 * 3600_000 : 120_000;
  for (const inv of INVARIANTS)
    it(inv, () => checkKnown(run(), inv, (r) => r.marked.broke[inv], (r) => r.marked.name, KNOWN_NEW_SIGNALS, "signals"), timeout);
  it("a stall only with a signal ring (or where the seed stalls without signals)", () => {
    const odd = (r: { plain: Report; marked: Report }) => r.marked.stalls.begun > 0 && r.plain.stalls.begun === 0 && r.marked.stalls.why.some((w) => w !== null && w !== "signals" && w !== "loop-signal");
    const known = (r: { marked: Report }) => seedOfName(r.marked.name) in KNOWN_SIGNAL_STALLS;
    expect(run().filter((r) => odd(r) && !known(r)).map((r) => `${r.marked.name}: ${r.marked.stalls.why.join("/")}`)).toEqual([]);
    expect(run().filter((r) => known(r) && !odd(r)).map((r) => r.marked.name), "known ones that no longer stall so (take them off)").toEqual([]);
  }, timeout);
});

/**
 * A route never makes it worse (the user, 2026-11-01: "The game shouldn't feel broken as soon as you add a route"): each
 * seed's layout and trains run twice, every train hand-run, and train 0 given a route (its own, else the first stop to
 * the last), the rest hand-run. With the route there must be no stall where all hand-run had none, and the stops come
 * to (every train's, a depot piece coming under it) must not drop by half or more. Over the fuzz's lines and over rings
 * (`ringFuzz`: hand-run trains one behind another round a ring with a passing loop, as on the user's map). On the rings
 * a third run, a line: 2 or 3 of the trains (by the seed) routed on one line A ⇄ B, the rest hand-run (the user,
 * 2026-11-02: line trains on a circuit follow each other, no room rule there). `ROUTE_WORSE=1` prints each seed's numbers.
 * Excused: a run whose every stall, as it began, was a boxed-in convoy (`boxedConvoy`, boxed.ts; the user's decision (4):
 * convoys into a dead end stay one train to a section, the card's fix a passing loop). Any other stall still fails.
 */
describe(`a route never makes it worse: ${SEEDS} seeds × ${SECONDS} s, lines and rings`, () => {
  /** `boxed`: of its stalls, those a boxed-in convoy when begun (`boxedConvoy`, the user's decision (4)). */
  type Run = { stalls: number; visits: number; why: string; boxed: number };
  type Pair = { name: string; hand: Run; routed: Run; line?: Run; lineOf?: number };
  const handRun = (t: TrainSpec): TrainSpec => ({ ...t, stops: undefined, line: undefined, next: undefined, vias: undefined });
  /** `routed`: how many trains get a route (0: all hand-run; 1: train 0; more: the first that many, on one line). */
  const variant = (sc: Scenario, routed: number): Scenario => ({
    ...sc,
    name: `${sc.name} (${routed === 0 ? "all hand-run" : routed === 1 ? "train 0 routed" : `a line of ${routed}`})`,
    build: (layout) => {
      const b = sc.build(layout);
      const depots = [...layout.pieceIds()].filter((id) => layout.getPiece(id)!.type.startsWith("depot"));
      const trains = b.trains.map((t, k) =>
        routed === 1 && k === 0
          ? { ...t, stops: t.stops ?? [depots[0], depots[depots.length - 1]], line: t.stops ? t.line : undefined, next: t.next ?? 0 }
          : routed > 1 && k < routed
            ? { ...t, stops: [depots[0], depots[depots.length - 1]], line: 1, next: k % 2, vias: undefined }
            : handRun(t),
      );
      // (Stops come to: a depot piece newly under a train, counted every tick for every train.)
      const under = new Map<number, Set<number>>();
      let visits = 0;
      let begun = 0;
      let boxed = 0;
      const count = (run: HarnessRun) => {
        // (Each stall as it begins: a boxed-in convoy, or not.)
        if (run.stalls.begun > begun) {
          begun = run.stalls.begun;
          if (boxedConvoy(run)) boxed++;
          (count as unknown as { boxed: number }).boxed = boxed;
        }
        for (const id of run.sim.trainIds()) {
          const t = run.sim.getTrain(id)!;
          const key = t.cars[0].id;
          const was = under.get(key) ?? new Set<number>();
          const now = new Set<number>();
          for (const q of t.bogies) if (layout.getPiece(q.pieceId)?.type.startsWith("depot")) now.add(q.pieceId);
          for (const p of now) if (!was.has(p)) visits++;
          under.set(key, now);
        }
        (count as unknown as { visits: number }).visits = visits;
        return false;
      };
      counters.set(layout, count as unknown as { visits: number; boxed?: number });
      return { ...b, trains, events: [...(b.events ?? []), { when: count, do: () => {} }] };
    },
  });
  const counters = new WeakMap<Layout, { visits: number; boxed?: number }>();
  const once = (sc: Scenario): Run => {
    const layout = new Layout();
    const r = new HarnessRun(layout, sc).run(SECONDS);
    const c = counters.get(layout);
    return { stalls: r.stalls.begun, visits: c?.visits ?? 0, why: r.stalls.why.map((w) => w ?? "-").join("/"), boxed: c?.boxed ?? 0 };
  };
  /** The trains a ring seed puts down (its line takes 2 or 3 of them, never more than there are). */
  const trainsOf = (sc: Scenario): number => sc.build(new Layout()).trains.length;
  const show = (r: Run) => `${r.visits} stops, ${r.stalls} stalls (${r.why})${r.boxed > 0 ? `, ${r.boxed} boxed in` : ""}`;
  let pairs: Pair[] | undefined;
  const run = () =>
    (pairs ??= [
      ...Array.from({ length: SEEDS }, (_, k) => ({ sc: fuzz(FIRST + k, SECONDS), lineOf: 0 })),
      ...Array.from({ length: SEEDS }, (_, k) => {
        const sc = ringFuzz(FIRST + k, SECONDS);
        return { sc, lineOf: Math.min(trainsOf(sc), 2 + ((FIRST + k) % 2)) };
      }),
    ].map(({ sc, lineOf }) => {
      const pair: Pair = { name: sc.name, hand: once(variant(sc, 0)), routed: once(variant(sc, 1)) };
      if (lineOf >= 2) {
        pair.line = once(variant(sc, lineOf));
        pair.lineOf = lineOf;
      }
      if (ENV.ROUTE_WORSE || (LONG && worse(pair))) console.log(`${pair.name}: all hand-run ${show(pair.hand)}; train 0 routed ${show(pair.routed)}${pair.line ? `; a line of ${pair.lineOf} ${show(pair.line)}` : ""}${worse(pair) ? `  WORSE: ${worse(pair)}` : ""}`);
      return pair;
    }));
  const worseThan = (hand: Run, r: Run, what: string): string[] => {
    const out: string[] = [];
    // (Every stall it has a boxed-in convoy, as it began: the user's decision (4), kept. Its stops drop with it.)
    if (r.stalls > 0 && r.boxed === r.stalls) return out;
    if (r.stalls > 0 && hand.stalls === 0) out.push(`${what}: a new stall`);
    if (r.visits * 2 <= hand.visits && hand.visits >= 4) out.push(`${what}: stops ${hand.visits} → ${r.visits}`);
    return out;
  };
  const worse = (p: Pair): string => [...worseThan(p.hand, p.routed, "routed"), ...(p.line ? worseThan(p.hand, p.line, `line of ${p.lineOf}`) : [])].join(", ");
  const timeout = LONG ? 24 * 3600_000 : 180_000;
  it("no stall the all-hand-run run doesn't have, and no drop by half in stops come to (but the known ones)", () => {
    expect(run().filter((p) => worse(p) && !(p.name in KNOWN_WORSE)).map((p) => `${p.name}: ${worse(p)}`)).toEqual([]);
  }, timeout);
  it("the known ones still are (a fix takes its entry off)", () => {
    expect(run().filter((p) => p.name in KNOWN_WORSE && !worse(p)).map((p) => p.name)).toEqual([]);
  }, timeout);
  it("the rings' lines run: every ring seed's line of 2 or 3 comes to its stops", () => {
    const lines = run().filter((p) => p.line);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((p) => p.line!.visits < 4).map((p) => `${p.name}: ${show(p.line!)}`)).toEqual([]);
  }, timeout);
});

/**
 * Seeds a route still makes worse, each with why. The convoys into a dead end the user decided to keep
 * (decision (4), 2026-11-02, and again 2026-11-06: rail-road.md) aren't listed by seed: they're recognised by their shape
 * as they stall (`boxedConvoy`, boxed.ts: a hand-run train boxed in between the end of the line and the routed train, the
 * routed stop behind it, the card's fix a passing loop), and only that shape is excused. (Listed here till 2026-11-06:
 * 74, 77, 79, 121, 127, 135, 183 and 7. 77 isn't worse any more; the rest are that shape, as are the 20 seeds the
 * hand-run runs' giving way, f54d0712, newly showed: before it both runs stalled. 68 and 125, boxed in on a line with a
 * passing loop, were listed for a day: then the loop let them pass, `boxedOnLoopLine` and `boxedPastLoop`.)
 *
 * Since 2026-11-07 nothing turns a train round short of the end of its line (the user, firm: "trains should not turn
 * around except at the end of lines"). The seeds giving way by a turn had kept running now stand, said stuck, in both
 * runs or the routed one. The boxed-in ones (74, 127, and 125's shape: the loop behind the routed train) are recognised
 * by `boxedConvoy`, its shape widened to them; the one left:
 */
const KNOWN_WORSE: Record<string, string> = {
  // (Both runs jam at 12 s, the same way: two hand-run trains in the line's end by B meet head on there, one back from
  // the buffer; no road out ahead of either, and nothing turns. The routed train then waits behind them: 2 stops come
  // to with the route against 4 all hand-run, which is when each got stuck, not a stall the route made. Was all
  // hand-run 186 stops, routed 224, while a hand-run train turned round to give way.)
  "fuzz seed 77": "two hand-run trains head on in a line's end in both runs: a true deadlock, nothing turns",
  // (2026-11-14: two hand-run trains put down one behind the other in the line's end past its last points; the one ahead
  // turns at the buffer and meets the other head on, with the routed train waiting behind them, as before. The all
  // hand-run run jammed so too (2 stops) till a train turning at a line's end counted as coming back at its points (the
  // router's `headsAt`): now it runs (140), and the routed run, unchanged at 2, reads as made worse.)
  "fuzz seed 136": "two hand-run trains head on in a line's end with the route, a true deadlock; all hand-run, they now miss each other",
};

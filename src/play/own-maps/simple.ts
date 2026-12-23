/**
 * The simple maps for the jams bar (`npm run jams -- --set simple`; report:
 * docs/agents/reports/2026-12-13-dispatcher-simple-maps.md): small layouts of the kind most players build, early in the
 * game above all — an oval, a passing loop, a line between two stations, a terminus, a branch, a figure of eight, a
 * small yard, a three-industry chain — with one to three trains. Laid by `Build` (build.ts) as the reference maps are:
 * every piece through the Editor and the tray's placement rules, depots made as a drop makes them, trains out of the
 * box, lines made as the line sheet makes them. Most have no signals, as an early player's track has none (the goals
 * player never places one: balance.test.ts); a few have a pair at each loop road, the way the reference maps do.
 * `SIMPLE_MAPS=1 npx vitest run src/play/own-maps/simple-maps.test.ts` writes them into src/play/bugmaps/simple/.
 *
 * Beside them in that folder, `balance-s<seed>-t<trains a line>-m<minute>.txt`: the balance play-through's own world
 * (the starter map, the player's track, its line and trains) at an early minute, just after routes are learned (the
 * play-through runs its train by hand before that, which the dispatcher doesn't hold): written by
 * `BALANCE=1 BALANCE_SEED=<seed> BALANCE_TRAINS_PER_LINE=<t> BALANCE_MINUTES=<m> BALANCE_MAP_AT=<m> BALANCE_MAP_DIR=<dir>
 * npx vitest run src/play/balance.test.ts`. t1: one train on a line of 16–22 stops; t2: two, a passing loop just laid.
 */
import type { CarKind } from "../../sim";
import { Build, passingLoop, type Step } from "./build";
import { secondTrack, type OwnMap } from "./maps";

const S: Step = "straight-216";
const C: Step = "curve-large";
const CR: Step = ["curve-large", true];

/** A train: an engine and `n` wagons of `kind` (an early train is an engine and three). */
const cars = (n: number, kind: CarKind = "timber"): CarKind[] => ["engine", ...Array<CarKind>(n).fill(kind)];
/** The eight-curve half turn of an oval (four large curves), right, or left with `flipped`. */
const turn = (flipped = false): Step[] => Array<Step>(4).fill(flipped ? CR : C);

/** Signal pairs at both ends of each road of a passing loop, inside its points. */
function loopSignals(b: Build, l: ReturnType<typeof passingLoop>): void {
  b.signals(b.end(l.main[0], 0));
  b.signals(b.end(l.main[l.main.length - 1], 1));
  b.signals(b.end(l.side[0], 0));
  b.signals(b.end(l.side[l.side.length - 1], 1));
}

/**
 * An oval, round right from a forest's yard heading east: `near` along the top (east), a half turn, `far` along the
 * bottom (west), a half turn, closed back onto the forest by the Auto piece. `loop`: a passing loop of `loop` straights
 * on the top, after `near`'s first `loopAt` steps (its side road outside the oval). The forest, the top's run (ids, and
 * the loop's) and the bottom's.
 */
function oval(b: Build, near: readonly Step[], far: readonly Step[], loop?: { at: number; main: number }, first: "depot-forest" | "depot-sawmill" = "depot-forest"): { A: number; top: number[]; bottom: number[]; lp: ReturnType<typeof passingLoop> | null; topAfter: number[] } {
  const A = b.start(first, -1800, -700);
  const at = loop ? loop.at : near.length;
  const r1 = b.run(b.end(A, 1), near.slice(0, at));
  const lp = loop ? passingLoop(b, r1.end, Array<Step>(loop.main).fill(S), undefined, true) : null;
  const r2 = b.run(lp ? lp.end : r1.end, [...near.slice(at), ...turn(), ...far, ...turn()]);
  b.close(r2.end, b.end(A, 0));
  const nTop = near.length - at;
  return { A, top: r1.ids, topAfter: r2.ids.slice(0, nTop), bottom: r2.ids.slice(nTop + 4, nTop + 4 + far.length), lp };
}

/** 1. An oval, a forest on the top and a sawmill on the bottom; one train. */
function ovalOne(): Build {
  const b = new Build();
  const o = oval(b, [S, S, S, S, S, S, S], [S, S, S, "depot-sawmill", S, S, S, S]);
  const M = o.bottom[3];
  b.depots();
  const t = b.train(cars(3), o.top[2], false, 100, "Logs");
  b.line(t, [o.A, M]);
  return b;
}

/** 2. The same oval, two trains on the one line, no loop (both run round the same way). */
function ovalTwo(): Build {
  const b = new Build();
  const o = oval(b, [S, S, S, S, S, S, S], [S, S, S, "depot-sawmill", S, S, S, S]);
  const M = o.bottom[3];
  b.depots();
  const t = b.train(cars(3), o.top[2], false, 100, "Logs one");
  const l = b.line(t, [o.A, M]);
  b.join(b.train(cars(3), o.bottom[6], false, 100, "Logs two"), l);
  return b;
}

/** An oval with a passing loop on its top (3 straights), a forest at the top's start and a `second` on the bottom. */
function ovalLoop(b: Build, farm = false): { o: ReturnType<typeof oval>; M: number } {
  const o = oval(b, [S, S, farm ? "depot-farm" : S, S, S], [S, S, S, S, "depot-sawmill", S, S, S, S, S, "straight-72"], { at: 2, main: 3 });
  return { o, M: o.bottom[4] };
}

/** 3. An oval with one passing loop, two trains on one line. */
function ovalLoopTwo(signals = false): () => Build {
  return () => {
    const b = new Build();
    const { o, M } = ovalLoop(b);
    if (signals) loopSignals(b, o.lp!);
    b.depots();
    const t = b.train(cars(3), o.top[1], false, 100, "Logs one");
    const l = b.line(t, [o.A, M]);
    b.join(b.train(cars(3), o.bottom[7], false, 100, "Logs two"), l);
    return b;
  };
}

/** 4. An oval with one passing loop, two lines of a train each (forest → sawmill, farm → sawmill). */
function ovalLoopTwoLines(): Build {
  const b = new Build();
  // (A farm on the top, past the loop.)
  const { o, M } = ovalLoop(b, true);
  b.depots();
  const t = b.train(cars(3), o.top[1], false, 100, "Logs");
  b.line(t, [o.A, M]);
  const F = o.topAfter[0];
  const g = b.train(cars(3, "hopper"), o.bottom[7], false, 100, "Grain");
  b.line(g, [F, M]);
  return b;
}

/**
 * A line between two ends, each a stop before a buffer: `west` and `east` the industries, `mid` the steps between,
 * `runRound`: a passing loop of two straights beside each end's stop (a run-round), `loop`: one in the middle (after
 * `mid`'s first half).
 */
function line(b: Build, west: Step, east: Step, mid: readonly Step[], opts: { runRound?: boolean; loop?: boolean } = {}): { W: number; E: number; ids: number[]; loops: ReturnType<typeof passingLoop>[] } {
  const W = b.start(west as "depot-forest", -2600, 0);
  b.lay(b.end(W, 0), "buffer");
  const loops: ReturnType<typeof passingLoop>[] = [];
  const ids: number[] = [];
  let at = b.end(W, 1);
  if (opts.runRound) {
    const r = b.run(at, [S]);
    ids.push(...r.ids);
    const l = passingLoop(b, r.end, [S, S]);
    loops.push(l);
    at = l.end;
  }
  const half = Math.floor(mid.length / 2);
  const r1 = b.run(at, opts.loop ? mid.slice(0, half) : mid);
  ids.push(...r1.ids);
  at = r1.end;
  if (opts.loop) {
    const l = passingLoop(b, at, [S, S, S]);
    loops.push(l);
    const r2 = b.run(l.end, mid.slice(half));
    ids.push(...r2.ids);
    at = r2.end;
  }
  if (opts.runRound) {
    const l = passingLoop(b, at, [S, S]);
    loops.push(l);
    const r = b.run(l.end, [S]);
    ids.push(...r.ids);
    at = r.end;
  }
  const E = b.lay(at, east as "depot-sawmill").id;
  b.lay(b.facing(E, 0), "buffer");
  return { W, E, ids, loops };
}

/** 5–6. Point to point, a run-round loop at each end; one train, or two. */
function pointToPoint(two: boolean): () => Build {
  return () => {
    const b = new Build();
    const l = line(b, "depot-forest", "depot-sawmill", [S, S, S, S, S, S, S, S], { runRound: true });
    b.depots();
    const t = b.train(cars(3), l.ids[2], false, 100, "Logs one");
    const ln = b.line(t, [l.W, l.E]);
    if (two) b.join(b.train(cars(3), l.ids[7], true, 100, "Logs two"), ln);
    return b;
  };
}

/** 14–15. Two stations on a single line, no loop; one train, or two. */
function singleLine(two: boolean): () => Build {
  return () => {
    const b = new Build();
    const l = line(b, "depot-forest", "depot-sawmill", [S, S, S, S, S, S, S, S, S, S]);
    b.depots();
    const t = b.train(cars(3), l.ids[2], false, 100, "Logs one");
    const ln = b.line(t, [l.W, l.E]);
    if (two) b.join(b.train(cars(3), l.ids[7], true, 100, "Logs two"), ln);
    return b;
  };
}

/**
 * 7. A terminus of one platform (a forest before a buffer), a single line out with a passing loop in the middle, to a
 * sawmill before a buffer at the far end; two trains on the line.
 */
function terminusOne(): Build {
  const b = new Build();
  const l = line(b, "depot-forest", "depot-sawmill", [S, S, S, S, S, S, S, S], { loop: true });
  b.depots();
  const t = b.train(cars(3), l.ids[1], false, 100, "Logs one");
  const ln = b.line(t, [l.W, l.E]);
  b.join(b.train(cars(3), l.ids[6], true, 100, "Logs two"), ln);
  return b;
}

/**
 * 8. A terminus of two platforms (a forest and a farm, each before a buffer) behind one points, a single line out with
 * a passing loop, to a far end of two roads (sawmill and mill) behind points; a line from each platform, a train each.
 */
function terminusTwo(): Build {
  const b = new Build();
  const t0 = b.start("straight-216", -1600, 0);
  // (The terminus: points off the line's west end, a platform each road.)
  const ja = b.lay(b.end(t0, 0), "switch", false, 0).id;
  const p1 = b.run(b.end(ja, 1), [S, "depot-forest"]);
  b.lay(p1.end, "buffer");
  const p2 = b.run(b.end(ja, 2), [CR, S, S, "depot-farm"]);
  b.lay(p2.end, "buffer");
  const m1 = b.run(b.end(t0, 1), [S, S, S]);
  const l = passingLoop(b, m1.end, [S, S, S]);
  const m2 = b.run(l.end, [S, S, S]);
  const jb = b.lay(m2.end, "switch", true, 0).id;
  const q1 = b.run(b.end(jb, 1), [S, "depot-sawmill"]);
  b.lay(q1.end, "buffer");
  const q2 = b.run(b.end(jb, 2), [C, S, S, "depot-mill"]);
  b.lay(q2.end, "buffer");
  const [FO, FA, SA, MI] = [p1.ids[1], p2.ids[3], q1.ids[1], q2.ids[3]];
  b.depots();
  const a = b.train(cars(3), m1.ids[1], false, 100, "Logs");
  b.line(a, [FO, SA]);
  const g = b.train(cars(3, "hopper"), m2.ids[1], false, 100, "Grain");
  b.line(g, [FA, MI]);
  return b;
}

/** 9. An oval with a branch off it at points to a farm before a buffer; a train round the oval, a shuttle from the branch. */
function branchOffOval(): Build {
  const b = new Build();
  const A = b.start("depot-forest", -1800, -700);
  const r1 = b.run(b.end(A, 1), [S, S]);
  // (Points on the top, branching north (outside the oval).)
  const j = b.points(r1.end, 0, (e, f) => e.z < f.z);
  const r2 = b.run(b.end(j, 1), [S, S, S, S, ...turn(), S, S, S, "depot-sawmill", S, S, S, "straight-144", ...turn()]);
  b.close(r2.end, b.end(A, 0));
  const br = b.run(b.end(j, 2), [CR, S, S, S, "depot-farm", S]);
  b.lay(br.end, "buffer");
  const [M, F] = [r2.ids[11], br.ids[4]];
  b.depots();
  const t = b.train(cars(3), r2.ids[1], false, 100, "Logs");
  b.line(t, [A, M]);
  const s = b.train(cars(3, "hopper"), br.ids[2], false, 100, "Grain");
  b.line(s, [F, M]);
  return b;
}

/** 10–11. A figure of eight over a diamond crossing, a forest on the east lobe, a sawmill on the west; one train, or two. */
function figureEight(two: boolean): () => Build {
  return () => {
    const b = new Build();
    const x = b.start("crossing", 0, 0);
    const e1 = b.run(b.end(x, 1), [S, "straight-108", C, C, S, "depot-forest", S, S, S, S, S, "straight-72", C, C, S, C, C, S, S, S, S, S, S, S, "straight-180"]);
    b.close(e1.end, b.end(x, 3));
    const w1 = b.run(b.end(x, 2), [S, "straight-108", CR, CR, S, "depot-sawmill", S, S, S, S, S, "straight-72", CR, CR, S, CR, CR, S, S, S, S, S, S, S, "straight-180"]);
    b.close(w1.end, b.end(x, 0));
    const [A, M] = [e1.ids[5], w1.ids[5]];
    b.depots();
    const t = b.train(cars(3), e1.ids[8], false, 100, "Logs one");
    const l = b.line(t, [A, M]);
    if (two) b.join(b.train(cars(3), w1.ids[8], false, 100, "Logs two"), l);
    return b;
  };
}

/** 12. An oval whose forest has a second track (a small yard under one crane), a passing loop; two trains on one line. */
function ovalYard(): Build {
  const b = new Build();
  // (The sawmill first, the forest on the bottom with straights either side for its second track's splits.)
  const o = oval(b, [S, S, S, S, S], [S, S, S, "depot-forest", S, S, S, S, S, S, "straight-72"], { at: 2, main: 3 }, "depot-sawmill");
  const F = o.bottom[3];
  b.depots();
  secondTrack(b, F);
  b.depots();
  const t = b.train(cars(3), o.top[1], false, 100, "Logs one");
  const l = b.line(t, [F, o.A]);
  b.join(b.train(cars(3), o.bottom[8], false, 100, "Logs two"), l);
  return b;
}

/**
 * 16. Farm → mill → bakery along a single line with two passing loops (farm and bakery before buffers, the mill
 * between the loops): a grain train farm ↔ mill, a flour train mill ↔ bakery.
 */
function chainLine(): Build {
  const b = new Build();
  const F = b.start("depot-farm", -3000, 0);
  b.lay(b.end(F, 0), "buffer");
  const r1 = b.run(b.end(F, 1), [S, S, S]);
  const l1 = passingLoop(b, r1.end, [S, S, S]);
  const r2 = b.run(l1.end, [S, "depot-mill", S]);
  const l2 = passingLoop(b, r2.end, [S, S, S]);
  const r3 = b.run(l2.end, [S, S, S]);
  const K = b.lay(r3.end, "depot-bakery").id;
  b.lay(b.facing(K, 0), "buffer");
  const M = r2.ids[1];
  b.depots();
  const g = b.train(cars(3, "hopper"), r1.ids[1], false, 100, "Grain");
  b.line(g, [F, M]);
  const f = b.train(["engine", "van", "van", "van"], r3.ids[1], true, 100, "Flour");
  b.line(f, [M, K]);
  return b;
}

/**
 * 17. Farm → mill → bakery round an oval with a passing loop: two grain trains farm → mill, a flour train mill → bakery.
 */
function chainOval(): Build {
  const b = new Build();
  const F = b.start("depot-farm", -1800, -700);
  const r1 = b.run(b.end(F, 1), [S, S]);
  const lp = passingLoop(b, r1.end, [S, S, S], undefined, true);
  const r2 = b.run(lp.end, [S, "depot-mill", S, ...turn(), S, S, S, S, "depot-bakery", S, S, S, S, S, "straight-72", ...turn()]);
  b.close(r2.end, b.end(F, 0));
  const [M, K] = [r2.ids[1], r2.ids[11]];
  b.depots();
  const g1 = b.train(cars(3, "hopper"), r2.ids[8], false, 100, "Grain one");
  const grain = b.line(g1, [F, M]);
  b.join(b.train(cars(2, "hopper"), r1.ids[1], false, 100, "Grain two"), grain);
  const f = b.train(["engine", "van", "van", "van"], r2.ids[14], false, 100, "Flour");
  b.line(f, [M, K]);
  return b;
}

export const SIMPLE_MAPS: OwnMap[] = [
  { file: "simple-01-oval-one.txt", what: "an oval, forest and sawmill, 1 train", build: ovalOne },
  { file: "simple-02-oval-two.txt", what: "the oval, 2 trains on one line, no loop (both the same way round)", build: ovalTwo },
  { file: "simple-03-oval-loop-two.txt", what: "an oval with 1 passing loop (no signals), 2 trains on one line", build: ovalLoopTwo(false) },
  { file: "simple-04-oval-loop-two-lines.txt", what: "an oval with 1 passing loop (no signals), 2 lines of 1 train (logs, grain)", build: ovalLoopTwoLines },
  { file: "simple-05-p2p-runround-one.txt", what: "point to point, a run-round loop at each end, 1 train", build: pointToPoint(false) },
  { file: "simple-06-p2p-runround-two.txt", what: "point to point, a run-round loop at each end, 2 trains on one line", build: pointToPoint(true) },
  { file: "simple-07-terminus-one.txt", what: "a 1-platform terminus, single line with 1 loop in the middle to a far stop, 2 trains", build: terminusOne },
  { file: "simple-08-terminus-two.txt", what: "a 2-platform terminus behind points, single line with 1 loop to a 2-road far end, 2 lines of 1 train", build: terminusTwo },
  { file: "simple-09-branch-off-oval.txt", what: "an oval with a branch to a dead-end farm, 1 train round the oval, 1 shuttle from the branch", build: branchOffOval },
  { file: "simple-10-figure-eight-one.txt", what: "a figure of eight over a diamond, 1 train", build: figureEight(false) },
  { file: "simple-11-figure-eight-two.txt", what: "a figure of eight over a diamond, 2 trains on one line", build: figureEight(true) },
  { file: "simple-12-oval-yard.txt", what: "an oval with a passing loop, the forest a 2-track yard, 2 trains on one line", build: ovalYard },
  { file: "simple-14-single-line-one.txt", what: "two stations on a single line, no loop, 1 train", build: singleLine(false) },
  { file: "simple-15-single-line-two.txt", what: "two stations on a single line, no loop, 2 trains on one line", build: singleLine(true) },
  { file: "simple-16-chain-line.txt", what: "farm → mill → bakery on a single line with 2 loops, a grain train and a flour train", build: chainLine },
  { file: "simple-17-chain-oval.txt", what: "farm → mill → bakery round an oval with 1 loop, 2 grain trains and a flour train", build: chainOval },
  { file: "simple-18-oval-loop-signals.txt", what: "simple-03 with a signal pair at each end of each loop road", build: ovalLoopTwo(true) },
];

import { Group, type Object3D } from "three";
import { CAR_SPECS } from "../../sim/cars";
import { TOY, type Kit } from "../kit";
import type { Asset } from "../types";

/**
 * The Flyer (a Workshop city's grand project: docs/superpowers/specs/2026-12-24-city-specialties.md, step 2): a
 * streamlined express in deep teal with an ivory speed line, and its three carriages to match, the last rounded off.
 * Code cars as the Royal Train's are (royal-train.ts): facing +x, centred, on y = 0 at the wheels' feet, their wheels
 * under a node named `flyer-bogies`. `bare` builds them in plain beech, the stage before the paint.
 */

export const FLYER_ENGINE_LENGTH = CAR_SPECS.engine.length;
export const FLYER_COACH_LENGTH = CAR_SPECS.passenger.length;
const BOGIES = "flyer-bogies";

const TEAL = "#14625c";
const IVORY = "#f1e6cc";
const RED = "#b5382a";
const BRASS = "#d9a441";
const GLASS = "#2b3644";
const BEECH = "#c9a26b";
const DECK = 12;

type Paint = ReturnType<Kit["paint"]>;
interface Paints {
  teal: Paint;
  ivory: Paint;
  red: Paint;
  brass: Paint;
}
const paints = (k: Kit, bare: boolean): Paints =>
  bare ? { teal: k.wood, ivory: k.wood, red: k.wood, brass: k.wood } : { teal: k.paint(TEAL), ivory: k.paint(IVORY), red: k.paint(RED), brass: k.paint(BRASS) };

/** A car's underframe: its wheels, its couplers and a black sole under it. */
function frame(k: Kit, len: number, inset: number, bare: boolean): Group {
  const bogies = k.bogies(len, inset, bare ? BEECH : RED);
  bogies.name = BOGIES;
  const g = k.group(bogies, k.coupler(len, 1), k.coupler(len, -1));
  g.add(k.box(k.paint(TOY.black), len - 4, 4, 26, 1, 0, DECK, 0));
  return g;
}

// How far the nose stands back from the engine's front at height `y`: upright at its foot, curving over to the top.
const NOSE_FOOT = 17;
const NOSE_TOP = 44;
const rake = (y: number): number => 36 * (1 - Math.sqrt(1 - Math.min(1, Math.max(0, (y - NOSE_FOOT) / (NOSE_TOP - NOSE_FOOT))) ** 2));
/** The nose's outline from height `from` up to `to`, its front at x `front`. */
const nose = (front: number, from: number, to: number, n = 11): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => {
    // (Closer together toward the top, where it turns the most.)
    const y = from + (to - from) * Math.sin((i / n) * (Math.PI / 2));
    return [front - rake(y), y];
  });

/** The engine, facing +x: one carved casing from its raked nose back to the cab. */
export function buildFlyerEngine(k: Kit, bare = false): Group {
  const L = FLYER_ENGINE_LENGTH;
  const p = paints(k, bare);
  const g = frame(k, L, 20, bare);
  const front = L / 2 - 2;
  const back = -L / 2 + 3;
  // The casing: its side cut out as one block, the nose raked back in a curve to the top.
  g.add(k.extrude(p.teal, [[back, 15], [front - 3, 15], ...nose(front, NOSE_FOOT, NOSE_TOP), [back, 44]], 28, 0, 0, 0, 3));
  // A narrower block along the top, running into the nose: rounds the casing's shoulders off.
  g.add(k.extrude(p.teal, [[back + 24, 43], [front - 22, 43], [front - 32, 47], [back + 24, 47.5]], 17, 0, 0, 0, 2));
  // The speed line: an ivory band from the cab along each side, tapering up over the nose, a brass line under it.
  for (const s of [-1, 1]) {
    g.add(k.extrude(p.ivory, [[back + 1, 24], [front, 24], ...nose(front, 24, 29.5, 4), [back + 1, 29.5]], 0.9, 0, 0, s * 14.3, 0.2));
    g.add(k.box(p.brass, L - 16, 1.1, 0.8, 0.2, -3, 21.4, s * 14.3));
    // The skirt: red along the foot, cut up over the wheels.
    g.add(k.box(p.red, L - 56, 5, 1.6, 0.6, 0, 13, s * 13.6));
    // Louvres behind the nose.
    for (let i = 0; i < 4; i++) g.add(k.box(p.brass, 1.4, 5.5, 0.8, 0.3, front - 24 - i * 4, 33.5, s * 14.2));
  }
  // The nose: the speed line carried round it, one brass-rimmed lamp over it, the red buffer beam under.
  g.add(k.extrude(p.ivory, [[front - 14, 24], ...nose(front + 3.3, 24, 29.5, 4), [front - 14, 29.5]], 27.4, 0, 0, 0, 0.4));
  const lx = front - rake(35) + 1.5;
  g.add(k.cylX(p.brass, 4.2, 6, lx, 35, 0, 20), k.cylX(k.paint("#fff3cf"), 3.1, 6.6, lx, 35, 0, 18));
  g.add(k.box(p.red, 4, 6, 28, 1.2, front - 1, 11, 0));
  // On top: the chimney flush in its fairing, a brass whistle, the dome's low back.
  g.add(k.cyl(k.paint(TOY.black), 4.4, 3.6, front - 32, 46, 0, 3.8, 16), k.cyl(p.brass, 1.2, 5.5, 4, 46.5, 0, 1.2, 8), k.ball(p.brass, 1.8, 4, 52.6, 0));
  g.add(k.ball(p.brass, 5, -8, 46, 0, 0.6));
  // The cab: a window band round it, an ivory roof with a brass edge.
  const cx = back + 13;
  for (const s of [-1, 1]) {
    g.add(k.box(p.brass, 17, 10, 0.8, 0.4, cx, 32.4, s * 14.3), k.box(k.paint(GLASS), 7, 7.6, 1.2, 0.3, cx - 4, 33.6, s * 14.4), k.box(k.paint(GLASS), 7, 7.6, 1.2, 0.3, cx + 4, 33.6, s * 14.4));
  }
  g.add(k.box(p.brass, 29, 1.2, 30, 0.4, cx, 45.2, 0), k.box(p.ivory, 28, 4, 29, 1.6, cx, 46, 0));
  // The nameplate, over the speed line amidships.
  if (!bare) for (const s of [-1, 1]) g.add(k.box(p.brass, 26, 5, 0.8, 0.5, -4, 33.4, s * 14.3), k.box(p.red, 24, 3.4, 1.1, 0.3, -4, 34.2, s * 14.3));
  return g;
}

/** A carriage, facing +x; `tail`: the last, its back end rounded off with a window round it and a red tail lamp. */
export function buildFlyerCoach(k: Kit, opts: { tail?: boolean; bare?: boolean } = {}): Group {
  const L = FLYER_COACH_LENGTH;
  const bare = opts.bare ?? false;
  const p = paints(k, bare);
  const g = frame(k, L, 18, bare);
  const tail = opts.tail ? 16 : 0;
  const bl = L - 6 - tail;
  const bx = tail / 2;
  const back = bx - bl / 2;
  // The body's three bands and roof: teal, the ivory line, the window band, the roof.
  g.add(k.box(p.teal, bl, 12, 29, 2, bx, 15, 0), k.box(p.ivory, bl, 5, 29.6, 0.8, bx, 24.2, 0), k.box(p.teal, bl, 14, 28.6, 1.6, bx, 28, 0));
  g.add(k.box(p.teal, bl + 1, 5, 25, 2.2, bx, 40.5, 0), k.box(p.ivory, bl - 4, 3, 15, 1.4, bx, 44.6, 0));
  if (opts.tail) {
    g.add(k.cyl(p.teal, 14.5, 12, back + 2, 15, 0, 14.5, 20), k.cyl(p.ivory, 14.8, 5, back + 2, 24.2, 0, 14.8, 20), k.cyl(p.teal, 14.3, 14, back + 2, 28, 0, 14.3, 20), k.cyl(p.teal, 14.3, 4, back + 2, 41.4, 0, 9, 20));
    g.add(k.cyl(k.paint(GLASS), 14.7, 7, back + 2, 31.5, 0, 14.7, 20));
    if (!bare) g.add(k.ball(k.paint("#e0402f"), 2.2, back - 13, 20, 0));
  }
  for (const s of [-1, 1]) {
    // One long window, divided by thin brass bars; a brass line under the ivory.
    const from = back + (opts.tail ? 6 : 8);
    const to = bx + bl / 2 - 8;
    g.add(k.box(k.paint(GLASS), to - from, 7.4, 0.9, 0.4, (from + to) / 2, 31.3, s * 14.4));
    for (let i = 1; i < 6; i++) g.add(k.box(p.brass, 1.3, 7.8, 1.2, 0.2, from + ((to - from) * i) / 6, 31.1, s * 14.4));
    g.add(k.box(p.brass, bl - 2, 1.1, 0.8, 0.2, bx, 21.4, s * 14.6));
    g.add(k.box(p.red, L - 54, 4, 1.6, 0.6, 0, 11.5, s * 13));
    // Its door, by the front end.
    g.add(k.box(p.ivory, 0.9, 21, 0.7, 0.2, to + 1.6, 16.5, s * 14.6), k.ball(p.brass, 0.9, to + 3.6, 26.8, s * 15.2));
  }
  return g;
}

/** A car's bogies (its four wheels). */
export const flyerBogies = (root: Object3D): Object3D => root.getObjectByName(BOGIES)!;

export const ASSETS: Asset[] = [
  {
    id: "train-flyer-engine",
    name: "Flyer engine",
    category: "Trains",
    tags: ["flyer", "engine", "steam", "streamlined", "express", "teal", "brass"],
    notes: "A streamlined express engine in deep teal: a raked nose, an ivory speed line all the way round, brass louvres and nameplates. A Workshop city's grand project: the fastest engine there is.",
    build: (k) => buildFlyerEngine(k),
  },
  {
    id: "train-flyer-coach",
    name: "Flyer carriage",
    category: "Trains",
    tags: ["flyer", "coach", "streamlined", "teal"],
    notes: "The Flyer's carriage: one long window divided in brass, the engine's ivory line carried on down its side.",
    build: (k) => buildFlyerCoach(k),
  },
  {
    id: "train-flyer-tail",
    name: "Flyer tail carriage",
    category: "Trains",
    tags: ["flyer", "coach", "streamlined", "observation", "teal"],
    notes: "The Flyer's last carriage, rounded off, its window running all the way round the end.",
    build: (k) => buildFlyerCoach(k, { tail: true }),
  },
];

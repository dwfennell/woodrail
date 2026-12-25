import { Group, type Material, type Object3D } from "three";
import { BRIDGE_LENGTH, RAMP_LENGTH, RISER_HEIGHT } from "../track";
import { pennant, stick } from "./build-parts";
import { TOY, type Kit } from "./kit";

/**
 * The Bridge to the Far Shore (a Port city's grand project; src/game/far-bridge.ts), stage by stage: a span and an end,
 * repeated as far as its strait is wide. Its two tracks aren't in the models: they're the map's own track, laid on the
 * deck when it's finished. A span's origin is the middle of its near pier, an end's the foot of its ramp, x out over the
 * water. Painted in the bridge kits' red when it's done; raw iron till then.
 *
 * Up to 12 spans are on the map at once, so a span is plain sticks and boxes, under a thousand triangles.
 */

export type BridgeStage = 0 | 1 | 2 | 3 | 4;

const L = BRIDGE_LENGTH;
/** The trusses stand this far either side of the middle, outside both tracks. */
const SIDE = 65;
/** The deck's top: just under the track laid on it. */
const DECK = RISER_HEIGHT - 0.6;
/** The trusses' tops, over a pier and at a span's middle: over the tallest car (48 + 76). */
const PEAK = 196;
const DIP = 138;

const STONE = "#b9b2a5";
const BRICK = "#b5654a";
const IRON = "#8b9096";
const RED = "#b8402f";
const PLANK = "#c9a26b";

const steel = (k: Kit, stage: BridgeStage) => k.paint(stage === 4 ? RED : IRON);

/** A square beam from (x0, y0) to (x1, y1) along the bridge, at z. */
function beam(k: Kit, mat: Material, x0: number, y0: number, x1: number, y1: number, z: number, t: number): Object3D {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const m = k.box(mat, len, t, t, 0, 0, 0, 0);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
  m.rotation.z = Math.atan2(y1 - y0, x1 - x0);
  return m;
}

/** A pier standing in the water at x: a stone foot, a brick shaft and a stone cap, as wide as the bridge. */
function pier(k: Kit, x: number): Group {
  const g = new Group();
  g.add(k.box(k.paint(STONE), 34, 12, 142, 3, x, 0, 0), k.box(k.paint(BRICK), 22, 24, 132, 2, x, 12, 0), k.box(k.paint(STONE), 28, DECK - 4 - 36, 140, 1.5, x, 36, 0));
  return g;
}

/** A lamp on a post (its glass lit cream). */
function lamp(k: Kit, x: number, y: number, z: number): Group {
  const g = new Group();
  g.add(stick(k, k.paint(TOY.black), 2, 14, 2, x, y, z), k.ball(k.paint("#ffe9a8"), 4, x, y + 18, z));
  return g;
}

/** The planks and the edge beams under both tracks, from x0 to x1. */
function deck(k: Kit, x0: number, x1: number): Group {
  const g = new Group();
  const w = x1 - x0;
  g.add(k.box(k.paint(PLANK), w, 4, 126, 0, (x0 + x1) / 2, DECK - 4, 0));
  // (A few darker gaps between boards, so it reads as planking.)
  for (let x = x0 + 18; x < x1; x += 18) g.add(stick(k, k.paint("#a5804e"), 1.6, 0.5, 126, x, DECK - 0.2, 0));
  return g;
}

/** One 216 mm span, its pier at x = 0. */
export function buildBridgeSpan(k: Kit, stage: BridgeStage): Object3D {
  const g = new Group();
  if (stage === 0) {
    // Where a pier will stand: a buoy each side, a pennant on them.
    for (const s of [-1, 1]) g.add(k.cyl(k.paint(TOY.orange), 8, 8, 0, 0, s * 52, 6, 12), pennant(k, TOY.orange, 26, 0, 6, s * 52));
    return k.group(g);
  }
  g.add(pier(k, 0));
  if (stage === 1) {
    // The next pier's stone, waiting on a barge with a little derrick.
    g.add(k.box(k.paint(TOY.brown), 74, 9, 40, 3, 108, 0, 0), k.box(k.paint(PLANK), 66, 1.4, 34, 0, 108, 9, 0));
    for (let i = 0; i < 6; i++) g.add(k.box(k.paint(STONE), 14, 8, 12, 1, 92 + (i % 3) * 16, 10.4, i < 3 ? -8 : 8));
    g.add(stick(k, k.paint(TOY.yellow), 3, 52, 3, 80, 10, 0), beam(k, k.paint(TOY.yellow), 80, 26, 120, 70, 0, 3), stick(k, k.metal, 0.8, 34, 0.8, 119, 36, 0));
    return k.group(g);
  }
  const iron = steel(k, stage);
  // The deck's girders, and cross beams between them.
  for (const s of [-1, 1]) g.add(k.box(iron, L, 8, 5, 0, L / 2, DECK - 9, s * SIDE));
  for (let i = 0; i <= 3; i++) g.add(stick(k, iron, 5, 5, 2 * SIDE, 14 + i * 62, DECK - 9, 0));
  // A truss each side: its top high over the piers and low between, as a cantilever's.
  const top = (x: number) => DIP + (PEAK - DIP) * Math.abs(1 - x / (L / 2)) ** 1.35;
  const xs = [0, 36, 72, 108, 144, 180, 216];
  for (const s of [-1, 1]) {
    const z = s * SIDE;
    for (let i = 0; i + 1 < xs.length; i++) {
      const [a, b] = [xs[i], xs[i + 1]];
      g.add(beam(k, iron, a, top(a), b, top(b), z, 5));
      // (The slanting ties lean toward the nearer pier, up from the deck.)
      if (i < 3) g.add(beam(k, iron, b, DECK, a, top(a), z, 3));
      else g.add(beam(k, iron, a, DECK, b, top(b), z, 3));
      if (i > 0) g.add(stick(k, iron, 3, top(a) - DECK, 3, a, DECK, z));
    }
    // Over the pier, a tower leg.
    g.add(k.box(iron, 9, PEAK - DECK + 6, 7, 0, 0, DECK, z));
  }
  // Braces across the tops, clear of the tallest train.
  for (const x of [0, 72, 144]) g.add(stick(k, iron, x === 0 ? 7 : 3, x === 0 ? 7 : 3, 2 * SIDE, x, top(x) - 2, 0));
  g.add(stick(k, iron, 5, 5, 2 * SIDE, 0, 140, 0));
  if (stage === 2) {
    g.add(k.peg(TOY.orange, TOY.yellow, 40, DECK - 4, SIDE), k.peg(TOY.blue, TOY.yellow, 170, DECK - 4, -SIDE));
    return k.group(g);
  }
  g.add(deck(k, 0, L));
  if (stage === 4) {
    for (const s of [-1, 1]) g.add(lamp(k, 0, PEAK + 6, s * SIDE), lamp(k, L / 2, DIP + 3, s * SIDE));
  } else g.add(k.box(k.paint(PLANK), 44, 8, 16, 0, 90, DECK, 0), k.peg(TOY.orange, TOY.yellow, 130, DECK, 10));
  return k.group(g);
}

/** The shape of a ramp's bank from its foot to `len`, just under the track's easing (`path.ts`: a smoothstep). */
function bank(len: number): [number, number][] {
  const pts: [number, number][] = [[4, 0]];
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    if (t * RAMP_LENGTH > len) break;
    pts.push([t * RAMP_LENGTH, Math.max(0.4, RISER_HEIGHT * t * t * (3 - 2 * t) - 0.8)]);
  }
  pts.push([Math.min(len, RAMP_LENGTH), 0]);
  return pts;
}

/** An end: its ramp up from the foot at x = 0, and a gate of two stone towers where the spans begin. */
export function buildBridgeEnd(k: Kit, stage: BridgeStage): Object3D {
  const g = new Group();
  const X = RAMP_LENGTH - 8;
  if (stage === 0) {
    // The site, staked and strung out on the beach, a sign in the bridge's red.
    for (const [x, z] of [[8, -64], [8, 64], [X, -64], [X, 64]] as const) g.add(stick(k, k.wood, 3, 14, 3, x, 0, z));
    for (const s of [-1, 1]) g.add(stick(k, k.paint(TOY.white), X - 8, 0.8, 0.8, (X + 8) / 2, 11, s * 64));
    for (const s of [-1, 1]) g.add(k.box(k.wood, 3, 26, 3, 0, 30, 0, s * 16));
    g.add(k.box(k.paint(RED), 2.4, 20, 44, 1, 30, 20, 0), k.box(k.paint(TOY.white), 2.8, 3, 36, 0.5, 30, 28, 0));
    g.add(k.peg(TOY.orange, TOY.yellow, 60, 0, 30), k.peg(TOY.blue, TOY.yellow, 84, 0, -26));
    return k.group(g);
  }
  // The bank, in brick between stone walls.
  g.add(k.extrude(k.paint(BRICK), bank(RAMP_LENGTH), 128, 0, 0, -64, 0));
  for (const s of [-1, 1]) g.add(k.extrude(k.paint(STONE), bank(RAMP_LENGTH).map(([x, y]) => [x, y === 0 ? 0 : y + 4] as [number, number]), 6, 0, 0, s * 67 - 3, 0));
  const tall = stage === 1 ? 74 : 176;
  for (const s of [-1, 1]) {
    g.add(k.box(k.paint(STONE), 24, 56, 13, 1.5, X - 6, 0, s * 65), k.box(k.paint(BRICK), 20, tall - 56, 11, 1, X - 6, 56, s * 65));
    if (stage >= 2) g.add(k.box(k.paint(STONE), 25, 6, 14, 1, X - 6, tall, s * 65), k.cone(k.paint("#5c6b78"), 9, 18, X - 6, tall + 6, s * 65, 4));
  }
  if (stage === 1) {
    g.add(stick(k, k.wood, 30, 3, 10, 40, 14, -20), k.peg(TOY.orange, TOY.yellow, 80, 30, 20));
    return k.group(g);
  }
  // The gate's lintel, over the tallest train.
  g.add(k.box(k.paint(STONE), 18, 9, 122, 1, X - 6, 142, 0), k.box(k.paint(BRICK), 14, 16, 122, 1, X - 6, 151, 0), k.box(k.paint(STONE), 18, 4, 122, 1, X - 6, 167, 0));
  if (stage === 4) {
    // The bridge's crest over the way in: a gold sun on red, and flags on the towers.
    g.add(k.cylX(k.paint(RED), 13, 20, X - 6, 157, 0, 20), k.cylX(k.paint(TOY.yellow), 7, 22, X - 6, 157, 0, 16));
    for (const s of [-1, 1]) g.add(pennant(k, s < 0 ? TOY.yellow : RED, 26, X - 6, 198, s * 65), lamp(k, 14, 6, s * 67));
  }
  return k.group(g);
}

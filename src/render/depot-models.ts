import { type BufferGeometry, CylinderGeometry, type Material } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { DepotRole } from "../economy";
import { ROOF_PAINTS } from "../props/rows";
import { type CraneSpec, GANTRY_HALF } from "./depot-layout";
import type { Materials } from "./materials";

/**
 * What a depot's yard is drawn with (split from depot-view.ts): its upgrades' machines and where they stand, each
 * industry's buildings (a Blender part or the catalogue's models), and its crane frame's parts. Tables and geometry
 * makers only, used when a yard is built (`DepotView.buildStatic`), never per frame.
 */

/** Each industry's buildings as a Blender part (tools/blender/dressing.py), with its colours. */
/**
 * Where an upgrade's machine stands in its yard (depot frame: t along the track, l out from it), for Game mode's
 * upgrades (Harvesters II and the like; models in dressing.glb, from Asset Gen).
 */
export const UPGRADE_SPOTS: Record<string, { t: number; l: number; turn?: number }> = {
  // Forest yard: the free end beyond the hut's far side, booms reaching away from the track (turned so the model's +x
  // runs out across the yard), clear of the log pile and the jib.
  "upgrade-log-loader": { t: 40, l: 66, turn: -Math.PI / 2 },
  "upgrade-steam-log-crane": { t: 40, l: 66, turn: -Math.PI / 2 },
  // Sawmill: the far end, past the plank pile and the gantry.
  "upgrade-saw-bench": { t: 176, l: 72 },
  "upgrade-steam-saw-house": { t: 172, l: 92 },
  // Farm yard: the open ground between the grain pile and the barn, off the crop beds.
  "upgrade-tractor": { t: 136, l: 46 },
  // Mill: beside the flour sacks, between the piles and the windmill.
  "upgrade-millstones": { t: 112, l: 96 },
  // Quarry: between the tool shed and the stone pile, its chute toward the track.
  "upgrade-stone-crusher": { t: 68, l: 92 },
  // Tech tree 4's machines, drawn from code (`CODE_MACHINES`): each on the yard's open ground beside its piles.
  "upgrade-winding-engine": { t: 40, l: 84 },
  "upgrade-furnace": { t: 184, l: 42 },
  "upgrade-lathe": { t: 162, l: 38 },
  "upgrade-steam-hammer": { t: 162, l: 38 },
  // Lift and load: the goods lift against the warehouse's near end, its cage toward the track.
  "upgrade-goods-lift": { t: 104, l: 92 },
};

export type Add = (m: Material, g: BufferGeometry, t: number, l: number, y: number) => void;
/**
 * Upgrade machines with no Blender part, drawn from code in the yard's frame (t, l about their spot; y up from the
 * pad): a few rounded boxes and cylinders each, in the yard's own paints, batched with the yard (no draw call of their
 * own). Static: they stand still, so they cost nothing per frame.
 */
export const CODE_MACHINES: Record<string, (add: Add, mats: Materials, t: number, l: number) => void> = {
  // Mines II: a winding engine house, its chimney, and a winding wheel on a frame.
  "upgrade-winding-engine": (add, m, t, l) => {
    add(m.lacquer("#8a4b32"), new RoundedBoxGeometry(30, 22, 24, 2, 2), t, l, 11);
    add(m.lacquer("#3a3a3a"), new RoundedBoxGeometry(34, 3, 28, 1, 1.2), t, l, 23.5);
    add(m.lacquer("#5a5048"), new CylinderGeometry(2.6, 3.2, 26, 10), t + 10, l + 8, 38);
    for (const dl of [-7, 7]) add(m.naturalWood, new RoundedBoxGeometry(3, 34, 3, 1, 0.8), t - 4, l + dl - 22, 17);
    add(m.lacquer("#c8442f"), new CylinderGeometry(9, 9, 2.4, 18).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), t - 4, l - 22, 35);
  },
  // Foundry II: a second furnace, round and tapering, with a glowing mouth and a stack.
  "upgrade-furnace": (add, m, t, l) => {
    add(m.lacquer("#6e6259"), new CylinderGeometry(8, 11, 28, 14), t, l, 14);
    add(m.lacquer("#ff8a2a"), new RoundedBoxGeometry(3, 8, 10, 1, 1), t, l - 10, 9);
    add(m.lacquer("#3a3a3a"), new CylinderGeometry(3.5, 4.2, 22, 10), t, l, 39);
  },
  // Joinery: a turning lathe on its bench, a chair leg in it.
  "upgrade-lathe": (add, m, t, l) => {
    add(m.naturalWood, new RoundedBoxGeometry(30, 12, 12, 1, 1.5), t, l, 6);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(8, 10, 10, 1, 1.5), t - 10, l, 17);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(5, 8, 8, 1, 1.2), t + 11, l, 16);
    add(m.blockWood, new CylinderGeometry(2, 2.6, 16, 10).rotateZ(Math.PI / 2), t, l, 17);
  },
  // Lift and load: a tall goods lift (a blue tower, a yellow cage half way up with crates in it, a red winding wheel on
  // top) and two more storeys on the warehouse beside it, for goods stacked three high.
  "upgrade-goods-lift": (add, m, t, l) => {
    for (const dt of [-6, 6]) for (const dl of [-7, 7]) add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(3, 82, 3, 1, 0.8), t + dt, l + dl, 41);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(16, 4, 18, 1, 1), t, l, 83);
    add(m.lacquer("#e6b52c"), new RoundedBoxGeometry(11, 12, 13, 1, 1.2), t, l, 44);
    add(m.naturalWood, new RoundedBoxGeometry(7, 6, 8, 1, 1), t, l - 1, 41);
    add(m.lacquer("#c8442f"), new CylinderGeometry(6, 6, 2.4, 16).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), t, l, 91);
    // The warehouse's upper storeys: brown, a red roof on top (over the old one), windows toward the track.
    add(m.lacquer("#7a4a2a"), new RoundedBoxGeometry(86, 30, 38, 2, 3), t + 50, l, 58);
    add(m.lacquer("#c8442f"), new RoundedBoxGeometry(92, 5, 43, 1, 2), t + 50, l, 75);
    for (const dt of [-30, -10, 10, 30]) add(m.lacquer("#f0ebe0"), new RoundedBoxGeometry(8, 9, 1.5, 1, 0.6), t + 50 + dt, l - 19.5, 60);
  },
  // Tool works: a steam hammer, its frame over an anvil, and its little boiler.
  "upgrade-steam-hammer": (add, m, t, l) => {
    add(m.lacquer("#3a3a3a"), new RoundedBoxGeometry(14, 8, 12, 1, 1.5), t, l, 4);
    for (const dt of [-8, 8]) add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(3, 34, 4, 1, 0.8), t + dt, l, 17);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(20, 4, 6, 1, 1), t, l, 36);
    add(m.lacquer("#5a5048"), new RoundedBoxGeometry(7, 10, 7, 1, 1.2), t, l, 23);
    add(m.lacquer("#c8442f"), new CylinderGeometry(5, 5, 16, 12), t, l + 16, 8);
  },
};

export const INDUSTRY_MODELS: Partial<Record<DepotRole, { part: string; slots: Record<string, string> }>> = {
  workshop: { part: "industry-workshop", slots: { roof: ROOF_PAINTS.blue, doors: "#c8442f", sign: "#e6b52c" } },
  sawmill: { part: "industry-sawmill-shed", slots: { roof: ROOF_PAINTS.red } },
  forest: { part: "industry-forest-hut", slots: { roof: ROOF_PAINTS.green } },
  farm: { part: "industry-farm", slots: { silo: "#f0ebe0", roof: ROOF_PAINTS.red } },
  mill: { part: "industry-mill", slots: { cap: "#2f6db5" } },
  quarry: { part: "industry-quarry", slots: { roof: ROOF_PAINTS.red } },
  // (In the goods-shed kit's look and colours, bldg-goods-shed: no slots.)
  warehouse: { part: "industry-warehouse", slots: {} },
  mine: { part: "industry-mine", slots: {} },
  carpenter: { part: "industry-carpenter", slots: {} },
  smithy: { part: "industry-smithy", slots: {} },
  power: { part: "industry-power", slots: {} },
  harbour: { part: "industry-harbour", slots: { roof: ROOF_PAINTS.blue } },
  foundry: { part: "industry-foundry", slots: {} },
};

/**
 * Industries dressed with the catalogue's own models (no Blender part of their own): each model, where it stands in the
 * yard (depot frame), turned by `turn` (default a quarter turn: a building's front, +z, to the track) and scaled by
 * `scale`. Loaded on first use (`catalogueModel`); till then, and in unit tests, stand-ins are drawn from code.
 */
export const CATALOGUE_DRESSING: Partial<Record<DepotRole, readonly { asset: string; t: number; l: number; turn?: number; scale?: number }[]>> = {
  // The dairy at the far end, cows grazing between it and the churns.
  dairy: [
    { asset: "bldg-dairy", t: 160, l: 84 },
    { asset: "life-cow", t: 104, l: 98, turn: 0.4 },
    { asset: "life-cow", t: 122, l: 80, turn: 2.6 },
  ],
  bakery: [{ asset: "bldg-bakery", t: 156, l: 84 }],
  // The creamery: the catalogue's red barn, a cow at its door.
  creamery: [
    { asset: "bldg-red-barn", t: 160, l: 86 },
    { asset: "life-cow", t: 110, l: 98, turn: 0.9 },
  ],
  // The brickworks: the catalogue's factory with its banded chimney (a brick works, its notes say).
  brickworks: [{ asset: "bldg-factory", t: 156, l: 86 }],
  // The car factory: the catalogue's goods shed as its assembly hall, and a new car waiting by the door.
  // The airport: the catalogue's control tower, its radar turning in the catalogue (here it stands).
  airport: [{ asset: "bldg-control-tower", t: 176, l: 92 }],
  carworks: [
    { asset: "bldg-goods-shed", t: 162, l: 86 },
    { asset: "veh-family-car", t: 116, l: 100, turn: 0.4, scale: 0.6 },
  ],
  // The post office: the catalogue's, a postie with a sack at its door.
  postoffice: [
    { asset: "bldg-post-office", t: 160, l: 86 },
    { asset: "life-postie", t: 116, l: 100, turn: 0.5 },
  ],
  // The ice cream factory: the catalogue's kiosk (its cone turns in the catalogue; here it stands) and a seller.
  icecream: [
    { asset: "bldg-ice-cream-kiosk", t: 160, l: 88 },
    { asset: "life-ice-cream-seller", t: 118, l: 100, turn: 0.6 },
  ],
  // The juice works: the catalogue's watermill as its cider press, and an apple tree by it.
  juicer: [
    { asset: "bldg-watermill", t: 160, l: 86 },
    { asset: "scene-apple-tree", t: 112, l: 96, turn: 1.1 },
  ],
  // The goods chains' (2026-11-04), beside their own buildings and crops (`chainYard`, drawn from code): a farmer in
  // the beet, beehives by the flowers, the jam kitchen a thatched cottage with an apple tree, a chef at the chocolate
  // factory's door, and the catalogue's toy shop (a pinwheel on its roof) as the toy workshop.
  beetfield: [{ asset: "life-farmer", t: 120, l: 98, turn: 0.8 }],
  flowerfield: [{ asset: "scene-beehives", t: 192, l: 96, turn: 0.3, scale: 0.8 }],
  jamworks: [
    { asset: "bldg-thatched-cottage", t: 160, l: 86 },
    { asset: "scene-apple-tree", t: 114, l: 98, turn: 2.2 },
  ],
  chocworks: [{ asset: "life-chef", t: 120, l: 96, turn: 0.5 }],
  toyworks: [{ asset: "bldg-toy-shop", t: 160, l: 86 }],
  // Two rows of apple trees beyond the crates.
  orchard: [
    { asset: "scene-apple-tree", t: 112, l: 70, turn: 0 },
    { asset: "scene-apple-tree", t: 148, l: 72, turn: 1.3 },
    { asset: "scene-apple-tree", t: 184, l: 70, turn: 2.1 },
    { asset: "scene-apple-tree", t: 96, l: 100, turn: 0.7 },
    { asset: "scene-apple-tree", t: 132, l: 102, turn: 2.9 },
    { asset: "scene-apple-tree", t: 168, l: 100, turn: 1.8 },
  ],
};

/** A crane frame's parts (load in place: it travels): a gantry's legs and beam, a jib's foot, mast and cap. */
export type FramePart = "leg" | "beam" | "foot" | "mast" | "cap";
export const FRAME_PARTS: readonly FramePart[] = ["leg", "beam", "foot", "mast", "cap"];
/** Each part's shape at a set size (scaled to a crane's: `framePieces`), t along x, l along z, centred. */
export const FRAME_GEOMETRY: Record<FramePart, () => BufferGeometry> = {
  leg: () => new RoundedBoxGeometry(6, 72, 6, 1, 1.2),
  beam: () => new RoundedBoxGeometry(6, 5, GANTRY_HALF * 2 + 6, 1, 1.2),
  foot: () => new RoundedBoxGeometry(14, 6, 14, 1, 1.5),
  mast: () => new CylinderGeometry(2.8, 3.2, 60, 12),
  cap: () => new CylinderGeometry(4.2, 4.2, 3, 14),
};

/** A crane's frame as parts: where each stands across the depot (l) and up (y), and its scale up (sy) and across (sz). */
export function framePieces(c: CraneSpec, base: number): { part: FramePart; l: number; y: number; sy: number; sz: number }[] {
  if (c.kind === "jib")
    return [
      { part: "foot", l: c.l, y: base + 3, sy: 1, sz: 1 },
      { part: "mast", l: c.l, y: (base + c.height + 4) / 2, sy: (c.height + 4 - base) / 60, sz: 1 },
      { part: "cap", l: c.l, y: c.height + 5, sy: 1, sz: 1 },
    ];
  // Gantry: two legs either side of the track and yard, and a beam across. (Spanning a depot's several tracks: longer,
  // `half`.)
  const half = c.half ?? GANTRY_HALF;
  return [
    { part: "leg", l: c.l - half, y: (c.height + 6) / 2, sy: (c.height + 6) / 72, sz: 1 },
    { part: "leg", l: c.l + half, y: (c.height + 6) / 2, sy: (c.height + 6) / 72, sz: 1 },
    { part: "beam", l: c.l, y: c.height + 6.5, sy: 1, sz: (half * 2 + 6) / (GANTRY_HALF * 2 + 6) },
  ];
}

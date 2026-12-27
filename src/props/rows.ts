import { hashInts } from "../landscape/edges";
import { CELL } from "../landscape/grid";

/**
 * Towns in rows (spec 2026-11-14-town-rows-design.md): a town's houses and shops drawn as joined rows on pavement
 * tiles (the `row-*` models, tools/blender/bldg_rows.py), in a palette of the town's own. How every town is drawn and
 * grows; the code that dresses a town takes `rows` (false: as towns were before, kept for tests that compare the two).
 */

/** A row model's id (a catalogue asset in the `row` file). */
export const isRow = (asset: string): boolean => asset.startsWith("row-");

/**
 * The body colours a row building can wear, and each one's door: paints a step softer than a train's, so a full town
 * is a setting for the trains and not a rival to them. (The first four are what an old save's 0 to 3 mean.)
 */
export const ROW_BODIES = ["#f3e7cb", "#c2604a", "#e6b458", "#7fae8c", "#5f8cba", "#dd946c", "#abc8d3", "#9dab62"] as const;
export const ROW_DOORS = ["#2f6048", "#f3e7cb", "#3f6fb0", "#f3e7cb", "#f3e7cb", "#2f6048", "#a8473a", "#f3e7cb"] as const;
/** What the second house of a pair or a terrace wears beside each body: a paler paint that goes with it. */
export const ROW_SECONDS = ["#ecd08c", "#eec7a2", "#f3e7cb", "#ecd79c", "#c4d8de", "#f3e7cb", "#f3e7cb", "#ecd79c"] as const;
/** The roof colours: tile, slate, moss, brown; and the far shore's blue. */
export const ROW_ROOFS = ["#96493a", "#566575", "#4a6f5a", "#806250", "#4a7fb5"] as const;

/**
 * The other roofs' paints, each a hair off the toy's own (red, blue, yellow, leaf green, slate, brick, near-black,
 * the cathedral's lead), too little to see: so the paint's shader knows a roof, and shingles it, from a red wagon or a
 * blue door (`src/render/woodblock.ts`). tools/blender/kit.py's `ROOF_PAINT` gives a model's gable roofs these.
 */
export const ROOF_PAINTS = { red: "#c54530", blue: "#2c69b2", yellow: "#e3b22d", green: "#3a8c4b", slate: "#47525d", brick: "#a5523a", dark: "#2f3034", lead: "#586d83", shed: "#7a8592" } as const;

/** The colours a row model's slots take for a prop's `variant`: a body (and its door) and a roof, the same in every town. */
export function rowColours(variant: number): { body: string; second: string; roof: string; door: string } {
  const v = Math.max(0, Math.floor(variant));
  const body = v % ROW_BODIES.length;
  return { body: ROW_BODIES[body], second: ROW_SECONDS[body], roof: ROW_ROOFS[Math.floor(v / ROW_BODIES.length) % ROW_ROOFS.length], door: ROW_DOORS[body] };
}

/**
 * The stand-in colours a row model is made in (tools/blender/bldg_rows.py): nothing else on the map wears them. Two for
 * the roof's colour: a house's is smooth boards, a landmark's (`tiles`) is cut into shingles (`src/render/woodblock.ts`).
 */
export const ROW_SLOTS = { body: "#ff00a0", second: "#ffa000", roof: "#00ffa0", door: "#a000ff", tiles: "#00a0ff" } as const;

/** What each stand-in colour becomes for `variant`. */
export function rowPaint(variant: number): (colour: string) => string {
  const c = rowColours(variant);
  const swap: Record<string, string> = { [ROW_SLOTS.body]: c.body, [ROW_SLOTS.second]: c.second, [ROW_SLOTS.roof]: c.roof, [ROW_SLOTS.tiles]: c.roof, [ROW_SLOTS.door]: c.door };
  return (colour) => swap[colour] ?? colour;
}

/** The colours a town builds in (indices into `ROW_BODIES` and `ROW_ROOFS`). */
export interface RowPalette {
  /** Its walls; the last is the odd house out: one in `ODD_BODY`, or where every other stands beside it already. */
  bodies: readonly number[];
  /** Nearly every roof, and the odd one: one in `oddRoof`. */
  roofs: readonly [number, number];
  oddRoof: number;
}

const ODD_BODY = 10;

/** Colours that go together: three walls and an odd one out, under one roof colour with now and then another. */
const SCHEMES: readonly RowPalette[] = [
  { bodies: [0, 2, 5, 4], roofs: [0, 3], oddRoof: 6 }, // cream, honey, apricot (a blue) under tile
  { bodies: [0, 6, 4, 1], roofs: [1, 0], oddRoof: 6 }, // cream and blues (a brick) under slate
  { bodies: [0, 3, 2, 1], roofs: [3, 0], oddRoof: 6 }, // cream, sage, honey (a brick) under brown
  { bodies: [0, 1, 5, 6], roofs: [1, 3], oddRoof: 6 }, // cream, brick, apricot (a pale blue) under slate
  { bodies: [0, 7, 3, 5], roofs: [0, 2], oddRoof: 6 }, // cream and greens (an apricot) under tile
  { bodies: [0, 2, 6, 3], roofs: [2, 3], oddRoof: 6 }, // cream, honey, pale blue (a sage) under moss
];

/** What the far shore's towns build in: white, under terracotta and blue. */
export const FAR_PALETTE: RowPalette = { bodies: [0], roofs: [0, 4], oddRoof: 2 };

/** A town at home's colours, for good (one after another, so two towns near each other in number never match). */
export const townPalette = (seed: number, townId: number): RowPalette => SCHEMES[((hashInts(seed, 0x70a1) >>> 0) % SCHEMES.length + townId) % SCHEMES.length];

/**
 * A new slice's `variant`: from the town's palette by `hash` (its squares' and its town's). Never the body colour of
 * a slice already standing beside it (`besides`: their variants) while the palette has another.
 */
export function rowVariant(palette: RowPalette, hash: number, besides: readonly number[]): number {
  const taken = new Set(besides.map((v) => Math.floor(v) % ROW_BODIES.length));
  const { bodies } = palette;
  const h = hash >>> 0;
  const usual = Math.max(1, bodies.length - 1);
  const odd = bodies[bodies.length - 1];
  const order = Array.from({ length: usual }, (_, k) => bodies[(h + k) % usual]);
  if ((h >>> 16) % ODD_BODY === 0) order.unshift(odd);
  else order.push(odd);
  return (order.find((b) => !taken.has(b)) ?? order[0]) + ROW_BODIES.length * roofFor(palette, h);
}

/** What a building's colours are drawn by: its first square, and its town. */
export const rowHash = (cell: number, townId: number): number => hashInts(cell, townId, 0x51ce);

/** The roof (an index into `ROW_ROOFS`) a building with this hash takes from its town's palette. */
const roofFor = (palette: RowPalette, hash: number): number => palette.roofs[((hash >>> 0) >>> 8) % palette.oddRoof === 0 ? 1 : 0];

/**
 * A saved building's `variant` in its town's palette: its body kept if the town still builds in it, else a new one, and
 * the roof it would be built with today. The same again however often it's done, so nothing in a save says it has been,
 * and a building made since the palettes came never changes.
 */
export function repainted(variant: number, palette: RowPalette, hash: number, besides: readonly number[]): number {
  const body = Math.floor(variant) % ROW_BODIES.length;
  return palette.bodies.includes(body) ? body + ROW_BODIES.length * roofFor(palette, hash) : rowVariant(palette, hash, besides);
}

/** The row models, by the squares their lot has. */
export const ROW_ASSETS = {
  one: {
    /** Two narrow houses side by side under their own roofs. */
    pair: ["row-pair-a", "row-pair-b", "row-pair-c"],
    /** One house the width of its lot. */
    wide: ["row-wide-a", "row-wide-b", "row-wide-c"],
    /** A cottage or a bungalow: it stays low. */
    low: ["row-low-a", "row-low-b"],
    /** The plain shop (what every shop on one square was until 2026-12-27), and the rare toy shop. */
    shop: ["row-shop", "row-toy-shop"],
    /** What most plain shops are instead (`shopKind`). */
    shops: ["row-shop-grocer", "row-shop-gable", "row-shop-two"],
    corner: ["row-corner-shop"],
  },
  two: { terrace: "row-terrace", bakery: "row-bakery", cafe: "row-cafe", post: "row-post", flats: "row-flats" },
  four: { court: "row-court" },
} as const;

/**
 * What a plain shop is, by its building's id: one in four stays the plain one, the others are one of three kinds, not
 * one standing beside it (`beside`: the models there) while there's another. Only ever asked of a `row-shop`: whether
 * it stays one goes by its id alone, so a shop's kind is settled once and moving it never changes it.
 */
export function shopKind(building: number, beside: readonly string[]): string {
  const h = hashInts(building, 0x5b09) >>> 0;
  if (h % 4 === 0) return ROW_ASSETS.one.shop[0];
  const kinds = ROW_ASSETS.one.shops;
  const order = kinds.map((_, k) => kinds[((h >>> 8) + k) % kinds.length]);
  return order.find((a) => !beside.includes(a)) ?? order[0];
}

/** Out from here (mm from its centre) is a town's edge: new houses there are often cottages, and gaps in its rows are grass. */
export const TOWN_EDGE = 3 * CELL;
/** Of the new one-square houses at the edge, the share that are cottages in their gardens. */
const COTTAGE_SHARE = 0.55;

/**
 * The cottage a new plain house on one square is, `away` (mm) from its town's centre: none nearer than the edge, nor
 * for the others out there (they're in the town's own styles). By its squares' hash, so it draws on no random stream.
 */
export function edgeCottage(away: number, hash: number): string | undefined {
  if (away < TOWN_EDGE) return undefined;
  const h = hashInts(hash, 0xc077) >>> 0;
  return (h % 1000) / 1000 < COTTAGE_SHARE ? ROW_ASSETS.one.low[(h >>> 12) % 2] : undefined;
}

/** Every row house's and shop's id (each made four ways, to stack storeys from: see `stackOf`). */
export const rowAssetIds = (): string[] => [...Object.values(ROW_ASSETS.one).flat(), ...Object.values(ROW_ASSETS.two), ...Object.values(ROW_ASSETS.four)];

/**
 * Landmarks and civic places in the style: the model each of today's becomes, by its lot's squares (1; 2 along the
 * street; 4, a 2 x 2 block, the building on the street's two squares and its grounds behind). Each is made for its lot,
 * tile and all, so none is ever drawn smaller than modelled.
 */
export const ROW_CIVIC: Readonly<Record<string, { readonly 1?: string; readonly 2?: string; readonly 4?: string }>> = {
  "bldg-church": { 2: "row-church", 4: "row-church-4" },
  "bldg-market-hall": { 2: "row-market-hall", 4: "row-market-hall-4" },
  "bldg-library": { 1: "row-library-1", 2: "row-library" },
  "bldg-town-hall": { 2: "row-town-hall", 4: "row-town-hall-4" },
  "bldg-fire-station": { 1: "row-fire-station-1", 2: "row-fire-station" },
  "bldg-police-station": { 1: "row-police-station-1", 2: "row-police-station" },
  "bldg-hospital": { 1: "row-hospital-1", 2: "row-hospital", 4: "row-hospital-4" },
  "bldg-station-clock": { 1: "row-clock-tower", 2: "row-clock-tower-2" },
  "bldg-castle-gate": { 4: "row-castle-gate-4" },
  "bldg-lighthouse": { 1: "row-lighthouse", 2: "row-lighthouse-2" },
  "bldg-ice-cream-kiosk": { 1: "row-kiosk", 2: "row-kiosk-2" },
  // (A cinema stands in the toy shop's model: on two squares it has one of its own.)
  "bldg-toy-shop": { 2: "row-cinema" },
};

/** Every civic row model's id, with its lot: squares along the street, and squares deep. */
export function civicAssets(): { id: string; squares: 1 | 2; deep: 1 | 2 }[] {
  const out: { id: string; squares: 1 | 2; deep: 1 | 2 }[] = [];
  for (const by of Object.values(ROW_CIVIC)) {
    if (by[1]) out.push({ id: by[1], squares: 1, deep: 1 });
    if (by[2]) out.push({ id: by[2], squares: 2, deep: 1 });
    if (by[4]) out.push({ id: by[4], squares: 2, deep: 2 });
  }
  return out;
}

/**
 * The civic row one of today's models becomes on a lot of `squares` (none: it has none for that lot). On a 2 x 2
 * block, one made for two squares stands on the street's two.
 */
export function civicRow(old: string, squares: number): string | undefined {
  const by = ROW_CIVIC[old];
  if (!by) return undefined;
  return squares >= 4 ? (by[4] ?? by[2]) : squares === 2 ? by[2] : by[1];
}

/** The squares of the lot a row model is made for: 1, 2 along the street, or 4 (a 2 x 2 block). */
export function rowSquares(asset: string): 1 | 2 | 4 {
  const civic = civicAssets().find((c) => c.id === asset);
  if (civic) return civic.deep === 2 ? 4 : civic.squares;
  if ((Object.values(ROW_ASSETS.four) as string[]).includes(asset)) return 4;
  return (Object.values(ROW_ASSETS.two) as string[]).includes(asset) ? 2 : 1;
}

/**
 * What a row model keeps clear around it (the game's footprint of a prop, in the model's frame: its street on +x):
 * its building, not its tile. The pavement and garden of its lot are ground: track and props may come as near a row
 * as they could a house standing on the same square.
 */
export function rowFootprint(asset: string): { cx: number; cz: number; hw: number; hd: number } {
  const squares = rowSquares(asset);
  return { cx: -1, cz: 0, hw: 24, hd: (squares === 1 ? 36 : 72) - 8 };
}

/** Is this row model one of the churches (a town has one)? */
export const isChurch = (asset: string): boolean => asset === "bldg-church" || asset.startsWith("row-church");

/** The plain houses a town picks its three one-square styles from. */
export const ROW_HOUSES_1: readonly string[] = [...ROW_ASSETS.one.pair, ...ROW_ASSETS.one.wide, ...ROW_ASSETS.one.low];

const OLD: Readonly<Record<string, string>> = {
  "bldg-townhouse": "row-pair-a",
  "bldg-narrow-house": "row-pair-b",
  "bldg-brick-house": "row-wide-a",
  "bldg-timber-house": "row-wide-b",
  "bldg-thatched-cottage": "row-low-a",
  "bldg-bungalow": "row-low-b",
  "bldg-semi-detached": "row-terrace",
  "bldg-villa": "row-terrace",
  "bldg-terrace": "row-terrace",
  "bldg-cottage-row": "row-terrace",
  "bldg-corner-shop": "row-shop",
  "bldg-toy-shop": "row-toy-shop",
  "bldg-apartment-block": "row-flats",
  "bldg-bakery": "row-bakery",
  "bldg-cafe": "row-cafe",
  "bldg-post-office": "row-post",
};

/** The row a building dressed with one of today's house or shop models becomes (none: it keeps its model). */
export const rowFor = (old: string): string | undefined => OLD[old];

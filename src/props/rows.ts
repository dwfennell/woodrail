import { hashInts } from "../landscape/edges";

/**
 * Towns in rows (spec 2026-11-14-town-rows-design.md): a town's houses and shops drawn as joined rows on pavement
 * tiles (the `row-*` models, tools/blender/bldg_rows.py), in a palette of the town's own. How every town is drawn and
 * grows; the code that dresses a town takes `rows` (false: as towns were before, kept for tests that compare the two).
 */

/** A row model's id (a catalogue asset in the `row` file). */
export const isRow = (asset: string): boolean => asset.startsWith("row-");

/** The body colours a row building can wear, and each one's door. (The first four are what an old save's 0 to 3 mean.) */
export const ROW_BODIES = ["#f3e7cb", "#c8483a", "#e6ae3e", "#57a394", "#3f6fb0", "#d98a6a", "#a9c4cf", "#7d9a4a"] as const;
export const ROW_DOORS = ["#2f6048", "#f3e7cb", "#3f6fb0", "#f3e7cb", "#f3e7cb", "#2f6048", "#c8483a", "#f3e7cb"] as const;
/** The roof colours: tile, slate, moss, brown; and the far shore's blue. */
export const ROW_ROOFS = ["#b9462f", "#4d5d6e", "#2f6048", "#7a5a48", "#3f78b5"] as const;
/** The roofs a town at home picks from: all but the far shore's. */
const HOME_ROOFS = 4;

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
  return { body: ROW_BODIES[body], second: ROW_BODIES[secondOf(body)], roof: ROW_ROOFS[Math.floor(v / ROW_BODIES.length) % ROW_ROOFS.length], door: ROW_DOORS[body] };
}

/** The stand-in colours a row model is made in (tools/blender/bldg_rows.py): nothing else on the map wears them. */
export const ROW_SLOTS = { body: "#ff00a0", second: "#ffa000", roof: "#00ffa0", door: "#a000ff" } as const;

/** What each stand-in colour becomes for `variant`. */
export function rowPaint(variant: number): (colour: string) => string {
  const c = rowColours(variant);
  const swap: Record<string, string> = { [ROW_SLOTS.body]: c.body, [ROW_SLOTS.second]: c.second, [ROW_SLOTS.roof]: c.roof, [ROW_SLOTS.door]: c.door };
  return (colour) => swap[colour] ?? colour;
}

/** The colours a town builds in (indices into `ROW_BODIES` and `ROW_ROOFS`): five bodies, two roofs, three from a city on. */
export interface RowPalette {
  bodies: number[];
  roofs: number[];
}

/** `n` numbers below `of`, in an order of the town's own. */
function drawn(of: number, n: number, seed: number): number[] {
  return Array.from({ length: of }, (_, k) => k)
    .sort((a, b) => hashInts(seed, a) - hashInts(seed, b) || a - b)
    .slice(0, n);
}

/** What the far shore's towns build in: white, under terracotta and blue. */
export const FAR_PALETTE: RowPalette = { bodies: [0], roofs: [0, 4] };

export function townPalette(seed: number, townId: number, level: number): RowPalette {
  const s = hashInts(seed, townId, 0x70a1);
  return { bodies: drawn(ROW_BODIES.length, 5, s), roofs: drawn(HOME_ROOFS, level >= 3 ? 3 : 2, s ^ 0x5eed) };
}

/** The second house's body colour for a body (a pair's, a terrace's: three on round the list, so the two never match). */
export const secondOf = (body: number): number => (body + 3) % ROW_BODIES.length;

/**
 * A new slice's `variant`: from the town's palette by `hash` (its squares' and its town's). Never the body colour of
 * a slice already standing beside it (`besides`: their variants) while the palette has another; and, where it can,
 * neither of its colours either colour of a pair beside it (a pair's second house is a colour of its own).
 */
export function rowVariant(palette: RowPalette, hash: number, besides: readonly number[]): number {
  const bodies = new Set(besides.map((v) => Math.floor(v) % ROW_BODIES.length));
  const seconds = new Set([...bodies].map(secondOf));
  const h = hash >>> 0;
  let body = palette.bodies[h % palette.bodies.length];
  let best = Infinity;
  for (let k = 0; k < palette.bodies.length; k++) {
    const c = palette.bodies[(h + k) % palette.bodies.length];
    // (A body the same as a neighbour's is the worst; a second colour meeting one of theirs, less so.)
    const clash = (bodies.has(c) ? 4 : 0) + (seconds.has(c) ? 1 : 0) + (bodies.has(secondOf(c)) || seconds.has(secondOf(c)) ? 1 : 0);
    if (clash < best) {
      best = clash;
      body = c;
    }
  }
  return body + ROW_BODIES.length * roofFor(palette, h);
}

/** What a building's colours are drawn by: its first square, and its town. */
export const rowHash = (cell: number, townId: number): number => hashInts(cell, townId, 0x51ce);

/** The roof (an index into `ROW_ROOFS`) a building with this hash takes from its town's palette. */
const roofFor = (palette: RowPalette, hash: number): number => palette.roofs[((hash >>> 0) >>> 8) % palette.roofs.length];

/** How many numbers an old save's town building could have (its hue shift, 0 to 3): all bodies under the first roof. */
const OLD_VARIANTS = 4;

/**
 * An old save's `variant` (0 to 3: from before roofs had colours) with the roof its building would be built with today,
 * its body kept. One that could have been built red today, in a small town's palette or a city's, is left as it is: so a
 * building made since never changes, and nothing changes twice.
 */
export function reroofed(variant: number, seed: number, townId: number, cell: number): number {
  if (variant >= OLD_VARIANTS) return variant;
  const hash = rowHash(cell, townId);
  const roof = roofFor(townPalette(seed, townId, 0), hash);
  if (roof === 0 || roofFor(townPalette(seed, townId, 3), hash) === 0) return variant;
  return variant + ROW_BODIES.length * roof;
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
    shop: ["row-shop", "row-toy-shop"],
    corner: ["row-corner-shop"],
  },
  two: { terrace: "row-terrace", bakery: "row-bakery", cafe: "row-cafe", post: "row-post", flats: "row-flats" },
  four: { court: "row-court" },
} as const;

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

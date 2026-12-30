import { rng } from "../lib/rng";
import { CELL, FEAT_BUILDING, FEAT_NONE, SURF_GRASS, SURF_ROAD, SURF_TOWN, type Building, type Landscape, type Town } from "../landscape";
import { footprintOf, townLooks, type Look } from "../render/dressing/buildings";
import { COLOR_VARIANTS } from "../render/props/library";
import type { PropStore } from "./store";
import { landmarkOf } from "../game/landmarks";
import { isPlace, placeOf } from "../game/places";
import { scaleOf } from "../catalogue/scale";
import { civicRow, edgeCottage, FAR_PALETTE, isChurch, isRow, repainted, ROW_ASSETS, ROW_CIVIC, ROW_HOUSES_1, rowFor, rowHash, rowSquares, rowVariant, shopKind, townPalette } from "./rows";
import { chanceOf, extraStyles, jitterOf, SPIRE_LEVEL, storeysFor, STYLES_BY_LEVEL } from "./storeys";

/**
 * Towns built from catalogue models: each town building (`towns[].buildings`, generated with the map) becomes a prop
 * on its squares, a catalogue model that fits them, turned to face the town. The prop carries the building's id, so
 * the squares stay the building's (track can't be laid through a house) until the player moves or removes it.
 */

/**
 * Catalogue models' ground boxes as modelled (mm, along their own x and z: [x0, x1, z0, z1]; fronts face +x), measured
 * from the models (a test checks them against the GLB), for fitting them to town squares. Some are drawn bigger or
 * smaller (`catalogue/scale.ts`); a model stands with its box's middle on its lot's.
 */
const BOX: Record<string, readonly [number, number, number, number]> = {
  "bldg-townhouse": [-24.5, 24.5, -17.5, 17.5],
  "bldg-thatched-cottage": [-23, 24, -21, 21],
  "bldg-timber-house": [-21.5, 27.5, -20, 20],
  "bldg-bungalow": [-28, 28, -28, 28],
  "bldg-brick-house": [-22.5, 25, -22.5, 22.5],
  "bldg-narrow-house": [-21, 24, -14, 14],
  "bldg-corner-shop": [-23.5, 30, -20.5, 20.5],
  "bldg-toy-shop": [-26.5, 33, -18.5, 23.5],
  "bldg-bakery": [-25.5, 34, -18.5, 18.5],
  "bldg-terrace": [-21, 21, -64.5, 64.5],
  "bldg-semi-detached": [-25.5, 24, -56, 56],
  "bldg-villa": [-24, 31, -54, 54],
  "bldg-cottage-row": [-18, 19, -54.5, 54.5],
  "bldg-church": [-51.5, 47, -19.5, 19.5],
  "bldg-post-office": [-28.5, 39.9, -19.5, 19.5],
  "bldg-cafe": [-22.5, 48.2, -21, 23],
  "bldg-apartment-block": [-32, 40.1, -26, 26],
  // Town landmarks (Game mode): a school, a market hall, a library, a college.
  "bldg-school": [-19.5, 28.1, -37.5, 37.5],
  "bldg-market-hall": [-30, 30, -58, 58],
  "bldg-library": [-29, 29.6, -52, 52],
  "bldg-college": [-22.5, 18, -54, 54],
  // A bigger town's own (`STYLES_BY_LEVEL`): a kiosk, a fire station, a police station, a town hall, a hospital.
  "bldg-ice-cream-kiosk": [-20, 20, -20, 20],
  "bldg-fire-station": [-33, 37.6, -25, 24],
  "bldg-police-station": [-30.5, 42.2, -25, 25],
  "bldg-town-hall": [-36, 39, -41, 41],
  "bldg-hospital": [-60, 40, -40, 40],
  // Places and treats (game/places.ts): what a town builds from its card.
  "bldg-station-clock": [-10.6, 10.6, -8.2, 8.2],
  "bldg-castle-gate": [-54, 54, -66, 66],
  "bldg-lighthouse": [-26, 31, -26, 26],
  "scene-bandstand": [-39.5, 43, -39.5, 39.5],
  "scene-bunting": [-46, 46, -6, 6],
  "scene-lily-pond": [-34, 34, -23.8, 23.8],
  "scene-beach": [-14, 64, -64, 64],
  "scene-flagpole": [-8.9, 37, -9, 9],
  "scene-market-stall": [-26, 26, -38, 14],
  "scene-playground": [-60, 60, -35, 35],
  "scene-fountain": [-30, 30, -30, 30],
  "scene-clock-post": [-5.7, 5.7, -10, 10],
  "scene-statue": [-14, 14, -14, 14],
  "scene-picnic": [-20, 20, -16, 16],
};

/** A town model's box as modelled (see `BOX`), or undefined for one not used in towns. */
export const boxOf = (asset: string): readonly [number, number, number, number] | undefined => BOX[asset];

/** A town model's ground size as drawn (mm, along its own x and z), or undefined for one not used in towns. */
export function sizeOf(asset: string): readonly [number, number] | undefined {
  const b = BOX[asset];
  if (!b) return undefined;
  const k = scaleOf(asset);
  return [(b[1] - b[0]) * k, (b[3] - b[2]) * k];
}

/** Room left between a model and its squares' edges (mm, each side), so nothing hangs over a street or a neighbour. */
const LOT_MARGIN = 1;

/** A lot's room for a model (mm, its short and long side, less the margins): 1 square, 2 side by side, or 2×2. */
function lotRoom(squares: number): [number, number] {
  const [w, l] = squares >= 4 ? [2 * CELL, 2 * CELL] : squares === 2 ? [CELL, 2 * CELL] : [CELL, CELL];
  return [w - 2 * LOT_MARGIN, l - 2 * LOT_MARGIN];
}

/**
 * The scale (of the model as modelled) this model stands at on a lot of `squares`: its own (`scaleOf`), or where that
 * doesn't fit, the largest that does, down to 1 (a landmark on a smaller lot than it wants is a little smaller there,
 * but itself). Null if it doesn't fit even at 1.
 */
export function fitScale(asset: string, squares: number, min = 1): number | null {
  const b = BOX[asset];
  if (!b) return null;
  const dims = [b[1] - b[0], b[3] - b[2]];
  const [short, long] = [Math.min(...dims), Math.max(...dims)];
  const [roomShort, roomLong] = lotRoom(squares);
  const k = Math.min(scaleOf(asset), roomShort / short, roomLong / long);
  return k >= min ? k : null;
}

/** A place or treat (game/places.ts) may stand a little smaller than modelled where its lot is tight. */
export const PLACE_MIN_FIT = 0.8;

/** Does this model fit a lot of 1 square, 2 side by side, or 4 (2×2), lying along it, at the size it's drawn? */
export function fitsLot(asset: string, squares: number): boolean {
  const k = fitScale(asset, squares);
  return k !== null && k >= scaleOf(asset) - 1e-9;
}

/** Every model a town is dressed with, by how many squares it stands on (for checking they fit: see the tests). */
export function townModels(): { asset: string; squares: number }[] {
  const out: { asset: string; squares: number }[] = [];
  for (const a of HOUSES_1) out.push({ asset: a, squares: 1 });
  for (const a of HOUSES_2) out.push({ asset: a, squares: 2 });
  for (const look of Object.values(BY_LOOK)) for (const [n, list] of Object.entries(look)) for (const a of list ?? []) out.push({ asset: a, squares: Number(n) });
  for (const s of STYLES_BY_LEVEL) {
    for (const a of s.one) out.push({ asset: a, squares: 1 });
    for (const a of s.two) out.push({ asset: a, squares: 2 });
    for (const a of s.four) out.push({ asset: a, squares: 4 });
  }
  out.push({ asset: "bldg-church", squares: 2 }, { asset: "bldg-church", squares: 4 });
  return out;
}

/** Houses on one square: each town picks a few of these, so its houses go together. */
const HOUSES_1 = ["bldg-townhouse", "bldg-thatched-cottage", "bldg-timber-house", "bldg-bungalow", "bldg-brick-house", "bldg-narrow-house"];
const HOUSES_2 = ["bldg-semi-detached", "bldg-villa", "bldg-terrace"];

/** What each look becomes, by how many squares the building has (the first that fits; else a house). */
const BY_LOOK: Record<Look, { 1?: readonly string[]; 2?: readonly string[] }> = {
  house: {},
  terrace: { 2: ["bldg-terrace", "bldg-cottage-row"] },
  // The toy shop (pinwheel on its ridge) is a rare find: about one small shop in ten.
  shop: { 1: [...Array<string>(9).fill("bldg-corner-shop"), "bldg-toy-shop"], 2: ["bldg-apartment-block"] },
  bakery: { 1: ["bldg-bakery"], 2: ["bldg-bakery"] },
  cafe: { 1: ["bldg-corner-shop"], 2: ["bldg-cafe"] },
  post: { 1: ["bldg-corner-shop"], 2: ["bldg-post-office"] },
  church: { 2: ["bldg-church"] },
  // No catalogue school fits two squares yet (it's 78 mm deep): the school's spot gets a house.
  school: {},
};

export interface TownProp {
  asset: string;
  x: number;
  z: number;
  heading: number;
  building: number;
  town: number;
  /** Colour variant (see `COLOR_VARIANTS`): a town's repeated houses in different paint. */
  variant: number;
  /** Drawn smaller than its model (a landmark on a smaller lot than it wants: see `fitScale`). */
  scale?: number;
}

/** What a town is dressed with beyond its map: how big it is now, and the model each building already has. */
export interface TownDressing {
  /** The town's level (0 a hamlet; Game mode: see `townStatus`). Bigger towns build with more styles. */
  level?: number;
  /** The model a building is dressed with already (undefined: none yet). */
  dressedAs?: (building: number) => string | undefined;
  /** Towns in rows (props/rows.ts): houses and shops are slices that fill their lots, in the town's palette. */
  rows?: boolean;
  /** With `rows`: the colour variant a building's prop has already (undefined: none yet). */
  variantOf?: (building: number) => number | undefined;
}

/** What a building's look and lot make it in a town in rows: the models to pick from (see `ROW_ASSETS`). */
function rowsFor(look: Look, squares: number, corner: boolean, styles: readonly string[]): readonly string[] | undefined {
  if (squares >= 4) return [ROW_ASSETS.four.court];
  if (squares === 2) {
    if (look === "church") return undefined;
    if (look === "bakery" || look === "cafe" || look === "post") return [ROW_ASSETS.two[look]];
    return [look === "shop" ? ROW_ASSETS.two.flats : ROW_ASSETS.two.terrace];
  }
  if (look === "house" || look === "terrace" || look === "church" || look === "school") return styles;
  // A shop of any kind on one square: on a corner, the corner shop; the toy shop is a rare find (one in ten).
  return corner ? ROW_ASSETS.one.corner : [...Array<string>(9).fill(ROW_ASSETS.one.shop[0]), ROW_ASSETS.one.shop[1]];
}

/**
 * The grid edge a building in a row faces: its street (`front`); without one (an older save's building, or one put
 * up off the streets), the nearest street square within two squares of it, else toward the station. A two-square
 * lot's front is on its long side.
 */
export function rowFront(land: Landscape, town: Town, b: Building): 0 | 1 | 2 | 3 {
  const g = land.grid;
  const cols = b.cells.map((c) => g.colOf(c));
  const rows = b.cells.map((c) => g.rowOf(c));
  const wide = Math.max(...cols) - Math.min(...cols);
  const tall = Math.max(...rows) - Math.min(...rows);
  // (Edges 0 and 2 look along the columns, 1 and 3 along the rows.)
  const fits = (e: number) => wide === tall || (wide > tall ? e % 2 === 1 : e % 2 === 0);
  if (b.front !== undefined && fits(b.front)) return b.front;
  for (const reach of [1, 2]) {
    for (let e = 0; e < 4; e++) {
      if (!fits(e)) continue;
      for (const c of b.cells) {
        const i = g.index(g.colOf(c) + EDGES[e].x * reach, g.rowOf(c) + EDGES[e].z * reach);
        if (i !== -1 && !b.cells.includes(i) && (g.surface[i] === SURF_ROAD || g.road[i] !== 0)) return e as 0 | 1 | 2 | 3;
      }
    }
  }
  const cx = cols.reduce((a, c) => a + g.centreX(c), 0) / cols.length;
  const cz = rows.reduce((a, r) => a + g.centreZ(r), 0) / rows.length;
  const tx = town.centre.x - cx;
  const tz = town.centre.z - cz;
  const alongX = fits(0) && (!fits(1) || Math.abs(tx) >= Math.abs(tz));
  return alongX ? (tx >= 0 ? 0 : 2) : tz >= 0 ? 1 : 3;
}

/** Where a row model stands: its lot's middle (a court's: its street squares' middle), its front on `rowFront`. */
export function rowPose(land: Landscape, town: Town, b: Building, _asset?: string): { x: number; z: number; heading: number } {
  const g = land.grid;
  const f = EDGES[rowFront(land, town, b)];
  let x = 0;
  let z = 0;
  for (const c of b.cells) {
    x += g.centreX(g.colOf(c));
    z += g.centreZ(g.rowOf(c));
  }
  x /= b.cells.length;
  z /= b.cells.length;
  // (On a 2 x 2 block a row stands on the street's two squares: the court and the civic models made for a block have
  // their grounds behind them, one made for two squares leaves the back two as they are.)
  const out = b.cells.length >= 4 ? CELL / 2 : 0;
  return { x: x + f.x * out, z: z + f.z * out, heading: Math.atan2(f.z, f.x) };
}

/** The buildings on the squares beside `b`'s (by id), from the grid. */
function besideOf(land: Landscape, b: Building): number[] {
  const g = land.grid;
  const out = new Set<number>();
  for (const c of b.cells) {
    for (const e of EDGES) {
      const i = g.index(g.colOf(c) + e.x, g.rowOf(c) + e.z);
      if (i !== -1 && !b.cells.includes(i) && g.feature[i] === FEAT_BUILDING && g.owner[i] !== b.id) out.add(g.owner[i]);
    }
  }
  return [...out];
}

/**
 * The catalogue model and pose for each building of a town (same order as `town.buildings`). A building not yet
 * dressed takes its style by the town's size now (`dressing.level`: see `extraStyles`), and from a city on, a town
 * with no church gets one on its next house lot of two squares or more (its spire over the roofs). At level 0 (Sandbox, a new map)
 * this is the town's own few styles, as ever.
 */
export function townProps(land: Landscape, town: Town, dressing: TownDressing = {}): TownProp[] {
  const level = dressing.level ?? 0;
  const looks = townLooks(land.seed, town);
  // The town's own stream, separate from the generator's and from `townLooks`.
  const r = rng((Math.imul(land.seed, 71) + town.id * 613 + 29) >>> 0);
  const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)];
  // Three house styles per town, so its houses look like they belong together.
  const rows = dressing.rows ?? true;
  const styles = [...(rows ? ROW_HOUSES_1 : HOUSES_1)].sort(() => r() - 0.5).slice(0, 3);
  // (In rows: the town's colours, and each building's as it's given one, for its neighbours to steer clear of.)
  const palette = rows ? (town.far ? FAR_PALETTE : townPalette(land.seed, town.id)) : null;
  const variants = new Map<number, number>();
  const kinds = new Map<number, string>();
  const dressedAs = dressing.dressedAs ?? (() => undefined);
  let church = level < SPIRE_LEVEL || looks.some((l, k) => l === "church" && town.buildings[k].cells.length === 2) || town.buildings.some((b) => isChurch(dressedAs(b.id) ?? ""));
  return town.buildings.map((b, k) => {
    const squares = b.cells.length >= 4 ? 4 : b.cells.length > 1 ? 2 : 1;
    const inRows = rows ? rowsFor(looks[k], squares, b.corner ?? false, styles) : undefined;
    const own = inRows ?? (squares === 4 ? undefined : BY_LOOK[looks[k]][squares]) ?? (squares > 1 ? HOUSES_2 : styles);
    // A plain house's lot in a bigger town: more styles to build with (a building dressed already keeps its own).
    // (In rows: a lot that takes a house's row, whatever its look: a school's spot and a one-square church's do.)
    const plain = inRows ? looks[k] === "house" || looks[k] === "terrace" || looks[k] === "school" || (looks[k] === "church" && squares === 1) : own === HOUSES_2 || own === styles;
    const fresh = dressedAs(b.id) === undefined;
    // (Half the new buildings of a bigger town in its new styles, so they show: one draw either way.)
    // (In rows: the houses among them as their rows; the civic ones, a kiosk, a fire station, as theirs below.)
    const extra = plain && fresh && level > 0 ? extraStyles(level, squares).map((a) => (rows ? (rowFor(a) ?? a) : a)) : [];
    // A landmark: its own model, the first of its list that's in the catalogue and fits its lot (others stand in).
    const mark = b.landmark ? (landmarkOf(b.landmark) ?? placeOf(b.landmark)) : undefined;
    // (On a smaller lot than it wants, still itself: drawn as large as fits there.)
    const list = mark && (squares === 4 ? [...(mark.models.four ?? []), ...mark.models.two] : squares === 2 ? mark.models.two : mark.models.one);
    // (A place may stand a little smaller than modelled: `PLACE_MIN_FIT`.)
    const min = b.landmark && isPlace(b.landmark) ? PLACE_MIN_FIT : 1;
    const marked = list?.find((a) => fitScale(a, squares, min) !== null);
    let asset = marked ?? (extra.length > 0 ? pickOf(own, extra, r()) : pick(own));
    // (In rows: a new house at a town's edge is often a cottage in its garden. Only one going up now: a house
    // dressed again as it gains a floor never becomes one.)
    if (rows && !mark && plain && fresh && squares === 1 && level > 0 && b.born === level) asset = edgeCottage(distanceFromCentre(land, town, b), rowHash(b.cells[0], town.id)) ?? asset;
    // A city's church, on its first new house lot of two squares or more.
    if (!church && !mark && plain && fresh && squares >= 2) {
      asset = "bldg-church";
      church = true;
    }
    // (In rows: a landmark, a place, a church, a kiosk as the model made for its lot; a place in a shop's model, that
    // shop's row where its lot is the row's.)
    if (rows && !isRow(asset)) {
      const civic = civicRow(asset, squares);
      const shop = marked ? rowFor(asset) : undefined;
      if (civic) asset = civic;
      else if (shop && rowSquares(shop) === squares) asset = shop;
    }
    // (In rows: a plain shop is one of a few kinds, none like the one next door.)
    if (rows && !mark && asset === ROW_ASSETS.one.shop[0]) asset = shopKind(b.id, besideOf(land, b).map((id) => dressedAs(id) ?? kinds.get(id) ?? ""));
    kinds.set(b.id, asset);
    const fit = marked && !isRow(asset) ? fitScale(marked, squares, min)! / scaleOf(marked) : 1;
    let variant = Math.floor(r() * (COLOR_VARIANTS + 1));
    if (palette && isRow(asset)) {
      // Its own colour, for good: the one its prop has; else from the palette, not the body of a slice beside it.
      const beside = besideOf(land, b).map((id) => variants.get(id) ?? dressing.variantOf?.(id)).filter((v): v is number => v !== undefined);
      variant = dressing.variantOf?.(b.id) ?? rowVariant(palette, rowHash(b.cells[0], town.id), beside);
      variants.set(b.id, variant);
      return { asset, ...rowPose(land, town, b, asset), building: b.id, town: town.id, variant };
    }
    return { asset, ...poseFor(land, town, b, looks[k], asset, fit), building: b.id, town: town.id, variant, ...(fit < 1 - 1e-6 ? { scale: fit } : {}) };
  });
}

/** One of `own` or `extra`, half the time each, from one draw `x` (0–1). */
export function pickOf<T>(own: readonly T[], extra: readonly T[], x: number): T {
  return x < 0.5 ? extra[Math.floor(x * 2 * extra.length)] : own[Math.min(own.length - 1, Math.floor((x - 0.5) * 2 * own.length))];
}

/** Where a town building stands from its town's centre (mm): its squares' middle. */
export function distanceFromCentre(land: Landscape, town: Town, b: Building): number {
  const g = land.grid;
  let x = 0;
  let z = 0;
  for (const c of b.cells) {
    x += g.centreX(g.colOf(c));
    z += g.centreZ(g.rowOf(c));
  }
  return Math.hypot(x / b.cells.length - town.centre.x, z / b.cells.length - town.centre.z);
}

/**
 * Each of a town's buildings' share of the others nearer its centre than it (0 the nearest, 1 the farthest; equal
 * distances, equal shares), by id: where it stands in its town, whatever the town's shape (see `tallBand`).
 */
export function sharesOut(land: Landscape, town: Town): Map<number, number> {
  const d = town.buildings.map((b) => [b.id, distanceFromCentre(land, town, b)] as const);
  const sorted = d.map(([, x]) => x).sort((a, b) => a - b);
  const out = new Map<number, number>();
  for (const [id, x] of d) {
    let k = 0;
    while (k < sorted.length && sorted[k] < x - 1e-6) k++;
    out.set(id, k / Math.max(1, sorted.length - 1));
  }
  return out;
}

/**
 * Give a town's buildings their storeys for its level (see `storeysFor`): some of the houses near the centre rise (by their
 * share of the town out from it, `sharesOut`), the middle most, and the edge stays single-storey. A building counts the levels since it went up (`Building.born`), so
 * a new one starts single-storey. Never fewer than a house has, at a level above 0. Only props whose storeys change
 * are touched (so only they are drawn again). Returns how many changed.
 */
export function setTownStoreys(land: Landscape, town: Town, props: PropStore, level: number): number {
  const byId = new Map(town.buildings.map((b) => [b.id, b]));
  const shares = sharesOut(land, town);
  let changed = 0;
  for (const p of props.all()) {
    if (p.town !== town.id || p.building === undefined) continue;
    const b = byId.get(p.building);
    if (!b) continue;
    const grown = level - (b.born ?? 0);
    const wants = storeysFor(p.asset, grown, { distance: distanceFromCentre(land, town, b), share: shares.get(b.id) ?? 0, jitter: jitterOf(b.id), chance: chanceOf(b.id) });
    // (Never fewer than it has while its town has a size: a house the player moved out from the middle keeps its
    // storeys, issue #18. A town only grows, so this changes nothing for a house that stayed put.)
    const n = Math.max(wants, level > 0 ? (p.storeys ?? 0) : 0);
    if ((p.storeys ?? 0) === n) continue;
    props.setStoreys(p.id, n);
    changed++;
  }
  return changed;
}

/**
 * Where a town building's prop stands on its squares as they are now, facing its street (as the town was dressed: see
 * `townProps`), for model `asset` drawn at `fit` of its size. `look` is the building's town look (`townLooks`), worked
 * out once by the caller (it doesn't change while the building moves: it goes by its place in the town's list).
 */
export function buildingPose(land: Landscape, town: Town, b: Building, look: Look, asset: string, fit = 1): { x: number; z: number; heading: number } {
  return poseFor(land, town, b, look, asset, fit);
}

/** The town look of each of a town's buildings (see `townLooks`), by building id. */
export function looksOf(land: Landscape, town: Town): Map<number, Look> {
  const looks = townLooks(land.seed, town);
  return new Map(town.buildings.map((b, k) => [b.id, looks[k]]));
}

/** `Building.front`'s grid edges as directions: +col, +row, −col, −row. */
const EDGES = [
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
  { x: 0, z: -1 },
] as const;

/**
 * Where a building's model stands and which way it faces: on its squares, its front toward its street (`front`) or
 * else the town's centre. A two-square model lies along its squares; one whose front is on its long side faces across
 * them, one whose front is at an end faces along them (toward the street or centre, whichever side that is).
 */
function poseFor(land: Landscape, town: Town, b: Building, look: Look, asset: string, fit = 1): { x: number; z: number; heading: number } {
  // (A row, towns in rows: on its lot's middle, its front on its street.)
  if (isRow(asset)) return rowPose(land, town, b, asset);
  const { x, z, heading } = facing(land, town, b, look, asset);
  // The model's box (not its origin) on the lot's middle.
  const box = BOX[asset];
  if (!box) return { x, z, heading };
  const k = scaleOf(asset) * fit;
  const mx = ((box[0] + box[1]) / 2) * k;
  const mz = ((box[2] + box[3]) / 2) * k;
  const c = Math.cos(heading);
  const sn = Math.sin(heading);
  return { x: x - (mx * c - mz * sn), z: z - (mx * sn + mz * c), heading };
}

/** Where a building's lot's middle is, and which way its model faces (see `poseFor`). */
function facing(land: Landscape, town: Town, b: Building, look: Look, asset: string): { x: number; z: number; heading: number } {
  const fp = footprintOf(land, town, b.cells, look);
  // The way it should face: its street (the town plan's lot front), else the town's centre.
  const street = b.front === undefined ? null : EDGES[b.front];
  const toCentre = street ?? { x: town.centre.x - fp.cx, z: town.centre.z - fp.cz };
  // (One square, or a 2×2 block: it faces its street square on.)
  if (street && b.cells.length !== 2) return { x: fp.cx, z: fp.cz, heading: Math.atan2(street.z, street.x) };
  let front = fp.front;
  if (b.cells.length > 1) {
    // The squares' long axis, and the model's: long along z (front on its long side) or along x (front at an end).
    const along = fp.w > fp.d ? { x: 1, z: 0 } : { x: 0, z: 1 };
    const [sx, sz] = sizeOf(asset) ?? [CELL, CELL];
    const frontAxis = sz >= sx ? { x: -along.z, z: along.x } : along;
    const toward = frontAxis.x * toCentre.x + frontAxis.z * toCentre.z >= 0 ? 1 : -1;
    front = { x: frontAxis.x * toward, z: frontAxis.z * toward };
  }
  return { x: fp.cx, z: fp.cz, heading: Math.atan2(front.z, front.x) };
}

/**
 * Give every town building that has no prop yet its catalogue model: a new map's towns, towns on land just added, and
 * saves from before towns were props. Returns how many were added.
 */
export function addTownProps(land: Landscape, props: PropStore, levelOf?: (town: number) => number, rows = true): number {
  if (rows) dressInRows(land, props);
  const have = new Map<number, string>();
  const variants = new Map<number, number>();
  for (const p of props.all()) {
    if (p.building === undefined) continue;
    have.set(p.building, p.asset);
    if (isRow(p.asset)) variants.set(p.building, p.variant ?? 0);
  }
  let added = 0;
  for (const town of land.towns) {
    const wanted = town.buildings.some((b) => !have.has(b.id));
    if (!wanted) continue;
    for (const t of townProps(land, town, { level: levelOf?.(town.id) ?? 0, dressedAs: (id) => have.get(id), rows, variantOf: (id) => variants.get(id) })) {
      if (have.has(t.building)) continue;
      // On its square's ground: a town that has grown onto a hill stands its houses on the blocks.
      const cell = land.grid.cellAtWorld(t.x, t.z);
      const y = cell >= 0 ? land.grid.groundY(cell) : 0;
      props.add(t.asset, { x: t.x, z: t.z, heading: t.heading, y }, undefined, { building: t.building, town: t.town, ...(t.variant ? { variant: t.variant } : {}), ...(t.scale ? { scale: t.scale } : {}) });
      added++;
    }
  }
  return added;
}

/**
 * Towns in rows: every town building still dressed with one of today's models becomes its row (`rowFor`; a shop on a
 * corner, the corner shop; a landmark or a place, the model made for its lot, `civicRow`), where it stands: the same prop (its id, its storeys, its colour
 * number read as a row's), on its lot's middle, facing its street. Nothing on the map moves. Returns how many changed.
 */
export function dressInRows(land: Landscape, props: PropStore): number {
  let changed = 0;
  for (const p of [...props.all()]) {
    if (p.building === undefined) continue;
    // (Most props are rows already: nothing to look up for them.)
    if (isRow(p.asset) || (!rowFor(p.asset) && !ROW_CIVIC[p.asset])) continue;
    const found = findBuilding(land, p.building);
    if (!found) continue;
    const { town, building } = found;
    const squares = building.cells.length >= 4 ? 4 : building.cells.length > 1 ? 2 : 1;
    const civic = civicRow(p.asset, squares);
    let asset = civic ?? rowFor(p.asset);
    if (!asset) continue;
    if (civic) {
      // (A landmark, a place, a church: the model made for its lot.)
    } else if (building.landmark) {
      // (A place in a shop's model, a bank in the post office's: that shop's row, where its lot is the row's.)
      if (rowSquares(asset) !== squares) continue;
    } else {
      // (A model on a lot of another size than its row wants, a townhouse on two squares: the row its lot takes.)
      const one = !(Object.values(ROW_ASSETS.two) as string[]).includes(asset);
      if (squares === 4) asset = ROW_ASSETS.four.court;
      else if (squares === 2 && one) asset = ROW_ASSETS.two.terrace;
      else if (squares === 1 && !one) asset = asset === ROW_ASSETS.two.terrace ? ROW_ASSETS.one.pair[0] : ROW_ASSETS.one.shop[0];
      else if (asset === ROW_ASSETS.one.shop[0] && building.corner) asset = ROW_ASSETS.one.corner[0];
    }
    const pose = rowPose(land, town, building, asset);
    const cell = land.grid.cellAtWorld(pose.x, pose.z);
    props.remove(p.id);
    props.add(asset, { ...pose, y: cell >= 0 ? land.grid.groundY(cell) : p.y }, p.id, { building: p.building, town: p.town, ...(p.variant ? { variant: p.variant } : {}), ...(p.storeys ? { storeys: p.storeys } : {}) });
    changed++;
  }
  return changed;
}

/**
 * Towns from before each had a palette of its own (bodies and roofs drawn from the whole paint box; older still, every
 * roof red) are painted in their town's (`repainted`). The same each time it's run, so no save version says it's been
 * done. Returns how many changed.
 */
export function repaintOldTowns(land: Landscape, props: PropStore): number {
  const rows = new Map([...props.all()].filter((p) => p.building !== undefined && isRow(p.asset)).map((p) => [p.building!, p]));
  const variants = new Map([...rows].map(([id, p]) => [id, p.variant ?? 0]));
  let changed = 0;
  for (const town of land.towns) {
    // (The far shore's are its own already: no save is older than they are.)
    if (town.far) continue;
    const palette = townPalette(land.seed, town.id);
    for (const b of town.buildings) {
      const p = rows.get(b.id);
      if (!p) continue;
      const beside = besideOf(land, b).map((id) => variants.get(id)).filter((v): v is number => v !== undefined);
      const variant = repainted(p.variant ?? 0, palette, rowHash(b.cells[0], town.id), beside);
      if (variant === (p.variant ?? 0)) continue;
      variants.set(b.id, variant);
      // (None for 0, as a save keeps it.)
      props.setLinks(p.id, { building: p.building, town: p.town, variant: variant || undefined });
      changed++;
    }
  }
  return changed;
}

/**
 * Towns from when every shop on one square was the same: each plain shop is given its kind (`shopKind`), where it
 * stands, its colours and storeys kept. A landmark in a shop's model stays as it is. The same each time it's run: a shop that's
 * to stay plain always is, and one with a kind isn't looked at again. Returns how many changed.
 */
export function varyOldShops(land: Landscape, props: PropStore): number {
  const plain = ROW_ASSETS.one.shop[0];
  const byBuilding = new Map([...props.all()].filter((p) => p.building !== undefined).map((p) => [p.building!, p]));
  let changed = 0;
  for (const town of land.towns) {
    for (const b of town.buildings) {
      const p = byBuilding.get(b.id);
      if (p?.asset !== plain || b.landmark) continue;
      const asset = shopKind(b.id, besideOf(land, b).map((id) => byBuilding.get(id)?.asset ?? ""));
      if (asset === plain) continue;
      props.remove(p.id);
      props.add(asset, { x: p.x, z: p.z, heading: p.heading, y: p.y }, p.id, { building: p.building, town: p.town, ...(p.variant ? { variant: p.variant } : {}), ...(p.scale ? { scale: p.scale } : {}), ...(p.storeys ? { storeys: p.storeys } : {}) });
      byBuilding.set(b.id, props.get(p.id)!);
      changed++;
    }
  }
  return changed;
}

/**
 * Make the grid's house squares and the towns' house records agree again (a save made while they didn't: the town
 * grew onto the green a moved house left and the move was then undone, before undo checked for that). A square marked
 * a house that no record claims (a house would block track there with none drawn) is a town green again, or grass
 * outside a town; a record's square left unmarked is marked again (its house is drawn there); of two records on one
 * square, the one the grid names keeps it and the other goes, with its prop (it was drawn on top of the first). Returns
 * how many squares or records it changed (0 for a save that was whole, the usual case). Load time only.
 */
export function healTownSquares(land: Landscape, props: PropStore): number {
  const g = land.grid;
  let fixed = 0;
  const claimed = new Map<number, number>();
  for (const town of land.towns) {
    for (let k = town.buildings.length - 1; k >= 0; k--) {
      const b = town.buildings[k];
      // (Another record holds one of its squares, and the grid names that one: this one is the house drawn on top.)
      const clash = b.cells.some((i) => claimed.has(i) || (g.feature[i] === FEAT_BUILDING && g.owner[i] !== b.id && town.buildings.some((o) => o !== b && o.id === g.owner[i] && o.cells.includes(i))));
      if (clash) {
        town.buildings.splice(k, 1);
        for (const p of [...props.all()]) if (p.building === b.id) props.remove(p.id);
        fixed++;
        continue;
      }
      for (const i of b.cells) claimed.set(i, b.id);
    }
  }
  for (const [i, id] of claimed) {
    if (g.feature[i] === FEAT_BUILDING && g.owner[i] === id) continue;
    if (g.feature[i] !== FEAT_NONE && g.feature[i] !== FEAT_BUILDING) continue;
    g.feature[i] = FEAT_BUILDING;
    g.owner[i] = id;
    g.surface[i] = SURF_TOWN;
    fixed++;
  }
  const inTown = new Set(land.towns.flatMap((t) => t.cells));
  for (let i = 0; i < g.feature.length; i++) {
    if (g.feature[i] !== FEAT_BUILDING || claimed.has(i)) continue;
    g.feature[i] = FEAT_NONE;
    g.owner[i] = -1;
    if (!inTown.has(i) && g.surface[i] === SURF_TOWN) g.surface[i] = SURF_GRASS;
    fixed++;
  }
  return fixed;
}

/** The town and record of a building, by id. */
export function findBuilding(land: Landscape, id: number): { town: Town; building: Building } | null {
  for (const town of land.towns) {
    const building = town.buildings.find((b) => b.id === id);
    if (building) return { town, building };
  }
  return null;
}

/**
 * A town building's prop is moved or removed by the player: the building leaves the map's records, and its squares
 * become a town green (so the prop is an ordinary prop from now on). Returns a function that puts it all back (undo).
 */
export function releaseBuilding(land: Landscape, id: number): () => void {
  const found = findBuilding(land, id);
  if (!found) return () => {};
  const { town, building } = found;
  const index = town.buildings.indexOf(building);
  const g = land.grid;
  const before = building.cells.map((i) => [i, g.feature[i], g.owner[i], g.surface[i]] as const);
  town.buildings.splice(index, 1);
  for (const i of building.cells) {
    g.feature[i] = FEAT_NONE;
    g.owner[i] = -1;
    // A little town green (not street: the town's streets are the road plan's).
    g.surface[i] = SURF_TOWN;
  }
  return () => {
    town.buildings.splice(index, 0, building);
    for (const [i, f, o, s] of before) {
      g.feature[i] = f;
      g.owner[i] = o;
      g.surface[i] = s;
    }
  };
}

/** The squares a town building's prop stands on (to let it move about within them), or none. */
export function buildingCells(land: Landscape, id: number | undefined): number[] {
  if (id === undefined) return [];
  const found = findBuilding(land, id);
  return found ? found.building.cells.filter((i) => land.grid.feature[i] === FEAT_BUILDING) : [];
}

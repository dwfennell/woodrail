import { msg, say } from "../i18n";
import { CELL, FEAT_NONE, FEAT_TREE, farDistance, farPlot, PLOT_COLS, PLOT_ROWS, SURF_GRASS, SURF_SAND, SURF_SEA, shoreLine, type Coast, type Landscape, type LandscapeGrid, type PlotCoord } from "../landscape";
import { footprintsOverlap, scaleFootprint, TrackIndex, type Footprint } from "../props/placement";
import { appendPiece, connectorRef, createSample, getPieceDef, isFarBridge, pathLength, samplePath, RAMP_LENGTH, RISER_HEIGHT, BRIDGE_LENGTH, type Layout, type PieceTypeId, type Pose } from "../track";
import { footprintInYards, worldYards } from "./depot-footprint";
import type { PropStore } from "../props/store";
import { landForSale, unlockPlot, type World } from "./world";

/**
 * The Bridge to the Far Shore (a Port city's grand project; spec docs/superpowers/specs/2026-12-24-far-shore.md): where
 * it can stand, its track, and the land it opens.
 *
 * It crosses the strait straight out from the mainland's beach to the far shore's (`farDistance`): a ramp up a level,
 * as many 216 mm spans as the strait needs (3 to 12), and a ramp down, two tracks side by side. While it's built it's
 * only models: the project's own prop at the near end (`grand-far-bridge-<stage>`), the same turned round at the far
 * end, and a `grand-far-span-<stage>` for each span. Finished, its track is laid under them (`openFarShore`), of
 * pieces only it is made of (`isFarBridge`: the map's own, never picked up), and the plot it lands on is given.
 * Nothing new is saved: where it is, is its prop's pose and the coast's shape, worked out from the seed.
 */

/** The models' id stems: each end's (the project's own), and a span's. */
export const BRIDGE_END = "grand-far-bridge";
export const BRIDGE_SPAN = "grand-far-span";
/** Is this prop's model part of the bridge? */
export const isBridgeProp = (asset: string): boolean => asset.startsWith(`${BRIDGE_END}-`) || asset.startsWith(`${BRIDGE_SPAN}-`);

/** Its ends' length and its spans', in squares, and its width (two tracks, a square each). */
const END = RAMP_LENGTH / CELL;
const SPAN = BRIDGE_LENGTH / CELL;
export const BRIDGE_WIDTH = 2 * CELL;
/** Squares kept clear off each end, to lay track on from. */
const LEAD = 1;
/** Clear squares off each end for a whole straight before anything turns: the places offered first. */
const ROOMY = 3;
/** The most spans: past this the strait's too wide there. */
const MOST_SPANS = 12;

/** Somewhere the bridge could stand. */
export interface BridgeSpot {
  /** The middle of its near end's foot (between its two tracks), heading out over the strait. */
  readonly pose: Pose;
  readonly spans: number;
  /** The far shore's plot it lands on. */
  readonly plot: { px: number; pz: number };
  /** Room for a whole straight off each end. */
  readonly roomy?: true;
}

/** Which way the sea is: its heading, whether it's along z, and the sign of squares counted out to sea. */
function outOf(c: Coast): { heading: number; alongX: boolean; sign: 1 | -1 } {
  if (c.side === "s") return { heading: Math.PI / 2, alongX: true, sign: 1 };
  if (c.side === "n") return { heading: -Math.PI / 2, alongX: true, sign: -1 };
  if (c.side === "e") return { heading: 0, alongX: false, sign: 1 };
  return { heading: Math.PI, alongX: false, sign: -1 };
}

/** The bridge's whole length (mm). */
export const bridgeLength = (spans: number): number => 2 * RAMP_LENGTH + spans * BRIDGE_LENGTH;

/** The ground a bridge covers, in its pose's frame. */
export const bridgeFootprint = (spans: number): Footprint => ({ cx: bridgeLength(spans) / 2, cz: 0, hw: bridgeLength(spans) / 2, hd: BRIDGE_WIDTH / 2 });

/** Is a square fit for the bridge's foot, or for track off its end: flat, dry, nothing but trees on it? */
function openGround(g: LandscapeGrid, col: number, row: number): boolean {
  const i = g.index(col, row);
  if (i === -1) return false;
  const s = g.surface[i];
  return g.height[i] === 0 && (g.feature[i] === FEAT_NONE || g.feature[i] === FEAT_TREE) && g.road[i] === 0 && (s === SURF_GRASS || s === SURF_SAND);
}

/** Squares along the shore and out to sea, as the grid's. */
function squares(c: Coast): (along: number, out: number) => [number, number] {
  const { alongX, sign } = outOf(c);
  return (along, out) => (alongX ? [along, sign * out - (sign < 0 ? 1 : 0)] : [sign * out - (sign < 0 ? 1 : 0), along]);
}

/**
 * The water a bridge crosses with its two tracks on squares `a` and `a + 1` along the shore: its first and last squares
 * out, the spans over it, the squares they're over by and the far plot it lands on; or null, none to cross. By the
 * coast alone, so it's the same whatever's done to the land after.
 */
function crossingAt(c: Coast, a: number): { near: number; far: number; spans: number; over: number; plot: PlotCoord } | null {
  const { sign } = outOf(c);
  const sq = squares(c);
  // (Squares are counted out to sea from the map's middle, the first of sea at `shore`.)
  let near = Infinity;
  let far = -Infinity;
  for (const k of [a, a + 1]) {
    const shore = sign * shoreLine(c, k);
    let o = shore;
    while (o < shore + 60 && farDistance(c, ...sq(k, o)) <= 0) o++;
    if (o >= shore + 60) return null;
    near = Math.min(near, shore);
    far = Math.max(far, o);
  }
  // From a square of land each end, in whole spans: what's over goes on the ends, as even as fits.
  const gap = far - near + 2;
  const spans = Math.max(1, Math.ceil((gap - 2 * END) / SPAN));
  if (spans > MOST_SPANS) return null;
  const plot = plotOfSquare(sq(a, far));
  const other = plotOfSquare(sq(a + 1, far));
  if (!farPlot(c, plot.px, plot.pz) || other.px !== plot.px || other.pz !== plot.pz) return null;
  return { near, far, spans, over: 2 * END + spans * SPAN - gap, plot };
}

const plotOfSquare = ([col, row]: [number, number]): PlotCoord => ({ px: Math.floor(col / PLOT_COLS), pz: Math.floor(row / PLOT_ROWS) });

/** The bridge's pose with its near end's first square `from` out. */
function poseAt(c: Coast, a: number, from: number): BridgeSpot["pose"] {
  const { heading, alongX, sign } = outOf(c);
  const at = sign * from * CELL;
  const mid = (a + 1) * CELL;
  return alongX ? { x: mid, z: at, heading } : { x: at, z: mid, heading };
}

/** Where the bridge could stand with its two tracks on squares `a` and `a + 1`, `lead` clear squares off each end, or null. */
function spotAt(land: Landscape, c: Coast, a: number, lead: number): BridgeSpot | null {
  const x = crossingAt(c, a);
  if (!x) return null;
  const { near, far, spans, over, plot } = x;
  const sq = squares(c);
  const g = land.grid;
  const there = g.hasPlot(plot.px, plot.pz) ? g : landForSale(land, plot.px, plot.pz).grid;
  const tries = Array.from({ length: over + 1 }, (_, i) => i).sort((x, y) => Math.abs(x - over / 2) - Math.abs(y - over / 2));
  for (const extra of tries) {
    const from = near - 1 - extra;
    const to = from + 2 * END + spans * SPAN;
    let ok = true;
    for (const k of [a, a + 1]) {
      for (let o = from - lead; ok && o < near; o++) ok = openGround(g, ...sq(k, o));
      for (let o = far; ok && o < to + lead; o++) ok = openGround(there, ...sq(k, o));
      // Between: the sea (the mainland's side of it the map's own, its coast plot owned), or beach.
      for (let o = near; ok && o < far; o++) {
        const p = plotOfSquare(sq(k, o));
        const at = farPlot(c, p.px, p.pz) ? there : g;
        const i = at.index(...sq(k, o));
        ok = i !== -1 && (at.surface[i] === SURF_SEA || openGround(at, ...sq(k, o)));
      }
    }
    if (ok) return { pose: poseAt(c, a, from), spans, plot };
  }
  return null;
}

/** Everywhere the land has room for the bridge (whatever's built there), along the shore. */
export function landSpots(land: Landscape): BridgeSpot[] {
  const c = land.coast;
  if (!c || land.siteless) return [];
  const { alongX } = outOf(c);
  const span = alongX ? PLOT_COLS : PLOT_ROWS;
  const out: BridgeSpot[] = [];
  for (const p of land.grid.plots) {
    if ((alongX ? p.pz : p.px) !== c.plot) continue;
    const first = (alongX ? p.px : p.pz) * span;
    // (Only across from the far shore: a spot elsewhere finds none, `farPlot`.)
    for (let a = first; a < first + span - 1; a++) {
      const roomy = spotAt(land, c, a, ROOMY);
      const s = roomy ? { ...roomy, roomy: true as const } : spotAt(land, c, a, LEAD);
      if (s) out.push(s);
    }
  }
  return out;
}

export type BridgeWorld = Pick<World, "landscape" | "layout" | "props" | "depots">;

/** The spots clear of the player's track, yards and models too (`ignore`: props that aren't in the way, its own). */
export function bridgeSpots(world: BridgeWorld, footprint: (asset: string) => Footprint | undefined, ignore: (id: number, asset: string) => boolean = (_id, asset) => isBridgeProp(asset)): BridgeSpot[] {
  const spots = landSpots(world.landscape);
  if (spots.length === 0) return spots;
  const track = new TrackIndex(world.layout);
  const yards = worldYards(world);
  const props = [...world.props.all()].filter((p) => !ignore(p.id, p.asset)).map((p) => ({ p, fp: scaleFootprint(footprint(p.asset), p.scale) }));
  return spots.filter((s) => {
    const fp = bridgeFootprint(s.spans);
    return !track.hits(fp, s.pose) && !footprintInYards(yards, fp, s.pose) && !props.some((q) => q.fp && footprintsOverlap(fp, s.pose, q.fp, q.p));
  });
}

/** The spot nearest a point (its middle to it), or null with none. */
export function nearestSpot(spots: readonly BridgeSpot[], x: number, z: number): BridgeSpot | null {
  let best: BridgeSpot | null = null;
  let d = Infinity;
  for (const s of spots) {
    // (Along the shore only: over the water or the beach, it's the same spot.)
    const e = Math.abs(-Math.sin(s.pose.heading) * (x - s.pose.x) + Math.cos(s.pose.heading) * (z - s.pose.z));
    if (e < d) [best, d] = [s, e];
  }
  return best;
}

/**
 * The spot a bridge with its near end at this pose stands on, or null: not one. By the coast alone: a hill raised or a
 * road laid by its foot since doesn't lose it its place.
 */
export function spotOf(land: Landscape, at: { x: number; z: number }): BridgeSpot | null {
  const c = land.coast;
  if (!c) return null;
  const { alongX, sign } = outOf(c);
  const a = Math.round((alongX ? at.x : at.z) / CELL) - 1;
  const from = sign * Math.round((alongX ? at.z : at.x) / CELL);
  const x = crossingAt(c, a);
  if (!x || from > x.near - 1 || from < x.near - 1 - x.over) return null;
  const pose = poseAt(c, a, from);
  return Math.hypot(pose.x - at.x, pose.z - at.z) < 1 ? { pose, spans: x.spans, plot: x.plot } : null;
}

/** A point of a bridge's frame, in the world. */
function pointAt(pose: Pose, t: number, l: number): { x: number; z: number } {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return { x: pose.x + c * t - s * l, z: pose.z + s * t + c * l };
}

/** The bridge's other models at a spot: its spans, and its far end (the near one's turned round). */
export function bridgeParts(spot: Pick<BridgeSpot, "pose" | "spans">): { stem: string; pose: Pose }[] {
  const out: { stem: string; pose: Pose }[] = [];
  for (let k = 0; k < spot.spans; k++) out.push({ stem: BRIDGE_SPAN, pose: { ...pointAt(spot.pose, RAMP_LENGTH + k * BRIDGE_LENGTH, 0), heading: spot.pose.heading } });
  out.push({ stem: BRIDGE_END, pose: { ...pointAt(spot.pose, bridgeLength(spot.spans), 0), heading: spot.pose.heading + Math.PI } });
  return out;
}

/** The bridge's models moved on to a stage (`put`: a prop's asset changed where it stands). */
export function stageBridge(props: PropStore, stage: number, put: (id: number, asset: string) => void): void {
  for (const p of [...props.all()]) if (!p.draft && isBridgeProp(p.asset)) put(p.id, `${p.asset.slice(0, p.asset.lastIndexOf("-"))}-${stage}`);
}

/** The project's site as the player started it (its plan's prop), while it's built and after; undefined: not started. */
function siteOf(world: Pick<World, "economy" | "props">) {
  for (const plan of world.economy.grandPlans.values()) if (plan.id === "far-bridge") return world.props.get(plan.prop);
  return undefined;
}

/** Said when there's nowhere left along the shore for it. */
export const BRIDGE_NO_ROOM = msg("No room on the beach: the bridge needs a clear stretch of shore across from the far shore");

/** Said when track's put where the bridge is going up. */
export const BRIDGE_COMING = msg("The Bridge to the Far Shore is going up here");

/** Why track can't go at (x, z), the bridge going up there (null: it's not in the way). Its own ends are joined freely. */
export function bridgeInWay(world: Pick<World, "economy" | "props" | "layout">, points: Iterable<{ x: number; z: number }>): string | null {
  const site = siteOf(world);
  // (Asked on every move of a held piece: no bridge, or a finished one, whose track is its own rule, at once.)
  if (!site || site.asset.endsWith("-4")) return null;
  let spans = 0;
  for (const p of world.props.all()) if (p.asset.startsWith(`${BRIDGE_SPAN}-`)) spans++;
  const fp = bridgeFootprint(spans);
  const c = Math.cos(site.heading);
  const s = Math.sin(site.heading);
  for (const q of points) {
    const t = (q.x - site.x) * c + (q.z - site.z) * s;
    const l = -(q.x - site.x) * s + (q.z - site.z) * c;
    if (t > 1 && t < 2 * fp.hw - 1 && Math.abs(l) < fp.hd) return say(BRIDGE_COMING);
  }
  return null;
}

/** Points along a piece at a pose, for `bridgeInWay`: every 36 mm of its track, its ends among them. */
export function* pieceSpots(type: PieceTypeId, pose: Pose): Generator<{ x: number; z: number }> {
  const at = createSample();
  for (const p of getPieceDef(type, false).paths) {
    const len = pathLength(p.geom);
    const n = Math.max(1, Math.ceil(len / 36));
    for (let i = 0; i <= n; i++) {
      samplePath(p.geom, (len * i) / n, at);
      yield pointAt(pose, at.x, at.z);
    }
  }
}

/** The bridge's own pieces on a layout. */
export function bridgePieces(layout: Layout): number[] {
  const out: number[] = [];
  for (const id of layout.pieceIds()) if (isFarBridge(layout.getPiece(id)!.type)) out.push(id);
  return out;
}

/**
 * Lay the bridge's track at a spot: two lines, each a ramp up, its spans and a ramp down, with signals each
 * way at the ramps' tops and every other joint between, so trains follow each other over it, whichever way the player runs them. Returns its pieces.
 */
export function layBridge(layout: Layout, spot: Pick<BridgeSpot, "pose" | "spans">): number[] {
  const out: number[] = [];
  for (const side of [-1, 1]) {
    const foot = pointAt(spot.pose, 0, (side * CELL) / 2);
    let id = layout.addPiece("far-bridge-ramp", { ...foot, heading: spot.pose.heading }, 0);
    out.push(id);
    for (let k = 0; k <= spot.spans; k++) {
      const end = connectorRef(id, 1);
      // (The ramp down is turned round: its top, its second end, to the deck.)
      id = k < spot.spans ? appendPiece(layout, "far-bridge", false, end) : appendPiece(layout, "far-bridge-ramp", true, end, 1);
      out.push(id);
      // (Every other joint: a block two spans long takes a train.)
      if (k % 2 !== 0 && k !== spot.spans) continue;
      layout.addSignal(end);
      const other = layout.joinedConnector(end);
      if (other !== -1) layout.addSignal(other);
    }
  }
  return out;
}

/** How high the bridge's deck is (its track's base). */
export const DECK_HEIGHT = RISER_HEIGHT;

/**
 * The bridge is finished: the plot it lands on joins the map, and its track is laid (once: again, it does nothing).
 * What joined, as `unlockPlot` says, or null if there's nothing to do.
 */
export function openFarShore(world: World, unlock: (px: number, pz: number) => ReturnType<typeof unlockPlot> = (px, pz) => unlockPlot(world, px, pz, true)): ReturnType<typeof unlockPlot> {
  const site = siteOf(world);
  const spot = site && spotOf(world.landscape, site);
  if (!spot || bridgePieces(world.layout).length > 0) return null;
  const got = unlock(spot.plot.px, spot.plot.pz) ?? { slots: [], towns: [], depots: [], sites: [] };
  layBridge(world.layout, spot);
  return got;
}

/** The count kept of trains that have crossed (`Progress.counts`): the first has a scene and a sticker. */
export const FAR_CROSSED = "farCrossed";

/** Watches for the first train to cross, a look a second: on the near ramp at one look, the far one at a later. */
export class CrossingWatch {
  /** Trains (by their first car) last seen setting out from the near side. */
  private readonly out = new Set<number>();

  /** Has a train just come down on the far side? Where, or null. */
  look(world: World, trains: Iterable<{ cars: readonly { id: number }[]; bogies: readonly { pieceId: number }[] }>): { x: number; z: number } | null {
    const coast = world.landscape.coast ?? null;
    for (const t of trains) {
      for (const b of t.bogies) {
        const p = world.layout.getPiece(b.pieceId);
        if (p?.type !== "far-bridge-ramp") continue;
        const id = t.cars[0].id;
        if (!farPlot(coast, Math.floor(p.pose.x / (PLOT_COLS * CELL)), Math.floor(p.pose.z / (PLOT_ROWS * CELL)))) this.out.add(id);
        else if (this.out.has(id)) return { x: p.pose.x, z: p.pose.z };
        break;
      }
    }
    return null;
  }
}

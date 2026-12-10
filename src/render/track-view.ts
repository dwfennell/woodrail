import {
  BackSide,
  BoxGeometry,
  Box3,
  BufferGeometry,
  Color,
  MeshBasicMaterial,
  Vector3,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Object3D,
  SphereGeometry,
  type Frustum,
  type Material,
  GreaterDepth,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { canStandOnArches, connectorRef, getPieceDef, indexOfRef, kitOf, leverCount, wayAt, pathLength, pieceOfRef, TRACK_THICKNESS, TRACK_WIDTH, type Layout, type PieceDef, type PieceTypeId, type PlacedPiece } from "../track";
import { lerpAngle } from "../game/camera-director";
import { easeOutBack, easeOutCubic } from "../lib/tween";
import type { Flourish } from "./flourishes";
import { PLOT_DEPTH, PLOT_WIDTH } from "../landscape";
import type { Materials } from "./materials";
import { rng } from "./textures";
import { SHADOW_PROXY_LAYER } from "./dressing/blocks";
import { BUFFER_EXTRA, buildBufferBlockGeometry, buildPieceFar, buildPieceShadowCaster, hasFarVersion, pegTongue, compactPiece, pegMatrix } from "./track-geometry";
import { mergedMesh, mergeInstances, type MergePart } from "./track-merge";
import { gpuOnlyGeometry } from "./gpu-only";
import { still, stillRoot, stillTree } from "./still";
import { nonIndexed } from "./non-indexed";
import { carvedGeometry, carveInBackground, liveViews, MAX_VARIANTS, modelRails, prebuildPieces, trimPieceCaches, trimVariants, whenBuilt } from "./piece-carving";
import { ARROW_FAR_SCALES, ARROW_LIFT, arrowBurn, arrowBurnFar, arrowPinned, BURN_SIZES, burnMaterial, routesFrom, SWITCH_SWING_S, switchArrowGeometry, switchArrows } from "./switch-burns";

// (Piece carving and its caches live in `piece-carving.ts`, a switch's chevron burns in `switch-burns.ts`: what's
// public there is exported from here too, as it always was.)
export { ghostMesh, onPiecesBuilt, pieceGeometry, piecesWanted } from "./piece-carving";
export {
  ARROW_FAR_SCALES,
  arrowEnds,
  arrowRoads,
  arrowScaleFor,
  BURN_GAP,
  BURN_SIZES,
  burnExtent,
  burnOutline,
  clearancesWorkedOut,
  routesFrom,
  setRoute,
  SWITCH_ARROW_AT,
  SWITCH_ARROW_BURN,
  SWITCH_ARROW_BURN_FAR,
  SWITCH_ARROW_CLEAR,
  SWITCH_ARROW_PINNED,
  SWITCH_SWING_S,
  switchArrowPoses,
  switchArrows,
  trunkRoutes,
} from "./switch-burns";

const scratch = new Matrix4();
const scratch2 = new Matrix4();
/** Selection outline colours: selected, about to join track, can't go there. */
export const OUTLINE_TONES = { select: "#ffe489", snap: "#86ec7a", blocked: "#ff7461" } as const;
export type OutlineTone = keyof typeof OUTLINE_TONES;
/** Picked pieces' tint (multiplies the wood): golden, green when they'll join track, red when they can't go there. */
const PICK_TINTS: Record<OutlineTone, string> = { select: "#ffd36b", snap: "#9be38a", blocked: "#ff8f7d" };

/** The one peg shape, shared by every TrackView. */

const bufferBlockCache = new Map<string, BufferGeometry | null>();

function bufferBlock(type: PieceTypeId): BufferGeometry | null {
  if (!bufferBlockCache.has(type)) bufferBlockCache.set(type, buildBufferBlockGeometry(getPieceDef(type, false)));
  return bufferBlockCache.get(type)!;
}

const BUFFER_RED = new Color("#c8442f");
const TURNBACK_YELLOW = new Color("#e6b52c");

function turnbackFlagParts(): { pole: BufferGeometry; flag: BufferGeometry } {
  const def = getPieceDef("buffer-turnback", false);
  const len = pathLength(def.paths[0].geom);
  // On top of the buffer block (see buildBufferBlockGeometry), toward its back edge.
  const x = len + BUFFER_EXTRA - 6;
  const y = TRACK_THICKNESS + 25;
  const pole = new CylinderGeometry(1.4, 1.4, 30, 8).translate(x, y + 15, 12);
  const flag = new BoxGeometry(12, 8, 1.2).translate(x - 6.5, y + 26, 12);
  return { pole, flag };
}

/** Arch floors back from a mesh key's part ("" for none). */
const floorsOf = (part: string): number[] | null => (part ? part.split(",").map(Number) : null);

/** Matrix placing piece-local geometry at a plan pose (plan x/z → world x/z; heading h → rotation.y = -h). */
export function pieceMatrix(x: number, y: number, z: number, heading: number, out = new Matrix4()): Matrix4 {
  return out.makeRotationY(-heading).setPosition(x, y, z);
}

/** How far past a free end (mm) its end board stands: clear of a peg standing out of it. */
const END_BOARD_OUT = 24;

/**
 * An end board on its own (as TrackView stands past free ends), its own geometry: for a held piece's end that will be
 * left open (a ghost showing the gap it leaves). In an end's frame: x outward.
 */
export function endBoardModel(mats: Materials): Group {
  const board = new Mesh(new RoundedBoxGeometry(3, 14, 22, 1, 1).translate(END_BOARD_OUT, 9, 0), mats.lacquer("#c8442f"));
  const stripe = new Mesh(new BoxGeometry(3.4, 3.5, 22.4).translate(END_BOARD_OUT, 9, 0), mats.lacquer("#f6f1e6"));
  return new Group().add(board, stripe);
}

const SWITCH_LEVER_OFFSET = TRACK_WIDTH / 2 + 9;
/**
 * A double three-way's two levers (mm along the piece, first choice and where there's a road): staggered, one by the
 * first end and one further along, each on its branch's side and further out than a switch's lever, beside the trunk
 * before the branch has left it. Side by side they were 58 mm apart across the track, and at the default zoom on a
 * phone 11–17 px apart on screen: a fingertip a few px off threw the other one (tools/shots/lever-taps.mjs: 21 of 176
 * taps). So they're 95 mm apart, 17–29 px on screen (3 of 176 with `nearestKnob`'s drawn knobs: 0).
 */
const PAIR_LEVER_XS: readonly (readonly number[])[] = [
  [6, 30],
  [54, 30],
];
/** …this much further out than a switch's lever (mm): clear of its branch's outer rail where it stands. */
const PAIR_LEVER_OUT = 12;
/** A lever's knob (the middle of its ball), up its stick (mm): what a fingertip aims at. */
const LEVER_KNOB_Y = 31;
const SIGNAL_HEIGHT = 54;
/** A lever's height to the top of its knob (mm). */
const LEVER_HEIGHT = 36;
/** Arm angle above level when the switch is set to its branch. */
const SIGNAL_RAISED = 0.75;

/** Lever beside the trunk of a switch, leaning toward the selected route. Tap target for flipping. */
function switchLeverGeometry(): BufferGeometry {
  const base = new CylinderGeometry(6, 7, 6, 20);
  base.translate(0, 3, 0);
  const stick = new CylinderGeometry(1.8, 1.8, 26, 12);
  stick.translate(0, 13 + 4, 0);
  const knob = new SphereGeometry(5, 20, 14);
  knob.translate(0, LEVER_KNOB_Y, 0);
  return mergeGeometries([base, stick, knob].map(nonIndexed).map((g) => {
    g.deleteAttribute("uv");
    return g;
  }));
}

/**
 * A wye's lever at corner `k` (#15): where it stands on the piece, beside the end a little way in, on the side away from
 * where its roads part; and its lean toward the road that corner is set to (`wayAt`).
 */
function cornerLever(def: PieceDef, k: number, state: number): { at: Matrix4; lean: number } {
  const c = def.connectors[k].pose;
  // (Facing into the piece from the end.)
  const h = c.heading + Math.PI;
  const across = (x: number, z: number) => -(x - c.x) * Math.sin(h) + (z - c.z) * Math.cos(h);
  const roads = routesFrom(def, k).map((r) => {
    const far = def.connectors[r.from === k ? (r.to ?? k) : r.from].pose;
    return across(far.x, far.z);
  });
  const side = -(Math.sign(roads[0] + roads[1]) || 1);
  const set = wayAt(def, state, k, roads.length);
  const lean = (Math.sign(roads[set] - roads[1 - set]) || 1) * 0.45;
  const at = new Matrix4().makeTranslation(c.x, 0, c.z).multiply(new Matrix4().makeRotationY(-h)).multiply(new Matrix4().makeTranslation(30, 0, side * SWITCH_LEVER_OFFSET));
  return { at, lean };
}

/** A switch's lever lean (radians about the piece's x) for a state: toward the route set (a three-way's upright for straight on). */
function leverLean(def: PieceDef, state: number): number {
  // (A slip's lever stands on its curve's side: leaning toward it when set to turn.)
  if (def.slip) return (state % 2 === 1 ? 1 : -1) * (Math.sign(def.connectors[3].pose.z) || 1) * 0.45;
  const branchSide = Math.sign(def.connectors[2].pose.z) || 1;
  if (def.cornerLevers) state = wayAt(def, state, 0, 2);
  return (def.paths.filter((p) => p.from === 0).length === 3 ? (state === 0 ? 0 : state === 1 ? 1 : -1) * branchSide : (state === 1 ? 1 : -1) * branchSide) * 0.45;
}

/** A switch's chevrons and lever as drawn: its slot in the chevron mesh, its route poses, the lever's place. */
/** A lever or semaphore post, for a fingertip's slack: its foot, height and (a piece with more than one) its knob. */
export interface LeverPost {
  pieceId: number;
  corner?: number;
  x: number;
  y: number;
  z: number;
  height: number;
  /** Where its knob is drawn (the lean included): set for the levers of a piece with more than one. */
  knob?: { x: number; y: number; z: number };
}

interface SwitchShown {
  /** First chevron instance (as many as `switchArrows` gives in its state), or −1. */
  first: number;
  /** The piece's matrix. */
  piece: Matrix4;
  /** Each lever's place, on the piece (before its lean): beside the trunk; a wye's, beside each corner (#15). */
  leverAt: Matrix4[];
  /** The state drawn (or swinging to). */
  state: number;
  /** Each lever's lean. */
  lean: number[];
  arm: number;
  /** Chevron poses on the route set, flattened (x, z, heading per chevron). */
  arrows: number[];
  pinned: boolean;
}

/** A lever swinging over (and its chevrons sliding across, its signal's arm moving), from what was drawn to the new state. */
interface Swing {
  t: number;
  lean: [number[], number[]];
  arm: [number, number];
  /** From and to; the new ones both ways when the two states show a different number (a wye's road set both ways, or no longer): burned afresh, not slid. */
  arrows: [number[], number[]];
}

/** Shadow casters, one for each kind of piece, shared by every piece of that kind (see `buildPieceShadowCaster`). */
const casters = new Map<string, BufferGeometry>();

/**
 * What a kind of piece casts its shadow with, or null to cast with the piece itself: bridges and ramps do (their
 * arches' and supports' shadows are their own), and risers.
 */
function casterGeometry(type: PieceTypeId, flipped: boolean): BufferGeometry | null {
  const def = getPieceDef(type, flipped);
  if (def.supportHeight > 0 || def.paths.length === 0) return null;
  const key = `${type}|${flipped ? 1 : 0}`;
  let g = casters.get(key);
  if (!g) casters.set(key, (g = buildPieceShadowCaster(def)));
  return g;
}

/** Far versions (`buildPieceFar`), one for each kind of piece that has one, shared by every TrackView. */
const farVersions = new Map<string, BufferGeometry | null>();

/** A kind of piece's far version, or null where it has none (or is a kit's: its own look). */
function farGeometry(type: PieceTypeId, flipped: boolean): BufferGeometry | null {
  const key = `${type}|${flipped ? 1 : 0}`;
  let g = farVersions.get(key);
  if (g === undefined) {
    const def = getPieceDef(type, flipped);
    farVersions.set(key, (g = !kitOf(type) && hasFarVersion(def) ? compactPiece(buildPieceFar(def)) : null));
  }
  return g;
}

/** The carved geometry (or its stand-in for now) a tile mesh of this key (see `TrackView.sync`) draws close up. */
function carvedOfKey(key: string): BufferGeometry {
  const [type, flipped, levels, floors, , swapped, open] = key.split("|");
  return carvedGeometry(type as PieceTypeId, flipped === "1", Number(levels), floorsOf(floors), Number(swapped) || 0, Number(open) || 0);
}

/**
 * Track is drawn in its far version (`buildPieceFar`, a tenth of the triangles) where a millimetre is drawn smaller
 * than this many pixels: its bevels and the steps of its curves are then a fraction of a pixel, and its grooves are
 * kept, so the swap doesn't show. (On a 390×844 phone at DPR 2 that's beyond about 6.3 m from the camera; the camera
 * plays from about 0.3 to 3 m.) Back to the carved one a tenth nearer, so a tile on the edge doesn't flip-flop.
 */
export const FAR_TRACK_PX_PER_MM = 0.5;
const FAR_TRACK_HYSTERESIS = 1.1;
/** How long a frame spends merging far tiles' track (ms; see `TrackView.detailPending`). */
const FAR_MERGE_BUDGET_MS = 4;

/**
 * Draws a Layout with one InstancedMesh per piece variant. Call `sync()` after the layout changes.
 * Picking: `pieceAt(object, instanceId)` maps a raycast hit back to a piece id.
 */
/**
 * The track's instances are drawn in meshes a tile each (see `TrackView.sync`), a plot a tile. (Measured on the big
 * Sandbox perf map: two-plot tiles cut its triangles a frame from 2.23 M to 1.70 M, one-plot tiles to 1.62 M, for
 * about as many draw calls.)
 */
const TRACK_TILE_WIDTH = PLOT_WIDTH;
const TRACK_TILE_DEPTH = PLOT_DEPTH;

/** The parts of a switch's lever and semaphore, each drawn for every switch by one instanced mesh (`drawSwitchParts`). */
const SWITCH_PARTS = ["lever", "pin", "base", "post", "cap", "arm", "stripe"] as const;
type SwitchPart = (typeof SWITCH_PARTS)[number];

/** Two 32-bit FNV-1a hashes of numbers (their 64 bits) and text, for a merge's key (`TrackView.casterSigOf`). */
class SigHash {
  private static readonly f64 = new Float64Array(1);
  private static readonly u32 = new Uint32Array(SigHash.f64.buffer);
  private a = 0x811c9dc5;
  private b = 0x01000193;
  private word(w: number): void {
    this.a = Math.imul(this.a ^ w, 0x01000193);
    this.b = Math.imul(this.b ^ w, 0x5bd1e995) ^ (this.b >>> 15);
  }
  number(x: number): void {
    SigHash.f64[0] = x;
    this.word(SigHash.u32[0]);
    this.word(SigHash.u32[1]);
  }
  text(t: string): void {
    for (let i = 0; i < t.length; i++) this.word(t.charCodeAt(i));
    this.word(0xffff);
  }
  digest(): string {
    return `${(this.a >>> 0).toString(36)}.${(this.b >>> 0).toString(36)}`;
  }
}

/** A tile mesh: one kind of piece on a tile (see `TrackView.sync`), drawn carved or in its far version. */
interface TileMesh {
  mesh: InstancedMesh;
  ids: number[];
  far: BufferGeometry | null;
  isFar: boolean;
  /** Its key in `TrackView.meshes`, and its tile's. */
  key: string;
  tile: string;
}

/**
 * A track tile's merged meshes (`track-merge.ts`): its plain pieces' shadow casters baked into one mesh (one draw in
 * the shadow pass for the tile, where it was one a kind of piece), and while the tile is drawn far, its pieces' far
 * versions into another (a draw for the wood and one for the grooves, where it was one a kind of piece). Each kept
 * across syncs while what it holds (`casterSig`, `farSig`) is the same: an edit rebuilds only the tiles it touches.
 * While pieces on it are pulled along (`moveInstances`, till the next sync) the tile is drawn unmerged (`split`). A
 * merge is made on a drawn frame, a frame's share at a time (`applyDetail`), not in the edit: till then the tile's
 * casters are a mesh a kind, its far pieces their own meshes (the same picture).
 */
interface TrackTile {
  /** Its tile meshes with a far version. */
  farEntries: TileMesh[];
  /** Drawn far (all its far-capable kinds together), as of the last `setDetail`. */
  isFar: boolean;
  /** The far versions merged, while far (else freed); `farDirty` once a colour in it changed. */
  farMerged: InstancedMesh | null;
  farSig: string;
  farDirty: boolean;
  /** Its plain pieces' casters by kind (`type|flipped|tile`), and merged. */
  casterIds: Map<string, number[]>;
  casterMerged: InstancedMesh | null;
  casterSig: string;
  /** Its casters a mesh a kind for now (in `TrackView.casterMeshes`): split, or made again and not yet merged. */
  casterKinds: boolean;
  split: boolean;
}

export class TrackView {
  readonly group = new Group();
  private meshes = new Map<string, TileMesh>();
  /** The track's tiles' merged meshes, by tile (`TrackTile`). */
  private tiles = new Map<string, TrackTile>();
  /**
   * Plain pieces' shadow casters, a mesh for each kind of piece on a tile (`type|flipped|tile`): one for all its tile
   * meshes, which its ends' sockets split (see `swappedEndsOf`), as its caster has none. Seen by the shadow camera
   * only. Only for a tile drawn unmerged (`TrackTile.split`: pieces on it pulled along); else its casters are merged.
   */
  private casterMeshes = new Map<string, { mesh: InstancedMesh; ids: number[] }>();
  /** Where the camera was and its pixels at a unit distance, as last set (`setDetail`): sync's new meshes use it. */
  private readonly detailEye = new Vector3();
  private detailScale = 0;
  /** The shadow casters' material (never drawn to the screen: the shadow map draws depth only). */
  private readonly casterMaterial = new MeshBasicMaterial();
  /** For track that's picked but not drawn (`modelRails`): raycasts still hit it. */
  private readonly unseenMaterial = new MeshBasicMaterial({ visible: false });
  private bufferMesh: { mesh: InstancedMesh; ids: number[] } | null = null;
  private flagMeshes: InstancedMesh[] = [];
  private flagIds: number[] = [];
  /** Pieces whose joined ends differ from the piece as it comes from the tray. */
  private readonly endSwaps = new Map<number, number>();
  /** Raised pieces with an end pier left out (`openEnds`), as of the last sync. */
  private readonly openIds = new Map<number, number>();
  /**
   * One projecting tongue per joint and per free male end: a mesh per tile (the track's tiles, by the peg's piece), so
   * a tile out of view, or out of the shadow camera's, draws none of its pegs. (One mesh for the whole map drew all of
   * a big map's pegs in every frame and shadow pass: ~1,000, 96k triangles each time.)
   */
  private readonly pegMeshes = new Map<string, { mesh: InstancedMesh; pegs: number[] }>();
  /** Each peg's piece and end, and where it's drawn (its tile's mesh and instance), by peg. */
  private pegOwners: number[] = [];
  private pegEnds: number[] = [];
  private pegDrawn: { mesh: InstancedMesh; k: number }[] = [];
  /** Turnback flag: a pole standing on the buffer block and a pennant, in piece-local space. */
  private readonly flagParts = turnbackFlagParts();
  /** Each switch's levers (one; a wye's three, one at each corner: `PieceDef.cornerLevers`), by piece id. */
  private levers = new Map<number, Mesh[]>();
  /** The pin pegs standing in pinned switches' lever bases, one in each lever (made the first time each is pinned). */
  private pins = new Map<number, Mesh[]>();
  private readonly pinGeometry = new CylinderGeometry(1.5, 1.5, 7, 8).translate(3.6, 5.5, 0);
  /**
   * The set routes' burned-in chevrons, every switch's in one instanced mesh (`switchArrows`): rebuilt only when the
   * switches are (`syncSwitches`, after a flip, and on any layout change), moved only while a lever swings.
   */
  private arrowMesh: InstancedMesh | null = null;
  /**
   * Each chevron's burn, its charred core and singe multiplied into the wood (one draw for all of them): a shape for
   * each size it's drawn at (`BURN_SIZES`), swapped in on a step of the zoom.
   */
  private readonly arrowGeometries = BURN_SIZES.map((s) => switchArrowGeometry(s));
  private readonly arrowMaterial = burnMaterial();
  /** Each switch as drawn (chevrons, lever), by piece id. */
  private readonly shown = new Map<number, SwitchShown>();
  /** Levers swinging over now, by piece id (see `syncSwitches`). */
  private readonly swings = new Map<number, Swing>();
  /** The flourish running the swings, while there is one. */
  private swingFlourish: Flourish | null = null;
  /** How long the last chevron rebuild took (ms), for measuring. */
  arrowsMs = 0;
  /** Is this spot on a road (or lane)? A switch's lever and signal stand clear of roads where there's room. */
  onRoad: ((x: number, z: number) => boolean) | null = null;
  /** A toy semaphore signal beside each switch: arm level for the straight route, raised for the branch. */
  private signals = new Map<number, { root: Group; arm: Group; parts: Mesh[] }>();
  private readonly signalParts = {
    base: new CylinderGeometry(5, 6, 3, 16).translate(0, 1.5, 0),
    post: new CylinderGeometry(1.7, 1.9, SIGNAL_HEIGHT, 10).translate(0, SIGNAL_HEIGHT / 2, 0),
    cap: new SphereGeometry(2.6, 14, 10).translate(0, SIGNAL_HEIGHT + 1, 0),
    arm: new RoundedBoxGeometry(4.5, 3, 24, 1, 1).translate(0, 0, 12),
    stripe: new BoxGeometry(4.8, 3.3, 3).translate(0, 0, 19),
  };
  private readonly tints = new Map<number, Color>();
  private highlighted: readonly number[] = [];
  /** Pieces drawn elsewhere for now (stand-in meshes animating in their place), with how many stand-ins each. */
  private readonly hidden = new Map<number, number>();
  private readonly leverGeometry = switchLeverGeometry();
  /**
   * Track that just stops: a little red end board stands past each end joined to nothing, so a gap (one hidden under a
   * station, say) is plain to see. All of them while building (`showAllEnds`); else only where a train has turned back.
   */
  private endBoards: InstancedMesh[] = [];
  private allEnds = false;
  /** Ends (connector refs) a train has turned back at, still free. */
  private readonly stuckEnds = new Set<number>();
  private readonly endParts = {
    board: new RoundedBoxGeometry(3, 14, 22, 1, 1).translate(END_BOARD_OUT, 9, 0),
    stripe: new BoxGeometry(3.4, 3.5, 22.4).translate(END_BOARD_OUT, 9, 0),
  };

  constructor(
    private readonly layout: Layout,
    private readonly mats: Materials,
    /** How many riser heights a placed bridge's arches reach down (from the ground under it). */
    private readonly bridgeLevels: (piece: PlacedPiece) => number = () => 0,
    /** How far down each of a placed bridge's arch openings reaches, where less than all its levels (`archFloors`). */
    private readonly archFloors: (piece: PlacedPiece, levels: number) => number[] | null = () => null,
    /** A placed raised piece's end piers left out, where something lower stands under them (`openEnds`). */
    private readonly openEnds: (piece: PlacedPiece, id: number, levels: number) => number = () => 0,
  ) {
    // (Its group never moves, and nothing in it does by its own matrix but the signals' posts and arms, composed again
    // where they move: see `still.ts`.)
    stillRoot(this.group);
    liveViews.add(this);
  }

  /**
   * The carved geometry its pieces are drawn from (`near`), since the last sync: a tile drawn far, or merged, draws
   * something else, but its pieces' carved geometry is what it's made from again.
   */
  private carved = new Set<BufferGeometry>();

  /** The carved geometry (or stand-in) a tile mesh of this key draws close up, noted as this view's (`draws`). */
  private near(key: string): BufferGeometry {
    const g = carvedOfKey(key);
    this.carved.add(g);
    return g;
  }

  /** Is this piece geometry one this view's pieces are drawn from (`trimVariants` keeps it)? */
  draws(g: BufferGeometry): boolean {
    return this.carved.has(g);
  }

  /**
   * Between games (the old view disposed, the next not made yet): let go of what was made for the last one's pieces
   * alone (variants: `MAX_VARIANTS`, but those with a pegged copy) and stand-ins whose piece is carved. The kinds of
   * piece, carved ahead for the tray, and the pegged copies are kept.
   */
  static trimCaches(): void {
    trimPieceCaches();
  }

  /** A piece's colour: its own slight tint, or the selection's while it's picked. */
  private colourOf(id: number): Color {
    return this.tinted && this.highlighted.includes(id) ? this.toneColour : this.tintFor(id);
  }

  private readonly toneColour = new Color(PICK_TINTS.select);
  private tone: OutlineTone = "select";
  private tinted = false;

  /** Recolour these pieces' instances (picked or not any more). */
  private recolour(ids: Iterable<number>): void {
    for (const id of ids) {
      for (const entry of this.meshes.values()) {
        const i = entry.ids.indexOf(id);
        if (i === -1) continue;
        entry.mesh.setColorAt(i, this.colourOf(id));
        if (entry.mesh.instanceColor) entry.mesh.instanceColor.needsUpdate = true;
        const tile = entry.far ? this.tiles.get(entry.tile) : undefined;
        if (tile?.farMerged) tile.farDirty = true;
      }
      this.pegOwners.forEach((owner, i) => {
        if (owner !== id) return;
        const { mesh, k } = this.pegDrawn[i];
        mesh.setColorAt(k, this.colourOf(id));
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      });
    }
  }

  private tintFor(id: number): Color {
    let c = this.tints.get(id);
    if (!c) {
      const r = rng(id * 7919);
      const v = 0.86 + r() * 0.14;
      c = new Color(v, v * (0.97 + r() * 0.03), v * (0.93 + r() * 0.05));
      this.tints.set(id, c);
    }
    return c;
  }

  sync(): void {
    // (The layout changed: switches are drawn at rest.)
    this.swings.clear();
    for (const { mesh } of this.meshes.values()) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    this.meshes.clear();
    this.carved = new Set();
    this.dropCasterMeshes();
    const tilesWere = this.tiles;
    this.tiles = new Map();
    if (this.bufferMesh) {
      this.group.remove(this.bufferMesh.mesh);
      this.bufferMesh.mesh.dispose();
      this.bufferMesh = null;
    }
    for (const f of this.flagMeshes) {
      this.group.remove(f);
      f.dispose();
    }
    this.flagMeshes = [];
    this.flagIds = [];

    this.endSwaps.clear();
    this.openIds.clear();
    const groups = new Map<string, number[]>();
    for (const id of this.layout.pieceIds()) {
      if (this.layout.isLifted(id) || this.hidden.has(id)) continue;
      const p = this.layout.getPiece(id)!;
      const def = getPieceDef(p.type, p.flipped);
      const levels = this.bridgeLevels(p);
      // (And by the tile it's on: each tile's instances are a mesh of their own, so a tile out of view, or out of the
      // shadow camera's, isn't drawn. One mesh for every curve on a big map drew all of them if any was in view.)
      const tile = `${Math.floor(p.pose.x / TRACK_TILE_WIDTH)},${Math.floor(p.pose.z / TRACK_TILE_DEPTH)}`;
      const swapped = this.swappedEndsOf(p);
      if (swapped) this.endSwaps.set(id, swapped);
      const open = canStandOnArches(p.type) ? this.openEnds(p, id, levels) : 0;
      if (open) this.openIds.set(id, open);
      const key = `${p.type}|${def === getPieceDef(p.type, false) ? 0 : 1}|${levels}|${this.archFloors(p, levels)?.join(",") ?? ""}|${tile}|${swapped}|${open}`;
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push(id);
    }

    const m = new Matrix4();
    const bufferIds: number[] = [];
    for (const [key, ids] of groups) {
      const [type, flipped, levels] = key.split("|") as [PieceTypeId, string, string];
      const unseen = modelRails(type);
      const near = this.near(key);
      const far = Number(levels) === 0 && !unseen ? farGeometry(type, flipped === "1") : null;
      const mesh = new InstancedMesh(near, unseen ? this.unseenMaterial : [this.mats.track, this.mats.trackCut, this.mats.bridgePaint, this.mats.viaductStone], ids.length);
      mesh.castShadow = !unseen;
      mesh.receiveShadow = !unseen;
      ids.forEach((id, i) => {
        const p = this.layout.getPiece(id)!;
        mesh.setMatrixAt(i, pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m));
        mesh.setColorAt(i, this.colourOf(id));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.kind = "track";
      // Shadows from a plain block in each piece's place (half or less of its triangles; the shadow map draws every
      // piece again), one mesh for the kind on its tile (below).
      const caster = Number(levels) === 0 && !unseen ? casterGeometry(type, flipped === "1") : null;
      const tileKey = key.split("|")[4];
      const tile = this.trackTile(tileKey);
      if (caster) {
        mesh.castShadow = false;
        const casterKey = `${type}|${flipped}|${tileKey}`;
        const list = tile.casterIds.get(casterKey);
        if (list) list.push(...ids);
        else tile.casterIds.set(casterKey, [...ids]);
      }
      this.group.add(mesh);
      const entry: TileMesh = { mesh, ids, far, isFar: false, key, tile: tileKey };
      this.meshes.set(key, entry);
      if (far) tile.farEntries.push(entry);
      // (A kit's model draws its own buffer stops, where its roads end.)
      if (bufferBlock(type) && !kitOf(type)) bufferIds.push(...ids);
    }

    // Each tile's merged meshes: kept where what they hold is the same (an edit touches a tile or two), else made
    // again (the casters now, the far versions when next drawn far).
    for (const [key, tile] of this.tiles) {
      const was = tilesWere.get(key);
      tile.casterSig = this.casterSigOf(tile);
      tile.farSig = this.farSigOf(tile);
      if (was && was.casterSig === tile.casterSig && was.casterMerged) {
        tile.casterMerged = was.casterMerged;
        was.casterMerged = null;
      } else this.casterKindsOf(tile);
      if (was && was.farSig === tile.farSig && was.farMerged && !was.farDirty) {
        tile.farMerged = was.farMerged;
        was.farMerged = null;
        tile.isFar = was.isFar;
      }
    }
    for (const was of tilesWere.values()) this.freeTile(was);
    // (Merges made on the next frames drawn, not now.)
    if (this.detailScale > 0) this.applyDetail(false);
    else this.detailPending = true;

    if (bufferIds.length > 0) {
      // Plain buffers are red; turnback buffers yellow, each with a red flag on a white pole.
      const turnback = (id: number) => this.layout.getPiece(id)!.type === "buffer-turnback";
      const colours = bufferIds.map((id) => (turnback(id) ? TURNBACK_YELLOW : BUFFER_RED));
      const mesh = new InstancedMesh(bufferBlock("buffer")!, this.mats.lacquer("#ffffff"), bufferIds.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      bufferIds.forEach((id, i) => {
        const p = this.layout.getPiece(id)!;
        mesh.setMatrixAt(i, pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m));
        mesh.setColorAt(i, colours[i]);
      });
      mesh.userData.kind = "track";
      this.group.add(mesh);
      this.bufferMesh = { mesh, ids: bufferIds };

      const flagIds = bufferIds.filter(turnback);
      if (flagIds.length > 0) {
        const pole = new InstancedMesh(this.flagParts.pole, this.mats.lacquer("#f6f1e6"), flagIds.length);
        const flag = new InstancedMesh(this.flagParts.flag, this.mats.lacquer("#c8442f"), flagIds.length);
        flagIds.forEach((id, i) => {
          const p = this.layout.getPiece(id)!;
          pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m);
          pole.setMatrixAt(i, m);
          flag.setMatrixAt(i, m);
        });
        for (const f of [pole, flag]) {
          f.castShadow = true;
          f.userData.kind = "track";
          this.group.add(f);
        }
        this.flagMeshes = [pole, flag];
        this.flagIds = flagIds;
      }
    }

    this.syncPegs();
    this.syncLevers();
    this.syncEndBoards();
    this.syncOutline();
    this.syncTunnelGhosts();
    stillTree(this.group);
    // (What this view's pieces are drawn from is whole now: pieces made for one placement beyond the few kept, and
    // drawn by none, go.)
    trimVariants(MAX_VARIANTS);
  }

  // ---- track in tunnels: seen through the ground while track is held, or when selected --------------------------

  /** The pieces in tunnels (from `findTunnels`); their ghosts are made at `sync`. */
  private tunnelIds: ReadonlySet<number> = new Set();
  private tunnelGhosts: InstancedMesh[] = [];
  private tunnelsShown = false;
  // Drawn only where something is in front (the hill, the felt), pale: where the track runs under the ground.
  private readonly tunnelMaterial = new MeshBasicMaterial({ color: new Color("#f6e7c8"), transparent: true, opacity: 0.5, depthWrite: false, depthFunc: GreaterDepth });

  /** Which pieces are in tunnels (call before `sync`). */
  setTunnelPieces(ids: ReadonlySet<number>): void {
    this.tunnelIds = ids;
    this.syncTunnelGhosts();
  }

  /** Is track in a tunnel shown through the ground now? */
  tunnelGhostsShown(): boolean {
    return this.tunnelsShown && this.tunnelGhosts.length > 0;
  }

  /** Show the track in tunnels through the ground (while track is held), or not. */
  showTunnels(on: boolean): void {
    if (on === this.tunnelsShown) return;
    this.tunnelsShown = on;
    for (const m of this.tunnelGhosts) m.visible = on;
  }

  private syncTunnelGhosts(): void {
    for (const m of this.tunnelGhosts) {
      this.group.remove(m);
      m.dispose();
    }
    this.tunnelGhosts = [];
    if (this.tunnelIds.size === 0) return;
    for (const { mesh, ids } of this.meshes.values()) {
      const under = ids.map((id, i) => (this.tunnelIds.has(id) ? i : -1)).filter((i) => i >= 0);
      if (under.length === 0) continue;
      const ghost = new InstancedMesh(mesh.geometry, this.tunnelMaterial, under.length);
      const m = new Matrix4();
      under.forEach((i, k) => {
        mesh.getMatrixAt(i, m);
        ghost.setMatrixAt(k, m);
      });
      ghost.instanceMatrix.needsUpdate = true;
      ghost.computeBoundingSphere();
      ghost.renderOrder = 5;
      ghost.castShadow = false;
      ghost.receiveShadow = false;
      ghost.raycast = () => {};
      ghost.visible = this.tunnelsShown;
      this.group.add(ghost);
      this.tunnelGhosts.push(ghost);
    }
  }

  /** Only nonstandard pairings need a different carving: like ends choose one owner, and a joiner owns both tongues. */
  private swappedEndsOf(p: PlacedPiece): number {
    if (p.type === "joiner") return 0;
    const def = getPieceDef(p.type, p.flipped);
    let mask = 0;
    def.connectors.forEach((c, i) => {
      const ref = connectorRef(p.id, i);
      const other = this.layout.joinedConnector(ref);
      if (other < 0) return;
      const id = pieceOfRef(other);
      if (this.layout.isLifted(id) || this.hidden.has(id)) return;
      const neighbour = this.layout.getPiece(id)!;
      const oc = getPieceDef(neighbour.type, neighbour.flipped).connectors[indexOfRef(other)];
      const mine = neighbour.type !== "joiner" && (c.kind === oc.kind ? ref < other : c.kind === "peg");
      if (mine !== (c.kind === "peg")) mask |= 1 << i;
    });
    return mask;
  }

  /** Joints were made or parted without the pieces changing (a group taken up to drag): redo the pegs and end boards. */
  jointsChanged(): void {
    for (const id of this.layout.pieceIds()) {
      if (this.layout.isLifted(id) || this.hidden.has(id)) continue;
      if (this.swappedEndsOf(this.layout.getPiece(id)!) !== (this.endSwaps.get(id) ?? 0)) {
        this.sync();
        return;
      }
    }
    this.syncPegs();
    this.syncEndBoards();
  }

  /** Show every free end's board (building), or only those where a train has turned back. */
  showAllEnds(on: boolean): void {
    if (on === this.allEnds) return;
    this.allEnds = on;
    this.syncEndBoards();
  }

  /** A train turned back at this end of track (a connector ref): its board shows from now on, while it's free. */
  markTurnedBack(ref: number): boolean {
    if (this.stuckEnds.has(ref) || this.layout.joinedConnector(ref) !== -1) return false;
    this.stuckEnds.add(ref);
    this.syncEndBoards();
    return true;
  }

  private syncEndBoards(): void {
    for (const b of this.endBoards) {
      this.group.remove(b);
      b.dispose();
    }
    this.endBoards = [];
    const ends: { id: number; i: number }[] = [];
    for (const ref of this.stuckEnds) if (this.layout.joinedConnector(ref) !== -1 || !this.layout.getPiece(pieceOfRef(ref))) this.stuckEnds.delete(ref);
    for (const id of this.layout.pieceIds()) {
      if (this.layout.isLifted(id) || this.hidden.has(id)) continue;
      const p = this.layout.getPiece(id)!;
      if (p.type === "joiner") continue;
      getPieceDef(p.type, p.flipped).connectors.forEach((_, i) => {
        const ref = connectorRef(id, i);
        if (this.layout.joinedConnector(ref) !== -1) return;
        if (this.allEnds || this.stuckEnds.has(ref)) ends.push({ id, i });
      });
    }
    this.endList = ends;
    if (ends.length === 0) return;
    for (const [geometry, colour] of [[this.endParts.board, "#c8442f"], [this.endParts.stripe, "#f6f1e6"]] as const) {
      const mesh = new InstancedMesh(geometry, this.mats.lacquer(colour), ends.length);
      mesh.castShadow = true;
      // Not something to pick: a tap there is a tap on the ground (or the track's end).
      mesh.raycast = () => {};
      mesh.computeBoundingSphere();
      still(mesh);
      this.group.add(mesh);
      this.endBoards.push(mesh);
    }
    this.placeEndBoards(null);
  }

  /** The free ends with boards (piece, end), in instance order. */
  private endList: { id: number; i: number }[] = [];

  /** Stand the end boards at their ends (only those of the pieces in `ids`, or all). */
  private placeEndBoards(ids: ReadonlySet<number> | null): void {
    if (this.endBoards.length === 0) return;
    const m = new Matrix4();
    const local = new Matrix4();
    let moved = false;
    this.endList.forEach(({ id, i }, k) => {
      if (ids && !ids.has(id)) return;
      const p = this.layout.getPiece(id);
      if (!p) return;
      const c = getPieceDef(p.type, p.flipped).connectors[i];
      pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m).multiply(pieceMatrix(c.pose.x, c.y, c.pose.z, c.pose.heading, local));
      for (const mesh of this.endBoards) mesh.setMatrixAt(k, m);
      moved = true;
    });
    if (!moved) return;
    for (const mesh of this.endBoards) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  /**
   * One peg at each joint, projecting from the piece whose end is a peg end (where both ends are pegs or both
   * holes, the first piece's), and one in each free peg end. A joiner brings its own. An end joined to a piece that
   * isn't drawn (lifted, or a stand-in animating in its place) counts as free.
   */
  private syncPegs(): void {
    const owners: number[] = [];
    const ends: number[] = [];
    const drawn = (id: number) => !this.layout.isLifted(id) && !this.hidden.has(id);
    for (const id of this.layout.pieceIds()) {
      if (!drawn(id)) continue;
      const p = this.layout.getPiece(id)!;
      if (p.type === "joiner") continue;
      const def = getPieceDef(p.type, p.flipped);
      def.connectors.forEach((c, i) => {
        if ((c.kind === "peg") === Boolean((this.endSwaps.get(id) ?? 0) & (1 << i))) return;
        owners.push(id);
        ends.push(i);
      });
    }
    this.pegOwners = owners;
    this.pegEnds = ends;
    // By tile.
    const byTile = new Map<string, number[]>();
    owners.forEach((id, i) => {
      const p = this.layout.getPiece(id)!;
      const tile = `${Math.floor(p.pose.x / TRACK_TILE_WIDTH)},${Math.floor(p.pose.z / TRACK_TILE_DEPTH)}`;
      let list = byTile.get(tile);
      if (!list) byTile.set(tile, (list = []));
      list.push(i);
    });
    for (const [tile, entry] of this.pegMeshes) {
      if (byTile.has(tile)) continue;
      this.group.remove(entry.mesh);
      entry.mesh.dispose();
      this.pegMeshes.delete(tile);
    }
    this.pegDrawn = new Array(owners.length);
    for (const [tile, pegs] of byTile) {
      // A tile's mesh is kept while it has room (a sync on every edit needn't make a new one), with some to spare when it grows.
      let entry = this.pegMeshes.get(tile);
      if (!entry || entry.mesh.instanceMatrix.count < pegs.length) {
        if (entry) {
          this.group.remove(entry.mesh);
          entry.mesh.dispose();
        }
        const mesh = new InstancedMesh(pegTongue(), this.mats.track, Math.max(8, Math.ceil(pegs.length * 1.5)));
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.kind = "track";
        mesh.name = "pegs";
        this.group.add(mesh);
        entry = { mesh, pegs };
        this.pegMeshes.set(tile, entry);
      }
      entry.pegs = pegs;
      const mesh = entry.mesh;
      mesh.count = pegs.length;
      pegs.forEach((i, k) => {
        this.pegDrawn[i] = { mesh, k };
        mesh.setColorAt(k, this.colourOf(owners[i]));
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.placePegs(null);
  }

  /** Put the pegs where their pieces are (only those of `ids`, or all). */
  private placePegs(ids: ReadonlySet<number> | null): void {
    const m = new Matrix4();
    const local = new Matrix4();
    const moved = new Set<InstancedMesh>();
    this.pegOwners.forEach((id, i) => {
      if (ids && !ids.has(id)) return;
      const p = this.layout.getPiece(id);
      const at = this.pegDrawn[i];
      if (!p || !at) return;
      const c = getPieceDef(p.type, p.flipped).connectors[this.pegEnds[i]];
      at.mesh.setMatrixAt(at.k, pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m).multiply(pegMatrix(c, local)));
      moved.add(at.mesh);
    });
    // (A piece dragged off its tile takes its pegs along in its old tile's mesh, its bounds grown to hold them, until
    // the next sync puts them in the new tile's.)
    for (const mesh of moved) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  /**
   * Pieces carved in the background: those showing a stand-in take theirs (no rebuild of the rest). What changed:
   * `seen`, a tile mesh in `view` swapped (or a piece outlined: its outline is carved too), wants a frame; `unseen`,
   * only ones out of it (their shadows may reach into view: redrawn with the next frame drawn). A first visit carves
   * for minutes on a big map (every kind of piece, each way its ends' sockets lie), and a frame for each piece landing
   * out of view drew a still scene, paused too.
   */
  piecesBuilt(view?: Frustum): { seen: boolean; unseen: boolean } {
    let seen = false;
    let unseen = false;
    for (const [key, { mesh, isFar }] of this.meshes) {
      if (isFar) continue;
      const g = this.near(key);
      if (mesh.geometry !== g) {
        mesh.geometry = g;
        mesh.computeBoundingSphere();
        if (!view || view.intersectsObject(mesh)) seen = true;
        else unseen = true;
      }
    }
    this.syncOutline();
    if (this.highlighted.length > 0) seen = true;
    return { seen, unseen };
  }

  /**
   * Draw each tile's track carved, or in its far version where it's too small to see the difference
   * (`FAR_TRACK_PX_PER_MM`): `eye` the camera's position, `scale` its pixels a millimetre at a millimetre away (the
   * drawing's height in pixels over twice the tangent of half the fov). On the frames drawn; a distance a tile mesh.
   * Returns true if any changed.
   */
  /**
   * Far tiles still to be merged (`applyDetail` makes a frame's share: zooming out past `FAR_TRACK_PX_PER_MM` makes
   * them all at once, ~70 ms at 4× CPU on the warehouse map): draw another frame. They're drawn unmerged meanwhile.
   */
  detailPending = false;

  setDetail(eye: Vector3, scale: number): boolean {
    this.detailEye.copy(eye);
    this.detailScale = scale;
    return this.applyDetail(true);
  }

  /**
   * Each tile drawn carved or far by the last `setDetail` (all its kinds of piece together, by the nearest any of them
   * comes), and a far tile drawn by its merged mesh (made now if it hasn't one, or a colour in it changed). True if
   * anything drawn changed.
   */
  private applyDetail(merge: boolean): boolean {
    let changed = false;
    const until = merge ? performance.now() + FAR_MERGE_BUDGET_MS : 0;
    this.detailPending = false;
    for (const tile of this.tiles.values()) {
      // Its casters merged (made again, or new).
      if (tile.casterKinds && !tile.split) {
        if (performance.now() < until) {
          this.mergeCasters(tile);
          this.dropCasterKinds(tile);
        } else this.detailPending = true;
      }
      if (tile.farEntries.length === 0) continue;
      let d = Infinity;
      for (const { mesh } of tile.farEntries) {
        const sphere = mesh.boundingSphere;
        if (sphere) d = Math.min(d, this.detailEye.distanceTo(sphere.center) - sphere.radius);
      }
      const pxPerMm = this.detailScale / Math.max(1, d);
      const far = pxPerMm < FAR_TRACK_PX_PER_MM * (tile.isFar ? FAR_TRACK_HYSTERESIS : 1);
      tile.isFar = far;
      for (const entry of tile.farEntries) if (this.detailOf(entry, far)) changed = true;
      let merged = far && !tile.split;
      if (merged && (!tile.farMerged || tile.farDirty)) {
        // (A frame's share: the rest drawn unmerged till the next frames, as asked for by `detailPending`.)
        if (performance.now() < until) {
          this.mergeFar(tile);
          changed = true;
        } else {
          this.detailPending = true;
          merged = tile.farMerged !== null && !tile.farDirty;
        }
      } else if (!far && tile.farMerged) {
        // (Back near: its far merge freed, made again when it's next far.)
        this.freeFar(tile);
        changed = true;
      }
      if (tile.farMerged && tile.farMerged.visible !== merged) {
        tile.farMerged.visible = merged;
        changed = true;
      }
      for (const { mesh } of tile.farEntries) {
        if (mesh.visible === merged) {
          mesh.visible = !merged;
          changed = true;
        }
      }
    }
    return changed;
  }

  /** Swap a tile mesh to its far version or back. True if it changed. */
  private detailOf(entry: TileMesh, far: boolean): boolean {
    if (!entry.far || far === entry.isFar) return false;
    entry.isFar = far;
    const sphereWas = entry.mesh.boundingSphere;
    entry.mesh.geometry = far ? entry.far : this.near(entry.key);
    // (Its bounding sphere stays: it's the instances', the same either way, and its shadow caster shares it.)
    entry.mesh.boundingSphere = sphereWas;
    return true;
  }

  /** A tile's merged meshes' state, made the first time a sync meets it. */
  private trackTile(key: string): TrackTile {
    let t = this.tiles.get(key);
    if (!t) {
      t = { farEntries: [], isFar: false, farMerged: null, farSig: "", farDirty: false, casterIds: new Map(), casterMerged: null, casterSig: "", casterKinds: false, split: false };
      this.tiles.set(key, t);
    }
    return t;
  }

  /**
   * What a tile's casters, or far pieces, hold (their kinds, each piece and where it stands, and for the far pieces
   * their colours), hashed: a piece moved, turned, added, taken or recoloured is a different merge. (Strings of it
   * all were a few milliseconds a sync on the warehouse map at 4× CPU.)
   */
  private casterSigOf(tile: TrackTile): string {
    const h = new SigHash();
    for (const [k, ids] of tile.casterIds) {
      h.text(k);
      for (const id of ids) this.hashPose(h, id);
    }
    return h.digest();
  }

  private farSigOf(tile: TrackTile): string {
    const h = new SigHash();
    for (const { far, ids } of tile.farEntries) {
      h.text(far!.uuid);
      for (const id of ids) {
        this.hashPose(h, id);
        h.number(this.colourOf(id).getHex());
      }
    }
    return h.digest();
  }

  private hashPose(h: SigHash, id: number): void {
    const p = this.layout.getPiece(id)!;
    h.number(id);
    h.number(p.pose.x);
    h.number(p.y);
    h.number(p.pose.z);
    h.number(p.pose.heading);
  }

  /** A tile's plain pieces' shadow casters, merged into one mesh (seen by the shadow camera only). */
  private mergeCasters(tile: TrackTile): void {
    const parts: MergePart[] = [];
    const m = new Matrix4();
    for (const [casterKey, ids] of tile.casterIds) {
      const [type, flipped] = casterKey.split("|");
      const geometry = casterGeometry(type as PieceTypeId, flipped === "1")!;
      parts.push({ geometry, matrices: ids.map((id) => this.pieceMatrixOf(id, m).clone()) });
    }
    if (parts.length === 0) return;
    const g = mergeInstances(parts, false);
    gpuOnlyGeometry(g);
    const mesh = mergedMesh(g, this.casterMaterial);
    mesh.castShadow = true;
    mesh.layers.set(SHADOW_PROXY_LAYER);
    mesh.userData.kind = "track-caster";
    this.group.add(mesh);
    tile.casterMerged = mesh;
  }

  /** A far tile's pieces' far versions merged into one mesh, in each piece's colour. */
  private mergeFar(tile: TrackTile): void {
    this.freeFar(tile);
    const m = new Matrix4();
    const parts: MergePart[] = tile.farEntries.map(({ ids, far }) => ({
      geometry: far!,
      matrices: ids.map((id) => this.pieceMatrixOf(id, m).clone()),
      colours: ids.map((id) => this.colourOf(id)),
    }));
    const g = mergeInstances(parts, true);
    gpuOnlyGeometry(g);
    const mesh = mergedMesh(g, [this.mats.track, this.mats.trackCut]);
    mesh.receiveShadow = true;
    mesh.userData.kind = "track-far";
    this.group.add(mesh);
    tile.farMerged = mesh;
    tile.farSig = this.farSigOf(tile);
    tile.farDirty = false;
  }

  private pieceMatrixOf(id: number, m: Matrix4): Matrix4 {
    const p = this.layout.getPiece(id)!;
    return pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m);
  }

  private freeFar(tile: TrackTile): void {
    if (!tile.farMerged) return;
    this.group.remove(tile.farMerged);
    tile.farMerged.geometry.dispose();
    tile.farMerged.dispose();
    tile.farMerged = null;
  }

  private freeTile(tile: TrackTile): void {
    this.freeFar(tile);
    if (tile.casterMerged) {
      this.group.remove(tile.casterMerged);
      tile.casterMerged.geometry.dispose();
      tile.casterMerged.dispose();
      tile.casterMerged = null;
    }
  }

  private dropCasterMeshes(): void {
    for (const { mesh } of this.casterMeshes.values()) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    this.casterMeshes.clear();
  }

  /**
   * Draw a tile unmerged till the next sync (pieces on it pulled along: `moveInstances` moves instances, which merged
   * meshes don't have): its casters a mesh a kind again, its far pieces by their own meshes.
   */
  private splitTile(key: string): void {
    const tile = this.tiles.get(key);
    if (!tile || tile.split) return;
    tile.split = true;
    if (!tile.casterKinds) this.casterKindsOf(tile);
    if (tile.casterMerged) tile.casterMerged.visible = false;
    if (tile.farMerged) tile.farMerged.visible = false;
    for (const { mesh } of tile.farEntries) mesh.visible = true;
  }

  /** A tile's casters a mesh a kind of piece (`casterMeshes`), for now: see `TrackTile.casterKinds`. */
  private casterKindsOf(tile: TrackTile): void {
    if (tile.casterIds.size === 0) return;
    tile.casterKinds = true;
    const m = new Matrix4();
    for (const [casterKey, ids] of tile.casterIds) {
      const [type, flipped] = casterKey.split("|");
      const shadow = new InstancedMesh(casterGeometry(type as PieceTypeId, flipped === "1")!, this.casterMaterial, ids.length);
      ids.forEach((id, i) => shadow.setMatrixAt(i, this.pieceMatrixOf(id, m)));
      shadow.instanceMatrix.needsUpdate = true;
      shadow.computeBoundingSphere();
      shadow.castShadow = true;
      shadow.layers.set(SHADOW_PROXY_LAYER);
      shadow.raycast = () => {};
      still(shadow);
      this.group.add(shadow);
      this.casterMeshes.set(casterKey, { mesh: shadow, ids });
    }
  }

  /** A tile's casters a mesh a kind gone (merged now). */
  private dropCasterKinds(tile: TrackTile): void {
    tile.casterKinds = false;
    for (const casterKey of tile.casterIds.keys()) {
      const entry = this.casterMeshes.get(casterKey);
      if (!entry) continue;
      this.group.remove(entry.mesh);
      entry.mesh.dispose();
      this.casterMeshes.delete(casterKey);
    }
  }

  private readonly outlines: Mesh[] = [];
  private readonly outlineMaterial = new MeshBasicMaterial({ color: new Color(OUTLINE_TONES.select), side: BackSide, transparent: true, opacity: 0.85, depthWrite: false });

  /**
   * Selected pieces get a soft light outline: each one's own shape drawn back-faces-only, a little larger, so only a
   * rim shows around the edges.
   */
  private syncOutline(): void {
    // A piece in a tunnel, selected: its outline through the ground over it.
    const buried = [...this.highlighted].some((id) => this.tunnelIds.has(id));
    if (this.outlineMaterial.depthTest === buried) {
      this.outlineMaterial.depthTest = !buried;
      this.outlineMaterial.needsUpdate = true;
    }
    let n = 0;
    for (const id of this.highlighted) {
      const p = this.hidden.has(id) ? undefined : this.layout.getPiece(id);
      if (!p || this.layout.isLifted(id)) continue;
      const levels = this.bridgeLevels(p);
      const geometry = carvedGeometry(p.type, p.flipped, levels, this.archFloors(p, levels), this.endSwaps.get(id), this.openIds.get(id));
      let outline = this.outlines[n];
      if (!outline) {
        outline = new Mesh(geometry, this.outlineMaterial);
        outline.matrixAutoUpdate = false;
        outline.userData.ownMatrix = true;
        outline.renderOrder = 2;
        this.group.add(outline);
        this.outlines.push(outline);
      }
      n++;
      outline.geometry = geometry;
      outline.visible = true;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox ?? new Box3();
      const size = box.getSize(new Vector3());
      const centre = box.getCenter(new Vector3());
      const grow = 2.4;
      // Scale about the piece's own centre so the shell stands evenly proud of every side.
      const scale = new Matrix4().makeTranslation(centre.x, centre.y, centre.z)
        .multiply(new Matrix4().makeScale((size.x + grow * 2) / size.x, (size.y + grow) / size.y, (size.z + grow * 2) / size.z))
        .multiply(new Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
      outline.matrix.copy(pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading)).multiply(scale);
      outline.matrixWorldNeedsUpdate = true;
    }
    // Spare outlines are kept for the next selection, hidden.
    for (let i = n; i < this.outlines.length; i++) this.outlines[i].visible = false;
  }

  /** Gentle breathing of the selection outline (call per frame with elapsed seconds). */
  pulse(time: number): void {
    if (this.outlines[0]?.visible) this.outlineMaterial.opacity = 0.62 + 0.28 * Math.sin(time * 3.2);
  }

  private syncLevers(swing?: (pieceId: number) => boolean): void {
    const live = new Set<number>();
    this.signalPieces.length = 0;
    for (const id of this.layout.pieceIds()) {
      const p = this.layout.getPiece(id)!;
      const def = getPieceDef(p.type, p.flipped);
      if (this.layout.isLifted(id) || this.hidden.has(id)) continue;
      if (def.signal) {
        // (A signal skin's post is its kit's model, drawn by `KitView`, its aspect shown by its moving parts.)
        if (kitOf(p.type)) continue;
        live.add(id);
        this.signalPieces.push(id);
        // A signal piece: its post beside the far end on the right of the way it guards (clear of a road where
        // there's room), the arm up at clear and level at red.
        const signal = this.signalPost(id);
        const post = signal.root.children[0];
        const along = Math.abs(def.connectors[1].pose.x);
        post.position.set(this.clearX(p, [along - 20, along - 44, along - 68], SWITCH_LEVER_OFFSET + 4), 0, SWITCH_LEVER_OFFSET + 4);
        post.rotation.y = 0;
        post.updateMatrix();
        signal.arm.rotation.x = this.signalClear?.(id) === false ? 0 : -SIGNAL_RAISED;
        signal.arm.updateMatrix();
        signal.root.matrix.copy(pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading));
        signal.root.updateMatrixWorld(true);
        continue;
      }
      if (!def.isSwitch) continue;
      live.add(id);
      let levers = this.levers.get(id);
      if (!levers) this.levers.set(id, (levers = []));
      // (A tap on one says which: `corner`, for a wye's.)
      for (let k = levers.length; k < leverCount(def); k++) {
        // (Not drawn itself: see `drawSwitchParts`.)
        const lever = new Mesh(this.leverGeometry, this.mats.lacquer("#e6b52c"));
        lever.visible = false;
        lever.userData = { kind: "switch-lever", pieceId: id, corner: k, ownMatrix: true };
        lever.matrixAutoUpdate = false;
        this.group.add(lever);
        levers.push(lever);
      }
      // Lever stands beside the trunk on the side opposite the branch, leaning toward the active route: near the
      // trunk end, or further along where that's on a road (a switch over a level crossing).
      const branchSide = Math.sign(def.connectors[2].pose.z) || 1;
      const trunk = Math.abs(def.connectors[1].pose.x);
      const piece = pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading);
      // (A slip: its other line crosses the trunk's side away from the curve, so its lever stands by its first end on
      // the curve's side, where the curve has hardly left the trunk, and its signal across from it.)
      const leverSide = def.slip ? Math.sign(def.connectors[3].pose.z) || 1 : -branchSide;
      const leverXs = def.slip ? [6] : [30, 60, 90, 120, 150, 180, 6].filter((x) => x < trunk - 10);
      const leverAt = [new Matrix4().makeTranslation(this.clearX(p, leverXs, leverSide * SWITCH_LEVER_OFFSET), 0, leverSide * SWITCH_LEVER_OFFSET)];
      // (A double three-way: a lever beside the trunk on each branch's side, by its first end.)
      if (def.pairLevers) {
        leverAt.length = 0;
        for (let k = 0; k < 2; k++) {
          const side = Math.sign(def.connectors[k + 2].pose.z) || 1;
          const z = side * (SWITCH_LEVER_OFFSET + PAIR_LEVER_OUT);
          leverAt.push(new Matrix4().makeTranslation(this.clearX(p, PAIR_LEVER_XS[k], z), 0, z));
        }
      }

      // Signal at the trunk end on the lever's side, its arm reaching away from the track.
      const signal = this.signalPost(id);
      // (A double three-way's two levers say how it's set: no post, which would stand by a lever and take its taps.)
      signal.root.visible = !def.pairLevers;
      const post = signal.root.children[0];
      const postSide = def.slip ? -leverSide : -branchSide;
      post.position.set(this.clearX(p, [6, 54, 84, 114, 144].filter((x) => x < trunk - 10), postSide * (SWITCH_LEVER_OFFSET + 4)), 0, postSide * (SWITCH_LEVER_OFFSET + 4));
      // Arm geometry points along +z; turn it to reach away from the track, then raise it for the branch.
      post.rotation.y = postSide < 0 ? Math.PI : 0;
      post.updateMatrix();
      signal.root.matrix.copy(piece);

      // Two-way: leans toward the route set. Three-way: upright for straight on, leaning toward a curve. The chevrons
      // lie along the route set; the semaphore's arm is level for the first route, raised for any other.
      const state = this.layout.switchState(id);
      const arrows = switchArrows(def, state, this.arrowScale).flatMap((a) => [a.x, a.z, a.heading]);
      const was = this.shown.get(id);
      // (A double three-way's two: each leaning out toward its branch when it's set there, else upright (leaning in, the two
      // knobs would meet over the trunk, one hiding the other from a tap).)
      const lean = def.pairLevers ? [0, 1].map((k) => (state === k + 1 ? 0.45 : 0) * (Math.sign(def.connectors[k + 2].pose.z) || 1)) : [leverLean(def, state)];
      // (A wye's other corners: a lever beside each, leaning toward the road it's set to there.)
      for (let k = 1; k < leverCount(def) && def.cornerLevers; k++) {
        const c = cornerLever(def, k, state);
        leverAt.push(c.at);
        lean.push(c.lean);
      }
      const arm = (def.cornerLevers ? wayAt(def, state, 0, 2) : state) !== 0 ? -SIGNAL_RAISED : 0;
      const next: SwitchShown = { first: -1, piece, leverAt, state, lean, arm, arrows, pinned: this.layout.isPinned(id) };
      const swinging = this.swings.get(id);
      if (was && was.state !== state && swing?.(id)) {
        // Swing over from where it's drawn now (part way, if it was already swinging). The chevrons slide across only
        // if there are as many either side; otherwise they're burned afresh as the lever goes.
        const from = swinging ? this.swingPose(swinging) : { lean: was.lean, arm: was.arm, arrows: was.arrows };
        const slide: [number[], number[]] = [from.arrows.length === arrows.length ? from.arrows : arrows, arrows];
        this.swings.set(id, { t: 0, lean: [from.lean, next.lean], arm: [from.arm, next.arm], arrows: slide });
      } else if (swinging && !(was && was.state === state)) this.swings.delete(id);
      this.shown.set(id, next);
      this.setPin(id, levers, next.pinned);
      this.poseLever(id);
    }
    for (const [id, levers] of this.levers) {
      if (!live.has(id)) {
        for (const lever of levers) this.group.remove(lever);
        this.levers.delete(id);
        this.pins.delete(id);
        this.shown.delete(id);
        this.swings.delete(id);
      }
    }
    this.syncArrows();
    for (const [id, signal] of this.signals) {
      if (!live.has(id)) {
        this.group.remove(signal.root);
        this.signals.delete(id);
      }
    }
    this.partsDirty = true;
    this.drawSwitchParts();
  }

  /** Where a swing has got to: the lean, arm and chevrons drawn now. */
  private swingPose(w: Swing): { lean: number[]; arm: number; arrows: number[] } {
    const k = Math.min(1, w.t / SWITCH_SWING_S);
    // The lever goes over with a little knock past the end (wood stopping wood); the chevrons slide and settle.
    const kl = easeOutBack(k, 1.1);
    const ka = easeOutCubic(k);
    const [a, b] = w.arrows;
    const arrows = a.map((v, i) => (i % 3 === 2 ? lerpAngle(v, b[i], ka) : v + (b[i] - v) * ka));
    return { lean: w.lean[0].map((l, i) => l + ((w.lean[1][i] ?? l) - l) * kl), arm: w.arm[0] + (w.arm[1] - w.arm[0]) * ka, arrows };
  }

  /** The signal pieces drawn here (not a kit's skin), as the last `syncLevers` found them: their arms show the aspect. */
  private readonly signalPieces: number[] = [];

  /**
   * Set the signal pieces' arms to their aspects (`signalClear`): all an aspect change alone changes here
   * (`syncSwitches` places every lever and post again). Into `out`: the pieces whose arm moved.
   */
  syncSignalArms(out: number[]): number[] {
    out.length = 0;
    for (const id of this.signalPieces) {
      const signal = this.signals.get(id);
      if (!signal) continue;
      const x = this.signalClear?.(id) === false ? 0 : -SIGNAL_RAISED;
      if (signal.arm.rotation.x === x) continue;
      signal.arm.rotation.x = x;
      signal.arm.updateMatrix();
      signal.root.updateMatrixWorld(true);
      out.push(id);
      this.partsDirty = true;
    }
    this.drawSwitchParts();
    return out;
  }

  /** Draw a switch's lever and signal arm as they stand now (part way over, while swinging). */
  private poseLever(id: number): void {
    const s = this.shown.get(id);
    const levers = this.levers.get(id);
    const signal = this.signals.get(id);
    if (!s || !levers || !signal) return;
    const w = this.swings.get(id);
    const at = w ? this.swingPose(w) : s;
    for (let k = 0; k < levers.length && k < s.leverAt.length; k++) {
      levers[k].matrix.copy(s.piece).multiply(s.leverAt[k]).multiply(scratch.makeRotationX(at.lean[k] ?? 0));
      levers[k].matrixWorldNeedsUpdate = true;
    }
    signal.root.matrix.copy(s.piece);
    signal.arm.rotation.x = at.arm;
    signal.arm.updateMatrix();
    signal.root.updateMatrixWorld(true);
    this.partsDirty = true;
  }

  /** Show or hide a switch's pin pegs, one in each lever (made the first time it's pinned): a pin holds all its levers. */
  private setPin(id: number, levers: readonly Mesh[], pinned: boolean): void {
    let pegs = this.pins.get(id);
    if (!pegs && !pinned) return;
    if (!pegs) this.pins.set(id, (pegs = []));
    for (let k = pegs.length; k < levers.length; k++) {
      const peg = new Mesh(this.pinGeometry, this.mats.lacquer("#c8442f"));
      peg.userData = { ...levers[k].userData };
      still(peg);
      levers[k].add(peg);
      pegs.push(peg);
    }
    for (const peg of pegs) peg.visible = pinned;
    this.partsDirty = true;
  }

  /**
   * Every lever and semaphore post a tap can throw, as world-space uprights (base x, y, z and height, mm): a switch's
   * lever and its signal, a signal piece's post. For a fingertip's slack (`Interaction.pick`): at the default zoom
   * they're only a few pixels across.
   */
  leverPosts(): LeverPost[] {
    const out: LeverPost[] = [];
    const v = new Vector3();
    for (const [id, s] of this.shown) {
      for (let k = 0; k < s.leverAt.length; k++) {
        v.set(0, 0, 0).applyMatrix4(scratch.copy(s.piece).multiply(s.leverAt[k]));
        const post: LeverPost = { pieceId: id, ...(k > 0 ? { corner: k } : {}), x: v.x, y: v.y, z: v.z, height: LEVER_HEIGHT };
        // (Its knob as drawn, leaning over toward the way it's set: a set one's is ~13 mm off its post's top.)
        if (s.leverAt.length > 1) {
          v.set(0, LEVER_KNOB_Y, 0).applyMatrix4(scratch.copy(s.piece).multiply(s.leverAt[k]).multiply(scratch2.makeRotationX(s.lean[k] ?? 0)));
          post.knob = { x: v.x, y: v.y, z: v.z };
        }
        out.push(post);
      }
    }
    for (const [id, signal] of this.signals) {
      if (!signal.root.visible) continue;
      const post = signal.root.children[0];
      v.copy(post.position).applyMatrix4(signal.root.matrix);
      out.push({ pieceId: id, x: v.x, y: v.y, z: v.z, height: SIGNAL_HEIGHT });
    }
    return out;
  }

  /** Is this switch's pin peg showing? (For tests.) */
  pinShown(id: number): boolean {
    return this.pins.get(id)?.[0]?.visible ?? false;
  }

  /** The set routes' chevrons, every switch's (null with no switches). */
  get switchArrows(): InstancedMesh | null {
    return this.arrowMesh;
  }

  /** How big the chevrons are drawn (see `arrowScaleFor`). */
  private arrowScale = 1;

  /**
   * Draw the chevrons this big (`arrowScaleFor` the camera's distance): they're placed afresh only when it changes (a
   * step in the camera's zoom), as `syncSwitches` would. True if it changed (draw a frame).
   */
  setArrowScale(k: number): boolean {
    if (k === this.arrowScale) return false;
    this.arrowScale = k;
    this.syncLevers();
    return true;
  }

  get arrowScaleNow(): number {
    return this.arrowScale;
  }

  /** Is a lever swinging over now? */
  get swinging(): boolean {
    return this.swings.size > 0;
  }

  /** Rebuild the chevrons: every switch's, on the route it's set to (a new mesh only when how many there are changes). */
  private syncArrows(): void {
    const t0 = performance.now();
    let n = 0;
    for (const s of this.shown.values()) {
      s.first = s.arrows.length > 0 ? n : -1;
      n += s.arrows.length / 3;
    }
    let mesh = this.arrowMesh;
    if (mesh && mesh.count !== n) {
      this.group.remove(mesh);
      mesh.dispose();
      mesh = this.arrowMesh = null;
    }
    if (n === 0) {
      this.arrowsMs = performance.now() - t0;
      return;
    }
    if (!mesh) {
      mesh = new InstancedMesh(this.arrowGeometries[0], this.arrowMaterial, n);
      // A few dozen triangles a switch: never culled (their bounds would move as they slide), never picked. (No shadow
      // of their own to take: they darken the wood as drawn, shadow and all.)
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.userData.kind = "switch-arrows";
      still(mesh);
      this.group.add(mesh);
      this.arrowMesh = mesh;
    }
    mesh.geometry = this.arrowGeometries[ARROW_FAR_SCALES.indexOf(this.arrowScale as (typeof ARROW_FAR_SCALES)[number]) + 1];
    for (const [id, s] of this.shown) {
      if (s.first === -1) continue;
      const tone = s.pinned ? arrowPinned : this.arrowScale === 1 ? arrowBurn : arrowBurnFar;
      for (let i = 0; i < s.arrows.length / 3; i++) mesh.setColorAt(s.first + i, tone);
      this.placeArrows(id);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.arrowsMs = performance.now() - t0;
  }

  /** Put a switch's chevrons where they're drawn now (sliding across, while its lever swings). */
  private placeArrows(id: number): void {
    const s = this.shown.get(id);
    const mesh = this.arrowMesh;
    if (!s || !mesh || s.first === -1) return;
    const w = this.swings.get(id);
    const arrows = w ? this.swingPose(w).arrows : s.arrows;
    const top = TRACK_THICKNESS + ARROW_LIFT;
    // (Their size is in the shape drawn at this scale: `BURN_SIZES`.)
    for (let i = 0; i < arrows.length / 3; i++) {
      scratch.makeRotationY(-arrows[i * 3 + 2]).setPosition(arrows[i * 3], top, arrows[i * 3 + 1]);
      mesh.setMatrixAt(s.first + i, scratch2.copy(s.piece).multiply(scratch));
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Step the levers swinging over by `dt` s; true while any still are. */
  private stepSwings(dt: number): boolean {
    for (const [id, w] of this.swings) {
      w.t += dt;
      if (w.t >= SWITCH_SWING_S) this.swings.delete(id);
      this.poseLever(id);
      this.placeArrows(id);
    }
    this.drawSwitchParts();
    return this.swings.size > 0;
  }

  /** Finish every swing at once (drawn at rest). */
  private endSwings(): void {
    const ids = [...this.swings.keys()];
    this.swings.clear();
    for (const id of ids) {
      this.poseLever(id);
      this.placeArrows(id);
    }
    this.drawSwitchParts();
  }

  /** A piece's semaphore (a switch's, or a signal piece's), made the first time it's wanted. */
  private signalPost(id: number): { root: Group; arm: Group; parts: Mesh[] } {
    let signal = this.signals.get(id);
    if (signal) return signal;
    const root = new Group();
    root.matrixAutoUpdate = false;
    root.userData.ownMatrix = true;
    const parts = this.signalParts;
    const post = new Group();
    const drawn = [this.part(parts.base, this.mats.naturalWood, id, "base"), this.part(parts.post, this.mats.lacquer("#f6f1e6"), id, "post"), this.part(parts.cap, this.mats.magnet, id, "cap")];
    post.add(...drawn);
    const arm = new Group();
    arm.position.y = SIGNAL_HEIGHT - 8;
    const arms = [this.part(parts.arm, this.mats.lacquer("#c8442f"), id, "arm"), this.part(parts.stripe, this.mats.lacquer("#f6f1e6"), id, "stripe")];
    arm.add(...arms);
    post.add(arm);
    root.add(post);
    this.group.add(root);
    signal = { root, arm, parts: [...drawn, ...arms] };
    stillTree(root);
    this.signals.set(id, signal);
    return signal;
  }

  /** A signal piece's semaphore on its own, as it stands on the piece (arm up): for the tray's picture. */
  signalModel(): Group {
    const parts = this.signalParts;
    const post = new Group();
    for (const [g, m] of [
      [parts.base, this.mats.naturalWood],
      [parts.post, this.mats.lacquer("#f6f1e6")],
      [parts.cap, this.mats.magnet],
    ] as const)
      post.add(new Mesh(g, m));
    const arm = new Group();
    arm.position.y = SIGNAL_HEIGHT - 8;
    arm.add(new Mesh(parts.arm, this.mats.lacquer("#c8442f")), new Mesh(parts.stripe, this.mats.lacquer("#f6f1e6")));
    arm.rotation.x = -SIGNAL_RAISED;
    post.add(arm);
    post.position.set(124, 0, SWITCH_LEVER_OFFSET + 4);
    return new Group().add(post);
  }

  /** Is this signal piece at clear (its arm up)? Set by the game from the sim's block working. */
  signalClear: ((pieceId: number) => boolean) | null = null;

  /** The first of `xs` (along the piece, at `z` across it) that isn't on a road; the first if all are. */
  private clearX(p: PlacedPiece, xs: readonly number[], z: number): number {
    const onRoad = this.onRoad;
    if (!onRoad) return xs[0];
    const c = Math.cos(p.pose.heading);
    const s = Math.sin(p.pose.heading);
    return xs.find((x) => !onRoad(p.pose.x + c * x - s * z, p.pose.z + s * x + c * z)) ?? xs[0];
  }

  /**
   * A signal part; tapping it flips the switch, like the lever (a signal piece's: holds it at red, or lets it go). Not
   * drawn itself: picked, and posed, and drawn with every other signal's (`drawSwitchParts`).
   */
  private part(geometry: BufferGeometry, material: Material, pieceId: number, part: SwitchPart): Mesh {
    const m = new Mesh(geometry, material);
    m.visible = false;
    m.userData = { kind: "switch-lever", pieceId, part };
    return m;
  }

  /**
   * The switches' levers, pin pegs and semaphores as drawn: an instanced mesh a part for all of them on a track tile
   * (a draw each in the main and shadow passes, where each switch drew six: zoomed out on a big map, a third of the
   * track's draws; a tile out of view, or out of the shadow camera's, draws none). Their own meshes (`levers`, `pins`,
   * `signals`) stay, unseen: what a tap hits, and what's posed; their world matrices are copied in here when any moved
   * (`partsDirty`: a sync, a swing's step, an aspect, a pull-along).
   */
  private readonly partMeshes = new Map<string, InstancedMesh>();
  private partsDirty = false;
  private readonly partLists = new Map<string, Object3D[]>();

  private drawSwitchParts(): void {
    if (!this.partsDirty) return;
    this.partsDirty = false;
    for (const list of this.partLists.values()) list.length = 0;
    const listOf = (id: number, part: SwitchPart) => {
      const p = this.layout.getPiece(id)!;
      const key = `${part}|${Math.floor(p.pose.x / TRACK_TILE_WIDTH)},${Math.floor(p.pose.z / TRACK_TILE_DEPTH)}`;
      let list = this.partLists.get(key);
      if (!list) this.partLists.set(key, (list = []));
      return list;
    };
    for (const [id, levers] of this.levers) {
      for (const lever of levers) {
        lever.updateMatrixWorld(true);
        listOf(id, "lever").push(lever);
        for (const pin of lever.children) if (pin.visible) listOf(id, "pin").push(pin);
      }
    }
    for (const [id, signal] of this.signals) {
      if (!signal.root.visible) continue;
      signal.root.updateMatrixWorld(true);
      for (const part of signal.parts) listOf(id, part.userData.part as SwitchPart).push(part);
    }
    for (const [key, list] of this.partLists) {
      let mesh = this.partMeshes.get(key);
      if (list.length === 0) {
        this.partLists.delete(key);
        if (mesh) {
          this.group.remove(mesh);
          mesh.dispose();
          this.partMeshes.delete(key);
        }
        continue;
      }
      if (!mesh || mesh.instanceMatrix.count < list.length) {
        if (mesh) {
          this.group.remove(mesh);
          mesh.dispose();
        }
        mesh = this.partMesh(key.split("|")[0] as SwitchPart, Math.max(4, Math.ceil(list.length * 1.5)));
        this.partMeshes.set(key, mesh);
        this.group.add(mesh);
      }
      mesh.count = list.length;
      for (let i = 0; i < list.length; i++) mesh.setMatrixAt(i, list[i].matrixWorld);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  /**
   * One part's instanced mesh, room for `n`. The lacquered parts are drawn white with their colour per instance (as the
   * buffer stops are: the same shader program), the wood one too (as the track: its program).
   */
  private partMesh(part: SwitchPart, n: number): InstancedMesh {
    const sp = this.signalParts;
    const white = this.mats.lacquer("#ffffff");
    const [geometry, material, colour] = (
      {
        lever: [this.leverGeometry, white, "#e6b52c"],
        pin: [this.pinGeometry, white, "#c8442f"],
        base: [sp.base, this.mats.naturalWood, "#ffffff"],
        post: [sp.post, white, "#f6f1e6"],
        cap: [sp.cap, this.mats.magnet, null],
        arm: [sp.arm, white, "#c8442f"],
        stripe: [sp.stripe, white, "#f6f1e6"],
      } as const
    )[part];
    const mesh = new InstancedMesh(geometry, material, n);
    if (colour) {
      const c = new Color(colour);
      for (let i = 0; i < n; i++) mesh.setColorAt(i, c);
    }
    // (As their own meshes were: casting shadows, not taking them.)
    mesh.castShadow = true;
    still(mesh);
    mesh.raycast = () => {};
    mesh.userData.kind = "switch-parts";
    return mesh;
  }

  /**
   * Hide a piece while a stand-in animates in its place, and show it again when that's done. Counted, so two
   * overlapping animations (rotate twice quickly) keep it hidden until both finish. Re-syncs on change.
   */
  setHidden(id: number, hidden: boolean): void {
    const n = (this.hidden.get(id) ?? 0) + (hidden ? 1 : -1);
    if (n > 0) this.hidden.set(id, n);
    else this.hidden.delete(id);
    if ((n > 0) !== (n - (hidden ? 1 : -1) > 0)) {
      this.sync();
      this.onHidden?.();
    }
  }

  /** Is this piece hidden for now (a stand-in animating in its place)? */
  isHidden(id: number): boolean {
    return this.hidden.has(id);
  }

  /** Called when a piece is hidden or shown again (what's drawn with pieces follows: the kits' models). */
  onHidden: (() => void) | null = null;

  /**
   * Redraw pieces where they now are, their instances only (a run of track being pulled along: called on pointer
   * moves, so no rebuild). Pieces not drawn (lifted, hidden) are skipped.
   */
  moveInstances(ids: Iterable<number>): void {
    const m = new Matrix4();
    const moved = new Set(ids);
    this.placeEndBoards(moved);
    // (Their tiles drawn unmerged till the next sync: a merged mesh has no instances to move.)
    for (const entry of this.meshes.values()) if (!this.tiles.get(entry.tile)?.split && entry.ids.some((id) => moved.has(id))) this.splitTile(entry.tile);
    for (const id of moved) {
      const p = this.layout.getPiece(id);
      if (!p) continue;
      for (const entry of [...this.meshes.values(), ...this.casterMeshes.values(), ...(this.bufferMesh ? [this.bufferMesh] : [])]) {
        const i = entry.ids.indexOf(id);
        if (i === -1) continue;
        entry.mesh.setMatrixAt(i, pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, m));
        entry.mesh.instanceMatrix.needsUpdate = true;
        entry.mesh.computeBoundingSphere();
      }
    }
    this.placePegs(moved);
    // Switches pulled along: their levers, signals and chevrons come too.
    for (const id of moved) {
      const s = this.shown.get(id);
      const p = this.layout.getPiece(id);
      if (!s || !p) continue;
      pieceMatrix(p.pose.x, p.y, p.pose.z, p.pose.heading, s.piece);
      this.poseLever(id);
      this.placeArrows(id);
    }
    this.drawSwitchParts();
    this.syncOutline();
  }

  /**
   * Refresh only the switches (after one flips, or is pinned): levers, signal arms, pin pegs and the chevrons. Those
   * `swing` says (a lever tapped, or thrown by a train in view) swing over and slide their chevrons across rather than
   * jump; the flourish that runs them is returned the first time (run it with the game's others till it ends), else
   * null (none started, or one already running takes them).
   */
  syncSwitches(swing?: (pieceId: number) => boolean): Flourish | null {
    this.syncLevers(swing);
    if (this.swings.size === 0 || this.swingFlourish) return null;
    const f: Flourish = {
      update: (dt) => this.stepSwings(dt),
      dispose: () => {
        this.endSwings();
        if (this.swingFlourish === f) this.swingFlourish = null;
      },
    };
    this.swingFlourish = f;
    return f;
  }

  /** The pieces outlined now (see `setHighlights`). */
  get highlightedIds(): readonly number[] {
    return this.highlighted;
  }

  setHighlight(pieceId: number): void {
    this.setHighlights(pieceId === -1 ? [] : [pieceId], "select", false);
  }

  /** Outline these pieces (`tint`: and tint them: picked several), in a tone: selected, about to join track (`snap`), or can't go (`blocked`). */
  setHighlights(ids: Iterable<number>, tone: OutlineTone = "select", tint = true): void {
    const list = [...ids];
    const same = list.length === this.highlighted.length && list.every((id, i) => id === this.highlighted[i]);
    if (same && tone === this.tone && tint === this.tinted) return;
    this.outlineMaterial.color.set(OUTLINE_TONES[tone]);
    this.toneColour.set(PICK_TINTS[tone]);
    // Several picked pieces are tinted too (an outline alone is hard to see from above). In the same tone, only the
    // pieces that came or went are coloured again (a sweep marks pieces one at a time).
    const was = this.highlighted;
    const sameLook = tone === this.tone && tint === this.tinted;
    this.tinted = tint;
    this.tone = tone;
    this.highlighted = list;
    if (sameLook) {
      const before = new Set(was);
      const now = new Set(list);
      this.recolour([...was.filter((id) => !now.has(id)), ...list.filter((id) => !before.has(id))]);
    } else this.recolour(new Set([...was, ...list]));
    if (!same) this.syncOutline();
  }

  /** Map a raycast hit to a piece id, or -1. */
  pieceAt(object: Object3D, instanceId: number | undefined): number {
    if (object.userData.kind === "switch-lever") return object.userData.pieceId as number;
    for (const { mesh, ids } of this.meshes.values()) if (mesh === object && instanceId !== undefined) return ids[instanceId];
    if (this.bufferMesh && this.bufferMesh.mesh === object && instanceId !== undefined) return this.bufferMesh.ids[instanceId];
    if (this.flagMeshes.includes(object as InstancedMesh) && instanceId !== undefined) return this.flagIds[instanceId];
    if (instanceId !== undefined) for (const { mesh, pegs } of this.pegMeshes.values()) if (mesh === object) return this.pegOwners[pegs[instanceId]];
    return -1;
  }

  /** Free this view's GPU buffers (piece geometry is a shared cache and is kept). */
  dispose(): void {
    liveViews.delete(this);
    for (const { mesh } of this.meshes.values()) mesh.dispose();
    this.meshes.clear();
    for (const { mesh } of this.casterMeshes.values()) mesh.dispose();
    this.casterMeshes.clear();
    for (const tile of this.tiles.values()) this.freeTile(tile);
    this.tiles.clear();
    for (const mesh of this.partMeshes.values()) mesh.dispose();
    this.partMeshes.clear();
    this.bufferMesh?.mesh.dispose();
    this.bufferMesh = null;
    // (The turnback flags' meshes and their pole and pennant: left, a box and a cylinder stayed on the GPU a game
    // switched from a map with turnbacks.)
    for (const f of this.flagMeshes) f.dispose();
    this.flagMeshes = [];
    this.flagParts.pole.dispose();
    this.flagParts.flag.dispose();
    for (const { mesh } of this.pegMeshes.values()) mesh.dispose();
    this.pegMeshes.clear();
    this.leverGeometry.dispose();
    // (Its own parts for signals and end boards: left, they stayed on the GPU a game switched.)
    for (const mesh of this.endBoards) mesh.dispose();
    this.endBoards = [];
    for (const g of Object.values(this.endParts)) g.dispose();
    for (const g of Object.values(this.signalParts)) g.dispose();
    this.arrowMesh?.dispose();
    this.arrowMesh = null;
    for (const g of this.arrowGeometries) g.dispose();
    this.arrowMaterial.dispose();
    this.pinGeometry.dispose();
    this.outlineMaterial.dispose();
  }

  /**
   * Build every piece type's geometry in background workers, several at once (call during loading, before
   * `prebuild`, which then finds them ready). Resolves when all are in, or straight away where workers can't run.
   */
  /**
   * Start carving every kind of piece in background workers, largest first, then the taller arches; pieces saved
   * from an earlier visit to this build aren't carved again. Resolves once they're under way: `whenBuilt` waits for
   * (and hurries) the ones wanted now.
   */
  static carveInBackground(types: readonly PieceTypeId[]): Promise<void> {
    return carveInBackground(types);
  }

  /** Resolves once this kind of piece is carved (not a stand-in): for pictures of it. */
  static whenBuilt(type: PieceTypeId): Promise<void> {
    return whenBuilt(type);
  }

  /** Make sure these kinds of piece (both ways round) are ready, or waiting for their turn with a stand-in shown. */
  static prebuild(types: readonly PieceTypeId[]): void {
    prebuildPieces(types);
  }
}

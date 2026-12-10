import {
  BufferAttribute,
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
  MultiplyBlending,
  Object3D,
  SphereGeometry,
  type Frustum,
  type Material,
  GreaterDepth,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { canStandOnArches, connectorRef, createSample, flipSwapsEnds, getPieceDef, isBridge, indexOfRef, isJoin, kitOf, leverCount, wayAt, pathLength, pieceOfRef, RISER_HEIGHT, samplePath, TRACK_THICKNESS, TRACK_WIDTH, type Layout, type PathDef, type PieceDef, type PieceTypeId, type PlacedPiece } from "../track";
import { lerpAngle } from "../game/camera-director";
import { easeOutBack, easeOutCubic } from "../lib/tween";
import type { Flourish } from "./flourishes";
import { MAX_BRIDGE_LEVELS, PLOT_DEPTH, PLOT_WIDTH } from "../landscape";
import type { Materials } from "./materials";
import { rng } from "./textures";
import { SHADOW_PROXY_LAYER } from "./dressing/blocks";
import { BUFFER_EXTRA, buildBufferBlockGeometry, buildPieceFar, buildPieceShadowCaster, hasFarVersion, buildPieceStandIn, pegTongue, buildScaffold, compactPiece, pegMatrix, SLOT_CUT, withPegs } from "./track-geometry";
import type { PieceJob, PieceResult } from "./piece-worker";
import pieceWorkerUrl from "./piece-worker.ts?worker-chunk";
import { loadCached, saveCached } from "./piece-cache";
import { drainQueue } from "./worker-queue";
import { mergedMesh, mergeInstances, type MergePart } from "./track-merge";
import { gpuOnlyGeometry } from "./gpu-only";
import { still, stillRoot, stillTree } from "./still";
import { nonIndexed } from "./non-indexed";
import { carverNow, loadCarver, whenCarver } from "./carver";

const geometryCache = new Map<string, BufferGeometry>();
const scratch = new Matrix4();
const scratch2 = new Matrix4();
/** Selection outline colours: selected, about to join track, can't go there. */
export const OUTLINE_TONES = { select: "#ffe489", snap: "#86ec7a", blocked: "#ff7461" } as const;
export type OutlineTone = keyof typeof OUTLINE_TONES;
/** Picked pieces' tint (multiplies the wood): golden, green when they'll join track, red when they can't go there. */
const PICK_TINTS: Record<OutlineTone, string> = { select: "#ffd36b", snap: "#9be38a", blocked: "#ff8f7d" };

/** The one peg shape, shared by every TrackView. */

const bufferBlockCache = new Map<string, BufferGeometry | null>();
/** A piece worker that hasn't answered in this long (ms) is given up, and what it had left is carved here. */
const WORKER_PATIENCE_MS = 20_000;
/** Pieces carved here (no worker any more) go one at a time, this far apart (ms): a frame or so for everything else. */
const LOCAL_CARVE_GAP_MS = 20;

/**
 * Track pieces are carved (CSG) in background workers: those the opening map needs while loading, the rest (every
 * kind, then the taller arches bridges and raised ramps stand on) after the title's up. A piece wanted before its turn
 * goes to the front of the queue and is drawn meanwhile as a stand-in (its plain body, or its lowest arches); when
 * the real one comes, `onPiecesBuilt` listeners swap it in. If a worker gives up (fails, or goes silent), what's left
 * is carved here, one a frame, stand-ins still shown till each is done. Where no worker can run at all, pieces are
 * carved when first wanted, as before.
 */
const carving = {
  /** Background carving under way (from loading on): pieces not carved yet get stand-ins. */
  started: false,
  /** No worker to be had: carve when wanted. */
  broken: typeof Worker === "undefined",
  queue: [] as PieceJob[],
  running: 0,
  /** Workers gave up: carve here, one a frame. */
  local: false,
  localQueue: [] as PieceJob[],
  localScheduled: false,
  /** Carving here waits for the carver to load (`carver.ts`). */
  awaitingCarver: false,
  /** Shown as stand-ins, or waited for (`whenBuilt`): keys as in the geometry cache. */
  wanted: new Map<string, (() => void)[]>(),
  /**
   * Join pieces carved in workers too (`whenBuilt`: those a loading map has, and tray pictures'), and kept with the
   * rest for the next visit. Other joins are carved here when first used.
   */
  joins: new Set<PieceTypeId>(),
  /** Kinds of piece moved up the queue (with their other heights). */
  hurried: new Set<PieceTypeId>(),
  /**
   * Carved in workers this visit (with those loaded from the last), kept for the next: their keys (their geometry is
   * the cache's: `savePieces`). Results themselves were kept here before, a second hold on arrays the cache had already.
   */
  saved: new Set<string>(),
  listeners: new Set<() => void>(),
  notifyScheduled: false,
};
const standIns = new Map<string, BufferGeometry>();

/**
 * Pieces shown as stand-ins (or waited for) not carved yet, or carved and their swap still to come (it's a timer away):
 * their swap will ask for a frame (see `Game.settled`).
 */
export const piecesWanted = (): boolean => carving.wanted.size > 0 || carving.notifyScheduled;

/** Call `f` whenever pieces shown as stand-ins have been carved (to swap them in). */
export function onPiecesBuilt(f: () => void): () => void {
  carving.listeners.add(f);
  return () => carving.listeners.delete(f);
}

/** The arch heights every piece of this kind has from the start (a bridge's one level; none for a ramp). */
const baseLevels = (type: PieceTypeId) => (isBridge(type) ? 1 : 0);
/**
 * Kinds carved in the background from loading on (join pieces, dozens of sizes, aren't queued: only those wanted,
 * `carving.joins`). A player's late map had 15 kinds of join, carved on the main thread at every load: 14 s of a
 * 68 s reload at 4× CPU.
 */
const carvedInBackground = (type: PieceTypeId) => !isJoin(type) && !modelRails(type);
/** Carved by a worker when wanted (a stand-in meanwhile), not here. */
const carvedByWorker = (type: PieceTypeId) => carvedInBackground(type) || carving.joins.has(type);

/**
 * A kit whose model draws its own rails (a turntable's deck, `KitDef.rails`): its track is only picked, never drawn, so
 * it's a plain body (no carving) drawn with an invisible material.
 */
const modelRails = (type: PieceTypeId) => kitOf(type)?.rails === "model";

/** The job that carves this piece (a mirrored piece is made here from the plain one; a flip that swaps ends is carved). */
function jobFor(type: PieceTypeId, flipped: boolean, levels: number, floors: readonly number[] | null = null, swappedEnds = 0, openEnds = 0): PieceJob {
  const job: PieceJob = flipped && getPieceDef(type, true) !== getPieceDef(type, false) && flipSwapsEnds(type) ? { type, levels, flipped: true } : { type, levels };
  if (floors) job.floors = floors;
  if (swappedEnds) job.swappedEnds = swappedEnds;
  if (openEnds) job.openEnds = openEnds;
  return job;
}

/** A key's part for end piers left out (`openEnds`; none where both stand). */
const openKey = (openEnds: number | undefined): string => (openEnds ? `^${openEnds}` : "");

/** A key's part for arch floors (none where every opening reaches all the way down). */
const floorsKey = (floors: readonly number[] | null | undefined): string => (floors ? `/${floors.join(",")}` : "");

/** What's carved for the next visit (`carving.saved`), from the cache: the base pieces and the taller arches apart. */
function savePieces(): void {
  const pieces: PieceResult[] = [];
  const arches: PieceResult[] = [];
  for (const key of carving.saved) {
    const g = geometryCache.get(key);
    if (!g) {
      carving.saved.delete(key);
      continue;
    }
    const job = jobOfKey(key);
    (job.levels > baseLevels(job.type) ? arches : pieces).push(resultOf(job, g));
  }
  void saveCached("pieces", __BUILD_ID__, pieces);
  void saveCached("arches", __BUILD_ID__, arches);
}

/** A carved piece as a worker sends it (`geometryOf` back), sharing its arrays. */
function resultOf(job: PieceJob, g: BufferGeometry): PieceResult {
  const attributes = Object.entries(g.attributes).map(([name, a]) => ({ name, array: a.array as Float32Array, itemSize: a.itemSize }));
  const groups = g.groups.map((gr) => ({ start: gr.start, count: gr.count, materialIndex: gr.materialIndex ?? 0 }));
  return { ...job, flipped: !!job.flipped, attributes, index: (g.index?.array as Uint16Array | Uint32Array | undefined) ?? null, groups };
}

/** Into the cache; a piece made for one placement (`isVariant`) counted among the few kept. */
function cache(key: string, g: BufferGeometry): void {
  geometryCache.set(key, g);
  if (isVariant(key)) usedVariant(key);
}

/**
 * Live views (the game's): what they draw isn't let go (`trimVariants`). A piece's geometry is drawn by its tile's
 * instanced mesh as it is, from the cache.
 */
const liveViews = new Set<TrackView>();

/**
 * Pieces made for one placement: arches over a hill's edge (`floors`), ends swapped, end piers left out. Unlike the
 * kinds of piece (a few hundred at most, carved ahead for the tray), there's no end to them over a game's edits, nor
 * across games: the most recently used are kept, and those no view draws let go beyond that. Oldest use first.
 */
const variants = new Set<string>();
const MAX_VARIANTS = 24;
const isVariant = (key: string): boolean => /[/~^]/.test(key);

function usedVariant(key: string): void {
  variants.delete(key);
  variants.add(key);
}

/**
 * Let go of the least recently used variants, down to `keep`: at the end of a view's sync (`MAX_VARIANTS`), when what
 * its pieces are drawn from is whole, never one it does, nor one with a pegged copy (a held piece may be drawing it:
 * drawn-only, it couldn't be uploaded again); between games (`all`), every one but those. (Trimmed as each was used, a sync
 * part-way through let go of pieces it hadn't come to yet, and they were carved again, over and over: a full shadow
 * pass every frame on a map with more than `MAX_VARIANTS` of them, e2e:shadow-pan.)
 */
function trimVariants(keep: number, all = false): void {
  if (variants.size <= keep) return;
  const drawn = (g: BufferGeometry) => peggedCache.has(g) || [...liveViews].some((v) => v.draws(g));
  for (const key of [...variants]) {
    if (variants.size <= keep) return;
    const g = geometryCache.get(key);
    // (Nor, ever, one with a pegged copy: see `trimCaches`.)
    if (g && (peggedCache.has(g) || (!all && drawn(g)))) continue;
    variants.delete(key);
    if (!g) continue;
    geometryCache.delete(key);
    carving.saved.delete(key);
    g.dispose();
  }
}

/** Carved (by a worker, or here): into the cache, anyone waiting told (swaps batched to once a tick). */
function built(key: string, g: BufferGeometry): void {
  if (!geometryCache.has(key)) cache(key, g);
  const waiting = carving.wanted.get(key);
  if (!waiting) return;
  carving.wanted.delete(key);
  for (const f of waiting) f();
  if (carving.notifyScheduled) return;
  carving.notifyScheduled = true;
  setTimeout(() => {
    carving.notifyScheduled = false;
    for (const f of carving.listeners) f();
  }, 0);
}

function startWorkers(count: number): void {
  for (let i = 0; i < count && !carving.local && carving.queue.length > 0; i++) {
    let worker: Worker;
    try {
      worker = new Worker(pieceWorkerUrl, { type: "module" });
    } catch {
      // No module workers here after all.
      if (carving.running === 0) goLocal();
      return;
    }
    carving.running++;
    void drainQueue<PieceJob, PieceResult>(
      worker,
      carving.queue,
      (r) => {
        const key = resultKey(r);
        if (!geometryCache.has(key)) built(key, geometryOf(r));
        carving.saved.add(key);
      },
      WORKER_PATIENCE_MS,
      // Carved here meanwhile: not needed.
      (job) => geometryCache.has(resultKey(job)),
    ).then((finished) => {
      carving.running--;
      // Given up: the rest (and the job it had) is carved here.
      if (!finished) goLocal();
      if (carving.running > 0) return;
      // All done: anything still waited for (a job lost with a worker) is carved here; what was made is kept.
      for (const key of carving.wanted.keys()) if (!geometryCache.has(key)) localJob(jobOfKey(key), false);
      if (!carving.local) savePieces();
    });
  }
}

/** Carve here from now on, one a frame: the queue moves over, what's waited for first. */
function goLocal(): void {
  carving.local = true;
  const queue = carving.queue.splice(0);
  for (const j of queue) if (carving.wanted.has(resultKey(j))) localJob(j, false);
  for (const j of queue) if (!carving.wanted.has(resultKey(j))) localJob(j, false);
  for (const key of carving.wanted.keys()) if (!geometryCache.has(key)) localJob(jobOfKey(key), false);
}

function localJob(job: PieceJob, first: boolean): void {
  const key = resultKey(job);
  const q = carving.localQueue;
  const at = q.findIndex((j) => resultKey(j) === key);
  if (at >= 0 && !first) return;
  if (at >= 0) q.splice(at, 1);
  if (first) q.unshift(job);
  else q.push(job);
  carveSoon();
}

function carveSoon(): void {
  if (carving.localScheduled || carving.localQueue.length === 0) return;
  if (!carverNow()) {
    // (Not in the first download: carved once it's in.)
    if (carving.awaitingCarver) return;
    carving.awaitingCarver = true;
    // (Its code couldn't be fetched: stand-ins stay, and the next carve asks again. What waits on a piece, the
    // loading screen most of all, goes on with its stand-in rather than waiting for good.)
    void loadCarver().then(() => {
      if (carverNow()) return;
      carving.awaitingCarver = false;
      for (const waiting of carving.wanted.values()) for (const f of waiting.splice(0)) f();
    });
    whenCarver(() => {
      carving.awaitingCarver = false;
      carveSoon();
    });
    return;
  }
  carving.localScheduled = true;
  setTimeout(() => {
    carving.localScheduled = false;
    let job = carving.localQueue.shift();
    // (One carved meanwhile, by another way: anyone still waiting for it is told, as if carved here.)
    while (job && geometryCache.has(resultKey(job))) {
      built(resultKey(job), geometryCache.get(resultKey(job))!);
      job = carving.localQueue.shift();
    }
    if (job) built(resultKey(job), compactPiece(carverNow()!.buildPieceGeometry(getPieceDef(job.type, !!job.flipped), job.levels, job.floors ?? null, job.swappedEnds, job.openEnds)));
    carveSoon();
  }, LOCAL_CARVE_GAP_MS);
}

const jobOfKey = (key: string): PieceJob => {
  const [type, side, whole] = key.split(":");
  const [rest, open] = whole.split("^");
  const [profile, swap] = rest.split("~");
  const [levels, floors] = profile.split("/");
  const job: PieceJob = side === "f" ? { type: type as PieceTypeId, levels: Number(levels), flipped: true } : { type: type as PieceTypeId, levels: Number(levels) };
  if (floors) job.floors = floors.split(",").map(Number);
  if (swap) job.swappedEnds = Number(swap);
  if (open) job.openEnds = Number(open);
  return job;
};

/** Wanted now: first in line (with that kind's other heights after it, nearest first, in case it's lifted). */
function hurry(job: PieceJob, then?: () => void): void {
  const key = resultKey(job);
  const waiting = carving.wanted.get(key) ?? [];
  if (then) waiting.push(then);
  carving.wanted.set(key, waiting);
  if (carving.local) return localJob(job, true);
  const q = carving.queue;
  if (!carving.hurried.has(job.type)) {
    carving.hurried.add(job.type);
    q.sort((a, b) => Number(b.type === job.type) - Number(a.type === job.type) || (a.type === job.type ? Math.abs(a.levels - job.levels) - Math.abs(b.levels - job.levels) : 0));
  }
  const at = q.findIndex((j) => resultKey(j) === key);
  if (at !== 0) q.unshift(at > 0 ? q.splice(at, 1)[0] : job);
  if (carving.running === 0) startWorkers(1);
}

/**
 * Drawn while a piece is carved: its lowest arches if those are ready, else its plain body; standing on wooden
 * scaffolding where it's lifted higher than that reaches.
 */
function standIn(type: PieceTypeId, levels: number, def: PieceDef): BufferGeometry {
  const side = def === getPieceDef(type, false) ? "n" : "f";
  const lowest = geometryCache.get(`${type}:${side}:${baseLevels(type)}`);
  const plainKey = `${type}:${side}`;
  let plain = standIns.get(plainKey);
  if (!lowest && !plain) standIns.set(plainKey, (plain = buildPieceStandIn(def)));
  const shown = lowest ?? plain!;
  if (levels <= baseLevels(type)) return shown;
  // Scaffolding from the ground up to where what's shown stops (the lowest arches' feet, or the deck).
  const key = `${type}:${side}:${levels}:${lowest ? "arches" : "plain"}`;
  let g = standIns.get(key);
  if (!g) standIns.set(key, (g = onScaffolding(shown, def, -levels * RISER_HEIGHT, lowest ? -baseLevels(type) * RISER_HEIGHT : 0)));
  return g;
}

/** `shown` with scaffolding under it, from `bottom` to `top`, in the darker wood. */
function onScaffolding(shown: BufferGeometry, def: PieceDef, bottom: number, top: number): BufferGeometry {
  const built = buildScaffold(def, bottom, top);
  if (!built) return shown;
  const scaffold = shown.index ? built : nonIndexed(built);
  const merged = mergeGeometries([shown, scaffold]);
  if (!merged) return shown;
  merged.clearGroups();
  for (const gr of shown.groups) merged.addGroup(gr.start, gr.count, gr.materialIndex);
  const count = (g: BufferGeometry) => (g.index ? g.index.count : g.attributes.position.count);
  merged.addGroup(count(shown), count(scaffold), SLOT_CUT);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Lone pieces' geometry with their own pegs on, by the carved geometry (or stand-in) they were made from. Each is a
 * whole copy of its piece, and the tray's pictures ask for every kind once: 7 MB of arrays on a phone, kept for good.
 * They're drawn (a held piece, one settling, the tray's pictures) and their bounds read, so drawn-only but for
 * positions and index (`gpuOnly`, `pickable`: on a phone their normals and uvs go once uploaded). Never freed: one
 * drawn can't be uploaded again, and a mesh drawing it may outlive the game it was made in (freed between games, the
 * held piece's warm-up drew nothing after: e2e:saves). One a kind of piece. (Kept to the few used last instead, a held
 * piece's was made again on a tray drag's first move: 57 ms at 4× CPU.)
 */
const peggedCache = new Map<BufferGeometry, BufferGeometry>();

/**
 * A lone piece's geometry, as it comes, with a peg in each of its peg ends (a held piece, a piece settling, the tray's
 * picture); `levels` is how many riser heights a bridge's arches reach below its deck, and `floors` how far down each
 * arch's opening reaches where that's less (a bridge over a hill's edge: see `archFloors`). Track in a layout is drawn
 * from `carvedGeometry`, with TrackView putting in the pegs where it's joined.
 */
export function pieceGeometry(type: PieceTypeId, flipped: boolean, levels = 0, floors: readonly number[] | null = null): BufferGeometry {
  const carved = carvedGeometry(type, flipped, levels, floors);
  let g = peggedCache.get(carved);
  if (!g) {
    peggedCache.set(carved, (g = withPegs(carved, getPieceDef(type, flipped))));
    // (Without pegs to add, it's the carved piece itself: the cache's, not to be freed. Positions and index kept: a
    // held piece's bounds are read, and may be measured again.)
    if (g !== carved) gpuOnlyGeometry(g, { pickable: true });
  }
  return g;
}

/** The board with sockets only at its receiving ends (or its stand-in while carved). */
function carvedGeometry(type: PieceTypeId, flipped: boolean, levels = 0, floors: readonly number[] | null = null, swappedEnds = 0, openEnds = 0): BufferGeometry {
  const def = getPieceDef(type, flipped);
  const plain = def === getPieceDef(type, false);
  const key = `${type}:${plain ? "n" : "f"}:${levels}${floorsKey(floors)}${swappedEnds ? "~" + swappedEnds : ""}${openKey(openEnds)}`;
  let g = geometryCache.get(key);
  if (g && isVariant(key)) usedVariant(key);
  if (!g && modelRails(type)) cache(key, (g = buildPieceStandIn(def)));
  if (!g && carving.started && !carving.broken && carvedByWorker(type)) {
    // Not carved yet: next in line, and a stand-in meanwhile. (A mirrored piece is made here once the plain one's in.)
    const job = jobFor(type, flipped, levels, floors, swappedEnds, openEnds);
    if (!geometryCache.has(resultKey(job))) {
      hurry(job);
      // Arches over a hill's edge, or an end pier left out: the bridge as it comes meanwhile (or its own stand-in).
      return floors || openEnds ? carvedGeometry(type, flipped, levels) : standIn(type, levels, def);
    }
  }
  if (!g) {
    const carver = carverNow();
    if (!carver) {
      // Carved here (a join piece, or no workers), but the carver isn't in yet (it's not in the first download): a
      // stand-in meanwhile, swapped when it's carved (`onPiecesBuilt`), as a worker's piece is.
      const job = jobFor(type, flipped, levels, floors, swappedEnds, openEnds);
      if (!carving.wanted.has(resultKey(job))) carving.wanted.set(resultKey(job), []);
      localJob(job, false);
      return floors || openEnds ? carvedGeometry(type, flipped, levels) : standIn(type, levels, def);
    }
    // A mirrored piece is its plain shape reflected across its centre line: no need to carve it again.
    // A piece whose flip swaps its ends' peg and hole is carved as it is.
    g = plain || flipSwapsEnds(type) ? compactPiece(carver.buildPieceGeometry(def, levels, floors, swappedEnds, openEnds)) : mirrored(carvedGeometry(type, false, levels, floors, swappedEnds, openEnds));
    cache(key, g);
    // Its stand-in was shown before the carver was in: swapped now, and no longer waited for (`piecesWanted`).
    if (carving.wanted.has(key)) built(key, g);
  }
  return g;
}

/** A copy of a piece's geometry reflected in z (across its centre line), its faces turned to keep facing out. */
function mirrored(source: BufferGeometry): BufferGeometry {
  const g = source.clone();
  g.applyMatrix4(new Matrix4().makeScale(1, 1, -1));
  // Reflection reverses each triangle's winding: swap two corners back.
  if (g.index) {
    const idx = g.index.array;
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.index.needsUpdate = true;
  } else {
    for (const attr of Object.values(g.attributes)) {
      const a = attr.array;
      const n = attr.itemSize;
      for (let i = 0; i < attr.count; i += 3) {
        for (let k = 0; k < n; k++) {
          const t = a[(i + 1) * n + k];
          a[(i + 1) * n + k] = a[(i + 2) * n + k];
          a[(i + 2) * n + k] = t;
        }
      }
      attr.needsUpdate = true;
    }
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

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
 * The set route's burned-in chevrons: this many along it, pointing away from the end it's set from. They lie where the
 * route has parted from the switch's other track (`switchArrowPoses`); these fractions of its length are the fallback.
 */
export const SWITCH_ARROW_AT = [0.42, 0.62, 0.82] as const;
/**
 * A chevron's size (mm) for placing it, at its own size: half its length and width; and the room kept round it (what
 * the old painted chevrons' rims took: the burns keep their places), most of which its singed edge fills.
 */
const ARROW = { half: 4.4, wide: 6, margin: 1.4 } as const;
/** The chevrons' scales further out (see `arrowScaleFor`): the bigger one is as long as the track is wide. */
export const ARROW_FAR_SCALES = [1.6, 2.6] as const;
/**
 * The wood (mm) left between neighbouring chevrons drawn bigger, singes and all: a couple of pixels where they're drawn
 * smallest on screen (QA on switch-burned-2: at about 2800 mm the gaps were 1–2 px).
 */
export const BURN_GAP = 2.4;
/** A burn's shape (mm): half its length and width, its arms' thickness square across them, and its singe's width. */
interface BurnSize {
  half: number;
  wide: number;
  arm: number;
  singe: number;
}
/**
 * A burn's shape at each size it's drawn (`arrowScaleFor`): its own, close to; further out, bigger, but no wider than
 * the wood between the grooves (10 mm either side of the middle), singe and all. Burned across a groove, its dark arms
 * ran into the groove's dark line and the row read as a zigzag; kept between them, it's a sharp ">" the grooves frame.
 * Its arms are shallower than its row's chevrons are apart, by `BURN_GAP` of wood (`clearSpan`), so they never burn
 * over each other: at the middle size, short, to fit three in where the routes part; at the biggest, longest, its rows
 * at least 28 mm apart and its tip short of the next one's back, its arms thin enough that its notch stays open (QA on
 * switch-burned-2: at 6 mm it filled in and read as a solid "▶").
 */
export const BURN_SIZES: readonly BurnSize[] = [
  { half: ARROW.half, wide: ARROW.wide, arm: 2.4, singe: 0.8 },
  { half: 5.4, wide: 8.2, arm: 2.5, singe: 0.4 },
  { half: 10.8, wide: 8.6, arm: 5.0, singe: 0.7 },
];
/**
 * How far (mm) a chevron's middle stands from the centre line of any other track through the switch: clear of that
 * track's groove (its far edge 16 mm out) by the chevron's half-width with its margin (7.4), and a little more.
 */
export const SWITCH_ARROW_CLEAR = 24;
/**
 * Chevron burns: what each multiplies the wood under it by (the wood's own grain, light and shadow show through). Close
 * to, a scorched brown light enough that the grain reads through it (QA on switch-burned: at #4a2a14 the wood went near
 * black, its grain lost). Drawn bigger further out, the same brown: a deeper char stood off the birch better (QA on
 * switch-burned-3) but read as stark black glyphs, which the owner didn't like; their size carries them now. A pinned
 * switch's is a red brand at every size, strongly red, told apart by hue.
 */
export const SWITCH_ARROW_BURN = "#7a5340";
// (Drawn bigger further out, the same scorched brown: the near-black char, #4a2a14, read as black "^ v" glyphs from
// the usual high camera, not burns in the wood (owner, 2026-11-04: "I don't like the switch direction style at this
// zoom level").)
export const SWITCH_ARROW_BURN_FAR = SWITCH_ARROW_BURN;
export const SWITCH_ARROW_PINNED = "#ff2a0c";
const arrowBurn = new Color(SWITCH_ARROW_BURN);
const arrowBurnFar = new Color(SWITCH_ARROW_BURN_FAR);
const arrowPinned = new Color(SWITCH_ARROW_PINNED);
/** How long a lever takes to swing over (and the chevrons to slide across), s. */
export const SWITCH_SWING_S = 0.12;
/** The burns lie this far (mm) above the track's top, pulled forward in depth too: in the wood, not on it. */
const ARROW_LIFT = 0.05;

/**
 * A chevron burned into the track, pointing along +x, flat and facing up: its charred core (4 triangles), and round it
 * a singe fading out to nothing (12), as vertex colours with alpha for a multiplying blend (`burnMaterial`).
 */
/**
 * A burn's outline, pointing along +x (piece-local x, z, mm): its charred core's (outer tip, a back corner, the inner
 * edge, the other back corner) and its singe's outer edge round it, corner for corner.
 */
export function burnOutline(size: BurnSize): { core: number[][]; singe: number[][] } {
  const { half: a, wide: w, arm, singe } = size;
  // The arms' slant off the chevron's axis, and how far in along x and z their inner edges lie (the arms `arm` thick
  // square across them, their back ends cut square to the axis, as a stencilled ">").
  const slant = Math.atan2(w, 2 * a);
  const inX = arm / Math.sin(slant);
  const inZ = arm / Math.cos(slant);
  // The core's outline, in order round it: outer tip, a back corner, the inner edge, the other back corner.
  const ring = [
    [a, 0],
    [-a, w],
    [-a, w - inZ],
    [a - inX, 0],
    [-a, -w + inZ],
    [-a, -w],
  ];
  // The singe's outer edge: each corner pushed out along its mitre (capped at the sharp corners).
  const n = ring.length;
  const area = ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * p[1], 0);
  const out = ring.map((p, i) => {
    const q = ring[(i + n - 1) % n];
    const r = ring[(i + 1) % n];
    // Outward normals of the two edges meeting here.
    const side = area > 0 ? 1 : -1;
    const n1 = norm2(p[1] - q[1], q[0] - p[0], side);
    const n2 = norm2(r[1] - p[1], p[0] - r[0], side);
    const m = norm2(n1[0] + n2[0], n1[1] + n2[1], 1);
    const k = Math.min(2.2, 1 / Math.max(0.2, m[0] * n1[0] + m[1] * n1[1]));
    return [p[0] + m[0] * singe * k, p[1] + m[1] * singe * k];
  });
  return { core: ring, singe: out };
}

/**
 * How deep a burn's arms are along its axis, singe and all (from its singe's tip back to the singe in its notch), and
 * how far it reaches either side of its middle and either way along it: chevrons in a row closer than its depth would
 * burn over each other (a near-black blob, not ">>>": QA on switch-burned).
 */
export function burnExtent(size: BurnSize): { depth: number; reach: number; length: number; slant: number } {
  const { singe } = burnOutline(size);
  return {
    slant: Math.atan2(size.wide, 2 * size.half),
    depth: singe[0][0] - singe[3][0],
    reach: Math.max(...singe.map((p) => Math.abs(p[1]))),
    length: Math.max(...singe.map((p) => Math.abs(p[0]))),
  };
}

function switchArrowGeometry(size: BurnSize = BURN_SIZES[0]): BufferGeometry {
  const { core: ring, singe: out } = burnOutline(size);
  const n = ring.length;
  const tris: [number[], number, number[], number, number[], number][] = [];
  const [tip, right, rightIn, tipIn, leftIn, left] = ring;
  for (const [p, q, r] of [
    [tip, right, rightIn],
    [tip, rightIn, tipIn],
    [tip, tipIn, leftIn],
    [tip, leftIn, left],
  ]) tris.push([p, 1, q, 1, r, 1]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([ring[i], 1, out[i], 0, out[j], 0], [ring[i], 1, out[j], 0, ring[j], 1]);
  }
  const pos: number[] = [];
  const col: number[] = [];
  for (const [p, pa, q, qa, r, ra] of tris) {
    // Wound to face up (+y): flip a triangle whose normal points down.
    const up = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0;
    const vs: [number[], number][] = up ? [[p, pa], [q, qa], [r, ra]] : [[p, pa], [r, ra], [q, qa]];
    // Full strength at the core's edge, nothing at the singe's: the burn's edge is soft, its shape still crisp.
    for (const [v, s] of vs) pos.push(v[0], 0, v[1]), col.push(1, 1, 1, s ? 1 : 0);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(pos.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
  g.setAttribute("color", new BufferAttribute(new Float32Array(col), 4));
  g.computeBoundingSphere();
  return g;
}

/** A 2D vector scaled to length 1, times `side`. */
function norm2(x: number, z: number, side: number): [number, number] {
  const l = Math.hypot(x, z) || 1;
  return [(x / l) * side, (z / l) * side];
}

/**
 * The burns' material: drawn after the wood, multiplying what's there by the instance colour (vertex alpha fading it
 * to nothing at the singe's edge), so the mark is in the wood, grain and shading and all, not a decal on it. Unlit and
 * writing no depth: the cheapest shader there is, one draw for every switch's chevrons.
 */
function burnMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: "#ffffff",
    vertexColors: true,
    transparent: true,
    premultipliedAlpha: true,
    blending: MultiplyBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** The routes a switch can set from end `end`, in the order its state picks them, as `routeFrom` does. */
export function routesFrom(def: PieceDef, end: number): PathDef[] {
  return def.paths.filter((p) => p.from === end || p.to === end);
}

/** The routes a switch sets from its trunk (connector 0). */
export function trunkRoutes(def: PieceDef): PathDef[] {
  return routesFrom(def, 0);
}

/** The route a switch's state sets from end `end` (its trunk by default; null for a piece with no choice there). */
export function setRoute(def: PieceDef, state: number, end = 0): PathDef | null {
  const routes = routesFrom(def, end);
  return routes.length > 1 ? routes[wayAt(def, state, end, routes.length)] : null;
}

/**
 * The ends of a switch whose set route its chevrons show: its trunk; on double track (a crossover), every end with a
 * choice, so each line shows the way it's set (QA N4); a wye, each of its corners (a lever at each, #15); a slip, every
 * end with a choice (each line's way across, or onto its curve).
 */
export function arrowEnds(def: PieceDef): number[] {
  const ends = def.web || def.cornerLevers || def.slip ? def.connectors.map((_, i) => i) : [0];
  return ends.filter((e) => routesFrom(def, e).length > 1);
}

/**
 * The roads a switch's chevrons mark in a state, and from which ends trains are sent along them: each end it shows
 * (`arrowEnds`) sets one road; a road so set is also run from its other end when that end sets it too (a wye's curve
 * with both its corners' levers on it, a crossover set over) or has no choice there, the road being its only one (a
 * switch's road set from the trunk, run back from its branch end; each line of a crossover set straight). A road with
 * two ends here is run both ways. A road no lever sets isn't listed: it shows nothing (a switch's other road, though
 * trains trail along it from its branch end, isn't what the lever says).
 */
export function arrowRoads(def: PieceDef, state: number): { route: PathDef; ends: number[] }[] {
  const out: { route: PathDef; ends: number[] }[] = [];
  for (const end of arrowEnds(def)) {
    const route = setRoute(def, state, end)!;
    const had = out.find((o) => o.route === route);
    if (had) had.ends.push(end);
    else out.push({ route, ends: [end] });
  }
  for (const road of out) {
    const other = road.ends[0] === road.route.from ? road.route.to : road.route.from;
    // (A road ending in the piece, as a buffer's does, has no other end to be run from.)
    if (other !== null && !road.ends.includes(other) && routesFrom(def, other).length === 1) road.ends.push(other);
  }
  return out;
}

/**
 * Every chevron a switch shows in a state, road by road (`arrowRoads`). A road run one way, from one end: a row along
 * it, pointing away from that end (">>>"). A road run both ways: a double-headed mark, the first and last chevron of
 * the row from its first end, each pointing out toward the end it's nearer ("<  >"; the user, #15: a wye's curve set
 * at both corners showed one way only; then: "both directions on the straight too, and for the double-track
 * crossover"). Where the row lies is where the road has parted from the piece's other track (`switchArrowPoses`), so
 * the mark keeps clear of other grooves at every size, as the row does. Never two rows facing each other mid-road, like
 * trains meeting (QA on switch clarity 2).
 */
export function switchArrows(def: PieceDef, state: number, scale = 1): { x: number; z: number; heading: number }[] {
  return arrowRoads(def, state).flatMap(({ route, ends }) => {
    const row = switchArrowPoses(route, def, ends[0], scale);
    if (ends.length > 1) {
      const first = row[0];
      return [{ ...first, heading: first.heading + Math.PI }, row[row.length - 1]];
    }
    return row;
  });
}

/**
 * How big the chevrons are drawn for a camera this far off (mm): their own size close to, and up to the track's width
 * from the usual high camera (QA N1: at the default zoom a chevron was a pixel or two, whatever its colour). At each
 * size they lie where the route has parted far enough from the other track for them to clear its groove; where it never
 * does at that size (the biggest, on a short switch), at fixed fractions of the route: from up there grooves don't show.
 * `was` is the scale drawn now, for a margin either side of each step (no flip-flopping while hovering at one).
 */
export function arrowScaleFor(distance: number, was = 1): number {
  const step = (at: number, k: number) => distance > (was >= k ? at - 200 : at);
  return step(2800, ARROW_FAR_SCALES[1]) ? ARROW_FAR_SCALES[1] : step(1800, ARROW_FAR_SCALES[0]) ? ARROW_FAR_SCALES[0] : 1;
}

/**
 * Where a route's chevrons lie on its piece (piece-local x, z and heading, pointing away from end `end`), along the
 * stretch where it's parted from the piece's other track far enough for chevrons drawn `scale` times their size.
 */
export function switchArrowPoses(route: PathDef, def?: PieceDef, end = 0, scale = 1): { x: number; z: number; heading: number }[] {
  const len = pathLength(route.geom);
  const back = route.to === end && route.from !== end;
  const s = createSample();
  /** The pose `d` mm from the end along the route. */
  const at = (d: number) => {
    samplePath(route.geom, back ? len - d : d, s);
    return { x: s.x, z: s.z, heading: back ? s.heading + Math.PI : s.heading };
  };
  const span = def ? clearSpan(route, def, back, scale) : null;
  if (!span) return SWITCH_ARROW_AT.map((f) => at(len * f));
  const [a, b] = span;
  const n = SWITCH_ARROW_AT.length;
  return SWITCH_ARROW_AT.map((_, i) => at(a + ((b - a) * i) / (n - 1)));
}

/** How far (mm) short of a socket end a row of chevrons stops: past its keyhole (`PEG_NECK_LENGTH` + `PEG_HEAD_RADIUS` × 2, and a little). */
const SOCKET_END_MARGIN = 24;
const clearSpans = new WeakMap<PathDef, Map<string, [number, number] | null>>();
/** How far a route is from the piece's other tracks, every `SPAN_STEP` mm along it (each way along it): see `clearSpan`. */
const clearances = new WeakMap<PathDef, Map<boolean, Float64Array>>();
const SPAN_STEP = 2;
let clearanceWork = 0;
/** How many times a route's clearances have been worked out (`clearanceAlong`): for tests, which hold it to once a route and way. */
export const clearancesWorkedOut = (): number => clearanceWork;
/** The most clearance (mm) a row of chevrons asks for, at their biggest size (see `clearSpan`), and a little more. */
const SPAN_REACH = Math.ceil(SWITCH_ARROW_CLEAR - (ARROW.wide + ARROW.margin) + (ARROW.wide + ARROW.margin) * Math.max(...ARROW_FAR_SCALES)) + 1;

/**
 * How far (mm) a route stands from every other track through its piece at each step along it (from its `to` end if
 * `back`): worked out once for each route and way along it, whatever size its chevrons are drawn at, so a step in the
 * zoom only scans it (QA, sc3: the first step to a new size took up to 7 ms).
 */
function clearanceAlong(route: PathDef, def: PieceDef, back: boolean): Float64Array {
  let cached = clearances.get(route);
  if (!cached) clearances.set(route, (cached = new Map()));
  const had = cached.get(back);
  if (had) return had;
  clearanceWork++;
  const len = pathLength(route.geom);
  // The other tracks' points, in squares as big as the most clearance any size asks: only the 3 × 3 round a spot can
  // be near enough to matter (anything further is as good as clear, and recorded as the square's size).
  const G = SPAN_REACH;
  const squares = new Map<number, number[]>();
  const q = createSample();
  for (const p of def.paths) {
    if (p === route) continue;
    const l = pathLength(p.geom);
    for (let d = 0; d <= l; d += SPAN_STEP) {
      samplePath(p.geom, d, q);
      const key = Math.floor(q.x / G) * 4096 + Math.floor(q.z / G);
      let pts = squares.get(key);
      if (!pts) squares.set(key, (pts = []));
      pts.push(q.x, q.z);
    }
  }
  const s = createSample();
  const out = new Float64Array(Math.floor(len / SPAN_STEP) + 1);
  for (let k = 0; k < out.length; k++) {
    const d = k * SPAN_STEP;
    samplePath(route.geom, back ? len - d : d, s);
    const cx = Math.floor(s.x / G);
    const cz = Math.floor(s.z / G);
    let near = G * G;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const pts = squares.get((cx + i) * 4096 + cz + j);
        if (pts) for (let n = 0; n < pts.length; n += 2) near = Math.min(near, (pts[n] - s.x) ** 2 + (pts[n + 1] - s.z) ** 2);
      }
    out[k] = Math.sqrt(near);
  }
  cached.set(back, out);
  return out;
}

/**
 * The first stretch of a switch's route (mm from the end it's set from: its `to` end if `back`) where it's parted from
 * every other track through the piece (`SWITCH_ARROW_CLEAR` from their centre lines, or, drawn bigger, the other
 * track's groove plus the burn's own reach at that size), its chevrons kept inside it, ending short of the far end;
 * null if there's no stretch long enough. Long enough: at their own size, the chevrons a millimetre apart at least;
 * drawn bigger, at least their arms' depth apart (`burnExtent`), so they nest as a ">>>" without burning over each
 * other. Worked out once for each route and way along it (piece definitions are shared).
 */
function clearSpan(route: PathDef, def: PieceDef, back: boolean, scale = 1): [number, number] | null {
  let cached = clearSpans.get(route);
  if (!cached) clearSpans.set(route, (cached = new Map()));
  const key = `${back}|${scale}`;
  if (cached.has(key)) return cached.get(key)!;
  const STEP = SPAN_STEP;
  const far = BURN_SIZES[ARROW_FAR_SCALES.indexOf(scale as (typeof ARROW_FAR_SCALES)[number]) + 1];
  const burn = scale === 1 || !far ? null : burnExtent(far);
  // Room either way along the route for a chevron, and how far a chevron's middle must stand from another track's
  // centre line: clear of its groove (its far edge 16 mm out) by the chevron's half-width at this size, and a little.
  const ARROW_HALF = burn ? burn.length + 0.6 : (ARROW.half + ARROW.margin) * scale;
  const CLEAR = burn ? 16 + burn.reach + 0.6 : SWITCH_ARROW_CLEAR - (ARROW.wide + ARROW.margin) + (ARROW.wide + ARROW.margin) * scale;
  // (Bigger, nested: `BURN_GAP` of wood square across their arms, which is further than that along the row.)
  const needs = (burn ? burn.depth + BURN_GAP / Math.sin(burn.slant) : 2 * ARROW_HALF + 1) * (SWITCH_ARROW_AT.length - 1);
  // (Short of the far end: a little, or clear of the keyhole where that end is a socket (its neck and head reach about
  // 21 mm in), where a chevron was burned half into the hole: a crossover's line B, the far half of its "<  >".)
  const farEnd = back ? route.from : route.to;
  const END_MARGIN = farEnd !== null && def.connectors[farEnd].kind === "socket" ? SOCKET_END_MARGIN : 8;
  const len = pathLength(route.geom);
  const along = clearanceAlong(route, def, back);
  const clear = (d: number) => along[Math.round(d / STEP)] >= CLEAR;
  let from = -1;
  let span: [number, number] | null = null;
  const last = len - END_MARGIN - ARROW_HALF;
  for (let d = 0; d <= last + STEP / 2; d += STEP) {
    const ok = d <= last && clear(d);
    if (ok && from === -1) from = d;
    if ((!ok || d + STEP > last) && from !== -1) {
      const to = ok ? d : d - STEP;
      // (Their own size: measured from the stretch's start, as the row always was. Bigger: from the first one's middle.)
      if ((burn ? to - from - ARROW_HALF : to - from) >= needs) {
        span = [from + ARROW_HALF, to];
        break;
      }
      from = -1;
    }
  }
  cached.set(key, span);
  return span;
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
    trimVariants(0, true);
    // (Not the pegged copies: drawn-only, one drawn already can't be uploaded again, and a mesh drawing it may outlive
    // the game (the held piece's warm-up, the tray's). Freed here, it drew nothing after: e2e:saves. One a kind.)
    // (A stand-in on scaffolding with none to add is the piece it stands for: that's the cache's, or another stand-in.)
    const cached = new Set(geometryCache.values());
    for (const [key, g] of [...standIns]) {
      const [type, side, levels] = key.split(":");
      if (!geometryCache.has(`${type}:${side}:${levels ?? baseLevels(type as PieceTypeId)}`)) continue;
      standIns.delete(key);
      if (!cached.has(g) && ![...standIns.values()].includes(g)) g.dispose();
    }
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
  static async carveInBackground(types: readonly PieceTypeId[]): Promise<void> {
    for (const store of ["pieces", "arches"] as const) {
      for (const r of (await loadCached<PieceResult[]>(store, __BUILD_ID__)) ?? []) {
        if (!geometryCache.has(resultKey(r))) cache(resultKey(r), geometryOf(r));
        carving.saved.add(resultKey(r));
      }
    }
    // No workers: pieces are carved when first wanted (as before).
    if (carving.broken) return;
    const kinds = types.filter(carvedInBackground);
    const cost = (t: PieceTypeId) => getPieceDef(t, false).paths.reduce((n, p) => n + pathLength(p.geom), 0) * getPieceDef(t, false).paths.length;
    const jobs: PieceJob[] = kinds.map((t) => ({ type: t, levels: baseLevels(t) })).sort((a, b) => cost(b.type) - cost(a.type));
    for (const t of kinds) {
      if (!canStandOnArches(t)) continue;
      for (let levels = baseLevels(t) + 1; levels <= MAX_BRIDGE_LEVELS; levels++) {
        jobs.push({ type: t, levels });
        // Mirrored pieces are cheap to make from the plain one; a flip that swaps the ends is carved afresh.
        if (flipSwapsEnds(t)) jobs.push({ type: t, levels, flipped: true });
      }
    }
    carving.queue.push(...jobs.filter((j) => !geometryCache.has(resultKey(j))));
    carving.started = true;
    startWorkers(Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, 6)));
  }

  /** Resolves once this kind of piece is carved (not a stand-in): for pictures of it. */
  static whenBuilt(type: PieceTypeId): Promise<void> {
    const job = { type, levels: baseLevels(type) };
    if (geometryCache.has(resultKey(job)) || !carving.started) return Promise.resolve();
    // A join piece wanted (a loading map's, a tray picture's): carved in a worker and kept, as the rest are.
    if (isJoin(type) && !modelRails(type) && !carving.broken) carving.joins.add(type);
    // Carved here when wanted: once the carver's in (`carver.ts`).
    if (carving.broken || !carvedByWorker(type)) return modelRails(type) ? Promise.resolve() : loadCarver();
    return new Promise((resolve) => hurry(job, resolve));
  }

  /** Make sure these kinds of piece (both ways round) are ready, or waiting for their turn with a stand-in shown. */
  static prebuild(types: readonly PieceTypeId[]): void {
    for (const t of types) {
      const levels = baseLevels(t);
      carvedGeometry(t, false, levels);
      carvedGeometry(t, true, levels);
    }
  }
}

/** A piece's geometry built in a worker (or saved from an earlier visit). */
function geometryOf(r: PieceResult): BufferGeometry {
  const g = new BufferGeometry();
  for (const a of r.attributes) g.setAttribute(a.name, new BufferAttribute(a.array, a.itemSize));
  if (r.index) g.setIndex(new BufferAttribute(r.index, 1));
  for (const gr of r.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

const resultKey = (r: PieceJob): string => `${r.type}:${r.flipped ? "f" : "n"}:${r.levels}${floorsKey(r.floors)}${r.swappedEnds ? "~" + r.swappedEnds : ""}${openKey(r.openEnds)}`;

/** A stand-in mesh for a piece (held, settling, shrinking away). Pass [face, groove] materials for real wood. */
export function ghostMesh(type: PieceTypeId, flipped: boolean, material: Material | Material[], levels = 0, floors: readonly number[] | null = null): Mesh {
  const mesh = new Mesh(pieceGeometry(type, flipped, levels, floors), material);
  mesh.renderOrder = 10;
  return mesh;
}

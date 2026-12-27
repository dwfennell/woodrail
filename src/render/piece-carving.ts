/**
 * Track pieces' carved geometry: carving them (CSG) in background workers, or here, with stand-ins shown meanwhile;
 * the shared caches of carved pieces, the variants made for one placement, and the lone pegged pieces. Moved out of
 * `track-view.ts`, which draws them (and re-exports what's public here).
 */
import { BufferAttribute, BufferGeometry, Matrix4, Mesh, type Material } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { canStandOnArches, flipSwapsEnds, getPieceDef, isBridge, isJoin, kitOf, pathLength, RISER_HEIGHT, type PieceDef, type PieceTypeId } from "../track";
import { MAX_BRIDGE_LEVELS } from "../landscape";
import { buildPieceStandIn, buildScaffold, compactPiece, SLOT_CUT, withPegs } from "./track-geometry";
import type { PieceJob, PieceResult } from "./piece-worker";
import pieceWorkerUrl from "./piece-worker.ts?worker-chunk";
import { loadCached, saveCached } from "./piece-cache";
import { drainQueue } from "./worker-queue";
import { gpuOnlyGeometry } from "./gpu-only";
import { nonIndexed } from "./non-indexed";
import { carverNow, loadCarver, whenCarver } from "./carver";
import type { TrackView } from "./track-view";

/**
 * What carved pieces are kept under between visits: the piece worker's file name, not the build's time, so a release that
 * doesn't touch the track doesn't carve it all again. The name's hash takes in everything the worker is made of (the
 * carving, the pieces' shapes, the libraries: every chunk it imports, and theirs; `scripts/piece-key.test.mjs`), and a
 * piece carved here is carved by the same chunks. What the hash can't see is what this file does with a result: raise
 * `PIECES_FORMAT` when `PieceResult`, `resultOf`, `geometryOf` or the keys change. Empty in dev: nothing is kept there.
 */
const PIECES_FORMAT = 1;
const PIECES_KEY = __BUILD_ID__ && `${PIECES_FORMAT}:${pieceWorkerUrl.split("/").pop()}`;

const geometryCache = new Map<string, BufferGeometry>();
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
  /** Stores with pieces carved since they were last written (`savePieces`). */
  unsaved: new Set<"pieces" | "arches">(),
  /** Every kind's base piece still to be carved this visit: once they're all in, they're kept. */
  basesLeft: new Set<string>(),
  /** Carving here (`goLocal`), and what the workers had left isn't all done and kept yet. */
  localToKeep: false,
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
export const modelRails = (type: PieceTypeId) => kitOf(type)?.rails === "model";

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

const storeOf = (job: PieceJob) => (job.levels > baseLevels(job.type) ? "arches" : "pieces");

/**
 * Carved: kept for the next visit. Written once every kind's base piece is in (a visit cut short after that keeps them:
 * written only at the very end, a short first visit kept nothing, and the next carved it all again), then when the rest
 * is done. Not as each comes: a write copies the whole store's pieces on the main thread.
 */
function keep(key: string): void {
  carving.saved.add(key);
  carving.unsaved.add(storeOf(jobOfKey(key)));
  if (carving.basesLeft.delete(key) && carving.basesLeft.size === 0) savePieces();
}

/**
 * What's carved for the next visit (`carving.saved`), from the cache: the base pieces and the taller arches apart, each
 * written only if it has something new.
 */
function savePieces(): void {
  if (carving.unsaved.size === 0) return;
  const pieces: PieceResult[] = [];
  const arches: PieceResult[] = [];
  for (const key of carving.saved) {
    const g = geometryCache.get(key);
    if (!g) {
      carving.saved.delete(key);
      continue;
    }
    const job = jobOfKey(key);
    (storeOf(job) === "arches" ? arches : pieces).push(resultOf(job, g));
  }
  if (carving.unsaved.has("pieces")) void saveCached("pieces", PIECES_KEY, pieces);
  if (carving.unsaved.has("arches")) void saveCached("arches", PIECES_KEY, arches);
  carving.unsaved.clear();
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
export const liveViews = new Set<TrackView>();

/**
 * Pieces made for one placement: arches over a hill's edge (`floors`), ends swapped, end piers left out. Unlike the
 * kinds of piece (a few hundred at most, carved ahead for the tray), there's no end to them over a game's edits, nor
 * across games: the most recently used are kept, and those no view draws let go beyond that. Oldest use first.
 */
const variants = new Set<string>();
export const MAX_VARIANTS = 24;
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
export function trimVariants(keep: number, all = false): void {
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
        keep(key);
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
      // (Carving here: kept once that's done, `carveSoon`.)
      if (!carving.localToKeep) savePieces();
    });
  }
}

/** Carve here from now on, one a frame: the queue moves over, what's waited for first. */
function goLocal(): void {
  carving.local = true;
  carving.localToKeep = true;
  const queue = carving.queue.splice(0);
  for (const j of queue) if (carving.wanted.has(resultKey(j))) localJob(j, false);
  for (const j of queue) if (!carving.wanted.has(resultKey(j))) localJob(j, false);
  for (const key of carving.wanted.keys()) if (!geometryCache.has(key)) localJob(jobOfKey(key), false);
  if (carving.localQueue.length === 0) keepLocal();
}

/** What was left to carve here is done: kept, with what the workers did. (Pieces wanted later aren't: a write each.) */
function keepLocal(): void {
  if (!carving.localToKeep) return;
  carving.localToKeep = false;
  savePieces();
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
    if (job) {
      built(resultKey(job), compactPiece(carverNow()!.buildPieceGeometry(getPieceDef(job.type, !!job.flipped), job.levels, job.floors ?? null, job.swappedEnds, job.openEnds)));
      if (carving.localToKeep) keep(resultKey(job));
    }
    if (carving.localQueue.length === 0) keepLocal();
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

/**
 * Wanted now: first in line. One shown as a stand-in brings that kind's other heights with it, nearest first, in case
 * it's lifted; one only waited for (`then`: the loading screen's kinds, a batch of tray pictures) comes alone. (With
 * many asked for at once, each one's arches went ahead of the pieces the others were still waiting for: the loading
 * screen took about twice as long on a late map.)
 */
function hurry(job: PieceJob, then?: () => void): void {
  const key = resultKey(job);
  const waiting = carving.wanted.get(key) ?? [];
  if (then) waiting.push(then);
  carving.wanted.set(key, waiting);
  if (carving.local) return localJob(job, true);
  const q = carving.queue;
  if (!then && !carving.hurried.has(job.type)) {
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
export function carvedGeometry(type: PieceTypeId, flipped: boolean, levels = 0, floors: readonly number[] | null = null, swappedEnds = 0, openEnds = 0): BufferGeometry {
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

/**
 * Between games (the old view disposed, the next not made yet): let go of what was made for the last one's pieces
 * alone (variants: `MAX_VARIANTS`, but those with a pegged copy) and stand-ins whose piece is carved. The kinds of
 * piece, carved ahead for the tray, and the pegged copies are kept. (`TrackView.trimCaches`.)
 */
export function trimPieceCaches(): void {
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

/**
 * Start carving every kind of piece in background workers, largest first, then the taller arches; pieces saved
 * from an earlier visit (`PIECES_KEY`) aren't carved again. Resolves once they're under way: `whenBuilt` waits for
 * (and hurries) the ones wanted now. (`TrackView.carveInBackground`.)
 */
export async function carveInBackground(types: readonly PieceTypeId[]): Promise<void> {
  for (const store of ["pieces", "arches"] as const) {
    for (const r of (await loadCached<PieceResult[]>(store, PIECES_KEY)) ?? []) {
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
  for (const j of carving.queue) if (storeOf(j) === "pieces") carving.basesLeft.add(resultKey(j));
  carving.started = true;
  startWorkers(Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, 6)));
}

/** Resolves once this kind of piece is carved (not a stand-in): for pictures of it. (`TrackView.whenBuilt`.) */
export function whenBuilt(type: PieceTypeId): Promise<void> {
  const job = { type, levels: baseLevels(type) };
  if (geometryCache.has(resultKey(job)) || !carving.started) return Promise.resolve();
  // A join piece wanted (a loading map's, a tray picture's): carved in a worker and kept, as the rest are.
  if (isJoin(type) && !modelRails(type) && !carving.broken) carving.joins.add(type);
  // Carved here when wanted: once the carver's in (`carver.ts`).
  if (carving.broken || !carvedByWorker(type)) return modelRails(type) ? Promise.resolve() : loadCarver();
  return new Promise((resolve) => hurry(job, resolve));
}

/** Make sure these kinds of piece (both ways round) are ready, or waiting for their turn with a stand-in shown. (`TrackView.prebuild`.) */
export function prebuildPieces(types: readonly PieceTypeId[]): void {
  for (const t of types) {
    const levels = baseLevels(t);
    carvedGeometry(t, false, levels);
    carvedGeometry(t, true, levels);
  }
}

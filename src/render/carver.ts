import type { BufferGeometry } from "three";
import type { PieceDef } from "../track";

/**
 * Carving track pieces on the main thread (CSG, `piece-carve.ts`: about 130 KB with its libraries), loaded on its own,
 * not in the first download. The piece workers carve nearly everything; the main thread carves only a join piece (made
 * when first used), or where no worker can run. `TrackView` asks for it as loading starts, and shows a stand-in for
 * anything wanted before it's in. Tests load it in their setup (`src/test-setup.ts`).
 */
export interface Carver {
  buildPieceGeometry(def: PieceDef, levels?: number, floors?: readonly number[] | null, swappedEnds?: number, openEnds?: number): BufferGeometry;
}

let carver: Carver | null = null;
let loading: Promise<void> | null = null;
const waiting: (() => void)[] = [];

/** The carver, if it's in (else null: `loadCarver`). */
export const carverNow = (): Carver | null => carver;

/** Told when the carver's code couldn't be fetched (`onCarverFailed`). */
let failed: ((e: unknown) => void) | null = null;

/**
 * Load the carver (once). If its code can't be fetched (offline, or a tab older than the build now served: its file
 * is gone), `onCarverFailed` is told and the promise still resolves: what waits on it carries on with stand-ins, and
 * the next ask tries again.
 */
export function loadCarver(load: () => Promise<Carver> = () => import("./piece-carve")): Promise<void> {
  return (loading ??= load().then(setCarver, (e: unknown) => {
    loading = null;
    failed?.(e);
  }));
}

/** Who's told when the carver's code couldn't be fetched (the page: a toast to reload). */
export function onCarverFailed(f: (e: unknown) => void): void {
  failed = f;
}

/** Carve with this from now on (the real one, as loaded; a test's quicker stand-in). */
export function setCarver(c: Carver): void {
  carver = c;
  loading ??= Promise.resolve();
  for (const f of waiting.splice(0)) f();
}

/** Call `f` when the carver comes in (now, if it's in). */
export function whenCarver(f: () => void): void {
  if (carver) f();
  else waiting.push(f);
}

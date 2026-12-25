import { afterEach, describe, expect, it, vi } from "vitest";
import { getPieceDef, RISER_HEIGHT, type PieceTypeId } from "../track";
import type { PieceJob, PieceResult } from "./piece-worker";
import { compactPiece } from "./track-geometry";
import { buildPieceGeometry } from "./piece-carve";

/** How long the stand-in worker takes over each piece (ms). */
const JOB_MS = 20;

/** A stand-in Worker that carves a piece the way piece-worker does, `JOB_MS` later (or never, when silent). */
function fakeWorkerClass(opts: { silent?: boolean } = {}) {
  const jobs: PieceJob[] = [];
  class FakeWorker {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onmessageerror: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: ErrorEvent) => void) | null = null;
    private gone = false;
    postMessage(job: PieceJob) {
      jobs.push(job);
      if (opts.silent) return;
      setTimeout(() => {
        if (this.gone) return;
        const g = compactPiece(buildPieceGeometry(getPieceDef(job.type, !!job.flipped), job.levels));
        const result: PieceResult = {
          ...job,
          attributes: Object.entries(g.attributes).map(([name, a]) => ({ name, array: Float32Array.from(a.array as ArrayLike<number>), itemSize: a.itemSize })),
          index: g.index ? (g.index.array as Uint16Array | Uint32Array).slice() : null,
          groups: g.groups.map((gr) => ({ start: gr.start, count: gr.count, materialIndex: gr.materialIndex ?? 0 })),
        };
        this.onmessage?.({ data: result } as MessageEvent);
      }, JOB_MS);
    }
    terminate() {
      this.gone = true;
    }
  }
  return { FakeWorker, jobs };
}

/** track-view, loaded fresh with this Worker in place (it decides at load whether workers can run); one worker. */
async function trackViewWith(Worker: unknown, carver = true, build = "") {
  vi.resetModules();
  vi.stubGlobal("Worker", Worker);
  vi.stubGlobal("__BUILD_ID__", build);
  vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
  // (The main thread's carver, as the game mostly has it by the time it's wanted: loaded on its own, `carver.ts`.)
  if (carver) await (await import("./carver")).loadCarver();
  return import("./track-view");
}

/** Carving under way for these kinds of piece, with a count of the swaps it has asked for. */
async function carving(Worker: unknown, types: PieceTypeId[], build = "") {
  const tv = await trackViewWith(Worker, true, build);
  const swaps = { n: 0 };
  tv.onPiecesBuilt(() => swaps.n++);
  await tv.TrackView.carveInBackground(types);
  return { tv, swaps };
}

/** Run the clock until `done`, a job at a time (at most `max` of them). */
async function until(done: () => boolean, max = 40) {
  for (let i = 0; i < max && !done(); i++) await vi.advanceTimersByTimeAsync(JOB_MS);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock("./piece-cache");
});

describe("pieces carved in the background", () => {
  it("a piece wanted before its turn shows its plain body at once, goes to the front of the queue, and swaps in when carved", async () => {
    vi.useFakeTimers();
    const { FakeWorker, jobs } = fakeWorkerClass();
    const { tv, swaps } = await carving(FakeWorker, ["switch-3way", "curve-large", "straight-216"]);
    const t0 = performance.now();
    const shown = tv.pieceGeometry("straight-216", false, 0);
    // No carving here: a one-colour stand-in, and the straight is the next job the worker gets.
    expect(performance.now() - t0).toBeLessThan(50);
    expect(shown.groups.length).toBe(1);
    await vi.advanceTimersByTimeAsync(JOB_MS);
    expect(jobs[1]).toEqual({ type: "straight-216", levels: 0 });
    await until(() => swaps.n > 0);
    const real = tv.pieceGeometry("straight-216", false, 0);
    expect(real).not.toBe(shown);
    // Carved: grooves cut (their own material group).
    expect(real.groups.length).toBeGreaterThan(1);
  }, 30_000);

  it("whenBuilt waits for a piece, hurrying it; a bridge lifted higher shows its lowest arches till its own come", async () => {
    vi.useFakeTimers();
    const { FakeWorker, jobs } = fakeWorkerClass();
    const { tv, swaps } = await carving(FakeWorker, ["switch-3way", "curve-large", "straight-216", "bridge"]);
    let built = false;
    void tv.TrackView.whenBuilt("bridge").then(() => (built = true));
    await until(() => built);
    expect(built).toBe(true);
    const low = tv.pieceGeometry("bridge", false, 1);
    const shown = tv.pieceGeometry("bridge", false, 3);
    // Its lowest arches, on scaffolding (one more group, the darker wood) down to the ground three levels below;
    // made once (the same one each time it's asked for).
    expect(shown.groups.length).toBe(low.groups.length + 1);
    shown.computeBoundingBox();
    expect(shown.boundingBox!.min.y).toBeCloseTo(-3 * RISER_HEIGHT, -1);
    expect(tv.pieceGeometry("bridge", false, 3)).toBe(shown);
    const asked = jobs.length;
    await until(() => tv.pieceGeometry("bridge", false, 3) !== shown);
    expect(jobs[asked]).toEqual({ type: "bridge", levels: 3 });
    expect(swaps.n).toBeGreaterThan(0);
    const real = tv.pieceGeometry("bridge", false, 3);
    real.computeBoundingBox();
    low.computeBoundingBox();
    // Its arches reach further down than the one-level bridge's.
    expect(real.boundingBox!.min.y).toBeLessThan(low.boundingBox!.min.y - 10);
    // The mirror image is made from it here, without asking the worker again.
    const before = jobs.length;
    expect(tv.pieceGeometry("bridge", true, 3)).not.toBe(tv.pieceGeometry("bridge", true, 1));
    expect(jobs.length).toBe(before);
  }, 30_000);

  it("many kinds waited for at once (a map loading): all of them are carved before any taller arches", async () => {
    vi.useFakeTimers();
    const { FakeWorker, jobs } = fakeWorkerClass();
    const { tv } = await carving(FakeWorker, ["switch-3way", "curve-large", "straight-216", "straight-108", "bridge", "ramp"]);
    const wanted: PieceTypeId[] = ["straight-216", "ramp", "bridge", "curve-large", "straight-108"];
    let ready = 0;
    for (const t of wanted) void tv.TrackView.whenBuilt(t).then(() => ready++);
    await until(() => ready === wanted.length);
    expect(ready).toBe(wanted.length);
    const base = (j: PieceJob) => j.levels === (j.type === "bridge" ? 1 : 0);
    // (The jobs posted by then: the first, before any was asked for, the five, and the one after them.)
    expect(jobs.slice(0, wanted.length + 1).filter((j) => !base(j))).toEqual([]);
    // One drawn lifted still brings that kind's other heights up with it, nearest first.
    tv.pieceGeometry("bridge", false, 3);
    const asked = jobs.length;
    await until(() => jobs.length >= asked + 2);
    expect(jobs[asked]).toEqual({ type: "bridge", levels: 3 });
    expect(jobs[asked + 1].type).toBe("bridge");
  }, 30_000);

  it("a worker that goes silent: what's waited for is carved here, one a frame, each swapped in on its own", async () => {
    vi.useFakeTimers();
    const { FakeWorker } = fakeWorkerClass({ silent: true });
    const { tv, swaps } = await carving(FakeWorker, ["straight-216", "curve-large", "bridge"]);
    const stand = [tv.pieceGeometry("straight-216", false, 0), tv.pieceGeometry("curve-large", false, 0), tv.pieceGeometry("bridge", false, 1)];
    // Its first job gets 60 s: nothing's carved here before then.
    await vi.advanceTimersByTimeAsync(59_990);
    expect(swaps.n).toBe(0);
    await vi.advanceTimersByTimeAsync(10);
    // Then carved here one at a time, each its own swap, never two at once (no one long stall).
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      await vi.advanceTimersByTimeAsync(10);
      seen.push(swaps.n);
    }
    expect(seen.every((n, i) => n - (seen[i - 1] ?? 0) <= 1)).toBe(true);
    expect(swaps.n).toBe(3);
    expect(tv.pieceGeometry("straight-216", false, 0)).not.toBe(stand[0]);
    expect(tv.pieceGeometry("bridge", false, 1)).not.toBe(stand[2]);
    // One wanted from now on joins that line too: a stand-in, then its own.
    const later = tv.pieceGeometry("switch-3way", false, 0);
    expect(later.groups.length).toBe(1);
    await vi.advanceTimersByTimeAsync(40);
    expect(tv.pieceGeometry("switch-3way", false, 0)).not.toBe(later);
  }, 30_000);

  it("a join piece (carved here, when first wanted) before the carver's loaded: a stand-in, swapped once it's carved", async () => {
    const { FakeWorker } = fakeWorkerClass();
    const tv = await trackViewWith(FakeWorker, false);
    const swaps = { n: 0 };
    tv.onPiecesBuilt(() => swaps.n++);
    await tv.TrackView.carveInBackground(["straight-216"]);
    const shown = tv.pieceGeometry("join-144-18", false, 0);
    expect(shown.groups.length).toBe(1);
    // Waited for (a tray picture) till the carver's in.
    await tv.TrackView.whenBuilt("join-144-18");
    await vi.waitFor(() => expect(swaps.n).toBeGreaterThan(0), { timeout: 10_000 });
    const real = tv.pieceGeometry("join-144-18", false, 0);
    expect(real).not.toBe(shown);
    expect(real.groups.length).toBeGreaterThan(1);
    // Its mirror image made from it, as before.
    expect(tv.pieceGeometry("join-144-18", true, 0).groups.length).toBeGreaterThan(1);
  }, 30_000);

  it("a stand-in shown before the carver's in, then carved directly once it is: no longer waited for (settles)", async () => {
    const { FakeWorker } = fakeWorkerClass();
    const tv = await trackViewWith(FakeWorker, false);
    const swaps = { n: 0 };
    tv.onPiecesBuilt(() => swaps.n++);
    await tv.TrackView.carveInBackground(["straight-216"]);
    expect(tv.pieceGeometry("join-144-18", false, 0).groups.length).toBe(1);
    expect(tv.piecesWanted()).toBe(true);
    // The carver comes in, and the piece is asked for again before its queued job runs: carved there and then.
    await (await import("./carver")).loadCarver();
    expect(tv.pieceGeometry("join-144-18", false, 0).groups.length).toBeGreaterThan(1);
    // (Still wanted till its swap, a timer away, has asked for its frame: a settle waits for that.)
    expect(tv.piecesWanted()).toBe(true);
    await vi.waitFor(() => expect(swaps.n).toBeGreaterThan(0), { timeout: 10_000 });
    expect(tv.piecesWanted()).toBe(false);
  }, 30_000);

  it("with no workers at all, pieces are carved when wanted (as before)", async () => {
    const { tv } = await carving(undefined, ["straight-216", "bridge"]);
    expect(tv.pieceGeometry("straight-216", false, 0).groups.length).toBeGreaterThan(1);
    expect(tv.pieceGeometry("bridge", false, 2)).not.toBe(tv.pieceGeometry("bridge", false, 1));
  }, 30_000);

  /**
   * What's written for the next visit, in place of the browser's storage: each write's store and pieces. The keys
   * they're written under, and those looked for, go in `keys`.
   */
  function writes(keys: { asked: string[]; saved: string[] } = { asked: [], saved: [] }) {
    const kept: { store: string; pieces: string[] }[] = [];
    vi.doMock("./piece-cache", () => ({
      loadCached: async (store: string, key: string) => (keys.asked.push(`${store} ${key}`), null),
      saveCached: async (store: string, key: string, rs: PieceResult[]) => {
        keys.saved.push(`${store} ${key}`);
        kept.push({ store, pieces: rs.map((r) => `${r.type}:${r.levels}`).sort() });
      },
    }));
    return kept;
  }

  it("a visit cut short keeps the base pieces: written once they're all in, then the arches at the end", async () => {
    vi.useFakeTimers();
    const kept = writes();
    const { FakeWorker, jobs } = fakeWorkerClass();
    await carving(FakeWorker, ["straight-216", "curve-large", "bridge"]);
    await until(() => kept.length > 0);
    expect(kept).toEqual([{ store: "pieces", pieces: ["bridge:1", "curve-large:0", "straight-216:0"] }]);
    expect(jobs.length).toBeLessThan(6);
    await until(() => kept.length > 1);
    await vi.advanceTimersByTimeAsync(1000);
    // The base pieces aren't written again.
    expect(kept.slice(1)).toEqual([{ store: "arches", pieces: ["bridge:2", "bridge:3", "bridge:4"] }]);
  }, 30_000);

  it("a worker that fails part-way: what it made and what's carved here instead are both kept, written once", async () => {
    vi.useFakeTimers();
    const kept = writes();
    const { FakeWorker, jobs } = fakeWorkerClass();
    class Failing extends FakeWorker {
      override postMessage(job: PieceJob) {
        if (jobs.length < 1) super.postMessage(job);
        else setTimeout(() => this.onerror?.({} as ErrorEvent), JOB_MS);
      }
    }
    const { tv } = await carving(Failing, ["straight-216", "curve-large", "straight-108"]);
    for (const t of ["straight-216", "curve-large", "straight-108"] as const) tv.pieceGeometry(t, false, 0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(kept).toEqual([{ store: "pieces", pieces: ["curve-large:0", "straight-108:0", "straight-216:0"] }]);
    // One wanted later is carved here too, with no write of its own.
    tv.pieceGeometry("straight-54", false, 0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tv.pieceGeometry("straight-54", false, 0).groups.length).toBeGreaterThan(1);
    expect(kept.length).toBe(1);
  }, 30_000);

  it("kept under what carves the pieces, not the build's time (a release that leaves the track alone keeps them); nothing in dev", async () => {
    const keys = async (build: string) => {
      const asked: string[] = [];
      vi.doMock("./piece-cache", () => ({ loadCached: async (_: string, key: string) => (asked.push(key), null), saveCached: async () => {} }));
      const tv = await trackViewWith(undefined, true, build);
      await tv.TrackView.carveInBackground([]);
      return asked;
    };
    const first = await keys("build-one");
    expect(first).toHaveLength(2);
    expect(first[0]).toContain("piece-worker");
    expect(await keys("build-two")).toEqual(first);
    expect(await keys("")).toEqual(["", ""]);
  }, 30_000);

  it("kept under the very key the next visit looks for, the base pieces and the arches", async () => {
    vi.useFakeTimers();
    const keys = { asked: [] as string[], saved: [] as string[] };
    const kept = writes(keys);
    await carving(fakeWorkerClass().FakeWorker, ["straight-216", "bridge"], "build-one");
    await until(() => kept.length > 1);
    expect(keys.asked[0]).toContain("piece-worker");
    expect(keys.saved).toEqual(keys.asked);
  }, 30_000);
});

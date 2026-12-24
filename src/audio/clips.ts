/**
 * The one-shot sounds (public/sounds/<name>-<n>.m4a) and how many takes there are of each: ones heard often have
 * several, so they don't sound canned. Where they come from: docs/sound-credits.md.
 */
export const SHOTS = {
  place: 2,
  pickup: 1,
  putdown: 1,
  lay: 2,
  rotate: 1,
  draw: 1,
  tap: 1,
  refuse: 1,
  switch: 1,
  couple: 2,
  bump: 1,
  crash: 1,
  lift: 1,
  "load-wood": 1,
  "load-stone": 1,
  "load-sack": 1,
  "load-metal": 1,
  whistle: 2,
  "guard-whistle": 1,
  depart: 1,
  crossing: 1,
  sold: 2,
  done: 1,
  goal: 1,
  learned: 1,
  grew: 1,
  land: 1,
} as const;
export type Shot = keyof typeof SHOTS;
export const SHOT_NAMES = Object.keys(SHOTS) as Shot[];

/** The layers of the background: the meadow is always there, the rest by what's in view (`ambience.ts`). */
export const PLACES = ["meadow", "woods", "water", "harbour", "town", "farm", "works"] as const;
export type Place = (typeof PLACES)[number];

/** The kinds of engine sound: each has its own loop. */
export const ENGINE_SOUNDS = ["steam", "diesel", "electric"] as const;
export type EngineSound = (typeof ENGINE_SOUNDS)[number];

export type Loop = Place | EngineSound;
export type Clip = Shot | Loop;

/**
 * How long each loop is, in seconds: all different, so the layers heard together never come round together, and the one
 * that's always there is the longest. Its file has `LOOP_MARGIN_S` more of the same sound at each end (what comes
 * before its start and after its end, going round), and plays round between the margins: so the gap AAC's encoder leaves
 * at a file's ends is never heard, however long it is.
 */
export const LOOP_S: Record<Loop, number> = { meadow: 48, woods: 25, water: 23, harbour: 26, town: 24, farm: 22, works: 21, steam: 13, diesel: 13, electric: 7 };
export const LOOP_MARGIN_S = 0.2;

/** Loops are kept at this sample rate once decoded (Hz): a phone's memory, and nothing in them is higher than 12 kHz. */
export const LOOP_RATE = 24000;

const isShot = (name: Clip): name is Shot => name in SHOTS;

/** Where a clip's files are served from (the artifact and itch builds use relative bases). */
export function clipFiles(name: Clip): string[] {
  const at = `${import.meta.env.BASE_URL}sounds/`;
  if (!isShot(name)) return [`${at}loop-${name}.m4a`];
  return Array.from({ length: SHOTS[name] }, (_, i) => `${at}${name}-${i + 1}.m4a`);
}

/** Decodes a loop at `LOOP_RATE` where the browser can, else at the context's own rate. */
async function decodeLoop(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext === "undefined") return ctx.decodeAudioData(data);
  let low: OfflineAudioContext;
  try {
    low = new OfflineAudioContext(1, 1, LOOP_RATE);
  } catch {
    return ctx.decodeAudioData(data); // (an old browser that won't make one at this rate)
  }
  return low.decodeAudioData(data);
}

/**
 * The decoded clips, each fetched when first asked for. One that can't be fetched or decoded stays missing for good (no
 * retry, nothing logged): a one-shot then falls back to a synthesised sound, a loop is silent.
 */
export class ClipBank {
  private readonly buffers = new Map<Clip, AudioBuffer[]>();
  private readonly asked = new Set<Clip>();

  constructor(private readonly fetchFn: typeof fetch = (...a) => fetch(...a)) {}

  /** Fetch and decode a clip, if it hasn't been asked for; `ready` is called once it can play. */
  want(ctx: BaseAudioContext, name: Clip, ready?: () => void): void {
    if (this.asked.has(name)) return;
    this.asked.add(name);
    void Promise.all(clipFiles(name).map((file) => this.loadOne(ctx, name, file))).then((got) => {
      const takes = got.filter((b) => b !== null);
      if (takes.length === 0) return;
      this.buffers.set(name, takes);
      ready?.();
    });
  }

  /** A clip's takes (none while it's loading, or if it can't be). */
  takes(name: Clip): readonly AudioBuffer[] {
    return this.buffers.get(name) ?? NONE;
  }

  /** Let a clip's memory go: it's fetched again (from the browser's cache) when next wanted. */
  drop(name: Clip): void {
    if (this.buffers.delete(name)) this.asked.delete(name);
  }

  /** A failed fetch or decode is the null state, not an error: both are caught here and nothing is logged. */
  private async loadOne(ctx: BaseAudioContext, name: Clip, file: string): Promise<AudioBuffer | null> {
    try {
      const res = await this.fetchFn(file);
      if (!res.ok) return null;
      const data = await res.arrayBuffer();
      return await (isShot(name) ? ctx.decodeAudioData(data) : decodeLoop(ctx, data));
    } catch {
      return null;
    }
  }
}
const NONE: readonly AudioBuffer[] = [];

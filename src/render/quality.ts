export type QualityTier = "high" | "mobile";

export interface QualitySettings {
  readonly tier: QualityTier;
  readonly shadowMapSize: number;
  /** Drawing resolution: the screen's own density up to `maxPixelRatio`, stepping down to `minPixelRatio` when frames are slow (see `resolution.ts`). */
  readonly maxPixelRatio: number;
  readonly minPixelRatio: number;
  readonly ambientOcclusion: boolean;
  readonly depthOfField: boolean;
  /** Multisampling of the scene's own target (its antialiasing). */
  readonly sceneSamples: number;
  /**
   * Lean: a phone short of memory, or one whose drawing was lost (`noteContextLost`): a lower resolution, a smaller
   * shadow map and less multisampling (see `leanOf`), against the browser killing the tab.
   */
  readonly lean: boolean;
  /** Leanest: lean, and its drawing was lost even so (`noteContextLost(true)`): the least the game draws with (`leanestOf`). */
  readonly leanest: boolean;
  /** High was chosen here, but this phone lost its drawing since: lean Battery saver for a while (`stepsDown`). */
  readonly steppedDown: boolean;
}

const TIERS: Record<QualityTier, QualitySettings> = {
  high: { tier: "high", shadowMapSize: 4096, maxPixelRatio: 2, minPixelRatio: 1.5, ambientOcclusion: true, depthOfField: true, sceneSamples: 4, lean: false, leanest: false, steppedDown: false },
  mobile: { tier: "mobile", shadowMapSize: 2048, maxPixelRatio: 2, minPixelRatio: 1.5, ambientOcclusion: false, depthOfField: false, sceneSamples: 4, lean: false, leanest: false, steppedDown: false },
};

/**
 * A tier's lean settings. On a 1080×2424 phone the drawing at a pixel ratio of 2 holds a 4× multisampled half-float
 * target (46 MB) and its depth (23 MB), and the shadow map 32 MB: at 1.5, 2× and 1024 they're 13, 6.5 and 8 MB.
 */
export function leanOf(q: QualitySettings): QualitySettings {
  return { ...q, shadowMapSize: Math.min(q.shadowMapSize, 1024), maxPixelRatio: Math.min(q.maxPixelRatio, 1.5), minPixelRatio: Math.min(q.minPixelRatio, 1.5), sceneSamples: Math.min(q.sceneSamples, 2), lean: true };
}

/**
 * A tier's leanest settings, for a device that lost its drawing while lean (an iPad's Safari, which gives a tab little
 * GPU memory): the screen's pixels and no more, a 512 shadow map and no multisampling. On a 1024×768 iPad the drawing
 * holds about 3 MB and the shadow map 1.
 */
export function leanestOf(q: QualitySettings): QualitySettings {
  return { ...leanOf(q), shadowMapSize: Math.min(q.shadowMapSize, 512), maxPixelRatio: 1, minPixelRatio: 1, sceneSamples: 0, leanest: true };
}

/** A phone with this much memory or less (GB, `navigator.deviceMemory`: Chrome's, rounded and capped at 8) is lean. */
export const LEAN_MEMORY_GB = 4;
/** After the drawing was lost, the game stays lean on this device for this long (ms). */
export const LEAN_AFTER_LOSS_MS = 3 * 24 * 3600_000;
const LOST_KEY = "woodrail.gpuLost";
const LOST_LEAN_KEY = "woodrail.gpuLostLean";
/** The loss (its time) the player was last told had stepped High down (`tellSteppedDown`). */
const TOLD_KEY = "woodrail.gpuLostTold";

/**
 * The browser took the drawing away (WebGL context lost: often memory): lean from the next load for a while, and
 * leanest if it was lean already.
 */
export function noteContextLost(wasLean: boolean, now = Date.now()): void {
  try {
    localStorage.setItem(LOST_KEY, String(now));
    if (wasLean) localStorage.setItem(LOST_LEAN_KEY, String(now));
  } catch {
    // no storage
  }
}

/** How lean the drawing's losses on this device say to be: none lately, lost (lean), or lost while lean (leanest). */
export type LostLately = "no" | "lost" | "lost-lean";

function lostLately(now: number): LostLately {
  const recent = (key: string) => {
    const at = Number(localStorage.getItem(key));
    return at > 0 && now - at < LEAN_AFTER_LOSS_MS;
  };
  try {
    return recent(LOST_LEAN_KEY) ? "lost-lean" : recent(LOST_KEY) ? "lost" : "no";
  } catch {
    return "no";
  }
}

/**
 * Is this an iPad? Its Safari says it's a Mac (since iPadOS 13), but a Mac has no touch screen. iPads lose the
 * drawing far more readily than phones of their size: Safari gives a tab little GPU memory.
 */
export function isIPad(userAgent: string, maxTouchPoints: number): boolean {
  return /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** Should a phone (the mobile tier) be lean: little memory, or its drawing lost lately? */
export function shouldBeLean(memoryGB: number | undefined, lostAgo: boolean): boolean {
  return lostAgo || (memoryGB !== undefined && memoryGB <= LEAN_MEMORY_GB);
}

const STORAGE_KEY = "woodrail.quality";
/** When it was chosen (ms): a High chosen after a loss stands, till the next one. */
const CHOSEN_KEY = "woodrail.qualityAt";

function readOverride(): QualityTier | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "high" || v === "mobile" ? v : null;
  } catch {
    return null;
  }
}

export function saveQualityOverride(tier: QualityTier, now = Date.now()): void {
  try {
    localStorage.setItem(STORAGE_KEY, tier);
    localStorage.setItem(CHOSEN_KEY, String(now));
  } catch {
    // storage unavailable (private mode): the choice lasts for this session only
  }
}

/**
 * Has a phone where High was chosen lost its drawing since (and lately)? High holds nearly twice Battery saver's GPU
 * memory (273 MB to 151 on a 412×915 phone), and loaded again as it was it's likely to be lost again.
 */
function stepsDown(now: number): boolean {
  try {
    return lostLately(now) !== "no" && Number(localStorage.getItem(LOST_KEY)) >= Number(localStorage.getItem(CHOSEN_KEY));
  } catch {
    return false;
  }
}

/** Should the player be told now that High stepped down? Once a loss: true the first time it's asked. */
export function tellSteppedDown(q: QualitySettings): boolean {
  if (!q.steppedDown) return false;
  try {
    const lost = localStorage.getItem(LOST_KEY);
    if (lost === null || localStorage.getItem(TOLD_KEY) === lost) return false;
    localStorage.setItem(TOLD_KEY, lost);
    return true;
  } catch {
    return false;
  }
}

/**
 * Pick a tier: explicit override, else coarse pointer / small screen → mobile. A phone set to High that lost its
 * drawing since is mobile, and lean, for `LEAN_AFTER_LOSS_MS`; the choice is kept, and High comes back after.
 */
export function detectQuality(): QualitySettings {
  const override = readOverride();
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const small = Math.min(screen.width, screen.height) < 700;
  const phone = coarse || small;
  const now = Date.now();
  const steppedDown = override === "high" && phone && stepsDown(now);
  const q = steppedDown ? { ...TIERS.mobile, steppedDown } : TIERS[override ?? (phone ? "mobile" : "high")];
  // (Only the mobile tier, "Battery saver", goes lean: a desktop's look stays as it is.)
  if (q.tier !== "mobile") return q;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return leanFor(q, memory, lostLately(now), isIPad(navigator.userAgent, navigator.maxTouchPoints ?? 0));
}

/** The mobile tier as this device should have it: as it is, lean (little memory, an iPad, or a loss), or leanest. */
export function leanFor(q: QualitySettings, memoryGB: number | undefined, lost: LostLately, iPad: boolean): QualitySettings {
  if (lost === "lost-lean") return leanestOf(q);
  return iPad || shouldBeLean(memoryGB, lost === "lost") ? leanOf(q) : q;
}

export function qualityFor(tier: QualityTier): QualitySettings {
  return TIERS[tier];
}

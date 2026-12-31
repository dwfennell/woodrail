import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectQuality, isIPad, LEAN_AFTER_LOSS_MS, LEAN_MEMORY_GB, leanFor, leanOf, leanestOf, noteContextLost, qualityFor, saveQualityOverride, shouldBeLean, tellSteppedDown } from "./quality";

describe("lean quality (phones short of memory)", () => {
  it("is for a phone with little memory, or whose drawing was lost lately", () => {
    expect(shouldBeLean(LEAN_MEMORY_GB, false)).toBe(true);
    expect(shouldBeLean(2, false)).toBe(true);
    expect(shouldBeLean(8, false)).toBe(false);
    // (Not every browser says: then only a lost drawing makes it lean.)
    expect(shouldBeLean(undefined, false)).toBe(false);
    expect(shouldBeLean(8, true)).toBe(true);
  });

  it("draws at a lower resolution, with a smaller shadow map and less multisampling", () => {
    const m = qualityFor("mobile");
    const lean = leanOf(m);
    expect(lean.lean).toBe(true);
    expect(lean.maxPixelRatio).toBe(1.5);
    expect(lean.shadowMapSize).toBe(1024);
    expect(lean.sceneSamples).toBe(2);
    expect(lean.tier).toBe("mobile");
    expect(m.lean).toBe(false);
  });

  it("leaves the tiers' own look alone", () => {
    expect(qualityFor("high")).toMatchObject({ shadowMapSize: 4096, maxPixelRatio: 2, sceneSamples: 4, lean: false });
    expect(qualityFor("mobile")).toMatchObject({ shadowMapSize: 2048, maxPixelRatio: 2, sceneSamples: 4, lean: false });
  });
});

describe("leanest quality (lost even while lean)", () => {
  it("draws at the screen's own pixels, with a 512 shadow map and no multisampling", () => {
    const q = leanestOf(qualityFor("mobile"));
    expect(q).toMatchObject({ tier: "mobile", lean: true, leanest: true, maxPixelRatio: 1, minPixelRatio: 1, shadowMapSize: 512, sceneSamples: 0 });
    expect(leanOf(qualityFor("mobile")).leanest).toBe(false);
  });

  it("follows a loss while lean; a loss while not lean is lean", () => {
    const m = qualityFor("mobile");
    expect(leanFor(m, 8, "lost-lean", false).leanest).toBe(true);
    expect(leanFor(m, 8, "lost", false)).toMatchObject({ lean: true, leanest: false });
    expect(leanFor(m, 8, "no", false).lean).toBe(false);
  });
});

describe("iPads", () => {
  const ipadSafari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.14 Safari/605.1.15";
  it("are known by touch, though Safari says Mac", () => {
    expect(isIPad(ipadSafari, 5)).toBe(true);
    expect(isIPad(ipadSafari, 0)).toBe(false); // a real Mac
    expect(isIPad("Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X)", 5)).toBe(true);
    expect(isIPad("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe(false);
  });

  it("start lean", () => {
    expect(leanFor(qualityFor("mobile"), undefined, "no", true)).toMatchObject({ lean: true, leanest: false });
  });
});

describe("High chosen on a phone, and its drawing lost", () => {
  const T0 = Date.UTC(2026, 11, 29);
  const HOUR = 3600_000;
  /** The page on a device: a phone's small touch screen, or a desktop's. */
  const on = (device: "phone" | "desktop") => {
    const phone = device === "phone";
    vi.stubGlobal("matchMedia", () => ({ matches: phone }));
    vi.stubGlobal("screen", phone ? { width: 412, height: 915 } : { width: 1440, height: 900 });
    vi.stubGlobal("navigator", { userAgent: phone ? "Android" : "Windows", maxTouchPoints: phone ? 5 : 0, deviceMemory: 8 });
  };
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    on("phone");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is High till a loss, then lean Battery saver for a while, then High again", () => {
    saveQualityOverride("high");
    expect(detectQuality()).toMatchObject({ tier: "high", steppedDown: false });
    vi.setSystemTime(T0 + HOUR);
    noteContextLost(false);
    expect(detectQuality()).toMatchObject({ tier: "mobile", lean: true, leanest: false, steppedDown: true });
    vi.setSystemTime(T0 + 2 * HOUR + LEAN_AFTER_LOSS_MS);
    expect(detectQuality()).toMatchObject({ tier: "high", steppedDown: false });
  });

  it("steps down for a High chosen before the time of choosing was kept", () => {
    localStorage.setItem("woodrail.quality", "high");
    noteContextLost(false);
    expect(detectQuality()).toMatchObject({ tier: "mobile", lean: true, steppedDown: true });
  });

  it("goes leanest if it's lost again while stepped down", () => {
    saveQualityOverride("high");
    vi.setSystemTime(T0 + HOUR);
    noteContextLost(false);
    vi.setSystemTime(T0 + 2 * HOUR);
    noteContextLost(detectQuality().lean);
    expect(detectQuality()).toMatchObject({ tier: "mobile", leanest: true, steppedDown: true });
  });

  it("is High again when chosen again after the loss, till the next one", () => {
    saveQualityOverride("high");
    vi.setSystemTime(T0 + HOUR);
    noteContextLost(false);
    vi.setSystemTime(T0 + 2 * HOUR);
    saveQualityOverride("high");
    expect(detectQuality()).toMatchObject({ tier: "high", steppedDown: false });
    vi.setSystemTime(T0 + 3 * HOUR);
    noteContextLost(false);
    expect(detectQuality()).toMatchObject({ tier: "mobile", steppedDown: true });
  });

  it("leaves a desktop on High, and doesn't call Battery saver stepped down", () => {
    noteContextLost(false);
    expect(detectQuality()).toMatchObject({ tier: "mobile", lean: true, steppedDown: false });
    on("desktop");
    expect(detectQuality()).toMatchObject({ tier: "high", lean: false, steppedDown: false });
    saveQualityOverride("high");
    vi.setSystemTime(T0 + HOUR);
    noteContextLost(false);
    expect(detectQuality()).toMatchObject({ tier: "high", lean: false, steppedDown: false });
  });

  it("is said once a loss, and only when stepped down", () => {
    saveQualityOverride("high");
    expect(tellSteppedDown(detectQuality())).toBe(false);
    vi.setSystemTime(T0 + HOUR);
    noteContextLost(false);
    expect(tellSteppedDown(detectQuality())).toBe(true);
    expect(tellSteppedDown(detectQuality())).toBe(false);
    vi.setSystemTime(T0 + 2 * HOUR);
    noteContextLost(true);
    expect(tellSteppedDown(detectQuality())).toBe(true);
  });
});

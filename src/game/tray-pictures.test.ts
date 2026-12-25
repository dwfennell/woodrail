import { afterEach, describe, expect, it, vi } from "vitest";
import type { Hud } from "../ui/hud";
import { trayKey, type TrayItem } from "../ui/tray-catalogue";
import type { Game } from "./game";
import { TrayPictures } from "./tray-pictures";

/** The studio's shots: refused (the drawing lost), or a picture. */
let lost = true;
const shoot = () => (lost ? Promise.reject(undefined) : Promise.resolve("data:,"));
vi.mock("../render/thumbnails", () => ({
  ThumbnailStudio: class {
    shootAsync = shoot;
    dispose = () => {};
  },
  renderThumbnailsAsync: async (_s: unknown, _m: unknown, subjects: { key: string }[]) => new Map([[subjects[0].key, await shoot()]]),
}));
// (The page's start-up, which wants a page.)
vi.mock("./boot-env", () => ({ PICTURES_A_FRAME: 3 }));
vi.mock("./loading-screen", () => ({ nextFrame: async () => {}, sleep: async () => {} }));
vi.mock("../render/track-view", () => ({ TrackView: { whenBuilt: async () => {} } }));
vi.mock("../render/piece-cache", () => ({ saveCached: async () => {} }));

const PROP = { kind: "prop", asset: "tree", label: "Tree" } as unknown as TrayItem;
const TRAIN = { kind: "train", cars: ["engine"], label: "Engine" } as unknown as TrayItem;

afterEach(() => vi.unstubAllGlobals());

describe("a tray picture drawn on demand", () => {
  it("lost with the drawing: nothing thrown, and drawn when it's next asked for", async () => {
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
    vi.stubGlobal("window", globalThis);
    const unhandled: unknown[] = [];
    const heard = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", heard);
    const shown: string[] = [];
    const game = { drawingLost: false, propLibrary: { load: async () => ({ parts: [] }) } } as unknown as Game;
    const pictures = new TrayPictures({ game, hud: () => ({ setThumbnail: (k: string) => shown.push(k) }) as unknown as Hud, pictureCame: () => {} }, null);
    const ask = async () => {
      pictures.want([PROP, TRAIN], "tray");
      await new Promise((r) => setTimeout(r, 50));
    };
    lost = true;
    await ask();
    process.off("unhandledRejection", heard);
    expect(unhandled).toEqual([]);
    expect(shown).toEqual([]);
    lost = false;
    await ask();
    expect(shown.sort()).toEqual([trayKey(PROP), trayKey(TRAIN)].sort());
  });
});

describe("the industries' tray pictures", () => {
  it("once all are drawn, the yards kept to draw them are let go (17 MB of a phone's memory), and not before", async () => {
    vi.stubGlobal("window", globalThis);
    lost = false;
    let drawn = 0;
    const freedAt: number[] = [];
    const game = { drawingLost: false, settled: async () => {}, depotView: { forgetModels: () => freedAt.push(drawn) } } as unknown as Game;
    const pictures = new TrayPictures({ game, hud: () => ({ setThumbnail: () => drawn++ }) as unknown as Hud, pictureCame: () => {} }, null);
    pictures.drawIndustries(async () => {});
    await pictures.traySaved;
    expect(drawn).toBeGreaterThan(30);
    expect(freedAt).toEqual([drawn]);
  });
});

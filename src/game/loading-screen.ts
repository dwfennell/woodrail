import type { Object3D } from "three";
import { earlyWords } from "../i18n/early";
import { loadModelSet } from "../render/blender-models";
import { loadCached } from "../render/piece-cache";
import { useTextureCache } from "../render/textures";
import { LoadingToys, type Shelf } from "../ui/loading-toys";

export const loading = document.querySelector<HTMLDivElement>("#loading");

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The next frame drawn, or 100 ms (no frames come while the tab is hidden: never wait on them alone). */
export const nextFrame = () => Promise.race([new Promise<void>((r) => requestAnimationFrame(() => r())), sleep(100)]);

/** Say on the loading screen that the toys couldn't be fetched, with a button to try again. */
export function offerRetry(again: () => void): void {
  const box = loading?.querySelector("div");
  if (!box) return;
  // (The language may not be in yet: early.ts.)
  const { code, words } = earlyWords();
  const note = document.createElement("p");
  note.textContent = words.noToys;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "load-retry";
  button.textContent = words.tryAgain;
  note.lang = button.lang = code;
  button.addEventListener("click", () => {
    note.remove();
    button.remove();
    again();
  });
  box.append(note, button);
}

/**
 * The loading bar: each part of the loading has a share of it (the track pieces by how many are carved). It stops just
 * short of the end until the game is built. It never goes back.
 */
export const loadBar = (() => {
  const bar = loading?.querySelector<HTMLElement>(".load-bar");
  bar?.setAttribute("aria-label", earlyWords().words.loading);
  const shares = { trains: 0.15, dressing: 0.15, thumbnails: 0.05, pieces: 0.55 };
  const done: Record<keyof typeof shares, number> = { trains: 0, dressing: 0, thumbnails: 0, pieces: 0 };
  let shown = 0;
  const show = (p: number) => {
    if (p <= shown) return;
    shown = p;
    bar?.style.setProperty("--p", p.toFixed(3));
    bar?.setAttribute("aria-valuenow", String(Math.round(p * 100)));
  };
  return {
    /** How far along a part is (0 to 1). */
    set(part: keyof typeof shares, fraction: number): void {
      done[part] = Math.max(done[part], fraction);
      show((Object.keys(shares) as (keyof typeof shares)[]).reduce((p, k) => p + shares[k] * done[k], 0));
    },
    /**
     * The map's about to be built: seconds of work in one go (two tasks of ~4.7 s each on a phone at 4× CPU), when the
     * page can't redraw the bar, so it stood still at three quarters. Sent on its way to `to` now, slowly and slowing
     * (index.html's `.creep`: a transform, which the compositor carries on moving while the page is busy), it's still
     * moving when the build ends; `finish` then takes it to the end quickly. One CSS transition, done when it's there.
     */
    creep(to: number): void {
      bar?.classList.add("creep");
      show(to);
    },
    finish: () => {
      bar?.classList.remove("creep");
      show(1);
    },
  };
})();

/**
 * The wood's and felt's generated textures, as an earlier visit to this build made them: read first thing, so the
 * loading screen's toys and the map use them (what's made afresh is kept after the map's built).
 */
export const texturesKept = loadCached<Map<string, Uint8ClampedArray[]>>("textures", __BUILD_ID__).then((t) => useTextureCache(t));

/** Toys hopping onto the loading screen as their models arrive (none if WebGL won't start for it). */
export const toys = ((): LoadingToys | null => {
  const canvas = loading?.querySelector<HTMLCanvasElement>(".loading-toys");
  if (!canvas) return null;
  try {
    return new LoadingToys(canvas);
  } catch {
    canvas.remove();
    return null;
  }
})();

/** The loading screen's people and street furniture laid out (held back till the map's built). */
let toysEntry: Promise<void> = Promise.resolve();

if (toys) {
  // One after another: the train, then the platform's folk, then the street's furniture.
  const pop = async (models: Map<string, Object3D>, shelf: Shelf, list: [string, Record<string, string>?][]) => {
    // (After the kept textures are read: the first toy makes the materials.)
    await texturesKept;
    for (const [id, slots] of list) {
      const model = models.get(id);
      if (model) toys.add(model, shelf, slots);
      await new Promise((r) => setTimeout(r, 180));
    }
  };
  toysEntry = (async () => {
    try {
      const trains = loadModelSet("trains");
      const dressing = loadModelSet("dressing", true);
      await pop(await trains, "train", [["engine-classic"], ["passenger-classic"], ["passenger-dining"], ["hopper-classic"], ["timber-classic"], ["caboose-classic"]]);
      // The people and the street's furniture, each shelf laid out whole, to hop in one by one in place once the map's
      // built (see `entryPlayed`).
      const dressed = await dressing;
      const row = (list: [string, Record<string, string>?][]) =>
        list.flatMap(([id, slots]) => {
          const model = dressed.get(id);
          return model ? [{ model, slots }] : [];
        });
      toys.addRow(
        "folk",
        row([
          ["porter"],
          ["peg-doll-hat", { coat: "#2f6db5", hat: "#2a2b2e" }],
          ["traveller"],
          ["peg-doll", { coat: "#3f8f4e" }],
          ["conductor"],
          ["peg-doll-hat", { coat: "#e6b52c", hat: "#c8442f" }],
          ["peg-doll", { coat: "#c8442f" }],
        ]),
      );
      toys.addRow(
        "street",
        row([
          ["lamp"],
          ["bench"],
          ["postbox"],
          ["planter", { flower0: "#d9443a", flower1: "#e6b52c", flower2: "#e98aa8", flower3: "#f3ead8" }],
          ["fountain"],
          ["phone"],
          ["busstop"],
          ["lamp"],
        ]),
      );
    } catch {
      // The loading screen says so itself (see offerRetry).
    }
  })();
}

/**
 * The map's built: the toys' entry plays to its end before the loading screen moves on. The people and the street's
 * furniture hop in only now, once the map's first frames are drawn (the building would stall them mid-hop), and the
 * wait is short and capped, so a quick load never hangs here.
 */
export async function entryPlayed(): Promise<void> {
  await nextFrame();
  await nextFrame();
  // Laid out by now, unless their models are slow (then they're skipped).
  await Promise.race([toysEntry, sleep(800)]);
  toys?.release(120);
  await sleep(Math.min(3000, Math.max(0, (toys?.doneAt ?? 0) - performance.now())));
}

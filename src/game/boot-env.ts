import { CrashReporter } from "../feedback/crash";
import { type Msg, msg } from "../i18n";
import { mapSettingsOf } from "../landscape";
import { mapCode, parseMapCode, type MapSettings } from "../landscape/water";
import { BackupStore } from "../persist/backups";
import { cloudSupported, CloudSync, WorkerBackend, type SyncNote } from "../persist/cloud";
import { claimPage, openElsewhere } from "../persist/page-claim";
import { gameMerger } from "../persist/progress-merge";
import { describeLoad, GAME_SLOT_KEYS, loadFromStorage, modeKeys, OLDER_SAVE, PROGRESS_KEYS, reportLine, SAVE_VERSION } from "../persist/save";
import { SlotStore } from "../persist/slots";
import { browserLanguage, currentLanguage } from "../i18n/choose";
import { openGameSave, type SaveSafety } from "../persist/startup";
import { storageMayNotLast } from "../persist/storage-life";
import { WriteGuard } from "../persist/write-guard";
import { pageStats } from "../stats/stats";
import type { GameWorld } from "./game";
import { loadLastMode, type GameMode } from "./modes";
import { buildStarterWorld, createWorld } from "./world";

/** At most this many on-demand pictures drawn a frame (each read back later, without waiting). */
export const PICTURES_A_FRAME = 4;

/** How long (ms) an engine's status must hold before its card shows it (so it doesn't flicker between steps). */
export const STATUS_HOLD_MS = 600;

export const RESUME_KEY = "woodrail.resume";

/** How long after start-up the open game's backup is taken (ms): off the loading's path, the keys as they loaded. */
export const BACKUP_AFTER_MS = 4000;

/** How long the game waits on the cloud check, past its own loading (ms): a slow cloud never holds it up. */
export const CLOUD_WAIT_MS = 3000;
export type CloudNotes = Partial<Record<GameMode, SyncNote>>;

/** A cloud note to say after a reload (`CloudSync.onTaken`), in session storage. */
export const CLOUD_NOTE_KEY = "woodrail.cloud.note";

/** What a cloud check did to a mode's railway, as a toast (`say`). */
export const CLOUD_NOTES: Record<Exclude<SyncNote, null>, Msg> = {
  "took-cloud": msg("Loaded your newer railway from the cloud. The one from this device is kept: ☰ Cloud save to bring it back."),
  "kept-here": msg("Kept this railway: it's newer than the cloud's. The cloud's copy is kept too: ☰ Cloud save to bring it back."),
  "both-changed": msg("This railway was changed on another device too. You're playing the newer one; the other is kept: ☰ Cloud save to bring it back."),
  "other-game": msg("A game from your other device is in Your games (☰ Your games)."),
  newer: msg("Your railway online was saved by a newer Woodrail: reload the page to update, and carry on with it."),
};

/** A one-off flag kept in the browser (a hint seen); false where storage isn't there. */
export function loadFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function saveFlag(key: string): void {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // No storage: shown again next time.
  }
}

/**
 * A map asked for in the link (`#seed-` and a map code: `#seed-12345`), to share or replay a particular map: its land
 * as such a link has always made it (Hilly, Some water, the sea), or as the code says (`#seed-12345-gentle-water-lots`,
 * `-nocoast`: `mapCode`, the code the game shows for a map).
 */
export function linkedSeed(): MapSettings | null {
  const m = /^#seed-(.+)$/.exec(location.hash);
  return m ? parseMapCode(m[1]) : null;
}

/** Reload the page, then go straight back into this mode (saved first) rather than to the title. */
export function reloadInto(mode: GameMode, url?: string): void {
  try {
    sessionStorage.setItem(RESUME_KEY, mode);
  } catch {
    // No session storage: the title, as before.
  }
  if (url) location.replace(url);
  else location.reload();
}

/** The mode a reload from play asked to go straight back into (once), or null. */
export function takeResume(): string | null {
  try {
    const m = sessionStorage.getItem(RESUME_KEY);
    sessionStorage.removeItem(RESUME_KEY);
    return m;
  } catch {
    return null;
  }
}

/** The note a reload left to say, if any (taken once). */
export function takeCloudNote(): CloudNotes {
  try {
    const raw = sessionStorage.getItem(CLOUD_NOTE_KEY);
    sessionStorage.removeItem(CLOUD_NOTE_KEY);
    const n = raw ? (JSON.parse(raw) as { mode?: unknown; note?: unknown }) : null;
    if (n && (n.mode === "sandbox" || n.mode === "game") && typeof n.note === "string" && n.note in CLOUD_NOTES) return { [n.mode]: n.note as SyncNote };
  } catch {
    // none
  }
  return {};
}

// The railway is this page's from here on, an older tab's no more: before anything of it is read or written.
claimPage();

/** `localStorage` for what writes the railways' keys: not once a newer tab has them (as if there was no room). */
const ownStorage = (s: Storage) => ({
  getItem: (k: string) => s.getItem(k),
  setItem: (k: string, v: string) => {
    if (openElsewhere()) throw new Error("the railway is open in another tab");
    s.setItem(k, v);
  },
  removeItem: (k: string) => {
    if (!openElsewhere()) s.removeItem(k);
  },
});

/**
 * Game mode's games ("Your games": persist/slots.ts): the open one in the game's keys, the others parked. Mended (an
 * old single save made game 1) before anything reads them, the cloud too.
 */
export const slotStorage = {
  getItem: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k: string, v: string) => ownStorage(localStorage).setItem(k, v),
  removeItem: (k: string) => {
    try {
      ownStorage(localStorage).removeItem(k);
    } catch {
      // no storage
    }
  },
};
export const slots = new SlotStore(slotStorage, GAME_SLOT_KEYS);
slots.startUp();

/**
 * Save safety (spec docs/superpowers/specs/2026-11-26-save-safety.md): each Game game's last good copies (`BackupStore`,
 * beside Your games), and the write guard on Game mode's autosave. What it says goes to the HUD's toasts once the game
 * is made (`setSayToPlayer`).
 */
let sayToPlayer: (text: string) => void = (text) => console.warn(`Woodrail: ${text}`);
export function setSayToPlayer(fn: (text: string) => void): void {
  sayToPlayer = fn;
}
export const saveSafety: SaveSafety = { guard: new WriteGuard(), backups: new BackupStore(slotStorage, GAME_SLOT_KEYS), say: (text) => sayToPlayer(text) };

/**
 * Cloud saves (see persist/cloud.ts), in a build with a cloud to save to (`VITE_CLOUD_URL`; not the artifact build):
 * else null, and nothing of them shows.
 */
export const cloud = ((): CloudSync | null => {
  const url = import.meta.env.VITE_CLOUD_URL as string | undefined;
  if (!url || !cloudSupported()) return null;
  try {
    return new CloudSync({
      backend: new WorkerBackend(url, __BUILD_ID__ || "dev"),
      storage: ownStorage(localStorage),
      stopped: openElsewhere,
      keys: { sandbox: modeKeys("sandbox"), game: modeKeys("game") },
      saveVersion: SAVE_VERSION,
      merge: gameMerger(PROGRESS_KEYS),
      auto: true,
      freeRoom: () => saveSafety.backups.freeOne(),
      slots: {
        isOther: (m, keys) => m === "game" && slots.isOther(keys),
        // (The copy parked here first kept as an earlier version of it: edits made here may never have gone up.)
        keepOther: async (m, keys, at) => m !== "game" || (await slots.keepOther(keys, at, async (id, was) => (await saveSafety.backups.take(id, was, "replaced")) !== null)),
        parkOpen: async (m) => m !== "game" || (await slots.park()),
      },
    });
  } catch {
    // No storage.
    return null;
  }
})();

/**
 * Where cloud saves are used: on itch.io (the itch build, `VITE_ITCH`), and whether this browser may forget the page's
 * saves and the code with them (an iPhone's or iPad's, in itch's frame: storage-life.ts). Said on the card and the title.
 */
// (Dev only, for e2e:cloud's `itch` group: `?itch` on the page plays the itch build's part, the frame and all.)
export const cloudWhere = { itch: import.meta.env.VITE_ITCH === "1" || (import.meta.env.DEV && new URLSearchParams(location.search).has("itch")), mayForget: storageMayNotLast() };

/**
 * "Help improve Woodrail": anonymous play stats, opt-in (see stats/stats.ts and docs/stats.md). They go to the cloud
 * Worker: `VITE_STATS_URL`, else `VITE_CLOUD_URL` (the itch release sets both). Neither: no stats.
 */
export const stats = pageStats(((import.meta.env.VITE_STATS_URL ?? import.meta.env.VITE_CLOUD_URL ?? "") as string).trim(), __BUILD_ID__ || "dev", () => ({ lang: currentLanguage().code, browser: browserLanguage(navigator.languages ?? []) }));
addEventListener("error", (e) => stats.record({ e: "error", msg: String(e.message || e.error || "error").slice(0, 200) }));
addEventListener("unhandledrejection", (e) => stats.record({ e: "error", msg: String((e.reason as Error | undefined)?.message ?? e.reason).slice(0, 200) }));

/**
 * Crash reports (feedback/crash.ts): an uncaught error or a lost drawing, one a session, to the Worker feedback goes to
 * (none in a build without one). Listening from here, before the game is made, so a failure while loading is sent too.
 */
const crashUrl = ((import.meta.env.VITE_FEEDBACK_URL || import.meta.env.VITE_STATS_URL || import.meta.env.VITE_CLOUD_URL || "") as string).trim();
/** What the crash report says of the drawing, once the game is made. */
let crashDrawing = (): { pixelRatio: number; quality: string } => ({ pixelRatio: 0, quality: "" });
export function setCrashDrawing(fn: () => { pixelRatio: number; quality: string }): void {
  crashDrawing = fn;
}
export const crashes = crashUrl
  ? new CrashReporter(crashUrl, () => ({
      build: __BUILD_ID__ || "dev",
      userAgent: navigator.userAgent,
      screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio },
      ...crashDrawing(),
    }))
  : null;
crashes?.listen();

/** The cloud's copies checked against this device's while the game loads, so a newer one is the one loaded. */
export const cloudStarted = cloud ? cloud.start().catch(() => ({})) : Promise.resolve({});

/** Mutable start-up flags handed into `boot()`. */
export const bootState: {
  /** The autosave was from an older version of the game (turned away: a fresh map instead). The game says so. */
  olderSave: boolean;
  /** The open game's save couldn't be loaded at start-up: what the game says, once, as it's entered. */
  unreadableNote: string | null;
  /** The open game loaded, but not all of it (`LoadReport`): what's said as it's entered, once, and sent as a crash report. */
  lossyLoad: { say: string; line: string } | null;
  /** The open game loaded cleanly: its backup, taken a little after the game starts (`BackupStore`). */
  backupAtLoad: (() => Promise<unknown>) | null;
} = {
  olderSave: false,
  unreadableNote: null,
  lossyLoad: null,
  backupAtLoad: null,
};

/** At start-up: the open Game save loaded once, one that won't load kept and never saved over (`openGameSave`). */
export async function keepUnreadableGame(): Promise<ReturnType<typeof loadFromStorage>> {
  const { saved, note, report, backup } = await openGameSave(slots, saveSafety);
  bootState.unreadableNote = note;
  bootState.backupAtLoad = backup;
  const say = describeLoad(report);
  if (say) {
    bootState.lossyLoad = { say, line: reportLine(report) };
    console.warn(`Woodrail: the game's save loaded lossily: ${bootState.lossyLoad.line}`);
  }
  return saved;
}

/**
 * The world to open with. A linked map opens in Sandbox (fresh, unless the sandbox autosave is already that map, so
 * reloading keeps your track); otherwise the last mode's autosave, or the starter map.
 */
export function initialWorld(game: ReturnType<typeof loadFromStorage> | undefined = undefined): { world: GameWorld; mode: GameMode; linked: boolean; fromSave: boolean } {
  const link = linkedSeed();
  const mode = link !== null ? "sandbox" : loadLastMode();
  // Reloaded from play (graphics switched, an update taken): straight back into the game, past the title (not when
  // the game's save couldn't be opened: the title, and the note why).
  const resumed = takeResume() === mode && bootState.unreadableNote === null;
  const saved = mode === "game" && game !== undefined ? game : loadFromStorage(mode);
  if (saved && !saved.ok) console.warn(`Woodrail: ignoring ${mode} autosave (${saved.error})`);
  if (saved && !saved.ok && saved.error === OLDER_SAVE && bootState.unreadableNote === null) bootState.olderSave = true;
  if (link !== null) {
    const was = saved?.ok ? saved.value.landscape : null;
    const same = !!was && !was.starter && mapCode(mapSettingsOf(was)) === mapCode(link);
    return { world: same && saved?.ok ? saved.value : createWorld(link.seed, false, true, false, link), mode, linked: true, fromSave: same };
  }
  return { world: saved?.ok ? saved.value : buildStarterWorld(mode === "game"), mode, linked: resumed, fromSave: !!saved?.ok };
}

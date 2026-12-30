import type { Editor } from "../editor/editor";
import { tr } from "../i18n";
import { mapText } from "../persist/bug-map";
import type { EditKind } from "../persist/cloud";
import { AutosaveGate, autosaveKey } from "../persist/autosave-gate";
import { openElsewhere } from "../persist/page-claim";
import { savesLocked, saveSession, saveToStorage, storageReads } from "../persist/save";
import { nameOfLand, PICTURE_MAX_CHARS } from "../persist/slots";
import { autosaveGame } from "../persist/startup";
import { showCode } from "../persist/sync-code";
import { ActiveClock } from "../stats/active";
import { keepCodeText } from "../ui/cloud-card";
import { smallPicture } from "../ui/games-sheet";
import type { AppContext } from "./app-context";
import { cloud, cloudWhere, saveSafety, slots, stats } from "./boot-env";
import type { Journal } from "./journal";
import { sleep } from "./loading-screen";
import type { SituationTracker } from "./situation-tips";

/** When Your games' goals and coins for the open game are noted (`save`): at most this often. */
const FACTS_EVERY_MS = 30_000;
/** The open game's picture after a layout edit: at most this often. */
const PICTURE_EVERY_MS = 120_000;

export interface SaveHost extends AppContext {
  /** A mode is open and being played (false while the title is up). */
  readonly playing: () => boolean;
  /** Another game is being opened or made (Your games): nothing's saved meanwhile, its keys are being written. */
  readonly switching: () => boolean;
  /** The editor (made again by a new game or a load): an edit the player could undo turns cloud saves on. */
  readonly editor: () => Editor;
  readonly journal: () => Journal;
  readonly situations: () => SituationTracker;
  /** Open ☰ Cloud save (once it's made, in play). */
  readonly openCloudCard: () => void;
  /** Say the railway is open in another tab, till it's closed or the page reloaded. */
  readonly openElsewhere: () => void;
  /** A layout edit in Game mode: the railway snapshots told (stats/snapshots.ts). */
  readonly snapshotEdited: () => void;
  /** The goals done, for the stats' "end". */
  readonly goalsDone: () => number;
}

/**
 * Saving, pulled out of `main.ts`: a save soon after a change (`scheduleSave`), the save itself (`save`: the mode's
 * railway and session; Game mode's progress, and Your games' facts and picture), the 5 s autosave when something
 * changed (`AutosaveGate`), saved once on the way out of the page, and the stretch of play the stats count.
 *
 * Made where `boot()` made these; `listen()` sets the timer and the page's listeners where `boot()` set them.
 */
export class SaveController {
  /** The save waiting after a change (`scheduleSave`), 600 ms on. */
  private saveTimer = 0;
  /** Whether the 5 s autosave has anything to write (paused or idle: nothing, `AutosaveGate`). */
  private readonly autosaveGate = new AutosaveGate();
  /** When Your games' goals and coins for the open game were last noted (`save`). */
  private factsAt = -Infinity;
  /** When the open game's picture was last asked for (after a layout edit: at most this often). */
  private pictureAt = -Infinity;
  /** Game mode's progress as last saved, to tell when the game made some on its own (null: not yet, a new game). */
  progressSig: string | null = null;
  /** A game just made (`newGameBeside`), named after its map once that's made. */
  namePending: string | null = null;
  /** When this stretch of play began (in view, a mode open), for the stats' "end" (ms), or null: not playing. */
  stretchFrom: number | null = null;
  /** Inputs, for the stats' active minutes (src/stats/active.ts): a subtraction each, nothing kept. */
  private readonly activeClock = new ActiveClock();
  /** Saved on the way out of the page already: not again till it's back in view. */
  private savedOnLeaving = false;
  /** The player was told the railway doesn't fit in this device's storage (once a page: the autosave tries on). */
  private toldFull = false;
  /** The player was told the railway is a newer tab's now (`elsewhere`). */
  private toldElsewhere = false;

  constructor(private readonly host: SaveHost) {}

  /**
   * Has a newer tab the railway now (`persist/page-claim.ts`)? Then nothing of it is saved from here, and the player is
   * told: once, or each time for something they ask for that can't be done (`asked`).
   */
  elsewhere(asked = false): boolean {
    if (!openElsewhere()) return false;
    if (asked || !this.toldElsewhere) this.host.openElsewhere();
    this.toldElsewhere = true;
    return true;
  }

  /**
   * Save soon after a change. `kind`: the player's edit (`layout`), or the game's progress (deliveries, research,
   * boats, growth): what the cloud sends, and which wins a conflict (`CloudSync`). The 5 s save of the clock and the
   * trains rolling on isn't an edit.
   */
  scheduleSave(kind: EditKind = "layout"): void {
    if (this.elsewhere()) return;
    const { hud } = this.host;
    const mode = this.host.mode();
    // (The first time the player builds, cloud saves come on by themselves, unless they turned them off: an edit of
    // theirs, one they could undo. A new map, the game's own deliveries and growth, aren't.)
    // Said once, with the code: it's the way back to the railway, and where the browser may forget it, the only way.
    if (kind === "layout" && this.host.editor().canUndo && cloud?.autoOn() && cloud.code) {
      const said = `${tr("Your railway now saves online. Your code: {code}.", { code: showCode(cloud.code) })} ${cloudWhere.mayForget ? keepCodeText(cloudWhere) : tr("It's in ☰ Cloud save.||the code")}`;
      hud.toast(said, false, cloudWhere.mayForget ? 15000 : 8000, () => this.host.openCloudCard());
    }
    cloud?.edited(mode, kind);
    this.autosaveGate.touch();
    if (kind === "layout" && mode === "game") {
      this.host.snapshotEdited();
      if (performance.now() - this.pictureAt > PICTURE_EVERY_MS) void this.takePicture(false);
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(this.save, 600);
  }

  /** The save waiting after a change, let go (a game being switched or left: it'd save into the wrong one). */
  cancelPending(): void {
    clearTimeout(this.saveTimer);
  }

  private autosaveNow(progressText = this.host.mode() === "game" ? JSON.stringify(this.host.progress().toJSON()) : ""): string {
    const { game } = this.host;
    return autosaveKey({ mode: this.host.mode(), slot: slots.openId, ticks: game.sim.ticks, clock: game.simSeconds, paused: game.paused, revision: game.layout.revision, progress: progressText });
  }

  /**
   * Your games' picture of the open game: a small copy of the next frame drawn (`draw`: one drawn for it now; else the
   * next one drawn anyway, which costs nothing while nothing moves). At most a moment's wait.
   */
  async takePicture(draw: boolean): Promise<void> {
    const id = slots.openId;
    // (Not while saves are locked: the map in play isn't the open game.)
    if (!id || this.host.mode() !== "game" || savesLocked("game")) return;
    this.pictureAt = performance.now();
    const shot = this.host.game.grabSmall(192, 108, draw);
    const c = draw ? await Promise.race([shot, sleep(500).then(() => null)]) : await shot;
    const url = c ? smallPicture(c, PICTURE_MAX_CHARS) : null;
    if (url && slots.openId === id) slots.setPicture(id, url);
  }

  /** The name a new game takes: its map's ("Starter map", or its code). */
  nameNewGame(): void {
    if (this.namePending === null || this.namePending !== slots.openId) return;
    slots.rename(this.namePending, nameOfLand(this.host.game.landscape));
    this.namePending = null;
    // (Its own picture with its first edit.)
    this.pictureAt = -Infinity;
  }

  /** The menu's "Copy map for a bug report": saved first, then the mode's save as text on the clipboard. */
  async copyMap(): Promise<void> {
    this.save();
    try {
      await navigator.clipboard.writeText(await mapText(this.host.mode()));
      this.host.hud.toast(tr("Copied — paste it to us"));
    } catch {
      this.host.hud.toast(tr("Couldn't copy the map here"));
    }
  }

  /** Save the railway under its mode (not while the title screen shows it turning behind: nothing is being played). */
  readonly save = (): void => {
    const { game, interaction } = this.host;
    // (Not while another game is being opened or made: its keys are being written.)
    if (!this.host.playing() || this.host.switching() || this.elsewhere()) return;
    const mode = this.host.mode();
    // (A drawn line lifted just before, waiting a frame to go down: down first, and saved with the rest.)
    interaction.flushDraw();
    const session = { clock: game.simSeconds, paused: game.paused, journal: this.host.journal().toJSON() };
    let progressText = "";
    let fits: boolean;
    if (mode !== "game") {
      // (No room: Game mode's backups make some, as for its own saves, never a game's last. Still none: the session kept
      // stays the railway's kept.)
      fits = saveToStorage(game.world, mode, () => saveSafety.backups.freeOne());
      if (fits) saveSession(mode, session);
    } else {
      // (The railway, its session tagged with the open game, and its progress: `autosaveGame`.)
      const data = this.host.progress().toJSON();
      fits = autosaveGame(game.world, slots, { ...session, situations: this.host.situations().toJSON() }, data, saveSafety);
      // (Your games' goals and coins for it: now and then.)
      if (performance.now() - this.factsAt > FACTS_EVERY_MS) {
        this.factsAt = performance.now();
        slots.noteOpen();
      }
      // Progress the game made on its own (a delivery's coins, research studied, the first flour): an edit, of the
      // progress kind, though nothing called for a save (QA: delivery coins never went up).
      const sig = JSON.stringify(data);
      if (this.progressSig !== null && sig !== this.progressSig) cloud?.edited("game", "progress");
      this.progressSig = sig;
      progressText = sig;
    }
    if (!fits && !this.toldFull && storageReads()) {
      this.toldFull = true;
      saveSafety.say(tr("Your railway can't be saved: this device's storage is full. Delete a game you don't need in Your games."));
    }
    // (Written, unless a kept copy is being made first: then the next autosave writes.)
    if (!saveSafety.pending) this.autosaveGate.saved(this.autosaveNow(progressText), game.sim);
  };

  /** A stretch of play over (left for the title, or the page hidden): how long it was, in the stats. */
  endStretch(): void {
    if (this.stretchFrom === null) return;
    const now = performance.now();
    const ms = now - this.stretchFrom;
    const minutes = Math.round(ms / 6000) / 10;
    // (Of those, the time someone was at it: not a game left open in view; `ActiveClock`.)
    const active = Math.min(minutes, Math.round(this.activeClock.end(now, this.stretchFrom) / 6000) / 10);
    this.stretchFrom = null;
    const mode = this.host.mode();
    // (Your games: the time played, and when.)
    if (mode === "game" && !savesLocked("game")) slots.noteOpen({ addMs: ms, played: Date.now() });
    if (minutes > 0) stats.record(mode === "game" ? { e: "end", mode, minutes, active, goals: this.host.goalsDone() } : { e: "end", mode, minutes, active });
  }

  /** Hidden, or leaving the page: saved once on the way out, and again only after the page has been back in view. */
  readonly saveOnLeaving = (): void => {
    if (this.savedOnLeaving) return;
    this.savedOnLeaving = true;
    this.save();
    void cloud?.flush(true);
    this.endStretch();
    stats.flush(true);
  };

  /**
   * The 5 s autosave, and the page's listeners: a click or key (the autosave has something to write), hidden or left
   * (saved on the way out), shown again (a new stretch of play), back online (what's waiting goes up).
   */
  listen(): void {
    const { game } = this.host;
    // Save train positions periodically and when the page is hidden; paused or idle, only when something changed
    // (`AutosaveGate`: the sim ran, the track or the pause changed, a save was asked for, or the player clicked or typed).
    setInterval(() => {
      // (Only while playing, as `save` itself: the key reads Game mode's progress, set up after this.)
      if (this.host.playing() && !this.host.switching() && this.autosaveGate.due(this.autosaveNow(), game.sim)) this.save();
    }, 5000);
    for (const type of ["click", "keydown", "change"]) window.addEventListener(type, () => this.autosaveGate.touch(), { capture: true, passive: true });
    const noteInput = (): void => this.activeClock.input(performance.now(), this.stretchFrom);
    for (const type of ["pointerdown", "pointermove", "keydown", "wheel"] as const) addEventListener(type, noteInput, { capture: true, passive: true });
    // Hidden, or leaving the page (closed, reloaded: some browsers report only one of the two, Chrome both): saved
    // once on the way out, and again only after the page has been back in view.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.saveOnLeaving();
      else {
        this.savedOnLeaving = false;
        // (Back to an old tab: told at once, before anything's built in it, on the title too.)
        this.elsewhere();
        if (this.host.playing()) this.stretchFrom = performance.now();
      }
    });
    addEventListener("pagehide", this.saveOnLeaving);
    // Back (a page kept by the browser, shown again: pagehide ended its stretch of play): a new stretch, as when it's
    // shown again after hiding. (Only on visibilitychange before: play after a pagehide and pageshow wasn't counted, and
    // e2e:stats' last plain count hung on whether the browser also sent a visibilitychange, 2026-11-27 CI.)
    addEventListener("pageshow", () => {
      this.savedOnLeaving = false;
      if (this.host.playing() && this.stretchFrom === null) this.stretchFrom = performance.now();
    });
    // Back online: what's waiting goes up.
    addEventListener("online", () => void cloud?.flush());
  }
}

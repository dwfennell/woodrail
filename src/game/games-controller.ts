import { readMapText } from "../persist/bug-map";
import { deserializeWorld, GAME_SLOT_KEYS, hasSave, OLDER_SAVE } from "../persist/save";
import { gameLabel, NO_ROOM } from "../persist/slots";
import { savesForNewGame } from "../persist/startup";
import { GamesSheet } from "../ui/games-sheet";
import type { NewGameChoices } from "../ui/new-game";
import type { TitleScreen } from "../ui/title";
import type { AppContext } from "./app-context";
import { cloud, reloadInto, saveSafety, slots } from "./boot-env";
import { sleep } from "./loading-screen";
import { saveLastMode, type GameMode } from "./modes";
import type { SaveController } from "./save-controller";
import { monthShort, say, tr } from "../i18n";

export interface GamesHost extends AppContext {
  readonly title: TitleScreen;
  readonly saving: SaveController;
  /** A mode is open and being played (false while the title is up); set false as another game takes the page. */
  readonly playing: () => boolean;
  readonly setPlaying: (on: boolean) => void;
  /** Another game is being opened or made: nothing's saved meanwhile. */
  readonly setSwitching: (on: boolean) => void;
  /** The title's cards as storage has them now. */
  readonly showTitleCards: () => void;
  /** Start playing a mode (fresh: a new map from the choices and seed). */
  readonly play: (next: GameMode, fresh: boolean, choices?: NewGameChoices, seed?: number) => void;
  /** A new Game-mode map in play now. */
  readonly newGame: (choices: NewGameChoices, seed: number) => void;
}

/**
 * Your games (every Game-mode game kept on the device), pulled out of `main.ts`: its sheet, a game opened (the one in
 * play saved and parked, the page started again on the other), a new game beside the others, Continue, and an earlier
 * version restored as a game or over one.
 *
 * Made where `boot()` made the sheet (its element's place in the page).
 */
export class GamesController {
  private readonly sheet: GamesSheet;
  /** Paused or not when Your games was opened in play (it pauses the game: nothing's drawn behind it). */
  private gamesPaused = false;

  /** Your games is open. */
  get open(): boolean {
    return this.sheet.shown;
  }

  constructor(private readonly host: GamesHost) {
    const { game, hud, title } = host;
    /** Your games: every Game-mode game kept on the device. */
    this.sheet = new GamesSheet(document.body, {
      list: () => slots.list(),
      picture: (id) => slots.picture(id),
      playing: () => (host.playing() && host.mode() === "game" ? slots.openId : null),
      open: (id) => this.openGame(id),
      rename: (id, name) => slots.rename(id, name),
      copy: async (id) => {
        // (The open game as it is now.)
        if (host.playing() && host.mode() === "game" && id === slots.openId) host.saving.save();
        const r = await slots.copy(id);
        return r.ok ? undefined : say(r.error);
      },
      remove: (id) => {
        slots.remove(id);
        saveSafety.backups.removeGame(id);
        if (title.shown) host.showTitleCards();
      },
      addFromText: async (text) => {
        const copy = await readMapText(text);
        if (!copy) return { ok: false, say: tr("That isn't a copied map: paste the whole text, from woodrail-map:1: to its end.") };
        if (copy.mode !== "game") return { ok: false, say: tr("That's a Sandbox map: only Game maps can be added to Your games.") };
        const raw = copy.keys[GAME_SLOT_KEYS.save];
        let refused: string | null = tr("This version of the game can't open that map (it has no railway).");
        if (raw !== undefined)
          try {
            const r = deserializeWorld(JSON.parse(raw), { sandbox: false });
            refused = r.ok ? null : r.error === OLDER_SAVE ? tr("This version of the game can't open that map (older version).") : tr("This version of the game can't open that map ({why}).||why: a fault's technical name, always in English: leave it out", { why: r.error });
          } catch {
            refused = tr("This version of the game can't open that map (it isn't valid).");
          }
        if (refused !== null) return { ok: false, say: refused };
        const r = await slots.add(copy.keys);
        if (!r.ok) return { ok: false, say: say(r.error) };
        if (title.shown) host.showTitleCards();
        return { ok: true, say: tr("Added “{name}”. Open it to play.", { name: gameLabel(r.value.name) }) };
      },
      closed: () => {
        if (host.playing()) game.paused = this.gamesPaused;
        hud.setPaused(game.paused);
      },
      earlier: (id) => saveSafety.backups.list(id),
      restoreAsGame: async (id, n) => {
        const keys = await saveSafety.backups.read(id, n);
        if (!keys) return { ok: false, say: tr("That copy couldn't be read back.") };
        const at = saveSafety.backups.list(id).find((b) => b.n === n)?.at ?? Date.now();
        const d = new Date(at);
        const r = await slots.add(keys, `${d.getDate()} ${monthShort(d.getMonth())} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
        if (!r.ok) return { ok: false, say: say(r.error) };
        if (title.shown) host.showTitleCards();
        return { ok: true, say: tr("Added “{name}”. Open it to play.", { name: gameLabel(r.value.name) }) };
      },
      restoreOver: (id, n) => this.restoreOver(id, n),
    });
  }

  /** The game's keys handed to another game: the page started again on it, straight into Game mode. */
  private leaveFor(): void {
    // (The game opened goes up to the cloud: it carries the game played last.)
    cloud?.edited("game");
    this.host.setPlaying(false);
    this.host.saving.cancelPending();
    saveLastMode("game");
    reloadInto("game");
  }

  /**
   * Your games' Replace on an earlier version: the game as it is now kept as a `replaced` copy first (read back: with
   * no room for it, nothing's replaced), then its keys written (the open game's page starting again on them).
   */
  private async restoreOver(id: string, n: number): Promise<{ ok: boolean; say: string }> {
    const keys = await saveSafety.backups.read(id, n);
    if (!keys) return { ok: false, say: tr("That copy couldn't be read back.") };
    if (this.host.saving.elsewhere(true)) return { ok: false, say: "" };
    const isOpen = id === slots.openId;
    if (isOpen && this.host.playing() && this.host.mode() === "game") this.host.saving.save();
    const now = await slots.keysOf(id);
    if (now && !(await saveSafety.backups.take(id, now, "replaced"))) return { ok: false, say: tr("No room to keep the game as it is now, so nothing was replaced: delete a game first.") };
    if (isOpen) {
      await this.flushCloud();
      this.host.setSwitching(true);
    }
    const r = await slots.replace(id, keys);
    if (!r.ok) {
      this.host.setSwitching(false);
      return { ok: false, say: say(r.error) };
    }
    if (!isOpen) return { ok: true, say: tr("Replaced. What it was is kept as an earlier version.") };
    cloud?.edited("game");
    this.host.setPlaying(false);
    this.host.saving.cancelPending();
    saveLastMode("game");
    reloadInto("game");
    return { ok: true, say: "" };
  }

  /** Open Your games (in play, it pauses the game: nothing's drawn behind it), with a note to say, if any. */
  openGames(note?: string): void {
    const { game } = this.host;
    if (this.host.playing()) {
      this.gamesPaused = game.paused;
      game.paused = true;
    }
    this.sheet.open();
    this.host.saving.elsewhere(true);
    if (note) this.sheet.say(note);
  }

  /** Before another game takes the game's keys: the open one's edits not yet sent go up (a moment's wait at most). */
  private async flushCloud(): Promise<void> {
    if (cloud?.code) await Promise.race([cloud.flush().catch(() => {}), sleep(3000)]);
  }

  /** Game's Continue: the game played last (opened first if it isn't the one in the game's keys). */
  continueGame(): void {
    const last = slots.list()[0];
    if (!last || last.id === slots.openId) this.host.play("game", false);
    else void this.openGame(last.id).then((said) => said && this.openGames(said));
  }

  /**
   * Open a game from Your games: the one in play, saved, parked (its picture taken), the other's keys written in, and
   * the page started again on it, straight into Game mode. A message back: it couldn't (nothing changed).
   */
  private async openGame(id: string): Promise<string | void> {
    const { saving } = this.host;
    const inPlay = this.host.playing() && this.host.mode() === "game";
    if (id === slots.openId) {
      this.sheet.close();
      if (!inPlay) this.host.play("game", false);
      return;
    }
    if (saving.elsewhere(true)) return;
    if (inPlay) {
      saving.save();
      await saving.takePicture(true);
      saving.endStretch();
    }
    await this.flushCloud();
    this.host.setSwitching(true);
    const r = await slots.open(id);
    if (!r.ok) {
      this.host.setSwitching(false);
      if (inPlay) saving.stretchFrom = performance.now();
      return say(r.error);
    }
    this.leaveFor();
  }

  /**
   * New game (the title's, ☰'s): a new game beside the others, the one in play kept in Your games (parked, its picture
   * taken). No room for it: nothing changes, and Your games says so (a game can be deleted there).
   */
  async newGameBeside(c: NewGameChoices, seed: number): Promise<void> {
    const { saving } = this.host;
    if (saving.elsewhere(true)) return;
    const inPlay = this.host.playing() && this.host.mode() === "game";
    if (inPlay) {
      saving.save();
      await saving.takePicture(true);
    }
    await this.flushCloud();
    // (A save there that no game is open for, one that wouldn't load: a game first, so it's parked with the rest. It
    // can't be, the index not fitting: nothing's begun, as its keys would be cleared.)
    if (slots.openId === null) slots.startUp();
    if (slots.openId === null && hasSave("game")) {
      this.openGames(say(NO_ROOM));
      return;
    }
    this.host.setSwitching(true);
    // not shown: its name till its map is made (`nameNewGame`); Your games says it with `gameLabel`
    const r = await slots.beginNew("New game");
    this.host.setSwitching(false);
    if (!r.ok) {
      this.openGames(say(r.error));
      return;
    }
    savesForNewGame(saveSafety);
    saving.namePending = r.value;
    if (inPlay) {
      saving.endStretch();
      saving.stretchFrom = performance.now();
      this.host.newGame(c, seed);
    } else this.host.play("game", true, c, seed);
  }
}

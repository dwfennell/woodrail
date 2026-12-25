import { Group, Mesh } from "three";
import type { DepotRole } from "../economy";
import type { PropModel } from "../render/props/library";
import { saveCached } from "../render/piece-cache";
import { renderThumbnails, renderThumbnailsAsync, ThumbnailStudio, type ThumbnailSubject } from "../render/thumbnails";
import { TrackView } from "../render/track-view";
import { kitOf, type PieceTypeId } from "../track";
import type { Hud } from "../ui/hud";
import { TITLE_ART_PIECE, TITLE_ART_TRAIN } from "../ui/title";
import { INDUSTRY_ITEMS, ONE_WAY_SIGNAL_ITEM, SIGNAL_ITEM, TRACK_ITEMS, TRAIN_ITEMS, trayKey, type TrayItem } from "../ui/tray-catalogue";
import { PICTURES_A_FRAME } from "./boot-env";
import type { Game } from "./game";
import { nextFrame, sleep } from "./loading-screen";
import { INDUSTRY_ROLE } from "./world";

/** Tray pictures drawn on end, one a frame, between two waits for a still scene, after the title's up. */
const THUMBNAIL_BATCH = 8;
/** How long (ms) such a run of tray pictures waits for the scene to be still before it's drawn anyway. */
const THUMBNAIL_STILL_WAIT_MS = 1500;
/**
 * How long (ms) a frame may spend drawing pictures asked for on demand (a shelf's, a blueprint ticket's) before the rest
 * wait for the next frame: a few a frame on a phone, so a ticket's fill in at once without a frame dropped for it.
 */
const PICTURE_BUDGET_MS = 7;

/**
 * What the pictures need of `boot()`: the game (its renderer, materials and models), and two things made after them:
 * the HUD (its tray swaps a picture in) and the blueprint board (its open ticket waits for its pictures).
 */
export interface TrayPicturesHost {
  readonly game: Game;
  readonly hud: () => Hud;
  /** A picture the blueprint board may be waiting for came. */
  readonly pictureCame: (key: string) => void;
}

/** A picture asked for: by the tray, the board, or both; `ready` once its model's fetched and built. */
type PictureJob = { item: TrayItem; tray: boolean; board: boolean; ready: boolean; model?: PropModel | null };

/**
 * Tray pictures, pulled out of `main.ts`: saved from an earlier visit to this build, or drawn now (and saved for next
 * time). The title's are drawn at once, the track and train trays' once the title's up (a batch at a time), the
 * industries' when Game mode's models are in (`ensureGameModels`, so they're never drawn from stand-ins), and those a
 * shelf or the blueprint board's open ticket shows on demand, a few a frame. Nothing runs once none are waiting.
 *
 * Made where `boot()` made these, before the HUD (which is handed `thumbnails`).
 */
export class TrayPictures {
  /** The pictures drawn, by tray key (data URLs): shared with the HUD, the title and the research picker. */
  readonly thumbnails: Map<string, string>;
  /** Start-up's tray pictures, all drawn and saved (the e2e tests wait on it before reloading). */
  traySaved: Promise<void> = Promise.resolve();
  private readonly pictureJobs = new Map<string, PictureJob>();
  private pictureFrame = 0;
  private studio: ThumbnailStudio | null = null;
  private thumbSaveTimer = 0;

  constructor(
    private readonly host: TrayPicturesHost,
    savedThumbnails: Map<string, string> | null,
  ) {
    this.thumbnails = new Map(savedThumbnails ?? []);
  }

  /** What's to be drawn among `items`: those not drawn yet. */
  private subjectsOf(items: readonly TrayItem[]): ThumbnailSubject[] {
    const { thumbnails } = this;
    return items
      .filter((item) => !thumbnails.has(trayKey(item)))
      .flatMap((item): ThumbnailSubject[] =>
        item.kind === "piece"
          ? [{ key: trayKey(item), kind: "piece" as const, type: item.type }]
          : item.kind === "train"
            ? [{ key: trayKey(item), kind: "train" as const, cars: item.cars, looks: item.looks }]
            : item.kind === "signal"
              ? [{ key: trayKey(item), kind: "signal" as const, oneWay: item.oneWay }]
              : [],
      );
  }

  private readonly withPiece = (type: PieceTypeId) => {
    const { game } = this.host;
    return type === "signal" ? game.trackView.signalModel() : INDUSTRY_ROLE[type] ? game.depotView.model(INDUSTRY_ROLE[type]) : kitOf(type) ? game.kitView.model(type) : null;
  };

  /** Draw the tray pictures not drawn yet among `items`; returns the keys drawn. */
  draw(items: readonly TrayItem[], save = true, studio?: ThumbnailStudio): string[] {
    const { game } = this.host;
    const subjects = this.subjectsOf(items);
    // (None on a lost drawing: they'd be blank, and kept. The tray shows the pieces' icons till they're drawn.)
    if (subjects.length === 0 || game.drawingLost) return [];
    const drawn = renderThumbnails(game.renderer, game.mats, subjects, this.withPiece, studio);
    for (const [k, v] of drawn) this.thumbnails.set(k, v);
    if (save) void saveCached("thumbnails", __BUILD_ID__, this.thumbnails);
    return [...drawn.keys()];
  }

  /** As `draw` (unsaved), read back without holding the main thread: the keys drawn, once they're in. */
  private async drawAsync(items: readonly TrayItem[], studio: ThumbnailStudio): Promise<string[]> {
    const { game } = this.host;
    const subjects = this.subjectsOf(items);
    if (subjects.length === 0 || game.drawingLost) return [];
    const drawn = await renderThumbnailsAsync(studio, game.mats, subjects, this.withPiece);
    for (const [k, v] of drawn) this.thumbnails.set(k, v);
    return [...drawn.keys()];
  }

  /**
   * Only the title's pictures now; the tray's are drawn after the title's up (see `startTray`), the tray showing each
   * piece's drawn icon till then.
   */
  drawTitleArt(): void {
    const isTitleArt = (item: TrayItem) => (item.kind === "piece" && item.type === TITLE_ART_PIECE) || (item.kind === "train" && trayKey(item) === `train:${TITLE_ART_TRAIN}`);
    this.draw([...TRACK_ITEMS, ...TRAIN_ITEMS].filter(isTitleArt));
  }

  /**
   * Start drawing the industries' pictures, once Game mode's models are in (`traySaved` waits for them too). The models
   * their yards are drawn with are all fetched now, together, and the pictures drawn once they're in: fetched one
   * picture at a time, they landed over many seconds, each with a frame on an idle map.
   */
  drawIndustries(yardModels: (role: DepotRole) => Promise<unknown>): void {
    const roles = INDUSTRY_ITEMS.flatMap((item) => (item.kind === "piece" && !this.thumbnails.has(trayKey(item)) ? (INDUSTRY_ROLE[item.type] ?? []) : []));
    // (One that couldn't be fetched: its picture is drawn from stand-ins, as its yard is.)
    const fetched = Promise.allSettled(roles.map(yardModels));
    // (Their yards, kept to be handed out again, let go once they're drawn: most of these industries aren't on the map.)
    const drawn = fetched.then(() => this.drawPaced(INDUSTRY_ITEMS)).finally(() => this.host.game.depotView.forgetModels());
    this.traySaved = Promise.all([this.traySaved, drawn]).then(() => {});
  }

  /** Start drawing the trays' pictures (`traySaved` settles once they're all saved). */
  startTray(): void {
    this.traySaved = Promise.all([this.traySaved, this.drawPaced([...TRACK_ITEMS, SIGNAL_ITEM, ONE_WAY_SIGNAL_ITEM, ...TRAIN_ITEMS])]).then(() => {});
  }

  /**
   * The pictures of `wanted` not saved from an earlier visit: drawn one a frame, each piece once it's carved (before, an
   * industry's was drawn with its track's stand-in, a plank with no grooves, and kept so), and saved together at the end.
   */
  private async drawPaced(wanted: readonly TrayItem[]): Promise<void> {
    const { game } = this.host;
    const items = wanted.filter((item) => !this.thumbnails.has(trayKey(item)));
    if (items.length === 0) return;
    // One a frame in one studio, each read back without waiting for the graphics card and encoded off the main thread
    // (`drawAsync`): eight at once, read back on the spot, held the game about half a second a time on a slow machine,
    // several times over a first visit. Preferably started while nothing's moving on screen, but not waiting long for
    // that (a train going round would hold them up for good).
    const studio = new ThumbnailStudio(game.renderer);
    const coming = new Set<Promise<void>>();
    for (let i = 0; i < items.length; i += THUMBNAIL_BATCH) {
      const batch = items.slice(i, i + THUMBNAIL_BATCH);
      await Promise.all(batch.map((item) => (item.kind === "piece" ? TrackView.whenBuilt(item.type) : null)));
      await Promise.race([game.settled(10), sleep(THUMBNAIL_STILL_WAIT_MS)]);
      for (const item of batch) {
        // (Not waiting for the one before to come back: on a busy map that took over two minutes for them all. A few on
        // their way at most, so the card is never handed a pile; then a frame for the game.)
        if (coming.size >= PICTURES_A_FRAME) await Promise.race(coming);
        const shot: Promise<void> = this.drawAsync([item], studio)
          .then((keys) => {
            for (const key of keys) this.drawn(key);
          })
          // (One that couldn't be read back, the drawing lost: its icon stays, and it's drawn on the next visit.)
          .catch(() => {})
          .finally(() => coming.delete(shot));
        coming.add(shot);
        await nextFrame();
      }
      // Kept as they come (a visit cut short keeps what it drew).
      this.saveSoon();
    }
    await Promise.all(coming);
    studio.dispose();
    // All drawn: saved now rather than once the pause is up.
    clearTimeout(this.thumbSaveTimer);
    this.thumbSaveTimer = 0;
    await saveCached("thumbnails", __BUILD_ID__, this.thumbnails);
  }

  // Pictures drawn on demand: catalogue models' (a kit's, a prop's) when their shelf is first shown, and those the
  // blueprint board's open ticket shows; then kept with the start-up pictures for the next visit. Every one's model is
  // fetched as soon as it's asked for (all at once), and those ready are drawn a few a frame (PICTURES_A_FRAME, within
  // PICTURE_BUDGET_MS), the open ticket's first, each read back without waiting for the graphics card and shown when
  // its pixels are in. Nothing runs once none are waiting.
  /**
   * Save the tray pictures drawn so far, 2 s after the first not yet saved (not put off by more coming: a batch every
   * second or so would put it off till the last, and a visit cut short would keep none).
   */
  private saveSoon(): void {
    if (this.thumbSaveTimer) return;
    this.thumbSaveTimer = window.setTimeout(() => {
      this.thumbSaveTimer = 0;
      void saveCached("thumbnails", __BUILD_ID__, this.thumbnails);
    }, 2000);
  }

  /** A tray picture was drawn (and kept in `thumbnails`): the tray swaps it in, and the blueprint board if it waits for it. */
  private drawn(key: string): void {
    this.host.hud().setThumbnail(key, this.thumbnails.get(key)!);
    this.host.pictureCame(key);
  }

  /**
   * Pictures wanted by the tray (`from` "tray": added to what it asked for before) or by the board's open ticket
   * ("board": replaces what it asked for before, so a ticket closed or left stops waiting for its own).
   */
  want(items: readonly TrayItem[], from: "tray" | "board"): void {
    const { game } = this.host;
    const { pictureJobs } = this;
    if (from === "board") {
      const keep = new Set(items.map(trayKey));
      for (const [key, job] of pictureJobs) {
        if (!job.board || keep.has(key)) continue;
        job.board = false;
        if (!job.tray) pictureJobs.delete(key);
      }
    }
    for (const item of items) {
      // A prop, a kit piece (its track and model), a signal or a train; other pieces are drawn at start-up.
      if (!(item.kind === "prop" || item.kind === "train" || item.kind === "signal" || (item.kind === "piece" && kitOf(item.type)))) continue;
      const key = trayKey(item);
      const url = this.thumbnails.get(key);
      if (url) {
        if (from === "tray") this.host.hud().setThumbnail(key, url);
        continue;
      }
      const had = pictureJobs.get(key);
      if (had) {
        had[from] = true;
        continue;
      }
      const job: PictureJob = { item, tray: from === "tray", board: from === "board", ready: false };
      pictureJobs.set(key, job);
      // Its model fetched and built now, alongside the others'.
      const loaded: Promise<unknown> =
        item.kind === "prop" ? game.propLibrary.load(item.asset).then((m) => (job.model = m)) : item.kind === "piece" ? Promise.all([game.kitView.load(item.type), TrackView.whenBuilt(item.type)]) : Promise.resolve();
      loaded.then(
        () => {
          job.ready = true;
          if (pictureJobs.get(key) === job) this.schedule();
        },
        // Not fetched: forgotten, so asking again (the shelf or ticket shown again) retries.
        () => {
          if (pictureJobs.get(key) === job) pictureJobs.delete(key);
        },
      );
    }
  }

  private schedule(): void {
    if (!this.pictureFrame) this.pictureFrame = requestAnimationFrame(() => this.drawWanted());
  }

  /** Draw the pictures ready, the board's first, as many as fit in this frame's budget (one at least). */
  private drawWanted(): void {
    const { game } = this.host;
    const { pictureJobs } = this;
    this.pictureFrame = 0;
    const start = performance.now();
    const ready = [...pictureJobs].filter(([, j]) => j.ready).sort(([, a], [, b]) => Number(b.board) - Number(a.board));
    let drawn = 0;
    for (const [key, job] of ready) {
      // (Read back without waiting for the graphics card: a picture's main-thread cost is drawing it. A few a frame,
      // so the card isn't handed a pile at once.)
      if (drawn > 0 && (drawn >= PICTURES_A_FRAME || performance.now() - start > PICTURE_BUDGET_MS)) break;
      pictureJobs.delete(key);
      drawn++;
      const shots = (this.studio ??= new ThumbnailStudio(game.renderer));
      const { item } = job;
      const came = (keys: string[]) => {
        for (const k of keys) this.drawn(k);
        if (keys.length > 0) this.saveSoon();
      };
      // (One that couldn't be read back, the drawing lost: its icon stays, and it's drawn when it's next asked for.)
      const failed = () => {};
      if (item.kind !== "prop") {
        void this.drawAsync([item], shots).then(came).catch(failed);
        continue;
      }
      // (A prop whose asset doesn't exist has no picture: its blank stays.)
      if (!job.model) continue;
      const subject = new Group();
      for (const part of job.model.parts) subject.add(new Mesh(part.geometry, part.material));
      subject.rotation.y = -0.6;
      void shots
        .shootAsync(subject)
        .then((url) => {
          this.thumbnails.set(key, url);
          came([key]);
        })
        .catch(failed);
    }
    // More ready than fitted: the rest next frame. (Those still loading schedule a frame when they're in.)
    if (drawn < ready.length) this.schedule();
  }
}

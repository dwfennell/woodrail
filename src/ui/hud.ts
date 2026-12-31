import { installTooltips, type Tooltips } from "./tooltip";
import { trayInfo } from "./piece-info";
import type { StoreView } from "./store-rows";
import { DepotCard } from "./depot-card";
import { PieceCard } from "./piece-card";
import { TrayNotes } from "./tray-notes";
import { TrainCards } from "./train-cards";
import { button, el, shiftClick } from "./hud-dom";
import type { CargoKind, StoreMode } from "../economy";
import type { GameMode } from "../game/modes";
import { blockWord } from "./blocks";
import { costTagSize } from "./cost-tag";
import { pieceIcon, signalIcon, trainIcon, uiIcon } from "./icons";
import { fullscreenAvailable, HOME_SCREEN_HOW, homeScreenOffered, onFullscreenChange, toggleFullscreen } from "./fullscreen";
import { roadIcon } from "./road-icons";
import { isKit } from "../track";
import { crossingStyleOf } from "../landscape/crossing-styles";
import { canFavourite, DEFAULT_FAVOURITES, favouriteItems, propGroups, shownGroups, toggleFavourite, trayKey, trayTabs, type LandTool, type TrayGroup, type TrayItem, type TrayTab } from "./tray-catalogue";
import { loadFavourites, loadTrayFolded, saveFavourites, saveTrayFolded } from "./prefs";
import { pillCount, pillText, type PillView } from "../game/research-text";

export { trayKey, type TrayItem } from "./tray-catalogue";
export { depotModeText } from "./depot-card";
export { setStatedTitle } from "./piece-card";
import { ControlsTutorial, type ViewState } from "./controls-tutorial";
import { Toasts } from "./toasts";
import type { CreditsSheet } from "./credits-sheet";
import type { ExplainerSheet } from "./explainer-sheet";
import { loadCreditsSheet, loadExplainerSheet } from "./lazy-chunks";
import type { ExplainerId } from "./explainer-keys";
import { say, tr } from "../i18n";
import { WIKI_URL } from "./wiki-link";
import type { EscSheet } from "./esc-sheets";
import { landCardKey, renderLandCard, type LandAct, type LandView } from "./land-card";
import { MovedButtons } from "./moved-buttons";
import type { SparkView } from "../game/spark-text";

export interface HudHandlers {
  /** The camera's view now, for the first-run camera tutorial (see ControlsTutorial). */
  cameraView(): ViewState;
  /** Is the camera gliding on its own (Show me, a framing), for the camera tutorial: not the player's doing. */
  cameraGliding?(): boolean;
  /** The camera tutorial was done or skipped: what comes next is shown (the goals' Show me, say). */
  tutorialDone?(skipped: boolean): void;
  trayPointerDown(item: TrayItem, e: PointerEvent): void;
  /** A tray piece tapped (the ready one is put away). */
  /** A tap on a tray item (`pointerType`: what tapped it, a mouse, pen or finger). */
  trayTap(item: TrayItem, pointerType: string): void;
  /** Open the Research picker on this blueprint (a locked tray tile's "Show in Research"). */
  showResearch?(id: string): void;
  /** Another tray tab opened (the ready piece is put away). */
  trayTabChanged(): void;
  /** The Track tab opened or closed (building: free track ends show their end boards). */
  trackTab?(open: boolean): void;
  /** A tray tab opened (Sandbox's Industries tab loads the industries' models the first time). */
  tabOpened?(id: string): void;
  /** Depot card (Sandbox's chain hints): frame this place on the map (its Show button). */
  showPlace?(depotId: number): void;
  /** ☰ Chain hints switched on or off (Sandbox). */
  toggleChainHints?(): void;
  /** ☰ Tips switched on or off (Game mode: the 💡 tips under the goals). */
  toggleTips?(): void;
  /** ☰ Train dispatcher (beta) switched on or off (this game's, saved with it). */
  toggleDispatcher?(): void;
  undo(): void;
  redo(): void;
  rerailAll(): void;
  togglePause(): void;
  /** The time control's clock (Game mode, once Clockmaker is learned): the next speed. */
  toggleSpeed(): void;
  lever(value: -1 | 0 | 1): void;
  follow(): void;
  removeTrain(): void;
  /** The open engine card's Paint (Game mode's paint shop, once a town is a Town): its sheet. */
  paint?(): void;
  /** Overhaul the open engine (game/overhauls.ts). */
  overhaul?(): void;
  /** The Royal Train to its shed (game/royal.ts). */
  toShed?(): void;
  /** Engine `id` renamed on its card (as typed: the sim tidies it). Returns the name it now has. */
  renameEngine(id: number, name: string): string;
  /** Show (on a waiting or stuck engine's card): the camera to the train in its way, flashed (see `setBlocker`). */
  showBlocker(): void;
  /** Signal (on the card of an engine standing at a red): the camera to that signal, its line tinted. */
  showWaitSignal(): void;
  /** Send the breakdown crane to lift the train in the open engine's way off the line. */
  sendCrane(): void;
  /** A wagon's card: turn it round where it stands (its other magnet leads). */
  turnCar(): void;
  /** The engine card: the engine runs round to the other end of its train. */
  swapEnds(): void;
  /** The engine card's Engine: the sheet of engines to swap it for (game/swap-engine.ts). */
  swapEngine?(): void;
  /** The engine card's History: the train's deliveries (ui/history-sheet.ts). */
  history?(): void;
  /** The engine card, waiting to turn back where the track ends: turn round now and run on to the next stop. */
  continueOn(): void;
  /** The engine card, waiting for a full load: go now with what it has (this stop only). */
  leaveNow(): void;
  /** Either card: uncouple there (a wagon from the cars on its engine's side; an engine from its cars). */
  decouple(): void;
  /** The wagon card's Empty: tip its goods out (thrown away), while its train stands. */
  emptyCar(): void;
  /** The engine card's Empty all: tip out every wagon of its train, while it stands. */
  emptyTrain(): void;
  /** The piece card's Rotate: an eighth, or `fine` (Shift held), 15°. */
  rotate(fine?: boolean): void;
  flip(): void;
  deletePiece(): void;
  /** Piece card: start picking several pieces, to move or turn them together. */
  selectMore(): void;
  /** Group card: add all track joined to the picked pieces. */
  selectJoined(): void;
  /** Group card: finished picking (the selection is let go). */
  doneSelecting(): void;
  newLayout(): void;
  /** Start or stop choosing land to add. */
  toggleExpand(): void;
  /** Game mode: open or close the map view. */
  toggleMap(): void;
  /** Game mode: open or close the Research picker (the blueprint board); `pill`: tapped on the research pill. */
  toggleBoard(pill?: boolean): void;
  /** Add the plot chosen on the land card (or, lowering hills, lower the square chosen). */
  buyLand(): void;
  /** Game mode, Landscaping learned: switch the land card between adding land and lowering hills. */
  /** The land card's Raise it / Lower it (Game mode's Landscaping tools): pay, and the chosen square goes a step. */
  shapeLand?(): void;
  /** "Clear the ruin" on an old industry's card. */
  clearRuin?(): void;
  /** "Restore" on an old industry's card (its blueprint learned). */
  restoreRuin?(): void;
  resetStarter(): void;
  /** Game mode: start the goals again on the starter map. */
  newGame(): void;
  /** ☰ Your games (Game mode): every game kept on the device. */
  yourGames(): void;
  /** Open the Lines view (every line: its colour, name and trains). */
  openLines(): void;
  /** The menu: copy this mode's map (its save, compressed) to the clipboard, for a bug report. */
  copyMap(): void;
  /** The map's code (its seed, and what it was made with that isn't as an older map: `mapCode`), shown in the menu. */
  mapCode(): string;
  /** The menu's map code tapped: copy it, to share (a `#seed-` link or the new-game screen's seed box takes it). */
  copyMapCode(): void;
  /** Back to the title screen. */
  titleScreen(): void;
  /** The brand tapped: back to the player's railway (the view frames their track). */
  home(): void;
  toggleQuality(): void;
  /** Another language picked from ☰ Language's list, by its code. */
  chooseLanguage?(code: string): void;
  closeCards(): void;
  /** Tray: turn the piece in hand and the ones taken out next (an eighth turn, or `fine`: 15°, Shift held). */
  trayTurn(fine?: boolean): void;
  /** Tray: mirror the piece in hand and the ones taken out next. */
  trayFlip(): void;
  /** Tray: drawing track switched on or off (the Draw chip). */
  trayDraw(on: boolean): void;
  /** Tray: clearing switched on or off (the Clear chip). */
  trayErase(on: boolean): void;
  /** Depot card: turn automatic loading on or off. */
  depotAuto(): void;
  /** Depot card: trains wait for a full load, or not. */
  depotWaitFull(): void;
  /** A warehouse's card: what it lets trains do with a good (listing it), or with `kind` null, any good not listed. */
  storeMode(kind: CargoKind | null, mode: StoreMode): void;
  /** A warehouse's card: a good taken off its list (it follows "Any other goods" again). */
  storeUnlist(kind: CargoKind): void;
  /** A warehouse's card: a good's Keep stocked level a step down (−1) or up (1). */
  storeStock(kind: CargoKind, step: -1 | 1): void;
  /** A wagon's card: a good it can carry switched on or off. */
  carGoods(kind: CargoKind, on: boolean): void;
  /** A wagon's card: every wagon of its kind on its train set the same as it. */
  carGoodsSame(): void;
  toggleSound(): void;
  /** Any HUD button pressed (for a soft click). */
  buttonTap(): void;
  /** The Land tab's tool chosen (null: land editing off). */
  landTool(tool: LandTool | null): void;
  /** Send a debug report (the player's note, the view, the save) to Claude. */
  sendReport(note: string): Promise<void>;
  /** Tray items shown without a picture yet: draw them (a few at a time) and hand each back with `setThumbnail`. */
  needThumbnails(items: TrayItem[]): void;
  /** Flip the One-way signal tool's facing direction; returns the new flipped state. */
  flipSignal?(): boolean;
  /** Kit pieces shown in the tray (pictured or not): their models can be built ahead of a drag (see `Interaction.warmKits`). */
  kitsShown?(items: TrayItem[]): void;
}

/** Movement (px) before a press on a tray item becomes a scroll or a pick-up. */
const TRAY_DECIDE_PX = 8;
/**
 * A finger held this long (ms) on a tray item, hardly moving, shows its details (name, what it does) and doesn't pick
 * it up or tap it. As long as a pin (mobile-ux.md): longer than a hold, so a quick press-and-drag still picks up.
 */
export const TRAY_INFO_MS = 450;
/** A flung tray slows with this time constant (ms). */
const TRAY_GLIDE_MS = 320;

export interface HudOptions {
  /** Rendered pictures of tray items by key (`piece:<type>` or `train:<label>`); SVG drawings are the fallback. */
  thumbnails?: ReadonlyMap<string, string>;
  muted: boolean;
  /** ☰ Language's list, each language by its own name, and the code of the one in use; one alone: no such item. */
  languages?: { now: string; choices: readonly { code: string; name: string }[] };
}

/** The ☰ Language item's words: "Language: English", "Sprache (Language): Deutsch". */
const languageWords = (name: string): string => {
  const word = tr("Language");
  return word === "Language" ? `${word}: ${name}` : `${word} (Language): ${name}`;
};

/** The ☰ Sound item's words. */
const soundWords = (muted: boolean): string => (muted ? tr("Sound: off") : tr("Sound: on"));



/** The help card's tips drawn with tray pictures: the picture's key, and the tip's art. */
const HELP_ART: Record<string, string> = { "piece:curve-large": ".art-build", "train:Full train": ".art-run" };


/** The HTML overlay: top bar, piece tray, context cards, menu, help, toasts and perf readout. */
export class Hud {
  readonly root = el("div", "hud");
  readonly tray = el("div", "tray");
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  /** While paused: a sign over the tray (a tap plays) and a frame round the screen. */
  private readonly pausedSign = el("button", "paused-sign");
  private readonly pausedFrame = el("div", "paused-frame");
  /** The time control (src/game/time-scale.ts): "1×", "2×", "3×"; hidden till Clockmaker is learned. */
  private readonly speedBtn: HTMLButtonElement;
  private readonly rerailBtn: HTMLButtonElement;
  /** A newer build is out (`showUpdate`): Update, on the bar till it's tapped. */
  private readonly updateBtn: HTMLButtonElement;
  private readonly soundBtn: HTMLButtonElement;
  /** The engine and wagon cards (train-cards.ts). */
  private readonly trains: TrainCards;
  /** The piece card (piece-card.ts): a selected piece's, a group's, a signal's rows. */
  private readonly piece: PieceCard;
  /** The tray's place card and locked tile's note (tray-notes.ts). */
  private readonly notes: TrayNotes;
  private tips!: Tooltips;
  /** A place's card (depot-card.ts). Its rooms the game fills are reached through Hud (`depotExtra` and the rest). */
  private readonly depot: DepotCard;
  /** While choosing land to add: what the chosen plot brings, and a button to add it. */
  private readonly landCard = el("div", "card land-card");
  /** An old industry's ruin: its card (tap a ruin). */
  private readonly ruinCard = el("div", "card ruin-card");
  private readonly ruinTitle = el("div", "card-title");
  private readonly ruinResource = el("div", "ruin-resource");
  private readonly ruinStatus = el("div", "ruin-status");
  private readonly ruinOwn = el("div", "ruin-own");
  /** Said when track can't be laid to it from the line (a terrace cut off, say). */
  private readonly ruinReach = el("div", "ruin-reach");
  private ruinClearBtn!: HTMLButtonElement;
  private ruinRestoreBtn!: HTMLButtonElement;
  private landShown = "";
  private landView: LandView | null = null;
  private landBtn!: HTMLButtonElement;
  private soundItem!: HTMLButtonElement;
  private fullBtn!: HTMLButtonElement;
  private fullItem!: HTMLButtonElement;
  private redoItem!: HTMLButtonElement;
  private landItem!: HTMLButtonElement;
  /** The ☰ menu's Chain hints switch (Sandbox only). */
  private readonly chainItem: HTMLButtonElement;
  /** ☰ Tips: on/off (Game mode). */
  private readonly tipsItem: HTMLButtonElement;
  /** ☰ Train dispatcher (beta): on/off, this game's; its words in `dispatcherWords`, a line of help under them. */
  private readonly dispatcherItem: HTMLButtonElement;
  private readonly dispatcherWords = el("span", "", tr("Train dispatcher (beta): off"));
  /** The toasts (toasts.ts): their element goes beside the HUD's root. Held while the help card or the coach is up. */
  readonly toasts = new Toasts({ root: this.root, tray: this.tray, held: () => !this.help.hidden || this.coach.shown });
  private readonly menu = el("div", "menu");
  private menuBtn!: HTMLButtonElement;
  private readonly help = el("div", "help");
  /** The first-run camera tutorial (in place of the help card on a first visit: see `firstVisitHelp`). */
  readonly coach: ControlsTutorial;
  private readonly modeTag = el("span", "mode-tag");
  /** Game mode's coins, by the logo. */
  private readonly coinTag = el("span", "coins");
  /** Game mode: the railway's date ("Mar 2001", see game/calendar.ts). */
  private readonly dateTag = el("span", "game-date");
  /** Game mode's spark balance, beside the coins: spare of made ("⚡ 3/5"); tap: where sparks come from, what takes them. */
  private readonly sparkBtn = el("button", "sparks") as HTMLButtonElement;
  /** The spark balance's sheet, under the top bar (opened from `sparkBtn`). */
  private readonly sparkSheet = el("div", "sparks-sheet");
  /** The spark balance as shown (its key), to touch the page only when it changes. */
  private sparkKey = "";
  /** Puts away what opening the spark sheet listened for. */
  private sparkSheetOff: (() => void) | null = null;
  /** Game mode: the research under way and how far ("📘 Bridges 6/10\uE000"), or "Pick research"; tap: the picker. */
  private readonly researchPill = el("button", "research-pill") as HTMLButtonElement;
  /** What the pill shows now (its whole text and fill): it's redrawn only when this changes. */
  private pillShown = "";
  /** What the research pill shows now (for fitting its count to its room). */
  private pillView: PillView | null = null;
  /** The menu's Lines item (see `setLinesAvailable`). */
  private linesItem!: HTMLButtonElement;
  /** Menu items for each mode's maps. */
  private readonly reportItem = button(tr("Send to Claude…"), tr("Send what you see, your railway and a note to Claude, for debugging"), () => {
    this.menu.hidden = true;
    this.openReport();
  }, "menu-item");
  private readonly reportCard = el("div", "card report-card");
  /** ☰ Credits (made the first time it's opened). */
  private credits: CreditsSheet | null = null;
  /** The "Learn more" sheet (explainers.ts), made the first time one is opened. */
  private explainers: ExplainerSheet | null = null;
  /** The menu's "Copy map for a bug report" (with "Report a bug or give feedback" before it, in a build that can send). */
  private readonly copyMapItem = button(tr("Copy map for a bug report"), tr("Copy your railway to paste to us with a bug report"), () => {
    this.menu.hidden = true;
    this.handlers.copyMap();
  }, "menu-item");
  /** The menu's map seed (its code), to share: copied by a tap. Its words are the map's, set as the menu opens. */
  private readonly mapCodeItem = button(tr("Map seed"), tr("Copy this map's seed, to share it"), () => {
    this.menu.hidden = true;
    this.handlers.copyMapCode();
  }, "menu-item map-code-item");
  private readonly reportNote = document.createElement("textarea");
  private readonly sandboxItems: HTMLButtonElement[];
  private readonly gameItems: HTMLButtonElement[];
  readonly perf = el("div", "perf");

  private readonly handlers: HudHandlers;
  private readonly mapBtn: HTMLButtonElement;
  private readonly boardBtn: HTMLButtonElement;
  /** Tray pictures by key: those drawn at start-up, and catalogue models' as they're drawn. */
  private readonly thumbs: Map<string, string>;
  private flipTrayBtn!: HTMLButtonElement;
  private drawBtn!: HTMLButtonElement;
  private eraseBtn!: HTMLButtonElement;
  private erasing = false;
  /** The tray favourites (tray keys, in order): first on the Track and Trains tabs. */
  private favourites: string[] = loadFavourites() ?? [...DEFAULT_FAVOURITES];
  private drawing = false;

  constructor(parent: HTMLElement, h: HudHandlers, qualityLabel: () => string, opts: HudOptions) {
    this.handlers = h;
    this.trains = new TrainCards(h, { root: this.root, hideCards: () => this.hideCards(), resized: () => this.onCardResize?.(), shown: () => this.onEngineCardShown?.() });
    this.piece = new PieceCard(h, { root: this.root, hideCards: () => this.hideCards(), showExplainer: (id) => this.showExplainer(id) });
    this.notes = new TrayNotes(h, {
      tray: this.tray,
      trayLock: () => this.trayLock,
      armedKey: () => this.armedKey,
      trayMode: () => this.trayMode,
      hideTips: () => this.tips.hide(),
      showExplainer: (id, onClose) => this.showExplainer(id, onClose),
    });
    this.depot = new DepotCard(h, { showLine: () => this.onShowLine?.(), resized: () => this.onCardResize?.() });
    this.thumbs = new Map(opts.thumbnails ?? []);
    parent.appendChild(this.root);
    this.root.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (t.closest("button") && !t.closest(".tray-item")) h.buttonTap();
      if (t.closest("button")) this.toasts.lastButtonAt = performance.now();
    });
    // A toast said while a button's click is handled answers it, however long the tap and the work took (a phone, or
    // SwiftShader: "…has 2 tracks now" came 0.6 s after the touch, a plain hint, and waited for the card to close).
    this.root.addEventListener(
      "click",
      (e) => {
        if (!(e.target as HTMLElement).closest?.("button")) return;
        this.toasts.answering = true;
        setTimeout(() => (this.toasts.answering = false), 0);
      },
      { capture: true },
    );

    const top = el("header", "topbar");
    const brand = el("div", "brand");
    // not shown: the game's name, the same in every language
    brand.append(blockWord("W", "brand-block"), el("span", "brand-name", "Woodrail"));
    brand.appendChild(this.modeTag);
    this.coinTag.hidden = true;
    this.coinTag.title = tr("Coins: towns pay them for deliveries; they buy land");
    brand.appendChild(this.coinTag);
    this.dateTag.hidden = true;
    this.dateTag.title = tr("The date on your railway: a month every two minutes of play");
    brand.appendChild(this.dateTag);
    // Tapped: back to my railway (after a pinch or a pan out over empty land, the way home).
    brand.setAttribute("role", "button");
    brand.tabIndex = 0;
    brand.title = tr("Back to my railway");
    brand.addEventListener("click", () => h.home());
    brand.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        h.home();
      }
    });
    top.appendChild(brand);
    this.sparkBtn.type = "button";
    this.sparkBtn.hidden = true;
    this.sparkBtn.setAttribute("aria-expanded", "false");
    this.sparkBtn.addEventListener("click", () => this.toggleSparkSheet());
    top.appendChild(this.sparkBtn);
    this.sparkSheet.hidden = true;
    this.sparkSheet.setAttribute("role", "dialog");
    this.sparkSheet.setAttribute("aria-label", tr("Sparks"));
    this.researchPill.type = "button";
    this.researchPill.hidden = true;
    this.researchPill.innerHTML = `<span class="rp-text"><span class="rp-line"><span class="rp-icon" aria-hidden="true">📘</span><span class="rp-name"></span></span><span class="rp-count"></span></span><span class="rp-bar"></span>`;
    this.researchPill.addEventListener("click", () => h.toggleBoard(true));
    top.appendChild(this.researchPill);
    // (Refitted when its room changes: the coins or the date grow, the screen turns. Not per frame.)
    let pillRefit = 0;
    const fitPill = () => {
      cancelAnimationFrame(pillRefit);
      pillRefit = requestAnimationFrame(() => this.fitPill());
    };
    new ResizeObserver(fitPill).observe(this.researchPill);
    addEventListener("resize", fitPill);
    const actions = el("div", "actions");
    this.undoBtn = button(uiIcon("undo"), tr("Undo (Ctrl+Z)"), h.undo, "chip top-undo");
    this.redoBtn = button(uiIcon("redo"), tr("Redo (Ctrl+Shift+Z)"), h.redo, "chip top-undo");
    this.pauseBtn = button(uiIcon("pause"), tr("Pause (Space)"), h.togglePause, "chip top-pause");
    this.speedBtn = button("1×", tr("Run faster"), h.toggleSpeed, "chip speed");
    this.speedBtn.hidden = true;
    this.rerailBtn = button(tr("Re-rail"), tr("Put derailed trains back on the track"), h.rerailAll, "chip text attention");
    this.rerailBtn.hidden = true;
    this.updateBtn = button(tr("Update"), tr("A newer version of Woodrail is ready: saves, then reloads"), () => this.onUpdate?.(), "chip text update-chip");
    this.updateBtn.hidden = true;
    this.soundBtn = button(uiIcon(opts.muted ? "mute" : "sound"), opts.muted ? tr("Sound on") : tr("Sound off"), h.toggleSound);
    this.landBtn = button(uiIcon("land"), tr("Add land"), h.toggleExpand, "chip top-land");
    this.mapBtn = button(uiIcon("map"), tr("Map: what's where"), h.toggleMap, "chip top-land");
    this.mapBtn.hidden = true;
    this.boardBtn = button(uiIcon("blueprint"), tr("Research: learn new things"), () => h.toggleBoard(), "chip research-btn");
    this.boardBtn.hidden = true;
    // On a phone the bar can't hold them all: these move into the menu (see `.narrow-menu`).
    // Fullscreen, where the page may go fullscreen (not on an iPhone, nor in an iframe not allowed it): no button else.
    this.fullBtn = button(uiIcon("fullscreen"), tr("Fullscreen"), toggleFullscreen, "chip fullscreen-btn");
    this.fullBtn.hidden = !fullscreenAvailable();
    for (const b of [this.landBtn, this.redoBtn, this.soundBtn, this.fullBtn]) b.classList.add("wide-only");
    actions.append(this.updateBtn, this.rerailBtn, this.boardBtn, this.mapBtn, this.landBtn, this.undoBtn, this.redoBtn, this.speedBtn, this.pauseBtn, this.soundBtn, this.fullBtn);
    this.menuBtn = button(uiIcon("menu"), tr("Menu"), () => this.toggleMenu());
    actions.append(this.menuBtn);
    top.appendChild(actions);
    this.root.appendChild(top);
    this.root.appendChild(this.sparkSheet);
    // Paused: a red frame round the screen and a sign over the tray that plays again when tapped (#45: a player who
    // paused by accident and reported the stopped trains as a bug). Both static: shown by a class, nothing drawn.
    this.pausedSign.type = "button";
    this.pausedSign.hidden = true;
    this.pausedSign.setAttribute("aria-label", tr("Paused. Tap to play"));
    this.pausedSign.title = tr("Play (Space)");
    this.pausedSign.innerHTML = `<span class="ps-bars" aria-hidden="true"></span><span class="ps-word">${tr("Paused")}</span><span class="ps-play">${uiIcon("play")}${tr("Play||go on, from paused")}</span>`;
    this.pausedSign.addEventListener("click", (e) => {
      e.stopPropagation();
      h.togglePause();
    });
    this.root.prepend(this.pausedFrame);
    this.root.append(this.pausedSign);
    this.tips = installTooltips(this.root);
    // A long press in the tray shows an item's details: not the browser's own menu or callout as well.
    this.root.addEventListener("contextmenu", (e) => {
      if ((e.target as HTMLElement | null)?.closest?.(".tray-item")) e.preventDefault();
    });
    // A card that grows once it's open (a workshop's list fills in a frame later) may come up under a toast: it's put
    // clear again (only when a card's size changes, not per frame).
    if (typeof ResizeObserver !== "undefined") {
      const refit = new ResizeObserver((entries) => {
        for (const e of entries) this.noteMovedButtons(e.target as HTMLElement);
        this.toasts.refit();
        this.onCardResize?.();
      });
      for (const c of [this.trains.engineCard, this.trains.carCard, this.piece.card, this.depot.card]) {
        refit.observe(c);
        // A tap that came down on a button that had just moved there (the card changed size under the finger: Rail and
        // road, a card growing upward on a slow phone) does nothing: the finger was meant for what was there before.
        // Only the button tapped counts: a card resizing elsewhere (a status line reflowing) leaves its taps alone.
        c.addEventListener(
          "pointerdown",
          (e) => {
            const b = (e.target as HTMLElement).closest("button");
            this.tapOnMovedCard = !!b && this.buttonMovedAt.justMoved(b, performance.now());
          },
          true,
        );
        c.addEventListener(
          "click",
          (e) => {
            if (!this.tapOnMovedCard) return;
            this.tapOnMovedCard = false;
            e.stopPropagation();
            e.preventDefault();
          },
          true,
        );
      }
    }

    // Menu
    this.menu.hidden = true;
    // (Its heading: the CSS draws it.)
    this.menu.dataset.title = tr("Menu");
    const quality = button(tr("Graphics: {quality}", { quality: qualityLabel() }), tr("Switch graphics quality (reloads)"), () => h.toggleQuality(), "menu-item");
    // (The word in English too, for a player who finds the game in a language they can't read.)
    const language = this.languageItems(opts.languages, (code) => h.chooseLanguage?.(code));
    this.sandboxItems = [
      button(tr("Starter map"), tr("Back to the starter map"), () => {
        this.menu.hidden = true;
        h.resetStarter();
      }, "menu-item"),
      button(tr("New map"), tr("Generate a new landscape of towns, hills and rivers"), () => {
        this.menu.hidden = true;
        h.newLayout();
      }, "menu-item"),
    ];
    // A new game beside this one (kept in Your games): the new-game sheet says so, and asks for its Start.
    const newGame = button(tr("New game"), tr("Start the goals again on a new map"), () => {
      this.menu.hidden = true;
      h.newGame();
    }, "menu-item");
    const games = button(tr("Your games"), tr("Every game kept on this device: open another, rename, copy or delete one"), () => {
      this.menu.hidden = true;
      h.yourGames();
    }, "menu-item games-item");
    this.gameItems = [newGame, games];
    // The bar's buttons that don't fit on a phone.
    const narrow = (label: string, title: string, act: () => void) =>
      button(label, title, () => {
        this.menu.hidden = true;
        act();
      }, "menu-item narrow-only");
    this.soundItem = narrow(soundWords(opts.muted), tr("Sound on or off"), h.toggleSound);
    this.redoItem = narrow(tr("Redo"), tr("Redo what was undone"), h.redo);
    this.landItem = narrow(tr("Add land"), tr("Choose land to add to the map"), h.toggleExpand);
    this.fullItem = narrow(tr("Fullscreen"), tr("Fill the screen with the game"), toggleFullscreen);
    this.fullItem.hidden = this.fullBtn.hidden;
    // An iPhone has no fullscreen for a page: from the home screen, the GitHub Pages copy opens without the bars.
    const homeItem = button(tr("Play full screen"), tr("How to play without the browser's bars"), () => {
      this.menu.hidden = true;
      this.toast(say(HOME_SCREEN_HOW), false, 7000);
    }, "menu-item home-screen-item");
    homeItem.hidden = !homeScreenOffered();
    this.menu.append(this.redoItem, this.landItem);
    // Sandbox's chain hints (cards, the map, a few tips) can be switched off for free play.
    this.chainItem = button(tr("Chain hints: on"), tr("Show where industries' goods come from and go"), () => {
      this.menu.hidden = true;
      h.toggleChainHints?.();
    }, "menu-item chain-item");
    // Game mode's 💡 tips under the goals (a new system, a jam on the map): all off, or back on (hidden kinds again).
    this.tipsItem = button(tr("Tips: on"), tr("Tips under the goals: new things learned, and help when trains are stuck"), () => {
      this.menu.hidden = true;
      h.toggleTips?.();
    }, "menu-item tips-item");
    // The dispatcher (routing/dispatcher.ts), a beta: off unless the player turns it on, for this game.
    this.dispatcherItem = button("", tr("Train dispatcher (beta): steps in when a train gets stuck, and plans who goes first"), () => {
      this.menu.hidden = true;
      h.toggleDispatcher?.();
    }, "menu-item dispatcher-item");
    this.dispatcherItem.append(this.dispatcherWords, el("span", "menu-item-help", tr("Steps in when a train gets stuck, and plans who goes first")));
    onFullscreenChange((on) => this.setFullscreen(on));
    this.linesItem = button(tr("Lines"), tr("Every line: its colour, its name, its trains"), () => {
      this.menu.hidden = true;
      h.openLines();
    }, "menu-item");
    this.linesItem.hidden = true;
    // In groups, a line between them: playing (Redo, Add land and Lines, when here), settings, help, leaving this map,
    // and the bug report last. (A group never empties: Graphics, How to play, Title screen and Copy map always show.)
    const sep = () => el("hr", "menu-sep");
    this.menu.append(
      this.linesItem,
      this.soundItem,
      this.fullItem,
      homeItem,
      this.chainItem,
      this.tipsItem,
      this.dispatcherItem,
      quality,
      ...language,
      sep(),
      button(tr("How to play"), tr("Show help"), () => {
        this.menu.hidden = true;
        // (Not both at once: the help card takes the camera tutorial's place, as on a first visit.)
        this.coach.close(true);
        this.showHelp();
      }, "menu-item"),
      button(tr("Woodrail wiki"), tr("Every industry, good and research row, on the web"), () => {
        this.menu.hidden = true;
        window.open(WIKI_URL, "_blank", "noopener");
      }, "menu-item"),
      button(tr("Show controls"), tr("Show the camera controls again"), () => {
        this.menu.hidden = true;
        this.help.hidden = true;
        this.coach.start(false);
      }, "menu-item"),
      button(tr("Credits"), tr("What Woodrail is made with, and their licences"), () => {
        this.menu.hidden = true;
        // (Its code is loaded the first time it opens.)
        if (this.credits) this.credits.show();
        else void loadCreditsSheet().then(({ CreditsSheet }) => (this.credits ??= new CreditsSheet(this.root)).show());
      }, "menu-item credits-item-btn"),
      sep(),
      button(tr("Title screen"), tr("Save and go back to the title screen"), () => {
        this.menu.hidden = true;
        h.titleScreen();
      }, "menu-item"),
      this.mapCodeItem,
      ...this.sandboxItems,
      ...this.gameItems,
      sep(),
      this.reportItem,
      this.copyMapItem,
    );
    this.reportItem.hidden = true;
    this.buildReportCard();
    this.root.appendChild(this.menu);

    this.root.appendChild(this.trains.engineCard);
    this.root.appendChild(this.trains.carCard);
    this.root.appendChild(this.piece.card);

    this.root.appendChild(this.depot.card);

    // Land card: shown while choosing a plot to add.
    this.landCard.hidden = true;
    this.landCard.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
      if (!b || b.disabled) return;
      e.stopPropagation();
      const a = b.dataset.act as LandAct;
      const tool = this.landView?.job !== "add";
      if (a === "done") tool ? this.chooseLandTool(null) : h.toggleExpand();
      else if (a === "buy") h.buyLand();
      else if (a === "shape") h.shapeLand?.();
    });
    this.root.appendChild(this.landCard);

    // An old industry's ruin: what's around it, what opens it, and clearing it away.
    this.ruinCard.hidden = true;
    this.ruinRestoreBtn = button(tr("Restore"), tr("Make it work again"), () => h.restoreRuin?.(), "chip text primary ruin-restore");
    this.ruinClearBtn = button(tr("Clear the ruin"), tr("Take the ruin and its track away"), () => h.clearRuin?.(), "chip text ruin-clear");
    const ruinRow = el("div", "card-row");
    ruinRow.append(this.ruinRestoreBtn, this.ruinClearBtn);
    this.ruinCard.append(this.ruinTitle, this.ruinResource, this.ruinStatus, this.ruinReach, this.ruinOwn, ruinRow, button("✕", tr("Close"), h.closeCards, "close"));
    this.root.appendChild(this.ruinCard);

    // Tray with tabs
    const tabs = el("div", "tabs");
    const scroller = el("div", "scroller");
    // Fade whichever ends have more items scrolled out of view.
    const edges = () => {
      this.tray.classList.toggle("more-left", scroller.scrollLeft > 4);
      this.tray.classList.toggle("more-right", scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 4);
    };
    scroller.addEventListener("scroll", edges, { passive: true });
    window.addEventListener("resize", edges);
    // Pictures not drawn yet (catalogue models, drawn on demand) wait as a placeholder until `setThumbnail`.
    const missing: TrayItem[] = [];
    const kits: TrayItem[] = [];
    const picture = (item: TrayItem) => {
      const key = trayKey(item);
      if (item.kind === "piece" && isKit(item.type)) kits.push(item);
      const thumb = this.thumbs.get(key);
      if (thumb) return `<img src="${thumb}" alt="" draggable="false">`;
      // A piece or train not drawn yet shows its icon till its picture comes (`setThumbnail` swaps it in). A kit piece
      // (on a catalogue shelf) is drawn when its shelf is first shown, with its model.
      if (item.kind === "piece" && isKit(item.type)) missing.push(item);
      if (item.kind === "piece") return `<span class="thumb-icon" data-thumb="${key}">${pieceIcon(item.type)}</span>`;
      if (item.kind === "tool") return uiIcon(item.tool);
      // (A signal mark: its toy colour light, drawn on demand; a signal SVG icon till then.)
      if (item.kind === "signal") {
        missing.push(item);
        return `<span class="thumb-icon" data-thumb="${key}">${signalIcon(item.oneWay)}</span>`;
      }
      if (item.kind === "road") return roadIcon(item.auto ? "auto" : item.piece);
      if (item.kind === "train") return `<span class="thumb-icon" data-thumb="${key}">${trainIcon(item.cars)}</span>`;
      missing.push(item);
      return `<span class="thumb-pending" data-thumb="${key}"></span>`;
    };
    /** A label that doesn't fit its tile, a long word ("Warehouse" at 70 px) or more lines than it has ("Farmer with
     * pitchfork"), is set smaller with a third line rather than broken or cut. */
    const fitLabels = () => {
      const labels = [...scroller.querySelectorAll<HTMLElement>(".label")];
      // (Not while the tray isn't laid out: behind the title screen everything measures 0.)
      if (labels.length === 0 || scroller.clientWidth === 0) return;
      // (A line cut off is a whole line taller, ~13 px; a pixel or two is just how the lines round.)
      const wide = (l: HTMLElement) => l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.clientHeight + 4;
      for (const l of labels) l.classList.remove("squeeze");
      for (const l of labels.filter(wide)) l.classList.add("squeeze");
    };
    this.fitTrayLabels = fitLabels;
    // Again when the tiles change size (the phone turns) and when the type's font has come (it's wider than the one
    // standing in for it).
    let refit = 0;
    addEventListener("resize", () => {
      clearTimeout(refit);
      refit = window.setTimeout(fitLabels, 200);
    });
    document.fonts?.addEventListener("loadingdone", () => requestAnimationFrame(fitLabels));
    const show = () => {
      requestAnimationFrame(edges);
      // Now, before the shelf is first drawn (a shelf opened from a frame's own work would show a frame of labels cut
      // off), and again next frame in case the tiles weren't laid out yet.
      fitLabels();
      requestAnimationFrame(fitLabels);
      if (missing.length > 0) this.handlers.needThumbnails(missing.splice(0));
      if (kits.length > 0) this.handlers.kitsShown?.(kits.splice(0));
    };
    /** The shelf shown now (its label), or null on a tab's top level. */
    let shownShelf: string | null = null;
    // Top level: one button per group; open one to see its items, with a way back first in the row.
    const showGroups = (groups: TrayGroup[]) => {
      this.trayGlide++;
      shownShelf = null;
      scroller.innerHTML = "";
      scroller.scrollLeft = 0;
      this.tray.classList.remove("in-group");
      delete this.tray.dataset.shelf;
      // Favourites first: pieces to drag straight out, without opening a shelf.
      this.trayButtons = [];
      const favs = openDef?.favourites ? favouriteItems(this.favourites, groups) : [];
      this.tray.classList.toggle("has-favourites", favs.length > 0);
      for (const item of favs) scroller.appendChild(itemButton(item, () => showGroups(groups)));
      if (favs.length > 0) scroller.appendChild(el("span", "tray-divider"));
      for (const group of groups) {
        const b = el("button", "tray-item tray-group");
        // (Its name, for tests to find a shelf by: the row's order changes with favourites and research.)
        b.dataset.shelf = group.label;
        b.innerHTML = `<span class="icon">${picture(group.items[0])}</span><span class="label">${say(group.label)}</span><span class="count">${group.items.length}</span>`;
        // What's on it: its line (what it's for) with its name, on a long press or hover; hover adds what's in it.
        const contents = group.items.map((i) => say(i.label)).join(", ");
        b.title = group.hint ? tr("In it: {things}", { things: contents }) : `${say(group.label)}: ${contents}`;
        if (group.hint) {
          b.dataset.tipName = say(group.label);
          b.dataset.tipDetail = say(group.hint);
        }
        const details = group.hint ? () => this.tips.showDetails(b) : undefined;
        // A tap opens the shelf; a drag up takes out its first item (the first thing a new player tries).
        const first = group.items[0];
        const pick = first.kind === "tool" ? undefined : (move: PointerEvent) => this.handlers.trayPointerDown(first, move);
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, { pick, tap: () => showItems(groups, group), details });
        });
        scroller.appendChild(b);
      }
      show();
    };
    const showItems = (groups: TrayGroup[], group: TrayGroup, back = true) => {
      this.trayGlide++;
      // (A tab with only the one shelf shows its items straight away: not a shelf the player is on.)
      shownShelf = back ? group.label : null;
      scroller.innerHTML = "";
      scroller.scrollLeft = 0;
      this.tray.classList.add("in-group");
      if (back) this.tray.dataset.shelf = group.label;
      else delete this.tray.dataset.shelf;
      if (back) {
        const b = el("button", "tray-item tray-back");
        b.innerHTML = `<span class="icon">‹</span><span class="label">${tr("Back||to the tray's shelves")}</span>`;
        b.title = tr("Back to all kinds");
        // Handled as a press like the tray's other buttons: on touch, the tap that opened this shelf lifts with Back now
        // under the finger, and the browser's click for that tap lands on it (the click shield drops that one).
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, { tap: () => showGroups(groups) });
        });
        // And on click, for the keyboard (a tap's own click is dropped: Back has gone by then, see click-shield.ts).
        b.addEventListener("click", () => showGroups(groups));
        scroller.appendChild(b);
      }
      this.trayButtons = [];
      this.tray.classList.remove("has-favourites");
      for (const item of group.items) scroller.appendChild(itemButton(item, null));
      show();
    };
    /** A tray item's button. `unpinned` redraws the row when its ★ is taken off (the favourites row). */
    const itemButton = (item: TrayItem, unpinned: (() => void) | null): HTMLElement => {
      const b = el("button", "tray-item");
      b.innerHTML = `<span class="icon">${picture(item)}</span><span class="label">${say(item.label)}</span>`;
      // Its details, for hover (a mouse) and a long press (a finger): see piece-info.ts and tooltip.ts.
      const info = trayInfo(item);
      b.dataset.tipName = info.name;
      b.dataset.tipDetail = info.detail;
      const details = () => this.tips.showDetails(b);
      this.trayButtons.push([b, item]);
      this.decorate(b, item);
      if (item.kind === "tool") {
        // A tool is chosen with a tap, then used on the land. (Game mode's Raise and Lower, on the Track tab: locked till
        // Landscaping is learned, a tap says how; a tap on the one in use puts it away.)
        const tool = item.tool;
        b.classList.add("tray-tool");
        b.dataset.tool = tool;
        b.classList.toggle("active", this.landTool === tool);
        b.title = tr("Tap the land");
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, {
            tap: () => {
              if (this.notes.lockedTap(b, item)) return;
              this.chooseLandTool(this.landTool === tool && !this.landTabOpen ? null : tool);
            },
            details,
          });
        });
      } else if (item.kind === "piece" || item.kind === "road" || item.kind === "signal") {
        // A piece is dragged out; once placed it stays ready (the next waits at the end it left: tap it to add it).
        // Clicked (a mouse or pen), it's carried: each click on the map puts one down. A road is dragged out, or tapped
        // to make it ready (then each click on the map lays one). A tap on the ready one here puts it away.
        const key = trayKey(item);
        b.dataset.key = key;
        b.classList.toggle("armed", this.armedKey === key);
        b.classList.toggle("carried", this.armedKey === key && this.armedCarried);
        b.title = tr("Drag onto the map, or click then click the map");
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, { pick: (move) => this.handlers.trayPointerDown(item, move), tap: (up) => this.notes.tapTrayItem(b, item, up, () => this.handlers.trayTap(item, up.pointerType)), details });
        });
      } else {
        // A crossing's style (barriers, gates) only goes on a level crossing: it says it needs a road.
        // A tap says so too, since a phone never shows a title.
        // Clicked (a mouse or pen), a model or train is carried, as a piece is: each click on the map puts one down.
        const crossing = item.kind === "prop" && crossingStyleOf(item.asset);
        // What a car does in Game mode (a caboose: makes its train a bit faster), said the same way.
        const detail = item.kind === "train" && this.trayMode === "game" ? item.gameDetail : undefined;
        const tip = crossing ? tr("{thing}: goes where track crosses a road", { thing: say(item.label) }) : detail ? `${say(item.label)}: ${say(detail)}` : tr("Drag onto the map, or click then click the map");
        const key = trayKey(item);
        b.dataset.key = key;
        b.classList.toggle("armed", this.armedKey === key);
        b.classList.toggle("carried", this.armedKey === key && this.armedCarried);
        b.title = tip;
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, {
            pick: (move) => this.handlers.trayPointerDown(item, move),
            // (On touch a tap carries nothing: the place card shows what it is a moment, with its Game-mode note.)
            tap: (up) =>
              this.notes.tapTrayItem(b, item, up, () => {
                if (up.pointerType !== "touch") this.handlers.trayTap(item, up.pointerType);
                else if (crossing) this.toast(tip);
              }),
            details,
          });
        });
      }
      if (openDef?.favourites && canFavourite(item)) {
        // ★: a favourite (shown first on the tab). Tapped, it's added or taken off.
        const key = trayKey(item);
        const star = el("span", "fav");
        const mark = () => {
          const on = this.favourites.includes(key);
          star.textContent = on ? "★" : "☆";
          star.classList.toggle("on", on);
          star.title = on ? tr("Take off favourites") : tr("Add to favourites");
        };
        mark();
        star.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.favourites = toggleFavourite(this.favourites, key);
          saveFavourites(this.favourites);
          this.handlers.buttonTap();
          mark();
          if (unpinned) unpinned();
        });
        b.appendChild(star);
      }
      return b;
    };
    // The tabs for the mode; a tab with a single shelf opens straight onto its items.
    // A tab's catalogue shelves, once loaded (their code is fetched the first time the tab opens).
    const loadedGroups = new Map<string, TrayGroup[]>();
    let openId = "";
    let openDef: TrayTab | null = null;
    const openTab = (tab: TrayTab, shelf?: string) => {
      if (openId !== "" && openId !== tab.id) this.handlers.trayTabChanged();
      openId = tab.id;
      openDef = tab;
      // (No shelf of this tab's shown yet: the one shown till now was the last tab's. Left set, a tab whose shelves all
      // come with its props (Sandbox's Machines) stayed on "Unpacking…" when they came in: e2e:kits, no kits.)
      shownShelf = null;
      this.hidePlaceCard();
      // The Land tab switches land editing on (with its first tool), any other tab off.
      this.landTabOpen = !!tab.land;
      this.chooseLandTool(tab.land ? (this.landTool ?? "move") : null);
      tabs.querySelectorAll("button").forEach((x) => x.classList.toggle("active", (x as HTMLElement).dataset.tab === tab.id));
      this.tray.classList.toggle("track-tab", !!tab.orient);
      // Drawing track is on the Track tab only: another tab puts the pencil down.
      this.tray.classList.toggle("draw-tab", tab.id === "track");
      if (tab.id !== "track" && this.drawing) this.handlers.trayDraw(false);
      this.handlers.trackTab?.(tab.id === "track");
      this.handlers.tabOpened?.(tab.id);
      this.tray.classList.toggle("turn-only", tab.orient === "turn");
      this.propsTab = tab.orient === "turn";
      this.hideLockNote();
      fitTabs();
      let groups = tab.groups;
      if (tab.props) {
        const loaded = loadedGroups.get(tab.id);
        if (loaded) groups = [...tab.groups, ...loaded];
        else {
          void propGroups(tab.props).then((g) => {
            loadedGroups.set(tab.id, g);
            if (openId !== tab.id) return;
            // (On one of the tab's own shelves, the one asked for or none asked: the shelves that came in change nothing
            // there. Opened again, it hid a card just opened from a tile on it: a tap there lost, as Show me's Jam
            // kitchen tile was in e2e:feature-tips.)
            if (shownShelf !== null && (!shelf || shelf === shownShelf)) return;
            // (Opened on a shelf, as "Show me" does: it opens on that shelf once its props are in.)
            openTab(tab, shelf);
          });
          if (groups.length === 0) {
            this.trayGlide++;
            scroller.innerHTML = `<div class="tray-loading">${tr("Unpacking…")}</div>`;
            return;
          }
        }
      }
      // Game mode: kits and furniture not learned yet stay off the tray (`shownGroups`).
      if (this.trayKnown) groups = shownGroups(groups, this.trayKnown);
      const open = shelf ? groups.find((g) => g.label === shelf) : undefined;
      if (groups.length === 1) showItems(groups, groups[0], false);
      else if (open) showItems(groups, open);
      else showGroups(groups);
    };
    /**
     * Game mode on a narrow phone: the tabs share their row with the tools (Draw, Clear, Turn, Flip), and must all show
     * without a sideways scroll. Tightened by CSS first (`max-width: 380px`); if they still don't fit (the Roads tab
     * learned, or Turn and Flip beside Industries), the tabs not open show their picture only, then all of them do (the
     * open one is still the lifted cream tab; each keeps its name for a screen reader and the tooltip). Measured only
     * when a tab opens or the row's room changes (a shelf opens, the tools change, a turn of the phone), never per frame.
     */
    /**
     * The tab strip scrolls when its tabs don't fit (Sandbox's ten at 390 px): its edges fade where there are more,
     * and a › button past the last one shown scrolls on (QA 2026-11-03: half of them were out of sight, no hint they
     * were there). Measured on a scroll, a tab opening and a change of the row's room, never per frame.
     */
    const tabsMore = button("›", tr("More tabs"), () => {
      // (At the strip's end it turns to ‹ and goes back.)
      // A page on: the first tab cut off (or under the fade) at the right comes in whole at the left, so none is ever
      // skipped half shown; back, the last one cut off at the left comes in whole at the right.
      const back = !tabs.classList.contains("more-right");
      const fade = 26;
      const x0 = tabs.scrollLeft;
      const w = tabs.clientWidth;
      const all = [...tabs.children] as HTMLElement[];
      const at = (t: HTMLElement) => t.offsetLeft - all[0].offsetLeft;
      let left: number;
      if (!back) {
        const cut = all.find((t) => at(t) + t.offsetWidth > x0 + w - fade);
        left = cut ? Math.max(x0 + 40, at(cut) - fade) : x0 + w;
      } else {
        const cut = [...all].reverse().find((t) => at(t) < x0 + fade);
        left = cut ? Math.min(x0 - 40, at(cut) + cut.offsetWidth + fade - w) : 0;
      }
      tabs.scrollTo({ left, behavior: "smooth" });
    }, "tabs-more");
    tabsMore.hidden = true;
    const tabEdges = () => {
      const more = tabs.scrollWidth - tabs.clientWidth;
      const left = more > 1 && tabs.scrollLeft > 1;
      const right = more > 1 && tabs.scrollLeft < more - 1;
      tabs.classList.toggle("more-left", left);
      tabs.classList.toggle("more-right", right);
      const shown = left || right;
      if (tabsMore.hidden === shown) tabsMore.hidden = !shown;
      const arrow = right ? "›" : "‹";
      if (shown && tabsMore.textContent !== arrow) {
        tabsMore.textContent = arrow;
        tabsMore.title = right ? tr("More tabs") : tr("Back to the first tabs");
        tabsMore.setAttribute("aria-label", tabsMore.title);
      }
    };
    let edgesQueued = 0;
    tabs.addEventListener(
      "scroll",
      () => {
        if (edgesQueued) return;
        edgesQueued = requestAnimationFrame(() => {
          edgesQueued = 0;
          tabEdges();
        });
      },
      { passive: true },
    );
    const fitTabs = () => {
      fitTabsOnly();
      // The open tab in full view (a tab opened from elsewhere, as a goal's Show me, may be scrolled out of the strip).
      const active = tabs.querySelector<HTMLElement>(".tab.active");
      if (active && tabs.scrollWidth > tabs.clientWidth + 1) {
        const a = active.offsetLeft - tabs.offsetLeft;
        // (Clear of the edges' fade, 26 px.)
        if (a < tabs.scrollLeft + 26) tabs.scrollLeft = a - 30;
        else if (a + active.offsetWidth > tabs.scrollLeft + tabs.clientWidth - 26) tabs.scrollLeft = a + active.offsetWidth - tabs.clientWidth + 30;
      }
      tabEdges();
    };
    const fitTabsOnly = () => {
      tabs.classList.remove("short", "icons");
      if (this.trayMode !== "game" || tabs.children.length === 0 || [...tabs.children].some((t) => !(t as HTMLElement).dataset.icon)) return;
      for (const step of ["short", "icons"]) {
        if (tabs.scrollWidth <= tabs.clientWidth + 1) return;
        tabs.classList.add(step);
      }
    };
    // (Watching the row and the tools, not the tabs: fitting changes the tabs, never these, so it can't loop.)
    let fitKey = "";
    const fitWatch = new ResizeObserver(() => {
      const key = `${head.clientWidth} ${tools.offsetWidth}`;
      if (key === fitKey) return;
      fitKey = key;
      fitTabs();
    });
    let list: TrayTab[] = [];
    this.openTrayTab = (id, shelf) => {
      const tab = list.find((t) => t.id === id);
      // (Show me, a goal, the tutorial: what it shows is on the shelves, so a folded tray opens.)
      if (tab) this.setTrayFolded(false);
      if (tab) openTab(tab, shelf);
    };
    this.reopenTray = () => {
      if (openDef) openTab(openDef);
    };
    this.showTabs = (mode, keep = false) => {
      tabs.innerHTML = "";
      list = this.shownTabs(mode);
      this.tabsKey = list.map((t) => t.id).join(" ");
      const was = openId;
      for (const tab of list) {
        // Tapping a tab (even the open one) goes back to its groups. (Drawing on a phone on its side, the tray is only
        // its tabs, its shelves put away for the map's sake: a tab tapped there puts the pencil down, so they show.)
        const t = button(say(tab.label), say(tab.label), () => {
          if (this.drawing && getComputedStyle(scroller).display === "none") this.handlers.trayDraw(false);
          // (Folded away on a phone: a tab tapped opens the tray again, on that tab.)
          this.setTrayFolded(false);
          openTab(tab);
        }, "tab");
        t.dataset.tab = tab.id;
        if (tab.icon) t.dataset.icon = tab.icon;
        tabs.appendChild(t);
      }
      // (Tabs shown again as one came or went (Roads, learned): the open one stays open. A new mode opens the first.)
      openTab((keep ? list.find((t) => t.id === was) : undefined) ?? list[0]);
    };
    // Turn and flip, for track pieces: set how the next piece comes out, or turn the one in hand (with another finger).
    const orient = el("div", "tray-orient");
    // (On a phone they sit in the tray's tab row as icons: their words go.)
    this.flipTrayBtn = button(`⇋<span class="chip-word"> ${tr("Flip")}</span>`, tr("Mirror the next piece (or the one you're holding)"), () => this.handlers.trayFlip(), "chip text tray-flip");
    const turnBtn = button(
      `↻<span class="chip-word"> ${tr("Turn")}</span><span class="turn-arrow">↑</span>`,
      tr("Turn the next piece (or the one you're holding) an eighth of a turn (Shift: 15°; or twist a held piece with two fingers)"),
      () => this.handlers.trayTurn(shiftClick),
      "chip text",
    );
    this.turnArrow = turnBtn.querySelector<HTMLElement>(".turn-arrow");
    // Tapped with a second finger while the first holds a piece (QA): a browser sends no click for a finger that isn't
    // the first, so these act on that finger's lift over them (the first finger's tap still clicks, once).
    const secondFinger = (b: HTMLButtonElement, act: () => void) =>
      b.addEventListener("pointerup", (e) => {
        if (e.pointerType === "touch" && !e.isPrimary && b.contains(document.elementFromPoint(e.clientX, e.clientY))) act();
      });
    secondFinger(turnBtn, () => this.handlers.trayTurn());
    secondFinger(this.flipTrayBtn, () => this.handlers.trayFlip());
    orient.append(turnBtn, this.flipTrayBtn);
    // Draw: a drag on the map lays a line of track behind the finger (see DrawHand).
    this.drawBtn = button(`✎<span class="draw-word"> ${tr("Draw||track, with a finger")}</span>`, tr("Draw track: drag from the end of a track, or across the ground"), () => this.handlers.trayDraw(!this.drawing), "chip text tray-draw");
    // The tab row and the tools (Draw, Turn, Flip): on a big screen the tools float above the tray (the row is just the
    // tabs); on a phone they share the tab row, at its right, the tabs scrolling in what's left (they never cover a tab,
    // nor the track being laid). First in the page, as they were, for a keyboard and a screen reader; on a phone the
    // row shows them after the tabs.
    // Clear: a tap takes away what's under it, a sweep all it passes over (any tab).
    this.eraseBtn = button(`🧽<span class="chip-word"> ${tr("Clear||take track and things away")}</span>`, tr("Clear: tap or sweep over track and things to take them away"), () => this.handlers.trayErase(!this.erasing), "chip text tray-erase");
    const pens = el("div", "tray-pens");
    pens.append(this.drawBtn, this.eraseBtn);
    const tools = el("div", "tray-tools");
    tools.append(pens, orient);
    const head = el("div", "tray-head");
    head.append(tools, tabs, tabsMore);
    fitWatch.observe(head);
    fitWatch.observe(tools);
    this.tray.append(head, scroller);
    // On a phone (style.css `.tray-fold`), a pull on the tray's top edge folds it down to its tabs and tools, for more
    // of the map; a tap on it or on a tab opens it again. Kept on this device. (Open the first time: the shelves are
    // where a new player starts.)
    this.trayFoldBtn = button(uiIcon("fold"), "", () => this.setTrayFolded(!this.trayFolded), "tray-fold");
    this.tray.append(this.trayFoldBtn);
    this.setTrayFolded(loadTrayFolded(), false);
    this.root.appendChild(this.tray);
    // The room the tray takes at the screen's foot, for the cards that stand on it (`--tray-room` in style.css: a
    // workshop's card at 2000×1165 ran under the tray's tabs, its foot set for a shorter tray). Measured when the tray
    // or the window changes size, never per frame; a tray not shown (0 tall) keeps the last room, so a card doesn't jump.
    // Folding or opening it measures again itself too (`setTrayFolded`).
    const root = document.documentElement;
    this.fitTrayRoom = () => {
      const r = this.tray.getBoundingClientRect();
      const px = `${Math.round(innerHeight - r.top)}px`;
      if (r.height <= 0 || root.style.getPropertyValue("--tray-room") === px) return;
      root.style.setProperty("--tray-room", px);
    };
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(this.fitTrayRoom).observe(this.tray);
    addEventListener("resize", this.fitTrayRoom);

    // Beside the HUD, not in it, so a toast shows over the panels opened over the HUD too (the Blueprints board).
    this.root.after(this.toasts.el);

    this.help.hidden = true;
    this.help.innerHTML = `
      <div class="help-card">
        <h2>${tr("Welcome to Woodrail")}</h2>
        <div class="tips">
          <div class="tip"><span class="tip-art art-build"></span><b>${tr("Build")}</b><span>${tr("Tap a shelf in the tray, then drag a piece out. Or tap ✎ Draw and draw a line of track with a finger.")}</span></div>
          <div class="tip"><span class="tip-art art-run"></span><b>${tr("Run")}</b><span>${tr("Drop a train on the track and tap the engine to set it going.")}</span></div>
          <div class="tip"><span class="tip-art art-look"></span><b>${tr("Look around")}</b><span>${tr("Drag to pan, pinch or scroll to zoom, double-tap to take a closer look.")}</span></div>
        </div>
        <p class="help-goals">${tr("<b>Goals</b> at the top say what to do next: tap <b>Show me</b> to see where.")}</p>
        <details class="more-help">
          <summary>${tr("More help")}</summary>
          <ul>
            <li>${tr("<b>Pegs</b> click into holes when they're close.")}</li>
            <li>${tr("<b>Edit:</b> tap a piece to rotate, flip or delete it. Drag it to move it; drop it on the tray to put it away.")}</li>
            <li>${tr("<b>Switches:</b> tap the yellow lever to change the points.")}</li>
            <li>${tr("<b>Towns:</b> join two stations with track to connect their towns.")}</li>
            <li>${tr("<b>Camera:</b> right-drag or two-finger twist to orbit.")}</li>
          </ul>
          <p class="help-keys">${tr("Keys: WASD or arrows pan · Q E turn · R F tilt (Shift: faster) · R rotate, F (or tap Cmd/Ctrl) flip what’s selected · Del delete · Ctrl+Z undo · Space pause · ` performance")}</p>
        </details>
      </div>`;
    // Illustrate the tips with the same rendered pictures as the tray (or, on a first visit, once they're drawn).
    for (const key of Object.keys(HELP_ART)) {
      const url = this.thumbs.get(key);
      if (url) this.setHelpArt(key, url);
    }
    const look = this.help.querySelector<HTMLElement>(".art-look");
    if (look) look.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="#6a4a2c" stroke-width="3" stroke-linecap="round"><circle cx="21" cy="21" r="11"/><path d="m29.5 29.5 9 9"/><path d="M21 16v10M16 21h10"/></svg>`;
    const ok = button(tr("Let's play"), tr("Close help"), () => this.closeHelp(), "chip text primary");
    this.help.querySelector(".help-card")!.appendChild(ok);
    this.root.appendChild(this.help);
    this.coach = new ControlsTutorial(
      () => h.cameraView(),
      (touch) =>
        this.trayMode === "game"
          ? touch ? tr("Your goals are at the top: tap Show me to see where.") : tr("Your goals are at the top: click Show me to see where.")
          : touch
            ? tr("Now build: drag a piece out of the tray.")
            : tr("Now build: drag a piece out of the tray, or click one and then the map."),
      () => h.cameraGliding?.() ?? false,
    );
    this.coach.onDone = (skipped) => {
      // (Seen: the help card doesn't come up on its own after it. It's in the menu, and the coach's last card.)
      try {
        localStorage.setItem("woodrail.helpSeen", "1");
      } catch {
        // storage unavailable
      }
      this.toasts.flush();
      h.tutorialDone?.(skipped);
    };
    this.coach.onMoreHelp = () => this.showHelp();
    // Held upright, a phone's coach sits just above the tray and its chips (see .coach in style.css).
    const placeCoach = () => this.coach.root.style.setProperty("--coach-bottom", `${Math.round(innerHeight - this.chipsTop() + 10)}px`);
    this.coach.onShow = placeCoach;
    addEventListener("resize", () => {
      if (this.coach.shown) placeCoach();
    });
    this.root.appendChild(this.coach.root);

    this.perf.hidden = true;
    this.root.appendChild(this.perf);
    this.setMode("sandbox");
  }

  /** Where the tray's chips start (Draw, Turn and Flip above it), or the tray where none show: in client pixels. */
  chipsTop(): number {
    let top = this.tray.getBoundingClientRect().top;
    for (const chip of [this.drawBtn, this.eraseBtn, this.tray.querySelector<HTMLElement>(".tray-orient")]) {
      const r = chip?.getBoundingClientRect();
      if (r && r.height > 0) top = Math.min(top, r.top);
    }
    return top;
  }

  /**
   * What's taking taps on the map now (picking pieces, drawing, clearing, picking a route's stops): while any is, a tap
   * on a toast goes through it to the map (QA: picking, a tap on a piece under it hit the toast instead, twice), and it
   * isn't dismissed by a tap.
   */
  private readonly mapTaps = new Set<string>();
  setMapTaps(why: string, on: boolean): void {
    if (on === this.mapTaps.has(why)) return;
    if (on) this.mapTaps.add(why);
    else this.mapTaps.delete(why);
    this.toasts.el.classList.toggle("taps-through", this.mapTaps.size > 0);
  }

  /** Light up the Draw chip a moment (a goal's Show me: the line can be drawn). */
  nudgeDraw(): void {
    this.drawBtn.classList.add("nudge");
    window.setTimeout(() => this.drawBtn.classList.remove("nudge"), 4000);
  }

  /** Show whether drawing track is on (the Draw chip lit). */
  setDrawing(on: boolean): void {
    this.setMapTaps("drawing", on);
    this.drawing = on;
    this.drawBtn.classList.toggle("active", on);
    this.tray.classList.toggle("drawing", on);
  }

  /** Show whether clearing is on (the Clear chip lit). */
  setErasing(on: boolean): void {
    this.setMapTaps("erasing", on);
    this.erasing = on;
    this.eraseBtn.classList.toggle("active", on);
    this.tray.classList.toggle("erasing", on);
  }

  /** The land tool in use (the Land tab open), or null. */
  private landTool: LandTool | null = null;
  /** The Land tab is open (Sandbox): its tools stay chosen till another tab opens. */
  private landTabOpen = false;

  /** Choose a land tool (null when leaving the Land tab): mark it in the tray and tell the game. */
  chooseLandTool(tool: LandTool | null): void {
    if (tool === this.landTool) return;
    this.landTool = tool;
    for (const b of this.tray.querySelectorAll<HTMLElement>(".tray-tool")) b.classList.toggle("active", b.dataset.tool === tool);
    this.handlers.landTool(tool);
  }

  /** A tray picture drawn: keep it, and put it in place of any placeholder showing. */
  setThumbnail(key: string, url: string): void {
    this.thumbs.set(key, url);
    this.setHelpArt(key, url);
    for (const node of this.tray.querySelectorAll<HTMLElement>(`[data-thumb="${CSS.escape(key)}"]`)) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.draggable = false;
      node.replaceWith(img);
    }
  }

  /** A help tip's picture, if `key` is one of theirs. */
  private setHelpArt(key: string, url: string): void {
    const sel = HELP_ART[key];
    const node = sel ? this.help.querySelector<HTMLElement>(sel) : null;
    if (node) node.style.backgroundImage = `url(${url})`;
  }

  /** Show the help card if this player hasn't closed it before. */
  firstVisitHelp(): void {
    let seen = false;
    try {
      seen = localStorage.getItem("woodrail.helpSeen") === "1";
    } catch {
      seen = false;
    }
    // A first visit: the camera tutorial (it leads into the goals); the help card is in the menu, and its last card.
    if (!seen && !ControlsTutorial.seen()) this.coach.start();
  }

  /** Label the mode by the logo and offer its own map items in the menu. */
  /** Rebuild the tray's tabs for a mode (set in the constructor, where the tray is built). */
  private showTabs: (mode: GameMode, keep?: boolean) => void = () => {};
  private openTrayTab: (id: string, shelf?: string) => void = () => {};
  private trayFoldBtn!: HTMLButtonElement;
  private trayFolded = false;

  /** The tray folded to its tabs and tools (on a phone; a bigger screen has room and shows no pull), or open. */
  private setTrayFolded(on: boolean, save = true): void {
    if (on === this.trayFolded && save) return;
    this.trayFolded = on;
    this.tray.classList.toggle("folded", on);
    this.root.classList.toggle("tray-folded", on);
    const title = on ? tr("Open the tray") : tr("Fold the tray away, for more of the map");
    this.trayFoldBtn.title = title;
    this.trayFoldBtn.setAttribute("aria-label", title);
    this.trayFoldBtn.setAttribute("aria-expanded", String(!on));
    if (save) saveTrayFolded(on);
    // Measured now, the class just set (one layout, on a tap), not only in the next rendering step where the observer
    // reports: on CI's software GL, busy drawing, that came after the e2e looked (phone-room `fold`, 2026-11-27: room
    // 159 over a 59 px tray, every run). And again a frame on, for anything the fold moves after it.
    this.fitTrayRoom();
    requestAnimationFrame(() => this.fitTrayRoom());
  }
  /** Measure the room the tray takes at the screen's foot into `--tray-room` (set up with the tray). */
  private fitTrayRoom: () => void = () => {};
  private reopenTray: () => void = () => {};

  /**
   * Which of the tray's items hidden till learned (`unlearned: "hide"`: Game mode's kits) show: set by the game (null:
   * all of them, as in Sandbox). `trayLearned` shows the tray again once something's learned.
   */
  trayKnown: ((item: TrayItem) => boolean) | null = null;

  /**
   * Game mode: is a tab's blueprint learned (`TrayTab.gameTech`: the Roads tab)? Set by the game; null outside Game
   * mode. `refreshTabs` shows the tabs again when it changes.
   */
  tabKnown: ((tech: string) => boolean) | null = null;
  private tabsKey = "";

  /** The tabs a mode shows now: in Game mode, those that need a blueprint only once it's learned. */
  private shownTabs(mode: GameMode): TrayTab[] {
    return trayTabs(mode).filter((t) => !t.gameTech || mode !== "game" || this.tabKnown?.(t.gameTech) === true);
  }

  /** Show the tray's tabs again if one has come or gone (a blueprint learned, another game loaded). Cheap if not. */
  refreshTabs(): void {
    if (this.trayMode === null) return;
    if (this.shownTabs(this.trayMode).map((t) => t.id).join(" ") !== this.tabsKey) this.showTabs(this.trayMode, true);
  }

  /** Something was learned: the open tab shows again, with what it brought (back at its shelves), and any tab it opened. */
  trayLearned(): void {
    const key = this.tabsKey;
    this.refreshTabs();
    if (this.tabsKey === key) this.reopenTray();
  }

  /**
   * What a tray item's corner says (Game mode's toy box: how many are left, or that it's locked), or null for nothing.
   * Set by the game; `refreshTrayBadges` applies it to the items showing.
   */
  trayBadge: ((item: TrayItem) => { text: string; empty: boolean; attention?: boolean; craft?: boolean; locked?: boolean } | null) | null = null;
  private trayButtons: [HTMLElement, TrayItem][] = [];

  /**
   * How a locked tray item is unlocked, in plain words ("Research Signals to unlock"), and the blueprint the Research
   * picker can open on (null: none). Set by the game (Game mode).
   */
  trayLock: ((item: TrayItem) => { text: string; jump: string | null } | null) | null = null;
  /** Take the locked tile's note away (if it's up). */
  hideLockNote(): void {
    this.notes.hideLockNote();
  }

  refreshTrayBadges(): void {
    for (const [b, item] of this.trayButtons) this.decorate(b, item);
  }

  private decorate(b: HTMLElement, item: TrayItem): void {
    const badge = this.trayBadge?.(item) ?? null;
    let tag = b.querySelector<HTMLElement>(".have");
    b.classList.toggle("attention", badge?.attention === true);
    // None left, but it can be made on the spot: its cost shows instead of a dead zero.
    b.classList.toggle("craft", badge?.craft === true);
    // Not learned yet: says so in its corner (and no ★ to make it a favourite), and how to unlock it in its tooltip.
    b.classList.toggle("locked", badge?.locked === true);
    const lock = badge?.locked ? (this.trayLock?.(item) ?? null) : null;
    if (lock) b.dataset.tipLock = `🔒 ${lock.text}`;
    else delete b.dataset.tipLock;
    if (!badge) {
      tag?.remove();
      b.classList.remove("empty");
      return;
    }
    if (!tag) b.appendChild((tag = el("span", "have")));
    if (tag.textContent !== badge.text) {
      tag.textContent = badge.text;
      // One line always: a long cost ("30\uE000 10🪨 100🪙") in smaller type.
      const size = costTagSize(badge.text);
      tag.classList.toggle("long", size !== null);
      tag.style.fontSize = size === null ? "" : `${size}px`;
    }
    b.classList.toggle("empty", badge.empty);
  }

  /** Open a tray tab (and one of its shelves), as if tapped: "Show me" reaches for what a goal needs. */
  openTray(id: string, shelf?: string): void {
    this.openTrayTab(id, shelf);
  }

  /**
   * Point at a tray tile (`trayKey`: "piece:depot-mill"): scrolled into view on its shelf and ringed in blue till the
   * next tap anywhere (a town card's Find a mill ›). After `openTray` for its tab.
   */
  pointAtTile(key: string): void {
    const tile = this.tray.querySelector<HTMLElement>(`.tray-item[data-key="${CSS.escape(key)}"]`);
    if (!tile) return;
    tile.scrollIntoView({ block: "nearest", inline: "center" });
    tile.classList.add("pointed");
    setTimeout(() => window.addEventListener("pointerdown", () => tile.classList.remove("pointed"), { once: true, capture: true }), 0);
  }
  private trayMode: GameMode | null = null;

  setMode(mode: GameMode): void {
    if (mode !== this.trayMode) {
      this.trayMode = mode;
      this.showTabs(mode);
    }
    this.modeTag.innerHTML = mode === "game" ? `${tr("Game")} <span class="beta">${tr("Beta")}</span>` : tr("Sandbox");
    this.modeTag.className = `mode-tag mode-${mode}`;
    for (const b of this.sandboxItems) b.hidden = mode !== "sandbox";
    this.chainItem.hidden = mode !== "sandbox";
    this.tipsItem.hidden = mode !== "game";
    for (const b of this.gameItems) b.hidden = mode !== "game";
    // (The help's line about goals: only Game has them.)
    const goalsHelp = this.help.querySelector<HTMLElement>(".help-goals");
    if (goalsHelp) goalsHelp.hidden = mode !== "game";
    this.mapBtn.hidden = mode !== "game";
    this.boardBtn.hidden = mode !== "game";
    if (mode !== "game") this.setResearchPill(null);
  }

  /**
   * The research pill: shown with what's being researched ("📘 Mills \uE0000/6 🌾0/6", a bar for how far), "Pick research"
   * with nothing picked, or hidden (null). Called when the research changes (`pillKey`); the DOM is touched only when
   * what it shows does.
   */
  setResearchPill(v: PillView | null): void {
    const text = pillText(v);
    const key = v ? `${text}|${Math.round(v.fill * 100)}` : "";
    if (key === this.pillShown) return;
    this.pillShown = key;
    this.pillView = v;
    this.researchPill.hidden = !v;
    if (!v) return;
    this.researchPill.querySelector(".rp-name")!.textContent = v.name;
    this.researchPill.style.setProperty("--fill", `${Math.round(v.fill * 100)}%`);
    this.researchPill.classList.toggle("idle", v.idle);
    // (How many more wait in the queue, #14: a small "+2" in its corner, drawn by CSS from this.)
    this.researchPill.setAttribute("data-more", v.more > 0 ? `+${v.more}` : "");
    const { name, words, more: n } = v;
    this.researchPill.title = v.idle ? tr("Pick research") : n > 0 ? tr("{name}: {words} ({n} more in the queue). Tap for Research", { name, words, n }) : tr("{name}: {words}. Tap for Research", { name, words });
    this.researchPill.setAttribute("aria-label", v.idle ? tr("Pick research") : n > 0 ? tr("Research: {name}, {words} ({n} more in the queue)", { name, words, n }) : tr("Research: {name}, {words}", { name, words }));
    this.fitPill();
  }

  /**
   * The pill whole where it can be. The count first: every good the research needs; where they don't all fit, the
   * ones all in go, then the good most lacking with "+1" (`pillCount`). Still too wide (360 px, a four-figure purse):
   * the name gives way (it's in the tooltip, and the picker a tap opens) and the count has both lines (`rp-goods`). So
   * no good is cut off unsaid. Then the name (QA: "Train ro…" at 360 px): a little smaller if it's cut, and then over
   * two lines if it's still cut (shortened with "…" only past that). Measured when the pill's text or its room
   * changes, never per frame.
   */
  private fitPill(): void {
    const p = this.researchPill;
    p.classList.remove("rp-small", "rp-wrap", "rp-goods", "rp-bare");
    const n = p.querySelector<HTMLElement>(".rp-name")!;
    const c = p.querySelector<HTMLElement>(".rp-count")!;
    const v = this.pillView;
    if (v) c.textContent = pillCount(v, 0);
    // (Squeezed to a finger's width, at 360 px beside the coins, the date and the spark balance: its 📘 and its bar
    // alone, not "Pi… rese…"; its title still says it.)
    // (Busy, its count alone, as short as it goes.)
    if (!p.hidden && v && this.sparkBtn?.hidden === false && p.clientWidth > 0 && p.clientWidth < 60) {
      if (v.idle) p.classList.add("rp-bare");
      else {
        p.classList.add("rp-goods");
        const over = (e: HTMLElement) => e.scrollWidth > e.clientWidth + 1;
        for (const fit of [1, 2] as const) if (over(c)) c.textContent = pillCount(v, fit);
      }
      return;
    }
    if (p.hidden || n.clientWidth === 0 || !v) return;
    const over = (e: HTMLElement) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1;
    for (const fit of [1, 2] as const) {
      if (!over(c)) break;
      c.textContent = pillCount(v, fit);
    }
    if (over(c) && v.parts.length > 1) {
      p.classList.add("rp-goods");
      c.textContent = pillCount(v, 1);
      // ("+2 more" on its own line where it fits: not to be read as the queue's "+1" in the corner.)
      if (over(c)) c.textContent = tr("{goods} more||still to bring, on the research button", { goods: pillCount(v, 2) });
      if (over(c)) c.textContent = pillCount(v, 2);
      return;
    }
    const cut = () => over(n);
    if (cut()) p.classList.add("rp-small");
    if (cut()) p.classList.add("rp-wrap");
    // (Beside the spark balance, a name still cut after both ("Pick rese…" at 390 px): its 📘 alone, as at 360.)
    const t = p.querySelector<HTMLElement>(".rp-text");
    if (v.idle && this.sparkBtn?.hidden === false && (cut() || over(c) || (t !== null && over(t)))) {
      p.classList.remove("rp-small", "rp-wrap");
      p.classList.add("rp-bare");
    }
  }

  /** Show the railway's date (null: hide it, outside Game mode). The page is touched only when the text changes. */
  setDate(text: string | null): void {
    const hidden = text === null;
    if (this.dateTag.hidden !== hidden) this.dateTag.hidden = hidden;
    if (text !== null && this.dateTag.textContent !== text) this.dateTag.textContent = text;
  }

  /** Show the coins (null: hide them, outside Game mode). A rise pops the count. */
  setCoins(n: number | null): void {
    this.coinTag.hidden = n === null;
    if (n === null) return;
    const text = String(n);
    const was = Number(this.coinTag.dataset.n ?? n);
    if (this.coinTag.dataset.n === text) return;
    this.coinTag.dataset.n = text;
    // (A short count on a phone's top bar: 12k, not 12345.)
    this.coinTag.innerHTML = `<i></i>${n >= 10000 ? `${Math.floor(n / 1000)}k` : text}`;
    this.coinTag.title = tr("{n} coins: towns pay them for deliveries; they buy land", { n });
    // (The land card's coins against its price, kept as they come in.)
    if (this.landView?.coins != null && this.landView.coins !== n) this.setLandCard({ ...this.landView, coins: n });
    if (n > was) {
      this.coinTag.classList.remove("pop");
      void this.coinTag.offsetWidth;
      this.coinTag.classList.add("pop");
    }
  }

  /**
   * Show the spark balance (null: hide it: outside Game mode, or before the map has made a spark). The page is touched
   * only when what's shown changes; an open sheet is drawn again with it.
   */
  setSparks(v: SparkView | null): void {
    const key = v?.key ?? "";
    if (key === this.sparkKey) return;
    this.sparkKey = key;
    const b = this.sparkBtn;
    b.hidden = v === null;
    if (v === null) {
      this.closeSparkSheet();
      return;
    }
    b.classList.toggle("short", v.short > 0);
    b.innerHTML = `<span class="sp-icon" aria-hidden="true">⚡</span><span class="sp-count"></span>`;
    (b.lastChild as HTMLElement).textContent = v.label;
    b.title = v.title;
    b.setAttribute("aria-label", v.title);
    this.drawSparkSheet(v);
  }

  /** Is the spark sheet open? */
  get sparkSheetOpen(): boolean {
    return !this.sparkSheet.hidden;
  }

  private sparkView: SparkView | null = null;

  private drawSparkSheet(v: SparkView): void {
    this.sparkView = v;
    const sh = this.sparkSheet;
    sh.innerHTML = "";
    const head = el("div", "sparks-head");
    head.append(el("span", "sparks-title", tr("Sparks")), el("span", `sparks-stamp${v.short > 0 ? " short" : ""}`, v.short > 0 ? tr("{n} short||sparks of power", { n: v.short }) : tr("{n} spare||sparks of power", { n: v.spare })));
    const x = button("✕", tr("Close"), () => this.closeSparkSheet(), "close");
    head.append(x);
    sh.append(head);
    for (const l of v.lines) {
      const line = el("div", `sparks-line${l.warn ? " warn" : ""}`);
      // (As text, not `el`'s markup: it can name an engine, and a name can be anything.)
      line.textContent = l.text;
      sh.append(line);
    }
  }

  toggleSparkSheet(open = this.sparkSheet.hidden): void {
    if (!open) return this.closeSparkSheet();
    if (!this.sparkView || this.sparkBtn.hidden) return;
    this.closeMenu();
    this.sparkSheet.hidden = false;
    this.sparkBtn.setAttribute("aria-expanded", "true");
    this.sparkBtn.classList.add("active");
    // Gone with a tap anywhere else or Esc (nothing per frame: the sheet is still).
    const away = (e: Event) => {
      if (e.target instanceof Node && (this.sparkSheet.contains(e.target) || this.sparkBtn.contains(e.target))) return;
      this.closeSparkSheet();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.closeSparkSheet();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    this.sparkSheetOff = () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
    };
  }

  closeSparkSheet(): void {
    this.sparkSheetOff?.();
    this.sparkSheetOff = null;
    if (this.sparkSheet.hidden) return;
    this.sparkSheet.hidden = true;
    this.sparkBtn.setAttribute("aria-expanded", "false");
    this.sparkBtn.classList.remove("active");
  }

  /** The Research button (and the pill standing in for it on a phone): lit while the picker's open. */
  setBoardButton(open: boolean): void {
    // (Another view opening puts the ☰ menu away: it isn't left over the board.)
    if (open) this.closeMenu();
    this.boardBtn.classList.toggle("active", open);
    this.researchPill.classList.toggle("active", open);
  }

  /** What Update does (`showUpdate`), or undefined: no newer build yet. */
  private onUpdate: (() => void) | undefined;

  /**
   * A newer build is out: Update on the bar, there till it's tapped (on a phone under the goals bar at the right, as
   * Re-rail; under Re-rail when both show), in the menu too, and said once in a toast. Before, it was only in the menu
   * with a dot on its button, and the toast went in 6 s: easy to miss, and players stayed on old builds.
   */
  showUpdate(onTap: () => void): void {
    if (this.onUpdate) return;
    this.onUpdate = () => {
      this.menu.hidden = true;
      onTap();
    };
    const item = button(tr("New version · Update"), tr("A newer version of Woodrail is ready: saves, then reloads"), this.onUpdate, "menu-item menu-update");
    this.menu.prepend(item);
    this.updateBtn.hidden = false;
    this.watchChips();
    this.toast(tr("A new version of Woodrail is ready: tap Update"), false, 6000);
  }

  /** The map view is open: its button lit, the goals and tray put away. */
  setMapOpen(open: boolean): void {
    // (The ☰ menu isn't left open over the map, hiding its labels.)
    if (open) this.closeMenu();
    this.mapBtn.classList.toggle("active", open);
    this.root.classList.toggle("map-open", open);
    // A toast up as it opens or closes goes where it should now (the goals put away or back); again once the view has
    // glided to the whole map (`mapSettled`: the labels it keeps clear of have moved).
    this.toasts.refit();
  }

  /** Hide or show the whole play overlay (the title screen covers the game). */
  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    this.toasts.el.hidden = !visible;
    if (!visible) this.menu.hidden = true;
    else requestAnimationFrame(() => this.fitTrayLabels());
  }

  /** Mark the tray's labels too long for their tiles (see the tray's `fitLabels`). */
  private fitTrayLabels: () => void = () => {};

  showHelp(): void {
    this.help.hidden = false;
  }

  /** The help card, for Esc and Android's Back (ui/esc-sheets.ts): closed as Let's play closes it. */
  readonly helpSheet: EscSheet = { root: this.help, close: () => this.closeHelp() };

  private closeHelp(): void {
    this.help.hidden = true;
    this.toasts.flush();
    try {
      localStorage.setItem("woodrail.helpSeen", "1");
    } catch {
      // storage unavailable: help shows again next visit
    }
  }

  /** Is the ☰ menu open? */
  get menuOpen(): boolean {
    return !this.menu.hidden;
  }

  /** Put the ☰ menu away (another view opened, or Esc). */
  closeMenu(): void {
    if (this.menu.hidden) return;
    this.toggleMenu();
  }

  toggleMenu(): void {
    this.menu.hidden = !this.menu.hidden;
    // It opens at its top, the playing items (Redo, Add land, Lines) in view: it scrolls when the screen is short, and
    // kept where it was left, a menu last scrolled down to Report a bug opened with those out of sight above.
    if (!this.menu.hidden) this.menu.scrollTop = 0;
    if (!this.menu.hidden) this.mapCodeItem.textContent = tr("Map seed: {code}", { code: this.handlers.mapCode() });
    // The toast showing is over the menu's top items: it goes (the next waiting, if any, comes on under the menu).
    if (!this.menu.hidden && this.toasts.up) this.toasts.dismiss();
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
    // (On a phone Redo shows, under the bar, only while there's something to redo: after an Undo, till an edit.)
    if (this.redoBtn.classList.contains("can-redo") !== canRedo) {
      this.redoBtn.classList.toggle("can-redo", canRedo);
      this.watchChips();
    }
    this.redoItem.disabled = !canRedo;
  }

  /** The time control's clock: shown (`open`: more than 1× can be had), and the speed it's at. */
  setSpeed(speed: number, open: boolean, next: number): void {
    if (this.speedBtn.hidden !== !open) {
      this.speedBtn.hidden = !open;
      this.watchChips();
    }
    const label = `${speed}×`;
    if (this.speedBtn.textContent !== label) this.speedBtn.textContent = label;
    const title = next === 1 ? tr("Back to normal speed") : tr("Run at {speed}×", { speed: next });
    // (Asked four times a second: written only when it changes, or every ask was two DOM writes.)
    if (this.speedBtn.title !== title) {
      this.speedBtn.title = title;
      this.speedBtn.setAttribute("aria-label", title);
    }
    this.speedBtn.classList.toggle("active", speed > 1);
  }

  setPaused(paused: boolean): void {
    this.pauseBtn.innerHTML = uiIcon(paused ? "play" : "pause");
    this.pauseBtn.title = paused ? tr("Resume (Space)") : tr("Pause (Space)");
    this.pauseBtn.setAttribute("aria-label", this.pauseBtn.title);
    this.pauseBtn.classList.toggle("active", paused);
    this.pausedSign.hidden = !paused;
    this.root.classList.toggle("paused", paused);
  }

  /** The paused tip's Show where: the ▶ on the bar pulsed a few times (CSS only, no frames drawn). */
  pulsePause(): void {
    const b = this.pauseBtn;
    b.classList.remove("tip-pulse");
    // (Read back so the class put on again restarts the pulse.)
    void b.offsetWidth;
    b.classList.add("tip-pulse");
    b.addEventListener("animationend", () => b.classList.remove("tip-pulse"), { once: true });
  }

  /** The fullscreen button's icon and words follow the page (the button, Esc, the browser's own controls). */
  private setFullscreen(on: boolean): void {
    this.fullBtn.innerHTML = uiIcon(on ? "exit-fullscreen" : "fullscreen");
    this.fullBtn.title = on ? tr("Leave fullscreen") : tr("Fullscreen");
    this.fullBtn.setAttribute("aria-label", this.fullBtn.title);
    this.fullBtn.classList.toggle("active", on);
    this.fullItem.textContent = on ? tr("Leave fullscreen") : tr("Fullscreen");
  }

  setMuted(muted: boolean): void {
    this.soundBtn.innerHTML = uiIcon(muted ? "mute" : "sound");
    this.soundBtn.title = muted ? tr("Sound on") : tr("Sound off");
    this.soundBtn.setAttribute("aria-label", this.soundBtn.title);
    this.soundItem.textContent = soundWords(muted);
  }

  /** Show the Re-rail button only while something is off the rails. */
  setRerailVisible(visible: boolean): void {
    if (this.rerailBtn.hidden === !visible) return;
    this.rerailBtn.hidden = !visible;
    this.watchChips();
  }

  private chipsWatch: ResizeObserver | undefined;

  /**
   * On a phone Re-rail, Update, the speed clock and Redo hang under the goals bar, whose height is its goal's (one line or two, in the display
   * face): kept under its foot while either shows (QA: at a fixed 112 px Re-rail overlapped a one-line goal's foot by
   * 3 px, a two-line goal's by 12). Watched only while one shows; nothing per frame.
   */
  private watchChips(): void {
    this.chipsWatch?.disconnect();
    this.chipsWatch = undefined;
    this.placeChips();
    if (this.rerailBtn.hidden && this.updateBtn.hidden && this.speedBtn.hidden && !this.redoBtn.classList.contains("can-redo")) return;
    const goals = this.root.querySelector<HTMLElement>(".goals");
    this.chipsWatch = new ResizeObserver(() => this.placeChips());
    if (goals) this.chipsWatch.observe(goals);
    // (And the screen turned: held upright again, the chips were each at their first place, one on the other.)
    this.chipsWatch.observe(this.root);
  }

  /**
   * The chips under the bar on a phone (absolute, `.actions > .chip.attention`, `.update-chip`, `.speed`, `.can-redo`):
   * their tops clear of the goals bar's foot, if under it, each under the one before. The clock, there for good once
   * learned, is first, so it stays put as the others come and go.
   */
  private placeChips(): void {
    let below = -Infinity;
    for (const b of [this.speedBtn, this.rerailBtn, this.updateBtn, this.redoBtn]) {
      b.style.top = "";
      if (b.hidden || getComputedStyle(b).position !== "absolute") continue;
      const base = (b.offsetParent ?? document.body).getBoundingClientRect().top;
      let c = b.getBoundingClientRect();
      if (c.top < below) {
        b.style.top = `${Math.ceil(below - base)}px`;
        c = b.getBoundingClientRect();
      }
      const goals = this.root.querySelector<HTMLElement>(".goals");
      const g = goals && !goals.hidden ? goals.getBoundingClientRect() : null;
      // (Clear of it already: the bar short of the chip's left, or put away.)
      if (g && g.height > 0 && g.right > c.left && g.bottom + 4 > c.top) {
        b.style.top = `${Math.ceil(g.bottom + 4 - base)}px`;
        c = b.getBoundingClientRect();
      }
      below = c.bottom + 6;
    }
  }

  /** A short buzz on phones that support it. */
  haptic(kind: "snap" | "refuse"): void {
    try {
      navigator.vibrate?.(kind === "snap" ? 12 : [18, 40, 18]);
    } catch {
      // vibration blocked (e.g. no user gesture yet): skip it
    }
  }

  /** The name the engine card's title shows. */
  setEngineName(name: string): void {
    this.trains.setEngineName(name);
  }

  showEngineCard(id: number, lever: number, following: boolean, name = ""): void {
    this.trains.showEngineCard(id, lever, following, name);
  }

  updateEngineCard(lever: number, following: boolean): void {
    this.trains.updateEngineCard(lever, following);
  }

  /** The engine's lever as the card shows it (to notice the train changing it by itself, turning back). */
  get engineLeverShown(): number {
    return this.trains.engineLeverShown;
  }

  /** Stopped: Go sends it this way (main picks the open way when one end is up against a buffer). */
  setEngineWay(way: 1 | -1): void {
    this.trains.setEngineWay(way);
  }

  /**
   * What the engine's doing ("Waiting at a red signal"), and which way its own front points on screen (degrees,
   * clockwise from screen right): the way arrow turns to match. Only what changed is redrawn.
   */
  setEngineView(status: string, frontAngle: number): void {
    this.trains.setEngineView(status, frontAngle);
  }

  /**
   * Something's in the open engine's way (`show`): Show takes the camera there. `what`: what Show shows ("train",
   * "points"), for its title.
   */
  setBlocker(show: boolean, what: "train" | "points" = "train"): void {
    this.trains.setBlocker(show, what);
  }

  /** The open engine stands at a red signal: Signal shows, beside Show (signals audit U3). */
  setWaitSignal(show: boolean): void {
    this.trains.setWaitSignal(show);
  }

  /** A breakdown crane could lift the train in the open engine's way off the line: Send the crane shows. */
  setSendCrane(show: boolean): void {
    this.trains.setSendCrane(show);
  }

  /**
   * The open engine's line has a train too many (`engineView`'s `crowded`): its Remove is marked as the quick fix the
   * status names ("…, or remove a train"). (Leaving the line wouldn't do: the train still stands on its one track.)
   */
  setCrowded(on: boolean): void {
    this.trains.setCrowded(on);
  }

  setGoNow(on: boolean): void {
    this.trains.setGoNow(on);
  }

  /** Waiting to turn back where the track ends (see `canContinue`): Continue shows. */
  setContinue(on: boolean): void {
    this.trains.setContinue(on);
  }

  /**
   * The engine card's Overhaul: hidden (`label` ""), its words, and whether a tap would do it (`ready`; otherwise
   * greyed, `why` its tooltip). Set only when it changes.
   */
  setRoyalShed(label: string, ready: boolean, why = ""): void {
    this.trains.setRoyalShed(label, ready, why);
  }

  setOverhaul(label: string, ready: boolean, why = ""): void {
    this.trains.setOverhaul(label, ready, why);
  }

  /** Waiting under the crane for a full load (`Economy.waitingToFill`): Leave now shows. */
  setLeaveNow(on: boolean): void {
    this.trains.setLeaveNow(on);
  }

  /**
   * Why the open card's Swap ends, Decouple and Engine would be refused now ("" for none): greyed with that as the
   * tooltip. Main sets it as the train starts and stops (set only on change). `swap` and `engine` are the engine card's.
   */
  setCardRefusals(swap: string, decouple: string, engine = ""): void {
    this.trains.setCardRefusals(swap, decouple, engine);
  }

  get engineCardOpen(): boolean {
    return this.trains.engineCardOpen;
  }

  /** The train summary on the engine card ("" hides it); set only when it changes (see main's `showSummary`). */
  setEngineSummary(about: string, load: string): void {
    this.trains.setEngineSummary(about, load);
  }

  /**
   * Empty (the wagon card) and Delete cargo (the engine card): shown while there are goods to tip out, greyed with `why`
   * ("Stop the train first") while they'd be refused, "" for not. Main sets it only when that changes.
   */
  setEmpty(car: { shown: boolean; why: string }, train: { shown: boolean; why: string }): void {
    this.trains.setEmpty(car, train);
  }

  /** What the open wagon carries ("" hides it). */
  setCarLoad(text: string): void {
    this.trains.setCarLoad(text);
  }

  /**
   * The open wagon's goods (null hides them): on or off for each it can carry, "Carries nothing (all switched off)"
   * when none is on, and (`same`: its train has other wagons like it) a button to set them all the same. Drawn again
   * only when it changes.
   */
  setCarGoods(view: { rows: { kind: CargoKind; on: boolean }[]; same: boolean } | null): void {
    this.trains.setCarGoods(view);
  }

  get carCardOpen(): boolean {
    return this.trains.carCardOpen;
  }

  showCarCard(): void {
    this.trains.showCarCard();
  }


  /** When each of the cards' buttons last moved (read when a card's size changes, not per frame), and whether the tap now coming down is on one that just did. */
  private readonly buttonMovedAt = new MovedButtons();
  private tapOnMovedCard = false;

  private noteMovedButtons(card: HTMLElement): void {
    this.buttonMovedAt.note(card, card.querySelectorAll("button"), performance.now());
  }

  /** The engine card has just opened (see `showEngineCard`): what's drawn into it from outside goes in at once. */
  onEngineCardShown: (() => void) | null = null;












  /** 👑 Bring out, on the Royal shed's card (`showShedRow`). */
  get bringOutBtn(): HTMLButtonElement {
    return this.piece.bringOutBtn;
  }

  /** The Royal shed's row on its piece card: Bring out (`label`, `ready`), or hidden (`label` ""). */
  showShedRow(label: string, ready: boolean, onTap: () => void): void {
    this.piece.showShedRow(label, ready, onTap);
  }





  /** Planning a train's route: the engine card slims to its route, and the tray is put away (see style.css). */
  setPlanning(on: boolean): void {
    this.root.classList.toggle("planning", on);
    // (No drawing track while a route is planned: a press picks a stop.)
    this.drawBtn.disabled = on;
    this.eraseBtn.disabled = on;
  }

  /** The Lines view open (the tray goes, as when planning: the map wants the room). */
  setLinesOpen(on: boolean): void {
    this.root.classList.toggle("lines-open", on);
  }

  /** The menu's Lines item, where there are lines to show (and routes are allowed). */
  setLinesAvailable(on: boolean): void {
    // (Called every frame: written only when it changes. Setting `hidden` to what it is still writes the attribute,
    // 30 DOM writes a second on a Game map before routes are learned.)
    if (this.linesItem.hidden !== !on) this.linesItem.hidden = !on;
  }










  /** The card for a selected track piece, or (with a title, and no Flip) a prop, or (no Rotate either) scenery. */
  showPieceCard(flippable: boolean, title = tr("Track piece"), canFlip = true, canRotate = true, canGroup = false, detail = ""): void {
    this.piece.showPieceCard(flippable, title, canFlip, canRotate, canGroup, detail);
  }

  /** On the open piece card, an extra stop's (Game mode's halts): its help and a chip for each other town it could serve. */
  showHaltCard(none: boolean, help: string, others: readonly { label: string; title: string }[], onPick: (i: number) => void): void {
    this.piece.showHaltCard(none, help, others, onPick);
  }

  /** The open piece card's title, changed in place (a signal's: what it shows now, as its aspect changes). */
  setPieceTitle(title: string): void {
    this.piece.setPieceTitle(title);
  }

  /** The open piece card's detail line said as a warning (`warn-ink`: a signal too short to wait at). */
  setPieceDetailWarn(warn: boolean): void {
    this.piece.setPieceDetailWarn(warn);
  }

  /** The open piece card's delete button said otherwise (a signal's: "Remove signals"); `showPieceCard` sets it back. */
  setDeleteLabel(label: string, title: string): void {
    this.piece.setDeleteLabel(label, title);
  }

  /** On a signal's card: its modes, each a chip (`modes`, the one `on` pressed); a tap on another calls `onPick`. */
  showSignalModes(modes: readonly { label: string; title: string; lamps: readonly ("red" | "green")[] }[], on: number, onPick: (i: number) => void): void {
    this.piece.showSignalModes(modes, on, onPick);
  }

  /** On a signal box or lever frame's card: the points and signals near it, each a chip to throw (`onThrow`). */
  showLevers(levers: readonly { label: string; title: string }[], onThrow: (i: number) => void): void {
    this.piece.showLevers(levers, onThrow);
  }

  /** On a signal box's card, with the Telegraph: the trains in its reach, each with Call home (`onCall`). */
  showReachTrains(trains: readonly { name: string; called: boolean }[], onCall: (i: number) => void): void {
    this.piece.showReachTrains(trains, onCall);
  }

  /** The card while picking several pieces: how many, what a tap and a drag do, and what can be done to them all. */
  showGroupCard(count: number, canAddJoined: boolean): void {
    this.piece.showGroupCard(count, canAddJoined);
  }

  /**
   * A press in the tray: after a few pixels, a mostly upward drag picks the item up (`pick`, out onto the mat) and a
   * mostly sideways one scrolls the tray, gliding on when let go; a press that hardly moves is a tap (`tap`).
   * Decided by us, so it behaves the same every time. A finger (not a mouse: it hovers) held still `TRAY_INFO_MS`
   * shows the item's details instead (`details`): then nothing is picked up, scrolled or tapped till it lifts. Decided
   * by event time, as a hold on the map is (touch-hold.ts), counted from when the page saw the finger come down at the
   * latest (`heldFor`): the timer shows them, and an event delivered late that happened before `TRAY_INFO_MS` (a move
   * past the slop, or the lift) takes them back and is a drag, scroll or tap.
   */
  private trayPress(down: PointerEvent, scroller: HTMLElement, on: { pick?: (move: PointerEvent) => void; tap?: (up: PointerEvent) => void; details?: () => void }): void {
    this.trayGlide++;
    const id = down.pointerId;
    const x0 = down.clientX;
    const y0 = down.clientY;
    const scroll0 = scroller.scrollLeft;
    let mode: "undecided" | "scroll" | "details" = "undecided";
    let byTimer = false;
    // How long the finger had been down at event `e`: by event time, but no longer than since this page saw it come
    // down. A page busy (a long frame) when the finger lands sees the press late and the next event straight after: the
    // stamps say it was held, but nothing could have been shown to it, so a flick or drag then is still a pick-up.
    const seen = performance.now();
    const heldFor = (e: PointerEvent) => Math.min(e.timeStamp - down.timeStamp, e.timeStamp - seen);
    const showDetails = (timed = false) => {
      if (mode !== "undecided" || !on.details) return;
      mode = "details";
      byTimer = timed;
      this.lastTrayDetails = performance.now();
      on.details();
    };
    /** A late event that happened before the details were due: they weren't (the timer ran ahead of the input). */
    const undoDetails = (e: PointerEvent, travel: number) => {
      if (mode !== "details" || !byTimer || heldFor(e) >= TRAY_INFO_MS) return false;
      if (e.type === "pointermove" && travel < TRAY_DECIDE_PX) return false;
      mode = "undecided";
      this.lastTrayDetails = 0;
      this.tips.hide();
      return true;
    };
    const timer = on.details && down.pointerType !== "mouse" ? window.setTimeout(() => showDetails(true), TRAY_INFO_MS) : 0;
    let lastX = x0;
    let lastT = down.timeStamp;
    let velocity = 0; // px per ms, of the content
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (mode === "details" && !undoDetails(e, Math.hypot(dx, dy))) return;
      if (mode === "undecided") {
        if (Math.hypot(dx, dy) < TRAY_DECIDE_PX) return;
        // Held long enough before moving (its timer late): details, not a pick-up.
        if (timer && heldFor(e) >= TRAY_INFO_MS) return showDetails();
        if (on.pick && -dy > Math.abs(dx) * 0.7) {
          // Up and out: pick the item up.
          stop();
          on.pick(e);
          return;
        }
        mode = "scroll";
      }
      scroller.scrollLeft = scroll0 - dx;
      const dt = Math.max(1, e.timeStamp - lastT);
      velocity = velocity * 0.4 + ((lastX - e.clientX) / dt) * 0.6;
      lastX = e.clientX;
      lastT = e.timeStamp;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      stop();
      if (e.type === "pointerup") undoDetails(e, 0);
      if (mode === "undecided" && timer && e.type === "pointerup" && heldFor(e) >= TRAY_INFO_MS) showDetails();
      else if (mode === "undecided" && e.type === "pointerup") on.tap?.(e);
      // A quick swipe glides on, slowing down.
      else if (mode === "scroll" && e.timeStamp - lastT < 80 && Math.abs(velocity) > 0.05) this.glideTray(scroller, velocity);
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** When a long press last showed a tray item's details (performance.now()), for tests. */
  lastTrayDetails = 0;

  /** Bumped to stop a running tray glide. */
  private trayGlide = 0;

  private glideTray(scroller: HTMLElement, velocity: number): void {
    const run = ++this.trayGlide;
    let v = velocity;
    let last = performance.now();
    const step = (now: number) => {
      if (run !== this.trayGlide) return;
      const dt = Math.min(50, now - last);
      last = now;
      scroller.scrollLeft += v * dt;
      v *= Math.exp(-dt / TRAY_GLIDE_MS);
      if (Math.abs(v) > 0.02) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Offer Cloud save in the menu (the build has a cloud to save to: `VITE_CLOUD_URL`). */
  addCloudItem(onTap: () => void): void {
    this.linesItem.after(
      button(`☁ ${tr("Cloud save")}`, tr("Keep your railway online, or load it with a code"), () => {
        this.menu.hidden = true;
        onTap();
      }, "menu-item"),
    );
  }

  /**
   * ☰ Language: a tap opens the list under it, each language by its own name (so a player finds theirs whatever the menu
   * is in), the one in use ticked. Another picked: the game saves and starts again in it.
   */
  private languageItems(l: HudOptions["languages"], choose: (code: string) => void): HTMLElement[] {
    if (!l || l.choices.length < 2) return [];
    const list = el("div", "language-list");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", tr("Language"));
    list.hidden = true;
    const item = button(languageWords(l.choices.find((c) => c.code === l.now)?.name ?? ""), tr("Choose the language (reloads)"), () => {
      list.hidden = !list.hidden;
      item.setAttribute("aria-expanded", String(!list.hidden));
      if (!list.hidden) list.scrollIntoView({ block: "nearest" });
    }, "menu-item language-item");
    item.setAttribute("aria-expanded", "false");
    for (const c of l.choices) {
      const on = c.code === l.now;
      const b = button(c.name, c.name, () => {
        if (on) item.click();
        else choose(c.code);
      }, `menu-item language-choice${on ? " on" : ""}`);
      b.setAttribute("aria-pressed", String(on));
      list.append(b);
    }
    return [item, list];
  }

  /** Offer "Report a bug or give feedback" in the menu, by Copy map (the build has somewhere to send it). */
  addFeedbackItem(onTap: () => void, machineWords = false): void {
    // (In a language translated by machine: said so, and a mistake in it reported from beside Language.)
    if (machineWords)
      this.menu.querySelector(".language-list")?.after(
        button(tr("Translated by machine: report a mistake"), tr("The words here were translated by machine, and may be wrong in places. Tell us about any that are"), () => {
          this.menu.hidden = true;
          onTap();
        }, "menu-item translation-item"),
      );
    this.copyMapItem.before(
      button(tr("Report a bug or give feedback"), tr("Tell us what went wrong, or what you'd like, with your map and a picture"), () => {
        this.menu.hidden = true;
        onTap();
      }, "menu-item feedback-item"),
    );
  }

  /**
   * "Crash reports: on/off" in the menu (the build can send them: see feedback/crash.ts), after Copy map. A tap
   * switches them, and the item says which.
   */
  addCrashItem(on: () => boolean, toggle: () => void): void {
    const label = () => (on() ? tr("Crash reports: on") : tr("Crash reports: off"));
    const item = button(label(), tr("If the game crashes, send us the error, your browser and screen size: never your map or save"), () => {
      toggle();
      item.textContent = label();
    }, "menu-item crash-item");
    this.copyMapItem.after(item);
  }

  /** Offer "Help improve Woodrail" in the menu (the build can send play stats: see stats/stats.ts). */
  addStatsItem(onTap: () => void): void {
    this.linesItem.after(
      button(`💛 ${tr("Help improve Woodrail")}`, tr("Share anonymous play stats, or stop sharing them"), () => {
        this.menu.hidden = true;
        onTap();
      }, "menu-item"),
    );
  }

  /** Show how tray pieces will come out: the Turn arrow points their way, and Flip lights up when mirroring. */
  /** Show "Send to Claude…" in the menu (the page can store reports). */
  enableReports(): void {
    this.reportItem.hidden = false;
  }

  private buildReportCard(): void {
    const c = this.reportCard;
    c.hidden = true;
    this.reportNote.rows = 3;
    this.reportNote.placeholder = tr("What were you trying to do, and what went wrong?");
    this.reportNote.className = "report-note";
    const status = el("div", "report-status");
    const send = button(tr("Send"), tr("Send the report"), async () => {
      send.disabled = true;
      status.textContent = tr("Sending…");
      try {
        await this.handlers.sendReport(this.reportNote.value.trim());
        c.hidden = true;
        this.reportNote.value = "";
        this.toast(tr("Sent to Claude, with a picture of this view"));
      } catch (e) {
        status.textContent = tr("Couldn't send: {why}", { why: String((e as { code?: string; message?: string }).code ?? (e as Error).message ?? e) });
      } finally {
        send.disabled = false;
      }
    }, "chip text");
    const cancel = button(tr("Cancel"), tr("Close"), () => {
      c.hidden = true;
    }, "chip text");
    const row = el("div", "card-row");
    row.append(cancel, send);
    c.append(el("div", "card-title", tr("Send to Claude")), this.reportNote, status, row);
    this.root.appendChild(c);
  }

  private openReport(): void {
    this.reportCard.querySelector(".report-status")!.textContent = tr("The picture is taken as you send, so the view stays as it is now.");
    this.reportCard.hidden = false;
    this.reportNote.focus();
  }

  /** The open tab holds models (its Turn turns the next model, not the next piece). */
  propsTab = false;
  /** The Turn chip's arrow (`setTrayArrow` turns it). */
  private turnArrow: HTMLElement | null = null;
  private trayArrowDeg = NaN;
  private trayArrowWanted = NaN;

  setTrayOrientation(flipped: boolean): void {
    this.flipTrayBtn.classList.toggle("active", flipped);
  }

  /** Point the Turn arrow (degrees clockwise on screen from straight up). Cheap to call every frame. */
  private holdingKit = false;

  /** A kit piece is in hand: on a models tab (Turn only) Flip shows too, to turn its building to the other side. */
  setHoldingKit(on: boolean): void {
    if (on === this.holdingKit) return;
    this.holdingKit = on;
    this.tray.classList.toggle("holding-kit", on);
  }

  setTrayArrow(deg: number): void {
    const d = Math.round(deg);
    if (d === this.trayArrowWanted) return;
    this.trayArrowWanted = d;
    // The short way round from where it points now, so the arrow's turn never spins the long way.
    const from = Number.isNaN(this.trayArrowDeg) ? d : this.trayArrowDeg;
    this.trayArrowDeg = from + ((((d - from) % 360) + 540) % 360) - 180;
    // (On the arrow itself: set on the tray, an inherited property, every tile in it was restyled for each degree the
    // camera turned.)
    this.turnArrow?.style.setProperty("--tray-turn", `${this.trayArrowDeg}deg`);
  }

  /** The open industry card's wiki page (`wiki-link.ts`), or null: none for it. */
  setDepotWiki(url: string | null): void {
    this.depot.setWiki(url);
  }

  /** The open depot card's yard machines, a line each ("🏗 Coal chute: coal and ore 2× as fast"); none hides it. */
  setDepotMachines(lines: readonly string[]): void {
    this.depot.setMachines(lines);
  }

  /** A place's card: its name, and (where the name doesn't say) what kind of place it is under it. */
  showDepotCard(title: string, kind = ""): void {
    this.hideCards();
    this.depot.show(title, kind);
    this.root.classList.add("card-open");
  }

  /** Refresh the open depot card (`DepotCard.update`, depot-card.ts). */
  updateDepotCard(piles: { label: string; count: number; cap: number; wagon?: string }[], auto: boolean, waitFull: boolean | null, note = "", idle = false, help = "", warn = ""): void {
    this.depot.update(piles, auto, waitFull, note, idle, help, warn);
  }

  /** The ☰ Tips item's words. */
  setTips(on: boolean): void {
    this.tipsItem.textContent = on ? tr("Tips: on") : tr("Tips: off");
  }

  /** The ☰ Train dispatcher item's words. */
  setDispatcher(on: boolean): void {
    const words = on ? tr("Train dispatcher (beta): on") : tr("Train dispatcher (beta): off");
    if (this.dispatcherWords.textContent !== words) this.dispatcherWords.textContent = words;
  }

  /** The ☰ Chain hints item's words. */
  setChainHints(on: boolean): void {
    this.chainItem.textContent = on ? tr("Chain hints: on") : tr("Chain hints: off");
  }

  /** The depot card's chain block (Sandbox's chain hints), or none (null): `DepotCard.setChain`. */
  setDepotChain(chain: { status: string; tone: "working" | "waiting" | "full" | null; rows: readonly { text: string; show: number }[] } | null): void {
    this.depot.setChain(chain);
  }

  /** A warehouse's goods on its card (null: hide them): `DepotCard.setStore`. */
  setStore(view: StoreView | null): void {
    this.depot.setStore(view);
  }
  /** Show the land card (its contents: `LandView`, src/ui/land-card.ts), or hide it (null). Built only on change. */
  setLandCard(view: LandView | null): void {
    this.landBtn.classList.toggle("active", view?.job === "add");
    this.landCard.hidden = view === null;
    if (view === null) {
      this.landShown = "";
      this.landView = null;
      return;
    }
    this.landView = view;
    const key = landCardKey(view);
    if (key === this.landShown) return;
    this.landShown = key;
    renderLandCard(this.landCard, view);
    this.onCardResize?.();
  }

  /** Show an old industry's card (see `ruinCard` in map-sites.ts). */
  showRuinCard(card: { title: string; resource: string; status: string; own: string | null; clear: string; restore: string | null; reach?: string | null }): void {
    this.hideCards();
    this.ruinTitle.textContent = card.title;
    this.ruinResource.textContent = card.resource;
    this.ruinResource.hidden = !card.resource;
    this.ruinStatus.textContent = card.status;
    this.ruinOwn.textContent = card.own ?? "";
    this.ruinOwn.hidden = !card.own;
    this.ruinReach.textContent = card.reach ?? "";
    this.ruinReach.hidden = !card.reach;
    this.ruinClearBtn.textContent = card.clear;
    this.ruinRestoreBtn.textContent = card.restore ?? "";
    this.ruinRestoreBtn.hidden = !card.restore;
    this.ruinCard.hidden = false;
    this.root.classList.add("card-open");
  }

  get ruinCardOpen(): boolean {
    return !this.ruinCard.hidden;
  }

  /** Room on the engine card for Game mode's own rows (where the train delivers), filled by main. */
  get engineExtra(): HTMLElement {
    return this.trains.engineExtra;
  }

  /** 🎨 Paint, on an engine's card (shown by the game once the paint shop is open: `paintBtn.hidden`). */
  get paintBtn(): HTMLButtonElement {
    return this.trains.paintBtn;
  }

  /** 👑 To the shed, on the Royal Train's engine card (game/royal.ts: `setRoyalShed`). */
  get toShedBtn(): HTMLButtonElement {
    return this.trains.toShedBtn;
  }

  /** 🔧 Overhaul, on an engine's card (`setOverhaul`). */
  get overhaulBtn(): HTMLButtonElement {
    return this.trains.overhaulBtn;
  }

  /** Engine (the engine card's): swap the engine for another kind, in place. */
  get engineSwapBtn(): HTMLButtonElement {
    return this.trains.engineSwapBtn;
  }

  /** History, on an engine's card: what the train picked up and dropped off (ui/history-sheet.ts). */
  get engineHistoryBtn(): HTMLButtonElement {
    return this.trains.engineHistoryBtn;
  }

  get depotCardOpen(): boolean {
    return this.depot.open;
  }

  /** Below a depot card's switches: filled by the game for some depots (Game mode's workshop), else hidden. */
  get depotExtra(): HTMLElement {
    return this.depot.extra;
  }

  /** A place's routes (audit F12): the lines that call there, and "New route from here" (filled by main). */
  get depotRoutes(): HTMLElement {
    return this.depot.routes;
  }

  /** Game mode's power on a depot card (src/game/power.ts). Filled by main. */
  get depotPower(): HTMLElement {
    return this.depot.power;
  }

  /** The depot card's choice of how it shares (the workshop's planks). */
  get depotYard(): HTMLElement {
    return this.depot.yard;
  }

  /** What the yard machines' lines were drawn from (the game's; `showDepotCard` clears it, to draw them again). */
  get depotMachinesFor(): object | null {
    return this.depot.machinesFor;
  }
  set depotMachinesFor(v: object | null) {
    this.depot.machinesFor = v;
  }

  /** The depot card's Show the line (a metro stop's). */
  get depotLineBtn(): HTMLButtonElement {
    return this.depot.lineBtn;
  }

  /**
   * A card is up: a place's, a train's or car's, a track piece's, a ruin's, the land card, or another module's (a
   * boat's, a secret's). What the player is reading: a growth sheet waits for it (main.ts, `grew`).
   */
  get cardOpen(): boolean {
    return !this.depot.card.hidden || !this.trains.engineCard.hidden || !this.trains.carCard.hidden || !this.piece.card.hidden || !this.ruinCard.hidden || !this.landCard.hidden || this.ownCards.some((c) => !c.hidden);
  }

  /** Called when a card changes size (as it opens, as its rows fill in): the view may make room for what it's for. */
  onCardResize: (() => void) | null = null;
  /** The depot card's Show the line (a metro stop's): main draws its line through the ground. */
  onShowLine: (() => void) | null = null;
  /** A "Learn more" sheet opened (the stats' `explainer:` step). */
  onExplainerShown: ((id: ExplainerId) => void) | null = null;

  /** The depot card's Show the line button: shown on a metro stop's card. */
  setDepotLine(shown: boolean): void {
    this.depot.lineBtn.hidden = !shown;
  }

  /** Where the open card for one thing (an engine, a car, a piece, a depot) is on screen, or null. */
  openCardRect(): DOMRect | null {
    for (const c of [this.trains.engineCard, this.trains.carCard, this.piece.card, this.depot.card, this.ruinCard]) {
      if (!c.hidden && !c.classList.contains("group") && c.offsetParent !== null) return c.getBoundingClientRect();
    }
    return null;
  }

  /** The depot card was put away (Sandbox's chain hints on the map go with it). */
  onDepotCardClosed: (() => void) | null = null;

  /** Cards of other modules' (a boat's: src/ui/boat-card.ts), put away with the HUD's own. */
  private readonly ownCards: HTMLElement[] = [];

  /** Add another module's card to the HUD: it sits where the HUD's cards do, and goes with them (`hideCards`). */
  addCard(card: HTMLElement): void {
    card.hidden = true;
    this.ownCards.push(card);
    this.root.appendChild(card);
  }

  /** Put the HUD's own cards away (not the other modules' added ones): before one of those opens. */
  hideOwnCards(): void {
    const others = this.ownCards.map((c) => c.hidden);
    this.hideCards();
    this.ownCards.forEach((c, i) => (c.hidden = others[i]));
  }

  hideCards(): void {
    for (const c of this.ownCards) if (!c.hidden) c.hidden = true;
    if (!this.depot.card.hidden) this.onDepotCardClosed?.();
    // A toast waiting for room: once the cards are put away (and any card opening in their place is up), it comes on.
    if (this.toasts.waitsForCard) requestAnimationFrame(() => this.toasts.flush());
    this.root.classList.remove("card-open");
    // (An engine's name still being typed is kept as its card goes: its box hidden, a browser needn't say it lost the focus.)
    this.trains.keepName();
    this.depot.card.hidden = true;
    this.ruinCard.hidden = true;
    this.trains.engineCard.hidden = true;
    this.trains.carCard.hidden = true;
    this.piece.hide();
    this.root.classList.remove("picking");
  }

  /** How long a place card shown by a tap that made nothing ready stays up (ms). */
  static readonly PLACE_CARD_MS = TrayNotes.PLACE_CARD_MS;

  /** The place card taken away (placing ended, or its moment is up). */
  hidePlaceCard(): void {
    this.notes.hidePlaceCard();
  }

  /** Something from the tray was put down: the item's card has said its piece (the next goes down without it). */
  trayPlaced(): void {
    this.notes.trayPlaced();
  }

  /** Open the "Learn more" sheet for explainer `id` (`onClose` once it's closed). */
  showExplainer(id: ExplainerId, onClose?: () => void): void {
    this.onExplainerShown?.(id);
    this.tips.hide();
    // Closed: a toast put at the sheet's foot (no room above it) goes where it would now, not left over the place card
    // under it (e2e:learn-more: a tap on its Learn more went to the toast).
    const closed = () => {
      this.toasts.refit();
      onClose?.();
    };
    const open = (sheet: ExplainerSheet) => sheet.show(id, closed);
    if (this.explainers) return open(this.explainers);
    // (Its words, pictures and code are loaded the first time: nothing of them before.)
    void loadExplainerSheet().then(({ ExplainerSheet }) => open((this.explainers ??= new ExplainerSheet(this.root))));
  }

  /** The explainer open now, or null (for tests). */
  get explainerShown(): ExplainerId | null {
    return this.explainers?.shown ?? null;
  }

  /** The key of the item whose place card is up, or null (for tests). */
  get placeCardShown(): string | null {
    return this.notes.placeCardShown;
  }

  /** The tray piece readied for placing with taps (`trayKey`), or null. */
  private armedKey: string | null = null;
  private armedCarried = false;

  /** Mark the tray item that's ready (`carried`: clicked, following the mouse, marked apart), or none (null). */
  setArmed(key: string | null, carried = false): void {
    if (key === this.armedKey && carried === this.armedCarried) return;
    // Placing ended (put away, or something else made ready): its card goes too.
    const shown = this.notes.placeCardShown;
    if (shown !== null && key !== shown) this.notes.hidePlaceCard();
    this.armedKey = key;
    this.armedCarried = carried;
    this.tray.querySelectorAll<HTMLElement>(".tray-item[data-key]").forEach((b) => {
      b.classList.toggle("armed", b.dataset.key === key);
      b.classList.toggle("carried", b.dataset.key === key && carried);
    });
  }

  /**
   * Show a message. Toasts come one at a time, each up long enough to read; celebrations go ahead of plain ones
   * waiting, a few wait at most, and the same message isn't queued twice (see toasts.ts).
   */
  toast(message: string, celebrate = false, ms = 2200, tap?: () => void): void {
    this.toasts.toast(message, celebrate, ms, tap);
  }

  /** Is toast `message` showing, or waiting its turn (not yet gone)? */
  hasToast(message: string): boolean {
    return this.toasts.has(message);
  }

  /** Take toast `message` back, showing or waiting (what it said was undone): the next waiting comes on. */
  withdrawToast(message: string): void {
    this.toasts.withdraw(message);
  }

  /** Say `message` in place of toast `old` (several goals ticked together become one line): see `Toasts.retoast`. */
  retoast(old: string, message: string, celebrate = false, ms = 2200): void {
    this.toasts.retoast(old, message, celebrate, ms);
  }

  /** Why the piece in hand can't go where it is (null: it can now): see `Toasts.setRefusal`. */
  setRefusal(message: string | null): void {
    this.toasts.setRefusal(message);
  }

  /** A refusal when something's put down where it can't go: it goes first (see `Toasts.refuse`). */
  refuse(message: string): void {
    this.toasts.refuse(message);
  }

  /** The map's view has settled (its glide done): a toast up goes where it's clear of the labels where they are now. */
  mapSettled(): void {
    this.toasts.refit();
  }

  /** Is the screen point over the tray (dropping there cancels / deletes)? */
  isOverTray(x: number, y: number): boolean {
    const r = this.tray.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
}

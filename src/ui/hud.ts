import { installTooltips, type Tooltips } from "./tooltip";
import { placeCardInfo, trayInfo } from "./piece-info";
import { storeHtml, type StoreView } from "./store-rows";
import { WAGON_NONE, WAGON_SAME } from "../game/warehouse-text";
import type { CargoKind, StoreMode } from "../economy";
import type { GameMode } from "../game/modes";
import { note } from "../debug/report";
import { blockWord } from "./blocks";
import { costTagSize } from "./cost-tag";
import { pieceIcon, signalIcon, trainIcon, uiIcon } from "./icons";
import { fullscreenAvailable, HOME_SCREEN_HOW, homeScreenOffered, onFullscreenChange, toggleFullscreen } from "./fullscreen";
import { roadIcon } from "./road-icons";
import { isKit } from "../track";
import { MAX_ENGINE_NAME } from "../sim/engine-names";
import { crossingStyleOf } from "../landscape/crossing-styles";
import { canFavourite, DEFAULT_FAVOURITES, favouriteItems, propGroups, shownGroups, toggleFavourite, trayKey, trayTabs, type LandTool, type TrayGroup, type TrayItem, type TrayTab } from "./tray-catalogue";
import { loadFavourites, loadTrayFolded, saveFavourites, saveTrayFolded } from "./prefs";
import { pillCount, pillText, type PillView } from "../game/research-text";

export { trayKey, type TrayItem } from "./tray-catalogue";
import { ControlsTutorial, type ViewState } from "./controls-tutorial";
import { clearSpot, leastCovered, type Label, type Spot } from "./toast-room";
import type { CreditsSheet } from "./credits-sheet";
import type { ExplainerSheet } from "./explainer-sheet";
import { loadCreditsSheet, loadExplainerSheet } from "./lazy-chunks";
import { EXPLAINER_TITLES, explainerIdFor, type ExplainerId } from "./explainer-keys";
import { WIKI_URL } from "./wiki-link";
import { landCardKey, renderLandCard, type LandAct, type LandView } from "./land-card";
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
  /** The open engine card's engine renamed (as typed: the sim tidies it). Returns the name it now has. */
  renameEngine(name: string): string;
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
}


const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

/** How long a menu item that asks first (New game) waits for the second tap (ms). */
const ASK_MS = 4000;

/** Was Shift held on the last button clicked (a finer turn: Turn and Rotate read it)? */
let shiftClick = false;

function button(label: string, title: string, onClick: () => void | Promise<void>, cls = "chip"): HTMLButtonElement {
  const b = el("button", cls, label);
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    // Greyed for now (see `setRefused`): it would only be refused.
    if (b.getAttribute("aria-disabled") === "true") return;
    shiftClick = e.shiftKey;
    void onClick();
  });
  return b;
}

const SWAP_TITLE = "Move the engine to the other end of its train";
const ENGINE_DECOUPLE_TITLE = "Uncouple the engine from its cars";
const ENGINE_SWAP_TITLE = "Swap this engine for another kind: the train keeps its line, cars and name";
const CAR_DECOUPLE_TITLE = "Uncouple this wagon (and those behind it) from the cars on the engine's side";
const EMPTY_CAR_TITLE = "Tip this wagon's goods out (they're thrown away)";
const EMPTY_TRAIN_TITLE = "Delete every wagon's cargo (it's gone: not unloaded anywhere). Tap, then tap again";
const EMPTY_TRAIN_LABEL = "🗑 Delete cargo";

/**
 * Grey a button that would only be refused now (`why` says why, as its tooltip), or bring it back (`why` ""). It stays
 * in the tab order and keeps its place; a tap does nothing. Set only when it changes.
 */
function setRefused(b: HTMLButtonElement, why: string, title: string): void {
  const off = why !== "";
  if ((b.getAttribute("aria-disabled") === "true") === off && (!off || b.title === why)) return;
  if (off) b.setAttribute("aria-disabled", "true");
  else b.removeAttribute("aria-disabled");
  b.title = off ? why : title;
}

/** A switch: a label and a pill with a knob, on or off (role="switch"). Its name is its label; `title` is the tooltip. */
function toggle(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", "chip text toggle");
  b.title = title;
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", "false");
  b.append(el("span", "toggle-label", label), el("span", "toggle-pill"));
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function setToggle(b: HTMLButtonElement, on: boolean): void {
  b.classList.toggle("active", on);
  b.setAttribute("aria-checked", String(on));
}

/** A little camera (Follow). */
const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 8h3l1.6-2h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.4" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
/** History: a clock whose hand winds back (the log of what a train or boat did). */
const HISTORY_ICON = `<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path d="M4.6 12a7.6 7.6 0 1 0 2.2-5.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6.2 3.6v3.4h3.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4.3l2.8 1.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
/** The way arrow, pointing right before it's turned. */
const WAY_ARROW = `<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 12h13M12 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** `angle` (degrees), plus or minus whole turns, nearest `from`. */
function nearestTurn(from: number, angle: number): number {
  return from + ((((angle - from) % 360) + 540) % 360) - 180;
}

/**
 * How long a toast stays up (ms), and before the next replaces it: long enough to read, at least 3 s (a celebration
 * 4 s), longer for longer text. One timing for every toast. Tapping one dismisses it early.
 */
export function toastMs(message: string, celebrate: boolean, ms = 0): number {
  return Math.max(ms, celebrate ? 4000 : 3000, 1200 + message.length * 45);
}
/** Toasts waiting their turn at most (a busy moment drops the oldest plain ones). */
const TOAST_QUEUE = 3;
/** A toast this soon after a HUD button is pressed answers it (ms). */
const TOAST_ANSWER_MS = 600;
/** A toast that came on less than this before a refusal pushed it off (ms) shows again after the refusal. */
const REFUSAL_BUMP_MS = 1000;
/**
 * A toast up this long (ms) has been read: a card opening over it puts it away for good, not back to wait (QA: a goal's
 * tick shown, then shown again whole once the workshop's card closed).
 */
const TOAST_SEEN_MS = 1500;
/** A tap coming down this soon after a card changed size is dropped (see the cards' ResizeObserver). */
const CARD_MOVED_MS = 150;
/** How far above its place a toast starts its slide in (px: `.toast` in style.css, translate −14 px till shown). */
const TOAST_SLIDE = 14;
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
  private readonly soundBtn: HTMLButtonElement;
  private readonly engineCard = el("div", "card engine-card");
  /** The engine card's title: the engine's name, a tap to rename it (`engineNameInput` in its place meanwhile). */
  private readonly engineTitle = el("button", "card-title engine-name");
  private readonly engineNameInput = el("input", "card-title engine-name-input");
  private readonly carCard = el("div", "card car-card");
  private readonly pieceCard = el("div", "card piece-card");
  private tips!: Tooltips;
  private readonly pieceTitle = el("div", "card-title", "Track piece");
  /** Under the piece card's title: what the piece does (see piece-info.ts). Hidden for props, scenery and groups. */
  private readonly pieceDetail = el("div", "card-hint piece-detail");
  private readonly groupHint = el("div", "card-hint");
  private readonly groupRow = el("div", "card-row");
  private readonly pieceRow = el("div", "card-row");
  /** A signal box's or lever frame's card: the points and signals near it, each a chip to throw (see `showLevers`). */
  private readonly leverList = el("div", "card-row lever-list");
  /** A signal's card: how it works, Auto, Always red or Always green, one pressed (see `showSignalModes`). */
  private readonly signalModes = el("div", "card-row signal-modes");
  /** On a signal's card, under its modes: Learn more (the Signals explainer). */
  private readonly signalLearn = el("button", "learn-more card-learn", "Learn more about signals");
  /** A signal box's card with the Telegraph: the trains in its reach, each with Call home (see `showReachTrains`). */
  private readonly reachList = el("div", "card-row reach-list");
  /** On an extra stop's card (Game mode's halts): a line of help, and a chip for each other town it could serve. */
  private readonly haltRow = el("div", "card-row halt-row");
  private readonly doneBtn: HTMLButtonElement;
  private readonly deleteBtn: HTMLButtonElement;
  private readonly selectMoreBtn: HTMLButtonElement;
  private readonly joinedBtn: HTMLButtonElement;
  private rotateBtn!: HTMLButtonElement;
  private readonly depotCard = el("div", "card depot-card");
  /** Below a depot card's switches: filled by the game for some depots (Game mode's workshop), else hidden. */
  readonly depotExtra = el("div", "depot-extra");
  /** A place's routes (audit F12): the lines that call there, and "New route from here" (filled by main). */
  readonly depotRoutes = el("div", "depot-routes");
  /** Game mode's power on a depot card (src/game/power.ts): a power station's sparks, or a yard's Power it. Filled by main. */
  readonly depotPower = el("div", "depot-power");
  /** A depot card's yard machines (Game mode): one line each, what it speeds (`setDepotMachines`). */
  private readonly depotMachines = el("div", "depot-machines");
  private depotMachinesKey = "";
  /** What the yard machines' lines were drawn from (the game's; `showDepotCard` clears it, to draw them again). */
  depotMachinesFor: object | null = null;
  /** The depot card's choice of how it shares (the workshop's planks): beside the extra, its own so it can move up. */
  readonly depotYard = el("div", "depot-yard");
  /** Room on the engine card for Game mode's own rows (where the train delivers), filled by main. */
  readonly engineExtra = el("div", "engine-extra");
  /** The train summary under the status: cars, speed, line; and what's on board (two lines, each cut with "…"). */
  /** The load row under the engine's name: the summary and Delete cargo. */
  private readonly engineLoad = el("div", "engine-load");
  private readonly engineSummary = el("div", "engine-summary");
  private readonly summaryAbout = el("div", "summary-about");
  private readonly summaryLoad = el("div", "summary-load");
  /** A wagon's (or coach's) load, on its card. */
  private readonly carLoad = el("div", "car-load");
  /** Empty (the wagon card, beside its load) and Empty all (the engine card, beside the train's): see `setEmpty`. */
  private readonly emptyCarBtn: HTMLButtonElement;
  private readonly emptyTrainBtn: HTMLButtonElement;
  /** A wagon's goods, on or off each (`setCarGoods`), as the warehouse's rows. */
  private readonly carGoods = el("div", "depot-store car-goods");
  private carGoodsShown = "";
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
  private readonly depotTitle = el("div", "card-title");
  /** Under a place's name, what kind of place it is where the name doesn't say ("River landing"). */
  private readonly depotKind = el("div", "card-sub depot-kind");
  private readonly depotStock = el("div", "depot-stock");
  /** What the depot card's goods line last drew (`updateDepotCard`). */
  private depotStockKey = "";
  /** How to use this depot, under its goods (a warehouse's: what it's for), or hidden. */
  private readonly depotHelp = el("div", "card-hint depot-help");
  /**
   * The industry's page on the wiki (`setDepotWiki`), or hidden (a town, a station): in the title's row, across from
   * ✕, so the card is no taller (a taller card leaves less map above it for Show to frame things in).
   */
  private readonly depotWiki = Object.assign(el("a", "learn-more wiki-link", "Wiki"), { target: "_blank", rel: "noopener", title: "This industry on the Woodrail wiki" });
  /** What the crane's toggles do now, in words (their tooltips never show on a phone). */
  private readonly depotModeHint = el("div", "card-hint depot-mode-hint");
  /** Sandbox's chain hints on a depot card: how it's doing, and where its goods come from and go (`setDepotChain`). */
  private readonly depotChain = el("div", "depot-chain");
  /** The ☰ menu's Chain hints switch (Sandbox only). */
  private readonly chainItem: HTMLButtonElement;
  /** ☰ Tips: on/off (Game mode). */
  private readonly tipsItem: HTMLButtonElement;
  /** ☰ Train dispatcher (beta): on/off, this game's; its words in `dispatcherWords`, a line of help under them. */
  private readonly dispatcherItem: HTMLButtonElement;
  private readonly dispatcherWords = el("span", "", "Train dispatcher (beta): off");
  /** A warehouse's goods, each with what it lets trains do with it (`StoreView`), or hidden. */
  private readonly depotStore = el("div", "depot-store");
  /** What the warehouse rows show now (drawn again only when it changes), and its "+ Add a good" picker open. */
  private storeShown = "";
  private storeView: StoreView | null = null;
  private storeAdding = false;
  /** A school's card with nothing under way or up next: a button for the Research picker. */
  private readonly depotPickBtn: HTMLButtonElement;
  private depotAutoBtn!: HTMLButtonElement;
  private depotWaitBtn!: HTMLButtonElement;
  private readonly flipBtn: HTMLButtonElement;
  /** The engine card: Go/Stop, the way it goes (an arrow as on screen), what it's doing, and the rest tucked away. */
  private readonly goBtn: HTMLButtonElement;
  /**
   * Who's in the way (see `setBlocker`): Show. (No button here puts that train away: beside Remove it read as this
   * one's. The player taps the other train, or picks it up, and does it there: the user, 2026-11-01.)
   */
  private readonly blockerRow = el("div", "engine-blocker");
  private readonly showBlockerBtn: HTMLButtonElement;
  /** Signal: the red signal the open engine stands at (see `setWaitSignal`). */
  private readonly showSignalBtn: HTMLButtonElement;
  private readonly sendCraneBtn: HTMLButtonElement;
  /** The engine card's Remove (marked as the quick fix while its line has a train too many: `setCrowded`). */
  private engineRemoveBtn!: HTMLButtonElement;
  /** 🎨 Paint, on an engine's card (shown by the game once the paint shop is open: `paintBtn.hidden`). */
  readonly paintBtn = el("button", "chip text paint-engine");
  /** 👑 To the shed, on the Royal Train's engine card (game/royal.ts: `setRoyalShed`). */
  readonly toShedBtn = el("button", "chip text to-shed");
  /** 👑 Bring out, on the Royal shed's card (`showShedRow`). */
  readonly bringOutBtn = el("button", "chip text bring-out");
  private bringOutTap: (() => void) | null = null;
  /** 🔧 Overhaul, on an engine's card (its text and whether it's shown set by the game: `setOverhaul`). */
  readonly overhaulBtn = el("button", "chip text overhaul");
  private crowdShown = false;
  private readonly wayBtn: HTMLButtonElement;
  /** Continue (see `setContinue`): a row of its own under Go, so both stay a thumb's size at 360 px. */
  private readonly continueBtn: HTMLButtonElement;
  /** Leave now (see `setLeaveNow`): a train waiting for a full load goes with what it has. Continue's row and look. */
  private readonly leaveNowBtn: HTMLButtonElement;
  /** Swap ends and Decouple (the engine card's), and the wagon card's Decouple: greyed where they'd be refused. */
  private readonly swapBtn: HTMLButtonElement;
  /** Engine (the engine card's): swap the engine for another kind, in place. */
  readonly engineSwapBtn: HTMLButtonElement;
  /** History, on an engine's card: what the train picked up and dropped off (ui/history-sheet.ts). */
  readonly engineHistoryBtn: HTMLButtonElement;
  private readonly engineDecoupleBtn: HTMLButtonElement;
  private readonly carDecoupleBtn: HTMLButtonElement;
  private readonly engineStatus = el("div", "engine-status");
  private readonly followBtn: HTMLButtonElement;
  /** The engine's lever as last shown, and the way Go will send it (+1: its own front first). */
  private engineLever = 0;
  /** The train is held at its stop for spacing: Go reads "Go now" (see `setGoNow`). */
  private goNow = false;
  private engineWay: 1 | -1 = 1;
  /** Shown status and arrow angle (degrees), to touch the page only when they change. */
  private shownStatus = "";
  private shownAngle = NaN;
  /** The arrow's angle as last set, unwrapped (it runs on past ±180°), kept when the shown one is forgotten. */
  private wayAngle = 0;
  private readonly toastEl = el("div", "toast");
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
  private readonly reportItem = button("Send to Claude…", "Send what you see, your railway and a note to Claude, for debugging", () => {
    this.menu.hidden = true;
    this.openReport();
  }, "menu-item");
  private readonly reportCard = el("div", "card report-card");
  /** ☰ Credits (made the first time it's opened). */
  private credits: CreditsSheet | null = null;
  /** The "Learn more" sheet (explainers.ts), made the first time one is opened. */
  private explainers: ExplainerSheet | null = null;
  /** The menu's "Copy map for a bug report" (with "Report a bug or give feedback" before it, in a build that can send). */
  private readonly copyMapItem = button("Copy map for a bug report", "Copy your railway to paste to us with a bug report", () => {
    this.menu.hidden = true;
    this.handlers.copyMap();
  }, "menu-item");
  /** The menu's map seed (its code), to share: copied by a tap. Its words are the map's, set as the menu opens. */
  private readonly mapCodeItem = button("Map seed", "Copy this map's seed, to share it", () => {
    this.menu.hidden = true;
    this.handlers.copyMapCode();
  }, "menu-item map-code-item");
  private readonly reportNote = document.createElement("textarea");
  private readonly sandboxItems: HTMLButtonElement[];
  private readonly gameItems: HTMLButtonElement[];
  readonly perf = el("div", "perf");
  private toastTimer = 0;
  private readonly toastQueue: { message: string; celebrate: boolean; ms: number; urgent: boolean; tap?: () => void }[] = [];
  /** When a button of the HUD was last pressed: a toast soon after answers it (it shows even over a card). */
  private lastButtonAt = -Infinity;
  /** A HUD button's click is being handled (set as it's dispatched, cleared after): a toast now answers it. */
  private answering = false;
  /** A toast waits for an open card to close (there was no room for it above the card). */
  private toastWaitsForCard = false;
  /** The toast on screen, from the queue (null: none, or a held piece's refusal). */
  private toastShowing: { message: string; celebrate: boolean; ms: number; urgent: boolean; tap?: () => void } | null = null;
  /** Until when (performance.now) the message showing may not be replaced. */
  private toastHeldUntil = 0;
  /** When (performance.now) the toast showing came on. */
  private toastShownAt = 0;
  private toastFlushTimer = 0;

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
    this.thumbs = new Map(opts.thumbnails ?? []);
    parent.appendChild(this.root);
    this.root.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (t.closest("button") && !t.closest(".tray-item")) h.buttonTap();
      if (t.closest("button")) this.lastButtonAt = performance.now();
    });
    // A toast said while a button's click is handled answers it, however long the tap and the work took (a phone, or
    // SwiftShader: "…has 2 tracks now" came 0.6 s after the touch, a plain hint, and waited for the card to close).
    this.root.addEventListener(
      "click",
      (e) => {
        if (!(e.target as HTMLElement).closest?.("button")) return;
        this.answering = true;
        setTimeout(() => (this.answering = false), 0);
      },
      { capture: true },
    );

    const top = el("header", "topbar");
    const brand = el("div", "brand");
    brand.append(blockWord("W", "brand-block"), el("span", "brand-name", "Woodrail"));
    brand.appendChild(this.modeTag);
    this.coinTag.hidden = true;
    this.coinTag.title = "Coins: towns pay them for deliveries; they buy land";
    brand.appendChild(this.coinTag);
    this.dateTag.hidden = true;
    this.dateTag.title = "The date on your railway: a month every two minutes of play";
    brand.appendChild(this.dateTag);
    // Tapped: back to my railway (after a pinch or a pan out over empty land, the way home).
    brand.setAttribute("role", "button");
    brand.tabIndex = 0;
    brand.title = "Back to my railway";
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
    this.sparkSheet.setAttribute("aria-label", "Sparks");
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
    this.undoBtn = button(uiIcon("undo"), "Undo (Ctrl+Z)", h.undo);
    this.redoBtn = button(uiIcon("redo"), "Redo (Ctrl+Shift+Z)", h.redo);
    this.pauseBtn = button(uiIcon("pause"), "Pause (Space)", h.togglePause);
    this.speedBtn = button("1×", "Run faster", h.toggleSpeed, "chip speed");
    this.speedBtn.hidden = true;
    this.rerailBtn = button("Re-rail", "Put derailed trains back on the track", h.rerailAll, "chip text attention");
    this.rerailBtn.hidden = true;
    this.soundBtn = button(uiIcon(opts.muted ? "mute" : "sound"), opts.muted ? "Sound on" : "Sound off", h.toggleSound);
    this.landBtn = button(uiIcon("land"), "Add land", h.toggleExpand);
    this.mapBtn = button(uiIcon("map"), "Map: what's where", h.toggleMap);
    this.mapBtn.hidden = true;
    this.boardBtn = button(uiIcon("blueprint"), "Research: learn new things", () => h.toggleBoard(), "chip research-btn");
    this.boardBtn.hidden = true;
    // On a phone the bar can't hold them all: these move into the menu (see `.narrow-menu`).
    // Fullscreen, where the page may go fullscreen (not on an iPhone, nor in an iframe not allowed it): no button else.
    this.fullBtn = button(uiIcon("fullscreen"), "Fullscreen", toggleFullscreen, "chip fullscreen-btn");
    this.fullBtn.hidden = !fullscreenAvailable();
    for (const b of [this.landBtn, this.redoBtn, this.soundBtn, this.fullBtn]) b.classList.add("wide-only");
    actions.append(this.rerailBtn, this.boardBtn, this.mapBtn, this.landBtn, this.undoBtn, this.redoBtn, this.speedBtn, this.pauseBtn, this.soundBtn, this.fullBtn);
    this.menuBtn = button(uiIcon("menu"), "Menu", () => this.toggleMenu());
    actions.append(this.menuBtn);
    top.appendChild(actions);
    this.root.appendChild(top);
    this.root.appendChild(this.sparkSheet);
    // Paused: a red frame round the screen and a sign over the tray that plays again when tapped (#45: a player who
    // paused by accident and reported the stopped trains as a bug). Both static: shown by a class, nothing drawn.
    this.pausedSign.type = "button";
    this.pausedSign.hidden = true;
    this.pausedSign.setAttribute("aria-label", "Paused. Tap to play");
    this.pausedSign.title = "Play (Space)";
    this.pausedSign.innerHTML = `<span class="ps-bars" aria-hidden="true"></span><span class="ps-word">Paused</span><span class="ps-play">${uiIcon("play")}Play</span>`;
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
        this.refitToast();
        this.onCardResize?.();
      });
      for (const c of [this.engineCard, this.carCard, this.pieceCard, this.depotCard]) {
        refit.observe(c);
        // A tap that came down on a button that had just moved there (the card changed size under the finger: Rail and
        // road, a card growing upward on a slow phone) does nothing: the finger was meant for what was there before.
        // Only the button tapped counts: a card resizing elsewhere (a status line reflowing) leaves its taps alone.
        c.addEventListener(
          "pointerdown",
          (e) => {
            const b = (e.target as HTMLElement).closest("button");
            this.tapOnMovedCard = !!b && performance.now() - (this.buttonMovedAt.get(b) ?? -Infinity) < CARD_MOVED_MS;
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
    const quality = button(`Graphics: ${qualityLabel()}`, "Switch graphics quality (reloads)", () => h.toggleQuality(), "menu-item");
    this.sandboxItems = [
      button("Starter map", "Back to the starter map", () => {
        this.menu.hidden = true;
        h.resetStarter();
      }, "menu-item"),
      button("New map", "Generate a new landscape of towns, hills and rivers", () => {
        this.menu.hidden = true;
        h.newLayout();
      }, "menu-item"),
    ];
    // A new game beside this one (kept in Your games): the new-game sheet says so, and asks for its Start.
    const newGame = button("New game", "Start the goals again on a new map", () => {
      this.menu.hidden = true;
      h.newGame();
    }, "menu-item");
    const games = button("Your games", "Every game kept on this device: open another, rename, copy or delete one", () => {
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
    this.soundItem = narrow(opts.muted ? "Sound: off" : "Sound: on", "Sound on or off", h.toggleSound);
    this.redoItem = narrow("Redo", "Redo what was undone", h.redo);
    this.landItem = narrow("Add land", "Choose land to add to the map", h.toggleExpand);
    this.fullItem = narrow("Fullscreen", "Fill the screen with the game", toggleFullscreen);
    this.fullItem.hidden = this.fullBtn.hidden;
    // An iPhone has no fullscreen for a page: from the home screen, the GitHub Pages copy opens without the bars.
    const homeItem = button("Play full screen", "How to play without the browser's bars", () => {
      this.menu.hidden = true;
      this.toast(HOME_SCREEN_HOW, false, 7000);
    }, "menu-item home-screen-item");
    homeItem.hidden = !homeScreenOffered();
    this.menu.append(this.redoItem, this.landItem);
    // Sandbox's chain hints (cards, the map, a few tips) can be switched off for free play.
    this.chainItem = button("Chain hints: on", "Show where industries' goods come from and go", () => {
      this.menu.hidden = true;
      h.toggleChainHints?.();
    }, "menu-item chain-item");
    // Game mode's 💡 tips under the goals (a new system, a jam on the map): all off, or back on (hidden kinds again).
    this.tipsItem = button("Tips: on", "Tips under the goals: new things learned, and help when trains are stuck", () => {
      this.menu.hidden = true;
      h.toggleTips?.();
    }, "menu-item tips-item");
    // The dispatcher (routing/dispatcher.ts), a beta: off unless the player turns it on, for this game.
    this.dispatcherItem = button("", "Train dispatcher (beta): plans who goes first so trains don't block each other", () => {
      this.menu.hidden = true;
      h.toggleDispatcher?.();
    }, "menu-item dispatcher-item");
    this.dispatcherItem.append(this.dispatcherWords, el("span", "menu-item-help", "Plans who goes first so trains don't block each other"));
    onFullscreenChange((on) => this.setFullscreen(on));
    this.linesItem = button("Lines", "Every line: its colour, its name, its trains", () => {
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
      sep(),
      button("How to play", "Show help", () => {
        this.menu.hidden = true;
        // (Not both at once: the help card takes the camera tutorial's place, as on a first visit.)
        this.coach.close(true);
        this.showHelp();
      }, "menu-item"),
      button("Woodrail wiki", "Every industry, good and research row, on the web", () => {
        this.menu.hidden = true;
        window.open(WIKI_URL, "_blank", "noopener");
      }, "menu-item"),
      button("Show controls", "Show the camera controls again", () => {
        this.menu.hidden = true;
        this.help.hidden = true;
        this.coach.start(false);
      }, "menu-item"),
      button("Credits", "What Woodrail is made with, and their licences", () => {
        this.menu.hidden = true;
        // (Its code is loaded the first time it opens.)
        if (this.credits) this.credits.show();
        else void loadCreditsSheet().then(({ CreditsSheet }) => (this.credits ??= new CreditsSheet(this.root)).show());
      }, "menu-item credits-item-btn"),
      sep(),
      button("Title screen", "Save and go back to the title screen", () => {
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

    // Engine card
    this.engineCard.hidden = true;
    this.buildEngineTitle(h);
    // Follow (the camera rides along) in the top corner.
    this.followBtn = button("", "Follow this train with the camera", h.follow, "corner follow");
    this.followBtn.innerHTML = CAMERA_ICON;
    this.engineCard.append(this.followBtn);
    // History (what it picked up and dropped off, stop by stop: ui/history-sheet.ts), the card's other tool, beside the
    // camera: the tools row under the line is full once Paint shows.
    this.engineHistoryBtn = button("", "History: what this train picked up and dropped off lately", () => h.history?.(), "corner train-history");
    this.engineHistoryBtn.innerHTML = HISTORY_ICON;
    this.engineCard.append(this.engineHistoryBtn);
    // Top to bottom by purpose (impeccable critique of 2026-11-05, the user's layout B): what it carries, a line under
    // its name; what it's doing and the fix for it; Go or Stop, Leave now and the way; its line; the train's own tools.
    // What it carries, in one line, and Delete cargo beside it (two taps: the goods are gone, not unloaded anywhere).
    this.emptyTrainBtn = button(EMPTY_TRAIN_LABEL, EMPTY_TRAIN_TITLE, () => this.askEmpty(h.emptyTrain), "chip text empty-all");
    this.emptyTrainBtn.hidden = true;
    this.engineSummary.append(this.summaryAbout, this.summaryLoad);
    this.engineSummary.hidden = true;
    this.engineLoad.hidden = true;
    this.engineLoad.append(this.engineSummary, this.emptyTrainBtn);
    this.engineCard.appendChild(this.engineLoad);
    // What it's doing, and beside it the fix (Show who's in the way, Send the crane): a row a thumb tall, so the card
    // keeps its height as the train goes from moving to stuck to waiting.
    this.engineStatus.setAttribute("aria-live", "polite");
    this.showBlockerBtn = button("Show", "Show the train in the way", h.showBlocker, "chip text show-blocker");
    this.sendCraneBtn = button("Send the crane", "The breakdown crane drives out and lifts the train in the way off the line", h.sendCrane, "chip text send-crane");
    this.sendCraneBtn.hidden = true;
    this.showSignalBtn = button("Signal", "Show the signal it's waiting at, and the line it guards", h.showWaitSignal, "chip text show-signal");
    this.showSignalBtn.hidden = true;
    this.showBlockerBtn.hidden = true;
    this.blockerRow.append(this.showBlockerBtn, this.showSignalBtn, this.sendCraneBtn);
    this.blockerRow.hidden = true;
    const statusRow = el("div", "engine-status-row");
    statusRow.append(this.engineStatus, this.blockerRow);
    this.engineCard.appendChild(statusRow);
    const controls = el("div", "engine-controls");
    // One big button: Go (the way the arrow shows) or Stop.
    // (Held at its stop for spacing: "Go now" sends it on with one tap, the lever as it is.)
    this.goBtn = button("", "Go", () => h.lever(this.goNow && this.engineLever !== 0 ? (this.engineLever as -1 | 1) : this.engineLever !== 0 ? 0 : this.engineWay), "chip go");
    // Which way: the arrow points where the train will go on screen; a tap turns it round (at once, if it's moving).
    this.wayBtn = button("", "Which way it goes: tap to change", () => {
      this.engineWay = this.engineWay === 1 ? -1 : 1;
      if (this.engineLever !== 0) h.lever(this.engineWay);
      else this.drawEngine();
    }, "chip way");
    this.wayBtn.innerHTML = `<span class="way-arrow">${WAY_ARROW}</span><span class="way-hint" aria-hidden="true">⇄</span>`;
    // Setting off: beside Go or Stop, where departing belongs (the row keeps its height; Go makes room).
    this.continueBtn = button("Continue ▸", "Turn round now and go on to the next stop, engine first", h.continueOn, "chip text primary continue");
    this.continueBtn.hidden = true;
    this.leaveNowBtn = button("Leave now ▸", "Go on from this stop now, with what it has (this stop only)", h.leaveNow, "chip text primary leave-now");
    this.leaveNowBtn.hidden = true;
    // Swap ends, Decouple, Paint and Remove, always shown (they were behind a ⋯, a tap more than a player wanted): a
    // quieter row of their own under the line, Remove last and set apart.
    this.swapBtn = button("Swap ends", SWAP_TITLE, h.swapEnds, "chip text swap-ends");
    this.engineDecoupleBtn = button("Decouple", ENGINE_DECOUPLE_TITLE, h.decouple, "chip text decouple");
    this.engineSwapBtn = button("Engine", ENGINE_SWAP_TITLE, () => h.swapEngine?.(), "chip text swap-engine");
    const engineActions = el("div", "engine-actions");
    engineActions.append(
      this.swapBtn,
      this.engineDecoupleBtn,
      this.engineSwapBtn,
      this.paintBtn,
      el("i", "engine-actions-gap"),
      (this.engineRemoveBtn = button("Remove", "Put this train back in the box", h.removeTrain, "chip text danger remove")),
    );
    this.paintBtn.type = "button";
    this.paintBtn.textContent = "🎨 Paint";
    this.paintBtn.title = "Paint this engine in your own colours";
    this.paintBtn.hidden = true;
    this.paintBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      h.paint?.();
    });
    this.overhaulBtn.type = "button";
    this.overhaulBtn.hidden = true;
    this.overhaulBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      h.overhaul?.();
    });
    controls.append(this.goBtn, this.continueBtn, this.leaveNowBtn, this.wayBtn);
    this.engineCard.appendChild(controls);
    // (Overhaul on a row of its own: its words are long, and the actions' row is full on a phone.)
    const overhaulRow = el("div", "engine-overhaul");
    overhaulRow.append(this.overhaulBtn, this.toShedBtn);
    this.toShedBtn.type = "button";
    this.toShedBtn.hidden = true;
    this.toShedBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      h.toShed?.();
    });
    this.engineCard.appendChild(overhaulRow);
    this.engineExtra.hidden = true;
    this.engineCard.appendChild(this.engineExtra);
    this.engineCard.appendChild(engineActions);
    this.engineCard.appendChild(button("✕", "Close", h.closeCards, "close"));
    this.root.appendChild(this.engineCard);

    // Wagon card
    this.carCard.hidden = true;
    this.carCard.appendChild(el("div", "card-title", "Wagon"));
    this.carLoad.hidden = true;
    this.emptyCarBtn = button("Empty", EMPTY_CAR_TITLE, h.emptyCar, "chip text empty-car");
    this.emptyCarBtn.hidden = true;
    const carLoadRow = el("div", "car-load-row");
    carLoadRow.append(this.carLoad, this.emptyCarBtn);
    this.carCard.appendChild(carLoadRow);
    this.carDecoupleBtn = button("Decouple", CAR_DECOUPLE_TITLE, h.decouple, "chip text decouple");
    this.carGoods.hidden = true;
    this.carGoods.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
      if (!b) return;
      e.stopPropagation();
      if (b.dataset.same !== undefined) h.carGoodsSame();
      else if (b.dataset.mode && b.dataset.kind && b.getAttribute("aria-pressed") !== "true") h.carGoods(b.dataset.kind as CargoKind, b.dataset.mode === "both");
    });
    this.carCard.appendChild(this.carGoods);
    const carRow = el("div", "card-row");
    carRow.append(
      button("Turn around", "Flip the wagon so its other magnet leads", h.turnCar, "chip text"),
      this.carDecoupleBtn,
      button("Remove", "Put this train back in the box", h.removeTrain, "chip text danger"),
    );
    this.carCard.appendChild(carRow);
    this.carCard.appendChild(button("✕", "Close", h.closeCards, "close"));
    this.root.appendChild(this.carCard);

    // Piece card
    this.pieceCard.hidden = true;
    this.flipBtn = button("Flip", "Mirror this piece (F)", h.flip, "chip text");
    const pieceRow = this.pieceRow;
    this.rotateBtn = button("Rotate", "Rotate 45° (R; Shift for 15°)", () => h.rotate(shiftClick), "chip text");
    this.deleteBtn = button("Delete", "Remove this piece (Del)", h.deletePiece, "chip text danger");
    pieceRow.append(this.rotateBtn, this.flipBtn, this.deleteBtn);
    // Picking several pieces: from a single piece's card, or Shift+click.
    this.selectMoreBtn = button("Select more", "Pick more track to move together (or Shift+click)", h.selectMore, "chip text select-more");
    this.joinedBtn = button("Joined track", "Add all the track joined to these pieces", h.selectJoined, "chip text");
    this.doneBtn = button("Done", "Finish picking", h.doneSelecting, "chip text primary");
    this.groupRow.append(this.joinedBtn, this.doneBtn);
    this.leverList.hidden = true;
    this.reachList.hidden = true;
    this.haltRow.hidden = true;
    this.signalModes.hidden = true;
    this.signalModes.setAttribute("role", "group");
    this.signalModes.setAttribute("aria-label", "How this signal works");
    this.signalLearn.type = "button";
    this.signalLearn.hidden = true;
    this.signalLearn.dataset.explainer = "signals";
    this.signalLearn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showExplainer("signals");
    });
    this.bringOutBtn.type = "button";
    this.bringOutBtn.hidden = true;
    this.bringOutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.bringOutTap?.();
    });
    this.pieceCard.append(this.pieceTitle, this.pieceDetail, this.bringOutBtn, this.groupHint, this.signalModes, this.signalLearn, this.leverList, this.reachList, this.haltRow, pieceRow, this.selectMoreBtn, this.groupRow, button("✕", "Close", h.closeCards, "close"));
    this.root.appendChild(this.pieceCard);

    // Depot card: what's on its piles, and how it treats trains.
    this.depotCard.hidden = true;
    this.depotAutoBtn = toggle("Automatic", "The crane loads and unloads trains by itself", h.depotAuto);
    this.depotWaitBtn = toggle("Wait for a full load", "Trains wait under the crane until each wagon is full", h.depotWaitFull);
    const depotRow = el("div", "card-row");
    depotRow.append(this.depotAutoBtn, this.depotWaitBtn);
    this.depotExtra.hidden = true;
    this.depotPickBtn = button("📘 Research", "Pick what the school learns next", () => h.toggleBoard(true), "chip text primary depot-pick");
    this.depotPickBtn.hidden = true;
    // (A metro stop's card: its line, shown through the ground for a moment. Main sets `onShowLine`.)
    this.depotLineBtn = button("Show the line", "Show the metro line under the town", () => this.onShowLine?.(), "chip text primary depot-line");
    this.depotLineBtn.hidden = true;
    this.depotYard.hidden = true;
    this.depotChain.hidden = true;
    this.depotStore.hidden = true;
    this.depotStore.addEventListener("click", (e) => this.storeClick(e));
    this.depotCard.append(this.depotTitle, this.depotKind, this.depotChain, this.depotStock, this.depotHelp, this.depotStore, this.depotPickBtn, this.depotLineBtn, depotRow, this.depotModeHint, this.depotYard, this.depotMachines, this.depotPower, this.depotExtra, this.depotRoutes, this.depotWiki, button("✕", "Close", h.closeCards, "close"));
    this.depotRoutes.hidden = true;
    this.depotPower.hidden = true;
    this.root.appendChild(this.depotCard);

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
    this.ruinRestoreBtn = button("Restore", "Make it work again", () => h.restoreRuin?.(), "chip text primary ruin-restore");
    this.ruinClearBtn = button("Clear the ruin", "Take the ruin and its track away", () => h.clearRuin?.(), "chip text ruin-clear");
    const ruinRow = el("div", "card-row");
    ruinRow.append(this.ruinRestoreBtn, this.ruinClearBtn);
    this.ruinCard.append(this.ruinTitle, this.ruinResource, this.ruinStatus, this.ruinReach, this.ruinOwn, ruinRow, button("✕", "Close", h.closeCards, "close"));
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
        b.innerHTML = `<span class="icon">${picture(group.items[0])}</span><span class="label">${group.label}</span><span class="count">${group.items.length}</span>`;
        // What's on it: its line (what it's for) with its name, on a long press or hover; hover adds what's in it.
        const contents = group.items.map((i) => i.label).join(", ");
        b.title = group.hint ? `In it: ${contents}` : `${group.label}: ${contents}`;
        if (group.hint) {
          b.dataset.tipName = group.label;
          b.dataset.tipDetail = group.hint;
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
        b.innerHTML = `<span class="icon">‹</span><span class="label">Back</span>`;
        b.title = "Back to all kinds";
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
      b.innerHTML = `<span class="icon">${picture(item)}</span><span class="label">${item.label}</span>`;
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
        b.title = "Tap the land";
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, {
            tap: () => {
              if (this.lockedTap(b, item)) return;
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
        b.title = "Drag onto the map, or click then click the map";
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.trayPress(e, scroller, { pick: (move) => this.handlers.trayPointerDown(item, move), tap: (up) => this.tapTrayItem(b, item, up, () => this.handlers.trayTap(item, up.pointerType)), details });
        });
      } else {
        // A crossing's style (barriers, gates) only goes on a level crossing: it says it needs a road.
        // A tap says so too, since a phone never shows a title.
        // Clicked (a mouse or pen), a model or train is carried, as a piece is: each click on the map puts one down.
        const crossing = item.kind === "prop" && crossingStyleOf(item.asset);
        // What a car does in Game mode (a caboose: makes its train a bit faster), said the same way.
        const detail = item.kind === "train" && this.trayMode === "game" ? item.gameDetail : undefined;
        const tip = crossing ? `${item.label}: goes where track crosses a road` : detail ? `${item.label}: ${detail}` : "Drag onto the map, or click then click the map";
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
              this.tapTrayItem(b, item, up, () => {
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
          star.title = on ? "Take off favourites" : "Add to favourites";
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
            scroller.innerHTML = `<div class="tray-loading">Unpacking…</div>`;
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
    const tabsMore = button("›", "More tabs", () => {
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
        tabsMore.title = right ? "More tabs" : "Back to the first tabs";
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
        const t = button(tab.label, `${tab.label}`, () => {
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
    this.flipTrayBtn = button(`⇋<span class="chip-word"> Flip</span>`, "Mirror the next piece (or the one you're holding)", () => this.handlers.trayFlip(), "chip text tray-flip");
    const turnBtn = button(
      `↻<span class="chip-word"> Turn</span><span class="turn-arrow">↑</span>`,
      "Turn the next piece (or the one you're holding) an eighth of a turn (Shift: 15°; or twist a held piece with two fingers)",
      () => this.handlers.trayTurn(shiftClick),
      "chip text",
    );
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
    this.drawBtn = button(`✎<span class="draw-word"> Draw</span>`, "Draw track: drag from the end of a track, or across the ground", () => this.handlers.trayDraw(!this.drawing), "chip text tray-draw");
    // The tab row and the tools (Draw, Turn, Flip): on a big screen the tools float above the tray (the row is just the
    // tabs); on a phone they share the tab row, at its right, the tabs scrolling in what's left (they never cover a tab,
    // nor the track being laid). First in the page, as they were, for a keyboard and a screen reader; on a phone the
    // row shows them after the tabs.
    // Clear: a tap takes away what's under it, a sweep all it passes over (any tab).
    this.eraseBtn = button(`🧽<span class="chip-word"> Clear</span>`, "Clear: tap or sweep over track and things to take them away", () => this.handlers.trayErase(!this.erasing), "chip text tray-erase");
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
    this.root.after(this.toastEl);
    // A tap dismisses a toast early (and the next waiting comes on); one with something to open opens it.
    this.toastEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const t = this.toastShowing;
      const tap = t && this.toastEl.textContent === t.message ? t.tap : undefined;
      this.dismissToast();
      tap?.();
    });

    this.help.hidden = true;
    this.help.innerHTML = `
      <div class="help-card">
        <h2>Welcome to Woodrail</h2>
        <div class="tips">
          <div class="tip"><span class="tip-art art-build"></span><b>Build</b><span>Tap a shelf in the tray, then drag a piece out. Or tap ✎ Draw and draw a line of track with a finger.</span></div>
          <div class="tip"><span class="tip-art art-run"></span><b>Run</b><span>Drop a train on the track and tap the engine to set it going.</span></div>
          <div class="tip"><span class="tip-art art-look"></span><b>Look around</b><span>Drag to pan, pinch or scroll to zoom, double-tap to take a closer look.</span></div>
        </div>
        <p class="help-goals"><b>Goals</b> at the top say what to do next: tap <b>Show me</b> to see where.</p>
        <details class="more-help">
          <summary>More help</summary>
          <ul>
            <li><b>Pegs</b> click into holes when they're close.</li>
            <li><b>Edit:</b> tap a piece to rotate, flip or delete it. Drag it to move it; drop it on the tray to put it away.</li>
            <li><b>Switches:</b> tap the yellow lever to change the points.</li>
            <li><b>Towns:</b> join two stations with track to connect their towns.</li>
            <li><b>Camera:</b> right-drag or two-finger twist to orbit.</li>
          </ul>
          <p class="help-keys">Keys: WASD or arrows pan · Q E turn · R F tilt (Shift: faster) · R rotate, F (or tap Cmd/Ctrl) flip what’s selected · Del delete · Ctrl+Z undo · Space pause · \` performance</p>
        </details>
      </div>`;
    // Illustrate the tips with the same rendered pictures as the tray (or, on a first visit, once they're drawn).
    for (const key of Object.keys(HELP_ART)) {
      const url = this.thumbs.get(key);
      if (url) this.setHelpArt(key, url);
    }
    const look = this.help.querySelector<HTMLElement>(".art-look");
    if (look) look.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="#6a4a2c" stroke-width="3" stroke-linecap="round"><circle cx="21" cy="21" r="11"/><path d="m29.5 29.5 9 9"/><path d="M21 16v10M16 21h10"/></svg>`;
    const ok = button("Let's play", "Close help", () => {
      this.help.hidden = true;
      this.flushToasts();
      try {
        localStorage.setItem("woodrail.helpSeen", "1");
      } catch {
        // storage unavailable: help shows again next visit
      }
    }, "chip text primary");
    this.help.querySelector(".help-card")!.appendChild(ok);
    this.root.appendChild(this.help);
    this.coach = new ControlsTutorial(
      () => h.cameraView(),
      (touch) =>
        this.trayMode === "game"
          ? `Your goals are at the top: ${touch ? "tap" : "click"} Show me to see where.`
          : touch
            ? "Now build: drag a piece out of the tray."
            : "Now build: drag a piece out of the tray, or click one and then the map.",
      () => h.cameraGliding?.() ?? false,
    );
    this.coach.onDone = (skipped) => {
      // (Seen: the help card doesn't come up on its own after it. It's in the menu, and the coach's last card.)
      try {
        localStorage.setItem("woodrail.helpSeen", "1");
      } catch {
        // storage unavailable
      }
      this.flushToasts();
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
    this.toastEl.classList.toggle("taps-through", this.mapTaps.size > 0);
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
    const title = on ? "Open the tray" : "Fold the tray away, for more of the map";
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
  private lockNoteEl: HTMLElement | null = null;
  private lockNoteTimer = 0;
  private lockNoteOff: (() => void) | null = null;

  /**
   * A tap (or click) on a locked tray tile: a note over it says how to unlock it, with "Show in Research" to open the
   * picker on that blueprint. Nothing is picked up. Returns false if the tile isn't locked (the tap goes on as usual).
   */
  private lockedTap(b: HTMLElement, item: TrayItem): boolean {
    if (!b.classList.contains("locked")) return false;
    const lock = this.trayLock?.(item);
    if (!lock) return false;
    this.showLockNote(b, item.label, lock);
    return true;
  }

  private showLockNote(b: HTMLElement, name: string, lock: { text: string; jump: string | null }): void {
    this.hideLockNote();
    this.handlers.buttonTap();
    const note = (this.lockNoteEl ??= el("div", "lock-note"));
    note.setAttribute("role", "status");
    note.innerHTML = "";
    const title = el("div", "lock-note-name");
    title.textContent = `🔒 ${name}`;
    const how = el("div", "lock-note-how");
    how.textContent = lock.text;
    note.append(title, how);
    if (lock.jump && this.handlers.showResearch) {
      const id = lock.jump;
      const go = button(`<span aria-hidden="true">📘</span> Show in Research`, "Open Research on what unlocks it", () => {
        this.hideLockNote();
        this.handlers.showResearch!(id);
      }, "chip text primary lock-note-go");
      note.appendChild(go);
    }
    document.body.appendChild(note);
    note.hidden = false;
    // Over the tile (the tray is at the bottom), its notch pointing at it, kept on the screen.
    const r = b.getBoundingClientRect();
    const w = note.offsetWidth;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    note.style.left = `${Math.round(x)}px`;
    note.style.bottom = `${Math.round(window.innerHeight - r.top + 10)}px`;
    note.style.setProperty("--notch", `${Math.round(Math.min(Math.max(16, r.left + r.width / 2 - x), w - 16))}px`);
    note.classList.remove("in");
    void note.offsetWidth;
    note.classList.add("in");
    // Gone with a tap anywhere else, the tray scrolled, a key, or after a while (long enough to read and tap).
    const away = (e: Event) => {
      if (e.target instanceof Node && (note.contains(e.target) || b.contains(e.target))) return;
      this.hideLockNote();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.hideLockNote();
    };
    const scroll = () => this.hideLockNote();
    const scroller = b.closest(".scroller");
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    scroller?.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", scroll);
    this.lockNoteOff = () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
      scroller?.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", scroll);
    };
    this.lockNoteTimer = window.setTimeout(() => this.hideLockNote(), 9000);
  }

  /** Take the locked tile's note away (if it's up). */
  hideLockNote(): void {
    clearTimeout(this.lockNoteTimer);
    this.lockNoteOff?.();
    this.lockNoteOff = null;
    if (this.lockNoteEl) this.lockNoteEl.hidden = true;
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
    this.modeTag.innerHTML = mode === "game" ? `Game <span class="beta">Beta</span>` : "Sandbox";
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
    const queue = v.more > 0 ? ` (${v.more} more in the queue)` : "";
    this.researchPill.title = v.idle ? "Pick research" : `${v.name}: ${v.words}${queue}. Tap for Research`;
    this.researchPill.setAttribute("aria-label", v.idle ? "Pick research" : `Research: ${v.name}, ${v.words}${queue}`);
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
      if (over(c)) c.textContent = `${pillCount(v, 2)} more`;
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
    this.coinTag.title = `${n} coins: towns pay them for deliveries; they buy land`;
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
    head.append(el("span", "sparks-title", "Sparks"), el("span", `sparks-stamp${v.short > 0 ? " short" : ""}`, v.short > 0 ? `${v.short} short` : `${v.spare} spare`));
    const x = button("✕", "Close", () => this.closeSparkSheet(), "close");
    head.append(x);
    sh.append(head);
    for (const l of v.lines) sh.append(el("div", `sparks-line${l.warn ? " warn" : ""}`, l.text));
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

  /**
   * A newer build is out: offered in the menu (its button gets a dot) and said once in a toast. Nothing new on the map
   * or over the tray, so it never covers a control or a card, on a phone or not.
   */
  showUpdate(onTap: () => void): void {
    if (this.menu.querySelector(".menu-update")) return;
    const item = button("New version · Update", "A newer version of Woodrail is ready: saves, then reloads", () => {
      this.menu.hidden = true;
      onTap();
    }, "menu-item menu-update");
    this.menu.prepend(item);
    this.menuBtn.classList.add("icon-btn-alert");
    this.toast("A new version is ready: Update is in the menu", false, 6000);
  }

  /** The map view is open: its button lit, the goals and tray put away. */
  setMapOpen(open: boolean): void {
    // (The ☰ menu isn't left open over the map, hiding its labels.)
    if (open) this.closeMenu();
    this.mapBtn.classList.toggle("active", open);
    this.root.classList.toggle("map-open", open);
    // A toast up as it opens or closes goes where it should now (the goals put away or back); again once the view has
    // glided to the whole map (`mapSettled`: the labels it keeps clear of have moved).
    this.refitToast();
  }

  /** Hide or show the whole play overlay (the title screen covers the game). */
  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    this.toastEl.hidden = !visible;
    if (!visible) this.menu.hidden = true;
    else requestAnimationFrame(() => this.fitTrayLabels());
  }

  /** Mark the tray's labels too long for their tiles (see the tray's `fitLabels`). */
  private fitTrayLabels: () => void = () => {};

  showHelp(): void {
    this.help.hidden = false;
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
    if (!this.menu.hidden) this.mapCodeItem.textContent = `Map seed: ${this.handlers.mapCode()}`;
    // The toast showing is over the menu's top items: it goes (the next waiting, if any, comes on under the menu).
    if (!this.menu.hidden && this.toastEl.classList.contains("show")) this.dismissToast();
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
    // (On a phone the bar shows Redo, beside Undo, only while there's something to redo: after an Undo, till an edit.)
    this.redoBtn.classList.toggle("can-redo", canRedo);
    this.redoItem.disabled = !canRedo;
  }

  /** The time control's clock: shown (`open`: more than 1× can be had), and the speed it's at. */
  setSpeed(speed: number, open: boolean, next: number): void {
    if (this.speedBtn.hidden !== !open) this.speedBtn.hidden = !open;
    const label = `${speed}×`;
    if (this.speedBtn.textContent !== label) this.speedBtn.textContent = label;
    const title = next === 1 ? "Back to normal speed" : `Run at ${next}×`;
    // (Asked four times a second: written only when it changes, or every ask was two DOM writes.)
    if (this.speedBtn.title !== title) {
      this.speedBtn.title = title;
      this.speedBtn.setAttribute("aria-label", title);
    }
    this.speedBtn.classList.toggle("active", speed > 1);
  }

  setPaused(paused: boolean): void {
    this.pauseBtn.innerHTML = uiIcon(paused ? "play" : "pause");
    this.pauseBtn.title = paused ? "Resume (Space)" : "Pause (Space)";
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
    this.fullBtn.title = on ? "Leave fullscreen" : "Fullscreen";
    this.fullBtn.setAttribute("aria-label", this.fullBtn.title);
    this.fullBtn.classList.toggle("active", on);
    this.fullItem.textContent = on ? "Leave fullscreen" : "Fullscreen";
  }

  setMuted(muted: boolean): void {
    this.soundBtn.innerHTML = uiIcon(muted ? "mute" : "sound");
    this.soundBtn.title = muted ? "Sound on" : "Sound off";
    this.soundBtn.setAttribute("aria-label", this.soundBtn.title);
    this.soundItem.textContent = muted ? "Sound: off" : "Sound: on";
  }

  /** Show the Re-rail button only while something is off the rails. */
  setRerailVisible(visible: boolean): void {
    if (this.rerailBtn.hidden === !visible) return;
    this.rerailBtn.hidden = !visible;
    // On a phone it hangs under the goals bar, whose height is its goal's (one line or two, in the display face): kept
    // under its foot while it shows (QA: at a fixed 112 px it overlapped a one-line goal's foot by 3 px, a two-line
    // goal's by 12). Watched only while it shows; nothing per frame.
    this.rerailWatch?.disconnect();
    this.rerailWatch = undefined;
    if (!visible) return;
    this.placeRerail();
    const goals = this.root.querySelector<HTMLElement>(".goals");
    if (goals) (this.rerailWatch = new ResizeObserver(() => this.placeRerail())).observe(goals);
  }

  private rerailWatch: ResizeObserver | undefined;

  /** Re-rail on a phone (`.actions > .chip.attention`, absolute): its top clear of the goals bar's foot, if under it. */
  private placeRerail(): void {
    const b = this.rerailBtn;
    b.style.top = "";
    if (b.hidden || getComputedStyle(b).position !== "absolute") return;
    const goals = this.root.querySelector<HTMLElement>(".goals");
    if (!goals || goals.hidden) return;
    const g = goals.getBoundingClientRect();
    const c = b.getBoundingClientRect();
    // (Clear of it already: the bar short of the chip's left, or put away.)
    if (g.height === 0 || g.right <= c.left || g.bottom + 4 <= c.top) return;
    const base = (b.offsetParent ?? document.body).getBoundingClientRect().top;
    b.style.top = `${Math.ceil(g.bottom + 4 - base)}px`;
  }

  /** A short buzz on phones that support it. */
  haptic(kind: "snap" | "refuse"): void {
    try {
      navigator.vibrate?.(kind === "snap" ? 12 : [18, 40, 18]);
    } catch {
      // vibration blocked (e.g. no user gesture yet): skip it
    }
  }

  /** The engine card's title, the engine's name: tapped, a little text box to rename it (Enter or tapping away keeps it). */
  private buildEngineTitle(h: HudHandlers): void {
    const title = this.engineTitle;
    const input = this.engineNameInput;
    title.type = "button";
    title.title = "Rename this engine";
    input.type = "text";
    input.maxLength = MAX_ENGINE_NAME;
    input.hidden = true;
    input.setAttribute("aria-label", "Engine's name");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.enterKeyHint = "done";
    let editing = false;
    const finish = (keep: boolean) => {
      if (!editing) return;
      editing = false;
      if (keep && input.value.trim() !== "" && input.value !== title.textContent) this.setEngineName(h.renameEngine(input.value));
      input.hidden = true;
      title.hidden = false;
    };
    title.addEventListener("click", (e) => {
      e.stopPropagation();
      editing = true;
      input.value = title.textContent ?? "";
      title.hidden = true;
      input.hidden = false;
      input.focus();
      input.select();
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") input.blur();
      if (e.key === "Escape") {
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
    for (const type of ["pointerdown", "click"]) input.addEventListener(type, (e) => e.stopPropagation());
    this.engineCard.append(title, input);
  }

  /** The name the engine card's title shows. */
  setEngineName(name: string): void {
    this.engineTitle.textContent = name || "Engine";
    this.engineTitle.setAttribute("aria-label", `${name || "Engine"}: tap to rename`);
  }

  showEngineCard(lever: number, following: boolean, name = ""): void {
    // (A rename still being typed on the card before is kept.)
    if (!this.engineNameInput.hidden) this.engineNameInput.blur();
    this.setEngineName(name);
    this.hideCards();
    this.stopEmptyAsk();
    this.engineCard.hidden = false;
    this.root.classList.add("card-open");
    this.shownStatus = "";
    this.shownAngle = NaN;
    this.engineLever = Number.NaN;
    // A new card starts the engine's own front first (a way turned round on another engine's card isn't carried over).
    this.engineWay = 1;
    this.updateEngineCard(lever, following);
    // Its route filled in now, as it opens, not on the next frame: the card grew upward a frame or two later on a slow
    // phone, Put away, Continue and Go moving up under the finger (Rail and road).
    this.onEngineCardShown?.();
  }
  /**
   * Where each of a card's buttons was when the card last changed size, and when one last moved (more than a few px)
   * with it; whether the tap now coming down is on one that just moved. Read when a card's size changes, not per frame.
   */
  private readonly buttonAt = new WeakMap<Element, { x: number; y: number }>();
  private readonly buttonMovedAt = new WeakMap<Element, number>();
  private tapOnMovedCard = false;

  private noteMovedButtons(card: HTMLElement): void {
    const now = performance.now();
    for (const b of card.querySelectorAll("button")) {
      const r = b.getBoundingClientRect();
      const was = this.buttonAt.get(b);
      // (Shown for the first time, or come into place as the card opened: moved, as far as a finger's concerned.)
      if (!was || Math.abs(r.left - was.x) > 6 || Math.abs(r.top - was.y) > 6) this.buttonMovedAt.set(b, now);
      this.buttonAt.set(b, { x: r.left, y: r.top });
    }
  }

  /** The engine card has just opened (see `showEngineCard`): what's drawn into it from outside goes in at once. */
  onEngineCardShown: (() => void) | null = null;

  updateEngineCard(lever: number, following: boolean): void {
    // Moving: Go keeps going that way. Stopped: the way it last went (or forward).
    if (lever !== 0) this.engineWay = lever > 0 ? 1 : -1;
    this.engineLever = lever;
    this.followBtn.classList.toggle("active", following);
    this.followBtn.title = following ? "Following this train (tap to stop)" : "Follow this train with the camera";
    this.drawEngine();
  }

  /** The engine's lever as the card shows it (to notice the train changing it by itself, turning back). */
  get engineLeverShown(): number {
    return this.engineLever;
  }

  /** Stopped: Go sends it this way (main picks the open way when one end is up against a buffer). */
  setEngineWay(way: 1 | -1): void {
    if (this.engineLever !== 0 || way === this.engineWay) return;
    this.engineWay = way;
    this.drawEngine();
  }

  /**
   * What the engine's doing ("Waiting at a red signal"), and which way its own front points on screen (degrees,
   * clockwise from screen right): the way arrow turns to match. Only what changed is redrawn.
   */
  setEngineView(status: string, frontAngle: number): void {
    if (status !== this.shownStatus) {
      this.shownStatus = status;
      this.engineStatus.textContent = status;
    }
    const a = frontAngle + (this.engineWay === 1 ? 0 : 180);
    // Turned the short way from the angle shown (not round the long way when it passes ±180°): the angle set is
    // unwrapped, so the arrow's turn eases straight there.
    const target = nearestTurn(this.wayAngle, a);
    if (Number.isNaN(this.shownAngle) || Math.abs(target - this.shownAngle) >= 4) {
      this.shownAngle = this.wayAngle = target;
      this.wayBtn.style.setProperty("--way", `${target.toFixed(0)}deg`);
    }
  }

  /** The open engine's train is (or isn't) held at its stop for spacing: Go reads "Go now", and one tap sends it on. */
  /**
   * Something's in the open engine's way (`show`): Show takes the camera there. `what`: what Show shows ("train",
   * "points"), for its title.
   */
  setBlocker(show: boolean, what: "train" | "points" = "train"): void {
    if (this.showBlockerBtn.hidden === !show && this.showBlockerBtn.dataset.what === what) return;
    this.showBlockerBtn.hidden = !show;
    this.blockerRow.hidden = !show && this.showSignalBtn.hidden;
    this.showBlockerBtn.dataset.what = what;
    const title = what === "points" ? "Show the points it's waiting at" : "Show the train in the way";
    this.showBlockerBtn.title = title;
    this.showBlockerBtn.setAttribute("aria-label", title);
  }

  /** The open engine stands at a red signal: Signal shows, beside Show (signals audit U3). */
  setWaitSignal(show: boolean): void {
    if (this.showSignalBtn.hidden === !show) return;
    this.showSignalBtn.hidden = !show;
    this.blockerRow.hidden = !show && this.showBlockerBtn.hidden;
  }

  /** A breakdown crane could lift the train in the open engine's way off the line: Send the crane shows. */
  setSendCrane(show: boolean): void {
    if (this.sendCraneBtn.hidden === !show) return;
    this.sendCraneBtn.hidden = !show;
  }

  /**
   * The open engine's line has a train too many (`engineView`'s `crowded`): its Remove is marked as the quick fix the
   * status names ("…, or remove a train"). (Leaving the line wouldn't do: the train still stands on its one track.)
   */
  setCrowded(on: boolean): void {
    if (on === this.crowdShown) return;
    this.crowdShown = on;
    this.engineRemoveBtn.classList.toggle("suggested", on);
  }

  setGoNow(on: boolean): void {
    if (on === this.goNow) return;
    this.goNow = on;
    this.drawEngine();
  }

  /** Waiting to turn back where the track ends (see `canContinue`): Continue shows. */
  setContinue(on: boolean): void {
    if (on === !this.continueBtn.hidden) return;
    this.continueBtn.hidden = !on;
  }

  /**
   * The engine card's Overhaul: hidden (`label` ""), its words, and whether a tap would do it (`ready`; otherwise
   * greyed, `why` its tooltip). Set only when it changes.
   */
  setRoyalShed(label: string, ready: boolean, why = ""): void {
    const b = this.toShedBtn;
    const key = `${label}|${ready}|${why}`;
    if (b.dataset.key === key) return;
    b.dataset.key = key;
    b.hidden = label === "";
    b.textContent = label;
    b.classList.toggle("refused", !ready);
    b.setAttribute("aria-disabled", String(!ready));
    b.title = why || "Park the Royal Train in its shed: off the track and its line till you bring it out";
  }

  /** The Royal shed's row on its piece card: Bring out (`label`, `ready`), or hidden (`label` ""). */
  showShedRow(label: string, ready: boolean, onTap: () => void): void {
    this.bringOutBtn.hidden = label === "";
    this.bringOutBtn.textContent = label;
    this.bringOutBtn.classList.toggle("refused", !ready);
    this.bringOutBtn.setAttribute("aria-disabled", String(!ready));
    this.bringOutTap = ready ? onTap : null;
  }

  setOverhaul(label: string, ready: boolean, why = ""): void {
    const b = this.overhaulBtn;
    const key = `${label}|${ready}|${why}`;
    if (b.dataset.key === key) return;
    b.dataset.key = key;
    b.hidden = label === "";
    b.textContent = label;
    b.classList.toggle("refused", !ready);
    b.setAttribute("aria-disabled", String(!ready));
    b.title = why || "Overhaul this engine at the engine shed: it stands in the works for a while, then runs better";
  }

  /** Waiting under the crane for a full load (`Economy.waitingToFill`): Leave now shows. */
  setLeaveNow(on: boolean): void {
    if (on === !this.leaveNowBtn.hidden) return;
    this.leaveNowBtn.hidden = !on;
  }

  /**
   * Why the open card's Swap ends, Decouple and Engine would be refused now ("" for none): greyed with that as the
   * tooltip. Main sets it as the train starts and stops (set only on change). `swap` and `engine` are the engine card's.
   */
  setCardRefusals(swap: string, decouple: string, engine = ""): void {
    setRefused(this.swapBtn, swap, SWAP_TITLE);
    setRefused(this.engineSwapBtn, engine, ENGINE_SWAP_TITLE);
    setRefused(this.engineDecoupleBtn, decouple, ENGINE_DECOUPLE_TITLE);
    setRefused(this.carDecoupleBtn, decouple, CAR_DECOUPLE_TITLE);
  }

  private drawEngine(): void {
    const moving = this.engineLever !== 0;
    const now = moving && this.goNow;
    this.goBtn.classList.toggle("stop", moving && !now);
    // Go goes the way the arrow beside it shows (no triangle of its own pointing elsewhere).
    this.goBtn.innerHTML = now ? "Go now" : moving ? `<span class="go-icon">■</span>Stop` : "Go";
    this.goBtn.title = now ? "Go now, without waiting to space out" : moving ? "Stop" : "Go";
    // The arrow's angle depends on the way chosen: redrawn on the next view update.
    this.shownAngle = NaN;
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

  get engineCardOpen(): boolean {
    return !this.engineCard.hidden;
  }

  /** The train summary on the engine card ("" hides it); set only when it changes (see main's `showSummary`). */
  setEngineSummary(about: string, load: string): void {
    this.engineSummary.hidden = !about && !load;
    if (this.summaryAbout.textContent !== about) this.summaryAbout.textContent = about;
    if (this.summaryLoad.textContent !== load) this.summaryLoad.textContent = load;
    this.summaryLoad.hidden = !load;
    this.engineLoad.hidden = this.engineSummary.hidden && this.emptyTrainBtn.hidden;
  }

  /** Delete cargo asking ("Delete cargo? Tap again"), and the timer that stops it asking. */
  private emptyAsk = 0;
  /**
   * Delete cargo (the engine card): the first tap asks, a second while it asks throws the goods away (`act`). As New game
   * and the line's Forget ask: the goods are gone, and there's no undo for them.
   */
  private askEmpty(act: () => void): void {
    const b = this.emptyTrainBtn;
    if (!b.classList.contains("asking")) {
      b.classList.add("asking");
      b.textContent = "Delete cargo? Tap again";
      window.clearTimeout(this.emptyAsk);
      this.emptyAsk = window.setTimeout(() => this.stopEmptyAsk(), ASK_MS);
      return;
    }
    this.stopEmptyAsk();
    act();
  }

  private stopEmptyAsk(): void {
    window.clearTimeout(this.emptyAsk);
    const b = this.emptyTrainBtn;
    if (!b.classList.contains("asking")) return;
    b.classList.remove("asking");
    b.textContent = EMPTY_TRAIN_LABEL;
  }

  /**
   * Empty (the wagon card) and Delete cargo (the engine card): shown while there are goods to tip out, greyed with `why`
   * ("Stop the train first") while they'd be refused, "" for not. Main sets it only when that changes.
   */
  setEmpty(car: { shown: boolean; why: string }, train: { shown: boolean; why: string }): void {
    if (this.emptyCarBtn.hidden === car.shown) this.emptyCarBtn.hidden = !car.shown;
    if (this.emptyTrainBtn.hidden === train.shown) this.emptyTrainBtn.hidden = !train.shown;
    // (Asking stops when there's nothing left to throw away, or it would be refused now: the train set off.)
    if (!train.shown || train.why) this.stopEmptyAsk();
    this.engineLoad.hidden = this.engineSummary.hidden && this.emptyTrainBtn.hidden;
    setRefused(this.emptyCarBtn, car.why, EMPTY_CAR_TITLE);
    setRefused(this.emptyTrainBtn, train.why, EMPTY_TRAIN_TITLE);
  }

  /** What the open wagon carries ("" hides it). */
  setCarLoad(text: string): void {
    this.carLoad.hidden = !text;
    if (this.carLoad.textContent !== text) this.carLoad.textContent = text;
  }

  /**
   * The open wagon's goods (null hides them): on or off for each it can carry, "Carries nothing (all switched off)"
   * when none is on, and (`same`: its train has other wagons like it) a button to set them all the same. Drawn again
   * only when it changes.
   */
  setCarGoods(view: { rows: { kind: CargoKind; on: boolean }[]; same: boolean } | null): void {
    const key = view ? JSON.stringify(view) : "";
    if (key === this.carGoodsShown) return;
    this.carGoodsShown = key;
    this.carGoods.hidden = !view;
    if (!view) {
      this.carGoods.innerHTML = "";
      return;
    }
    const rows = storeHtml({ wagon: true, others: null, addable: [], rows: view.rows.map((r) => ({ kind: r.kind, count: 0, cap: 0, mode: r.on ? "both" : "off", listed: true })) }, false);
    const none = view.rows.every((r) => !r.on) ? `<div class="car-goods-none">${WAGON_NONE}</div>` : "";
    const same = view.same ? `<button class="chip text car-goods-same" data-same>${WAGON_SAME}</button>` : "";
    this.carGoods.innerHTML = rows + none + same;
    this.onCardResize?.();
  }

  get carCardOpen(): boolean {
    return !this.carCard.hidden;
  }

  showCarCard(): void {
    this.hideCards();
    this.carCard.hidden = false;
    this.root.classList.add("card-open");
  }

  /** The card for a selected track piece, or (with a title, and no Flip) a prop, or (no Rotate either) scenery. */
  showPieceCard(flippable: boolean, title = "Track piece", canFlip = true, canRotate = true, canGroup = false, detail = ""): void {
    this.hideCards();
    this.pieceCard.hidden = false;
    this.root.classList.add("card-open");
    setStatedTitle(this.pieceTitle, title);
    this.pieceDetail.textContent = detail;
    this.pieceDetail.hidden = detail === "";
    this.bringOutBtn.hidden = true;
    this.pieceDetail.classList.remove("warn");
    this.flipBtn.hidden = !canFlip;
    this.rotateBtn.hidden = !canRotate;
    this.flipBtn.disabled = !flippable;
    if (this.rotateBtn.parentElement !== this.pieceRow) this.pieceRow.append(this.rotateBtn, this.flipBtn, this.deleteBtn);
    this.pieceRow.hidden = false;
    this.rotateBtn.textContent = "Rotate";
    this.rotateBtn.disabled = false;
    this.deleteBtn.disabled = false;
    this.deleteBtn.textContent = "Delete";
    this.deleteBtn.title = "Remove this piece (Del)";
    this.selectMoreBtn.hidden = !canGroup;
    this.groupHint.hidden = true;
    this.groupRow.hidden = true;
    this.leverList.hidden = true;
    this.reachList.hidden = true;
    this.haltRow.hidden = true;
    this.signalModes.hidden = true;
    this.signalLearn.hidden = true;
    this.pieceCard.classList.remove("group");
  }

  /**
   * On the open piece card, an extra stop's (Game mode's halts): its detail said as a warning when it serves no town
   * (`none`), a line of help (`help`, or none), and a chip for each other town it could serve (`others`); a tap calls
   * `onPick` with its index. Built on the tap and after a pick, never per frame.
   */
  showHaltCard(none: boolean, help: string, others: readonly { label: string; title: string }[], onPick: (i: number) => void): void {
    this.pieceDetail.classList.toggle("warn", none);
    const rows: HTMLElement[] = [];
    if (help) rows.push(el("div", "card-hint halt-help", help));
    for (const [i, o] of others.entries()) rows.push(button(o.label, o.title, () => onPick(i), "chip text halt-town"));
    this.haltRow.replaceChildren(...rows);
    this.haltRow.hidden = rows.length === 0;
  }

  /**
   * On the open piece card (a signal box or lever frame's): the points and signals near it, each a chip saying which
   * way it's set; a tap throws it (`onThrow` with its index). An empty list says there are none near.
   */
  /** The open piece card's title, changed in place (a signal's: what it shows now, as its aspect changes). */
  setPieceTitle(title: string): void {
    if (this.pieceTitle.textContent !== title) setStatedTitle(this.pieceTitle, title);
  }

  /** The open piece card's detail line said as a warning (`warn-ink`: a signal too short to wait at). */
  setPieceDetailWarn(warn: boolean): void {
    this.pieceDetail.classList.toggle("warn", warn);
  }

  /** The open piece card's delete button said otherwise (a signal's: "Remove signals"); `showPieceCard` sets it back. */
  setDeleteLabel(label: string, title: string): void {
    this.deleteBtn.textContent = label;
    this.deleteBtn.title = title;
  }

  /**
   * On a signal's card: its modes, each a chip (`modes`, the one `on` pressed); a tap on another calls `onPick` with its
   * index. Built when the card is shown or changes, never per frame.
   */
  showSignalModes(modes: readonly { label: string; title: string; lamps: readonly ("red" | "green")[] }[], on: number, onPick: (i: number) => void): void {
    this.signalModes.replaceChildren(
      ...modes.map((m, i) => {
        const b = button("", m.title, () => {
          if (i !== on) onPick(i);
        }, `chip text signal-mode${i === on ? " active" : ""}`);
        // (Its lamps as the signal shows them: round lights drawn in CSS, not emoji the font hasn't got.)
        const lamps = el("span", "signal-mode-lamps");
        lamps.append(...m.lamps.map((c) => el("span", `signal-lamp ${c}`)));
        b.append(lamps, el("span", "signal-mode-name", m.label));
        b.setAttribute("aria-pressed", String(i === on));
        // (Said by its name, as it reads, its description after: WCAG 2.5.3.)
        b.setAttribute("aria-label", m.label);
        b.setAttribute("aria-description", m.title);
        b.dataset.mode = String(i);
        return b;
      }),
    );
    this.signalModes.hidden = false;
    this.signalLearn.hidden = false;
  }

  showLevers(levers: readonly { label: string; title: string }[], onThrow: (i: number) => void): void {
    this.leverList.replaceChildren(
      ...(levers.length === 0 ? [el("div", "card-hint", "No points or signals near: put it by a junction")] : levers.map((l, i) => button(l.label, l.title, () => onThrow(i), "chip text lever-chip"))),
    );
    this.leverList.hidden = false;
  }

  /**
   * On a signal box's card, with the Telegraph: the trains in its reach (`trains`, nearest first), each a row with its
   * name and Call home (`onCall` with its index); `called` marks those already on their way. Built on the tap and after
   * each call, never per frame. An empty list says none are near.
   */
  showReachTrains(trains: readonly { name: string; called: boolean }[], onCall: (i: number) => void): void {
    const head = el("div", "reach-head", `🔔 Trains in reach (${trains.length})`);
    const rows =
      trains.length === 0
        ? [el("div", "card-hint", "No trains near: wire telegraph poles along the line to see further")]
        : trains.map((t, i) => {
            const row = el("div", "reach-row");
            const call = button(t.called ? "Coming home" : "Call home", `Call ${t.name} home`, () => onCall(i), "chip text reach-call");
            call.disabled = t.called;
            row.append(el("span", "reach-name", `🚂 ${t.name}`), call);
            return row;
          });
    this.reachList.replaceChildren(head, ...rows);
    this.reachList.hidden = false;
  }

  /** The card while picking several pieces: how many, what a tap and a drag do, and what can be done to them all. */
  showGroupCard(count: number, canAddJoined: boolean): void {
    if (this.pieceCard.hidden || !this.pieceCard.classList.contains("group")) {
      this.hideCards();
      this.pieceCard.hidden = false;
      this.root.classList.add("card-open");
      this.pieceCard.classList.add("group");
      this.root.classList.add("picking");
    }
    this.pieceDetail.hidden = true;
    this.pieceTitle.textContent = count === 1 ? "1 piece picked" : `${count} pieces picked`;
    this.groupHint.textContent = count === 0 ? "Tap track to pick it" : "Tap track to pick more · drag to move together";
    // One row: what to do to them all, then Done.
    if (this.rotateBtn.parentElement !== this.groupRow) this.groupRow.insertBefore(this.rotateBtn, this.doneBtn);
    this.groupRow.insertBefore(this.deleteBtn, this.doneBtn);
    this.pieceRow.hidden = true;
    this.groupHint.hidden = false;
    this.groupRow.hidden = false;
    this.flipBtn.hidden = true;
    this.rotateBtn.hidden = false;
    this.rotateBtn.textContent = "Turn";
    this.rotateBtn.disabled = count === 0;
    this.deleteBtn.disabled = count === 0;
    this.deleteBtn.title = "Remove these pieces (Del)";
    this.joinedBtn.disabled = !canAddJoined;
    this.selectMoreBtn.hidden = true;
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
      button("☁ Cloud save", "Keep your railway online, or load it with a code", () => {
        this.menu.hidden = true;
        onTap();
      }, "menu-item"),
    );
  }

  /** Offer "Report a bug or give feedback" in the menu, by Copy map (the build has somewhere to send it). */
  addFeedbackItem(onTap: () => void): void {
    this.copyMapItem.before(
      button("Report a bug or give feedback", "Tell us what went wrong, or what you'd like, with your map and a picture", () => {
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
    const label = () => `Crash reports: ${on() ? "on" : "off"}`;
    const item = button(label(), "If the game crashes, send us the error, your browser and screen size: never your map or save", () => {
      toggle();
      item.textContent = label();
    }, "menu-item crash-item");
    this.copyMapItem.after(item);
  }

  /** Offer "Help improve Woodrail" in the menu (the build can send play stats: see stats/stats.ts). */
  addStatsItem(onTap: () => void): void {
    this.linesItem.after(
      button("💛 Help improve Woodrail", "Share anonymous play stats, or stop sharing them", () => {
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
    this.reportNote.placeholder = "What were you trying to do, and what went wrong?";
    this.reportNote.className = "report-note";
    const status = el("div", "report-status");
    const send = button("Send", "Send the report", async () => {
      send.disabled = true;
      status.textContent = "Sending…";
      try {
        await this.handlers.sendReport(this.reportNote.value.trim());
        c.hidden = true;
        this.reportNote.value = "";
        this.toast("Sent to Claude, with a picture of this view");
      } catch (e) {
        status.textContent = `Couldn't send: ${(e as { code?: string; message?: string }).code ?? (e as Error).message ?? e}`;
      } finally {
        send.disabled = false;
      }
    }, "chip text");
    const cancel = button("Cancel", "Close", () => {
      c.hidden = true;
    }, "chip text");
    const row = el("div", "card-row");
    row.append(cancel, send);
    c.append(el("div", "card-title", "Send to Claude"), this.reportNote, status, row);
    this.root.appendChild(c);
  }

  private openReport(): void {
    this.reportCard.querySelector(".report-status")!.textContent = "The picture is taken as you send, so the view stays as it is now.";
    this.reportCard.hidden = false;
    this.reportNote.focus();
  }

  /** The open tab holds models (its Turn turns the next model, not the next piece). */
  propsTab = false;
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
    this.tray.style.setProperty("--tray-turn", `${this.trayArrowDeg}deg`);
  }

  /** The open industry card's wiki page (`wiki-link.ts`), or null: none for it. */
  setDepotWiki(url: string | null): void {
    this.depotWiki.hidden = !url;
    if (url) this.depotWiki.href = url;
    this.depotWiki.setAttribute("aria-label", "This industry on the Woodrail wiki");
  }

  /** The open depot card's yard machines, a line each ("🏗 Coal chute: coal and ore 2× as fast"); none hides it. */
  setDepotMachines(lines: readonly string[]): void {
    const key = lines.join("\u0001");
    if (key === this.depotMachinesKey) return;
    this.depotMachinesKey = key;
    this.depotMachines.replaceChildren(
      ...lines.map((l) => {
        const e = el("div", "machine-line");
        e.textContent = `🏗 ${l}`;
        return e;
      }),
    );
    this.depotMachines.hidden = lines.length === 0;
  }

  /** A place's card: its name, and (where the name doesn't say) what kind of place it is under it. */
  showDepotCard(title: string, kind = ""): void {
    this.hideCards();
    this.depotTitle.textContent = title;
    this.depotKind.textContent = kind;
    this.depotKind.hidden = kind === "";
    this.depotLineBtn.hidden = true;
    this.depotExtra.hidden = true;
    this.depotExtra.innerHTML = "";
    this.depotYard.hidden = true;
    this.depotYard.innerHTML = "";
    this.setDepotChain(null);
    this.setStore(null);
    this.storeAdding = false;
    // (Back to a depot's own: a town's ledger, once drawn here, marks it.)
    this.depotExtra.className = "depot-extra";
    this.depotRoutes.hidden = true;
    this.depotRoutes.innerHTML = "";
    this.depotPower.hidden = true;
    this.depotPower.innerHTML = "";
    this.setDepotMachines([]);
    this.depotMachinesFor = null;
    this.depotCard.hidden = false;
    // (A card scrolled on a phone opens at its top again: its title and ✕ in view.)
    this.depotCard.scrollTop = 0;
    this.root.classList.add("card-open");
  }

  /**
   * Refresh the open depot card: one line per pile ("Logs ●●●○○…  5"), and the two switches. `waitFull` is null
   * where it doesn't apply (a depot that gives nothing). `idle`: a school with nothing to research (its line in amber,
   * and a button for the picker).
   */
  updateDepotCard(piles: { label: string; count: number; cap: number; wagon?: string }[], auto: boolean, waitFull: boolean | null, note = "", idle = false, help = "", warn = ""): void {
    // Each good with the wagon that carries it ("🪨 Stone 3/12 · 🚃 Hopper"), kept together on a line; then the note,
    // and (a train standing here with the wrong wagons) what it needs, in amber. Redrawn only when the words change.
    const key = [...piles.map((p) => `${p.label} ${p.count}/${p.cap}|${p.wagon ?? ""}`), note, warn].join("\u0001");
    if (this.depotStockKey !== key) {
      this.depotStockKey = key;
      const parts: Node[] = [];
      const sep = () => parts.push(document.createTextNode("   ·   "));
      for (const p of piles) {
        if (parts.length) sep();
        const good = el("span", "depot-good");
        good.textContent = `${p.label} ${p.count}/${p.cap}`;
        if (p.wagon) {
          const w = el("span", "depot-wagon");
          w.textContent = p.wagon;
          good.append(" ", w);
        }
        parts.push(good);
      }
      if (note) {
        if (parts.length) sep();
        parts.push(document.createTextNode(note));
      }
      if (warn) {
        const n = el("span", "depot-needs");
        n.textContent = warn;
        parts.push(n);
      }
      this.depotStock.replaceChildren(...parts);
    }
    if (this.depotHelp.textContent !== help) this.depotHelp.textContent = help;
    this.depotHelp.hidden = !help;
    this.depotStock.classList.toggle("idle", idle);
    this.depotPickBtn.hidden = !idle;
    setToggle(this.depotAutoBtn, auto);
    this.depotWaitBtn.hidden = waitFull === null;
    setToggle(this.depotWaitBtn, !!waitFull);
    this.depotWaitBtn.disabled = !auto;
    const mode = depotModeText(auto, waitFull);
    if (this.depotModeHint.textContent !== mode) this.depotModeHint.textContent = mode;
    this.depotModeHint.hidden = !mode;
  }

  /** The ☰ Tips item's words. */
  setTips(on: boolean): void {
    this.tipsItem.textContent = on ? "Tips: on" : "Tips: off";
  }

  /** The ☰ Train dispatcher item's words. */
  setDispatcher(on: boolean): void {
    const words = on ? "Train dispatcher (beta): on" : "Train dispatcher (beta): off";
    if (this.dispatcherWords.textContent !== words) this.dispatcherWords.textContent = words;
  }

  /** The ☰ Chain hints item's words. */
  setChainHints(on: boolean): void {
    this.chainItem.textContent = on ? "Chain hints: on" : "Chain hints: off";
  }

  /** What the depot card's chain block last showed (redrawn only when it changes). */
  private chainShown = "";

  /**
   * The depot card's chain block (Sandbox's chain hints), or none (null): how the industry is doing (`state`: its
   * tone colours it), then a row per good in and out, each with a Show button for the place it names (−1: none).
   */
  setDepotChain(chain: { status: string; tone: "working" | "waiting" | "full" | null; rows: readonly { text: string; show: number }[] } | null): void {
    const key = chain ? JSON.stringify(chain) : "";
    if (key === this.chainShown) return;
    this.chainShown = key;
    this.depotChain.innerHTML = "";
    this.depotChain.hidden = !chain || (!chain.status && chain.rows.length === 0);
    if (!chain) return;
    if (chain.status) {
      const st = el("div", `chain-status${chain.tone ? ` ${chain.tone}` : ""}`);
      st.textContent = chain.status;
      st.setAttribute("aria-live", "polite");
      this.depotChain.append(st);
    }
    for (const r of chain.rows) {
      const row = el("div", "chain-row");
      const text = el("span", "chain-text");
      text.textContent = r.text;
      row.append(text);
      if (r.show >= 0) {
        const show = button("Show", `Show on the map: ${r.text}`, () => this.handlers.showPlace?.(r.show), "chip text chain-show");
        show.dataset.depot = String(r.show);
        row.append(show);
      }
      this.depotChain.append(row);
    }
  }

  /**
   * A warehouse's goods on its card (null: hide them): a row per good it lists or holds, its count and a four-way choice
   * (Takes and gives, Takes only, Gives only, Closed); "Any other goods"; and "+ Add a good" with the goods to list.
   * Drawn again only when what it shows changes (cheap to call every frame the card is open).
   */
  setStore(view: StoreView | null): void {
    const key = view ? JSON.stringify(view) + this.storeAdding : "";
    if (key === this.storeShown) return;
    this.storeShown = key;
    this.storeView = view;
    this.depotStore.hidden = !view;
    this.depotStore.innerHTML = view ? storeHtml(view, this.storeAdding) : "";
    if (view) this.onCardResize?.();
  }

  private storeClick(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || !this.storeView) return;
    e.stopPropagation();
    const kind = (b.dataset.kind || null) as CargoKind | null;
    if (b.dataset.mode) {
      if (b.getAttribute("aria-pressed") !== "true") this.handlers.storeMode(kind, b.dataset.mode as StoreMode);
    } else if (b.dataset.add !== undefined) {
      this.storeAdding = !this.storeAdding;
      const v = this.storeView;
      this.storeShown = "";
      this.setStore(v);
    } else if (b.dataset.list) {
      this.storeAdding = false;
      this.handlers.storeMode(b.dataset.list as CargoKind, "both");
    } else if (b.dataset.unlist) this.handlers.storeUnlist(b.dataset.unlist as CargoKind);
    else if (b.dataset.stock && !b.disabled) this.handlers.storeStock(b.dataset.stock as CargoKind, b.dataset.step === "-1" ? -1 : 1);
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

  get depotCardOpen(): boolean {
    return !this.depotCard.hidden;
  }

  /** Called when a card changes size (as it opens, as its rows fill in): the view may make room for what it's for. */
  onCardResize: (() => void) | null = null;
  /** The depot card's Show the line (a metro stop's): main draws its line through the ground. */
  onShowLine: (() => void) | null = null;
  /** A "Learn more" sheet opened (the stats' `explainer:` step). */
  onExplainerShown: ((id: ExplainerId) => void) | null = null;
  readonly depotLineBtn: HTMLButtonElement;

  /** The depot card's Show the line button: shown on a metro stop's card. */
  setDepotLine(shown: boolean): void {
    this.depotLineBtn.hidden = !shown;
  }

  /** Where the open card for one thing (an engine, a car, a piece, a depot) is on screen, or null. */
  openCardRect(): DOMRect | null {
    for (const c of [this.engineCard, this.carCard, this.pieceCard, this.depotCard, this.ruinCard]) {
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
    if (!this.depotCard.hidden) this.onDepotCardClosed?.();
    // A toast waiting for room: once the cards are put away (and any card opening in their place is up), it comes on.
    if (this.toastWaitsForCard) requestAnimationFrame(() => this.flushToasts());
    this.root.classList.remove("card-open");
    this.depotCard.hidden = true;
    this.ruinCard.hidden = true;
    this.engineCard.hidden = true;
    this.carCard.hidden = true;
    this.pieceCard.hidden = true;
    this.pieceCard.classList.remove("group");
    this.root.classList.remove("picking");
  }

  /**
   * The place card: an item's name, what it does and what sets it apart (piece-info's `placeCardInfo`), docked above
   * the tray over the item while it's ready to place (clicked, or a road tapped), so the choice is explained without
   * covering the map's middle. On touch, a tap that makes nothing ready (a train, a piece) shows it a moment instead
   * (`timed`). A locked tile's tap shows its lock note instead (`lockedTap`). `pointer-events: none`: it never takes a drop or a
   * click. Built only when it's shown for a new item (a selection change), never per frame or pointer move.
   */
  private placeCard: { el: HTMLElement | null; key: string | null; timed: boolean; timer: number } = { el: null, key: null, timed: false, timer: 0 };

  /** A tap on a tray item: `run` does what a tap does; then the place card for what it made ready, or a moment's. */
  private tapTrayItem(b: HTMLElement, item: TrayItem, up: PointerEvent, run: () => void): void {
    const key = b.dataset.key ?? null;
    // (Whatever card was up gives way to this tap's.)
    if (this.placeCard.key !== key) this.hidePlaceCard();
    // Locked: its note says how to unlock it, with Show in Research (and nothing is picked up).
    if (this.lockedTap(b, item)) return;
    const before = this.armedKey;
    run();
    if (key && this.armedKey === key && before !== key) this.showPlaceCard(b, item, false);
    else if (up.pointerType === "touch" && before !== key && this.placeCard.key !== key) this.showPlaceCard(b, item, true);
    else this.hidePlaceCard();
  }

  /** How long a place card shown by a tap that made nothing ready stays up (ms). */
  static readonly PLACE_CARD_MS = 3500;

  private showPlaceCard(b: HTMLElement, item: TrayItem, timed: boolean): void {
    const card = this.placeCard;
    clearTimeout(card.timer);
    if (!card.el) {
      card.el = el("div", "place-card");
      card.el.setAttribute("role", "status");
      card.el.hidden = true;
      document.body.appendChild(card.el);
      // Kept over its item when the screen changes (a turn of the phone).
      window.addEventListener("resize", () => {
        if (card.key === null) return;
        const at = this.tray.querySelector<HTMLElement>(`.tray-item[data-key="${CSS.escape(card.key)}"]`);
        if (at) this.placeCardAt(at);
        else this.hidePlaceCard();
      });
    }
    const info = placeCardInfo(item);
    const line = (cls: string, text: string) => {
      const d = el("div", cls);
      d.textContent = text;
      return d;
    };
    const lines: HTMLElement[] = [line("pc-name", info.name), line("pc-what", info.detail), ...info.facts.map((f) => line("pc-fact", f))];
    // What it does in Game mode (a caboose: makes its train a bit faster).
    if (item.kind === "train" && this.trayMode === "game" && item.gameDetail) lines.push(line("pc-fact", item.gameDetail));
    // Learn more, for an item with an explainer (a signal): a short sheet on how it works. Placing goes on after.
    const more = explainerIdFor(item);
    const canFlip = item.kind === "signal" && !!item.oneWay && !!this.handlers.flipSignal;
    if (more || canFlip) {
      const actions = el("div", "pc-actions");
      if (more) {
        const b = el("button", "learn-more pc-learn", "Learn more");
        b.type = "button";
        b.dataset.explainer = more;
        b.setAttribute("aria-label", `Learn more about ${EXPLAINER_TITLES[more].toLowerCase()}`);
        b.addEventListener("pointerdown", (e) => e.stopPropagation());
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          // (Put by while its sheet is open, and back after, over its item, if it's still that item's: placing goes on.
          // A moment's card has its moment again.)
          clearTimeout(card.timer);
          const key = card.key;
          card.el!.hidden = true;
          this.showExplainer(more, () => {
            if (card.key === null || card.key !== key) return;
            const at = this.tray.querySelector<HTMLElement>(`.tray-item[data-key="${CSS.escape(card.key)}"]`);
            if (at) this.placeCardAt(at);
            else this.hidePlaceCard();
            if (card.timed) card.timer = window.setTimeout(() => this.hidePlaceCard(), Hud.PLACE_CARD_MS);
          });
        });
        actions.append(b);
      }
      if (canFlip) {
        const flip = el("button", "chip text pc-flip", "⇄ Flip direction");
        flip.type = "button";
        flip.title = "Flip which way the next one-way signal faces (R)";
        flip.setAttribute("aria-pressed", "false");
        flip.addEventListener("pointerdown", (e) => e.stopPropagation());
        flip.addEventListener("click", (e) => {
          e.stopPropagation();
          const flipped = this.handlers.flipSignal?.() ?? false;
          flip.classList.toggle("on", flipped);
          flip.setAttribute("aria-pressed", String(flipped));
        });
        actions.append(flip);
      }
      lines.push(actions);
    }
    card.el.replaceChildren(...lines);
    this.hideLockNote();
    this.tray.querySelector(".tray-item.has-card")?.classList.remove("has-card");
    b.classList.add("has-card");
    card.key = b.dataset.key ?? null;
    card.timed = timed;
    // (Its details from a hover or long press would sit in the same place, saying less.)
    this.tips.hide();
    this.placeCardAt(b);
    if (timed) card.timer = window.setTimeout(() => this.hidePlaceCard(), Hud.PLACE_CARD_MS);
  }

  /** Dock the place card above the tray, over item `b` (kept on the screen). */
  private placeCardAt(b: HTMLElement): void {
    const c = this.placeCard.el!;
    c.hidden = false;
    const r = b.getBoundingClientRect();
    // Over the tray and anything standing on it (Clear, Turn and Flip), so nothing of the tray is hidden.
    let top = Math.min(r.top, this.tray.getBoundingClientRect().top);
    for (const t of this.tray.querySelectorAll<HTMLElement>(".tray-tools > *")) {
      const box = t.getBoundingClientRect();
      if (box.height > 0 && box.right > 0) top = Math.min(top, box.top);
    }
    const w = c.offsetWidth;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    c.style.left = `${Math.round(x)}px`;
    c.style.bottom = `${Math.round(window.innerHeight - top + 8)}px`;
  }

  /** The place card taken away (placing ended, or its moment is up). */
  hidePlaceCard(): void {
    const card = this.placeCard;
    clearTimeout(card.timer);
    if (card.key === null) return;
    card.key = null;
    card.el!.hidden = true;
    this.tray.querySelector(".tray-item.has-card")?.classList.remove("has-card");
  }

  /** Something from the tray was put down: the item's card has said its piece (the next goes down without it). */
  trayPlaced(): void {
    if (this.placeCard.key !== null && !this.placeCard.timed) this.hidePlaceCard();
  }

  /** Open the "Learn more" sheet for explainer `id` (`onClose` once it's closed). */
  showExplainer(id: ExplainerId, onClose?: () => void): void {
    this.onExplainerShown?.(id);
    this.tips.hide();
    // Closed: a toast put at the sheet's foot (no room above it) goes where it would now, not left over the place card
    // under it (e2e:learn-more: a tap on its Learn more went to the toast).
    const closed = () => {
      this.refitToast();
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
    return this.placeCard.key;
  }

  /** The tray piece readied for placing with taps (`trayKey`), or null. */
  private armedKey: string | null = null;
  private armedCarried = false;

  /** Mark the tray item that's ready (`carried`: clicked, following the mouse, marked apart), or none (null). */
  setArmed(key: string | null, carried = false): void {
    if (key === this.armedKey && carried === this.armedCarried) return;
    // Placing ended (put away, or something else made ready): its card goes too.
    if (this.placeCard.key !== null && key !== this.placeCard.key) this.hidePlaceCard();
    this.armedKey = key;
    this.armedCarried = carried;
    this.tray.querySelectorAll<HTMLElement>(".tray-item[data-key]").forEach((b) => {
      b.classList.toggle("armed", b.dataset.key === key);
      b.classList.toggle("carried", b.dataset.key === key && carried);
    });
  }

  /**
   * Show a message. A celebration stays up long enough to read: messages that come while it's fresh wait their turn
   * (several things often happen at once: a connection, a goal done, a hint). A plain message gives way at once.
   */
  /**
   * Show a message. Toasts come one at a time, each up long enough to read; celebrations go ahead of plain ones
   * waiting, a few wait at most, and the same message isn't queued twice.
   */
  toast(message: string, celebrate = false, ms = 2200, tap?: () => void): void {
    this.queueToast(message, celebrate, ms, this.answering || performance.now() - this.lastButtonAt < TOAST_ANSWER_MS, tap);
  }

  /** Is toast `message` showing, or waiting its turn (not yet gone)? */
  hasToast(message: string): boolean {
    if (this.toastQueue.some((t) => t.message === message)) return true;
    const t = this.toastShowing;
    return !!t && t.message === message && this.toastEl.classList.contains("show") && this.toastEl.textContent === message;
  }

  /** Take toast `message` back, showing or waiting (what it said was undone): the next waiting comes on. */
  withdrawToast(message: string): void {
    const i = this.toastQueue.findIndex((t) => t.message === message);
    if (i >= 0) this.toastQueue.splice(i, 1);
    const t = this.toastShowing;
    if (t && t.message === message && this.toastEl.classList.contains("show") && this.toastEl.textContent === message) {
      this.toastShowing = null;
      this.dismissToast();
    }
  }

  /**
   * Say `message` in place of toast `old` (several goals ticked together become one line): changed where it shows or
   * waits, its time to read starting again; a plain toast if `old` has gone.
   */
  retoast(old: string, message: string, celebrate = false, ms = 2200): void {
    const queued = this.toastQueue.find((t) => t.message === old);
    if (queued) {
      queued.message = message;
      return;
    }
    const t = this.toastShowing;
    if (t && t.message === old && this.toastEl.classList.contains("show") && this.toastEl.textContent === old) {
      note("toast", message);
      t.message = message;
      this.showToast(message, celebrate, ms, t.urgent);
      this.toastShownAt = performance.now();
      this.toastHeldUntil = this.toastShownAt + toastMs(message, celebrate, ms);
      return;
    }
    this.toast(message, celebrate, ms);
  }

  /**
   * `urgent`: it answers what the player just did (a refusal, a button's "can't"): it shows at once, even over an open
   * card. Anything else (a hint, news of the world) waits while an open card leaves it no room (see `placeToast`).
   */
  private queueToast(message: string, celebrate: boolean, ms: number, urgent: boolean, tap?: () => void): void {
    note("toast", message);
    const showing = this.toastHeldUntil > performance.now() && this.toastEl.textContent === message;
    if (showing || this.toastQueue.some((t) => t.message === message)) return;
    const t = { message, celebrate, ms, urgent, ...(tap ? { tap } : {}) };
    if (urgent && !celebrate) {
      // It answers a button just pressed: a plain toast showing (a hint, news) gives way to it now, not after its
      // time to read ("…has 2 tracks now" waited 3.6 s behind the drag hint the depot's tap brought up). One that had
      // only just come on shows again after it; one up long enough to read (`TOAST_SEEN_MS`) just goes.
      const now = performance.now();
      const was = this.toastShowing;
      if (was && !was.celebrate && !was.urgent && this.toastHeldUntil > now && this.toastEl.textContent === was.message) {
        const back = now - this.toastShownAt < TOAST_SEEN_MS ? [was] : [];
        this.toastQueue.splice(0, 0, t, ...back);
        this.toastShowing = null;
        this.toastHeldUntil = 0;
        clearTimeout(this.toastTimer);
        this.toastEl.classList.remove("show");
        while (this.toastQueue.length > TOAST_QUEUE) this.toastQueue.pop();
        this.flushToasts();
        return;
      }
    }
    // (Never ahead of a refusal: that answers what was just done. An answer goes ahead of plain ones waiting.)
    const plain = celebrate || urgent ? this.toastQueue.findIndex((q) => !q.celebrate && !q.urgent) : -1;
    if (plain !== -1) this.toastQueue.splice(plain, 0, t);
    else this.toastQueue.push(t);
    // (Too many waiting: the oldest plain one goes (a hint, news), never an answer to what the player just did while a
    // plain one waits. The oldest non-celebration was dropped before: Leave line's "…is off Red line (Undo puts it
    // back)", at the queue's front behind a goal's celebration, went when the next hint came, and was never shown.)
    while (this.toastQueue.length > TOAST_QUEUE) {
      const plain = this.toastQueue.findIndex((q) => !q.celebrate && !q.urgent);
      const old = plain !== -1 ? plain : this.toastQueue.findIndex((q) => !q.celebrate);
      this.toastQueue.splice(old === -1 ? 0 : old, 1);
    }
    this.flushToasts();
  }

  /** The toast showing goes now, and the next waiting comes on. */
  private dismissToast(): void {
    clearTimeout(this.toastTimer);
    this.toastEl.classList.remove("show");
    this.toastHeldUntil = 0;
    this.heldRefusal = null;
    this.flushToasts();
  }

  private flushToasts(): void {
    clearTimeout(this.toastFlushTimer);
    // Held while the help card or the camera tutorial is up (they'd cover each other); closing it lets them through.
    if (!this.help.hidden || this.coach.shown) return;
    const wait = this.toastHeldUntil - performance.now();
    if (wait > 0) {
      this.toastFlushTimer = window.setTimeout(() => this.flushToasts(), wait);
      return;
    }
    if (this.toastQueue.length === 0) return;
    // The first that may show: one with no room (a card open) waits till the cards close (`hideCards`), and lets one
    // that answers the player go ahead of it.
    const i = this.toastQueue.findIndex((q) => this.placeToast(q.message, q.urgent));
    this.toastWaitsForCard = i === -1;
    if (i === -1) return;
    const [next] = this.toastQueue.splice(i, 1);
    this.showToast(next.message, next.celebrate, next.ms, next.urgent);
    this.toastShowing = next;
    this.toastShownAt = performance.now();
    this.toastHeldUntil = this.toastShownAt + toastMs(next.message, next.celebrate, next.ms);
    if (this.toastQueue.length > 0) this.flushToasts();
  }

  /**
   * A card changed size under the toast showing: move it clear, or, with no room left, put it back to wait for the
   * cards to close if it had only just come on; one up long enough to read (`TOAST_SEEN_MS`) just goes, so it isn't
   * shown twice.
   */
  private refitToast(): void {
    const t = this.toastShowing;
    if (!t || !this.toastEl.classList.contains("show") || this.toastEl.textContent !== t.message) return;
    if (this.placeToast(t.message, t.urgent)) return;
    clearTimeout(this.toastTimer);
    this.toastEl.classList.remove("show");
    this.toastShowing = null;
    this.toastHeldUntil = 0;
    if (performance.now() - this.toastShownAt >= TOAST_SEEN_MS) {
      this.flushToasts();
      return;
    }
    this.toastQueue.unshift(t);
    this.toastWaitsForCard = true;
  }

  /** The refusal showing while a held piece is over where it can't go (kept up until it can, or it's put down). */
  private heldRefusal: string | null = null;

  /**
   * Why the piece in hand can't go where it is (null: it can now). Stays on screen as long as that's so, rather than
   * flashing by; once it can go, it goes after a short while (it may still be being read).
   */
  setRefusal(message: string | null): void {
    if (message === this.heldRefusal) return;
    this.heldRefusal = message;
    if (message) {
      this.toastQueue.length = 0;
      this.toastShowing = null;
      this.showToast(message, false, 600000, true);
      this.toastHeldUntil = performance.now() + toastMs(message, false);
    } else if (this.toastEl.classList.contains("show")) {
      clearTimeout(this.toastTimer);
      // (Quickly: the piece in hand now shows it can go, so the old reason reads as stale if it lingers.)
      this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("show"), 400);
      // It no longer holds the toast: what comes next (the drop's "Joined", a hint) may show at once.
      this.toastHeldUntil = 0;
    }
  }

  /**
   * A refusal when something's put down where it can't go: up long enough to read (`toastMs`, as every toast). It
   * answers what was just done, so it goes first, never waiting behind another toast (the "Made a switch" of the same
   * drop). One that had only just come on (or a celebration) shows again after it.
   */
  refuse(message: string): void {
    this.heldRefusal = null;
    note("toast", message);
    const now = performance.now();
    const ms = 2200;
    const up = this.toastEl.classList.contains("show") && this.toastEl.textContent === message;
    if (up) {
      // Already showing (it was the held refusal): it stays up long enough to read from now.
      this.toastQueue.splice(0, this.toastQueue.length, ...this.toastQueue.filter((q) => q.message !== message));
      clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("show"), toastMs(message, false, ms));
      this.toastShowing = { message, celebrate: false, ms, urgent: true };
      this.toastShownAt = now;
      this.toastHeldUntil = now + toastMs(message, false, ms);
      return;
    }
    const queue = this.toastQueue.filter((q) => q.message !== message);
    const was = this.toastShowing;
    if (was && this.toastHeldUntil > now && this.toastEl.textContent === was.message && (was.celebrate || now - this.toastShownAt < REFUSAL_BUMP_MS)) queue.unshift(was);
    this.toastQueue.splice(0, this.toastQueue.length, { message, celebrate: false, ms, urgent: true }, ...queue.slice(0, TOAST_QUEUE));
    this.toastShowing = null;
    this.toastHeldUntil = 0;
    this.flushToasts();
  }

  private showToast(message: string, celebrate: boolean, ms: number, urgent = false): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.toggle("celebrate", celebrate);
    this.toastEl.classList.remove("show");
    this.placeToast(message, urgent);
    // Restart the slide-in even when a toast is already showing.
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("show"), toastMs(message, celebrate, ms));
  }

  /**
   * Put the toast (with `message`) clear of what's pinned under the top bar (the goals; the picking card): below it if
   * they'd overlap (on a phone they always do). Clear of an open card too: beside it if there's room (a phone on its
   * side), else just above it. False if a card leaves it no room (it'd cover the card's top rows). Measured when a toast
   * shows, not per frame.
   */
  private placeToast(message: string, urgent = false): boolean {
    if (!this.fitToast(message, urgent)) return false;
    // Wherever it went, clear of the tray (QA, 667x375: a three-line toast beside a docked card reached 2 px into it).
    const t = this.toastEl;
    const floor = this.toastFloor();
    if (t.offsetTop + t.offsetHeight > floor) t.style.top = `${Math.max(this.toastAbove, Math.round(floor - t.offsetHeight))}px`;
    return true;
  }

  /** How high the tray's clamp may lift the toast: clear of the goals it was put under (see `fitToast`). */
  private toastAbove = 8;

  /**
   * In the room left of a docked card (`card`), down to `floor`: the highest place clear of what's pinned under the
   * top bar (the goals: below them or beside them), at the width it has there, else narrower a step at a time down to
   * 200 px (more lines). False if none: it's left as it was. A few layouts, as it shows.
   */
  private besideNarrower(card: DOMRect, floor: number): boolean {
    const t = this.toastEl;
    const was = [t.style.left, t.style.top, t.style.maxWidth];
    const pinned = [...this.root.querySelectorAll<HTMLElement>(".goals, .piece-card.group")]
      .filter((p) => !p.hidden && p.offsetParent !== null && getComputedStyle(p).visibility !== "hidden")
      .map((p) => p.getBoundingClientRect())
      .filter((q) => q.width > 0)
      // (8 px kept from them, as under them: `clearSpot` keeps 4 of its own.)
      .map((q) => ({ left: q.left - 4, top: q.top - 4, right: q.right + 4, bottom: q.bottom + 4 }));
    t.style.top = t.style.left = "";
    const area = { left: 0, right: card.left - 8, top: t.offsetTop, bottom: floor };
    const widest = Math.round(card.left - 24);
    const widths: number[] = [];
    for (let w = widest; w > 200 && widths.length < 6; w *= 0.85) widths.push(Math.round(w));
    widths.push(200);
    for (const width of widths) {
      t.style.maxWidth = `${width}px`;
      const spot = clearSpot(pinned, t.offsetWidth, t.offsetHeight, area);
      if (spot) {
        t.style.left = `${spot.x}px`;
        t.style.top = `${spot.top}px`;
        this.toastAbove = spot.top;
        return true;
      }
    }
    [t.style.left, t.style.top, t.style.maxWidth] = was;
    return false;
  }

  /**
   * How low the toast as laid out may reach: clear of the tray by 6 px (or of the screen's foot), less what its tilt
   * takes. One rule, for beside a card as anywhere (QA: beside a card wanted 10 px, the clamp 6, so a toast between
   * the two went over the engine card's Go). By layout, not its box: the toast slides in, its box a little higher till
   * it's shown; shown, it's tilted 0.8°, a corner that much lower (QA: a wide one cleared the tray by 1-2 px).
   */
  private toastFloor(): number {
    const t = this.toastEl;
    const tilt = Math.ceil((t.offsetWidth * Math.sin((0.8 * Math.PI) / 180)) / 2);
    const tray = this.tray.getBoundingClientRect();
    const out = tray.height > 0 && getComputedStyle(this.tray).visibility !== "hidden";
    return (out ? tray.top - 6 : window.innerHeight - 8) - tilt;
  }

  /**
   * The toast over a docked card (`card`, at `box`; `below`: the foot of the goals, 0 if none): under the goals at its
   * own width if that covers none of the card's controls; else as wide as the card, over its title or text, on the
   * first rows that keep its controls clear; else where it covers fewest, its main button (Go) counting most (QA: a
   * toast over the engine card hid Go). Measured when it shows: a few layouts.
   */
  private overCard(card: HTMLElement, box: DOMRect, below: number): void {
    const t = this.toastEl;
    const controls = [...card.querySelectorAll<HTMLElement>("button, input, select, .chip, [role=switch]")]
      .filter((c) => c.offsetParent !== null)
      .map((c) => ({ q: c.getBoundingClientRect(), main: c.classList.contains("primary") || c.classList.contains("go") }));
    // (By layout, not its box, which is higher while it slides in: its middle across is `offsetLeft`, as it's centred.)
    const cost = () => {
      const l = t.offsetLeft - t.offsetWidth / 2;
      const r = l + t.offsetWidth;
      const top = t.offsetTop;
      const bottom = top + t.offsetHeight;
      let n = 0;
      for (const { q, main } of controls) if (q.right > l && q.left < r && q.bottom > top && q.top < bottom) n += main ? 10 : 1;
      return n;
    };
    const floor = this.toastFloor();
    // Under the goals, at its own width.
    t.style.top = t.style.left = t.style.maxWidth = "";
    if (below > 0) t.style.top = `${Math.round(below + 22)}px`;
    let best = { cost: cost(), left: "", maxWidth: "", top: t.style.top };
    if (best.cost === 0) return;
    // Over the card, as wide as it: from its top, then under each of its controls.
    t.style.left = `${Math.round((box.left + box.right) / 2)}px`;
    t.style.maxWidth = `${Math.round(box.width - 16)}px`;
    const h = t.offsetHeight;
    const tops = [box.top + 4, ...controls.map(({ q }) => q.bottom + 4)].filter((y) => y + h <= floor).sort((a, b) => a - b);
    for (const y of tops) {
      t.style.top = `${Math.round(y)}px`;
      const c = cost();
      if (c < best.cost) best = { cost: c, left: t.style.left, maxWidth: t.style.maxWidth, top: t.style.top };
      if (c === 0) break;
    }
    t.style.left = best.left;
    t.style.maxWidth = best.maxWidth;
    t.style.top = best.top;
  }

  /** Where a toast goes (see `placeToast`): false if there's no room for it now. */
  private fitToast(message: string, urgent: boolean): boolean {
    const t = this.toastEl;
    t.textContent = message;
    t.style.top = t.style.left = t.style.maxWidth = "";
    this.toastAbove = 8;
    let r = t.getBoundingClientRect();
    const cardEls = [...this.root.querySelectorAll<HTMLElement>(".card")].filter((c) => !c.hidden && c.offsetParent !== null && !c.classList.contains("group"));
    const cards = cardEls.map((c) => c.getBoundingClientRect());
    const over = (q: DOMRect) => !(q.right < r.left || q.left > r.right || q.bottom < r.top || q.top > r.bottom);
    // Beside a card (on a phone on its side, cards dock at the right, under the top bar): in the room to its left.
    const beside = cards.find((q) => over(q) && q.left >= 200);
    if (beside) {
      t.style.left = `${Math.round(beside.left / 2)}px`;
      t.style.maxWidth = `${Math.round(beside.left - 24)}px`;
      r = t.getBoundingClientRect();
    }
    // Below what's pinned under the top bar where it would be.
    const underPinned = () => {
      let below = 0;
      for (const p of this.root.querySelectorAll<HTMLElement>(".goals, .piece-card.group")) {
        // (Put away by the map or the board, the goals keep their box: QA, the toast went under them, over the map's labels.)
        if (p.hidden || p.offsetParent === null || getComputedStyle(p).visibility === "hidden") continue;
        const q = p.getBoundingClientRect();
        if (q.width === 0 || q.right < r.left || q.left > r.right || q.bottom < r.top) continue;
        below = Math.max(below, q.bottom);
      }
      if (below > 0) {
        t.style.top = `${Math.round(below + 22)}px`;
        r = t.getBoundingClientRect();
      }
      // (The tray's clamp never lifts it back into them: QA, a toast over a docked card went up into the goals pill.)
      this.toastAbove = below > 0 ? below + 8 : 8;
      return below;
    };
    const below = underPinned();
    if (beside) {
      const floor = this.toastFloor();
      if (t.offsetTop + t.offsetHeight <= floor) return true;
      // Short of room down to the tray: nearer the goals, down to 8 px under them (QA, 740x360: two lines missed by a
      // pixel and went over the engine card's Go).
      if (below > 0 && floor - t.offsetHeight >= below + 8) {
        t.style.top = `${Math.round(floor - t.offsetHeight)}px`;
        return true;
      }
      // Narrower, more lines, anywhere in the room left of the card clear of the goals (beside them too), down to
      // 200 px (QA: three lines at 740x360 went over the card's Go).
      if (this.besideNarrower(beside, floor)) return true;
      // Nowhere there (QA, 667 wide: six lines, pushed up off the tray over the goals and the date): over the card
      // instead, where it covers none of its controls if it can (see `overCard`).
      this.overCard(cardEls[cards.indexOf(beside)], beside, below);
      return true;
    }
    if (this.root.classList.contains("map-open")) {
      this.fitToastOnMap();
      return true;
    }
    // Over a card (a tall one, on a phone held upright): just above its top edge if it fits there, else no room.
    const card = cards.find(over);
    if (!card) return true;
    const h = t.offsetHeight;
    if (card.top - t.offsetTop >= h + 8) {
      t.style.top = `${Math.round(card.top - h - 8)}px`;
      return true;
    }
    // No room above it: a toast that answers the player (urgent) shows now all the same, at the card's foot, just
    // above the tray (QA: over its top it hid the card's ✕ and title); any other waits for the card to close.
    if (!urgent) return false;
    t.style.top = `${Math.round(card.bottom - h - 10)}px`;
    return true;
  }

  /**
   * The map open: the toast clear of its labels and badges (QA: it covered the top ones), between the top bar and the
   * map's bar. The highest clear place, in the middle or at a side; else made narrower (more lines) and tried again;
   * else wherever it hides least, never a badge if a label will do (see `leastCovered`). Measured as it shows (and again
   * once the view settles: `mapSettled`), a few layouts, nothing per frame.
   */
  private fitToastOnMap(): void {
    const t = this.toastEl;
    const labels: Label[] = [...this.root.querySelectorAll<HTMLElement>(".map-marker:not(.off)")].map((m) => {
      const q = m.getBoundingClientRect();
      return { left: q.left, top: q.top, right: q.right, bottom: q.bottom, badge: m.classList.contains("kind-ruin") };
    });
    const bar = this.root.querySelector<HTMLElement>(".map-bar")?.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const top = t.offsetTop;
    const bottom = bar && bar.height > 0 ? bar.top - 12 : window.innerHeight - 12;
    const natural = t.offsetWidth;
    // (Narrower a step at a time, more lines each, down to a readable 220 px: a gap between labels is found at most a
    // step's width short. Each is one layout.)
    const widths = [0];
    for (let w = natural * 0.85; w > 220 && widths.length < 7; w *= 0.85) widths.push(Math.round(w));
    if (natural > 220) widths.push(220);
    // Clear of the labels through its slide in too (it starts `TOAST_SLIDE` px higher), if there's room for that at any
    // width; else clear once it's in (QA: reserving the slide, a toast fell back to covering a label by 10 px when it
    // fitted clear without).
    for (const slide of [TOAST_SLIDE, 0]) {
      const area = { left: 0, right: vw, top: top - slide, bottom };
      for (const width of widths) {
        t.style.maxWidth = width ? `${width}px` : "";
        const spot = clearSpot(labels, t.offsetWidth, t.offsetHeight + slide, area);
        if (spot) {
          t.style.left = `${spot.x}px`;
          t.style.top = `${spot.top + slide}px`;
          return;
        }
      }
    }
    // Nowhere clear: where it hides least (see `leastCovered`), once it's in.
    let fallback: { width: number; spot: Spot; cost: number } | null = null;
    for (const width of widths) {
      t.style.maxWidth = width ? `${width}px` : "";
      const least = leastCovered(labels, t.offsetWidth, t.offsetHeight, { left: 0, right: vw, top, bottom });
      if (!fallback || least.cost < fallback.cost) fallback = { width, spot: least, cost: least.cost };
    }
    if (!fallback) return;
    t.style.maxWidth = fallback.width ? `${fallback.width}px` : "";
    t.style.left = `${fallback.spot.x}px`;
    t.style.top = `${fallback.spot.top}px`;
  }

  /** The map's view has settled (its glide done): a toast up goes where it's clear of the labels where they are now. */
  mapSettled(): void {
    this.refitToast();
  }

  /** Is the screen point over the tray (dropping there cancels / deletes)? */
  isOverTray(x: number, y: number): boolean {
    const r = this.tray.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
}

/**
 * The line under a depot card's toggles saying what they do now (playthrough: "Wait for a full load" went unexplained
 * as you got going). Only where the card has both toggles (an industry that gives goods).
 */
export function depotModeText(auto: boolean, waitFull: boolean | null): string {
  if (waitFull === null) return "";
  if (!auto) return "Trains run straight through; move cargo by hand.";
  return waitFull ? "Trains wait under the crane till every wagon is full." : "Trains take what's ready and go on.";
}

/**
 * A card's title that says a state after a " · " ("Signal · red: a train is on the line ahead"): the name stays the
 * title, one line, and the state goes on its own line under it in body type (docs/agents/card-system.md: a title never
 * wraps into a paragraph). The text is kept whole (the " · " hidden, not dropped), so the title reads as before.
 */
export function setStatedTitle(el: HTMLElement, title: string): void {
  const at = title.indexOf(" · ");
  if (at < 0) {
    el.textContent = title;
    return;
  }
  const main = document.createElement("span");
  main.className = "title-main";
  main.textContent = title.slice(0, at);
  const sep = document.createElement("span");
  sep.className = "title-sep";
  sep.textContent = " · ";
  const state = document.createElement("span");
  state.className = "title-state";
  state.textContent = title.slice(at + 3);
  el.replaceChildren(main, sep, state);
}

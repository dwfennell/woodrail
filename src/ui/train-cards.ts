import { msg, type Msg, say, tr } from "../i18n";
import type { CargoKind } from "../economy";
import { WAGON_NONE, WAGON_SAME } from "../game/warehouse-text";
import { MAX_ENGINE_NAME } from "../sim/engine-names";
import type { HudHandlers } from "./hud";
import { button, el } from "./hud-dom";
import { storeHtml } from "./store-rows";

/** How long Delete cargo asks, waiting for the second tap (ms). */
const ASK_MS = 4000;

const SWAP_TITLE = msg("Move the engine to the other end of its train");
const ENGINE_DECOUPLE_TITLE = msg("Uncouple the engine from its cars");
const ENGINE_SWAP_TITLE = msg("Swap this engine for another kind: the train keeps its line, cars and name");
const CAR_DECOUPLE_TITLE = msg("Uncouple this wagon (and those behind it) from the cars on the engine's side");
const EMPTY_CAR_TITLE = msg("Tip this wagon's goods out (they're thrown away)");
const EMPTY_TRAIN_TITLE = msg("Delete every wagon's cargo (it's gone: not unloaded anywhere). Tap, then tap again");
const EMPTY_TRAIN_LABEL = msg("🗑 Delete cargo");

/**
 * Grey a button that would only be refused now (`why` says why, as its tooltip), or bring it back (`why` ""). It stays
 * in the tab order and keeps its place; a tap does nothing. Set only when it changes.
 */
function setRefused(b: HTMLButtonElement, why: string, title: Msg): void {
  const off = why !== "";
  if ((b.getAttribute("aria-disabled") === "true") === off && (!off || b.title === why)) return;
  if (off) b.setAttribute("aria-disabled", "true");
  else b.removeAttribute("aria-disabled");
  b.title = off ? why : say(title);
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
 * A train's cards (split from hud.ts): the engine card (its name to rename, what it carries and Delete cargo, what it's
 * doing and the fix, Go or Stop and the way, Continue and Leave now, Overhaul and the Royal shed, the train's own tools)
 * and the wagon card (its load, Empty, its goods on or off, Turn around, Decouple, Remove). Hud owns them, appends them
 * where its cards go, and keeps their API as delegates. Each part is written only when what it shows changes.
 */
export class TrainCards {
  readonly engineCard = el("div", "card engine-card");
  /** The engine card's title: the engine's name, a tap to rename it (`engineNameInput` in its place meanwhile). */
  private readonly engineTitle = el("button", "card-title engine-name");
  private readonly engineNameInput = el("input", "card-title engine-name-input");
  /** The engine whose card was last opened: a name typed on it is this one's, whatever's selected by the time it's kept. */
  private engineId = -1;
  readonly carCard = el("div", "card car-card");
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

  constructor(
    h: HudHandlers,
    private readonly host: { root: HTMLElement; hideCards(): void; resized(): void; shown(): void },
  ) {
    // Engine card
    this.engineCard.hidden = true;
    this.buildEngineTitle(h);
    // Follow (the camera rides along) in the top corner.
    this.followBtn = button("", tr("Follow this train with the camera"), h.follow, "corner follow");
    this.followBtn.innerHTML = CAMERA_ICON;
    this.engineCard.append(this.followBtn);
    // History (what it picked up and dropped off, stop by stop: ui/history-sheet.ts), the card's other tool, beside the
    // camera: the tools row under the line is full once Paint shows.
    this.engineHistoryBtn = button("", tr("History: what this train picked up and dropped off lately"), () => h.history?.(), "corner train-history");
    this.engineHistoryBtn.innerHTML = HISTORY_ICON;
    this.engineCard.append(this.engineHistoryBtn);
    // Top to bottom by purpose (impeccable critique of 2026-11-05, the user's layout B): what it carries, a line under
    // its name; what it's doing and the fix for it; Go or Stop, Leave now and the way; its line; the train's own tools.
    // What it carries, in one line, and Delete cargo beside it (two taps: the goods are gone, not unloaded anywhere).
    this.emptyTrainBtn = button(say(EMPTY_TRAIN_LABEL), say(EMPTY_TRAIN_TITLE), () => this.askEmpty(h.emptyTrain), "chip text empty-all");
    this.emptyTrainBtn.hidden = true;
    this.engineSummary.append(this.summaryAbout, this.summaryLoad);
    this.engineSummary.hidden = true;
    this.engineLoad.hidden = true;
    this.engineLoad.append(this.engineSummary, this.emptyTrainBtn);
    this.engineCard.appendChild(this.engineLoad);
    // What it's doing, and beside it the fix (Show who's in the way, Send the crane): a row a thumb tall, so the card
    // keeps its height as the train goes from moving to stuck to waiting.
    this.engineStatus.setAttribute("aria-live", "polite");
    this.showBlockerBtn = button(tr("Show"), tr("Show the train in the way"), h.showBlocker, "chip text show-blocker");
    this.sendCraneBtn = button(tr("Send the crane"), tr("The breakdown crane drives out and lifts the train in the way off the line"), h.sendCrane, "chip text send-crane");
    this.sendCraneBtn.hidden = true;
    this.showSignalBtn = button(tr("Signal"), tr("Show the signal it's waiting at, and the line it guards"), h.showWaitSignal, "chip text show-signal");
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
    this.goBtn = button("", tr("Go||the button that starts a train"), () => h.lever(this.goNow && this.engineLever !== 0 ? (this.engineLever as -1 | 1) : this.engineLever !== 0 ? 0 : this.engineWay), "chip go");
    // Which way: the arrow points where the train will go on screen; a tap turns it round (at once, if it's moving).
    this.wayBtn = button("", tr("Which way it goes: tap to change"), () => {
      this.engineWay = this.engineWay === 1 ? -1 : 1;
      if (this.engineLever !== 0) h.lever(this.engineWay);
      else this.drawEngine();
    }, "chip way");
    this.wayBtn.innerHTML = `<span class="way-arrow">${WAY_ARROW}</span><span class="way-hint" aria-hidden="true">⇄</span>`;
    // Setting off: beside Go or Stop, where departing belongs (the row keeps its height; Go makes room).
    this.continueBtn = button(tr("Continue ▸"), tr("Turn round now and go on to the next stop, engine first"), h.continueOn, "chip text primary continue");
    this.continueBtn.hidden = true;
    this.leaveNowBtn = button(tr("Leave now ▸"), tr("Go on from this stop now, with what it has (this stop only)"), h.leaveNow, "chip text primary leave-now");
    this.leaveNowBtn.hidden = true;
    // Swap ends, Decouple, Paint and Remove, always shown (they were behind a ⋯, a tap more than a player wanted): a
    // quieter row of their own under the line, Remove last and set apart.
    this.swapBtn = button(tr("Swap ends"), say(SWAP_TITLE), h.swapEnds, "chip text swap-ends");
    this.engineDecoupleBtn = button(tr("Decouple"), say(ENGINE_DECOUPLE_TITLE), h.decouple, "chip text decouple");
    this.engineSwapBtn = button(tr("Engine"), say(ENGINE_SWAP_TITLE), () => h.swapEngine?.(), "chip text swap-engine");
    const engineActions = el("div", "engine-actions");
    engineActions.append(
      this.swapBtn,
      this.engineDecoupleBtn,
      this.engineSwapBtn,
      this.paintBtn,
      el("i", "engine-actions-gap"),
      (this.engineRemoveBtn = button(tr("Remove"), tr("Put this train back in the box"), h.removeTrain, "chip text danger remove")),
    );
    this.paintBtn.type = "button";
    this.paintBtn.textContent = tr("🎨 Paint");
    this.paintBtn.title = tr("Paint this engine in your own colours");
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
    this.engineCard.appendChild(button("✕", tr("Close"), h.closeCards, "close"));

    // Wagon card
    this.carCard.hidden = true;
    this.carCard.appendChild(el("div", "card-title", tr("Wagon")));
    this.carLoad.hidden = true;
    this.emptyCarBtn = button(tr("Empty||tip a wagon's goods out"), say(EMPTY_CAR_TITLE), h.emptyCar, "chip text empty-car");
    this.emptyCarBtn.hidden = true;
    const carLoadRow = el("div", "car-load-row");
    carLoadRow.append(this.carLoad, this.emptyCarBtn);
    this.carCard.appendChild(carLoadRow);
    this.carDecoupleBtn = button(tr("Decouple"), say(CAR_DECOUPLE_TITLE), h.decouple, "chip text decouple");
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
      button(tr("Turn around"), tr("Flip the wagon so its other magnet leads"), h.turnCar, "chip text"),
      this.carDecoupleBtn,
      button(tr("Remove"), tr("Put this train back in the box"), h.removeTrain, "chip text danger"),
    );
    this.carCard.appendChild(carRow);
    this.carCard.appendChild(button("✕", tr("Close"), h.closeCards, "close"));
  }

  /** The engine card's title, the engine's name: tapped, a little text box to rename it (Enter or tapping away keeps it). */
  private buildEngineTitle(h: HudHandlers): void {
    const title = this.engineTitle;
    const input = this.engineNameInput;
    title.type = "button";
    title.title = tr("Rename this engine");
    input.type = "text";
    input.maxLength = MAX_ENGINE_NAME;
    input.hidden = true;
    input.setAttribute("aria-label", tr("Engine's name"));
    input.autocomplete = "off";
    input.spellcheck = false;
    input.enterKeyHint = "done";
    let editing = false;
    const finish = (keep: boolean) => {
      if (!editing) return;
      editing = false;
      if (keep && input.value.trim() !== "" && input.value !== title.textContent) this.setEngineName(h.renameEngine(this.engineId, input.value));
      input.hidden = true;
      title.hidden = false;
    };
    this.keepName = () => finish(true);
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

  /** A name still being typed is kept, for the engine it was typed on (nothing being typed: nothing). */
  keepName: () => void = () => {};

  /** The name the engine card's title shows. */
  setEngineName(name: string): void {
    this.engineTitle.textContent = name || tr("Engine");
    this.engineTitle.setAttribute("aria-label", tr("{name}: tap to rename", { name: name || tr("Engine") }));
  }

  showEngineCard(id: number, lever: number, following: boolean, name = ""): void {
    // (A rename still being typed on the card before is kept, for that card's engine; the same engine's card opened
    // again shows it, not the name it was opened with.)
    const typing = !this.engineNameInput.hidden;
    this.keepName();
    if (!typing || id !== this.engineId) this.setEngineName(name);
    this.engineId = id;
    this.host.hideCards();
    this.stopEmptyAsk();
    this.engineCard.hidden = false;
    this.host.root.classList.add("card-open");
    this.shownStatus = "";
    this.shownAngle = NaN;
    this.engineLever = Number.NaN;
    // A new card starts the engine's own front first (a way turned round on another engine's card isn't carried over).
    this.engineWay = 1;
    this.updateEngineCard(lever, following);
    // Its route filled in now, as it opens, not on the next frame: the card grew upward a frame or two later on a slow
    // phone, Put away, Continue and Go moving up under the finger (Rail and road).
    this.host.shown();
  }

  updateEngineCard(lever: number, following: boolean): void {
    // Moving: Go keeps going that way. Stopped: the way it last went (or forward).
    if (lever !== 0) this.engineWay = lever > 0 ? 1 : -1;
    this.engineLever = lever;
    this.followBtn.classList.toggle("active", following);
    this.followBtn.title = following ? tr("Following this train (tap to stop)") : tr("Follow this train with the camera");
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

  /**
   * Something's in the open engine's way (`show`): Show takes the camera there. `what`: what Show shows ("train",
   * "points"), for its title.
   */
  setBlocker(show: boolean, what: "train" | "points" = "train"): void {
    if (this.showBlockerBtn.hidden === !show && this.showBlockerBtn.dataset.what === what) return;
    this.showBlockerBtn.hidden = !show;
    this.blockerRow.hidden = !show && this.showSignalBtn.hidden;
    this.showBlockerBtn.dataset.what = what;
    const title = what === "points" ? tr("Show the points it's waiting at") : tr("Show the train in the way");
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

  /** The open engine's train is (or isn't) held at its stop for spacing: Go reads "Go now", and one tap sends it on. */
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
    b.title = why || tr("Park the Royal Train in its shed: off the track and its line till you bring it out");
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
    b.title = why || tr("Overhaul this engine at the engine shed: it stands in the works for a while, then runs better");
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
    this.goBtn.innerHTML = now ? tr("Go now") : moving ? `<span class="go-icon">■</span>${tr("Stop||the button that stops a train")}` : tr("Go||the button that starts a train");
    this.goBtn.title = now ? tr("Go now, without waiting to space out") : moving ? tr("Stop||the button that stops a train") : tr("Go||the button that starts a train");
    // The arrow's angle depends on the way chosen: redrawn on the next view update.
    this.shownAngle = NaN;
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
      b.textContent = tr("Delete cargo? Tap again");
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
    b.textContent = say(EMPTY_TRAIN_LABEL);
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
    const none = view.rows.every((r) => !r.on) ? `<div class="car-goods-none">${say(WAGON_NONE)}</div>` : "";
    const same = view.same ? `<button class="chip text car-goods-same" data-same>${say(WAGON_SAME)}</button>` : "";
    this.carGoods.innerHTML = rows + none + same;
    this.host.resized();
  }

  get carCardOpen(): boolean {
    return !this.carCard.hidden;
  }

  showCarCard(): void {
    this.host.hideCards();
    this.carCard.hidden = false;
    this.host.root.classList.add("card-open");
  }
}

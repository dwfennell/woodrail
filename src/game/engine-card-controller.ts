import { lineLabel } from "./line-name";
import { Vector3 } from "three";
import type { ToyAudio } from "../audio/audio";
import { CARRIES } from "../economy/cargo";
import type { Editor } from "../editor/editor";
import { lazy } from "../lib/lazy";
import { saveTips } from "../persist/save";
import { paintable } from "../render/train-models";
import type { CarLook } from "../sim";
import { connectorRef, createWorldConnector } from "../track";
import type { Hud } from "../ui/hud";
import { moreNeeded } from "../ui/cost-tag";
import { loadPaintSheet } from "../ui/lazy-chunks";
import { STATUS_HOLD_MS } from "./boot-env";
import { frameDistance } from "./camera-director";
import { canContinue, continueOn } from "./continue-on";
import { carriesOnText, CRANE_TEXT } from "./crane-text";
import { craftNow, craftShort } from "./crafting";
import { decoupleWords } from "./decouple-words";
import { addTipped, emptyWords, type Tipped } from "./empty-words";
import { tradeBoxed } from "./engine-box";
import { blockerOf, engineView, trainState, type Blocker, type CantMove } from "./engine-status";
import { cantMove, load as engineLoad, toppedUpLeft } from "./engines";
import type { TipTracker } from "./feature-tips";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import { lineOf } from "./lines";
import type { GameMode } from "./modes";
import { ownColoursOpen, paint, paintOpen, paintOwn, paintPots } from "./paint-shop";
import { ridersTo } from "./passengers";
import { placeNear, type Place as NearPlace } from "./place-near";
import type { Progress } from "./progress";
import { placeName, routeStops } from "./route-stops";
import { priceOf } from "./specialty";
import { swapChoices, swapEngine, swappedWords, swapRefusal, SWAP_WHY, type SwapRules } from "./swap-engine";
import { techOf } from "./tech";
import { costText, engineThing, LOOK_TECH, thingName } from "./things";
import { carLoadWords, trainSummary, type SummaryCar } from "./train-summary";
import { DEPOT_NAMES } from "./world";
import { mid, say, tr, msg, type Msg } from "../i18n";

/** Since when the open engine has stood at a stop (−1: it isn't): Leave now shows after LEAVE_SHOW_MS. */
const LEAVE_SHOW_MS = 1200;
/** How near (mm) a stop or a town must be for a train to be named by it ("the train by Elder"). */
const PLACE_NEAR = 900;
/** The longest place name a card names a train by (two lines at 360 px, with the rest of the text). */
const PLACE_NAME = 14;
const REFUSED_WHY = { moving: msg("Stop the train first"), alone: msg("Nothing coupled to uncouple"), none: null } as const;

const sayWhy = (why: Msg | null): string => (why ? say(why) : "");

export interface EngineCardHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly audio: ToyAudio;
  readonly interaction: Interaction;
  readonly editor: () => Editor;
  readonly mode: () => GameMode;
  readonly progress: () => Progress;
  readonly tips: () => TipTracker;
  readonly chainsShown: () => boolean;
  readonly showRoute: () => void;
  readonly onChange: () => void;
  readonly scheduleSave: (kind?: "progress") => void;
  readonly lazyFailed: (e: unknown) => void;
}

/**
 * Engine & wagon card controller: live status/way arrow updates, Swap ends, Swap engine sheet,
 * Paint shop sheet, Continue, Leave now, Decouple, Empty/Delete cargo, Send crane, Show blocker,
 * button refusal states, and train/wagon load summaries.
 */
export class EngineCardController {
  private readonly _a = new Vector3();
  private readonly _b = new Vector3();
  private emptyKey = "";
  private refusalsKey = "";
  private summaryKey = "";
  private viewCar = -1;
  private viewStanding = false;
  private readonly viewStatus = { shown: "", next: "", since: 0 };
  private stopSince = -1;
  private readonly viewBlocker: { shown: Blocker | null; next: Blocker | null } = { shown: null, next: null };
  /** A place the status shown says isn't on the train's line (it keeps goods that place takes): "Add …" offers it. */
  viewAddStop = -1;
  /** The status shown says the train's stuck (`engineView`'s `says`). */
  private viewStuck = false;
  /** The red signal the open engine stands at (its joint end), shown by Signal and tinted; −1: none. */
  viewWaitAt = -1;

  readonly engineSheet;
  readonly paintSheet;

  constructor(private readonly host: EngineCardHost) {
    const { game, hud, audio } = host;

    // Swap engine's sheet (ui/engine-sheet.ts). (Its code is loaded the first time it opens.)
    this.engineSheet = lazy(
      async () =>
        new (await import("../ui/engine-sheet")).EngineSheet({
          choices: (carId) => swapChoices(game.world, carId, this.swapRules()),
          nameOf: (carId) => game.sim.nameOf(carId),
          swap: (carId, look) => this.swapEngineTo(carId, look),
        }),
      host.lazyFailed,
    );

    // The paint shop's sheet (game/paint-shop.ts): an engine painted from its card.
    this.paintSheet = lazy(
      async () =>
        new (await loadPaintSheet()).PaintSheet({
          progress: () => host.progress(),
          liveryOf: (id) => game.sim.liveryOf(id),
          nameOf: (id) => game.sim.nameOf(id),
          ownOpen: () => ownColoursOpen(host.progress()),
          wagonsOf: (carId) => {
            const t = game.sim.findCar(carId)?.train;
            return t ? t.cars.filter((c) => c.id !== carId && c.kind !== "engine" && paintable(c.kind, game.sim.lookOf(c.id))).map((c) => c.id) : [];
          },
          pots: () => paintPots(game.world),
          paintOwn: (cars, body, trim) => {
            if (!paintOwn(host.progress(), game.world, game.sim, cars, body, trim)) {
              audio.refuse();
              return false;
            }
            audio.news("done");
            host.scheduleSave();
            return true;
          },
          paint: (carId, id) => {
            if (!paint(host.progress(), game.sim, carId, id)) {
              audio.refuse();
              return false;
            }
            hud.setCoins(host.progress().coins);
            audio.news("done");
            host.scheduleSave();
            host.scheduleSave("progress");
            return true;
          },
        }),
      host.lazyFailed,
    );

    hud.onEngineCardShown = () => {
      // The paint shop (Game mode, once a town is a Town): 🎨 on the engine's card.
      hud.paintBtn.hidden = !(host.mode() === "game" && paintOpen(host.progress()));
      host.showRoute();
      this.showEngineView();
      this.showSummary();
      this.showRefusals();
      this.showEmpty();
    };
  }

  /** Why a train can't move at all, where engines have their limits (Game mode); in Sandbox any train can go. */
  whyCantMove(): CantMove | null {
    return this.host.game.sim.topSpeed ? (t) => cantMove(this.host.game.world, t) : null;
  }

  /** Swap ends (the engine card): the engine runs round to the other end of its train, or turns if it can't. */
  swapEnds(): void {
    const { game, hud, audio, interaction } = this.host;
    const carId = interaction.openEngineCarId;
    if (carId === -1) return;
    const r = game.sim.runAround(carId);
    if (r === "moving") return hud.toast(tr("Stop the train to swap ends"), false, 2500);
    if (r === "no-room") return hud.toast(tr("No room for the engine at the other end"), false, 2500);
    if (r === "none") return;
    audio.rotate();
    const found = game.sim.findCar(carId);
    if (found) hud.updateEngineCard(found.train.cars[found.index].lever, game.following === carId);
    // It faces the open way now: Go sends it off engine first.
    hud.setEngineWay(1);
    if (game.following !== carId) this.keepEngineInView(carId);
    game.invalidate();
    this.host.onChange();
  }

  /**
   * Swap engine's rules (game/swap-engine.ts): Game mode's, an engine's look locked till its blueprint's learned (by the
   * blueprint's name); Sandbox's, none.
   */
  swapRules(): SwapRules | null {
    if (this.host.mode() !== "game") return null;
    const progress = this.host.progress();
    return {
      locked: (look) => {
        const tech = LOOK_TECH[look];
        return tech && !progress.learned.has(tech) ? say(techOf(tech)!.label) : null;
      },
      supply: (look) => {
        const world = this.host.game.world;
        const id = engineThing(look);
        const free = progress.available(world, id);
        if (free > 0) return { free, cost: "", short: null };
        const why = craftShort(world, progress, new Map([[id, 1]]));
        const cost = costText(priceOf(world, id));
        if (why === null) return { free, cost, short: null };
        if (why === "no-workshop") return { free, cost, short: tr("None left: place your workshop to make one") };
        return { free, cost, short: tr("None left: needs {more}", { more: moreNeeded(why.goods, why.coins) }) };
      },
    };
  }

  /**
   * Swap engine (the engine card's Engine, then a row of its sheet): the engine becomes `look` in place, the same car,
   * so its train keeps its line, place on it, cars, loads, name and paint. One undo step (the look back, if the engine's
   * still on the track); saved.
   */
  private swapEngineTo(carId: number, look: CarLook): boolean {
    const { game, hud, audio } = this.host;
    const rules = this.swapRules();
    const why = swapRefusal(game.world, carId, look, rules);
    if (why !== null) {
      const text = why === "short" ? (rules?.supply(look).short ?? "") : sayWhy(SWAP_WHY[why]);
      if (text) hud.toast(text, false, 2500);
      audio.refuse();
      return false;
    }
    // (Game mode: the new engine out of the toy box, or made now; the old one is free again as its look goes.)
    const progress = this.host.progress();
    const thing = engineThing(look);
    const make = rules !== null && progress.available(game.world, thing) === 0;
    if (make && craftNow(game.world, progress, new Map([[thing, 1]])) !== null) return false;
    const was = swapEngine(game.world, carId, look, rules);
    if (was === null) return false;
    if (make) hud.setCoins(progress.coins);
    hud.refreshTrayBadges();
    const put = (l: CarLook) => {
      if (game.sim.findCar(carId)) {
        const from = game.sim.lookOf(carId);
        game.sim.setLook(carId, l);
        if (rules && from !== l) tradeBoxed(game.world, l, from, rules.supply(l).free);
      }
      hud.refreshTrayBadges();
      this.host.scheduleSave();
    };
    const ed = this.host.editor();
    // (Swapped back only while there's one of that kind to swap for: the old engine may be on another train by now.)
    const refuse = (way: "undo" | "redo"): string | null => {
      const l = way === "undo" ? was : look;
      if (this.host.mode() !== "game" || !game.sim.findCar(carId) || this.host.progress().available(game.world, engineThing(l)) > 0) return null;
      return tr("No {engine} left to swap back", { engine: mid(thingName(engineThing(l))) });
    };
    ed.recordRoutes({ undo: () => put(was), redo: () => put(look), refuse });
    hud.setHistory(ed.canUndo, ed.canRedo);
    audio.couple(0.6, 0);
    hud.toast(swappedWords(game.sim.nameOf(carId), look, rules ? was : null), false, 2500);
    this.showSummary();
    game.invalidate();
    this.host.scheduleSave();
    return true;
  }

  /** Continue (the engine card, at the end of the track): it turns round now and runs on to its next stop. */
  continueTrain(): void {
    const { game, hud, interaction } = this.host;
    const carId = interaction.openEngineCarId;
    if (carId === -1) return;
    const r = continueOn(game.sim, game.economy, carId);
    if (r === "no-room") return hud.toast(tr("No room to turn the train round here"), false, 2500);
    if (r !== "continued") return;
    hud.setContinue(false);
    const found = game.sim.findCar(carId);
    if (found) hud.updateEngineCard(found.train.cars[found.index].lever, game.following === carId);
    game.invalidate();
    this.host.onChange();
  }

  /**
   * Leave now (the engine card, waiting for a full load): it goes on with what it has. This stop only, and nothing to
   * undo or save (`Economy.leaveNow`).
   */
  leaveNow(): void {
    const { game, hud, interaction } = this.host;
    const carId = interaction.openEngineCarId;
    const found = carId === -1 ? null : game.sim.findCar(carId);
    if (!found || !game.economy.leaveNow(found.train.id)) return;
    hud.setLeaveNow(false);
    // (Its tip has done its job.)
    const tips = this.host.tips();
    if (!tips.isDone("leave-now")) {
      tips.finish("leave-now");
      saveTips(tips.toJSON());
    }
    game.invalidate();
  }

  /** Decouple (a card): split the train there, the part that goes standing a little apart. */
  decouple(): void {
    const { game, hud, audio, interaction } = this.host;
    const carId = interaction.selectedCarId;
    if (carId === -1) return;
    const before = game.sim.findCar(carId)?.train.id ?? -1;
    const r = game.sim.decouple(carId);
    if (r.kind === "moving") return hud.toast(tr("Stop the train to decouple"), false, 2500);
    if (r.kind === "alone") return hud.toast(tr("Nothing coupled to uncouple there"), false, 2500);
    if (r.kind !== "decoupled") return;
    audio.couple(0.6, 0);
    // The gap is only a few mm: say which part keeps the engine.
    const mine = game.sim.findCar(carId)?.train.cars ?? [];
    const away = game.sim.getTrain(r.trainId === (game.sim.findCar(carId)?.train.id ?? -1) ? before : r.trainId)?.cars ?? [];
    hud.toast(decoupleWords(mine.map((c) => c.kind), away.map((c) => c.kind)), false, 2500);
    const found = game.sim.findCar(carId);
    if (found?.train.cars[found.index].kind === "engine") hud.updateEngineCard(found.train.cars[found.index].lever, game.following === carId);
    game.invalidate();
    this.host.onChange();
  }

  /**
   * Empty (the wagon card) or Delete cargo (the engine card, `all`): tip the goods out where the train stands, thrown away
   * (`Economy.dump`). Not undoable: undo is the track's and the land's, and no train action (Decouple, Swap ends) or
   * crane work is in it. A coach's riders stay on. The toast says what went, and a place on the map that takes it.
   */
  emptyCars(all: boolean): void {
    const { game, hud, audio, interaction } = this.host;
    const carId = all ? interaction.openEngineCarId : interaction.openCarCardId;
    const found = carId === -1 ? null : game.sim.findCar(carId);
    if (!found) return;
    const tipped: Tipped[] = [];
    let moving = false;
    for (const car of all ? found.train.cars : [found.train.cars[found.index]]) {
      const why = game.economy.dumpRefusal(car.id);
      if (why === "moving") moving = true;
      if (why !== null) continue;
      const t = game.economy.dump(car.id);
      if (t) addTipped(tipped, t);
    }
    if (tipped.length === 0) {
      if (moving) hud.toast(tr("Stop the train first"), false, 2500);
      return;
    }
    audio.load("log", 0.6, 0);
    hud.toast(
      emptyWords(tipped, (kind) => {
        const d = game.economy.takerOf(kind);
        return d ? { name: placeName(game.world, d.id), town: d.role === "town" } : null;
      }),
      false,
      3000,
    );
    this.showSummary();
    this.showEmpty();
    game.invalidate();
    this.host.onChange();
  }

  /**
   * Empty and Delete cargo on the open card: shown while there are goods to tip out, greyed while the train moves. Keyed
   * by the car, the loads' stamp and whether it stands: the buttons are touched only when one changes.
   */
  showEmpty(): void {
    const { game, hud, interaction } = this.host;
    const engineId = interaction.openEngineCarId;
    const carId = engineId !== -1 ? engineId : interaction.openCarCardId;
    const found = carId === -1 ? null : game.sim.findCar(carId);
    if (!found) {
      this.emptyKey = "";
      return;
    }
    const standing = game.sim.standing(found.train);
    const key = `${engineId}:${carId}:${game.economy.loadsVersion}:${standing}:${found.train.cars.length}`;
    if (key === this.emptyKey) return;
    this.emptyKey = key;
    const why = standing ? "" : tr("Stop the train first");
    const loaded = (id: number): boolean => game.economy.cargoOf(id).count > 0;
    const anyLoaded = engineId !== -1 && found.train.cars.some((c) => loaded(c.id));
    hud.setEmpty({ shown: engineId === -1 && loaded(carId), why }, { shown: anyLoaded, why });
  }

  /**
   * The engine has run round to the other end of its train: if that's off screen or under the card, glide just far
   * enough to show it.
   */
  private keepEngineInView(carId: number): void {
    const { game } = this.host;
    const found = game.sim.findCar(carId);
    if (!found) return;
    const w = found.train.world;
    const f = w[2 * found.index];
    const r = w[2 * found.index + 1];
    this._a.set((f.x + r.x) / 2, (f.y + r.y) / 2, (f.z + r.z) / 2);
    const rect = game.canvas.getBoundingClientRect();
    const card = document.querySelector<HTMLElement>(".engine-card");
    const bottom = card && card.offsetParent ? Math.min(rect.bottom, card.getBoundingClientRect().top) : rect.bottom;
    // The visible area in NDC, with a margin so the engine isn't left on the very edge.
    const m = 56;
    const x0 = (m / rect.width) * 2 - 1;
    const x1 = 1 - (m / rect.width) * 2;
    const y1 = 1 - (m / rect.height) * 2;
    const y0 = 1 - (2 * (bottom - rect.top - m)) / rect.height;
    if (y0 >= y1) return;
    this._b.copy(this._a).project(game.camera);
    const nx = Math.min(x1, Math.max(x0, this._b.x));
    const ny = Math.min(y1, Math.max(y0, this._b.y));
    if (nx === this._b.x && ny === this._b.y) return;
    // Where the screen point it should sit at falls on the engine's own level, and the shift between the two.
    const cam = game.camera.position;
    this._b.set(nx, ny, 0.5).unproject(game.camera).sub(cam);
    if (this._b.y >= 0) return;
    this._b.multiplyScalar((this._a.y - cam.y) / this._b.y).add(cam);
    const t = game.controls.target;
    this._b.set(t.x + this._a.x - this._b.x, t.y, t.z + this._a.z - this._b.z);
    game.director.glideTo(this._b, cam.distanceTo(t), { duration: 0.6 });
  }

  /**
   * The open engine card's live parts: what the train's doing, and which way its engine's front points on screen (the
   * way arrow follows the camera and the track). Cheap: a few lookups a frame, and the card redraws only on change.
   */
  showEngineView(): void {
    const { game, hud, interaction } = this.host;
    const carId = interaction.openEngineCarId;
    if (carId === -1) {
      this.viewCar = -1;
      if (this.viewWaitAt !== -1) {
        this.viewWaitAt = -1;
        interaction.setWaitTint(-1);
      }
      return;
    }
    const found = game.sim.findCar(carId);
    if (!found) return;
    const lever = found.train.cars[found.index].lever;
    // The train changed its lever by itself (sent back from the end of the line): the card follows.
    if (lever !== hud.engineLeverShown) hud.updateEngineCard(lever, game.following === carId);
    // Held at its stop for spacing: one tap ("Go now") sends it on.
    hud.setGoNow(lever !== 0 && game.economy.spacingWait(carId) !== null);
    // Waiting to turn back where the track ends: Continue sends it on now.
    hud.setContinue(canContinue(game.sim, game.economy, carId));
    // Standing at a stop (worked by the crane, or waiting to fill): Leave now sends it on with what it has. Shown once
    // it has stood there LEAVE_SHOW_MS (a crane's quick unit doesn't flash it in and out), at once while it waits to
    // fill (the feature tip points at it).
    const atStop = game.economy.atStop(found.train.id) !== null;
    const clock = performance.now();
    if (!atStop || carId !== this.viewCar) this.stopSince = atStop ? clock : -1;
    else if (this.stopSince === -1) this.stopSince = clock;
    hud.setLeaveNow(atStop && (clock - this.stopSince >= LEAVE_SHOW_MS || game.economy.waitingToFill(found.train.id) !== null));
    const opened = carId !== this.viewCar;
    this.viewCar = carId;
    // Stopped (just opened on it, or come to a stand with the card open) with its front up against a buffer: Go
    // offers the open way.
    const standing = lever === 0 && found.train.speed === 0;
    if (standing && (opened || !this.viewStanding) && game.sim.engineBlocked(carId, 1) && !game.sim.engineBlocked(carId, -1)) hud.setEngineWay(-1);
    this.viewStanding = standing;
    // A town by its name; anything else as "the sawmill" ("the workshop 2" where there are more).
    const nameOf = (id: number) => {
      const d = game.economy.depot(id);
      const stop = routeStops(game.world).find((st) => st.depotId === id);
      if (d?.role === "town") return stop?.name ?? tr("the station");
      // ("the sawmill 2", but "the Rookhurst landing": a town's name keeps its capital.)
      const name = stop?.name ?? (d ? placeName(game.world, d.id) : tr("depot"));
      return tr("the {place}", { place: d && name.startsWith(say(DEPOT_NAMES[d.role])) ? mid(name) : name });
    };
    // A status shows once it's held a moment (a train being worked at the end of the line passes through several).
    const now = performance.now();
    const view = engineView(game.sim, game.economy, carId, nameOf, this.whyCantMove(), (id) => this.trainPlace(id), this.host.chainsShown());
    const latest = view.status;
    this.viewBlocker.next = view.blocker;
    if (latest !== this.viewStatus.next) {
      this.viewStatus.next = latest;
      this.viewStatus.since = now;
    }
    // ("Starting" shows at once: it answers the Go just pressed.)
    if (opened || view.says === "starting" || now - this.viewStatus.since >= STATUS_HOLD_MS) this.viewStatus.shown = latest;
    const status = this.viewStatus.shown;
    // (Show and the fix go with the status they belong to: the blocker of the status shown.)
    if (status === latest) {
      this.viewBlocker.shown = view.blocker;
      this.viewAddStop = view.addStop ?? -1;
      this.viewStuck = view.says === "stuck";
    }
    const b = this.viewBlocker.shown;
    hud.setBlocker(!!b, b && b.car < 0 ? "points" : "train");
    // Standing at a red signal (a mark's): Signal beside it, and the line that signal guards tinted (signals audit U3).
    const redKey = game.layout.signalCount > 0 && game.sim.atRedSignal(found.train.id) ? game.sim.redSignalKeyAhead(found.train.id) : -1;
    const waitAt = redKey < 0 && redKey !== -1 ? (game.layout.getSignal(-1 - redKey)?.at ?? -1) : -1;
    if (waitAt !== this.viewWaitAt) {
      this.viewWaitAt = waitAt;
      interaction.setWaitTint(waitAt);
    }
    hud.setWaitSignal(waitAt !== -1);
    // A line with a train too many: Remove beside the status (with the status it belongs to).
    if (status === latest) hud.setCrowded(!!view.crowded);
    // (A train in the way, and a crane train on the map to lift it off: Send the crane.)
    hud.setSendCrane(!!b && b.car >= 0 && this.viewStuck && game.economy.breakdown.canLift(b.car, carId) && !game.economy.breakdown.jobFor(b.car));
    // The engine's own front, as a screen direction (degrees clockwise from right).
    const snap = game.snapshot;
    let angle = 0;
    for (let i = 0; i < snap.count; i++) {
      if (snap.ids[i] !== carId) continue;
      const o = i * 6;
      const h = snap.transforms[o + 3];
      this._a.set(snap.transforms[o], snap.transforms[o + 1], snap.transforms[o + 2]);
      this._b.set(this._a.x + Math.cos(h) * 60, this._a.y, this._a.z + Math.sin(h) * 60);
      this._a.project(game.camera);
      this._b.project(game.camera);
      // Screen x and y in the same units: the camera's aspect (kept on resize), no reading the page's layout.
      angle = (Math.atan2(-(this._b.y - this._a.y), (this._b.x - this._a.x) * game.camera.aspect) * 180) / Math.PI;
      break;
    }
    hud.setEngineView(status, angle);
  }

  /** Where a car is on the table, from the last snapshot (null: not on it). */
  private carAt(carId: number, out: Vector3): Vector3 | null {
    const snap = this.host.game.snapshot;
    for (let i = 0; i < snap.count; i++) {
      if (snap.ids[i] !== carId) continue;
      const o = i * 6;
      return out.set(snap.transforms[o], snap.transforms[o + 1], snap.transforms[o + 2]);
    }
    return null;
  }

  /**
   * Where a train (a car of it) is, as the player can find it: by the nearest stop's or town's name within
   * `PLACE_NEAR` ("Elder", "the sawmill"); "" when nowhere's that near. Asked only for a train in another's way.
   */
  trainPlace(carId: number): string {
    const { game } = this.host;
    const snap = game.snapshot;
    let i = 0;
    while (i < snap.count && snap.ids[i] !== carId) i++;
    if (i === snap.count) return "";
    const o = i * 6;
    // (Each place by its stretch of track, its piece's two ends: a town by its station's.)
    const places: NearPlace[] = [];
    const add = (pieceId: number | undefined, name: string) => {
      const p = pieceId === undefined ? undefined : game.layout.getPiece(pieceId);
      if (!p) return;
      const a = game.layout.worldConnector(connectorRef(p.id, 0), createWorldConnector());
      const b = game.layout.worldConnector(connectorRef(p.id, 1), createWorldConnector());
      places.push({ name, a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z } });
    };
    for (const t of game.world.landscape.towns) add(game.world.stations.get(t.id), t.name);
    for (const st of routeStops(game.world)) {
      const d = game.economy.depot(st.depotId);
      if (!d || d.role === "town") continue;
      add(d.pieceId, `the ${st.name.toLowerCase()}`);
    }
    return placeNear({ x: snap.transforms[o], z: snap.transforms[o + 2] }, snap.transforms[o + 3], places, PLACE_NEAR, PLACE_NAME);
  }

  /** What the breakdown cranes did (src/economy/breakdown.ts): a toast each, and a save once a train is put right. */
  showCraneNews(): void {
    const { game, hud } = this.host;
    // (And trains called home by the Telegraph, come home: game/telegraph.ts.)
    for (const engine of game.economy.drainCameHome()) hud.toast(tr("{name} is home", { name: game.sim.nameOf(engine) }));
    for (const e of game.economy.breakdown.drainEvents()) {
      if (e.kind === "sent") {
        if (e.auto) hud.toast(say(CRANE_TEXT.auto));
      } else if (e.kind === "rerailed" || e.kind === "removed") {
        const engine = e.kind === "rerailed" && e.goes ? game.sim.findCar(e.target)?.train.cars.find((c) => c.kind === "engine") : undefined;
        hud.toast(engine ? carriesOnText(game.sim.nameOf(engine.id)) : say(CRANE_TEXT[e.kind]));
        this.host.scheduleSave();
      } else hud.toast(say(CRANE_TEXT[e.why]));
    }
  }

  /** "Send the crane" (the card of a stuck train): the nearest free crane train drives out to lift the train in its way off the line. */
  sendCrane(): void {
    const { game, hud, interaction } = this.host;
    const engine = interaction.openEngineCarId;
    const found = engine === -1 ? null : game.sim.findCar(engine);
    const b = found ? blockerOf(game.sim, game.economy, trainState(game.sim, game.economy, found.train, found.train.cars[found.index].lever, this.whyCantMove())) : null;
    if (!b || b.car < 0) return;
    const r = game.economy.breakdown.send(b.car, "remove");
    hud.toast(say(r.ok ? CRANE_TEXT.sent : CRANE_TEXT[r.why]));
  }

  /**
   * Show (the card of a train waiting or stuck): the camera glides to the train in its way (and the points it waits
   * at, framing both), which flashes a moment (`flashBlocker`); the card stays open.
   */
  showBlocker(): void {
    const { game, interaction } = this.host;
    const engine = interaction.openEngineCarId;
    const found = engine === -1 ? null : game.sim.findCar(engine);
    // (Afresh: whatever's in the way now, not when the card last changed.)
    const b = found ? blockerOf(game.sim, game.economy, trainState(game.sim, game.economy, found.train, found.train.cars[found.index].lever, this.whyCantMove())) : null;
    if (!b) return;
    const pts: Vector3[] = [];
    if (b.car >= 0)
      for (const c of game.sim.findCar(b.car)?.train.cars ?? []) {
        const p = this.carAt(c.id, new Vector3());
        if (p) pts.push(p);
      }
    const piece = b.points >= 0 ? game.layout.getPiece(b.points) : undefined;
    if (piece) pts.push(new Vector3(piece.pose.x, piece.y, piece.pose.z));
    if (pts.length === 0) return;
    const centre = new Vector3();
    for (const p of pts) centre.add(p);
    centre.divideScalar(pts.length);
    let radius = 120;
    for (const p of pts) radius = Math.max(radius, p.distanceTo(centre) + 90);
    // (Following its own train: let go, or the camera rides straight back.)
    if (game.following !== -1) interaction.toggleFollow();
    const distance = Math.min(frameDistance(radius, game.camera.fov, game.camera.aspect), game.controls.maxDistance);
    game.director.glideTo(centre, distance, { duration: 0.7, inRoom: true });
    game.flashBlocker(b.car, b.points);
  }

  /**
   * Swap ends and Decouple greyed on the open card where they'd only be refused (moving, or nothing to uncouple), with
   * why. Its key changes only as the train starts or stops, or its make-up changes: the buttons are touched only then.
   */
  showRefusals(): void {
    const { game, hud, interaction } = this.host;
    const engineId = interaction.openEngineCarId;
    const carId = engineId !== -1 ? engineId : interaction.openCarCardId;
    if (carId === -1) {
      this.refusalsKey = "";
      return;
    }
    const swap = engineId !== -1 ? game.sim.runAroundRefusal(engineId) : null;
    const dec = game.sim.decoupleRefusal(carId);
    // (Engine: greyed with why while moving, or a crane has it, or it's the metro's or the Royal Train's.)
    const engine = engineId !== -1 ? swapRefusal(game.world, engineId, null, null) : null;
    const key = `${carId}:${swap}:${dec}:${engine}`;
    if (key === this.refusalsKey) return;
    this.refusalsKey = key;
    hud.setCardRefusals(swap ? sayWhy(REFUSED_WHY[swap]) : "", dec ? sayWhy(REFUSED_WHY[dec]) : "", engine ? sayWhy(SWAP_WHY[engine]) : "");
  }

  private summaryCar(c: { id: number; kind: string }): SummaryCar {
    const { game } = this.host;
    if (c.kind === "engine") return { kind: "engine" };
    if (c.kind === "passenger") {
      const r = game.economy.ridersOf(c.id);
      const to = r.count > 0 && this.host.mode() === "game" ? ridersTo(game.world, [c.id]) : "";
      return to ? { kind: "coach", count: r.count, to } : { kind: "coach", count: r.count };
    }
    const cargo = game.economy.cargoOf(c.id);
    return { kind: "wagon", cargo: cargo.kind, count: cargo.count };
  }

  /**
   * The engine card's train summary and the wagon card's load (#9): redrawn only when what they say could have changed
   * (the car, the loads' stamp, the train's make-up, its line), not per frame.
   */
  showSummary(): void {
    const { game, hud, interaction } = this.host;
    const mode = this.host.mode();
    const engineId = interaction.openEngineCarId;
    const carId = engineId !== -1 ? engineId : interaction.openCarCardId;
    const found = carId === -1 ? null : game.sim.findCar(carId);
    if (!found) {
      this.summaryKey = "";
      return;
    }
    const cars = found.train.cars;
    const line = engineId !== -1 ? lineOf(game.economy, engineId) : undefined;
    // Topped up at an engine service (Game mode): the least time any engine has left, as minutes in the key, so the
    // card's said again once a minute while it lasts, and once more as it ends.
    const topped = engineId !== -1 && mode === "game" ? toppedUpLeft(game.world, cars) : 0;
    const key = `${mode}:${engineId}:${carId}:${Math.ceil(topped / 60)}:${game.sim.looksVersion}:${game.economy.loadsVersion}:${game.economy.carGoodsVersion}:${game.economy.wagonCapacity}:${cars.length}:${cars[0].id}:${cars[cars.length - 1].id}:${line?.name ?? ""}`;
    if (key === this.summaryKey) return;
    this.summaryKey = key;
    if (engineId !== -1) {
      // Its top speed by its engines, against the classic's (Sandbox's are all the classic's); too heavy to move, none said.
      const l = engineLoad(game.world, found.train);
      const speed = mode !== "game" ? 1 : l.cars > l.pulls || l.engines.length === 0 ? 0 : Math.min(...l.engines.map((e) => e.speed));
      // (Its line's name isn't said again where the card's route section says it.)
      const s = trainSummary(
        cars.map((c) => this.summaryCar(c)),
        speed,
        mode === "sandbox" || this.host.progress().learned.has("routes") ? "" : lineLabel(line?.name ?? ""),
        mode === "game" ? ridersTo(game.world, cars.filter((c) => c.kind === "passenger").map((c) => c.id)) : "",
        topped,
      );
      hud.setEngineSummary(s.about, s.load);
      hud.setCarGoods(null);
    } else {
      const car = cars[found.index];
      const room = car.kind === "passenger" ? (game.economy.seatsOf?.(car.id) ?? 0) : game.economy.wagonCapacity;
      // (What it carries, as switched on on its card; all switched off, all it could, beside "Carries nothing".)
      const all = CARRIES[car.kind];
      const on = all?.filter((k) => game.economy.carTakes(car.id, k));
      const carries = on && on.length > 0 ? on : all;
      hud.setCarLoad(car.kind === "passenger" && room === 0 ? "" : carries || car.kind === "passenger" ? carLoadWords(this.summaryCar(car), room, carries) : "");
      // A wagon carrying more than one kind of goods: which of them it takes, on or off each.
      hud.setCarGoods(
        all && all.length > 1
          ? { rows: all.map((k) => ({ kind: k, on: game.economy.carTakes(car.id, k) })), same: cars.some((c) => c.kind === car.kind && c.id !== car.id) }
          : null,
      );
    }
  }
}

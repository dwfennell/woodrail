import { colourLabel, lineLabel } from "./line-name";
import { Vector3 } from "three";
import { CARGO, GOODS_ICON, isStore as isStoreRole, RECIPES, storeModeOf, type CargoKind, type RouteStopDef } from "../economy";
import type { Editor } from "../editor/editor";
import { PlaceRings } from "../render/place-rings";
import { ribbonScale, RouteView, type DiscSpec, type GapSpec, type InsertSpec, type RibbonSpec } from "../render/route-view";
import { viaDone } from "../routing/via";
import { getPieceDef, pathLength, type Layout } from "../track";
import type { Hud } from "../ui/hud";
import { LINE_TALLY_TICKS } from "../economy/economy";
import { HaulLog } from "../economy/history";
import { flipCursor, SIM_DT, trainKey, type Cursor } from "../sim";
import { LineSheet, type SheetFree, type SheetStop, type SheetTrain } from "../ui/line-sheet";
import { wouldRepeat } from "../ui/route-drag";
import type { EngineCardController } from "./engine-card-controller";
import { APART_FIX, engineView, trainState } from "./engine-status";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import { lineSummary, waitingWords, whereWords, type LineSummary } from "./line-details";
import { HEALTH_WORDS, lineHealth, type LineHealth } from "./line-health";
import { actionOf, goodWords, inkOn, loadsWords, passSentence, stopSentences, ticksOf } from "./line-sheet-text";
import {
  bestInsert,
  createLine,
  deleteLine,
  editLine,
  editLineById,
  inTheWayOf,
  insertStop,
  joinLine,
  keepAt,
  legStop,
  LINE_COLOURS,
  LINE_NAME_MAX,
  lineOf,
  MAX_VIAS,
  moveStop,
  nextColour,
  railwaysOf,
  recolourLine,
  renameLine,
  restoreLines,
  reverseLine,
  reverseStops,
  sameLines,
  snapshotLines,
  stopApart,
  takeOffLine,
  trainsOn,
  turnTrains,
} from "./lines";
import type { LinesViewController } from "./lines-view-controller";
import type { GameMode } from "./modes";
import type { Progress } from "./progress";
import { aheadRuns, legFromCursor, nearestAhead, pinnedBlocking, pointOnPath, runsLength, stopCursors, viaLegs, type PathRun } from "./route-path";
import { planIcons } from "./route-plan-text";
import { lostStopName, lostStopWords, placeName, routeStops } from "./route-stops";
import { stripCars } from "./train-strip";
import { givesBlockText, storeBlockText, storeStopText } from "./warehouse-text";
import { say, tr, trn } from "../i18n";

const JOIN_SHOWN = 3;
const LEAVE_ASK_MS = 4000;
const STOP_HINT_KEY = "woodrail.hint.stopOptions";
const STORE_HINT_KEY = "woodrail.hint.storeStop";
const DRAG_HINT_KEY = "woodrail.hint.stopDrag";
const NEAR_PLACES = 1100;
const NEAR_COUNT = 3;
const NEAR_MIN = 2;
const FRAME_MAX = 4200;
const AHEAD = 700;
const WAY_NOTE_MS = 6000;
const GAP_SEARCH = 3000;

export interface RoutesHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly interaction: Interaction;
  readonly editor: () => Editor;
  readonly mode: () => GameMode;
  readonly progress: () => Progress;
  readonly engineCard: () => EngineCardController;
  readonly linesCtrl: () => LinesViewController;
  readonly pieceSpot: (pieceId: number) => Vector3 | null;
  readonly trainFront: (carId: number) => Cursor | null;
  readonly trainSpot: (carId: number) => Vector3 | null;
  readonly frameInRoom: (points: Vector3[], minDistance: number, maxDistance?: number, mustShow?: number, theta?: number) => void;
  readonly inRoom: (points: readonly Vector3[], margin?: number) => boolean;
  readonly showWithEngine: (carId: number, points: Vector3[]) => void;
  readonly onRingReversed: () => void;
  readonly scheduleSave: () => void;
  readonly loadFlag: (key: string) => boolean;
  readonly saveFlag: (key: string) => void;
}

/**
 * Manages route/line setup & editing UI: `LineSheet` state machine, planning mode (`setPlanning` / `donePlanning`),
 * engine-card read-only route display (`showRoute`), 3D route ribbons/discs/insert-pegs/place-rings (`showRibbon` /
 * `showLineAlone` / `animateDiscs`), desktop planning keyboard shortcuts, and route camera framing.
 */
export class RoutesController {
  private routeShown = "";
  private _planning = false;
  private joinOpen = -1;
  private _stopPicked = -1;
  private viaPicked: { k: number; i: number } | null = null;
  private viaAsked = false;
  private insertAt = -1;
  private sheetFits = false;
  private justAdded: { key: string; k: number; text: string; toEnd: boolean } | null = null;

  private _sheetLine = -1;
  private _sheetEngine = -1;
  private sheetChosen = false;
  private _sheetFromLines = false;
  private sheetTab: "stops" | "trains" = "stops";
  private trainPicked = -1;
  private sheetMenu = false;
  private sheetPalette = false;
  private sheetRenaming = false;
  private sheetDeleteAsked = false;
  private readonly lineSheet: LineSheet;

  private freeCache = { key: "", at: 0, free: [] as number[] };
  private sheetKey = "";
  private sheetAt = 0;
  private pegSpots: Vector3[] = [];

  private stopHintSeen: boolean;
  private storeHintSeen: boolean;
  private dragHintSeen: boolean;
  private nextDrawn = { carId: -1, next: -1 };

  private cantReachText: string | null = null;
  private routeView: RouteView | null = null;
  private routeLayout: Layout | null = null;
  private ribbonKey = "";
  private readonly placeRings = new PlaceRings();
  private ringsKey = "";
  private lapFor: { carId: number; track: number; stops: string; pieces: ReadonlySet<number>; mm: number } = { carId: -1, track: -1, stops: "", pieces: new Set(), mm: 0 };
  private toldShortcut = -1;
  private wayFor = { carId: -1, line: -1, stops: "", next: -1, track: -1, runs: "" };
  private wayNote = { carId: -1, until: 0 };
  private ribbonFor = { carId: -1, stops: "", next: -1 };
  private nudgedFor = -1;
  private discsMoving = false;

  constructor(private readonly host: RoutesHost) {
    this.stopHintSeen = host.loadFlag(STOP_HINT_KEY);
    this.storeHintSeen = host.loadFlag(STORE_HINT_KEY);
    this.dragHintSeen = host.loadFlag(DRAG_HINT_KEY);
    host.game.scene.add(this.placeRings.group);

    this.lineSheet = new LineSheet(host.hud.root, {
      done: () => this.donePlanning(),
      openTrain: (e) => {
        this.trainPicked = this.trainPicked === e ? -1 : e;
        this._stopPicked = -1;
        this.viaPicked = null;
        this.showSheet();
      },
      open: (k) => {
        this._stopPicked = this._stopPicked === k ? -1 : k;
        this.viaPicked = null;
        this.viaAsked = false;
        const line = this.host.game.economy.lines.get(this._sheetLine);
        if (!this.storeHintSeen && line && this.isStoreAt(line.stops[k]?.depotId ?? -1)) {
          this.storeHintSeen = true;
          this.host.saveFlag(STORE_HINT_KEY);
        }
        if (!this.stopHintSeen) {
          this.stopHintSeen = true;
          this.host.saveFlag(STOP_HINT_KEY);
        }
        this.showSheet();
      },
      openVia: (k, i) => {
        this.viaPicked = this.viaPicked?.k === k && this.viaPicked.i === i ? null : { k, i };
        this._stopPicked = -1;
        this.showSheet();
        const piece = this.host.game.economy.lines.get(this._sheetLine)?.stops[k]?.via?.[i];
        if (this.viaPicked && piece !== undefined) this.showVia(this._sheetEngine, piece);
      },
      ticks: (k, drop, pick) => {
        const g = this.host.game;
        const line = g.economy.lines.get(this._sheetLine);
        const st = line?.stops[k];
        if (!line || !st) return;
        const action = actionOf(drop, pick);
        if (action) return this.sheetEdit((l) => ((l[k].action = action), action === "drop" && delete l[k].waitFill));
        // Neither: the train passes by (a via point on the way from the stop before), where it can.
        const piece = g.economy.depot(st.depotId)?.pieceId;
        if (line.stops.length <= 2 || piece === undefined || !g.layout.getPiece(piece)) return this.host.hud.toast(tr("A stop must drop or pick up: pass by needs 3 stops or more"), false, 2500);
        this.sheetEdit((l) => this.passBy(l, k));
        this._stopPicked = -1;
        this.host.hud.toast(tr("Passes by {place} now, without stopping", { place: placeName(g.world, st.depotId) }), false, 2500);
      },
      wait: (k) => this.sheetEdit((l) => (l[k].waitFill = !l[k].waitFill)),
      move: (k, to) => this.moveSheetStop(k, to),
      remove: (k) => this.removeSheetStop(k),
      viaStop: (k, i) => {
        const g = this.host.game;
        const piece = g.economy.lines.get(this._sheetLine)?.stops[k]?.via?.[i];
        const depot = piece === undefined ? undefined : g.economy.depotAtPiece(piece);
        if (!depot) return;
        this.sheetEdit((l) => {
          const after = l[k].via!.splice(i);
          after.shift();
          if (l[k].via!.length === 0) delete l[k].via;
          l.splice(k + 1, 0, { depotId: depot.id, action: "auto", ...(after.length > 0 ? { via: after } : {}) });
        });
        this.viaPicked = null;
        this._stopPicked = k + 1;
        this.showSheet();
      },
      viaRemove: (k, i) => this.removeSheetVia(k, i),
      askVia: () => {
        this.viaAsked = !this.viaAsked;
        this.viaPicked = null;
        this._stopPicked = -1;
        this.insertAt = -1;
        this.showSheet();
      },
      insert: (k) => {
        this.insertAt = this.insertAt === k + 1 ? -1 : k + 1;
        this.viaAsked = false;
        this.viaPicked = null;
        this._stopPicked = -1;
        this.justAdded = null;
        this.showSheet();
      },
      addedToEnd: () => {
        const g = this.host.game;
        const j = this.justAdded;
        const line = g.economy.lines.get(this._sheetLine);
        if (!j || !line || this.stopsKey(line.stops) !== j.key) return;
        const depotId = line.stops[j.k].depotId;
        // (Its via points go back to the stop before, as they were; at the end it goes on by the last stop's.)
        this.sheetEdit((l) => {
          const [st] = l.splice(j.k, 1);
          const prev = l[(j.k - 1 + l.length) % l.length];
          if (st.via) prev.via = [...(prev.via ?? []), ...st.via];
          delete st.via;
          l.push(st);
        });
        const stops = g.economy.lines.get(this._sheetLine)?.stops ?? [];
        this.justAdded = { key: this.stopsKey(stops), k: stops.length - 1, text: tr("Moved {place} to the end, after {before}", { place: placeName(g.world, depotId), before: placeName(g.world, stops.at(-2)?.depotId ?? -1) }), toEnd: false };
        this.showSheet();
      },
      addedUndo: () => {
        this.justAdded = null;
        this.host.interaction.undo();
        this.showRoute();
        this.showSheet();
        // (The line, and its + pegs, in view again: as after any edit.)
        requestAnimationFrame(() => {
          this.showRibbon();
          this.frameSheet();
        });
      },
      startRename: () => {
        this.sheetRenaming = true;
        this.sheetPalette = false;
        this.sheetMenu = false;
        this.showSheet();
      },
      rename: (name) => {
        this.sheetRenaming = false;
        // (The name the game gave it, left as it was shown: not a name typed.)
        const was = this.host.game.economy.lines.get(this._sheetLine)?.name ?? "";
        if (this._sheetLine !== -1 && name.trim() && name.trim() !== lineLabel(was)) {
          renameLine(this.host.game.economy, this._sheetLine, name);
          this.host.linesCtrl().linesChanged();
        }
        this.showSheet();
      },
      togglePalette: () => {
        this.sheetPalette = !this.sheetPalette;
        this.sheetMenu = false;
        this.showSheet();
      },
      recolour: (colour) => {
        if (this._sheetLine !== -1) {
          recolourLine(this.host.game.economy, this._sheetLine, colour);
          this.host.linesCtrl().linesChanged();
        }
        this.sheetPalette = false;
        this.showSheet();
      },
      toggleMenu: () => {
        this.sheetMenu = !this.sheetMenu;
        this.sheetPalette = false;
        this.sheetDeleteAsked = false;
        this.showSheet();
      },
      copy: () => {
        const g = this.host.game;
        const line = g.economy.lines.get(this._sheetLine);
        if (!line) return;
        let id = -1;
        this.routeEdit(() => {
          id = createLine(
            g.economy,
            line.stops.map((s) => ({ ...s, ...(s.via ? { via: [...s.via] } : {}) })),
          ).id;
        });
        this.host.linesCtrl().linesChanged();
        if (id !== -1) this.openLineSheet(id, { tab: "trains", fromLines: this._sheetFromLines });
      },
      reverse: () => {
        this.sheetMenu = false;
        if (this._sheetLine !== -1) this.reverseWithTrains(this._sheetLine);
        this.showSheet();
      },
      remove_line: () => {
        const g = this.host.game;
        const line = g.economy.lines.get(this._sheetLine);
        if (!line) return;
        if (!this.sheetDeleteAsked) {
          this.sheetDeleteAsked = true;
          this.showSheet();
          window.setTimeout(() => {
            if (!this.sheetDeleteAsked) return;
            this.sheetDeleteAsked = false;
            if (this._planning) this.showSheet();
          }, LEAVE_ASK_MS);
          return;
        }
        this.sheetDeleteAsked = false;
        const name = lineLabel(line.name);
        this.routeEdit(() => deleteLine(g.economy, line.id));
        this.host.hud.toast(tr("{line} deleted: its trains go anywhere now (Undo brings it back)", { line: name }), false, 3000);
        this.host.linesCtrl().linesChanged();
        this._sheetLine = -1;
        this.donePlanning();
      },
      showTrain: (engine) => {
        const at = this.host.trainSpot(engine);
        if (at) this.host.frameInRoom([at, at.clone().add(new Vector3(200, 0, 200))], 600);
      },
      trainCard: (engine) => {
        // (The train's own card, with all its actions: the sheet closes for it, as a tap on the train would.)
        this.setPlanning(false);
        this.host.interaction.openEngineCard(engine);
        this.showRoute();
      },
      takeOff: (engine) => {
        this.takeTrainOff(engine);
        // (The sheet stays its card's, if it came from one: Done goes back to that card.)
        this.showSheet();
      },
      addTrain: (engine) => {
        const g = this.host.game;
        const line = g.economy.lines.get(this._sheetLine);
        if (!line) return;
        this.routeEdit(() => joinLine(g.economy, engine, line.id));
        // (A train standing with its lever off sets off, as the Telegraph's call home does: put on a line from its sheet,
        // a player expects it to run it. A free train taken off a line stood still on it and never left, 2026-12-06.)
        const found = g.sim.findCar(engine);
        const car = found?.train.cars[found.index];
        if (car && car.lever === 0 && line.stops.length >= 2 && found.train.cars.every((c) => c.kind !== "engine" || c.lever === 0)) g.sim.setLever(engine, car.facing);
        this.host.hud.toast(tr("{train} runs {line} now", { train: g.sim.nameOf(engine), line: lineLabel(line.name) }), false, 2500);
        this.host.linesCtrl().linesChanged();
        this.showSheet();
      },
      show: () => {
        this.sheetMenu = false;
        this.frameSheet(true);
        this.showSheet();
      },
      learnMore: () => {
        this.sheetMenu = false;
        this.showSheet();
        this.host.hud.showExplainer("routes");
      },
    });

    // Keys for the line sheet while planning on a desktop (audit F19): Enter for Done; with a stop or via picked,
    // Delete/Backspace removes it and ←/↑ or →/↓ moves a stop (one undo step each). Taken before the editor's Delete
    // and the view's arrow keys.
    window.addEventListener(
      "keydown",
      (e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (!this._planning || tag === "INPUT" || tag === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
        const take = () => {
          e.preventDefault();
          e.stopImmediatePropagation();
        };
        if (e.key === "Enter" && tag !== "BUTTON") {
          take();
          this.donePlanning();
        } else if (e.key === "Delete" || e.key === "Backspace") {
          if (this._stopPicked >= 0) {
            take();
            this.removeSheetStop(this._stopPicked);
          } else if (this.viaPicked) {
            take();
            this.removeSheetVia(this.viaPicked.k, this.viaPicked.i);
          }
        } else if ((e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowDown") && this._stopPicked >= 0) {
          take();
          const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
          this.moveSheetStop(this._stopPicked, this._stopPicked + dir);
        }
      },
      { capture: true },
    );
  }

  get planning(): boolean {
    return this._planning;
  }
  get sheetOpen(): boolean {
    return this.lineSheet.open;
  }
  get sheetLine(): number {
    return this._sheetLine;
  }
  get sheetEngine(): number {
    return this._sheetEngine;
  }
  get sheetFromLines(): boolean {
    return this._sheetFromLines;
  }
  get stopPicked(): number {
    return this._stopPicked;
  }
  get routeViewShown(): readonly RibbonSpec[] {
    return this.routeView?.shown ?? [];
  }
  get routeViewLaneLength(): number {
    return this.routeView?.laneLength ?? 0;
  }

  clearSelection(): void {
    this._stopPicked = -1;
    this.viaPicked = null;
    this.showRoute();
  }

  clearRouteShown(): void {
    this.routeShown = "";
  }

  routeChanged(): void {
    this.ribbonKey = "";
  }

  private stopsKey(stops: readonly RouteStopDef[]): string {
    return stops.map((st) => `${st.depotId}${st.action}${st.waitFill ? "w" : ""}${st.via ? `.${st.via.join(".")}` : ""}`).join(",");
  }

  private isStoreAt(depotId: number): boolean {
    const role = this.host.game.economy.depot(depotId)?.role;
    return !!role && isStoreRole(role);
  }

  private pathLengthOf(pieceId: number): number {
    const p = this.host.game.layout.getPiece(pieceId);
    return p ? pathLength(getPieceDef(p.type, p.flipped).paths[0].geom) : 0;
  }

  private passBy(l: RouteStopDef[], k: number): void {
    const piece = this.host.game.economy.depot(l[k].depotId)?.pieceId;
    const prev = l[(k - 1 + l.length) % l.length];
    prev.via = [...(prev.via ?? []), ...(piece !== undefined ? [piece] : []), ...(l[k].via ?? [])].slice(0, MAX_VIAS);
    l.splice(k, 1);
  }

  private takeTrainOff(engine: number): void {
    const g = this.host.game;
    const line = lineOf(g.economy, engine);
    if (!line) return;
    // (Each engine's lever as it was: put back on undo, where the train's still standing.)
    const levers = new Map<number, -1 | 0 | 1>();
    for (const car of g.sim.findCar(engine)?.train.cars ?? []) if (car.kind === "engine") levers.set(car.id, car.lever);
    this.routeEdit(
      () => takeOffLine(g.economy, engine),
      () => {
        const at = g.sim.findCar(engine);
        if (!at) return;
        if (g.economy.lineIdOf.has(engine)) {
          g.economy.stopsClear.delete(engine);
          if (at.train.cars.every((c) => c.kind !== "engine" || c.lever === 0)) for (const car of at.train.cars) if (car.kind === "engine") g.sim.setLever(car.id, levers.get(car.id) ?? 0);
        } else g.economy.stopClearOfPoints(engine);
        this.host.linesCtrl().linesChanged();
      },
    );
    const off = { train: g.sim.nameOf(engine), line: lineLabel(line.name) };
    const train = g.sim.findCar(engine)?.train;
    if (train && train.speed < 1) {
      const blocks = inTheWayOf(g.economy, engine, line.id);
      this.host.hud.toast(
        blocks.length > 0
          ? trn(blocks.length, "{train} is off {line}, stopped on its track: its other train can't get by. Move it, or Undo puts it back", "{train} is off {line}, stopped on its track: its other {n} trains can't get by. Move it, or Undo puts it back", off)
          : tr("{train} is off {line}, stopped and run by hand (Undo puts it back)", off),
        false,
        blocks.length > 0 ? 6000 : 3000,
      );
    } else {
      this.host.hud.toast(tr("{train} is off {line}, stopped and run by hand (Undo puts it back)", off), false, 3000);
      this.watchParked(engine, line.id);
    }
    this.host.linesCtrl().linesChanged();
  }

  private watchParked(engine: number, lineId: number, tries = 60): void {
    setTimeout(() => {
      const g = this.host.game;
      const train = g.sim.findCar(engine)?.train;
      if (!train || g.economy.lineIdOf.has(engine) || tries <= 0) return;
      if (train.cars.some((c) => c.kind === "engine" && c.lever !== 0)) return g.economy.stopsClear.has(engine) ? this.watchParked(engine, lineId, tries - 1) : undefined;
      if (train.speed >= 1) return this.watchParked(engine, lineId, tries - 1);
      const line = g.economy.lines.get(lineId);
      const blocks = inTheWayOf(g.economy, engine, lineId);
      if (line && blocks.length > 0) this.host.hud.toast(trn(blocks.length, "{train} stopped on {line}'s track: its other train can't get by. Move it, or Undo puts it back", "{train} stopped on {line}'s track: its other {n} trains can't get by. Move it, or Undo puts it back", { train: g.sim.nameOf(engine), line: lineLabel(line.name) }), false, 6000);
    }, 500);
  }

  private routeEdit(change: () => void, then?: () => void): void {
    const economy = this.host.game.economy;
    const before = snapshotLines(economy);
    change();
    const after = snapshotLines(economy);
    if (sameLines(before, after)) return;
    const ed = this.host.editor();
    ed.recordRoutes({
      undo: () => {
        restoreLines(economy, before, after);
        then?.();
      },
      redo: () => {
        restoreLines(economy, after, before);
        then?.();
      },
    });
    this.host.hud.setHistory(ed.canUndo, ed.canRedo);
  }

  /**
   * Open the sheet on line `id` (−1: a new line, made at its first stop) with no train's card: from the Lines list, a
   * copy, or + New line.
   */
  openLineSheet(id: number, opts: { tab?: "stops" | "trains"; fromLines?: boolean; open?: number; menu?: boolean } = {}): void {
    if (this._planning) this.setPlanning(false);
    this.host.linesCtrl().close();
    this.host.interaction.clearSelection();
    this.host.hud.hideCards();
    this._sheetLine = id;
    this._sheetEngine = -1;
    this._sheetFromLines = opts.fromLines ?? false;
    this.sheetTab = opts.tab ?? "stops";
    this.sheetChosen = true;
    this.setPlanning(true);
    if (opts.open !== undefined) this._stopPicked = opts.open;
    if (opts.menu) this.sheetMenu = true;
    this.showSheet();
  }

  private sheetEdit(change: (l: RouteStopDef[]) => void): void {
    const g = this.host.game;
    this.routeEdit(() => {
      if (this._sheetLine !== -1 && g.economy.lines.has(this._sheetLine)) {
        if (!editLineById(g.economy, this._sheetLine, change)) this._sheetLine = -1;
      } else if (this._sheetEngine !== -1 && g.sim.findCar(this._sheetEngine)) {
        this._sheetLine = editLine(g.economy, this._sheetEngine, change)?.id ?? -1;
      } else {
        const stops: RouteStopDef[] = [];
        change(stops);
        this._sheetLine = stops.length > 0 ? createLine(g.economy, stops).id : -1;
      }
    });
    this.showSheet();
    this.showRoute();
    this.host.linesCtrl().linesChanged();
  }

  private moveSheetStop(k: number, to: number): void {
    const line = this.host.game.economy.lines.get(this._sheetLine);
    if (!line || to < 0 || to >= line.stops.length || to === k) return;
    if (wouldRepeat(line.stops.map((st) => st.depotId), k, to)) return this.host.hud.toast(tr("Not there: the same place twice in a row is one stop"), false, 2500);
    if (!this.dragHintSeen) {
      this.dragHintSeen = true;
      this.host.saveFlag(DRAG_HINT_KEY);
    }
    this.sheetEdit((l) => moveStop(l, k, to));
    this._stopPicked = this._stopPicked === k ? to : this._stopPicked;
    this.showSheet();
  }

  private removeSheetStop(k: number): void {
    const line = this.host.game.economy.lines.get(this._sheetLine);
    if (!line || k < 0 || k >= line.stops.length) return;
    this.sheetEdit((l) => {
      const via = l[k].via;
      if (via && l.length > 1) {
        const prev = l[(k - 1 + l.length) % l.length];
        prev.via = [...(prev.via ?? []), ...via];
      }
      l.splice(k, 1);
    });
    this._stopPicked = -1;
    this.showSheet();
  }

  private removeSheetVia(k: number, i: number): void {
    const line = this.host.game.economy.lines.get(this._sheetLine);
    if (!line || !line.stops[k]?.via?.[i]) return;
    this.sheetEdit((l) => {
      l[k].via!.splice(i, 1);
      if (l[k].via!.length === 0) delete l[k].via;
    });
    this.viaPicked = null;
    this.showSheet();
  }

  private reverseWithTrains(id: number): void {
    const g = this.host.game;
    const linesCtrl = this.host.linesCtrl();
    const line = g.economy.lines.get(id);
    if (!line || line.stops.length < 2) return;
    if (trainsOn(g.economy, id).length === 0) {
      this.routeEdit(() => editLineById(g.economy, id, reverseStops));
      this.host.hud.toast(tr("{line} runs the other way round now", { line: lineLabel(line.name) }), false, 2500);
      linesCtrl.linesChanged();
      return;
    }
    let out: ReturnType<typeof reverseLine> = null;
    this.routeEdit(
      () => (out = reverseLine(g.economy, id)),
      () => {
        const turned = out?.turned ?? [];
        if (turned.length > 0) turnTrains(g.economy, id, turned);
        linesCtrl.lineNotes.delete(id);
      },
    );
    const r = out as ReturnType<typeof reverseLine>;
    if (!r) return;
    linesCtrl.lineNotes.delete(id);
    if (r.ring) this.host.onRingReversed();
    if (r.stuck.length > 0) {
      linesCtrl.lineNotes.set(id, { order: linesCtrl.stopOrder(id), engines: r.stuck.map((s) => s.engine), text: linesCtrl.notTurnedText(r.stuck) });
      this.host.hud.toast(trn(r.stuck.length, "{line} runs the other way round now, but one train couldn't be turned round: see why under it in Lines", "{line} runs the other way round now, but {n} trains couldn't be turned round: see why under it in Lines", { line: lineLabel(line.name) }), false, 4000);
    } else if (r.turned.length > 0) this.host.hud.toast(trn(r.turned.length, "{line} runs the other way round now: its train turned round", "{line} runs the other way round now: its {n} trains turned round", { line: lineLabel(line.name) }), false, 2500);
    else this.host.hud.toast(tr("{line} runs the other way round now", { line: lineLabel(line.name) }), false, 2500);
    linesCtrl.linesChanged();
  }

  private blockedTexts(stops: readonly RouteStopDef[], plan: ReturnType<Game["economy"]["routePlan"]>): Set<string> {
    const g = this.host.game;
    const blocked = new Set<string>();
    let names: ReturnType<typeof routeStops> | undefined;
    stops.forEach((st, k) => {
      const d = plan[k] && (plan[k].notDrops.length || plan[k].notPicks.length) ? g.economy.depot(st.depotId) : undefined;
      if (!d) return;
      if (!isStoreRole(d.role)) {
        const name = placeName(g.world, d.id);
        if (RECIPES[d.role].gives.every((good) => storeModeOf(d, good) === "off")) blocked.add(givesBlockText(name, null));
        else for (const good of plan[k].notPicks) blocked.add(givesBlockText(name, good));
        return;
      }
      names ??= routeStops(g.world);
      const name = names.find((s) => s.depotId === d.id)?.name ?? tr("The warehouse");
      for (const good of plan[k].notDrops) blocked.add(storeBlockText(true, good, storeModeOf(d, good), name));
      for (const good of plan[k].notPicks) blocked.add(storeBlockText(false, good, storeModeOf(d, good), name));
    });
    return blocked;
  }

  healthOf(id: number): LineHealth {
    const g = this.host.game;
    const why = this.host.engineCard().whyCantMove();
    const states = trainsOn(g.economy, id).flatMap((e) => {
      const found = g.sim.findCar(e);
      return found ? [trainState(g.sim, g.economy, found.train, found.train.cars[found.index].lever, why)] : [];
    });
    return lineHealth(states);
  }

  private carriesWords(id: number): string {
    const g = this.host.game;
    const line = g.economy.lines.get(id);
    if (!line) return "";
    const goods = [...new Set(g.economy.routePlan(line.stops).flatMap((p) => p.picks))];
    const loads = loadsWords(g.economy.lineLoadsLately(id));
    const named = goods.slice(0, 3).map(goodWords).join(", ");
    const what = goods.length === 0 ? "" : goods.length > 3 ? tr("Carries {goods} +{n} more", { goods: named, n: goods.length - 3 }) : tr("Carries {goods}", { goods: named });
    return [what, loads].filter(Boolean).join(" · ");
  }

  /**
   * The sheet's summary of line `id`: its trains and stops, a round trip (the line's own laps, `Spacing`), what its
   * trains unloaded in the last month (the line tally) and the people they set down and coins they were paid then (their
   * delivery history), and its health with the first train that isn't moving as why. Asked as the sheet's key changes
   * (a few times a second at most while a train runs), never per frame.
   */
  private summaryOf(id: number, stops: number, trains: readonly SheetTrain[], health: LineHealth): LineSummary {
    const g = this.host.game;
    const from = g.economy.history.clock() - LINE_TALLY_TICKS * SIM_DT;
    let people = 0;
    let coins = 0;
    for (const t of trains) {
      const found = g.sim.findCar(t.engine);
      if (!found) continue;
      const s = HaulLog.summary(g.economy.history.trains.get(trainKey(found.train)), from);
      people += s.people;
      coins += s.coins;
    }
    const worst = trains.find((t) => t.health === "stuck") ?? (health === "waiting" ? trains.find((t) => t.health === "waiting") : undefined);
    return lineSummary({
      trains: trains.length,
      stops,
      lapSeconds: g.economy.spacing.lapSeconds(id),
      loads: g.economy.lineLoadsLately(id),
      people,
      coins,
      health,
      ...(worst ? { worst: { name: worst.name, status: worst.status } } : {}),
    });
  }

  /** What's waiting at a stop for its line to pick up: "🪵 12 · 🧑 4", or "". */
  private waitingAt(depotId: number, picks: readonly CargoKind[], coaches: boolean): string {
    const d = this.host.game.economy.liveDepot(depotId);
    if (!d) return "";
    return waitingWords(
      picks.map((k) => ({ icon: GOODS_ICON[k], n: d.piles[CARGO[k].index] ?? 0 })),
      coaches ? d.waiting : 0,
    );
  }

  private freeFor(id: number, most = 3): number[] {
    const g = this.host.game;
    const line = g.economy.lines.get(id);
    if (!line) return [];
    const pieces = line.stops.flatMap((st) => {
      const d = g.economy.liveDepot(st.depotId);
      return d ? g.economy.reachableTracks(d) : [];
    });
    const linesCtrl = this.host.linesCtrl();
    return linesCtrl
      .freeTrains((e) => {
        const front = this.host.trainFront(e);
        return !!front && pieces.some((p) => legFromCursor(g.layout, front, p) !== null);
      }, linesCtrl.linePlaces(id))
      .slice(0, most);
  }

  private freeCached(id: number): number[] {
    const g = this.host.game;
    const key = `${id}|${g.trackVersion}|${g.layout.switchesVersion}.${g.layout.signalsVersion}|${g.sim.trainCount}|${g.economy.lineIdOf.size}|${g.economy.lines.get(id)?.stops.map((s) => s.depotId).join(",")}`;
    const now = performance.now();
    if (key !== this.freeCache.key || now - this.freeCache.at > 1000) this.freeCache = { key, at: now, free: this.freeFor(id) };
    return this.freeCache.free;
  }

  showSheet(): void {
    const g = this.host.game;
    if (!this._planning) {
      if (this.lineSheet.open) this.lineSheet.close();
      this.sheetKey = "";
      return;
    }
    const line = this._sheetLine === -1 ? undefined : g.economy.lines.get(this._sheetLine);
    if (this._sheetLine !== -1 && !line) this._sheetLine = -1;
    const engines = line ? trainsOn(g.economy, line.id) : [];
    const now = performance.now();
    const key = `${this._sheetLine}|${this._sheetEngine}|${line ? `${line.name}|${line.colour}|${line.stops.map((st) => `${st.depotId}${st.action}${st.waitFill ? "w" : ""}${st.via ? `.${st.via.join(".")}` : ""}`).join(",")}` : ""}|${g.economy.plansVersion}|${g.trackVersion}|${this.sheetTab}|${this._stopPicked}|${this.viaPicked ? `${this.viaPicked.k}.${this.viaPicked.i}` : ""}|${this.viaAsked}|${this.sheetMenu}|${this.sheetPalette}|${this.sheetRenaming}|${this.sheetDeleteAsked}|${engines.join(",")}|${g.economy.lineIdOf.size}|${engines.length > 0 ? g.economy.routeOf(engines[0])?.next : ""}|${this.insertAt}|${this.justAdded?.text ?? ""}|${this.trainPicked}|${g.sim.trainCount}`;
    if (key === this.sheetKey && (g.paused || now - this.sheetAt < (engines.length === 0 ? 1000 : 250))) return;
    this.sheetKey = key;
    this.sheetAt = now;
    const names = routeStops(g.world);
    const nameOf = (id: number) => names.find((st) => st.depotId === id)?.name ?? lostStopName(g.world, id);
    const stops = line?.stops ?? [];
    const plan = g.economy.routePlan(stops);
    const stopNames = stops.map((st) => nameOf(st.depotId));
    const r = engines.length > 0 ? g.economy.routeOf(engines[0]) : undefined;
    // (A line whose trains have coaches: the people waiting at its stations count as waiting for it too.)
    const coaches = engines.some((e) => g.sim.findCar(e)?.train.cars.some((c) => c.kind === "passenger"));
    const sheetStops: SheetStop[] = stops.map((st, k) => {
      const named = /^(.*\S) (\d+)$/.exec(stopNames[k]);
      const { drop, pick } = ticksOf(st.action);
      const said = this._stopPicked === k ? stopSentences(k, plan, stopNames) : { drops: [], picks: [] };
      const piece = g.economy.depot(st.depotId)?.pieceId;
      return {
        name: named ? named[1] : stopNames[k],
        ...(named ? { placeNum: named[2] } : {}),
        drop,
        pick,
        waitFill: !!st.waitFill,
        drops: (plan[k]?.drops ?? []).map(goodWords),
        picks: (plan[k]?.picks ?? []).map(goodWords),
        passes: (plan[k]?.passes ?? []).map(goodWords),
        sentences: [...said.drops, ...said.picks, ...(this._stopPicked === k ? passSentence(stopNames[k], plan[k]?.passes ?? []) : [])],
        next: r?.next === k,
        lost: !names.some((x) => x.depotId === st.depotId),
        canPass: stops.length > 2 && piece !== undefined && !!g.layout.getPiece(piece),
        ...(this.isStoreAt(st.depotId) ? { note: storeStopText(st.action) } : {}),
        waiting: this.waitingAt(st.depotId, plan[k]?.picks ?? [], coaches),
        vias: (st.via ?? [])
          .filter((v) => g.layout.getPiece(v))
          .map((v) => {
            const d = g.economy.depotAtPiece(v);
            return { name: d ? nameOf(d.id) : "", stop: !!d };
          }),
      };
    });
    const insertAfter = this._stopPicked >= 0 && this._stopPicked < stops.length - 1 ? stopNames[this._stopPicked] : "";
    if (this.justAdded && (!line || this.stopsKey(stops) !== this.justAdded.key)) this.justAdded = null;
    if (this.insertAt > stops.length) this.insertAt = -1;
    const hint = this.viaAsked
      ? tr("Now tap the track or place to pass by")
      : this.insertAt > 0
        ? this.insertAt < stops.length
          ? tr("Now tap a place: it goes between {place} and {next}", { place: stopNames[this.insertAt - 1], next: stopNames[this.insertAt] })
          : tr("Now tap a place: it goes at the end, after {place}", { place: stopNames[this.insertAt - 1] })
        : stops.length === 0
          ? tr("Tap places on the map (a station, a town or an industry), in the order to visit them")
          : insertAfter
            ? tr("Places you tap now go after {place}", { place: insertAfter })
            : this.sheetFits && stops.length >= 2
              ? tr("Tap a place to add it where it fits, or + to choose where")
              : stops.length === 1
                ? tr("Tap + or a place on the map to add the next stop")
                : tr("Tap places on the map to add stops, or a stop above for its options");
    const warnings = [...(line ? this.blockedTexts(stops, plan) : [])];
    const lostNames = [...new Set(stops.filter((st) => !names.some((x) => x.depotId === st.depotId)).map((st) => lostStopName(g.world, st.depotId)))];
    for (const n of lostNames) warnings.push(lostStopWords(n));
    const notes = line && engines.length > 1 ? [tr("Changes the line for all {n} of its trains", { n: engines.length })] : [];
    const engineCard = this.host.engineCard();
    const trains: SheetTrain[] = engines.flatMap((e) => {
      const found = g.sim.findCar(e);
      if (!found) return [];
      const route = g.economy.routeOf(e);
      const h = lineHealth([trainState(g.sim, g.economy, found.train, found.train.cars[found.index].lever, engineCard.whyCantMove())]);
      const heading = route && stops.length > 0 ? route.next % stops.length : -1;
      return [
        {
          engine: e,
          name: g.sim.nameOf(e),
          status: engineView(g.sim, g.economy, e, (id) => nameOf(id), engineCard.whyCantMove(), (id) => engineCard.trainPlace(id)).status,
          heading,
          here: !!route?.at,
          health: h === "none" ? "moving" : h,
          where: heading >= 0 ? whereWords(stopNames[heading], !!route?.at) : "",
          stopName: heading >= 0 ? stopNames[heading] : "",
          cars: stripCars(found.train.cars, g.economy),
        },
      ];
    });
    if (this.trainPicked !== -1 && !engines.includes(this.trainPicked)) this.trainPicked = -1;
    const free: SheetFree[] = line
      ? this.freeCached(line.id).map((e) => {
          const at = engineCard.trainPlace(e);
          return { engine: e, name: g.sim.nameOf(e), where: at ? tr("near {place}", { place: at }) : tr("free||a train on no line") };
        })
      : [];
    const health = line ? this.healthOf(line.id) : "none";
    const summary = line ? this.summaryOf(line.id, stops.length, trains, health) : null;
    const colour = line?.colour ?? nextColour(g.economy).colour;
    this.lineSheet.show({
      id: line?.id ?? -1,
      name: lineLabel(line?.name ?? ""),
      colour,
      ink: inkOn(colour),
      focus: this.sheetTab,
      trainOpen: this.trainPicked,
      stops: sheetStops,
      open: this._stopPicked,
      openVia: this.viaPicked,
      trains,
      free,
      health,
      healthWords: say(HEALTH_WORDS[health]),
      summary,
      carries: line ? this.carriesWords(line.id) : "",
      hint,
      warnings,
      notes,
      viaAsked: this.viaAsked,
      insertAt: this.insertAt,
      added: this.justAdded && { k: this.justAdded.k, text: this.justAdded.text, toEnd: this.justAdded.toEnd },
      menu: this.sheetMenu,
      palette: this.sheetPalette,
      renaming: this.sheetRenaming,
      deleteAsked: this.sheetDeleteAsked,
      palettes: LINE_COLOURS.map((c) => ({ colour: c.colour, name: colourLabel(c.name) })),
      nameMax: LINE_NAME_MAX,
      forTrain: this._sheetEngine !== -1 && !line ? g.sim.nameOf(this._sheetEngine) : "",
    });
  }

  private sheetPoints(): Vector3[] {
    const g = this.host.game;
    const points: Vector3[] = [];
    if (this._sheetEngine !== -1) {
      const t = this.host.trainSpot(this._sheetEngine);
      if (t) points.push(t);
    }
    const middle = (pieceId: number): Vector3 | null => {
      const p = g.layout.getPiece(pieceId) ? pointOnPath(g.layout, pieceId, 0, this.pathLengthOf(pieceId) / 2) : null;
      return p ? new Vector3(p.x, p.y, p.z) : null;
    };
    for (const st of g.economy.lines.get(this._sheetLine)?.stops ?? []) {
      const spot = middle(g.economy.depot(st.depotId)?.pieceId ?? -1);
      if (spot) points.push(spot, spot.clone().setY(spot.y + 70));
      for (const v of st.via ?? []) {
        const at = middle(v);
        if (at) points.push(at);
      }
    }
    if (this._planning) points.push(...this.pegSpots);
    return points;
  }

  private frameSheet(always = false): void {
    const g = this.host.game;
    const points = this.sheetPoints();
    if (points.length === 1) points.push(points[0].clone().add(new Vector3(250, 0, 250)));
    if (points.length < 2 || (!always && this.host.inRoom(points))) return;
    this.host.frameInRoom(points, Math.min(g.camera.position.distanceTo(g.controls.target), 900), g.controls.maxDistance, points.length);
  }

  private insertPegs(line: { colour: string; stops: readonly RouteStopDef[] }, legs: readonly (readonly PathRun[] | null)[], lost: boolean): InsertSpec[] {
    const out = this.pegsOf(line, legs, lost);
    this.pegSpots = out.map((p) => new Vector3(p.x, p.y, p.z));
    return out;
  }

  private pegsOf(line: { colour: string; stops: readonly RouteStopDef[] }, legs: readonly (readonly PathRun[] | null)[], lost: boolean): InsertSpec[] {
    if (!this._planning || this.viaAsked || lost || line.stops.length < 2 || legs.length !== line.stops.length) return [];
    const g = this.host.game;
    return legs.flatMap((leg, k) => {
      if (!leg || leg.length === 0) return [];
      let half = runsLength(leg) / 2;
      for (const run of leg) {
        const l = Math.abs(run.s1 - run.s0);
        if (half <= l) {
          const p = pointOnPath(g.layout, run.pieceId, run.pathIndex, run.s0 + Math.sign(run.s1 - run.s0) * half);
          return p ? [{ ...p, after: k, colour: line.colour, armed: this.insertAt === k + 1 }] : [];
        }
        half -= l;
      }
      return [];
    });
  }

  private ensureRouteView(): RouteView {
    const g = this.host.game;
    if (!this.routeView || this.routeLayout !== g.layout) {
      if (this.routeView) {
        g.scene.remove(this.routeView.group);
        this.routeView.dispose();
      }
      this.routeView = new RouteView(g.layout, g.mats);
      this.routeLayout = g.layout;
      g.scene.add(this.routeView.group);
      this.host.interaction.routeGroup = this.routeView.group;
    }
    return this.routeView;
  }

  private showLineAlone(): boolean {
    const g = this.host.game;
    const line = g.economy.lines.get(this._sheetLine);
    const scale = ribbonScale(g.camera.position.distanceTo(g.controls.target), g.canvas.clientHeight || 1, g.camera.fov);
    // not shown: a key
    const key = `alone|${scale}|${this._sheetLine}|${g.trackVersion}|${g.layout.switchesVersion}.${g.layout.signalsVersion}|${line ? `${line.colour}|${line.stops.map((st) => `${st.depotId}${st.via ? `.${st.via.join(".")}` : ""}`).join(",")}` : "-"}|${this._planning}|${this.insertAt}|${this.viaAsked}`;
    if (key === this.ribbonKey) return true;
    this.ribbonKey = key;
    const rv = this.ensureRouteView();
    this.cantReachText = null;
    if (!line) {
      rv.clear();
      g.invalidate();
      return true;
    }
    const pieces = line.stops.map((st) => g.economy.depot(st.depotId)?.pieceId ?? -1);
    const legs = viaLegs(g.layout, line.stops.flatMap((st, k) => (pieces[k] === -1 ? [] : [legStop(g.economy, g.economy.depot(st.depotId)!, st.via)])), undefined, g.economy.router.ways.of(line.id));
    const ribbons: RibbonSpec[] = legs.flatMap((leg) => (leg ? [{ runs: leg, colour: line.colour }] : []));
    const discs = new Map<number, DiscSpec>();
    line.stops.forEach((st, k) => {
      if (pieces[k] === -1 || !g.layout.getPiece(pieces[k])) return;
      const d = discs.get(pieces[k]);
      if (!d) discs.set(pieces[k], { pieceId: pieces[k], label: `${k + 1}`, colour: line.colour, state: "stop", stop: k });
      else d.label += `·${k + 1}`;
      for (const v of st.via ?? []) if (!discs.has(v) && g.layout.getPiece(v)) discs.set(v, { pieceId: v, label: "", colour: line.colour, state: "stop", stop: k, via: true });
    });
    rv.show(ribbons, [...discs.values()], [], scale, this.insertPegs(line, legs, pieces.includes(-1)));
    g.invalidate();
    return true;
  }

  showRoute(): void {
    const g = this.host.game;
    const hud = this.host.hud;
    const carId = this.host.interaction.openEngineCarId;
    const allowed = this.host.mode() === "sandbox" || this.host.progress().learned.has("routes");
    if (this._planning && this._sheetEngine === -1 && allowed) {
      if (this.routeShown !== "") hud.engineExtra.hidden = true;
      this.routeShown = "";
      this.showSheet();
      return;
    }
    if (carId === -1 || !allowed) {
      if (this.routeShown !== "") hud.engineExtra.hidden = true;
      this.routeShown = "";
      this.nextDrawn = { carId: -1, next: -1 };
      this.setPlanning(false);
      this._stopPicked = -1;
      this.viaPicked = null;
      return;
    }
    if (this._planning) {
      this.routeShown = "";
      this.showSheet();
      return;
    }
    const stops = routeStops(g.world);
    const line = lineOf(g.economy, carId);
    const r = g.economy.routeOf(carId);
    const riders = line ? trainsOn(g.economy, line.id).length : 0;
    const others = line ? "" : [...g.economy.lines.values()].map((l) => `${l.id}${l.colour}${l.name}`).join(",");
    const engineCard = this.host.engineCard();
    const key = `${carId}:${this.joinOpen === carId}:${g.trackVersion}:${g.layout.switchesVersion}.${g.layout.signalsVersion}:${stops.length}:${this._stopPicked}:${this.stopHintSeen}:${this.storeHintSeen}:${g.economy.plansVersion}:${this.cantReachText}:${riders}:${others}:${line ? `${line.id}|${line.colour}|${line.name}|${r?.next}|${line.stops.map((st) => `${st.depotId}${st.action}${st.waitFill ? "w" : ""}${st.via ? `.${st.via.join(".")}` : ""}`).join(",")}` : "-"}:${this.viaPicked ? `${this.viaPicked.k}.${this.viaPicked.i}` : ""}:${this.viaAsked}:${this.wayNote.carId === carId && performance.now() < this.wayNote.until}:${engineCard.viewAddStop}`;
    if (key === this.routeShown) return;
    this.routeShown = key;
    const box = hud.engineExtra;
    box.innerHTML = "";
    box.hidden = stops.length === 0;
    box.classList.add("route");
    const nameOf = (id: number) => stops.find((st) => st.depotId === id)?.name ?? lostStopName(g.world, id);
    const edit = (change: (l: RouteStopDef[]) => void) => {
      this.routeEdit(() => editLine(g.economy, carId, change));
      this.showRoute();
      this.routeChanged();
      this.host.scheduleSave();
    };
    const button = (text: string, cls: string, tip: string, onClick: () => void) => {
      const el = document.createElement("button");
      el.className = `chip text ${cls}`;
      el.textContent = text;
      el.title = tip;
      el.addEventListener("click", onClick);
      return el;
    };
    const head = document.createElement("div");
    head.className = "route-head";
    const label = document.createElement("span");
    label.className = "engine-extra-label";
    if (line) {
      const swatch = document.createElement("i");
      swatch.className = "route-swatch";
      swatch.style.background = line.colour;
      label.append(swatch, Object.assign(document.createElement("span"), { className: "route-line-text", textContent: lineLabel(line.name) }));
      if (riders > 1) label.append(Object.assign(document.createElement("span"), { className: "route-riders", textContent: `· ${trn(riders, "{n} train", "{n} trains")}` }));
      label.classList.add("route-line-name");
      label.append(Object.assign(document.createElement("span"), { className: "route-line-edit", textContent: "✎" }));
      label.setAttribute("role", "button");
      label.title = tr("Lines: every line; tap this one to rename it, recolour it or reverse it");
      label.addEventListener("click", () => this.host.linesCtrl().openLines());
    } else label.textContent = tr("Route");
    head.append(label);
    const reach =
      !line && g.economy.lines.size > 0
        ? (() => {
            const front = this.host.trainFront(carId);
            const out = [...g.economy.lines.values()].flatMap((l) => {
              let best = Infinity;
              for (const st of l.stops) {
                const piece = g.economy.depot(st.depotId)?.pieceId;
                const leg = front && piece !== undefined ? legFromCursor(g.layout, front, piece) : null;
                if (leg) best = Math.min(best, runsLength(leg));
              }
              return best < Infinity || !front ? [{ l, best }] : [];
            });
            return out.sort((a, b) => a.best - b.best);
          })()
        : [];
    if (!line && reach.length > 0) {
      const run = button(tr("Run a line…"), "route-join-open", tr("Put this train on a line that already runs near it"), () => {
        this.joinOpen = this.joinOpen === carId ? -1 : carId;
        this.showRoute();
      });
      run.setAttribute("aria-expanded", String(this.joinOpen === carId));
      head.append(run);
    } else if (!line) {
      const any = document.createElement("span");
      any.className = "route-none";
      any.textContent = tr("Goes anywhere, works at every stop");
      head.append(any);
    }
    const tools = document.createElement("span");
    tools.className = "route-head-tools";
    if (line)
      tools.append(
        button(tr("Leave line"), "route-leave route-off", tr("Take this train off {line}: it stops and is run by hand; the line stays", { line: lineLabel(line.name) }), () => {
          this.takeTrainOff(carId);
          this.showRoute();
          this.routeChanged();
          this.host.scheduleSave();
        }),
      );
    tools.append(button(line ? tr("Edit") : tr("Plan a route"), "route-plan", tr("Tap stations and depots to add them as stops, in order (and track, to go that way)"), () => this.setPlanning(true)));
    head.append(tools);
    box.append(head);
    if (!line && this.joinOpen === carId && reach.length > 0) {
      const join = document.createElement("div");
      join.className = "route-join";
      for (const { l } of reach.slice(0, JOIN_SHOWN)) {
        const b = button(lineLabel(l.name), "route-join-line", tr("Run this train on {line}", { line: lineLabel(l.name) }), () => {
          this.joinOpen = -1;
          this.routeEdit(() => joinLine(g.economy, carId, l.id));
          this.showRoute();
          this.routeChanged();
          this.host.scheduleSave();
        });
        b.style.setProperty("--line", l.colour);
        join.append(b);
      }
      if (reach.length > JOIN_SHOWN) join.append(button(tr("All lines…"), "route-join-all", tr("Every line, in the Lines list"), () => this.host.linesCtrl().openLines()));
      box.append(join);
    }
    if (line) {
      const plan = g.economy.routePlan(line.stops);
      const strip = document.createElement("div");
      strip.className = "route-mini";
      strip.style.setProperty("--line", line.colour);
      const next = r ? r.next % Math.max(1, line.stops.length) : -1;
      line.stops.forEach((st, k) => {
        if (k === next && !r?.at && line.stops.length > 1) {
          const eng = document.createElement("span");
          eng.className = "route-mini-train";
          eng.setAttribute("aria-hidden", "true");
          strip.append(eng);
        }
        const name = nameOf(st.depotId);
        const chip = button("", "route-chip", tr("{place}: tap for this stop's options", { place: name }), () => {
          this.setPlanning(true);
          this._stopPicked = k;
          this.viaPicked = null;
          if (!this.stopHintSeen) {
            this.stopHintSeen = true;
            this.host.saveFlag(STOP_HINT_KEY);
          }
          if (!this.storeHintSeen && this.isStoreAt(st.depotId)) {
            this.storeHintSeen = true;
            this.host.saveFlag(STORE_HINT_KEY);
          }
          this.showRoute();
        });
        chip.append(Object.assign(document.createElement("span"), { className: "route-num", textContent: `${k + 1}` }));
        const icons = plan[k] ? planIcons(plan[k]) : "";
        chip.append(Object.assign(document.createElement("span"), { className: "route-goods", textContent: icons }));
        chip.setAttribute("aria-label", tr("Stop {n}, {place}", { n: k + 1, place: name }) + (icons ? `: ${icons}` : ""));
        chip.dataset.stop = String(k);
        chip.classList.toggle("next", next === k);
        if (next === k) chip.setAttribute("aria-current", "step");
        chip.classList.toggle("at", next === k && !!r?.at);
        chip.classList.toggle("moved", next === k && this.nextDrawn.carId === carId && this.nextDrawn.next !== -1 && this.nextDrawn.next !== k);
        chip.classList.toggle("lost", !stops.some((x) => x.depotId === st.depotId));
        if (st.waitFill) chip.dataset.wait = "1";
        strip.append(chip);
      });
      box.append(strip);
      const edges = () => {
        strip.classList.toggle("more-right", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
        strip.classList.toggle("more-left", strip.scrollLeft > 2);
      };
      strip.addEventListener("scroll", edges, { passive: true });
      requestAnimationFrame(() => {
        if (strip.scrollWidth <= strip.clientWidth + 2) return;
        const target = strip.querySelector<HTMLElement>(".route-chip.next");
        if (target) strip.scrollLeft = Math.max(0, target.offsetLeft + target.offsetWidth / 2 - strip.clientWidth / 2);
        edges();
      });
      this.nextDrawn = { carId, next: r?.next ?? -1 };
      if (next >= 0 && line.stops[next]) {
        const where = document.createElement("div");
        where.className = "route-where";
        const goods = plan[next] ? planIcons(plan[next]) : "";
        // (Its name in bold, wherever the sentence has it.)
        const [before, after] = (r?.at ? tr("At {place}||a train", { place: "\0" }) : tr("Going to {place}||a train", { place: "\0" })).split("\0");
        where.append(before, Object.assign(document.createElement("b"), { textContent: nameOf(line.stops[next].depotId) }), after + (goods ? ` · ${goods}` : ""));
        box.append(where);
      }
      const storeHint = !this.storeHintSeen && line.stops.some((st) => this.isStoreAt(st.depotId));
      if ((!this.stopHintSeen || storeHint) && this._stopPicked === -1 && !this.viaPicked) {
        const hint = document.createElement("div");
        hint.className = "route-hint";
        hint.textContent = storeHint ? tr("Tap the warehouse stop to set whether it drops or picks up there") : tr("Tap a stop for options");
        box.append(hint);
      }
      for (const text of this.blockedTexts(line.stops, plan)) box.append(Object.assign(document.createElement("div"), { className: "route-warn route-store-block", textContent: text }));
      const lost = [...new Set(line.stops.filter((st) => !stops.some((x) => x.depotId === st.depotId)).map((st) => lostStopName(g.world, st.depotId)))];
      for (const name of lost) {
        const warn = document.createElement("div");
        warn.className = "route-warn route-lost";
        warn.textContent = lostStopWords(name);
        box.append(warn);
      }
      const addId = engineCard.viewAddStop;
      if (addId !== -1 && !line.stops.some((st) => st.depotId === addId) && g.economy.depot(addId)) {
        const row = document.createElement("div");
        row.className = "route-fix";
        const add = button(tr("Add {place}", { place: nameOf(addId) }), "route-add-stop", tr("Make {place} a stop on this line", { place: nameOf(addId) }), () => {
          edit((l) => {
            const at = Math.min(r?.next ?? l.length, l.length);
            if (l[at - 1]?.depotId !== addId && l[at % l.length]?.depotId !== addId) l.splice(at, 0, { depotId: addId, action: "auto" });
          });
          engineCard.viewAddStop = -1;
        });
        row.append(add);
        box.append(row);
      }
      if (this.wayNote.carId === carId && performance.now() < this.wayNote.until) {
        box.append(Object.assign(document.createElement("div"), { className: "route-hint route-way-changed", textContent: tr("Goes another way now: the track changed") }));
      }
      if (this.cantReachText) {
        const warn = document.createElement("div");
        warn.className = "route-warn";
        warn.textContent = this.cantReachText;
        box.append(warn);
      }
    }
  }

  private showVia(carId: number, pieceId: number): void {
    const g = this.host.game;
    const at = this.host.pieceSpot(pieceId);
    if (!at) return;
    requestAnimationFrame(() => {
      const points = [at, at.clone().setY(at.y + 50)];
      if (!this.host.inRoom(points)) this.host.frameInRoom(points.concat(this.routePoints(carId)), Math.min(g.camera.position.distanceTo(g.controls.target), 900), FRAME_MAX, 2);
      this.routeView?.popViaAt(pieceId, performance.now() / 1000);
      this.discsMoving = true;
      g.invalidate();
    });
  }

  donePlanning(): void {
    const g = this.host.game;
    const carId = this.host.interaction.openEngineCarId;
    const back = this._sheetFromLines || this._sheetEngine === -1;
    this.setPlanning(false);
    if (back) {
      this.routeChanged();
      this.showRibbon();
      if (g.economy.lines.size > 0) this.host.linesCtrl().openLines();
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => this.frameRoute(carId)));
    for (let t = 300; t <= 3000; t += 300)
      window.setTimeout(() => {
        if (!g.director.busy && !this._planning) this.frameRoute(carId);
      }, t);
  }

  private routePoints(carId: number): Vector3[] {
    const g = this.host.game;
    const points: Vector3[] = [];
    const train = this.host.trainSpot(carId);
    if (train) points.push(train);
    const middle = (pieceId: number): Vector3 | null => {
      const p = g.layout.getPiece(pieceId) ? pointOnPath(g.layout, pieceId, 0, this.pathLengthOf(pieceId) / 2) : null;
      return p ? new Vector3(p.x, p.y, p.z) : null;
    };
    for (const st of lineOf(g.economy, carId)?.stops ?? []) {
      const spot = middle(g.economy.depot(st.depotId)?.pieceId ?? -1);
      if (spot) points.push(spot, spot.clone().setY(spot.y + 70));
      for (const v of st.via ?? []) {
        const at = middle(v);
        if (at) points.push(at);
      }
    }
    return points;
  }

  private frameRoute(carId: number): void {
    const g = this.host.game;
    if (carId === -1 || carId !== this.host.interaction.openEngineCarId || g.following === carId) return;
    const points = this.routePoints(carId);
    if (points.length < 2 || this.host.inRoom(points)) return;
    this.host.frameInRoom(points, Math.min(g.camera.position.distanceTo(g.controls.target), 900), g.controls.maxDistance, points.length);
  }

  setPlanning(on: boolean, frame = true): void {
    const g = this.host.game;
    const hud = this.host.hud;
    const interaction = this.host.interaction;
    if (this._planning === on) {
      this.sheetChosen = false;
      return;
    }
    this._planning = on;
    if (on && !this.sheetChosen) {
      this._sheetEngine = interaction.openEngineCarId;
      this._sheetLine = lineOf(g.economy, this._sheetEngine)?.id ?? -1;
      this._sheetFromLines = false;
      this.sheetTab = "stops";
    }
    this.sheetChosen = false;
    this.sheetMenu = this.sheetPalette = this.sheetRenaming = this.sheetDeleteAsked = false;
    this.insertAt = -1;
    this.justAdded = null;
    this.trainPicked = -1;
    this.sheetFits = on && (g.economy.lines.get(this._sheetLine)?.stops.length ?? 0) >= 2;
    hud.setMapTaps("planning", on);
    this._stopPicked = -1;
    if (on) interaction.arm(null);
    hud.setPlanning(on);
    this.viaPicked = null;
    this.viaAsked = false;
    if (on) interaction.setErasing(false);
    if (on && frame) requestAnimationFrame(() => (this._sheetEngine !== -1 ? this.framePlanning() : this.frameSheet()));
    const sheetStops = () => g.economy.lines.get(this._sheetLine)?.stops ?? [];
    interaction.onTapStopDisc = on
      ? (index) => {
          const stops = sheetStops();
          const st = stops[index];
          if (!st) return;
          if (this.viaAsked) {
            const piece = g.economy.depot(st.depotId)?.pieceId;
            if (piece !== undefined) addVia(piece);
            return;
          }
          if (index === stops.length - 1) {
            this._stopPicked = this._stopPicked === index ? -1 : index;
            this.viaPicked = null;
            this.showSheet();
            return;
          }
          this.sheetEdit((l) => l.push({ depotId: st.depotId, action: "auto" }));
          this.showSheet();
          requestAnimationFrame(() => this.frameSheet());
        }
      : null;
    interaction.onTapInsertDisc = on
      ? (after) => {
          this.insertAt = this.insertAt === after + 1 ? -1 : after + 1;
          this.viaAsked = false;
          this.viaPicked = null;
          this._stopPicked = -1;
          this.justAdded = null;
          this.showSheet();
        }
      : null;
    interaction.onLeavePlanning = on ? () => this.setPlanning(false) : null;
    interaction.onNoStation = on ? (text) => hud.toast(text, false, 2500) : null;
    const addVia = (pieceId: number): boolean => {
      const stops = sheetStops();
      if (stops.length === 0) {
        hud.toast(tr("Tap a place first, then the track to go by"));
        return true;
      }
      // Attach to the armed + peg's leg or the expanded stop's outgoing leg if one is open; else the last stop.
      const target = this.insertAt >= 0 ? (this.insertAt - 1 + stops.length) % stops.length : this._stopPicked >= 0 && this._stopPicked < stops.length ? this._stopPicked : stops.length - 1;
      if (stops[target].via?.includes(pieceId)) {
        const i = stops[target].via!.indexOf(pieceId);
        this.viaPicked = this.viaPicked?.k === target && this.viaPicked.i === i ? null : { k: target, i };
        this._stopPicked = -1;
        this.insertAt = -1;
        this.sheetTab = "stops";
        this.showSheet();
        return true;
      }
      if ((stops[target].via?.length ?? 0) >= MAX_VIAS) {
        hud.toast(tr("That's plenty of via points for one stop"));
        return true;
      }
      this.sheetEdit((l) => (l[target].via = [...(l[target].via ?? []), pieceId]));
      hud.toast(tr("Passes by here: the train goes this way, without stopping"));
      this.viaPicked = null;
      this.viaAsked = false;
      this.insertAt = -1;
      this._stopPicked = -1;
      this.showSheet();
      requestAnimationFrame(() => this.frameSheet());
      return true;
    };
    interaction.onPickVia = on ? addVia : null;
    interaction.onPickPlace = on
      ? (depotId) => {
          const piece = g.economy.depot(depotId)?.pieceId;
          if (this.viaAsked && piece !== undefined) return addVia(piece);
          const after = this._stopPicked;
          const armed = this.insertAt;
          const smart = armed < 0 && after < 0 && this.sheetFits && sheetStops().length >= 2;
          let at = -1;
          this.sheetEdit((l) => {
            const fit = smart ? bestInsert(g.economy, l, depotId) : null;
            at = armed >= 0 ? Math.min(armed, l.length) : after >= 0 && after < l.length ? after + 1 : fit ? fit.at : l.length;
            if (l[at - 1]?.depotId === depotId || (at < l.length && l[at].depotId === depotId)) {
              at = -1;
              return;
            }
            insertStop(l, at, { depotId, action: "auto" }, fit ? fit.keep : armed >= 0 ? keepAt(g.economy, l, depotId, at) : Infinity);
          });
          this.insertAt = -1;
          if (at !== -1 && after >= 0 && at < sheetStops().length - 1) this._stopPicked = at;
          this.justAdded = null;
          if (at !== -1 && (smart || armed >= 0)) {
            const stops = sheetStops();
            const n = stops.length;
            const before = placeName(g.world, stops[(at - 1 + n) % n].depotId);
            const between = at < n - 1;
            const place = placeName(g.world, depotId);
            const text = between ? tr("Added {place} between {before} and {next}", { place, before, next: placeName(g.world, stops[at + 1].depotId) }) : tr("Added {place} at the end, after {before}", { place, before });
            this.justAdded = { key: this.stopsKey(stops), k: at, text, toEnd: smart && between };
          }
          if (at !== -1 && stopApart(g.economy, sheetStops(), at)) hud.toast(tr("No track joins {place} to the rest of this line: join them, or trains can't get there", { place: placeName(g.world, depotId) }));
          this.sheetTab = "stops";
          this.showSheet();
          requestAnimationFrame(() => this.frameSheet());
          return true;
        }
      : null;
    if (!on) {
      this.lineSheet.close();
      this.sheetKey = "";
      this.routeChanged();
    }
    this.showRoute();
    this.showSheet();
  }

  private framePlanning(): void {
    const g = this.host.game;
    const carId = this.host.interaction.openEngineCarId;
    const train = this.host.trainSpot(carId);
    if (!train) return;
    const points: Vector3[] = [train];
    for (const st of lineOf(g.economy, carId)?.stops ?? []) {
      const d = g.economy.depot(st.depotId);
      const p = d && this.host.pieceSpot(d.pieceId);
      if (p) points.push(p);
    }
    const near = g.economy
      .allDepots()
      .map((d) => this.host.pieceSpot(d.pieceId))
      .filter((p): p is Vector3 => !!p && p.distanceTo(train) > 1)
      .sort((a, b) => a.distanceTo(train) - b.distanceTo(train))
      .filter((p, k) => k < NEAR_MIN || (k < NEAR_COUNT && p.distanceTo(train) <= NEAR_PLACES));
    const must = points.length + (points.length === 1 ? Math.min(NEAR_MIN, near.length) : 0);
    points.push(...near);
    if (points.length === 1) points.push(train.clone().add(new Vector3(250, 0, 250)), train.clone().add(new Vector3(-250, 0, -250)));
    this.host.frameInRoom(points, 600, FRAME_MAX, must);
  }

  private showRings(): void {
    const g = this.host.game;
    const stops = this._planning ? (g.economy.lines.get(this._sheetLine)?.stops ?? []) : [];
    const key = this._planning ? `${g.trackVersion}|${g.economy.allDepots().length}|${stops.map((st) => st.depotId).join(",")}` : "";
    if (key === this.ringsKey) return;
    this.ringsKey = key;
    const on = new Set(stops.map((st) => st.depotId));
    if (this.placeRings.show(this._planning ? g.depotView.placeSpots().filter((p) => !on.has(p.depotId)) : [])) g.invalidate();
  }

  showRibbon(): void {
    const g = this.host.game;
    this.showRings();
    if (this._planning && (this._sheetEngine === -1 || (this._sheetLine !== -1 && g.economy.lineIdOf.get(this._sheetEngine) !== this._sheetLine))) {
      this.showLineAlone();
      return;
    }
    const carId = this.host.interaction.openEngineCarId;
    const found = carId !== -1 ? g.sim.findCar(carId) : undefined;
    if (!found || found.train.derailed) {
      if (this.ribbonKey !== "") {
        this.routeView?.clear();
        this.ribbonKey = "";
        this.cantReachText = null;
        g.invalidate();
      }
      this.ribbonFor = { carId: -1, stops: "", next: -1 };
      this.nudgedFor = -1;
      return;
    }
    const t = found.train;
    const engine = t.cars[found.index];
    const way = (engine.lever || 1) * engine.facing;
    const tail = t.bogies[t.bogies.length - 1];
    const lead = way > 0 ? t.bogies[0] : tail;
    const line = lineOf(g.economy, carId);
    const r = g.economy.routeOf(carId);
    const scale = ribbonScale(g.camera.position.distanceTo(g.controls.target), g.canvas.clientHeight || 1, g.camera.fov);
    const key = `${scale}|${carId}|${g.trackVersion}|${g.layout.switchesVersion}.${g.layout.signalsVersion}|${lead.pieceId}|${lead.reversed}|${way}|${line ? `${line.colour}|${r?.next}|${r?.at}|${r?.viaFor}:${r?.viaDone}|${line.stops.map((st) => `${st.depotId}${st.via ? `.${st.via.join(".")}` : ""}`).join(",")}` : "-"}|${this._planning}|${this.insertAt}|${this.viaAsked}`;
    if (key === this.ribbonKey) return;
    this.ribbonKey = key;
    const rv = this.ensureRouteView();
    const front: Cursor = { ...lead };
    if (way < 0) flipCursor(g.layout, front);
    this.cantReachText = null;
    if (!line || !r) {
      const ahead = aheadRuns(g.layout, front, AHEAD);
      rv.show([{ runs: ahead, colour: "#7a4a22", dotted: true }], []);
      const path = ahead.flatMap((run) => {
        const p = pointOnPath(g.layout, run.pieceId, run.pathIndex, run.s1);
        return p ? [new Vector3(p.x, p.y, p.z)] : [];
      });
      if (!this._planning && this.nudgedFor !== carId && path.length > 0) {
        this.nudgedFor = carId;
        requestAnimationFrame(() => this.host.showWithEngine(carId, path));
      }
    } else {
      const names = routeStops(g.world);
      const pieces = line.stops.map((st) => g.economy.depot(st.depotId)?.pieceId ?? -1);
      const next = r.next % line.stops.length;
      const keep = g.economy.router.ways.of(g.economy.ownerOf(carId));
      const aim = g.economy.aimOf(carId);
      const toNext = aim === -1 ? null : legFromCursor(g.layout, front, aim, undefined, keep);
      const legStops = line.stops.map((st, k) => {
        const d = g.economy.depot(st.depotId);
        return d && pieces[k] !== -1 ? legStop(g.economy, d, st.via) : { piece: pieces[k], via: st.via };
      });
      const legs = viaLegs(g.layout, legStops, { k: next, done: r.at ? Infinity : viaDone(r, next), leg: toNext }, keep);
      const stopsSig = line.stops.map((st) => `${st.depotId}${st.via ? `.${st.via.join(".")}` : ""}`).join(",");
      const runsSig = legs.map((leg) => (leg ? leg.map((x) => `${x.pieceId}/${x.pathIndex}`).join(".") : "-")).join("|");
      const wayChanged = this.wayFor.carId === carId && this.wayFor.line === line.id && this.wayFor.stops === stopsSig && this.wayFor.next === next && this.wayFor.track !== g.trackVersion && this.wayFor.runs !== runsSig && !legs.includes(null);
      this.wayFor = { carId, line: line.id, stops: stopsSig, next, track: g.trackVersion, runs: runsSig };
      const ribbons: RibbonSpec[] = legs.flatMap((leg) => (leg ? [{ runs: leg, colour: line.colour }] : []));
      if (toNext) ribbons.push({ runs: toNext, colour: line.colour });
      const n = line.stops.length;
      const unreachable = (k: number) => (k === next ? toNext === null : n > 1 && legs[(k - 1 + n) % n] === null);
      const gaps: GapSpec[] = [];
      const pinnedFor = new Map<number, number>();
      line.stops.forEach((_, k) => {
        if (!unreachable(k) || pieces[k] === -1) return;
        const to = pointOnPath(g.layout, pieces[k], 0, this.pathLengthOf(pieces[k]) / 2);
        const starts = k === next ? [front] : stopCursors(g.layout, pieces[(k - 1 + n) % n]);
        const pin = pinnedBlocking(g.layout, starts, pieces[k]);
        if (pin !== -1) pinnedFor.set(k, pin);
        const from = to && (pin !== -1 ? pointOnPath(g.layout, pin, 0, this.pathLengthOf(pin) / 2) : nearestAhead(g.layout, starts, GAP_SEARCH, to.x, to.z));
        if (to && from && Math.hypot(from.x - to.x, from.z - to.z) > 20) gaps.push({ from, to });
      });
      const discs = new Map<number, DiscSpec>();
      line.stops.forEach((_, k) => {
        if (pieces[k] === -1) return;
        const state = unreachable(k) ? "unreachable" : k === next ? "next" : "stop";
        const d = discs.get(pieces[k]);
        if (!d) discs.set(pieces[k], { pieceId: pieces[k], label: `${k + 1}`, colour: line.colour, state, stop: k });
        else {
          d.label += `·${k + 1}`;
          if (state === "unreachable" || (state === "next" && d.state === "stop")) d.state = state;
        }
      });
      line.stops.forEach((st, k) => {
        for (const v of st.via ?? []) if (!discs.has(v) && g.layout.getPiece(v)) discs.set(v, { pieceId: v, label: "", colour: line.colour, state: "stop", stop: k, via: true });
      });
      rv.show(ribbons, [...discs.values()], gaps, scale, this.insertPegs(line, legs, pieces.includes(-1)));
      const now = performance.now() / 1000;
      let lit = false;
      const lap = new Set<number>();
      let lapMm = 0;
      for (const leg of legs)
        for (const run of leg ?? []) {
          lap.add(run.pieceId);
          lapMm += Math.abs(run.s1 - run.s0);
        }
      const stopsNow = line.stops.map((st) => `${st.depotId}${st.via ? `.${st.via.join(".")}` : ""}`).join(",");
      const was = this.lapFor;
      this.lapFor = { carId, track: g.trackVersion, stops: stopsNow, pieces: lap, mm: lapMm };
      if (was.carId === carId && was.track !== g.trackVersion && was.stops === stopsNow && was.pieces.size > 0 && !legs.includes(null)) {
        const changed = legs.flatMap((leg) => (leg ?? []).filter((run) => !was.pieces.has(run.pieceId)));
        if (changed.length > 0) {
          rv.highlight(changed, now, !matchMedia("(prefers-reduced-motion: reduce)").matches);
          lit = true;
          if (lapMm < was.mm - 1 && this.toldShortcut !== g.trackVersion) {
            this.toldShortcut = g.trackVersion;
            this.host.hud.toast(tr("{line} found a shortcut", { line: lineLabel(line.name) }));
          }
        }
      }
      if (wayChanged) {
        if (!lit) rv.flash(now);
        this.wayNote = { carId, until: performance.now() + WAY_NOTE_MS };
      }
      const stopsKey = line.stops.map((st) => st.depotId).join(",");
      if (this.ribbonFor.carId === carId && stopsKey.startsWith(this.ribbonFor.stops) && line.stops.length === this.ribbonFor.stops.split(",").filter(Boolean).length + 1) rv.pop(line.stops.length - 1, now);
      if (this.ribbonFor.carId !== carId || this.ribbonFor.next !== next) rv.pulse(now);
      this.ribbonFor = { carId, stops: stopsKey, next };
      const railway = g.economy.railwayOf(lead.pieceId);
      const apart = (k: number) => pieces[k] !== -1 && !railwaysOf(g.economy, line.stops[k].depotId).has(railway);
      const order = line.stops.map((_, i) => (next + i) % n);
      const out = order.find((k) => unreachable(k) && apart(k)) ?? (unreachable(next) ? next : (order.find((k) => unreachable(k) && !unreachable((k - 1 + n) % n)) ?? order.find((k) => unreachable(k)) ?? -1));
      if (out !== -1) {
        const name = names.find((st) => st.depotId === line.stops[out].depotId)?.name ?? tr("a stop");
        const before = out === next ? [front] : stopCursors(g.layout, pieces[(out - 1 + n) % n]);
        const turnOnly = !pinnedFor.has(out) && before.some((c) => legFromCursor(g.layout, c, pieces[out]) !== null);
        this.cantReachText = apart(out)
          ? tr("Can't reach {place}: no track joins it to the track this train is on. {fix}", { place: name, fix: say(APART_FIX) })
          : pinnedFor.has(out)
            ? tr("Can't reach {place}: a pinned switch sends trains the other way. Hold its lever to unpin it", { place: name })
            : turnOnly
              ? tr("Can't reach {place} on the way the train comes: it only turns round at the end of the track", { place: name })
              : tr("Can't reach {place}: no track leads there", { place: name });
        const spot = this.host.pieceSpot(pieces[out]);
        if (!this._planning && this.nudgedFor !== carId && spot) {
          this.nudgedFor = carId;
          requestAnimationFrame(() => this.host.showWithEngine(carId, [spot, spot.clone().setY(spot.y + 70)]));
        }
      }
    }
    if (!line || !r) this.ribbonFor = { carId, stops: "", next: -1 };
    g.invalidate();
  }

  animateDiscs(): void {
    const g = this.host.game;
    if (!this.routeView || this.ribbonKey === "") return;
    if (this.routeView.fan(g.camera, g.canvas.clientHeight)) g.invalidate();
    const moving = this.routeView.animate(performance.now() / 1000);
    if (moving || this.discsMoving) g.invalidate();
    this.discsMoving = moving;
  }
}

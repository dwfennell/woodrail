import { Vector3 } from "three";
import { loadTips, saveTips } from "../persist/save";
import { goalLabels, goalMarks } from "../render/goal-marks";
import type { ExplainerId } from "../ui/explainer-keys";
import type { GoalsPanel } from "../ui/goals-panel";
import { loadTipsOn, saveTipsOn } from "../ui/prefs";
import type { AppContext } from "./app-context";
import { frameAlong } from "./camera-director";
import { TipTracker, type TipContext, type TipGuide } from "./feature-tips";
import type { GoalGuide, GoalTracker } from "./goals";
import { isRingLine, trainsOn } from "./lines";
import { PAUSED, PausedTip } from "./paused-tip";
import type { RoomFraming } from "./room-framing";
import { lostStopName, routeStops } from "./route-stops";
import { postAt } from "./signal-place";
import { SituationTracker, type Situation } from "./situation-tips";
import { tr } from "../i18n";

/** Room round the places a view frames for a goal (mm): a station and its town around it. */
export const GOAL_MARGIN = 260;

/** What the tips need of `boot()` beyond the shared context: the goals, their panel, and what a Show me opens. */
export interface TipsHost extends AppContext {
  readonly goals: () => GoalTracker;
  readonly goalsPanel: GoalsPanel;
  /** A step reached (src/stats/steps.ts): marked, and sent when `send`. */
  readonly step: (id: string, send?: boolean) => void;
  readonly checkGoals: (announce: boolean) => void;
  readonly setBoardOpen: (open: boolean, on?: string) => void;
  readonly openLineSheet: (id: number, opts?: { menu?: boolean }) => void;
  readonly openLines: () => void;
  readonly openRuin: (pieceId: number) => void;
  readonly frameInRoom: RoomFraming["frameInRoom"];
}

/**
 * Game mode's tips, pulled out of `main.ts`: feature tips (src/game/feature-tips.ts, a 💡 row under the goals for a
 * system just learned, till it's used), situation tips (src/game/situation-tips.ts, a jam on the map now: this game's,
 * saved in its session) and the paused tip, ☰ Tips on or off, a tip's Show me or Show where, and the glide to where a
 * goal's or a tip's guide points. Checked with the goals (about once a second), never per frame.
 *
 * Made where `boot()` made these, after the goals' panel.
 */
export class TipsController {
  /** Feature tips: a 💡 row under the goals for a system just learned, till it's used. */
  private _tips = ((t) => new TipTracker(t.done, t.shown))(loadTips());
  /** Situation tips: a 💡 row for a jam on the map now. This game's: saved in its session. */
  private _situations = new SituationTracker();
  /** ☰ Tips: on unless switched off (this device). Off, no 💡 row at all. */
  private tipsOn = loadTipsOn();
  /** Till when (performance.now) the chip says the situation tip, its toast up. */
  private situationLoudUntil = 0;
  /**
   * The situation tip's toast, while the chip says it: also as long as that toast waits or shows (a toast queued
   * behind a goal's on a slow page came up after the 8 s had gone, beside the goal's title: e2e:situation-help).
   */
  private situationToast: string | null = null;
  /** "The game is paused" (on the wall clock: the tracker's stands still while paused), once a session. */
  private readonly pausedTip = new PausedTip();
  /** A ring line with a train on it (for its tip), by the lines' stops and the track: kept while they're the same. */
  private ringSeen: { key: string; id: number | null } = { key: "", id: null };
  /** When (game s) each engine's card was last open: a card already says what a tip would. */
  private readonly cardSeenAt = new Map<number, number>();

  constructor(private readonly host: TipsHost) {}

  /** The feature tips (replaced by a new game). */
  get tips(): TipTracker {
    return this._tips;
  }

  /** This game's situation tips (replaced by a new game or a load). */
  get situations(): SituationTracker {
    return this._situations;
  }

  /** ☰ Tips is on (this device). */
  get on(): boolean {
    return this.tipsOn;
  }

  /** A game's own situation tips, from its session (or none): the tracker, for the caller to mark what older saves told. */
  newSituations(saved: ConstructorParameters<typeof SituationTracker>[0]): SituationTracker {
    this._situations = new SituationTracker(saved);
    return this._situations;
  }

  /** A new game: no tips done, no situations. */
  reset(): void {
    this._tips = new TipTracker();
    this._situations = new SituationTracker();
    // (By engine, on the old game's clock.)
    this.cardSeenAt.clear();
    saveTips(this._tips.toJSON());
  }

  /** A ring line's train reversed: its tip done. */
  ringReversed(): void {
    const tips = this._tips;
    if (!tips.isDone("ring-reverse")) {
      tips.finish("ring-reverse");
      saveTips(tips.toJSON());
    }
  }

  /** The 💡 row's Learn more: the situation looked at, its explainer open. */
  learnMore(id: ExplainerId): void {
    this._situations.looked(this.host.game.simSeconds);
    this.host.hud.showExplainer(id);
  }

  /** The 💡 row's Got it: that tip gone (the paused one, this game's situation, or a feature tip for good). */
  done(id: string): void {
    const { game } = this.host;
    if (this.pausedTip.current()?.id === id) this.pausedTip.dismiss();
    else if (this._situations.current()?.id === id) {
      // (Kept with the game's session, saved with the next save or on leaving.)
      this._situations.dismiss(id, game.simSeconds);
    } else {
      this._tips.finish(id);
      saveTips(this._tips.toJSON());
    }
    this.host.checkGoals(false);
  }

  private ringLineNow(): number | null {
    const e = this.host.game.economy;
    let key = `${this.host.game.layout.piecesVersion}`;
    for (const [id, line] of e.lines) key += `|${id}:${line.stops.map((st) => st.depotId).join(",")}`;
    if (key !== this.ringSeen.key) {
      let id: number | null = null;
      for (const [lineId, line] of e.lines) if (trainsOn(e, lineId).length > 0 && isRingLine(e, line.stops)) id = lineId;
      this.ringSeen = { key, id };
    }
    // (A line's trains come and go without its stops changing: asked each time, cheap.)
    return this.ringSeen.id !== null && trainsOn(e, this.ringSeen.id).length > 0 ? this.ringSeen.id : null;
  }

  /** A train waiting under a crane for a full load (its engine's car id), or null: Leave now's tip. */
  private waitingEngineNow(): number | null {
    const { game } = this.host;
    for (const t of game.sim.trains()) {
      const engine = t.cars.find((c) => c.kind === "engine");
      if (engine && game.economy.waitingToFill(t.id)) return engine.id;
    }
    return null;
  }

  private tipContext(): TipContext {
    const progress = this.host.progress();
    const goals = this.host.goals();
    const tips = this._tips;
    return {
      learned: progress.learned,
      goalDone: (id) => goals.isDone(id),
      queued: progress.research.next === null ? 0 : 1 + progress.research.later.length,
      // (Only looked for while their tips may show.)
      waitingEngine: tips.isDone("leave-now") ? null : this.waitingEngineNow(),
      ringLine: tips.isDone("ring-reverse") ? null : this.ringLineNow(),
    };
  }

  /**
   * The tips, with the goals (never per frame): one used goes; the first left that's useful shows under the goals. A
   * tip with no blueprint (Leave now, a ring line's Reverse) is toasted the first time it shows.
   */
  check(announce: boolean): void {
    const { game, hud, interaction, goalsPanel } = this.host;
    const mode = this.host.mode();
    const progress = this.host.progress();
    const goals = this.host.goals();
    const { tips, situations, pausedTip, tipsOn, cardSeenAt } = this;
    if (interaction.openEngineCarId !== -1) cardSeenAt.set(interaction.openEngineCarId, game.simSeconds);
    // (The card of the train a situation tip is about, or of one of its cars, open: the player is looking at it.)
    const about = situations.current()?.engine;
    if (about !== undefined) {
      const open = interaction.openEngineCarId !== -1 ? interaction.openEngineCarId : interaction.openCarCardId;
      const t = open !== -1 ? game.sim.findCar(open)?.train : undefined;
      if (t && t === game.sim.findCar(about)?.train) situations.looked(game.simSeconds);
    }
    const { first, changed } = tips.update(game.world, this.tipContext());
    if (changed) saveTips(tips.toJSON());
    // Situation tips (a jam on the map now): never in the tutorial, nor with ☰ Tips off; one at a time, before a
    // feature tip. Looked for on the game's clock (nothing while paused), from the goals' check, never per frame.
    const sit = mode === "game" ? situations.update(game.world, { learned: progress.learned, nameOf: (id) => routeStops(game.world).find((st) => st.depotId === id)?.name ?? lostStopName(game.world, id), now: game.simSeconds, cardAt: (e) => cardSeenAt.get(e) }, { now: game.simSeconds, quiet: !tipsOn || goals.inTutorial() }) : null;
    if (sit) for (const id of situations.lasting(game.simSeconds)) this.host.step(`jam:${id}`, announce);
    if (sit?.fixed && announce) hud.toast(sit.fixed.fixed, true, 3200);
    if (sit?.first && announce) {
      this.situationLoudUntil = performance.now() + 8000;
      this.situationToast = `💡 ${sit.first.toast} · ${tr("Show where")} ›`;
      hud.toast(this.situationToast, false, 8000, () => this.showSituation());
    }
    // Paused and wondering why nothing moves: on the wall clock (paused, the game's stands still), before the rest.
    const paused =
      mode === "game"
        ? pausedTip.update({ now: performance.now() / 1000, paused: game.paused, card: interaction.openEngineCarId, track: game.layout.piecesVersion, quiet: !tipsOn || goals.inTutorial() })
        : null;
    if (paused?.first) {
      this.situationLoudUntil = performance.now() + 8000;
      this.situationToast = `💡 ${PAUSED.toast} · ${tr("Show where")} ›`;
      hud.toast(this.situationToast, false, 8000, () => this.showSituation());
    }
    if (first && announce && tipsOn) hud.toast(`💡 ${first.text}`, false, 6000, () => this.showTip());
    const s = pausedTip.current() ?? situations.current();
    const t = tips.current();
    if (!tipsOn) goalsPanel.setTip(null);
    else if (s) goalsPanel.setTip({ id: s.id, title: s.title, text: s.text, situation: { short: s.short, more: s.more } }, performance.now() < this.situationLoudUntil || (this.situationToast !== null && hud.hasToast(this.situationToast)));
    else goalsPanel.setTip(t ? { id: t.id, title: t.title, text: t.text } : null);
  }

  /** ☰ Tips on or off (this device). Back on, the kinds hidden with Got it in this game may show again. */
  setOn(on: boolean): void {
    this.tipsOn = on;
    saveTipsOn(on);
    this.host.hud.setTips(on);
    if (on) this._situations.showAgain();
    else this._situations.hide();
    this.host.checkGoals(false);
  }

  /**
   * A situation tip's Show where: for a queue a signal would split, the waiting train and the spot framed together,
   * the ghost signal and its block's tint there, "Put a signal here" over it, and the Signal ringed on its shelf.
   */
  showSituation(): void {
    const { game, hud, interaction, frameInRoom } = this.host;
    // Paused: the ▶ on the bar pulsed (the camera stays where it is).
    if (this.pausedTip.current()) {
      this.situationLoudUntil = 0;
      this.situationToast = null;
      hud.pulsePause();
      return;
    }
    const s: Situation | null = this._situations.current();
    if (!s) return;
    this._situations.looked(game.simSeconds);
    this.situationLoudUntil = 0;
    this.situationToast = null;
    const trainAt = () => {
      const b = s.engine === undefined ? undefined : game.sim.findCar(s.engine)?.train.bogies[0];
      return b ? game.layout.getPiece(b.pieceId)?.pose : undefined;
    };
    // A block or loop too short for the line's trains: framed with the train waiting, and the signal's card open (its
    // block tinted, "Too short for a train to wait here").
    if (s.pieces && s.pieces.length > 0) {
      const pts: Vector3[] = [];
      for (const id of s.pieces) {
        const q = game.layout.getPiece(id)?.pose;
        if (q) pts.push(new Vector3(q.x, 0, q.z));
      }
      const t = trainAt();
      if (t) pts.push(new Vector3(t.x, 0, t.z));
      if (pts.length > 0) {
        const f = frameAlong(pts.map((p) => ({ x: p.x, z: p.z })), game.camera.fov, game.camera.aspect, GOAL_MARGIN);
        frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length, f.theta ?? undefined);
      }
      if (s.markId !== undefined) interaction.selectMark(s.markId);
      game.invalidate();
      return;
    }
    if (s.signalAt === undefined) return;
    const post = postAt(game.layout, s.signalAt);
    if (!post) return;
    interaction.showSignalSpot(s.signalAt);
    const pts = [new Vector3(post.x, 0, post.z)];
    const b = s.engine === undefined ? undefined : game.sim.findCar(s.engine)?.train.bogies[0];
    const at = b ? game.layout.getPiece(b.pieceId)?.pose : undefined;
    if (at) pts.push(new Vector3(at.x, 0, at.z));
    const f = frameAlong(pts.map((p) => ({ x: p.x, z: p.z })), game.camera.fov, game.camera.aspect, GOAL_MARGIN);
    frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length, f.theta ?? undefined);
    hud.openTray("track", "Signals");
    hud.pointAtTile("signal");
    // (Up longer than a goal's names: a moment to find the Signal on its shelf.)
    const labels = goalLabels(game.camera, game.canvas, [{ x: post.x, y: post.y + 90, z: post.z, text: tr("Put a signal here") }], 10);
    if (labels) game.flourishes.add(labels);
    game.invalidate();
  }

  /** The tip's Show me: where to use it (an industry's card, a hill by the line, the tray's shelf, the research board). */
  showTip(): void {
    const { game, interaction } = this.host;
    if (this.pausedTip.current() || this._situations.current()) {
      this.showSituation();
      return;
    }
    const tip = this._tips.current();
    if (!tip) return;
    const guide: TipGuide = tip.guide(game.world, this.tipContext());
    if (guide.board !== undefined) {
      this.host.setBoardOpen(true, guide.board === true ? undefined : guide.board);
      return;
    }
    if (guide.line !== undefined) {
      if (game.economy.lines.has(guide.line)) this.host.openLineSheet(guide.line, { menu: true });
      else this.host.openLines();
      return;
    }
    if (guide.engine !== undefined) interaction.openEngineCard(guide.engine);
    this.showGuide(guide);
  }

  /** Glide to where a guide points, flash its towns, mark its places, open its tray tab and card. */
  showGuide(guide: GoalGuide): void {
    const { game, hud, interaction, frameInRoom } = this.host;
    interaction.guideSpots = guide.marks.map((p) => ({ x: p.x, z: p.z }));
    if (guide.tab) hud.openTray(guide.tab, guide.shelf);
    if (guide.draw) hud.nudgeDraw();
    // The card to choose from ("Make a switch": the workshop's, its Switch row there to tap).
    if (guide.card !== undefined) interaction.openDepotCard(guide.card);
    // An old industry's ruin to restore ("Open a farm"): its card, with Restore on it.
    if (guide.ruin !== undefined) this.host.openRuin(guide.ruin);
    // The piece it asks for comes out of the tray the way it fits at the spot shown.
    interaction.guideHeld(guide.held ?? null);
    if (guide.points.length > 0) {
      // The places along the screen's long side, with room round them for their surroundings (and for the goals card
      // and the tray, which cover the top and the bottom of the screen).
      // Fitted in the room the map has (QA: in landscape a marker sat behind the card, and a bridge's line under the
      // goals); facing along the places, and no closer than their surroundings want (a lone spot).
      const f = frameAlong(guide.points, game.camera.fov, game.camera.aspect, GOAL_MARGIN);
      const pts = guide.points.map((q) => new Vector3(q.x, 0, q.z));
      frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length, f.theta ?? undefined);
    }
    if (guide.towns.length > 0) game.flourishes.add(game.landscapeView.flash(guide.towns));
    const grid = game.landscape.grid;
    const ground = (x: number, z: number) => {
      const i = grid.cellAtWorld(x, z);
      return i < 0 ? 0 : grid.groundY(i);
    };
    // The goal's towns get rings at their stations, and their names over them (they're small from far off).
    const towns = guide.towns.map((id) => game.landscape.towns.find((t) => t.id === id)).filter((t) => !!t);
    const marks = goalMarks(game.scene, [...guide.marks, ...towns.map((t) => t.station)].map((p) => ({ x: p.x, y: ground(p.x, p.z), z: p.z })));
    if (marks) game.flourishes.add(marks);
    const labels = goalLabels(game.camera, game.canvas, towns.map((t) => ({ x: t.station.x, y: ground(t.station.x, t.station.z) + 90, z: t.station.z, text: t.name })));
    if (labels) game.flourishes.add(labels);
    game.invalidate();
  }
}

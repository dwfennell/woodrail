import { Ambience } from "../audio/ambience";
import { engineSound } from "../audio/audio";
import { ENGINE_SOUNDS, type EngineSound } from "../audio/clips";
import { CrossingBells } from "../audio/crossing-bell";
import { addRolling, hear, rolling, type SoundKind } from "../audio/hearing";
import type { Stuck } from "../economy/stalls";
import { pieceCentre } from "../editor/editor";
import { ENGINE_SPEED } from "../sim/brakes";
import type { AppContext } from "./app-context";
import { FOLLOW_TIP, fullLineToast, headOnTip } from "./engine-status";
import { TOO_LONG_MESSAGE, TooLongNotice } from "./lift-notice";
import { WhistleCalls, WhistlePosts } from "./lineside";
import { say } from "../i18n";

/**
 * What the trains make heard, and what Sandbox says of them once, pulled out of `main.ts`: each frame's sounds (a car's
 * turn, coupling, crash and buffer, a whistle post's whistle, a level crossing, the engines' rolling by kind, a train
 * lift, the cranes' loads and a town's deliveries), heard from the camera (`listen`); the background (`Ambience`); a big
 * station's guard's whistle; and the toasts told once (a train too long for a lift, a line full, Sandbox's loop tip and follow tip).
 *
 * Made where `boot()` made these, after `enter()`: it sets the game's `onGuardFlag`, as `boot()` did there. The frame's
 * hooks call `frame` where the sounds were worked out and `tell` where the line's hooks were set.
 */
export class TrainCalls {
  private readonly whistles = new WhistlePosts();
  private readonly crossingBells = new CrossingBells();
  /**
   * Which engine by a whistle post whistles in a frame, and how loud: heard from the camera as `listen` hears its
   * clacks (louder the bigger it is on screen), the most audible train's whistle winning over a fainter one's (audibility saturates when close, and ties go to the first).
   */
  private readonly whistleCalls = new WhistleCalls();
  /** Each kind of engine sound's level and pace this frame (made once: filled every frame). */
  private readonly hums: Record<EngineSound, { nearest: number; rest: number; heard: number; pace: number }> = { steam: { nearest: 0, rest: 0, heard: 0, pace: 0 }, diesel: { nearest: 0, rest: 0, heard: 0, pace: 0 }, electric: { nearest: 0, rest: 0, heard: 0, pace: 0 } };
  /** A train too long for a lift is told so once (for a few minutes), not on every approach. */
  private readonly tooLong = new TooLongNotice();
  /** The lifts heard riding (for the clunk as each gets there), and where. */
  private readonly liftsHeard = new Map<number, { x: number; z: number }>();
  /** Trains first stuck in each other's way (nose to nose on a single line, say): once, say how they could pass. */
  private loopTipShown = (() => {
    try {
      return localStorage.getItem("woodrail.loopTip") === "1";
    } catch {
      return false;
    }
  })();
  /**
   * A line's trains waiting for each other on a long stretch (signals spec §7): once ever, after Signals is learned,
   * say a signal would let them follow, and show where. Looked for once a game second till said.
   */
  private followTold = (() => {
    try {
      return localStorage.getItem("woodrail.followTip") === "1";
    } catch {
      return false;
    }
  })();
  private followLooked = 0;

  private readonly ambience: Ambience;

  constructor(private readonly host: AppContext) {
    const { game, audio } = host;
    this.ambience = new Ambience(game, audio);
    // A big station's guard raises his flag as a train sets off: a soft whistle, heard from the camera as its trains are.
    game.onGuardFlag = (x, z) => audio.guardWhistle(...this.listen("station", x, z));
  }

  readonly listen = (kind: SoundKind, x: number, z: number): [number, number] => {
    const { game } = this.host;
    // Volume follows what's seen (0 off screen or too small to see: `hear`); pan follows screen position.
    const t = game.controls.target;
    const volume = hear(game.eye, kind, x, 0, z);
    const right = { x: Math.cos(game.camera.rotation.y), z: -Math.sin(game.camera.rotation.y) };
    const pan = ((x - t.x) * right.x + (z - t.z) * right.z) / 900;
    return [volume, pan];
  };

  private readonly carPoint = (trainId: number, bogie = 0) => this.host.game.sim.getTrain(trainId)?.world[bogie];
  private readonly playWhistle = (v: number, pan: number) => this.host.audio.whistle(v, pan);
  private readonly trainAlive = (id: number) => !!this.host.game.sim.getTrain(id);
  private readonly whistleFor = (trainId: number, v: number, pan: number) => {
    const t = this.host.game.sim.getTrain(trainId);
    if (!t || !this.whistles.has(t.bogies[0].pieceId) || !t.cars.some((c) => c.kind === "engine")) return;
    this.whistleCalls.offer(trainId, v, pan, performance.now());
  };
  /** Where a depot's crane works (world plan point). */
  private readonly depotPoint = (depotId: number) => {
    const { game } = this.host;
    const d = game.economy.depot(depotId);
    const p = d && game.layout.getPiece(d.pieceId);
    if (!d || !p) return null;
    return { x: p.pose.x + Math.cos(p.pose.heading) * d.craneAt, z: p.pose.z + Math.sin(p.pose.heading) * d.craneAt };
  };

  /** This frame's sounds (`game.onFrame`, after the map's tick). */
  frame(now: number): void {
    const { game, hud, audio } = this.host;
    for (const kind of ENGINE_SOUNDS) this.hums[kind].nearest = this.hums[kind].rest = this.hums[kind].heard = this.hums[kind].pace = 0; // pace: the heard engines' speed, of top speed, weighted by how audible each is
    // Whistle posts' near track: worked out again only when the props or the track change.
    this.whistles.sync(game.layout, game.props, game.trackVersion);
    for (const e of game.events) {
      // A train too long for a lift's platform: it turns back at the end, and the player is told why (once).
      // (Once a train, not on each approach: by its cars, as it comes back from turning round a new train.)
      if (e.kind === "lift-refused") {
        if (this.tooLong.shouldTell(e.carIds, now, e.trainId)) hud.toast(say(TOO_LONG_MESSAGE));
      }
      if (e.kind === "turned") continue; // (a train turning round makes no sound: up to 20 a minute on a busy map)
      const p = this.carPoint(e.trainId, e.kind === "joint" ? e.bogie : 0);
      if (!p) continue;
      const [v, pan] = this.listen("car", p.x, p.z);
      if (v === 0) continue; // not seen, so not heard: no sound to make
      // (Wheels over joints make no sound of their own: cut by ear, 2026-11-27.)
      if (e.kind === "joint") {
        // An engine coming onto track near a whistle post whistles (once as it passes).
        if (e.bogie === 0 && this.whistles.size > 0) this.whistleFor(e.trainId, v, pan);
      } else if (e.kind === "coupled") audio.couple(v, pan);
      else if (e.kind === "derailed") audio.crash(v, pan);
      else if (e.kind === "buffer") audio.bump(v, pan);
    }
    this.whistleCalls.flush(now, this.playWhistle, this.trainAlive);
    // Level crossings: a soft note as barriers come down, for one on the screen and big enough to see.
    const rung = this.crossingBells.ring(game.crossingsView.closing, now, (x, z) => this.listen("crossing", x, z));
    if (rung) audio.crossing(rung[0], rung[1]);
    // Engines: each kind's sound (steam, diesel, electric) at its running, heard engines' summed level, by the look of
    // the first engine pulling (a train's other engines sound the same).
    let running = false;
    for (const t of game.sim.trains()) {
      if (t.derailed || t.speed < 5) continue;
      running = true;
      let pulling = -1;
      for (const c of t.cars) {
        if (c.kind === "engine" && c.lever !== 0) {
          pulling = c.id;
          break;
        }
      }
      if (pulling < 0) continue;
      const heard = hear(game.eye, "car", t.world[0].x, 0, t.world[0].z);
      if (heard === 0) continue;
      const h = this.hums[engineSound(game.sim.lookOf(pulling))];
      addRolling(h, heard);
      h.heard += heard;
      h.pace += heard * Math.min(1, t.speed / (game.sim.topSpeed ? game.sim.topSpeed(t) : ENGINE_SPEED));
    }
    for (const kind of ENGINE_SOUNDS) {
      const h = this.hums[kind];
      audio.setEngine(kind, game.paused ? 0 : rolling(h), h.heard > 0 ? h.pace / h.heard : 0);
    }
    this.ambience.frame(now, running);
    // Train lifts: heard as one sets off and as it gets there.
    // Nothing riding and none heard riding: one comparison.
    const riding = game.sim.ridingLifts();
    if (riding.length > 0 || this.liftsHeard.size > 0) {
      for (const id of riding) {
        const at = game.layout.getPiece(id) ? pieceCentre(game.layout, id) : null;
        if (!at) continue;
        const [v, pan] = this.listen("lift", at.x, at.z);
        // Booked whether or not it's audible: a silent clunk (v = 0) is a no-op, so no stale entry arises.
        if (!this.liftsHeard.has(id)) {
          this.liftsHeard.set(id, at);
          audio.lift(v, pan);
        }
      }
      for (const [id, at] of this.liftsHeard) {
        if (riding.includes(id)) continue;
        this.liftsHeard.delete(id);
        audio.lift(...this.listen("lift", at.x, at.z));
      }
    }

    // Cranes in view: each load set down, and a tiny note when goods reach a town.
    for (const e of game.economy.drainEvents()) {
      const at = this.depotPoint(e.depotId);
      if (!at) continue;
      const [v, pan] = this.listen("crane", at.x, at.z);
      if (v === 0) continue;
      audio.load(e.cargo, v, pan);
      if (e.kind === "unloaded" && game.economy.depot(e.depotId)?.role === "town") audio.sold(v, pan);
    }
  }

  /** The line's hooks (a train put on a full line, trains stuck) and Sandbox's follow tip (`game.onFrame`). */
  tell(): void {
    const { game } = this.host;
    // (A train put on a line with no room for it: said once a line. Set on whichever economy the world has now.)
    if (game.economy.sections.onFull !== this.fullToast) game.economy.sections.onFull = this.fullToast;
    if (game.economy.stalls.onStuck !== this.stuckTip) game.economy.stalls.onStuck = this.stuckTip;
    this.lookForFollowers();
  }

  private lookForFollowers(): void {
    const { game, hud, interaction } = this.host;
    // (Game mode: the situation tip says it, src/game/situation-tips.ts. Sandbox: this toast, once a device.)
    if (this.host.mode() === "game" || this.followTold || Math.abs(game.simSeconds - this.followLooked) < 1) return;
    this.followLooked = game.simSeconds;
    const at = game.economy.sections.followSpot();
    if (at === -1) return;
    this.followTold = true;
    try {
      localStorage.setItem("woodrail.followTip", "1");
    } catch {
      // storage unavailable: it may show again next visit
    }
    hud.toast(say(FOLLOW_TIP), false, 8000, () => interaction.showSignalSpot(at));
  }

  private readonly fullToast = (_lineId: number, room: number, trains: number, more: number) => this.host.hud.toast(fullLineToast(room, trains, more), false, 6000);
  private readonly stuckTip = (_engines: readonly number[], why: Stuck) => {
    // (Game mode: the situation tip says it, with a passing loops sheet and Show where. Sandbox: this toast, once.)
    if (why.kind === "in-way" && !this.loopTipShown && this.host.mode() !== "game") this.showLoopTip();
  };
  private showLoopTip(): void {
    this.loopTipShown = true;
    try {
      localStorage.setItem("woodrail.loopTip", "1");
    } catch {
      // storage unavailable: it may show again next visit
    }
    this.host.hud.toast(headOnTip(this.host.mode() !== "game" ? null : this.host.progress().learned), false, 6000);
  }
}

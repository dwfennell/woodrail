import type { Vector3 } from "three";
import { loopSignalHold } from "../economy/loop-signal";
import { ROAD_MARGIN, topologyOf, trainLength } from "../economy/sections";
import type { Editor } from "../editor/editor";
import { inTunnel, tunnelsOn } from "../landscape";
import { markGhost, markSetGhost, placeGhost, placeSetGhost } from "../render/signal-marks-view";
import { disposeObject } from "../render/train-models";
import { CAR_SPECS, COUPLER_GAP, nearestCursor } from "../sim";
import { createWorldConnector, SIGNAL_MODES, type SignalStyle } from "../track";
import type { Hud, TrayItem } from "../ui/hud";
import { ONE_WAY_SIGNAL_ITEM, SIGNAL_ITEM } from "../ui/tray-catalogue";
import { dragSlop } from "./drag-rule";
import type { Game } from "./game";
import { SIGNAL_DARK, TOUCH_LIFT_PX, TRAIN_DROP_RANGE, type Mode } from "./interaction-types";
import { blocksOf, hasRoom, noRoomAt, pathHeading, postAt, snapJoint } from "./signal-place";

export type DragSignalMode = Extract<Mode, { kind: "drag-signal" }>;
export type SignalRunMode = Extract<Mode, { kind: "signal-run" }>;

export interface SignalHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly editor: () => Editor;
  readonly modeKind: () => Mode["kind"];
  readonly setIdle: () => void;
  readonly setLastPointer: (x: number, y: number) => void;
  readonly isTouch: () => boolean;
  readonly groundAt: (x: number, y: number) => Vector3 | null;
  readonly cameraHeading: () => number;
  readonly armNone: () => void;
  readonly clearSelection: () => void;
  readonly toggleFollow: () => void;
  readonly onPickup: () => void;
  readonly onSwitched: () => void;
  readonly onArmed: (item: TrayItem | null) => void;
  /** The looks a signal's card offers (`signalStylesFor`); none given, all of them. */
  readonly styles?: () => readonly SignalStyle[];
}

/** The styles a signal cycles through on its card, and their names. */
const STYLES: readonly SignalStyle[] = ["plain", "semaphore", "colour-light"];
const NO_COLOUR_LIGHT: readonly SignalStyle[] = ["plain", "semaphore"];

/**
 * The looks a signal's card offers: in Game mode the colour light only once Electricity is learned (its blueprint's
 * promise); Sandbox, all. A signal already in a look not offered (an older save's) keeps it till its look is tapped.
 */
export function signalStylesFor(game: boolean, learned: ReadonlySet<string>): readonly SignalStyle[] {
  return !game || learned.has("electricity") ? STYLES : NO_COLOUR_LIGHT;
}

/** The look after `style` on a signal's card (the first again after the last, or after one not offered). */
export function nextStyle(style: SignalStyle, styles: readonly SignalStyle[]): SignalStyle {
  return styles[(styles.indexOf(style) + 1) % styles.length];
}
const STYLE_NAMES: Record<SignalStyle, string> = { plain: "Lamps", semaphore: "Semaphore", "colour-light": "Colour light" };
/** A signal's modes on its card, in `SIGNAL_MODES`' order. */
const MODES: readonly { label: string; title: string; lamps: readonly ("red" | "green")[] }[] = [
  { label: "Auto", title: "Red while a train is on the line ahead, else green", lamps: ["red", "green"] },
  { label: "Always red", title: "Stop every train here", lamps: ["red"] },
  { label: "Always green", title: "Let trains past whatever is ahead. They still keep their distance and never bump", lamps: ["green"] },
];

/**
 * Signal marks (signals spec §4): dragging signals from the tray or moving placed ones, the Signal / One-way tool
 * tap and drag-run along track, block tinting, and the signal card.
 */
export class SignalHand {
  /** Selected signal mark (its card is open, its blocks tinted), or −1. */
  selectedMark = -1;
  /** The Signal tool is on (tapped in the tray): a tap on track puts a signal on its nearest joint. */
  signalReady = false;
  /** The Signal tool puts down one-way signals (the One way tapped in the tray), not pairs. */
  signalOneWay = false;
  private signalHinted = false;
  private oneWayHinted = false;
  /** The last signal held over a joint was there in a tunnel (and so refused). */
  private signalDark = false;
  /** The last joint a signal was held over had no room beside the track (and nowhere near did either). */
  private signalCramped = -1;
  /** The red signal an open engine card's train waits at (its joint end), whose block is tinted; −1: none. */
  waitTintAt = -1;
  private readonly jointScratch = createWorldConnector();
  /** Time (ms) spent in each signal-drag pointer move (kept for e2e:signals' hot-path check). */
  readonly signalMoveMs: number[] = [];

  constructor(private readonly host: SignalHost) {}

  /**
   * Begin dragging a signal: a new one from the tray (`moving` −1; `oneWay`: One way, alone) or a placed one picked up
   * (`moving`: its mark id). A placed signal moves with its partner (the one facing the other way on its joint): both
   * picked up, both shown in the ghost.
   */
  drag(pointerId: number, moving: number, oneWay = false): DragSignalMode {
    const g = this.host.game;
    const ghost = markSetGhost(g.mats);
    ghost.visible = false;
    g.scene.add(ghost);
    if (moving !== -1) {
      const partner = g.layout.signalPartner(moving);
      g.marksView.hidden = partner ? [moving, partner.id] : [moving];
      this.host.onPickup();
    }
    g.controls.enabled = false;
    return { kind: "drag-signal", pointerId, ghost, target: -1, dir: 0, fx: NaN, fz: NaN, overTray: moving === -1, moving, oneWay };
  }

  /**
   * A signal in the hand, moved: onto the nearer joint of the track under the finger (lifted above it on touch),
   * facing the way the finger last went along the track (at first: away from the camera), its blocks tinted. Cheap: the
   * nearest track and a cached tint (built again only for another joint). Each move's time is kept (`signalMoveMs`).
   */
  updateDrag(m: DragSignalMode, x: number, y: number): void {
    const t0 = performance.now();
    const g = this.host.game;
    const layout = g.layout;
    this.host.setLastPointer(x, y);
    m.overTray = this.host.hud.isOverTray(x, y);
    const r = g.canvas.getBoundingClientRect();
    const trayTop = this.host.hud.tray.getBoundingClientRect().top - r.top;
    const touch = this.host.isTouch();
    g.director.setEdgePointer(m.overTray ? null : { x: x - r.left, y: y - r.top, touch, bottom: trayTop, waitForExit: true });
    const ground = m.overTray ? null : this.host.groundAt(x, touch ? y - TOUCH_LIFT_PX : y);
    let target = -1;
    this.signalCramped = -1;
    if (ground) {
      const camH = this.host.cameraHeading();
      const near = nearestCursor(layout, ground.x, ground.z, TRAIN_DROP_RANGE, camH);
      if (near) {
        const h = pathHeading(layout, near.cursor);
        // (Which way the finger goes along the track: by its moves of 4 mm or more.)
        if (!Number.isNaN(m.fx)) {
          const along = (ground.x - m.fx) * Math.cos(h) + (ground.z - m.fz) * Math.sin(h);
          if (Math.abs(along) >= 4) m.dir = along > 0 ? 1 : -1;
        }
        if (m.dir === 0) m.dir = Math.cos(h - camH) >= 0 ? 1 : -1;
        // (A new one goes where none faces that way; a placed one with its set, where both fit: `signalSetAt`. Each where
        // its post has room beside the track (`hasRoom`): no room at the nearer joint, the piece's other one.)
        const fits = (at: number) => (m.moving === -1 ? !layout.signalAt(at) : this.setFits(m.moving, at)) && hasRoom(layout, at);
        target = snapJoint(layout, near.cursor, m.dir);
        this.signalCramped = target !== -1 && !hasRoom(layout, target) ? target : -1;
        if (target !== -1 && !fits(target)) target = snapJoint(layout, near.cursor, m.dir, fits);
        // (Not in a tunnel: it couldn't be seen or tapped there.)
        this.signalDark = target !== -1 && this.jointInTunnel(target);
        if (this.signalDark) target = -1;
      }
      if (Number.isNaN(m.fx) || Math.hypot(ground.x - m.fx, ground.z - m.fz) >= 4) {
        m.fx = ground.x;
        m.fz = ground.z;
      }
    }
    if (target !== m.target || m.ghost.visible !== (target !== -1)) {
      m.target = target;
      m.ghost.visible = target !== -1;
      if (target !== -1) {
        // (Both posts, as the drop will put them: a new pair where the other way's free, a set with its partner. A new
        // one-way signal: its one post, facing the way the finger goes, the arrow on the track saying so.)
        const both = m.moving === -1 ? !m.oneWay && this.pairOf(target).length > 1 : !!layout.signalPartner(m.moving);
        placeSetGhost(m.ghost, layout, target, both);
        this.showTint(target, m.moving);
      } else g.blockTint.hide();
      g.invalidate();
    }
    this.signalMoveMs.push(performance.now() - t0);
    if (this.signalMoveMs.length > 400) this.signalMoveMs.shift();
  }

  /** Tint the blocks a signal at `at` would guard and end (`ignore`: a mark being moved, not counted). */
  showTint(at: number, ignore = -1): void {
    const layout = this.host.game.layout;
    const key = `${at}:${ignore}:${layout.revision}:${layout.signalsVersion}`;
    this.host.game.blockTint.show(layout, key, () => blocksOf(layout, at, ignore));
    this.host.game.invalidate();
  }

  /**
   * An open engine card's train stands at a red signal (`at`: its joint end; −1: it doesn't now): the line that signal
   * guards is tinted while the card is open, so the player sees what it waits for (signals audit U3). Called as the
   * card updates; does something only on a change. Not over a signal being placed or a signal's own card.
   */
  setWaitTint(at: number): void {
    if (at === this.waitTintAt) return;
    const g = this.host.game;
    const kind = this.host.modeKind();
    const free = this.selectedMark === -1 && kind !== "drag-signal" && kind !== "signal-run";
    this.waitTintAt = at;
    if (!free) return;
    if (at === -1) {
      if (g.blockTint.hide()) g.invalidate();
    } else this.showTint(at);
  }

  /** Signal (the card of a train at a red): the camera glides to the signal it waits at; its line stays tinted. */
  showWaitSignal(at: number): void {
    const g = this.host.game;
    const j = postAt(g.layout, at);
    if (!j) return;
    if (g.following !== -1) this.host.toggleFollow();
    g.director.glideTo(g.controls.target.clone().set(j.x, j.y, j.z), 700, { duration: 0.6, inRoom: true });
    this.showTint(at);
  }

  /** The signal in the hand put away: its ghost and tint gone, a picked-up one shown again where it was. */
  letGo(m: DragSignalMode): void {
    const g = this.host.game;
    g.director.setEdgePointer(null);
    g.scene.remove(m.ghost);
    disposeObject(m.ghost);
    g.marksView.hidden = [];
    g.blockTint.hide();
    g.invalidate();
  }

  /** A signal let go: on its joint (a new one, or moved there), a toast offering to turn it round; else why not, or back in the box. */
  drop(m: DragSignalMode): void {
    this.letGo(m);
    this.host.setIdle();
    const g = this.host.game;
    g.controls.enabled = true;
    const ed = this.host.editor();
    if (m.target === -1) {
      // (A placed one taken back to the tray: taken away.)
      if (m.overTray && m.moving !== -1) {
        ed.removeSignalSet(m.moving);
        this.host.hud.toast("Back in the box");
      } else if (!m.overTray) this.host.hud.toast(this.signalDark ? SIGNAL_DARK : this.signalCramped !== -1 ? noRoomAt(g.layout, this.signalCramped) : "Drop it onto the track");
      return;
    }
    let id = m.moving;
    if (id === -1) {
      // (A new one-way signal: alone, facing the way the finger went; the toast turns it round, as a moved one's does.)
      if (m.oneWay) {
        id = ed.addSignals([m.target])[0] ?? -1;
        if (id !== -1) this.offerTurn(id, "One-way signal placed. Tap here to turn it round");
        return;
      }
      // (A new one: a pair, one each way on the joint (the user: lights "on both sides of the track"), as one undo step.)
      const ids = ed.addSignals(this.pairOf(m.target));
      id = ids[0] ?? -1;
      if (id === -1) return;
      this.host.hud.toast(ids.length > 1 ? "Signals placed, one each way" : "Signal placed", false, 2400);
      return;
    }
    if (g.layout.getSignal(id)?.at !== m.target) ed.moveSignal(id, m.target);
    // (A set moved together: one each way, nothing to turn round.)
    if (g.layout.signalPartner(id)) {
      this.host.hud.toast("Signals moved, both together", false, 2400);
      return;
    }
    this.offerTurn(id, "Signal moved. Tap here to turn it round");
  }

  /** The flip chip: the finger was busy while it was held, so it's offered now, on a toast a tap turns it round with. */
  private offerTurn(id: number, text: string): void {
    this.host.hud.toast(text, false, 3600, () => {
      if (!this.host.game.layout.getSignal(id)) return;
      const cramped = this.turnRoomless(id);
      if (cramped) this.host.hud.refuse(cramped);
      else if (!this.host.editor().turnSignal(id)) this.host.hud.toast("A signal faces that way here already");
    });
  }

  /** A joint end and its other end (one signal each way), each only if no signal faces that way there yet and its post has room. */
  private pairOf(at: number): number[] {
    const layout = this.host.game.layout;
    const other = layout.joinedConnector(at);
    return [at, other].filter((a) => a !== -1 && !layout.signalAt(a) && hasRoom(layout, a));
  }

  /** Would signal `id` turned round have no room for its post on the joint's other end? What to say if so, else null. */
  private turnRoomless(id: number): string | null {
    const L = this.host.game.layout;
    const m = L.getSignal(id);
    const other = m ? L.joinedConnector(m.at) : -1;
    return other !== -1 && !L.signalAt(other) && !hasRoom(L, other) ? noRoomAt(L, other) : null;
  }

  /** Can a placed signal's set go on joint end `at` (`signalSetAt`), each post with room beside the track? */
  private setFits(id: number, at: number): boolean {
    const set = this.host.editor().signalSetAt(id, at);
    return !!set && set.ats.every((a) => hasRoom(this.host.game.layout, a));
  }

  /** The Signal tool on (tapped in the tray: `oneWay`, the One way's: each signal alone) or off. */
  ready(on: boolean, oneWay = false): void {
    if (!on) {
      if (this.signalReady) {
        this.signalReady = false;
        this.host.onArmed(null);
      }
      return;
    }
    this.host.armNone();
    this.host.clearSelection();
    this.host.hud.hideCards();
    this.signalReady = true;
    this.signalOneWay = oneWay;
    this.host.onArmed(oneWay ? ONE_WAY_SIGNAL_ITEM : SIGNAL_ITEM);
    if (oneWay && !this.oneWayHinted) {
      this.oneWayHinted = true;
      this.host.hud.toast("Draw along the track: signals face the way you draw · tap One way again to stop", false, 3600);
    } else if (!oneWay && !this.signalHinted) {
      this.signalHinted = true;
      this.host.hud.toast("Tap the track to put a signal there · tap Signal again to stop", false, 3200);
    }
  }

  /** Is this end of track (a joint) in a tunnel? Signals can't go there. */
  private jointInTunnel(ref: number): boolean {
    if (!tunnelsOn()) return false;
    const w = this.host.game.layout.worldConnector(ref, this.jointScratch);
    return inTunnel(this.host.game.landscape, w.x, w.z, w.y);
  }

  /**
   * With the Signal tool: a pair on the joint nearest a tap on the track, one each way (or the one way still free). The
   * One way's: one alone, facing away from the camera (or the way still free), offered turned round on its toast.
   */
  placeAt(x: number, y: number): void {
    const g = this.host.game;
    const layout = g.layout;
    const ground = this.host.groundAt(x, y);
    const camH = this.host.cameraHeading();
    const near = ground ? nearestCursor(layout, ground.x, ground.z, TRAIN_DROP_RANGE, camH) : null;
    if (!near) {
      this.host.hud.toast("Tap the track to put a signal there");
      return;
    }
    const dir = Math.cos(pathHeading(layout, near.cursor) - camH) >= 0 ? 1 : -1;
    // (The nearer joint where a signal's post has room, else the piece's other one.)
    const room = (a: number) => hasRoom(layout, a);
    let at = snapJoint(layout, near.cursor, dir, room);
    const nearer = snapJoint(layout, near.cursor, dir);
    if (at === -1 && nearer !== -1) {
      this.host.hud.refuse(noRoomAt(layout, nearer));
      return;
    }
    // (One there facing that way already: the other way, if that's free.)
    if (at !== -1 && layout.signalAt(at)) at = layout.signalAt(layout.joinedConnector(at)) ? -1 : layout.joinedConnector(at);
    if (at === -1) {
      this.host.hud.toast("There's a signal there already");
      return;
    }
    if (this.pairOf(at).length === 0) {
      this.host.hud.refuse(noRoomAt(layout, at));
      return;
    }
    if (this.jointInTunnel(at)) {
      this.host.hud.refuse(SIGNAL_DARK);
      return;
    }
    if (this.signalOneWay) {
      if (!hasRoom(layout, at)) {
        this.host.hud.refuse(noRoomAt(layout, at));
        return;
      }
      const id = this.host.editor().addSignals([at])[0] ?? -1;
      if (id !== -1) this.offerTurn(id, "One-way signal placed. Tap here to turn it round");
    } else this.host.editor().addSignals(this.pairOf(at));
    g.invalidate();
  }

  /** Is there track under a screen point (within a train's drop range)? */
  onTrackAt(x: number, y: number): boolean {
    const ground = this.host.groundAt(x, y);
    return !!ground && !!nearestCursor(this.host.game.layout, ground.x, ground.z, TRAIN_DROP_RANGE, this.host.cameraHeading());
  }

  /** The longest train on the map's length, and room to spare (a three-car train's with none): a run's signals' gap. */
  trainGap(): number {
    const g = this.host.game;
    let len = 0;
    for (const t of g.sim.trains()) if (!t.derailed) len = Math.max(len, trainLength(t));
    if (len === 0) len = CAR_SPECS.engine.length + 2 * CAR_SPECS.timber.length + 2 * COUPLER_GAP;
    return len + 2 * 6;
  }

  /** The Signal tool's drag along the track: a ghost at each joint passed a gap or more past the last. */
  run(m: SignalRunMode, x: number, y: number): void {
    const g = this.host.game;
    const layout = g.layout;
    if (!m.moved && Math.hypot(x - m.x, y - m.y) < dragSlop("touch")) return;
    m.moved = true;
    const ground = this.host.groundAt(x, y);
    if (!ground) return;
    const near = nearestCursor(layout, ground.x, ground.z, TRAIN_DROP_RANGE, this.host.cameraHeading());
    if (!near) return;
    if (Number.isNaN(m.fx)) {
      m.fx = ground.x;
      m.fz = ground.z;
      return;
    }
    const h = pathHeading(layout, near.cursor);
    const along = (ground.x - m.fx) * Math.cos(h) + (ground.z - m.fz) * Math.sin(h);
    if (Math.abs(along) < 4) return;
    m.fx = ground.x;
    m.fz = ground.z;
    const at = snapJoint(layout, near.cursor, along > 0 ? 1 : -1, (a) => hasRoom(layout, a));
    if (at === -1 || m.ats.includes(at) || m.ats.includes(layout.joinedConnector(at)) || layout.signalAt(at)) return;
    const j = postAt(layout, at);
    if (!j) return;
    // (The finger nearer this joint than the gap from the last one put down: not yet.)
    if (Math.hypot(ground.x - j.x, ground.z - j.z) > 40) return;
    const last = m.ats.length > 0 ? postAt(layout, m.ats[m.ats.length - 1]) : null;
    if (last && Math.hypot(last.x - j.x, last.z - j.z) < m.gap) return;
    m.ats.push(at);
    // (Both posts of the pair each joint gets, the other only where that way's free. One way: the one, facing the way drawn.)
    const ghost = markSetGhost(g.mats);
    placeSetGhost(ghost, layout, at, !m.oneWay && this.pairOf(at).length > 1);
    g.scene.add(ghost);
    m.ghosts.push(ghost);
    g.invalidate();
  }

  clearRun(m: SignalRunMode): void {
    const g = this.host.game;
    for (const gh of m.ghosts) {
      g.scene.remove(gh);
      disposeObject(gh);
    }
    m.ghosts = [];
    g.invalidate();
  }

  /**
   * The Signal tool's drag let go: its signals put down, a pair at each joint (the One way's: one, facing the way it was
   * drawn), one undo step; hardly moved, a tap: as `placeAt`.
   */
  endRun(m: SignalRunMode, x: number, y: number): void {
    this.clearRun(m);
    this.host.setIdle();
    this.host.game.controls.enabled = true;
    if (!m.moved) {
      this.placeAt(x, y);
      return;
    }
    const ats = m.ats.filter((at) => !this.jointInTunnel(at));
    if (ats.length < m.ats.length) this.host.hud.toast(SIGNAL_DARK);
    if (ats.length > 0) this.host.editor().addSignals(m.oneWay ? ats : ats.flatMap((at) => this.pairOf(at)));
  }

  /** The signal mark whose post is under a screen point (CSS px), with a fingertip's slack on touch; −1: none. */
  markAt(x: number, y: number, touch: boolean): number {
    const g = this.host.game;
    const r = g.canvas.getBoundingClientRect();
    return g.marksView.pick(x - r.left, y - r.top, g.camera, r.width, r.height, touch ? 20 : 8);
  }

  /**
   * A tap on a signal opens its card, as a tap on any piece does (signals audit U5: a tap used to hold it at red, and its
   * card, with its modes and Remove, took a long press nobody found: "no way to remove signals"). Holding it at red is
   * the card's Always red.
   */
  tapMark(id: number): void {
    if (!this.host.game.layout.getSignal(id)) return;
    this.selectMark(id);
    this.host.game.invalidate();
  }

  /** Open a signal's card, its blocks tinted. */
  selectMark(id: number): void {
    if (!this.host.game.layout.getSignal(id)) return;
    this.host.clearSelection();
    this.selectedMark = id;
    this.showMarkCard();
  }

  /** The open signal's card: guards which way, its mode (Auto, Always red, Always green), Turn round, Style, Remove; and if it's too short to wait at. */
  showMarkCard(): void {
    const g = this.host.game;
    const id = this.selectedMark;
    const m = g.layout.getSignal(id);
    if (!m) {
      this.host.clearSelection();
      this.host.hud.hideCards();
      return;
    }
    // (Which way it guards is the chevron on the ground by its post, lit as it is; the title says what it shows now.)
    const waits = this.markWaits(m.at);
    this.host.hud.showPieceCard(false, this.markTitle(id), false, false, false, waits ? "" : "Too short for a train to wait here");
    this.host.hud.setPieceDetailWarn(!waits);
    // Remove, said plainly (the user: "there doesn't seem to be a way to remove signals"): the set, one undo step.
    const pair = !!g.layout.signalPartner(id);
    this.host.hud.setDeleteLabel(pair ? "Remove signals" : "Remove signal", pair ? "Take this signal and the one facing the other way off the track (Del)" : "Take this signal off the track (Del)");
    // How it works (the user: "auto or forced on or off"): Auto, Always red (a tap holds it so too), Always green.
    this.host.hud.showSignalModes(MODES, SIGNAL_MODES.indexOf(m.mode), (i) => {
      g.sim.setMarkMode(id, SIGNAL_MODES[i]);
      this.host.onSwitched();
      g.invalidate();
      if (this.selectedMark === id) this.showMarkCard();
    });
    // (A pair's Turn round had nowhere to go: the other way is its partner's. It offers One way only: this one kept,
    // its partner taken off. A lone one turns round, or gets a partner with Both ways.)
    const levers = pair
      ? [{ label: "One way only", title: "Keep this signal, facing the way it does; take off the one facing the other way" }]
      : [
          { label: "Turn round", title: "Guard trains going the other way" },
          { label: "Both ways", title: "Add a signal facing the other way on this joint" },
        ];
    const styles = this.host.styles?.() ?? STYLES;
    const looks = styles.includes("colour-light") ? "Lamps, semaphore or colour light" : "Lamps or semaphore";
    this.host.hud.showLevers([...levers, { label: `Look: ${STYLE_NAMES[m.style]} ▸`, title: `${looks}: a tap shows the next` }], (i) => {
      const what = i === levers.length ? "look" : pair ? "one-way" : i === 0 ? "turn" : "both";
      if (what === "one-way") {
        const partner = g.layout.signalPartner(id);
        if (partner) this.host.editor().removeSignal(partner.id);
      } else if (what === "turn") {
        const cramped = this.turnRoomless(id);
        if (cramped) this.host.hud.refuse(cramped);
        else if (!this.host.editor().turnSignal(id)) this.host.hud.toast("A signal faces that way here already");
      } else if (what === "both") {
        const other = g.layout.joinedConnector(m.at);
        if (other !== -1 && !hasRoom(g.layout, other)) this.host.hud.refuse(noRoomAt(g.layout, other));
        else if (other !== -1 && !g.layout.signalAt(other)) this.host.editor().addSignal(other, m.style);
      } else {
        this.host.editor().setSignalStyle(id, nextStyle(m.style, styles));
      }
      if (this.selectedMark === id) this.showMarkCard();
    });
    this.showTint(m.at);
  }

  /** A signal card's title: red or green now, and why (signals audit U6), from the sim (`Sim.markWhy`). */
  private markTitle(id: number): string {
    const g = this.host.game;
    const w = g.sim.markWhy(id);
    // (Inside a passing loop's road, holding a train with its tail over the loop's points: no train gets into the loop
    // past it (issue #31). Said first: it's what to change.)
    if (!w.clear && w.why !== "held" && loopSignalHold(g.layout, g.sim, id)) return "Signal · red: inside the passing loop, a train's tail is over the points. Move it to the loop's end";
    switch (w.why) {
      case "held":
        return "Signal · red: held here";
      case "forced":
        return "Signal · green: always";
      case "train":
        return "Signal · red: a train is on the line ahead";
      case "turn":
        return "Signal · red: a train waits here for its turn";
      case "points":
        return "Signal · red: a train's way through the points isn't set";
      default:
        return "Signal · green: the line ahead is clear";
    }
  }

  /** Signals or their aspects changed: an open signal card's title follows (only then: never per frame). */
  marksChanged(): void {
    if (this.selectedMark !== -1 && this.host.game.layout.getSignal(this.selectedMark)) this.host.hud.setPieceTitle(this.markTitle(this.selectedMark));
  }

  /**
   * "Show me where" a signal would help (signals spec §7): the view glides to the joint, and a signal's ghost stands
   * there with its blocks tinted, for a few seconds.
   */
  showSignalSpot(at: number): void {
    const g = this.host.game;
    const j = postAt(g.layout, at);
    if (!j) return;
    g.director.glideTo(g.controls.target.clone().set(j.x, j.y, j.z), 900, { duration: 0.6 });
    const ghost = markGhost(g.mats);
    placeGhost(ghost, g.layout, at);
    g.scene.add(ghost);
    this.showTint(at);
    window.setTimeout(() => {
      g.scene.remove(ghost);
      disposeObject(ghost);
      if (this.selectedMark === -1 && this.host.modeKind() !== "drag-signal") g.blockTint.hide();
      g.invalidate();
    }, 6000);
  }

  /** Signals changed (an edit, its undo or redo): an open card follows, or closes if its signal's gone. */
  signalsChanged(): void {
    if (this.selectedMark !== -1) this.showMarkCard();
    this.host.game.invalidate();
  }

  /**
   * Can a train wait at a signal here (sections make a waiting point of it: room in front for the longest train on the
   * map, clear of points; a three-car train's if there are none)? Shorter trains may wait at one too short for the
   * longest; the card speaks for them all.
   */
  private markWaits(at: number): boolean {
    const g = this.host.game;
    let len = 0;
    for (const t of g.sim.trains()) if (!t.derailed) len = Math.max(len, trainLength(t));
    if (len === 0) len = CAR_SPECS.engine.length + 2 * CAR_SPECS.timber.length + 2 * COUPLER_GAP;
    return topologyOf(g.layout, len).slots.some((s) => s.kind === "signal" && s.length >= len + ROAD_MARGIN && !!s.ways?.some((w) => w.mark === at));
  }
}

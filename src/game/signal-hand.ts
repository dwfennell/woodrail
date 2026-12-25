import { msg, type Msg, say, tr } from "../i18n";
import { Matrix4, type Group, type Vector3 } from "three";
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
import { blocksOf, hasRoom, jointPoints, jointPose, noRoomAt, pathHeading, postAt, snapJoint } from "./signal-place";

export type DragSignalMode = Extract<Mode, { kind: "drag-signal" }>;
export type SignalRunMode = Extract<Mode, { kind: "signal-run" }>;

/** What's put down: a new pair, a new one-way signal, or a placed one moved (its mark id, with its partner if any). */
export type AimKind = "pair" | "one-way" | number;

/** Where a signal tapped or held goes (`aim`). */
export interface Aim {
  /** The joint end it goes on (the first of a pair); −1: nowhere. */
  at: number;
  /** A pair (one each way) or a set moved together. */
  both: boolean;
  /** Nowhere, near a joint: why not (said when it's let go). */
  why: string | null;
  /** Nowhere: the nearest joint end a little further off that would take it (−1: none). */
  spot: number;
  /** The One way tool tapped by a lone signal: it's turned round (its mark id), not another put down. −1: not. */
  turn: number;
}

/**
 * How near a joint (screen px, whatever the zoom) a signal held or tapped snaps to it: a fingertip on touch, less with
 * a mouse (the user: "signals are super finnicky to place"; a joint was snapped in plan mm, a few pixels zoomed out).
 */
export const SIGNAL_SNAP_PX = { touch: 44, mouse: 30 } as const;
/** How near a placed signal's post (screen px) a tap or click picks it: a 44 px target by mouse, more on touch, whatever the zoom. */
export const SIGNAL_PICK_PX = { touch: 28, mouse: 22 } as const;
/** This near (px) a signal wins over a prop, a yard's goods or a lever under the pointer too (not a train). */
export const SIGNAL_ON_PX = 16;
/** A refused signal looks this far (screen px) for somewhere that takes it, to point at (a piece or so away zoomed out). */
const SPOT_REACH_PX = 240;
/** A one-way signal in the hand turns to face a stroke along the track this long on screen (px), mostly along it. */
export const STROKE_PX = 24;
/** A preview's arrow is at least this long on screen (px). */
const ARROW_MIN_PX = 26;
/** Said when a signal faces each way on a joint already. */
export const SIGNAL_THERE = msg("There's a signal each way there already");
export const ONE_WAY_PLACED = msg("One-way signal placed. Tap here to turn it round");
const ONE_WAY_HINT_TOUCH = msg("Tap the track: the arrow shows the way it faces · tap it again to turn it round · or draw along the track");
const ONE_WAY_HINT_MOUSE = msg("Click the track: the arrow shows the way it faces · R or a click on it turns it round · or draw along the track");
/** The joints near a pointer (`jointsNear`): indexes into `jointPoints`, and their distances on screen. */
const NEAR_MAX = 16;
const nearI = new Int32Array(NEAR_MAX);
const nearD = new Float64Array(NEAR_MAX);
const projScratch = new Matrix4();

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
const STYLE_NAMES: Record<SignalStyle, Msg> = { plain: msg("Lamps"), semaphore: msg("Semaphore"), "colour-light": msg("Colour light") };
/** A signal's modes on its card, in `SIGNAL_MODES`' order. */
const MODES: readonly { label: Msg; title: Msg; lamps: readonly ("red" | "green")[] }[] = [
  { label: msg("Auto||a signal that works by itself"), title: msg("Red while a train is on the line ahead, else green"), lamps: ["red", "green"] },
  { label: msg("Always red"), title: msg("Stop every train here"), lamps: ["red"] },
  { label: msg("Always green"), title: msg("Let trains past whatever is ahead. They still keep their distance and never bump"), lamps: ["green"] },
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
  /** R pressed with the One way tool on: its next signal faces the other way from its preview's first way. */
  private toolFlip = false;
  /** The tool's preview (a ghost where a click or the finger down would put a signal), and the aim it shows. */
  private hoverGhost: Group | null = null;
  private hoverKey = "";
  private hoverAt: { x: number; y: number } | null = null;
  /** A refused signal's nearest place that would take one, shown a moment. */
  private spotGhost: Group | null = null;
  /** The joint end the last refusal marked (−1: none yet), for tests. */
  lastSpot = -1;
  private spotTimer = 0;
  /** The signal the mouse is over (lit, `hoverMark`), or −1. */
  hoverMarkId = -1;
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
    this.hideHover();
    const ghost = markSetGhost(g.mats);
    ghost.visible = false;
    g.scene.add(ghost);
    if (moving !== -1) {
      const partner = g.layout.signalPartner(moving);
      g.marksView.hidden = partner ? [moving, partner.id] : [moving];
      this.host.onPickup();
    }
    g.controls.enabled = false;
    return { kind: "drag-signal", pointerId, ghost, target: -1, both: false, why: null, sx: NaN, sz: NaN, acc: 0, fx: NaN, fz: NaN, flip: false, lx: NaN, ly: NaN, overTray: moving === -1, moving, oneWay, key: "" };
  }

  // ---- aiming: where a signal goes, which way it faces, or why not -----------------------------------------------

  /** Plan millimetres one screen pixel spans at a ground point (as seen square on: a tilted view's depth spans more). */
  private mmPerPx(ground: Vector3): number {
    const g = this.host.game;
    const d = g.camera.position.distanceTo(ground);
    return (2 * d * Math.tan((g.camera.fov * Math.PI) / 360)) / Math.max(1, g.canvas.clientHeight);
  }

  /**
   * The joints whose place on screen is within `maxPx` of screen point (x, y) (CSS px), nearest first: indexes into
   * `jointPoints` and their distances in `nearI`/`nearD` (at most `NEAR_MAX`); how many. Cheap: one projection a joint, no
   * allocation.
   */
  private jointsNear(x: number, y: number, maxPx: number): number {
    const g = this.host.game;
    const pts = jointPoints(g.layout);
    const r = g.canvas.getBoundingClientRect();
    const e = projScratch.multiplyMatrices(g.camera.projectionMatrix, g.camera.matrixWorldInverse).elements;
    let n = 0;
    for (let i = 0; i < pts.count; i++) {
      const px = pts.xyz[i * 3];
      const py = pts.xyz[i * 3 + 1];
      const pz = pts.xyz[i * 3 + 2];
      const w = e[3] * px + e[7] * py + e[11] * pz + e[15];
      if (w <= 0) continue;
      const sx = r.left + (((e[0] * px + e[4] * py + e[8] * pz + e[12]) / w + 1) / 2) * r.width;
      const sy = r.top + ((1 - (e[1] * px + e[5] * py + e[9] * pz + e[13]) / w) / 2) * r.height;
      const d = Math.hypot(sx - x, sy - y);
      if (d > maxPx) continue;
      // (Kept nearest first: an insertion into a short list.)
      let k = Math.min(n, NEAR_MAX - 1);
      if (k === NEAR_MAX - 1 && n === NEAR_MAX && nearD[k] <= d) continue;
      while (k > 0 && nearD[k - 1] > d) {
        nearD[k] = nearD[k - 1];
        nearI[k] = nearI[k - 1];
        k--;
      }
      nearD[k] = d;
      nearI[k] = i;
      if (n < NEAR_MAX) n++;
    }
    return n;
  }

  /**
   * Which end of joint (`a`, `b`) a lone signal goes on, of those `free` takes: the way a deliberate stroke along the
   * track went (`sx`, `sz`: plan, NaN for none), else the way trains run there (`TrafficLog`), else away from the camera;
   * `flip` (R, or the flip chip) the other way. −1: neither is free.
   */
  private endFor(a: number, b: number, free: (at: number) => boolean, sx: number, sz: number, flip: boolean): number {
    const fa = free(a);
    const fb = free(b);
    if (!fa || !fb) return fa ? a : fb ? b : -1;
    const layout = this.host.game.layout;
    const ha = jointPose(layout, a)?.heading ?? 0;
    let pick: number;
    if (!Number.isNaN(sx)) pick = Math.cos(ha) * sx + Math.sin(ha) * sz >= 0 ? a : b;
    else {
      const way = this.host.game.traffic.wayAt(a, b);
      pick = way !== -1 ? way : Math.cos(ha - this.host.cameraHeading()) >= 0 ? a : b;
    }
    return flip ? (pick === a ? b : a) : pick;
  }

  /**
   * A signal on joint (`a`, `b`): where it goes (`at`, and `both`: a pair, or a set moved together) or why it can't
   * (`why`). `kind`: a new pair, a new one-way signal, or a placed one moved (its mark id).
   */
  private onJoint(a: number, b: number, kind: AimKind, sx: number, sz: number, flip: boolean): { at: number; both: boolean; why: string | null } {
    const layout = this.host.game.layout;
    if (this.jointInTunnel(a)) return { at: -1, both: false, why: say(SIGNAL_DARK) };
    if (typeof kind === "number") {
      const lone = !layout.signalPartner(kind);
      const fits = (at: number) => this.setFits(kind, at);
      const at = lone ? this.endFor(a, b, fits, sx, sz, flip) : fits(a) ? a : fits(b) ? b : -1;
      if (at !== -1) return { at, both: !lone, why: null };
      return { at: -1, both: false, why: this.whyNot(a, b, kind) };
    }
    const free = (at: number) => !layout.signalAt(at) && hasRoom(layout, at);
    const at = this.endFor(a, b, free, sx, sz, flip);
    if (at === -1) return { at: -1, both: false, why: this.whyNot(a, b, -1) };
    return { at, both: kind === "pair" && free(layout.joinedConnector(at)), why: null };
  }

  /** Why no signal goes on joint (`a`, `b`): a signal on each end already, or no room for its post (`noRoomAt`). */
  private whyNot(a: number, b: number, moving: number): string {
    const L = this.host.game.layout;
    const taken = (at: number) => {
      const m = L.signalAt(at);
      return !!m && m.id !== moving && L.signalPartner(moving)?.id !== m.id;
    };
    if (taken(a) && taken(b)) return say(SIGNAL_THERE);
    const open = !taken(a) ? a : b;
    return hasRoom(L, open) ? say(SIGNAL_THERE) : noRoomAt(L, open);
  }

  /**
   * Where a signal held or tapped at screen point (x, y) goes (`Aim`): the nearest joint on screen within a fingertip's
   * reach (`SIGNAL_SNAP_PX`, whatever the zoom) that takes it, else the nearer joint of the track under the point that
   * does. None: why, from the nearest joint, and the nearest one further off that would take it (`spot`). With the One way
   * tool (`tool`), a tap by a lone signal turns it round (`turn`) instead.
   */
  aim(x: number, y: number, kind: AimKind, sx = NaN, sz = NaN, flip = false, tool = false, wantSpot = false): Aim {
    const g = this.host.game;
    const layout = g.layout;
    const touch = this.host.isTouch();
    const snap = touch ? SIGNAL_SNAP_PX.touch : SIGNAL_SNAP_PX.mouse;
    const out: Aim = { at: -1, both: false, why: null, spot: -1, turn: -1 };
    const ground = this.host.groundAt(x, y);
    if (!ground) return out;
    const pts = jointPoints(layout);
    const n = this.jointsNear(x, y, wantSpot ? SPOT_REACH_PX : snap);
    // (A tap of the One way tool on a joint with a lone signal (or by its post): that one turned round, as its card's
    // Turn round does, if the other way has room.)
    if (tool && kind === "one-way") {
      const mark = this.markAt(x, y, touch);
      // (Still on the layout: the drawn marks' list is synced a frame later, so a mark just undone may still be in it.)
      let lone = mark !== -1 && layout.getSignal(mark) && !layout.signalPartner(mark) ? mark : -1;
      if (lone === -1 && n > 0 && nearD[0] <= snap) {
        const ja = pts.a[nearI[0]];
        const jb = pts.b[nearI[0]];
        const ma = layout.signalAt(ja);
        const mb = layout.signalAt(jb);
        if (!!ma !== !!mb) lone = (ma ?? mb)!.id;
      }
      if (lone !== -1) {
        out.turn = lone;
        out.why = this.turnRoomless(lone);
        return out;
      }
    }
    let firstWhy: string | null = null;
    for (let k = 0; k < n; k++) {
      const i = nearI[k];
      const r = this.onJoint(pts.a[i], pts.b[i], kind, sx, sz, flip);
      if (nearD[k] <= snap) {
        if (r.at !== -1) {
          out.at = r.at;
          out.both = r.both;
          return out;
        }
        firstWhy ??= r.why;
      } else if (r.at !== -1) {
        // (Further off than a fingertip: not where it goes, but where to point if nothing nearer will do.)
        if (out.spot === -1) out.spot = r.at;
      }
    }
    // The track under the point (a tap mid-piece): its nearer joint that takes it, else the other. Not when a joint
    // within reach was refused: that's where it was aimed, and the refusal says why (and marks the nearest that takes one).
    const range = Math.max(TRAIN_DROP_RANGE, snap * this.mmPerPx(ground));
    const near = firstWhy ? null : nearestCursor(layout, ground.x, ground.z, range, this.host.cameraHeading());
    if (near) {
      const first = snapJoint(layout, near.cursor, 1);
      const second = first === -1 ? -1 : snapJoint(layout, near.cursor, 1, (at) => at !== first);
      for (const ref of [first, second]) {
        if (ref === -1) continue;
        const r = this.onJoint(ref, layout.joinedConnector(ref), kind, sx, sz, flip);
        if (r.at !== -1) {
          out.at = r.at;
          out.both = r.both;
          out.spot = -1;
          return out;
        }
        firstWhy ??= r.why;
      }
    }
    // (Nothing near at all: no reason and no spot; the caller says to tap or drop it on the track.)
    out.why = firstWhy;
    if (!firstWhy) out.spot = -1;
    return out;
  }

  /** A preview's arrow at least this long on screen, whatever the zoom (its model's is 22 mm). */
  private arrowScale(ground: Vector3 | null): number {
    if (!ground) return 1;
    return Math.max(1, (ARROW_MIN_PX * this.mmPerPx(ground)) / 22);
  }

  /**
   * A signal in the hand, moved: onto the nearest joint on screen that takes it (the finger lifted above it on touch),
   * facing the way trains run there (or a deliberate stroke along the track, or away from the camera; R the other way),
   * its blocks tinted. Cheap: the joints near on screen and a cached tint (built again only for another joint). Each
   * move's time is kept (`signalMoveMs`).
   */
  updateDrag(m: DragSignalMode, x: number, y: number): void {
    const t0 = performance.now();
    const g = this.host.game;
    this.host.setLastPointer(x, y);
    m.overTray = this.host.hud.isOverTray(x, y);
    const r = g.canvas.getBoundingClientRect();
    const trayTop = this.host.hud.tray.getBoundingClientRect().top - r.top;
    const touch = this.host.isTouch();
    g.director.setEdgePointer(m.overTray ? null : { x: x - r.left, y: y - r.top, touch, bottom: trayTop, waitForExit: true });
    const py = touch ? y - TOUCH_LIFT_PX : y;
    m.lx = x;
    m.ly = py;
    const ground = m.overTray ? null : this.host.groundAt(x, py);
    if (ground) {
      this.stroke(m, ground);
      this.reaim(m, ground);
    } else this.showDrag(m, null, -1, false, null);
    this.signalMoveMs.push(performance.now() - t0);
    if (this.signalMoveMs.length > 400) this.signalMoveMs.shift();
  }

  /**
   * A deliberate stroke along the track turns a one-way signal in the hand that way: moves mostly along the track by
   * the joint it's over, `STROKE_PX` or more on screen one way (the old rule, any 4 mm, was a pixel's shake zoomed out).
   */
  private stroke(m: DragSignalMode, ground: Vector3): void {
    if (Number.isNaN(m.fx)) {
      m.fx = ground.x;
      m.fz = ground.z;
      return;
    }
    const dx = ground.x - m.fx;
    const dz = ground.z - m.fz;
    m.fx = ground.x;
    m.fz = ground.z;
    if (m.target === -1) {
      m.acc = 0;
      return;
    }
    const h = jointPose(this.host.game.layout, m.target)?.heading ?? 0;
    const along = dx * Math.cos(h) + dz * Math.sin(h);
    const across = -dx * Math.sin(h) + dz * Math.cos(h);
    // (Twice as much along as across, and 24 px: looser (16 px, more along than across) a drag coming in from the tray
    // at a slant turned the signal the way the finger happened to go, and 19% of one-ways dragged on the user's map
    // faced against its trains, against 6%: signal-probe, 2026-12-05.)
    if (Math.abs(along) < 2 * Math.abs(across)) {
      if (Math.abs(across) > 1) m.acc = 0;
      return;
    }
    if (Math.sign(along) !== Math.sign(m.acc)) m.acc = 0;
    m.acc += along;
    if (Math.abs(m.acc) >= STROKE_PX * this.mmPerPx(ground)) {
      const s = Math.sign(m.acc);
      m.sx = s * Math.cos(h);
      m.sz = s * Math.sin(h);
      // (A new stroke's way wins over a flip asked for before it.)
      m.flip = false;
      m.acc = 0;
    }
  }

  /** The drag's aim worked out again (a move, or R), its ghost and tint shown. */
  private reaim(m: DragSignalMode, ground: Vector3 | null): void {
    const kind: AimKind = m.moving !== -1 ? m.moving : m.oneWay ? "one-way" : "pair";
    const a = this.aim(m.lx, m.ly, kind, m.sx, m.sz, m.flip);
    m.why = a.at === -1 ? a.why : null;
    this.showDrag(m, ground, a.at, a.both, a.why);
  }

  private showDrag(m: DragSignalMode, ground: Vector3 | null, target: number, both: boolean, why: string | null): void {
    const g = this.host.game;
    m.why = target === -1 ? why : null;
    const scale = this.arrowScale(ground);
    const key = `${target}:${both}:${scale.toFixed(1)}`;
    if (key === m.key && m.ghost.visible === (target !== -1)) return;
    m.key = key;
    m.target = target;
    m.both = both;
    m.ghost.visible = target !== -1;
    if (target !== -1) {
      // (Both posts, as the drop will put them: a new pair where the other way's free, a set with its partner. A new
      // one-way signal: its one post, facing the way it will, the arrow on the track saying so.)
      placeSetGhost(m.ghost, g.layout, target, both, scale);
      this.showTint(target, m.moving);
    } else g.blockTint.hide();
    g.redraw();
  }

  /** Whether the One-way tool's facing direction is currently flipped. */
  get oneWayFlipped(): boolean {
    return this.toolFlip;
  }

  /** R (or the flip chip) with a signal in the hand: a one-way one faces the other way. True if one was turned. */
  flipHeld(m: DragSignalMode | null): boolean {
    if (m) {
      if (m.target === -1 || m.both) return false;
      m.flip = !m.flip;
      m.key = "";
      this.reaim(m, Number.isNaN(m.fx) ? null : this.host.groundAt(m.lx, m.ly));
      return true;
    }
    if (!this.signalReady || !this.signalOneWay) return false;
    this.toolFlip = !this.toolFlip;
    if (this.hoverAt) this.hover(this.hoverAt.x, this.hoverAt.y);
    else this.host.hud.toast(tr("Direction flipped for next one-way signal"), false, 1800);
    return true;
  }

  /** Tint the blocks a signal at `at` would guard and end (`ignore`: a mark being moved, not counted). */
  showTint(at: number, ignore = -1): void {
    const layout = this.host.game.layout;
    const key = `${at}:${ignore}:${layout.revision}:${layout.signalsVersion}`;
    this.host.game.blockTint.show(layout, key, () => blocksOf(layout, at, ignore));
    this.host.game.redraw();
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
        this.host.hud.toast(tr("Back in the box"));
      } else if (!m.overTray) {
        if (m.why) this.refuseNear(m.why, m.lx, m.ly, m.moving !== -1 ? m.moving : m.oneWay ? "one-way" : "pair");
        else this.host.hud.toast(tr("Drop it onto the track"));
      }
      return;
    }
    let id = m.moving;
    if (id === -1) {
      // (A new one-way signal: alone, facing the way its arrow showed; the toast turns it round, as a moved one's does.)
      if (m.oneWay) {
        id = ed.addSignals([m.target])[0] ?? -1;
        if (id !== -1) this.offerTurn(id, say(ONE_WAY_PLACED));
        return;
      }
      // (A new one: a pair, one each way on the joint (the user: lights "on both sides of the track"), as one undo step.)
      const ids = ed.addSignals(m.both ? this.pairOf(m.target) : [m.target]);
      id = ids[0] ?? -1;
      if (id === -1) return;
      this.host.hud.toast(ids.length > 1 ? tr("Signals placed, one each way") : tr("Signal placed"), false, 2400);
      return;
    }
    if (g.layout.getSignal(id)?.at !== m.target) ed.moveSignal(id, m.target);
    // (A set moved together: one each way, nothing to turn round.)
    if (g.layout.signalPartner(id)) {
      this.host.hud.toast(tr("Signals moved, both together"), false, 2400);
      return;
    }
    this.offerTurn(id, tr("Signal moved. Tap here to turn it round"));
  }

  /** The flip chip: the finger was busy while it was held, so it's offered now, on a toast a tap turns it round with. */
  private offerTurn(id: number, text: string): void {
    this.host.hud.toast(text, false, 5000, () => this.turn(id));
  }

  /** Turn lone signal `id` round (to the joint's other end), or say why not. */
  private turn(id: number): boolean {
    if (!this.host.game.layout.getSignal(id)) return false;
    const cramped = this.turnRoomless(id);
    if (cramped) this.host.hud.refuse(cramped);
    else if (!this.host.editor().turnSignal(id)) this.host.hud.toast(tr("A signal faces that way here already"));
    else return true;
    return false;
  }

  /**
   * Why a signal can't go where it was tapped or let go, said; and if a joint a little further off would take it, a ghost
   * stands there a moment, the words saying so (the user: placement is forgiving).
   */
  private refuseNear(why: string, x: number, y: number, kind: AimKind): void {
    const a = this.aim(x, y, kind, NaN, NaN, false, false, true);
    if (a.spot === -1) {
      this.host.hud.refuse(why);
      return;
    }
    this.host.hud.refuse(`${why}. The nearest spot that takes one is marked`);
    this.flashSpot(a.spot, kind === "pair" && !this.host.game.layout.signalAt(this.host.game.layout.joinedConnector(a.spot)));
  }

  /** A ghost on joint end `at` for a few seconds (no camera move): where a signal would go. */
  private flashSpot(at: number, both: boolean): void {
    const g = this.host.game;
    if (this.spotGhost) {
      g.scene.remove(this.spotGhost);
      disposeObject(this.spotGhost);
      window.clearTimeout(this.spotTimer);
    }
    const ghost = markSetGhost(g.mats);
    const j = postAt(g.layout, at);
    placeSetGhost(ghost, g.layout, at, both, j ? this.arrowScale(g.camera.position.clone().set(j.x, j.y, j.z)) : 1);
    g.scene.add(ghost);
    this.spotGhost = ghost;
    this.lastSpot = at;
    g.redraw();
    this.spotTimer = window.setTimeout(() => {
      g.scene.remove(ghost);
      disposeObject(ghost);
      if (this.spotGhost === ghost) this.spotGhost = null;
      g.redraw();
    }, 4000);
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
    this.toolFlip = false;
    if (!on) {
      this.hideHover();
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
      this.host.hud.toast(say(this.host.isTouch() ? ONE_WAY_HINT_TOUCH : ONE_WAY_HINT_MOUSE), false, 4200);
    } else if (!oneWay && !this.signalHinted) {
      this.signalHinted = true;
      this.host.hud.toast(tr("Tap the track to put a signal there · tap Signal again to stop"), false, 3200);
    }
  }

  /** Is this end of track (a joint) in a tunnel? Signals can't go there. */
  private jointInTunnel(ref: number): boolean {
    if (!tunnelsOn()) return false;
    const w = this.host.game.layout.worldConnector(ref, this.jointScratch);
    return inTunnel(this.host.game.landscape, w.x, w.z, w.y);
  }

  /** The Signal tool's aim at a screen point: a pair, or (One way) one alone, R's flip applied. */
  private toolAim(x: number, y: number): Aim {
    return this.aim(x, y, this.signalOneWay ? "one-way" : "pair", NaN, NaN, this.toolFlip, true);
  }

  /**
   * With the Signal tool, the mouse over the map: a ghost where a click would put a signal (and which way a one-way one
   * faces), or the lone signal a One way click would turn round shown turned. Worked out again only for another spot.
   */
  hover(x: number, y: number): void {
    this.hoverAt = { x, y };
    this.showPreview(this.toolAim(x, y));
  }

  /** The tool's preview (hover, or a finger pressed on the track) of what a tap there does. */
  private showPreview(a: Aim): void {
    const g = this.host.game;
    const L = g.layout;
    const turned = a.turn !== -1 && !a.why ? L.joinedConnector(L.getSignal(a.turn)?.at ?? -1) : -1;
    const at = a.turn !== -1 ? turned : a.at;
    const key = `${at}:${a.both}:${a.turn}`;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    if (at === -1) {
      if (this.hoverGhost) this.hoverGhost.visible = false;
      g.redraw();
      return;
    }
    if (!this.hoverGhost) {
      this.hoverGhost = markSetGhost(g.mats);
      g.scene.add(this.hoverGhost);
    }
    const j = postAt(L, at);
    placeSetGhost(this.hoverGhost, L, at, a.both, j ? this.arrowScale(g.camera.position.clone().set(j.x, j.y, j.z)) : 1);
    this.hoverGhost.visible = true;
    g.redraw();
  }

  /** The tool's preview put away (the tool off, the pointer off the map, a run begun). */
  hideHover(): void {
    this.hoverAt = null;
    this.hoverKey = "";
    if (!this.hoverGhost) return;
    const g = this.host.game;
    g.scene.remove(this.hoverGhost);
    disposeObject(this.hoverGhost);
    this.hoverGhost = null;
    g.redraw();
  }

  /**
   * With the Signal tool: a pair on the joint nearest a tap, one each way (or the one way still free). The One way's:
   * one alone, facing the way trains run there (or away from the camera), offered turned round on its toast; a tap by a
   * lone one turns it round. `aimed`: the aim shown when the finger went down (so it lands where its ghost stood).
   */
  placeAt(x: number, y: number, aimed?: Aim): void {
    const g = this.host.game;
    const a = aimed ?? this.toolAim(x, y);
    if (a.turn !== -1) {
      if (a.why) this.host.hud.refuse(a.why);
      else if (this.turn(a.turn)) this.host.hud.toast(tr("Turned round"), false, 1600);
      g.invalidate();
      return;
    }
    if (a.at === -1) {
      if (a.why) this.refuseNear(a.why, x, y, this.signalOneWay ? "one-way" : "pair");
      else this.host.hud.toast(tr("Tap the track to put a signal there"));
      return;
    }
    if (this.signalOneWay) {
      const id = this.host.editor().addSignals([a.at])[0] ?? -1;
      if (id !== -1) this.offerTurn(id, say(ONE_WAY_PLACED));
    } else this.host.editor().addSignals(a.both ? this.pairOf(a.at) : [a.at]);
    g.invalidate();
  }

  /** What a tap of the tool at a screen point would do (`Aim`): kept as a finger goes down, shown as its preview. */
  pressAt(x: number, y: number): Aim | null {
    const a = this.toolAim(x, y);
    if (a.at === -1 && a.turn === -1 && !a.why) return null;
    this.showPreview(a);
    return a;
  }

  /** Is there track under a screen point (a joint within reach, or track within a train's drop range)? */
  onTrackAt(x: number, y: number): boolean {
    const ground = this.host.groundAt(x, y);
    if (!ground) return false;
    const snap = this.host.isTouch() ? SIGNAL_SNAP_PX.touch : SIGNAL_SNAP_PX.mouse;
    if (this.jointsNear(x, y, snap) > 0) return true;
    return !!nearestCursor(this.host.game.layout, ground.x, ground.z, Math.max(TRAIN_DROP_RANGE, snap * this.mmPerPx(ground)), this.host.cameraHeading());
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
    if (!m.moved) this.hideHover();
    m.moved = true;
    const ground = this.host.groundAt(x, y);
    if (!ground) return;
    const near = nearestCursor(layout, ground.x, ground.z, Math.max(TRAIN_DROP_RANGE, SIGNAL_SNAP_PX.touch * this.mmPerPx(ground)), this.host.cameraHeading());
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
    if (Math.hypot(ground.x - j.x, ground.z - j.z) > Math.max(40, SIGNAL_SNAP_PX.touch * this.mmPerPx(ground))) return;
    const last = m.ats.length > 0 ? postAt(layout, m.ats[m.ats.length - 1]) : null;
    if (last && Math.hypot(last.x - j.x, last.z - j.z) < m.gap) return;
    m.ats.push(at);
    // (Both posts of the pair each joint gets, the other only where that way's free. One way: the one, facing the way drawn.)
    const ghost = markSetGhost(g.mats);
    placeSetGhost(ghost, layout, at, !m.oneWay && this.pairOf(at).length > 1, this.arrowScale(ground));
    g.scene.add(ghost);
    m.ghosts.push(ghost);
    g.redraw();
  }

  clearRun(m: SignalRunMode): void {
    const g = this.host.game;
    for (const gh of m.ghosts) {
      g.scene.remove(gh);
      disposeObject(gh);
    }
    m.ghosts = [];
    this.hideHover();
    g.invalidate();
  }

  /**
   * The Signal tool's drag let go: its signals put down, a pair at each joint (the One way's: one, facing the way it was
   * drawn), one undo step; hardly moved, a tap: as `placeAt`, where its preview stood.
   */
  endRun(m: SignalRunMode, x: number, y: number): void {
    this.clearRun(m);
    this.host.setIdle();
    this.host.game.controls.enabled = true;
    if (!m.moved) {
      this.placeAt(x, y, m.aim ?? undefined);
      return;
    }
    const ats = m.ats.filter((at) => !this.jointInTunnel(at));
    if (ats.length < m.ats.length) this.host.hud.toast(say(SIGNAL_DARK));
    if (ats.length > 0) this.host.editor().addSignals(m.oneWay ? ats : ats.flatMap((at) => this.pairOf(at)));
  }

  /**
   * The signal mark whose post is near a screen point (CSS px): within `SIGNAL_PICK_PX` of its post on screen (a 44 px
   * target on touch, whatever the zoom: the user, "selecting them is also very difficult"); −1: none. `d`: how far.
   */
  markNear(x: number, y: number, touch: boolean): { id: number; d: number } {
    const g = this.host.game;
    const r = g.canvas.getBoundingClientRect();
    return g.marksView.pickNear(x - r.left, y - r.top, g.camera, r.width, r.height, touch ? SIGNAL_PICK_PX.touch : SIGNAL_PICK_PX.mouse);
  }

  /** The signal mark whose post is near a screen point (`markNear`), or −1. */
  markAt(x: number, y: number, touch: boolean): number {
    return this.markNear(x, y, touch).id;
  }

  /**
   * The mouse over the map with nothing in hand: a signal it's over is lit (its blocks tinted, the pointer a hand), so a
   * click is seen to open it before it's made. Only on a change of signal.
   */
  hoverMark(x: number, y: number | null): void {
    const g = this.host.game;
    const id = y === null || g.layout.signalCount === 0 ? -1 : this.markAt(x, y, false);
    if (id === this.hoverMarkId) return;
    this.hoverMarkId = id;
    g.canvas.style.cursor = id !== -1 ? "pointer" : "";
    // (A signal's card open, or an engine card's red: that tint stays.)
    if (this.selectedMark !== -1 || this.waitTintAt !== -1) return;
    const m = id !== -1 ? g.layout.getSignal(id) : undefined;
    if (m) this.showTint(m.at);
    else if (g.blockTint.hide()) g.redraw();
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
    this.host.hud.showPieceCard(false, this.markTitle(id), false, false, false, waits ? "" : tr("Too short for a train to wait here"));
    this.host.hud.setPieceDetailWarn(!waits);
    // Remove, said plainly (the user: "there doesn't seem to be a way to remove signals"): the set, one undo step.
    const pair = !!g.layout.signalPartner(id);
    this.host.hud.setDeleteLabel(pair ? tr("Remove signals") : tr("Remove signal"), pair ? tr("Take this signal and the one facing the other way off the track (Del)") : tr("Take this signal off the track (Del)"));
    // How it works (the user: "auto or forced on or off"): Auto, Always red (a tap holds it so too), Always green.
    this.host.hud.showSignalModes(MODES.map((x) => ({ label: say(x.label), title: say(x.title), lamps: x.lamps })), SIGNAL_MODES.indexOf(m.mode), (i) => {
      g.sim.setMarkMode(id, SIGNAL_MODES[i]);
      this.host.onSwitched();
      g.invalidate();
      if (this.selectedMark === id) this.showMarkCard();
    });
    // (A pair's Turn round had nowhere to go: the other way is its partner's. It offers One way only: this one kept,
    // its partner taken off. A lone one turns round, or gets a partner with Both ways.)
    const levers = pair
      ? [{ label: tr("One way only"), title: tr("Keep this signal, facing the way it does; take off the one facing the other way") }]
      : [
          { label: tr("Turn round"), title: tr("Guard trains going the other way") },
          { label: tr("Both ways"), title: tr("Add a signal facing the other way on this joint") },
        ];
    const styles = this.host.styles?.() ?? STYLES;
    const looks = styles.includes("colour-light") ? tr("Lamps, semaphore or colour light: a tap shows the next") : tr("Lamps or semaphore: a tap shows the next");
    this.host.hud.showLevers([...levers, { label: tr("Look: {style} ▸", { style: say(STYLE_NAMES[m.style]) }), title: looks }], (i) => {
      const what = i === levers.length ? "look" : pair ? "one-way" : i === 0 ? "turn" : "both";
      if (what === "one-way") {
        const partner = g.layout.signalPartner(id);
        if (partner) this.host.editor().removeSignal(partner.id);
      } else if (what === "turn") {
        const cramped = this.turnRoomless(id);
        if (cramped) this.host.hud.refuse(cramped);
        else if (!this.host.editor().turnSignal(id)) this.host.hud.toast(tr("A signal faces that way here already"));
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
    switch (w.why) {
      case "held":
        return tr("Signal · red: held here");
      case "forced":
        return tr("Signal · green: always");
      case "train":
        return tr("Signal · red: a train is on the line ahead");
      case "turn":
        return tr("Signal · red: a train waits here for its turn");
      case "points":
        return tr("Signal · red: a train's way through the points isn't set");
      default: {
        // (Too close behind points for a train to wait at, clear of them: trains run on past it to the next place they
        // can (routing redesign §4.4). Said for the trains on the track; with none, for an engine alone.)
        const lengths = [...g.sim.trains()].map((t) => trainLength(t));
        if (lengths.length === 0) lengths.push(CAR_SPECS.engine.length);
        const short = lengths.filter((l) => w.room < l + ROAD_MARGIN).length;
        if (short === lengths.length) return tr("Signal · green: too close to the points for a train to wait here");
        if (short > 0) return tr("Signal · green: too close to the points for long trains to wait here");
        return tr("Signal · green: the line ahead is clear");
      }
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

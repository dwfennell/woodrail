import { Vector3 } from "three";
import { getPieceDef } from "../track";
import type { Hud } from "../ui/hud";
import type { DrawHand } from "./draw-hand";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import { coalesced, type Mode, type Press } from "./interaction-types";
import type { PlaceRules } from "./place-rules";
import type { RoadHand } from "./road-hand";
import type { PinHint, PinHintState } from "./switch-pin";
import { branchStrayed, decideHold, DRAW_HOLD_MS, HOLD_MS, HOLD_SLOP, holdPicksUp, PIN_HOLD_MS, undoesHold } from "./touch-hold";
import { pressPins } from "./touch-pick";

/** What the press's timers read from the interaction that owns them: its parts, its mode, and the gestures they start. */
export interface PressHoldHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly roads: RoadHand;
  readonly draw: DrawHand;
  readonly placeRules: PlaceRules;
  /** The pinning hints (the interaction's own: a test resets them through it). */
  readonly pinHint: PinHint;
  /** The fingers on the screen (pointer ids). */
  readonly touches: ReadonlySet<number>;
  readonly getMode: () => Mode;
  readonly setMode: (m: Mode) => void;
  /** The Draw chip is on. */
  readonly drawing: () => boolean;
  /** A drag draws now (Draw on, and not planning a route). */
  readonly drawsNow: () => boolean;
  readonly picking: () => boolean;
  readonly onPickPlace: () => Interaction["onPickPlace"];
  readonly dragsWhatsPressed: (press: Press, pointerType: string) => boolean;
  readonly startDrag: (m: Extract<Mode, { kind: "press" }>) => boolean;
  readonly updateDrag: (x: number, y: number) => void;
  readonly updateDrawFrom: (e: PointerEvent) => void;
  readonly cancel: () => void;
  readonly clearSelection: () => void;
  readonly selectMark: (id: number) => void;
  readonly togglePin: (pieceId: number, cue?: boolean) => string | null;
}

/**
 * A press's timers, on touch and on a lever: a finger resting long enough picks up what's under it (a hold), and one
 * resting on a switch's lever pins it. Decided by when things happened, not when the browser got round to saying so: a
 * slow phone's late moves or lift can undo a hold or a pin (`vetoHold`, `vetoPin`). Split out of `Interaction`
 * (src/game/interaction.ts), which owns it, reads its state on its moves and lifts, and clears it on a cancel.
 */
export class PressHold {
  private readonly game: Game;
  private readonly hud: Hud;
  private readonly roads: RoadHand;
  private readonly draw: DrawHand;
  private readonly placeRules: PlaceRules;
  private readonly pinHint: PinHint;
  private readonly touches: ReadonlySet<number>;

  constructor(private readonly host: PressHoldHost) {
    this.game = host.game;
    this.hud = host.hud;
    this.roads = host.roads;
    this.draw = host.draw;
    this.placeRules = host.placeRules;
    this.pinHint = host.pinHint;
    this.touches = host.touches;
  }

  private get mode(): Mode {
    return this.host.getMode();
  }
  private set mode(m: Mode) {
    this.host.setMode(m);
  }
  private get drawing(): boolean {
    return this.host.drawing();
  }
  private get drawsNow(): boolean {
    return this.host.drawsNow();
  }
  private get picking(): boolean {
    return this.host.picking();
  }
  private get onPickPlace() {
    return this.host.onPickPlace();
  }

  /**
   * On touch, a press on something that isn't selected but a long press would pick up: wait to see whether the finger
   * rests (a hold) or moves (a pan). The cue that it's been picked up is the thing lifting under the finger, and a short
   * buzz where the phone has one.
   */
  armHold(m: Extract<Mode, { kind: "press" }>, t: number): void {
    // (Out of reach, a line's body is only branched off: see `far`. A road tapped to turn a deck, only tapped.)
    if (m.far || (m.press.kind === "piece" && m.press.tapOnly)) return;
    const k = m.press.kind;
    // (A town's house in Game mode is picked up as a piece is: a finger resting on it; a grand project's site too.)
    // (And a town's street, as its houses: issue #18.)
    const house = (m.press.kind === "prop" && (this.placeRules.townHouse(m.press.propId) || this.placeRules.grandSite(m.press.propId))) || (m.press.kind === "road" && this.roads.townStreet(m.press.cell));
    const target = k === "piece" || k === "car" || k === "depot" || k === "cargo" ? k : house || k === "signal" ? "piece" : null;
    // Drawing, on a line's body: a drag draws a branch, so a long press (a mouse's too) is how the piece is picked up.
    // (Never while planning a route: then a press draws nothing, `drawsNow`, and a hold picks nothing up.)
    const branch = this.drawsNow && m.branch !== undefined;
    if (!branch && (!target || this.onPickPlace || !holdPicksUp(target, m.pointerType) || this.host.dragsWhatsPressed(m.press, m.pointerType))) return;
    // Drawing is its own tool: a finger resting there neither picks anything up nor starts a line (Rail and road's).
    // (But a town's house, which no line is drawn from, lifts as it does with drawing off.)
    if (this.drawing && !branch && !house) return;
    if (m.press.kind === "piece" && (this.picking || (this.placeRules.fixedLabel(m.press.pieceId) && !this.placeRules.movesAsPlaced(m.press.pieceId)))) return;
    if (m.press.kind === "depot" && this.placeRules.movableIndustry(m.press.depotId) === -1) return;
    const ms = branch ? DRAW_HOLD_MS : HOLD_MS;
    m.hold = { timer: window.setTimeout(() => this.holdFired(m), ms), t, strayedAt: null, ms };
    this.holdFrom = { t, ms };
  }

  /** When (event time) the last press that may become a hold came down, and its hold's time, till the gesture ends: see `beginTwist`. */
  holdFrom: { t: number; ms: number } | null = null;

  /**
   * A press on a switch's lever (or its semaphore), with a finger or a mouse: if it rests `PIN_HOLD_MS`, the switch is
   * pinned (or unpinned), and letting go doesn't flip it as well; a tap still flips it. Decided as a pickup's hold is,
   * by when things happened (see `pinFired`, `vetoPin`). Not a signal's lever, nor a deck's (they've nothing to pin),
   * and never while planning a route (a press there is a floor tap: nothing comes to this).
   */
  armPin(m: Extract<Mode, { kind: "press" }>, t: number): void {
    if (m.press.kind !== "lever" || m.press.road || this.onPickPlace || !pressPins(m.press.slack)) return;
    const piece = this.game.layout.getPiece(m.press.pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def?.isSwitch || def.gated || def.signal) return;
    m.pin = { timer: window.setTimeout(() => this.pinFired(m), PIN_HOLD_MS), t, strayedAt: null };
  }

  /** The pin's time is up: a frame on (moves a slow phone queued are seen first), pin it, if the press still rests. */
  private pinFired(m: Extract<Mode, { kind: "press" }>): void {
    requestAnimationFrame(() => {
      const pin = m.pin;
      if (this.mode !== m || !pin || m.press.kind !== "lever") return;
      if (decideHold(pin.strayedAt, performance.now() - pin.t, this.touches.size, PIN_HOLD_MS) !== "hold") return;
      m.pin = undefined;
      if (m.hold) clearTimeout(m.hold.timer);
      // The press is used up: letting go doesn't flip it as well.
      this.mode = { kind: "idle" };
      this.game.controls.enabled = true;
      const hints = this.pinHint.state();
      const said = this.host.togglePin(m.press.pieceId);
      this.pinUnsure = { pointerId: m.pointerId, t: pin.t, x: m.x, y: m.y, pieceId: m.press.pieceId, corner: m.press.corner, hints, said };
    });
  }

  /**
   * Pinned by the pin's timer, before any move had been seen: a slow phone may deliver the moves of a pan (or the lift
   * of a tap) only now. Settled (null) by the first move from after the pin's time.
   */
  pinUnsure: { pointerId: number; t: number; x: number; y: number; pieceId: number; corner?: number; hints: PinHintState; said: string | null } | null = null;

  /**
   * A pin the late moves or lift undid (`pinUnsure`): unpinned, quietly, and what it said taken back (its toast, and
   * the hints as they were), so the tap it really was says how to pin if that's still to say.
   */
  undoPin(u: NonNullable<PressHold["pinUnsure"]>): void {
    this.host.togglePin(u.pieceId, false);
    this.pinHint.restore(u.hints);
    if (u.said) this.hud.withdrawToast(u.said);
  }

  /** True if late moves showed a pin was really a pan: it's unpinned again (the view has the gesture from here). */
  vetoPin(e: PointerEvent): boolean {
    const u = this.pinUnsure;
    if (!u || u.pointerId !== e.pointerId) return false;
    for (const c of coalesced(e)) {
      const at = c.timeStamp - u.t;
      if (at >= PIN_HOLD_MS) break;
      if (undoesHold(at, Math.hypot(c.clientX - u.x, c.clientY - u.y), false, PIN_HOLD_MS)) {
        this.pinUnsure = null;
        this.undoPin(u);
        return true;
      }
    }
    if (e.timeStamp - u.t >= PIN_HOLD_MS) this.pinUnsure = null;
    return false;
  }

  /** The hold's buzz a frame on, if `still()` says the pickup still stands then. */
  private holdCueIf(still: () => boolean): void {
    requestAnimationFrame(() => {
      if (still()) this.holdCue();
    });
  }

  /** The cue that something's been taken hold of: a short buzz where the phone has one (the lift is the rest). */
  holdCue(): void {
    try {
      navigator.vibrate?.(15);
    } catch {
      // (Some browsers refuse it without a gesture of their own: the lift is cue enough.)
    }
  }

  /** Picked up with a hold and not moved since: letting go puts it back as it was (and selects it, as a tap would). */
  heldStill: { pointerId: number; x: number; y: number; press: Press } | null = null;

  /**
   * The hold's time is up. Not decided here and now: moves the browser has queued (a slow phone) are seen first, a
   * frame on, and they say whether the finger had already strayed (a pan) before the time was up.
   */
  private holdFired(m: Extract<Mode, { kind: "press" }>): void {
    requestAnimationFrame(() => {
      const h = m.hold;
      if (this.mode !== m || !h || h.armed) return;
      const outcome = decideHold(h.strayedAt, performance.now() - h.t, this.touches.size, h.ms);
      if (outcome !== "hold") return;
      // A signal: a long press opens its card (signals spec §4); a drag then moves it.
      if (m.press.kind === "signal") {
        m.hold = undefined;
        this.host.selectMark(m.press.markId);
        this.mode = { kind: "idle" };
        this.game.controls.enabled = true;
        this.holdCueIf(() => true);
        return;
      }
      // A train is picked up once the finger moves: let go here and it's selected, still running, as it was.
      if (m.press.kind === "car") {
        h.armed = true;
        this.holdCueIf(() => this.mode === m && !!m.hold?.armed);
        return;
      }
      m.hold = undefined;
      if (!this.host.startDrag(m)) return;
      this.heldStill = { pointerId: m.pointerId, x: m.x, y: m.y, press: m.press };
      this.heldUnsure = { pointerId: m.pointerId, x: m.x, y: m.y, t: h.t, ms: h.ms, press: m };
      this.host.updateDrag(m.x, m.y);
      // (The buzz waits a frame: moves a slow phone delivers late may yet undo the pickup, and it shouldn't buzz then.)
      const drag = this.mode;
      this.holdCueIf(() => this.mode === drag);
    });
  }

  /**
   * Picked up by the hold's timer, before any move had been seen: a slow phone may deliver the moves of a pan only now.
   * If the first moves to come say the finger had strayed before the hold's time was up, it was a pan: put it back.
   * Settled (null) by the first move from after that time.
   */
  heldUnsure: { pointerId: number; x: number; y: number; t: number; ms: number; press: Extract<Mode, { kind: "press" }> } | null = null;

  /**
   * A branch waiting for its way: the moves a slow phone ran together into this event, in order, so the switch faces
   * the way the finger set off (see `DrawHand.feel`), on the event that starts the branch as on every one after.
   */
  feelBranch(e: PointerEvent): void {
    if (this.draw.branchPending) for (const c of coalesced(e)) this.draw.feel(c.clientX, c.clientY);
  }

  /** Has a press's finger strayed from where it came down (a pan; drawing, on a line's body, a branch): see `armHold`. */
  strayed(m: Extract<Mode, { kind: "press" }>, dx: number, dy: number): boolean {
    return m.branch !== undefined && this.drawsNow ? branchStrayed(dx, dy, m.across) : Math.hypot(dx, dy) >= HOLD_SLOP;
  }

  /** The screen's unit normal to a line through world point `at` running at `heading` (for `branchStrayed`), or undefined. */
  screenAcross(at: Vector3, heading: number): [number, number] | undefined {
    const cam = this.game.camera;
    const a = at.clone().project(cam);
    const b = new Vector3(at.x + Math.cos(heading) * 50, at.y, at.z + Math.sin(heading) * 50).project(cam);
    // (Screen y runs down; the normal's sign doesn't matter.)
    const dx = b.x - a.x;
    const dy = -(b.y - a.y);
    const r = this.game.canvas.getBoundingClientRect();
    const sx = (dx * r.width) / 2;
    const sy = (dy * r.height) / 2;
    const l = Math.hypot(sx, sy);
    return l < 1e-6 ? undefined : [-sy / l, sx / l];
  }

  /** True if the late moves undid a pickup that was really a pan (the view takes the gesture from here). */
  vetoHold(e: PointerEvent): boolean {
    const u = this.heldUnsure;
    if (!u || u.pointerId !== e.pointerId) return false;
    for (const c of coalesced(e)) {
      const at = c.timeStamp - u.t;
      if (at >= u.ms) break;
      // (Drawing, on a line's body: a few pixels across it is enough, and it was a branch, not a pan.)
      const strayed = at < u.ms && this.strayed(u.press, c.clientX - u.x, c.clientY - u.y);
      if (strayed || undoesHold(at, Math.hypot(c.clientX - u.x, c.clientY - u.y), false, u.ms)) {
        this.heldUnsure = null;
        this.heldStill = null;
        this.host.cancel();
        const b = u.press.branch;
        if (b !== undefined && this.drawsNow && this.touches.size <= 1 && this.draw.beginBranch(u.x, u.y, b)) {
          this.host.clearSelection();
          this.game.controls.enabled = false;
          this.mode = { kind: "draw-track", pointerId: e.pointerId };
          this.feelBranch(e);
          this.host.updateDrawFrom(e);
        } else if (e.pointerType === "touch") this.game.touchCamera.takeOver(e.pointerId, u.x, u.y, e.timeStamp);
        return true;
      }
    }
    if (e.timeStamp - u.t >= u.ms) this.heldUnsure = null;
    return false;
  }
}

import {
  ADAPTER_LENGTH,
  DOUBLE_TRACK_SPACING,
  LOOP_RADIUS,
  SMALL_LOOP_RADIUS,
  JOINER_LENGTH,
  BRIDGE_LENGTH,
  ARCH_CENTRES,
  ARCH_RADIUS,
  VIADUCT_ARCH_CENTRES,
  VIADUCT_ARCH_RADIUS,
  VIADUCT_LENGTH,
  BUFFER_LENGTH,
  CROSSING_SIZE,
  CURVE_SWEEP,
  LARGE_CURVE_RADIUS,
  RAMP_LENGTH,
  RISER_HEIGHT,
  SMALL_CURVE_RADIUS,
  SWITCH_LENGTH,
  WIDE_CURVE_RADIUS,
  UNDERPASS_DIP,
  MOUTH_DEPTH,
  MOUTH_LENGTH,
  SHORT_MOUTH_DEPTH,
  SHORT_MOUTH_LENGTH,
  UNDERPASS_EASE,
  UNDERPASS_LENGTH,
} from "./constants";
import { normalizeAngle, type Pose } from "./math";
import type { PathGeom } from "./path";
import { KITS, type KitTypeId } from "./kits";
import { pose, straight } from "./shapes";

export type ConnectorKind = "peg" | "socket";

/** pose.heading points outward from the piece. */
export interface ConnectorDef {
  readonly kind: ConnectorKind;
  readonly pose: Pose;
  readonly y: number;
}

/** to === null means the path ends at a buffer inside the piece. */
export interface PathDef {
  readonly from: number;
  readonly to: number | null;
  readonly geom: PathGeom;
}

export type PieceTypeId =
  | "straight-54"
  | "straight-108"
  | "straight-144"
  | "straight-216"
  | "straight-36"
  | "straight-288"
  | "straight-72"
  | "straight-90"
  | "straight-126"
  | "straight-162"
  | "straight-180"
  | "straight-198"
  | "curve-large"
  | "curve-small"
  | "curve-wide"
  | "s-curve"
  | "s-curve-short"
  | "switch"
  | "switch-y"
  | "switch-3way"
  | "crossing"
  | "crossing-45"
  | "slip-single"
  | "slip-double"
  | "switch-3way-double"
  | "signal"
  | "ramp"
  | "rack"
  | "rack-short"
  | "riser"
  | "bridge"
  | "bridge-curve"
  | "viaduct"
  | "far-bridge"
  | "far-bridge-ramp"
  | "underpass"
  | "tunnel-mouth"
  | "tunnel-mouth-short"
  | "buffer"
  | "buffer-turnback"
  | "adapter-peg"
  | "adapter-socket"
  | "joiner"
  | "balloon-loop"
  | "double-straight"
  | "crossover"
  | "split"
  | "double-curve"
  | "ramp-curve"
  | "ramp-curve-small"
  | "ramp-curve-wide"
  | "balloon-loop-small"
  | "wye"
  | "station"
  | "depot-forest"
  | "depot-sawmill"
  | "depot-workshop"
  | "depot-farm"
  | "depot-mill"
  | "depot-quarry"
  | "depot-mine"
  | "depot-foundry"
  | "depot-carpenter"
  | "depot-smithy"
  | "depot-power"
  | "depot-harbour"
  | "depot-warehouse"
  | "depot-school"
  | "depot-dairy"
  | "depot-bakery"
  | "depot-orchard"
  | "depot-cocoagrove"
  | "depot-juicer"
  | "depot-creamery"
  | "depot-icecream"
  | "depot-brickworks"
  | "depot-carworks"
  | "depot-oilwell"
  | "depot-waterpump"
  | "depot-beet"
  | "depot-jam"
  | "depot-chocolate"
  | "depot-flowers"
  | "depot-dyeworks"
  | "depot-glassworks"
  | "depot-toyworks"
  | "depot-postoffice"
  | "depot-airport"
  | "depot-mast"
  | JoinTypeId
  | FitTypeId
  | KitTypeId;

/**
 * Join pieces: S-bends `length` long shifting the line `offset` to the left (flipped: right), on the 18 mm track
 * lattice. Never in the tray: the Auto piece becomes one to meet a free end a little to one side (`fitAutoStraight`).
 */
export type JoinTypeId = `join-${number}-${number}`;

/**
 * The Auto piece's shapes with a peg at both ends ("pp") or a hole at both ends ("hh"): a straight (`offset` 0) or a
 * join `length` long, for meeting two ends of the same kind (two holes facing each other). Never in the tray.
 */
export type FitTypeId = `fit-${number}-${number}-${"pp" | "hh"}`;

export interface PieceDef {
  readonly type: PieceTypeId;
  readonly connectors: readonly ConnectorDef[];
  readonly paths: readonly PathDef[];
  readonly flippable: boolean;
  readonly isSwitch: boolean;
  /** Height this piece provides to pieces resting on top of it (risers). 0 for track. */
  readonly supportHeight: number;
  /** Double track: the centre line of the board between its two lines (drawing only). */
  readonly web?: PathGeom;
  /**
   * A signal: guards trains running from connector 0 toward 1, stopping them at `stopAt` (mm along the path) while the
   * line ahead is occupied or it's held at red (see the sim's block working).
   */
  readonly signal?: { readonly stopAt: number };
  /**
   * Its paths are the ways a moving deck can lie (a turntable's): only the one its state picks (`switchState` mod the
   * number of paths) joins its ends; every other end is open while the deck lies elsewhere (a train turns back there).
   */
  readonly gated?: boolean;
  /**
   * A lift (a train lift's platform: `gated` too): its paths are the platform standing at each of its ends (path k at
   * end k's height, from that end into the piece, ending there), and the sim works it (see `Sim.carry`): a train that
   * comes onto the platform halts on it, and it's carried to the other end over `seconds`, then drives off there.
   */
  readonly lift?: { readonly seconds: number };
  /**
   * A lift bridge's span (`gated` too, one path): raised for a boat (`Sim.raiseBridge`), it joins nothing (its ends
   * hold trains as a closed lift's do) till it's down again. `rise`: how high it goes (mm).
   */
  readonly drawbridge?: { readonly rise: number };
  /**
   * Points with a lever at every end (a wye's three corners, #15): each end's road is its own bit of the state (bit k:
   * end k's second road), so a train can be sent any of the ways. Other points have one lever: the state picks the road
   * from every end alike (`wayAt`).
   */
  readonly cornerLevers?: boolean;
  /**
   * A three-way with two levers, one for each branch (the double three-way, tech-tree T3): lever k sends trains from
   * the trunk to branch k (road k + 1) or back straight on. Its state is a plain three-way's (0 straight, 1 and 2 its
   * branches), so it routes as one (`wayAt`); only a lever tap differs (`pairLeverState`).
   */
  readonly pairLevers?: boolean;
  /**
   * A slip (tech-tree T4): a 45° crossing whose ends may also turn onto the other line along a curve. One lever: every
   * end straight across (0) or every end onto its curve (1). Its chevrons show every end with a choice.
   */
  readonly slip?: boolean;
}

/** The paths (a bit each) of a piece that end at its connector. */
export function pathsAt(def: PieceDef, connector: number): number {
  let bits = 0;
  for (let i = 0; i < def.paths.length; i++) if (def.paths[i].from === connector || def.paths[i].to === connector) bits |= 1 << i;
  return bits;
}

/**
 * Which of the roads from end `entry` (`count` of them, as `routeFrom` counts them) points in `state` give: the state
 * mod the count; for points with a lever at each end (`cornerLevers`), that end's own bit.
 */
export function wayAt(def: PieceDef, state: number, entry: number, count: number): number {
  return def.cornerLevers ? ((state >> entry) & 1) % count : state % count;
}

/** The state that sets end `entry` to road `option` (`wayAt`), the other ends' levers as they are in `state`. */
export function setWayAt(def: PieceDef, state: number, entry: number, option: number): number {
  return def.cornerLevers ? (state & ~(1 << entry)) | ((option & 1) << entry) : option;
}

/** A switch's levers: one, or one at each end (`cornerLevers`). */
export function leverCount(def: PieceDef): number {
  return def.cornerLevers ? def.connectors.length : def.pairLevers ? 2 : 1;
}

/**
 * A double three-way's state after a tap on lever `k` (`pairLevers`): its branch (road k + 1) if it isn't set to it,
 * else straight on. One lever thrown puts the other back, so the two never fight.
 */
export function pairLeverState(state: number, k: number): number {
  return state === k + 1 ? 0 : k + 1;
}

/**
 * A one-lever wye's state (saves from before #15: the one lever set every end alike) as a state with a lever at each
 * corner: its road at each end the same as before.
 */
export function cornersFromOneLever(state: number): number {
  return state % 2 === 1 ? 0b111 : 0;
}

/**
 * How long a deck takes to turn or slide to its next road (s): it joins nothing till it's there (the sim's
 * `toggleSwitch`, `Layout.deckTurning`), and `KitView` glides it over the same time.
 */
export const DECK_GLIDE_S = 1;

/** The most ends a piece has (a turntable's eight roads). */
export const MAX_CONNECTORS = 8;

const offsetPose = (p: Pose, dx: number, dz: number): Pose => ({ x: p.x + dx, z: p.z + dz, heading: p.heading });

function arcEnd(radius: number, sweep: number): Pose {
  const a = Math.abs(sweep);
  const sign = sweep >= 0 ? 1 : -1;
  return pose(radius * Math.sin(a), sign * radius * (1 - Math.cos(a)), sweep);
}


/** A tunnel mouth `length` long, down `depth` from its first end (a hole) to its second (a peg). */
function mouth(type: PieceTypeId, length: number, depth: number): PieceDef {
  return {
    type,
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(length, 0, 0), y: -depth },
    ],
    paths: [{ from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length, y0: 0, rise: -depth } }],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  };
}

/** Is this a tunnel mouth (either length)? */
export const isTunnelMouth = (type: PieceTypeId): boolean => type === "tunnel-mouth" || type === "tunnel-mouth-short";

/** A ramp round a quarter turn of radius `radius`, up one level (its high end a peg). */
function rampCurve(type: PieceTypeId, radius: number): PieceDef {
  const sweep = 2 * CURVE_SWEEP;
  return {
    type,
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: arcEnd(radius, sweep), y: RISER_HEIGHT },
    ],
    paths: [{ from: 0, to: 1, geom: { kind: "arc", start: pose(0, 0, 0), radius, sweep, y0: 0, rise: RISER_HEIGHT } }],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  };
}

function curve(type: PieceTypeId, radius: number): PieceDef {
  return {
    type,
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: arcEnd(radius, CURVE_SWEEP), y: 0 },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "arc", start: pose(0, 0, 0), radius, sweep: CURVE_SWEEP, y0: 0, rise: 0 } },
    ],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  };
}

/**
 * An S-curve `length` long that shifts the line `offset` to the left (flip it for right), ending on its starting
 * heading: two equal arcs bending opposite ways.
 */
function sCurve(type: PieceTypeId, length: number, offset: number): PieceDef {
  // Each arc turns θ with radius r: 2r·sin θ = length and 2r·(1 − cos θ) = offset, so tan(θ/2) = offset / length.
  const sweep = 2 * Math.atan(offset / length);
  const radius = length / (2 * Math.sin(sweep));
  return {
    type,
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(length, offset, 0), y: 0 },
    ],
    paths: [{ from: 0, to: 1, geom: { kind: "s", start: pose(0, 0, 0), radius, sweep, y0: 0, rise: 0 } }],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  };
}

const half = CROSSING_SIZE / 2;
const diag = half * Math.SQRT1_2;

const arcPath = (to: number, sweep: number): PathDef => ({
  from: 0,
  to,
  geom: { kind: "arc", start: pose(0, 0, 0), radius: LARGE_CURVE_RADIUS, sweep, y0: 0, rise: 0 },
});
const linePath = (to: number, length: number): PathDef => ({ from: 0, to, geom: { kind: "line", start: pose(0, 0, 0), length, y0: 0, rise: 0 } });

/**
 * The curve of a slip: from one end of a 45° crossing onto the other line's far end, an eighth of a turn. It meets
 * both ends exactly when its radius is diag / (1 − cos 45°) (about 174 mm, between the curve and the wide curve).
 */
export const SLIP_RADIUS = diag / (1 - Math.SQRT1_2);

/**
 * A slip: the 45° crossing (its connectors and its two straights, first), and its curves: from end 0 onto the other
 * line's end 3, and (double) from end 2 onto end 1. Points, one lever: straight across, or onto the curves.
 */
function slip(type: PieceTypeId, double: boolean): PieceDef {
  const crossing = crossing45();
  const curves: PathDef[] = [{ from: 0, to: 3, geom: { kind: "arc", start: pose(0, 0, 0), radius: SLIP_RADIUS, sweep: CURVE_SWEEP, y0: 0, rise: 0 } }];
  if (double) curves.push({ from: 2, to: 1, geom: { kind: "arc", start: pose(half - diag, -diag, Math.PI / 4), radius: SLIP_RADIUS, sweep: -CURVE_SWEEP, y0: 0, rise: 0 } });
  return { ...crossing, type, paths: [...crossing.paths, ...curves], isSwitch: true, slip: true };
}

/** Two straights crossing at 45°, for lines meeting on the diagonal. */
function crossing45(): PieceDef {
  return {
    type: "crossing-45",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(CROSSING_SIZE, 0, 0), y: 0 },
      { kind: "socket", pose: pose(half - diag, -diag, Math.PI + Math.PI / 4), y: 0 },
      { kind: "peg", pose: pose(half + diag, diag, Math.PI / 4), y: 0 },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length: CROSSING_SIZE, y0: 0, rise: 0 } },
      { from: 2, to: 3, geom: { kind: "line", start: pose(half - diag, -diag, Math.PI / 4), length: CROSSING_SIZE, y0: 0, rise: 0 } },
    ],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  };
}

/**
 * A split (2026-11-09): the crossover's straight and its link over, with no line beside the single end. Its
 * trunk (0) a hole; its two ends pegs, `DOUBLE_TRACK_SPACING` apart (1 straight on, 2 the other line), as a double
 * track's. Its board is filled in between them, tapering to the trunk (`web`: an S to the middle of the two-track end).
 */
function split(): PieceDef {
  const s = (offset: number): PathGeom => {
    const sweep = 2 * Math.atan(offset / 216);
    return { kind: "s", start: pose(0, 0, 0), sweep, radius: 216 / (2 * Math.sin(sweep)), y0: 0, rise: 0 };
  };
  return {
    type: "split",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(216, 0, 0), y: 0 },
      { kind: "peg", pose: pose(216, DOUBLE_TRACK_SPACING, 0), y: 0 },
    ],
    // Straight on first, so the lever's "over" (state 1) picks the link, as a switch's does its curve.
    paths: [linePath(1, 216), { from: 0, to: 2, geom: s(DOUBLE_TRACK_SPACING) }],
    flippable: true,
    isSwitch: true,
    supportHeight: 0,
    web: s(DOUBLE_TRACK_SPACING / 2),
  };
}

/** A rack piece (`isRack`): straight, `length` long, rising `rise`, eased as a ramp is. */
function rack(type: PieceTypeId, length: number, rise: number): PieceDef {
  return {
    type,
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(length, 0, 0), y: rise },
    ],
    paths: [{ from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length, y0: 0, rise } }],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  };
}

const CATALOG: Record<PieceTypeId, PieceDef> = {
  "straight-54": straight("straight-54", 54),
  "straight-108": straight("straight-108", 108),
  "straight-144": straight("straight-144", 144),
  // A straight with a semaphore beside its far end: a train stops just short of it at red.
  signal: { ...straight("signal", 144), signal: { stopAt: 100 } },
  "straight-216": straight("straight-216", 216),
  "curve-large": curve("curve-large", LARGE_CURVE_RADIUS),
  "curve-small": curve("curve-small", SMALL_CURVE_RADIUS),
  "curve-wide": curve("curve-wide", WIDE_CURVE_RADIUS),
  // A tiny straight for closing small gaps, and an extra-long one for big runs.
  "straight-36": straight("straight-36", 36),
  "straight-288": straight("straight-288", 288),
  // The lengths in between, every 18 mm: what the auto straight shrinks to (not in the tray on their own).
  "straight-72": straight("straight-72", 72),
  "straight-90": straight("straight-90", 90),
  "straight-126": straight("straight-126", 126),
  "straight-162": straight("straight-162", 162),
  "straight-180": straight("straight-180", 180),
  "straight-198": straight("straight-198", 198),
  // S-curves shift the line sideways by a square, or half a square, ending the way they started.
  "s-curve": sCurve("s-curve", 216, 72),
  "s-curve-short": sCurve("s-curve-short", 144, 36),
  switch: {
    type: "switch",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(SWITCH_LENGTH, 0, 0), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, CURVE_SWEEP), y: 0 },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length: SWITCH_LENGTH, y0: 0, rise: 0 } },
      {
        from: 0,
        to: 2,
        geom: { kind: "arc", start: pose(0, 0, 0), radius: LARGE_CURVE_RADIUS, sweep: CURVE_SWEEP, y0: 0, rise: 0 },
      },
    ],
    flippable: true,
    isSwitch: true,
    supportHeight: 0,
  },
  // A Y: the trunk splits into a curve each way (the lever picks which).
  "switch-y": {
    type: "switch-y",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, -CURVE_SWEEP), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, CURVE_SWEEP), y: 0 },
    ],
    paths: [arcPath(1, -CURVE_SWEEP), arcPath(2, CURVE_SWEEP)],
    flippable: false,
    isSwitch: true,
    supportHeight: 0,
  },
  // Three ways: straight on, or a curve either side (the lever steps through them).
  "switch-3way": {
    type: "switch-3way",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(SWITCH_LENGTH, 0, 0), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, CURVE_SWEEP), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, -CURVE_SWEEP), y: 0 },
    ],
    paths: [linePath(1, SWITCH_LENGTH), arcPath(2, CURVE_SWEEP), arcPath(3, -CURVE_SWEEP)],
    flippable: false,
    isSwitch: true,
    supportHeight: 0,
  },
  // Two straights crossing at 45°, for lines meeting on the diagonal.
  "crossing-45": crossing45(),
  // Slips: a 45° crossing that can also turn, from one line onto the other (one curve, or one each way).
  "slip-single": slip("slip-single", false),
  "slip-double": slip("slip-double", true),
  // A three-way with a lever for each branch: either lever sends trains its branch's way, or back straight on.
  "switch-3way-double": {
    type: "switch-3way-double",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(SWITCH_LENGTH, 0, 0), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, CURVE_SWEEP), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, -CURVE_SWEEP), y: 0 },
    ],
    paths: [linePath(1, SWITCH_LENGTH), arcPath(2, CURVE_SWEEP), arcPath(3, -CURVE_SWEEP)],
    flippable: false,
    isSwitch: true,
    pairLevers: true,
    supportHeight: 0,
  },
  crossing: {
    type: "crossing",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(CROSSING_SIZE, 0, 0), y: 0 },
      { kind: "socket", pose: pose(half, -half, -Math.PI / 2), y: 0 },
      { kind: "peg", pose: pose(half, half, Math.PI / 2), y: 0 },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length: CROSSING_SIZE, y0: 0, rise: 0 } },
      {
        from: 2,
        to: 3,
        geom: { kind: "line", start: pose(half, -half, Math.PI / 2), length: CROSSING_SIZE, y0: 0, rise: 0 },
      },
    ],
    flippable: false,
    isSwitch: false,
    supportHeight: 0,
  },
  ramp: {
    type: "ramp",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(RAMP_LENGTH, 0, 0), y: RISER_HEIGHT },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length: RAMP_LENGTH, y0: 0, rise: RISER_HEIGHT } },
    ],
    // Flipped, its ends swap: a peg at the foot and a hole at the top, to come down from a peg (see `SWAPS_ENDS`).
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  },
  // A rack: a ramp so steep only a train with a rack engine climbs it (src/game/engines.ts, `Sim.mayRack`), a cog strip
  // down its middle. Two levels up in one ramp's length (its steepest slope 1); the short one a level up in half that.
  // Ends as a ramp's: a hole at the foot, a peg at the top; flipped, they swap (spec 2026-11-04-rail-types.md).
  rack: rack("rack", RAMP_LENGTH, 2 * RISER_HEIGHT),
  "rack-short": rack("rack-short", RAMP_LENGTH / 2, RISER_HEIGHT),
  riser: { type: "riser", connectors: [], paths: [], flippable: false, isSwitch: false, supportHeight: RISER_HEIGHT },
  // Bridges are track on painted arches that reach down to the ground, however high the deck is (see the landscape's
  // `bridgeLevels`): the piece's base is its deck.
  bridge: straight("bridge", BRIDGE_LENGTH),
  "bridge-curve": curve("bridge-curve", LARGE_CURVE_RADIUS),
  // The stone viaduct: a bridge twice as long, on four arches (`archesOf`), painted stone.
  viaduct: straight("viaduct", VIADUCT_LENGTH),
  // The Bridge to the Far Shore's deck (a grand project: src/game/far-bridge.ts), under its own trusses and piers: laid
  // by the game a level up over the strait, a ramp down at each end, and never the player's to place or lift.
  "far-bridge": straight("far-bridge", BRIDGE_LENGTH),
  "far-bridge-ramp": {
    type: "far-bridge-ramp",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(RAMP_LENGTH, 0, 0), y: RISER_HEIGHT },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length: RAMP_LENGTH, y0: 0, rise: RISER_HEIGHT } },
    ],
    // Flipped, its ends swap: a peg at the foot and a hole at the top, to come down from a peg (see `SWAPS_ENDS`).
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  },
  // A tunnel mouth: a straight sloping down two levels into the board, in a wooden-lined cutting, to track under the
  // felt (see `TUNNEL_COVER`); the short one down one level, to track under a hill. Its top end at the ground; flipped,
  // its ends swap (to come back up).
  "tunnel-mouth": mouth("tunnel-mouth", MOUTH_LENGTH, MOUTH_DEPTH),
  "tunnel-mouth-short": mouth("tunnel-mouth-short", SHORT_MOUTH_LENGTH, SHORT_MOUTH_DEPTH),
  // An underpass: a straight whose middle sinks into the board (a wooden-sided trench), so a bridge one level up can
  // cross over it with room for the tallest car (see `UNDERPASS_DIP`). Both ends are at the ground.
  underpass: {
    type: "underpass",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(UNDERPASS_LENGTH, 0, 0), y: 0 },
    ],
    paths: [{ from: 0, to: 1, geom: { kind: "line", start: pose(0, 0, 0), length: UNDERPASS_LENGTH, y0: 0, rise: 0, dip: UNDERPASS_DIP, dipEase: UNDERPASS_EASE } }],
    flippable: false,
    isSwitch: false,
    supportHeight: 0,
  },
  buffer: {
    type: "buffer",
    connectors: [{ kind: "socket", pose: pose(0, 0, Math.PI), y: 0 }],
    paths: [{ from: 0, to: null, geom: { kind: "line", start: pose(0, 0, 0), length: BUFFER_LENGTH, y0: 0, rise: 0 } }],
    // Flipped, its end is a peg (to stop a line that ends in a hole; see `SWAPS_ENDS`).
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  },
  // A yellow buffer with a flag. Every end of the line turns trains back now (see `Sim.move`): it differs only in looks.
  "buffer-turnback": {
    type: "buffer-turnback",
    connectors: [{ kind: "socket", pose: pose(0, 0, Math.PI), y: 0 }],
    paths: [{ from: 0, to: null, geom: { kind: "line", start: pose(0, 0, 0), length: BUFFER_LENGTH, y0: 0, rise: 0 } }],
    // Flipped, its end is a peg (to stop a line that ends in a hole; see `SWAPS_ENDS`).
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  },
  "adapter-peg": straight("adapter-peg", ADAPTER_LENGTH, "peg", "peg"),
  "adapter-socket": straight("adapter-socket", ADAPTER_LENGTH, "socket", "socket"),
  // A dog-bone: two pegs back to back, joining two track ends whose holes meet (no track of its own).
  joiner: straight("joiner", JOINER_LENGTH, "peg", "peg"),
  // Two straight lines side by side on one board.
  "double-straight": {
    type: "double-straight",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(216, 0, 0), y: 0 },
      { kind: "socket", pose: pose(0, DOUBLE_TRACK_SPACING, Math.PI), y: 0 },
      { kind: "peg", pose: pose(216, DOUBLE_TRACK_SPACING, 0), y: 0 },
    ],
    paths: [linePath(1, 216), { from: 2, to: 3, geom: { kind: "line", start: pose(0, DOUBLE_TRACK_SPACING, 0), length: 216, y0: 0, rise: 0 } }],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
    web: { kind: "line", start: pose(0, DOUBLE_TRACK_SPACING / 2, 0), length: 216, y0: 0, rise: 0 },
  },
  // Double track round an eighth of a turn: the two lines on concentric curves, still a square apart.
  "double-curve": {
    type: "double-curve",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS + DOUBLE_TRACK_SPACING, CURVE_SWEEP), y: 0 },
      { kind: "socket", pose: pose(0, DOUBLE_TRACK_SPACING, Math.PI), y: 0 },
      { kind: "peg", pose: offsetPose(arcEnd(LARGE_CURVE_RADIUS, CURVE_SWEEP), 0, DOUBLE_TRACK_SPACING), y: 0 },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "arc", start: pose(0, 0, 0), radius: LARGE_CURVE_RADIUS + DOUBLE_TRACK_SPACING, sweep: CURVE_SWEEP, y0: 0, rise: 0 } },
      { from: 2, to: 3, geom: { kind: "arc", start: pose(0, DOUBLE_TRACK_SPACING, 0), radius: LARGE_CURVE_RADIUS, sweep: CURVE_SWEEP, y0: 0, rise: 0 } },
    ],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
    web: { kind: "arc", start: pose(0, DOUBLE_TRACK_SPACING / 2, 0), radius: LARGE_CURVE_RADIUS + DOUBLE_TRACK_SPACING / 2, sweep: CURVE_SWEEP, y0: 0, rise: 0 },
  },
  // Ramps round a quarter turn (two curves' worth), up one level: for spiralling up a hill. One for each curve: tight,
  // the curve, and wide.
  "ramp-curve": rampCurve("ramp-curve", LARGE_CURVE_RADIUS),
  "ramp-curve-small": rampCurve("ramp-curve-small", SMALL_CURVE_RADIUS),
  "ramp-curve-wide": rampCurve("ramp-curve-wide", WIDE_CURVE_RADIUS),
  // A tighter turning loop: peels off on the tight curve round a smaller circle (still longer round than a train).
  "balloon-loop-small": {
    type: "balloon-loop-small",
    connectors: [{ kind: "socket", pose: pose(0, 0, Math.PI), y: 0 }],
    paths: [
      {
        from: 0,
        to: 0,
        geom: { kind: "loop", start: pose(0, 0, 0), radius: SMALL_CURVE_RADIUS, sweep: -Math.acos(SMALL_CURVE_RADIUS / (SMALL_CURVE_RADIUS + SMALL_LOOP_RADIUS)), loopRadius: SMALL_LOOP_RADIUS, y0: 0, rise: 0 },
      },
    ],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  },
  // A wye: a trunk splitting into a quarter turn each way, the two ends joined by a straight across, so a train can
  // run in on one leg, reverse out along another and come back turned round. Every end is points, each with its own
  // lever (#15): from the trunk, left (0) or right (1); from either branch, to the trunk (0) or across (1).
  wye: {
    type: "wye",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, 2 * CURVE_SWEEP), y: 0 },
      { kind: "peg", pose: arcEnd(LARGE_CURVE_RADIUS, -2 * CURVE_SWEEP), y: 0 },
    ],
    paths: [
      { from: 0, to: 1, geom: { kind: "arc", start: pose(0, 0, 0), radius: LARGE_CURVE_RADIUS, sweep: 2 * CURVE_SWEEP, y0: 0, rise: 0 } },
      { from: 0, to: 2, geom: { kind: "arc", start: pose(0, 0, 0), radius: LARGE_CURVE_RADIUS, sweep: -2 * CURVE_SWEEP, y0: 0, rise: 0 } },
      { from: 1, to: 2, geom: { kind: "line", start: pose(LARGE_CURVE_RADIUS, LARGE_CURVE_RADIUS, -Math.PI / 2), length: 2 * LARGE_CURVE_RADIUS, y0: 0, rise: 0 } },
    ],
    flippable: false,
    isSwitch: true,
    cornerLevers: true,
    supportHeight: 0,
  },
  // Double track with a link across: from the first line's start, the lever sends trains on or over to the other.
  crossover: {
    type: "crossover",
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(216, 0, 0), y: 0 },
      { kind: "socket", pose: pose(0, DOUBLE_TRACK_SPACING, Math.PI), y: 0 },
      { kind: "peg", pose: pose(216, DOUBLE_TRACK_SPACING, 0), y: 0 },
    ],
    // The link comes last, so the lever's "over" (state 1) picks it from either line.
    paths: [
      linePath(1, 216),
      { from: 2, to: 3, geom: { kind: "line", start: pose(0, DOUBLE_TRACK_SPACING, 0), length: 216, y0: 0, rise: 0 } },
      {
        from: 0,
        to: 3,
        geom: { kind: "s", start: pose(0, 0, 0), sweep: 2 * Math.atan(DOUBLE_TRACK_SPACING / 216), radius: 216 / (2 * Math.sin(2 * Math.atan(DOUBLE_TRACK_SPACING / 216))), y0: 0, rise: 0 },
      },
    ],
    flippable: true,
    isSwitch: true,
    supportHeight: 0,
    web: { kind: "line", start: pose(0, DOUBLE_TRACK_SPACING / 2, 0), length: 216, y0: 0, rise: 0 },
  },
  // A split: one line in, two out a double track's width apart (a crossover without the line beside its single end),
  // so its two-track end joins double track. The lever sends trains straight on (0) or over to the other line (1).
  split: split(),
  // A turning loop: in at its one end, round, and back out the same end facing the other way.
  "balloon-loop": {
    type: "balloon-loop",
    connectors: [{ kind: "socket", pose: pose(0, 0, Math.PI), y: 0 }],
    paths: [
      {
        from: 0,
        to: 0,
        // Peel off along the large curve until the big circle's centre is on the line, so the loop is symmetric.
        geom: { kind: "loop", start: pose(0, 0, 0), radius: LARGE_CURVE_RADIUS, sweep: -Math.acos(LARGE_CURVE_RADIUS / (LARGE_CURVE_RADIUS + LOOP_RADIUS)), loopRadius: LOOP_RADIUS, y0: 0, rise: 0 },
      },
    ],
    flippable: true,
    isSwitch: false,
    supportHeight: 0,
  },
  // Placed by the landscape generator in each town; the platform and building are render-only dressing.
  station: straight("station", 216),
  // Goods depots, placed by the landscape generator like stations; their buildings are render-only dressing.
  "depot-forest": straight("depot-forest", 216),
  "depot-sawmill": straight("depot-sawmill", 216),
  "depot-workshop": straight("depot-workshop", 216),
  "depot-farm": straight("depot-farm", 216),
  "depot-mill": straight("depot-mill", 216),
  "depot-quarry": straight("depot-quarry", 216),
  "depot-mine": straight("depot-mine", 216),
  "depot-foundry": straight("depot-foundry", 216),
  "depot-carpenter": straight("depot-carpenter", 216),
  "depot-smithy": straight("depot-smithy", 216),
  "depot-power": straight("depot-power", 216),
  "depot-harbour": straight("depot-harbour", 216),
  "depot-warehouse": straight("depot-warehouse", 216),
  "depot-school": straight("depot-school", 216),
  "depot-dairy": straight("depot-dairy", 216),
  "depot-bakery": straight("depot-bakery", 216),
  "depot-orchard": straight("depot-orchard", 216),
  // (The far shore's old cocoa orchard, restored: only ever found, never made. spec 2026-12-24-far-shore.md.)
  "depot-cocoagrove": straight("depot-cocoagrove", 216),
  "depot-juicer": straight("depot-juicer", 216),
  "depot-creamery": straight("depot-creamery", 216),
  "depot-icecream": straight("depot-icecream", 216),
  "depot-brickworks": straight("depot-brickworks", 216),
  "depot-carworks": straight("depot-carworks", 216),
  "depot-oilwell": straight("depot-oilwell", 216),
  "depot-waterpump": straight("depot-waterpump", 216),
  "depot-beet": straight("depot-beet", 216),
  "depot-jam": straight("depot-jam", 216),
  "depot-chocolate": straight("depot-chocolate", 216),
  "depot-flowers": straight("depot-flowers", 216),
  "depot-dyeworks": straight("depot-dyeworks", 216),
  "depot-glassworks": straight("depot-glassworks", 216),
  "depot-toyworks": straight("depot-toyworks", 216),
  "depot-postoffice": straight("depot-postoffice", 216),
  "depot-airport": straight("depot-airport", 216),
  "depot-mast": straight("depot-mast", 216),
};

/** The join sizes: lengths and sideways shifts on the lattice, gentle enough to run (no tighter than a small curve). */
export const JOIN_SIZES: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let length = 72; length <= 216; length += 18) {
    for (let offset = 18; offset <= 90; offset += 18) {
      const sweep = 2 * Math.atan(offset / length);
      if (sweep <= (50 * Math.PI) / 180 && length / (2 * Math.sin(sweep)) >= SMALL_CURVE_RADIUS) out.push([length, offset]);
    }
  }
  return out;
})();

export const joinType = (length: number, offset: number): JoinTypeId => `join-${length}-${offset}`;
/** Join pieces, and the Auto piece's both-ends-alike shapes: built when first used, kept out of the catalogue. */
export const isJoin = (type: PieceTypeId): type is JoinTypeId | FitTypeId => type.startsWith("join-") || type.startsWith("fit-");

for (const [length, offset] of JOIN_SIZES) CATALOG[joinType(length, offset)] = sCurve(joinType(length, offset), length, offset);

/** The lengths the Auto piece comes in, every 18 mm from the tiny straight to the long one. */
export const FIT_LENGTHS = [36, 54, 72, 90, 108, 126, 144, 162, 180, 198, 216] as const;
export const fitType = (length: number, offset: number, ends: "pp" | "hh"): FitTypeId => `fit-${length}-${offset}-${ends}`;
export const isFit = (type: PieceTypeId): type is FitTypeId => type.startsWith("fit-");
/** A piece with both ends of one kind. */
const bothEnds = (def: PieceDef, kind: "peg" | "socket"): PieceDef => ({ ...def, connectors: def.connectors.map((c) => ({ ...c, kind })) });
for (const ends of ["pp", "hh"] as const) {
  const kind = ends === "pp" ? "peg" : "socket";
  for (const length of FIT_LENGTHS) CATALOG[fitType(length, 0, ends)] = bothEnds(straight(fitType(length, 0, ends), length), kind);
  for (const [length, offset] of JOIN_SIZES) CATALOG[fitType(length, offset, ends)] = bothEnds(sCurve(fitType(length, offset, ends), length, offset), kind);
}

// Kit pieces (see kits.ts): their track is a piece like any other, saved as one.
for (const [type, kit] of Object.entries(KITS) as [KitTypeId, (typeof KITS)[KitTypeId]][]) CATALOG[type] = kit.track;

export const PIECE_TYPES = Object.keys(CATALOG) as readonly PieceTypeId[];

/** Bridges stand on their own arches, down to the ground under them. */
export const isBridge = (type: PieceTypeId): boolean => type === "bridge" || type === "bridge-curve" || type === "viaduct";

/** The Bridge to the Far Shore's own track (src/game/far-bridge.ts): laid by the game, never picked up. */
export const isFarBridge = (type: PieceTypeId): boolean => type === "far-bridge" || type === "far-bridge-ramp";

/** Where a bridge's arch openings are (fractions of its length) and how wide (a fraction of its length, as a radius). */
export function archesOf(type: PieceTypeId): { readonly centres: readonly number[]; readonly radius: number } {
  return type === "viaduct" ? VIADUCT_ARCHES : BRIDGE_ARCHES;
}
const BRIDGE_ARCHES = { centres: ARCH_CENTRES, radius: ARCH_RADIUS };
const VIADUCT_ARCHES = { centres: VIADUCT_ARCH_CENTRES, radius: VIADUCT_ARCH_RADIUS };

/** Ramps up a level: the straight one, and the curved ones. Each stands on its own sloping support. */
export const isRamp = (type: PieceTypeId): boolean => type === "ramp" || isRack(type) || type === "ramp-curve" || type === "ramp-curve-small" || type === "ramp-curve-wide";

/** A rack piece: only a train with a rack engine may run onto it, in Game mode (`Sim.mayRack`). */
export const isRack = (type: PieceTypeId): boolean => type === "rack" || type === "rack-short";

/** Pieces that stand on arches when raised: bridges always, a ramp when its low end is up off the ground. */
export const canStandOnArches = (type: PieceTypeId): boolean => isBridge(type) || isRamp(type);

const mirrorPose = (p: Pose): Pose => pose(p.x, -p.z, normalizeAngle(-p.heading));

function mirrorGeom(g: PathGeom): PathGeom {
  return g.kind === "line" ? { ...g, start: mirrorPose(g.start) } : { ...g, start: mirrorPose(g.start), sweep: -g.sweep };
}

function mirror(def: PieceDef): PieceDef {
  return {
    ...def,
    connectors: def.connectors.map((c) => ({ ...c, pose: mirrorPose(c.pose) })),
    paths: def.paths.map((p) => ({ ...p, geom: mirrorGeom(p.geom) })),
    ...(def.web ? { web: mirrorGeom(def.web) } : {}),
  };
}

/** A straight piece (a ramp, a buffer) "flips" by swapping its ends' peg and hole (mirroring it would change nothing). */
function swapEnds(def: PieceDef): PieceDef {
  return { ...def, connectors: def.connectors.map((c) => ({ ...c, kind: c.kind === "peg" ? "socket" : "peg" })) };
}

/** Pieces whose flip swaps their ends' peg and hole, rather than mirroring them. */
const SWAPS_ENDS: ReadonlySet<PieceTypeId> = new Set<PieceTypeId>([
  "ramp",
  "far-bridge-ramp",
  "tunnel-mouth",
  "tunnel-mouth-short",
  "rack",
  "rack-short",
  "buffer",
  "buffer-turnback",
  // Kits flipping (a buffer's skin): a single end, so a flip can only swap its peg and hole.
  ...(Object.keys(KITS) as KitTypeId[]).filter((t) => KITS[t].track.flippable && KITS[t].track.connectors.length === 1),
]);

/** Does flipping this piece swap its ends' peg and hole (so a moved one may flip to fit, as a new one does)? */
export const flipSwapsEnds = (type: PieceTypeId): boolean => SWAPS_ENDS.has(type);

const flippedCache = new Map<PieceTypeId, PieceDef>();

export function getPieceDef(type: PieceTypeId, flipped: boolean): PieceDef {
  const base = CATALOG[type];
  if (!flipped || !base.flippable) return base;
  let m = flippedCache.get(type);
  if (!m) {
    m = SWAPS_ENDS.has(type) ? swapEnds(base) : mirror(base);
    flippedCache.set(type, m);
  }
  return m;
}

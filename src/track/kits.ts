import { type Msg, msg } from "../i18n";
import type { DepotRole } from "../lib/depot-role";
import { normalizeAngle, type Pose } from "./math";
import type { PieceDef, PieceTypeId } from "./pieces";
import { BUFFER_LENGTH, RISER_HEIGHT } from "./constants";
import { pose, straight } from "./shapes";

/**
 * Kit pieces: track props that trains really use (see docs/superpowers/specs/2026-10-17-track-props-design.md). A kit
 * is a piece like any other (its track is in the layout, has joints, is saved with the pieces and undone by the
 * editor), with a catalogue model drawn on it (`KitView`), ground it needs clear beside it (`checkYard`), and, if it
 * says so, a stop for trains (`Economy`).
 *
 * Piece-local coordinates throughout: t along the track from its first end (connector 0), l across it (+l to the
 * left, looking along the track), as depots lay out their yards (`DEPOT_LAYOUT`).
 */

/** A rectangle in a piece's own frame: its centre (t along, l across) and its size (w along, d across), in mm. */
export interface KitRect {
  readonly t: number;
  readonly l: number;
  readonly w: number;
  readonly d: number;
  /**
   * It hangs clear of the ground (the train lift's counterweights): only props and other footprints are kept out of
   * it, not the ground, hills, water or track under it.
   */
  readonly overhead?: boolean;
  /**
   * Other track keeps this much further off it (mm) than the track's discs reach (14 mm): to the track's drawn edge,
   * for a frame standing on the ground right beside the line (the train lift's posts), so they don't overlap.
   */
  readonly trackPad?: number;
}

/** Which trains stop at a kit: those with passenger cars, those with a steam engine, or any powered train. */
export type KitStopWho = "passengers" | "steam" | "diesel" | "any";

export interface KitDef {
  /** The catalogue model drawn for it (its own track slabs left out: real track is drawn under it). */
  readonly asset: string;
  /** What it's called in messages, lower case ("The platform needs open ground", "That's the platform"). */
  readonly name: Msg;
  /** Its track: connectors and paths, built with the same helpers as pieces (straight, curve, buffer ends). */
  readonly track: PieceDef;
  /** Who draws the rails: the ordinary track (most kits), or the model itself (bridges, tunnels, the turntable deck). */
  readonly rails: "track" | "model";
  /**
   * Where the asset stands in the piece's frame: its origin at (t, l), turned `turn` radians about the vertical (as
   * three.js turns, so π puts the model's +z on the piece's −l side). Default: the middle of the track, unturned (an
   * asset authored round its own slab of track).
   */
  readonly place?: { readonly t: number; readonly l: number; readonly turn?: number; readonly up?: number };
  /** Ground it needs clear, in piece-local t/l rectangles (stations' platforms, cranes' legs, a shed's walls). */
  readonly footprint: readonly KitRect[];
  /**
   * Water may lie under its footprint beyond this l (mm across from its track): a harbour's own water is there, and
   * goes on the river or the sea (or stays on dry ground). Unset: none anywhere.
   */
  readonly wetFrom?: number;
  /** Can be dropped onto a run of straights to take its place, like a depot (single path, length a multiple of 54). */
  readonly splices?: boolean;
  /**
   * Trains stop here: `at` mm along its path from the end the train comes in by (where the train's front halts), for
   * `seconds` (game time), and which trains. Put `at` past a train's braking distance (about 30 mm at full speed).
   */
  readonly stop?: {
    readonly at: number;
    readonly seconds: number;
    readonly who: KitStopWho;
    /**
     * A service (water, coal, fuel): an engine that took one in the last `cooldown` seconds (game time) runs through
     * any kit's stop with a cooldown, so a busy line keeps moving.
     */
    readonly cooldown?: number;
  };
  /** Trains crawl over it at this speed (mm/s) while any of their axles is on it (a weighbridge). */
  readonly crawl?: number;
  /**
   * A show put on for a train's engine, drawn only (nothing in the sim changes): "loop", a toy copy of the engine runs
   * the model's loop while the train crawls over the kit (`LoopShowView`, src/render/loop-show.ts).
   */
  readonly show?: "loop";
  /** Parts of the asset (by node name) its model leaves out: the loop's own little car, whose place the show takes. */
  readonly without?: readonly string[];
  /**
   * It's a cargo stop: registered as an economy depot of this role (`syncIndustries`, as industries' pieces are), so
   * trains stop to load and unload as at an industry. Sandbox's roles: an endless loader of one good, or an unloader
   * whose goods vanish (`KitDepotRole`). Its depot isn't drawn by `DepotView`: the kit's model is, its crane moving.
   */
  readonly depot?: DepotRole;
  /**
   * When its model moves: while a train is on it ("occupied": any axle on the piece), while one is standing at it
   * ("stopped": halted at its stop, or its depot's crane working on it), or with its state ("state": its piece's switch
   * state, a turntable's deck; or its signals' aspects, a signal skin's: see `KitStateMotion`). Which parts move, and
   * how, is `KIT_MOTIONS` (src/render/kit-motions.ts), by the kit's asset: a kit that moves needs an entry there. See
   * `KitView` for how it's drawn (live only while moving).
   */
  readonly moves?: "occupied" | "stopped" | "state";
}

/** Kit piece types: `kit-` and the asset's name without its catalogue prefix. */
export type KitTypeId = `kit-${string}`;

/** The Royal shed's road (mm): the Royal Train (engine 96, two saloons 88) and room at each end. */
export const ROYAL_SHED_ROAD = 324;

/** A river landing's line: this far across from its model's middle (the model's track is at its z −40). */
const LANDING_TRACK = 40;
/** Water may lie under a landing beyond its quay's back, this far across from its line (its edge and jetty, on piles). */
export const LANDING_WET = 56;

/** The lookout halt (the rack's): a passenger stop on a hilltop, where riders from any town get off (see src/game/world.ts). */
export const LOOKOUT_KIT: KitTypeId = "kit-lookout";
/** The observatory (Tech tree 5): a lookout's kind of stop, for stargazers (see src/game/world.ts `SIGHT_FARES`). */
export const OBSERVATORY_KIT: KitTypeId = "kit-observatory";

/**
 * A metro stop: a platform in a tunnel two levels under a town (`METRO_DEPTH`), its entrance kiosk up on the town's
 * ground over it (`METRO_KIOSK`: along and across from the piece's origin). See src/game/world.ts.
 */
export const METRO_KIT: KitTypeId = "kit-metro-stop";
export const METRO_DEPTH = 96;
export const METRO_KIOSK = { t: 108, l: 0 } as const;

/** The furnished platform's depth across, and how far off the track's edge it stands (mm). */
const PLATFORM_DEPTH = 26;
const PLATFORM_GAP = 1;
/** The track's half width (mm): its edge is this far from its centre line. */
const TRACK_HALF = 20;
/** Roads side by side in a station or shed: a double track apart, so a ladder of switches and curves meets them. */
const ROADS = 72;
/** How far each leg of the signal gantry stands from its middle (mm): clear of both roads. */
const GANTRY_LEG = 70;
/**
 * How far beside its line the loop-the-loop's model stands (l of its middle, mm): its trestles' feet (56 out from the
 * loop's plane) just clear of the track's edge.
 */
export const LOOP_BESIDE = 80;
/** Where a platform `depth` deep stands beside a track, its edge just off the track's (l of its middle, mm). */
const beside = (depth: number) => TRACK_HALF + PLATFORM_GAP + depth / 2;

/** A station's stop: a train with coaches halts with its front near the far end of the platform, for 4 s. */
const PASSENGERS = { at: 196, seconds: 4, who: "passengers" } as const;

/**
 * An engine service's stop (water, coal): a steam engine halts for 3 s while the spout or chute swings over it, and
 * one that took a service in the last minute runs through.
 */
const STEAM_SERVICE = { at: 90, seconds: 3, who: "steam", cooldown: 60 } as const;

/**
 * Track for a kit of several roads: each starts at a connector (`starts`: the pose it runs on from, into the piece) and
 * runs `length` straight on, through to a connector at its far end, or (`buffered`) to a buffer there (the model draws
 * the buffer stop: its face is about 22 past the road's end, where a train's front comes to rest).
 */
function roads(type: PieceTypeId, starts: readonly Pose[], length: number, buffered: boolean): PieceDef {
  const connectors: PieceDef["connectors"][number][] = [];
  const paths: PieceDef["paths"][number][] = [];
  for (const s of starts) {
    const from = connectors.length;
    connectors.push({ kind: "socket", pose: pose(s.x, s.z, normalizeAngle(s.heading + Math.PI)), y: 0 });
    let to: number | null = null;
    if (!buffered) {
      to = connectors.length;
      connectors.push({ kind: "peg", pose: pose(s.x + length * Math.cos(s.heading), s.z + length * Math.sin(s.heading), s.heading), y: 0 });
    }
    paths.push({ from, to, geom: { kind: "line", start: pose(s.x, s.z, s.heading), length, y0: 0, rise: 0 } });
  }
  return { type, connectors, paths, flippable: false, isSwitch: false, supportHeight: 0 };
}

/**
 * A signal skin's track: the signal piece's own (a 144 straight, trains stopping at 100 at red), or a gantry's roads
 * with a signal on each. The sim's block working reads only `signal`, so a skin holds trains exactly as the plain one.
 */
const SIGNAL_LENGTH = 144;
const SIGNAL_STOP = { stopAt: 100 } as const;
/** Where a signal skin's post stands along its piece (the plain signal's: just past its stop point). */
const SIGNAL_POST = 124;
const signalTrack = (type: PieceTypeId): PieceDef => ({ ...straight(type, SIGNAL_LENGTH), signal: SIGNAL_STOP });

/**
 * A buffer skin's track: the buffer piece's own (one end, a path ending in the piece), flipping as a buffer does (its
 * end's peg and hole swap: see `SWAPS_ENDS` in pieces.ts). The model draws the buffer stop.
 */
const bufferTrack = (type: PieceTypeId): PieceDef => ({
  type,
  connectors: [{ kind: "socket", pose: pose(0, 0, Math.PI), y: 0 }],
  paths: [{ from: 0, to: null, geom: { kind: "line", start: pose(0, 0, 0), length: BUFFER_LENGTH, y0: 0, rise: 0 } }],
  flippable: true,
  isSwitch: false,
  supportHeight: 0,
});

/** Roads side by side along +t, `ROADS` apart, the first on the piece's own line (l 0), the rest to its left. */
const sideBySide = (n: number): Pose[] => Array.from({ length: n }, (_, i) => pose(0, i * ROADS, 0));

/**
 * Grand Central at build stage `n` (its model `grand-central-<n>`: src/catalogue/assets/grand.ts, its tracks 72 apart,
 * `CENTRAL_TRACKS`): three through roads, its model's middle on the middle road, its building past the third road (the
 * side away from the town's houses: a city has no room on its own side). Its platforms run past the roads' ends.
 */
function grandCentral(n: 1 | 2 | 3): KitDef {
  const type = `kit-grand-central-${n}` as const;
  return {
    asset: `grand-central-${n}`,
    name: msg("Grand Central"),
    track: roads(type, sideBySide(3), 216, false),
    rails: "track",
    place: { t: 108, l: ROADS },
    footprint: [
      // The near platform and the shed's brick wall behind it (the town's side: as narrow as a plain station's).
      { t: 108, l: -40, w: 216, d: 40 },
      // The islands between the roads.
      { t: 108, l: ROADS / 2, w: 216, d: 26 },
      { t: 108, l: ROADS * 1.5, w: 216, d: 26 },
      // The far platform, the station building and its clock tower, the forecourt before it (past the last road).
      { t: 108, l: 2 * ROADS + 76, w: 222, d: 112 },
    ],
    stop: { at: 150, seconds: 4, who: "passengers" },
  };
}

/** A roundhouse's stall roads: from the rim of a turntable's pit (radius 92), fanned an eighth of a turn apart. */
const PIT = 92;
const stalls = (angles: readonly number[]): Pose[] => angles.map((a) => pose(-PIT + PIT * Math.cos(a), PIT * Math.sin(a), a));

/**
 * A turntable's track: eight ends round a pit `PIT` in radius, centred `PIT` along from the first (connector k an
 * eighth of a turn on from the one before, all pegs, as a roundhouse's stalls are holes), and four ways the deck can
 * lie, path k from end k across to end k + 4 (`gated`: only the one the deck lies along is open).
 */
function turntable(type: PieceTypeId): PieceDef {
  const at = (k: number) => Math.PI + (k * Math.PI) / 4;
  const connectors = Array.from({ length: 8 }, (_, k) => ({ kind: "peg" as const, pose: pose(PIT + PIT * Math.cos(at(k)), PIT * Math.sin(at(k)), normalizeAngle(at(k))), y: 0 }));
  const paths = Array.from({ length: 4 }, (_, k) => ({
    from: k,
    to: k + 4,
    geom: { kind: "line" as const, start: pose(connectors[k].pose.x, connectors[k].pose.z, normalizeAngle(at(k) + Math.PI)), length: 2 * PIT, y0: 0, rise: 0 },
  }));
  return { type, connectors, paths, flippable: false, isSwitch: false, supportHeight: 0, gated: true };
}

/** The train lift's platform: as long as an engine and two cars (mm), and how far it rises (one level). */
export const LIFT_LENGTH = 288;
export const LIFT_RISE = RISER_HEIGHT;
/**
 * The lift's frame in plan (its footprint), as `mech-train-lift` (src/catalogue/assets/mechanisms.ts) measures: on the
 * ground, its posts reach l ±36 (t 2 to 286) and its platform ±26.5; the frame is that plus 2 mm (the ground is sampled
 * 2 mm in from a footprint's edges, so at the posts' faces). Its side bands run from `LIFT_BAND_IN` out, and the middle
 * between them stops `LIFT_END_NOTCH` short of each end, clear of the track joined there. Its counterweights hang
 * further out (l ±35.4 to ±41.4, t 209 to 223) but 70 mm or more up: overhead, kept clear of props and other kits only.
 */
const LIFT_FRAME_HALF = 38;
const LIFT_BAND_IN = 22;
const LIFT_END_NOTCH = 16;
/**
 * Track beside the lift keeps clear of its posts by its drawn width (half of 40 mm), not just its discs' 14 mm (QA: at
 * 54 mm from a neighbouring line, the posts at ±36 overlapped its edge by 2 mm). Still clear of its own joined track:
 * the bands start 22 mm out, past 14 + 6.
 */
const LIFT_TRACK_PAD = 6;
/** The counterweights' overhead rectangles (t, l of their middle; w, d), 1 mm round the model's. */
const LIFT_WEIGHT = { t: 216, l: 38.4, w: 16, d: 8 };
/** How long the lift takes to carry a train from one end to the other (s). */
export const LIFT_SECONDS = 3;

/**
 * A train lift's track: its low end (connector 0) and its high end `LIFT_RISE` up (connector 1, straight on, the same
 * way), and two ways the platform can stand (`gated`, `lift`): path 0 the platform down, from the low end into the
 * piece; path 1 the platform up, from the high end back into it. Each runs the whole platform and ends there, so a
 * train carried from one to the other stands on the same spot, running the same way: out at the far end.
 */
function trainLift(type: PieceTypeId): PieceDef {
  return {
    type,
    connectors: [
      { kind: "socket", pose: pose(0, 0, Math.PI), y: 0 },
      { kind: "peg", pose: pose(LIFT_LENGTH, 0, 0), y: LIFT_RISE },
    ],
    paths: [
      { from: 0, to: null, geom: { kind: "line", start: pose(0, 0, 0), length: LIFT_LENGTH, y0: 0, rise: 0 } },
      { from: 1, to: null, geom: { kind: "line", start: pose(LIFT_LENGTH, 0, Math.PI), length: LIFT_LENGTH, y0: LIFT_RISE, rise: 0 } },
    ],
    flippable: false,
    isSwitch: false,
    supportHeight: 0,
    gated: true,
    lift: { seconds: LIFT_SECONDS },
  };
}

/** The lift bridge (Tech tree 5): its span's length, and how high it goes for a boat (a level and a half). */
export const LIFT_BRIDGE_LENGTH = 216;
export const LIFT_BRIDGE_RISE = 1.5 * RISER_HEIGHT;
export const LIFT_BRIDGE_KIT: KitTypeId = "kit-lift-bridge";

/**
 * A lift bridge's track: a straight at the ground, one way for its span (`gated`, `drawbridge`): raised for a boat it
 * joins nothing (see `Sim.raiseBridge`). It stands over a river (`checkPlacement`), its towers on the banks.
 */
function liftBridge(type: PieceTypeId): PieceDef {
  return { ...straight(type, LIFT_BRIDGE_LENGTH), gated: true, drawbridge: { rise: LIFT_BRIDGE_RISE } };
}

/** Every kit, by piece type. */
/** The secret sites (src/game/secrets.ts), by kind: the name of each one's asset and kit is `secret-<kind>`. */
export const SECRET_KINDS = ["lost-mine", "castle", "lake", "shipwreck", "stones", "footprint", "summit"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** What each secret is called once found (its halt is "<name> halt"); and before, a guess at what's in the mist. */
export const SECRET_NAMES: Readonly<Record<SecretKind, { name: Msg; hidden: Msg }>> = {
  "lost-mine": { name: msg("Lost mine"), hidden: msg("Old mine") },
  castle: { name: msg("Castle"), hidden: msg("Ruined castle") },
  lake: { name: msg("Hidden lake"), hidden: msg("Misty hollow") },
  shipwreck: { name: msg("Shipwreck"), hidden: msg("Wreck on the beach") },
  stones: { name: msg("Standing stones"), hidden: msg("Fallen stones") },
  footprint: { name: msg("Giant's footprint"), hidden: msg("Strange pond") },
  // (Not a secret as the others are: the first of the game's wonders, src/game/wonders.ts, on its peak in view from the
  // start, found by track only once it's opened.)
  summit: { name: msg("Summit"), hidden: msg("The peak") },
};

/** A found secret's kit: its halt's straight, the site's found model beside it (src/catalogue/assets/secrets.ts). */
export const secretKitOf = (kind: SecretKind): KitTypeId => `kit-secret-${kind}`;

/**
 * A found secret site as a kit piece (src/game/secrets.ts): its halt's 216 mm straight, the open end the site frame's
 * x −108 (`SECRET_HALT.joins`), and the site's found model standing beside it (the track on the frame's z 170: so its
 * origin is 108 along and 170 to the −l side). A passenger stop as the lookout is (riders from any town). Never on the
 * tray: the game lays it when the site is found, and it's fixed there like a station.
 */
function secretKit(kind: SecretKind): KitDef {
  return {
    asset: `secret-${kind}`,
    name: msg("halt"),
    track: straight(secretKitOf(kind), 216),
    rails: "track",
    place: { t: 108, l: -SECRET_TRACK_Z },
    // The site, all of it on the platform's side of the track (its frame's bounds, `SITE_BOUNDS`: x ±158, z −176…149).
    footprint: [{ t: 108, l: -SECRET_TRACK_Z - 13.5, w: 316, d: 325 }],
    stop: PASSENGERS,
  };
}

/** Where a secret site's halt runs in its frame (`HALT_Z` in src/catalogue/secret-frame.ts). */
const SECRET_TRACK_Z = 170;

export const KITS: Readonly<Record<KitTypeId, KitDef>> = {
  // A 216 straight with the furnished platform along its left (+l) side: passenger trains stop at it for 4 s.
  "kit-platform-furnished": {
    asset: "bldg-platform-furnished",
    name: msg("platform"),
    track: straight("kit-platform-furnished", 216),
    rails: "track",
    // The model is a platform 216 long, centred on its origin, its edge line on its +z side: turned round, so that
    // edge faces the track, and set beside it.
    place: { t: 108, l: TRACK_HALF + PLATFORM_GAP + PLATFORM_DEPTH / 2, turn: Math.PI },
    footprint: [{ t: 108, l: TRACK_HALF + PLATFORM_GAP + PLATFORM_DEPTH / 2, w: 216, d: PLATFORM_DEPTH + 2 }],
    splices: true,
    stop: PASSENGERS,
  },
  // Halts and stations with their buildings on one side: each a 216 straight, splicing onto a line, a stop for
  // passenger trains. Each model's platform is 216 long, its edge line to the track.
  "kit-country-halt": {
    asset: "bldg-country-halt",
    name: msg("halt"),
    track: straight("kit-country-halt", 216),
    rails: "track",
    // A platform 28 deep (its shelter on it), edge line on its +z side: turned to face the track.
    place: { t: 108, l: beside(28), turn: Math.PI },
    footprint: [{ t: 108, l: beside(28), w: 216, d: 30 }],
    splices: true,
    stop: PASSENGERS,
  },
  "kit-mountain-station": {
    asset: "bldg-mountain-station",
    name: msg("station"),
    track: straight("kit-mountain-station", 216),
    rails: "track",
    // Its platform (24 deep, edge line at the model's z 30) in front of the chalet: turned to face the track.
    place: { t: 108, l: TRACK_HALF + PLATFORM_GAP + 30, turn: Math.PI },
    footprint: [
      { t: 108, l: beside(24), w: 216, d: 26 },
      // The chalet and its pines behind the platform.
      { t: 103, l: 63, w: 90, d: 34 },
    ],
    splices: true,
    stop: PASSENGERS,
  },
  // A lookout halt (the rack's): the mountain station's chalet, standing only on a hilltop two levels up or more. Riders
  // from any town get off there for a day out and pay twice the fare (src/game/world.ts `LOOKOUT_KIT`).
  "kit-lookout": {
    asset: "bldg-mountain-station",
    name: msg("lookout"),
    track: straight("kit-lookout", 216),
    rails: "track",
    place: { t: 108, l: TRACK_HALF + PLATFORM_GAP + 30, turn: Math.PI },
    footprint: [
      { t: 108, l: beside(24), w: 216, d: 26 },
      { t: 103, l: 63, w: 90, d: 34 },
    ],
    splices: true,
    stop: PASSENGERS,
  },
  // The observatory: a halt on a hilltop two levels up or more, as the lookout is; stargazers from any town ride there
  // and pay three times the fare. The model is drawn in the piece's frame, beside the track (src/catalogue/assets/observatory.ts).
  "kit-observatory": {
    asset: "bldg-observatory",
    name: msg("observatory"),
    track: straight("kit-observatory", 216),
    rails: "track",
    place: { t: 108, l: TRACK_HALF + PLATFORM_GAP },
    footprint: [
      { t: 108, l: beside(24), w: 216, d: 26 },
      { t: 108, l: TRACK_HALF + PLATFORM_GAP + 62, w: 54, d: 54 },
    ],
    splices: true,
    stop: PASSENGERS,
  },
  // A metro stop (Metro): the platform is down in the tunnel; the model drawn is its entrance kiosk, up on the felt.
  "kit-metro-stop": {
    asset: "bldg-ticket-booth",
    name: msg("metro stop"),
    track: straight("kit-metro-stop", 216),
    rails: "track",
    place: { t: METRO_KIOSK.t, l: METRO_KIOSK.l, turn: Math.PI, up: METRO_DEPTH },
    footprint: [{ t: METRO_KIOSK.t, l: METRO_KIOSK.l, w: 40, d: 30 }],
    splices: true,
    stop: PASSENGERS,
  },
  "kit-harbour-station": {
    asset: "bldg-harbour-station",
    name: msg("station"),
    track: straight("kit-harbour-station", 216),
    rails: "track",
    // The quay (40 deep, edge line at the model's z −30) beside the track, the water and jetty beyond it.
    place: { t: 108, l: TRACK_HALF + PLATFORM_GAP + 30 },
    footprint: [{ t: 108, l: 66.5, w: 216, d: 91 }],
    // Its water (the model's 50 deep beyond the quay: l 61 on) may lie on the river or the sea, the quay on the bank.
    wetFrom: TRACK_HALF + PLATFORM_GAP + 30 + 10,
    splices: true,
    stop: PASSENGERS,
  },
  // Two through roads a double track apart, a platform outside each: a stop on each road, a natural passing place.
  "kit-two-platform-station": {
    asset: "bldg-two-platform-station",
    name: msg("station"),
    track: roads("kit-two-platform-station", sideBySide(2), 216, false),
    rails: "track",
    place: { t: 108, l: ROADS / 2 },
    footprint: [
      // The far platform and its building (right of the first road), the near platform and canopy (left of the second).
      { t: 108, l: -37, w: 216, d: 32 },
      { t: 108, l: ROADS + 34, w: 216, d: 28 },
    ],
    stop: PASSENGERS,
  },
  // Three roads ending at buffers under a glass shed, a concourse past them: trains stop near the buffers, then turn
  // back there as at any end of the line.
  "kit-grand-terminus": {
    asset: "bldg-grand-terminus",
    name: msg("terminus"),
    track: roads("kit-grand-terminus", sideBySide(3), 216, true),
    rails: "track",
    // The model's origin is 205 in from where its roads start, on the middle road.
    place: { t: 205, l: ROADS },
    footprint: [
      { t: 115, l: -28, w: 230, d: 8 },
      { t: 115, l: 2 * ROADS + 28, w: 230, d: 8 },
      { t: 108, l: ROADS / 2, w: 216, d: 26 },
      { t: 108, l: ROADS * 1.5, w: 216, d: 26 },
      // The concourse and clock tower.
      { t: 263, l: ROADS, w: 34, d: 214 },
    ],
    stop: { at: 190, seconds: 4, who: "passengers" },
  },
  // Grand Central (a grand project, src/game/grand.ts): a city's station upgraded in place to three through roads
  // under a glass train shed, a stop on each, the station building alongside on the town's side. One kit per build
  // stage (platforms laid, half built, finished), the same roads in each, so the station is retyped stage by stage with
  // its trains, joints and routes kept.
  "kit-grand-central-1": grandCentral(1),
  "kit-grand-central-2": grandCentral(2),
  "kit-grand-central-3": grandCentral(3),
  // Somewhere to park engines: two roads into a shed, ending at buffers. Its doors open as a train comes in and close
  // behind it.
  "kit-engine-shed": {
    asset: "bldg-engine-shed",
    name: msg("engine shed"),
    track: roads("kit-engine-shed", sideBySide(2), 162, true),
    rails: "track",
    // The model's front (+x, its doors) faces where the roads come in, 54 along them.
    place: { t: 124, l: ROADS / 2, turn: Math.PI },
    footprint: [{ t: 124, l: ROADS / 2, w: 144, d: 148 }],
    moves: "occupied",
  },
  // The Royal shed (the Royal Train's reward, src/game/royal.ts): one long road into a royal shed, ending at buffers, the
  // whole train (engine and two saloons) standing inside. The model's doors (+x) face where the road comes in.
  "kit-royal-shed": {
    asset: "bldg-royal-shed",
    name: msg("royal shed"),
    track: roads("kit-royal-shed", sideBySide(1), ROYAL_SHED_ROAD, true),
    rails: "track",
    place: { t: ROYAL_SHED_ROAD - 104, l: 0, turn: Math.PI },
    footprint: [{ t: ROYAL_SHED_ROAD - 104, l: 0, w: 210, d: 90 }],
  },
  // Three stalls fanned round a turntable's pit (Sandbox's turntable, to come), their roads ending at buffers.
  "kit-roundhouse-segment": {
    asset: "bldg-roundhouse-segment",
    name: msg("roundhouse"),
    track: roads("kit-roundhouse-segment", stalls([-Math.PI / 4, 0, Math.PI / 4]), 108, true),
    rails: "track",
    moves: "occupied",
    // The model's origin is the turntable's centre.
    place: { t: -PIT, l: 0 },
    footprint: [
      { t: 82, l: 0, w: 124, d: 58 },
      { t: 31, l: 123, w: 128, d: 128 },
      { t: 31, l: -123, w: 128, d: 128 },
    ],
  },
  // Engine services: 108 straights with the service beside them (left), splicing onto a line. A steam engine stops
  // for 3 s while the spout or chute swings over it (the fuel station: diesels); not again for a minute.
  "kit-water-tower": {
    asset: "bldg-water-tower",
    name: msg("water tower"),
    track: straight("kit-water-tower", 108),
    rails: "track",
    // The tank (radius 18) just off the track's edge; its spout rests along the track (+x), and swings out over it.
    place: { t: 40, l: TRACK_HALF + PLATFORM_GAP + 18 },
    footprint: [{ t: 39, l: 39, w: 42, d: 38 }],
    splices: true,
    stop: STEAM_SERVICE,
    moves: "stopped",
  },
  "kit-coal-stage": {
    asset: "bldg-coal-stage",
    name: msg("coal stage"),
    track: straight("kit-coal-stage", 108),
    rails: "track",
    // Its chute side (+z) to the track.
    place: { t: 54, l: TRACK_HALF + PLATFORM_GAP + 20, turn: Math.PI },
    footprint: [{ t: 70, l: 41, w: 96, d: 40 }],
    splices: true,
    stop: STEAM_SERVICE,
    moves: "stopped",
  },
  "kit-water-crane": {
    asset: "mech-water-crane",
    name: msg("water crane"),
    track: straight("kit-water-crane", 108),
    rails: "track",
    // The model's own slab of track runs along x at z 38, the column at its origin: turned so the column's on the left.
    place: { t: 54, l: 38, turn: Math.PI },
    footprint: [{ t: 54, l: 38, w: 26, d: 26 }],
    splices: true,
    stop: STEAM_SERVICE,
    moves: "stopped",
  },
  "kit-coaling-crane": {
    asset: "mech-coaling-crane",
    name: msg("coaling crane"),
    track: straight("kit-coaling-crane", 108),
    rails: "track",
    // Its track at the model's z 40, the stage behind it.
    place: { t: 54, l: 40, turn: Math.PI },
    footprint: [{ t: 54, l: 60, w: 86, d: 42 }],
    splices: true,
    stop: STEAM_SERVICE,
    moves: "stopped",
  },
  "kit-fuel-station": {
    asset: "mech-fuel-station",
    name: msg("fuel station"),
    track: straight("kit-fuel-station", 108),
    rails: "track",
    // Its track at the model's z 36, the tank and pump behind it.
    place: { t: 54, l: 36, turn: Math.PI },
    footprint: [{ t: 54, l: 55, w: 108, d: 62 }],
    splices: true,
    stop: { ...STEAM_SERVICE, who: "diesel" },
    moves: "stopped",
  },
  // Cargo machines: straights that splice, each an economy depot (Sandbox's loaders and unloaders), so trains stop
  // for loading and unloading as at an industry, the machine's own crane working while they stand there.
  // Loaders: an endless heap of one good.
  "kit-log-loader": {
    asset: "mech-log-loader",
    name: msg("log loader"),
    track: straight("kit-log-loader", 162),
    rails: "track",
    // The log pile and post crane behind the track (the model's −z side), turned to the left.
    place: { t: 81, l: 0, turn: Math.PI },
    footprint: [{ t: 81, l: 48, w: 110, d: 36 }],
    splices: true,
    depot: "loader-log",
    moves: "stopped",
  },
  "kit-grain-elevator": {
    asset: "mech-grain-elevator",
    name: msg("grain elevator"),
    track: straight("kit-grain-elevator", 162),
    rails: "track",
    place: { t: 81, l: 0, turn: Math.PI },
    footprint: [{ t: 56, l: 60, w: 130, d: 48 }],
    splices: true,
    depot: "loader-grain",
    moves: "stopped",
  },
  "kit-cargo-conveyor": {
    asset: "mech-cargo-conveyor",
    name: msg("conveyor"),
    track: straight("kit-cargo-conveyor", 216),
    rails: "track",
    // The model's track runs along its z at x 86: turned a quarter, the belt climbs to it from the left.
    place: { t: 108, l: 86, turn: Math.PI / 2 },
    footprint: [{ t: 115, l: 106, w: 56, d: 170 }],
    splices: true,
    depot: "loader-grain",
    moves: "stopped",
  },
  // The coal chute is a loader of coal (not a service): hoppers fill under it.
  "kit-coal-chute": {
    asset: "mech-coal-chute",
    name: msg("coal chute"),
    track: straight("kit-coal-chute", 108),
    rails: "track",
    place: { t: 54, l: 0, turn: Math.PI },
    footprint: [{ t: 54, l: 52, w: 68, d: 48 }],
    splices: true,
    depot: "loader-coal",
    moves: "stopped",
  },
  // Cranes load crates (planks) onto timber wagons.
  "kit-gantry-crane": {
    asset: "mech-gantry-crane",
    name: msg("gantry crane"),
    track: straight("kit-gantry-crane", 216),
    rails: "track",
    // Its rails either side of the line.
    footprint: [
      { t: 108, l: 61, w: 80, d: 20 },
      { t: 108, l: -61, w: 80, d: 20 },
    ],
    splices: true,
    depot: "loader-planks",
    moves: "stopped",
  },
  // Water transport (Game mode's River barges and Train ferry; docs/superpowers/specs/2026-11-04-water-transport.md).
  // A river landing: a siding beside a plank quay, its jetty on piles out over the water beyond (the model's track at
  // its z −40, so it stands 40 across from the piece's line). Trains and the barges leave goods there for each other.
  "kit-landing": {
    asset: "water-landing",
    name: msg("landing"),
    track: straight("kit-landing", 216),
    rails: "track",
    place: { t: 108, l: LANDING_TRACK },
    // The quay's back, on dry land; its stone edge and the jetty beyond may stand on the water (`wetFrom`), so a
    // landing fits a bank anywhere the water starts between its quay and its jetty's end (a finger's drop, not a
    // millimetre's).
    footprint: [
      { t: 108, l: 38, w: 216, d: 36 },
      { t: 120, l: 87, w: 76, d: 34 },
    ],
    wetFrom: LANDING_WET,
    splices: true,
    depot: "landing",
  },
  // A boatyard: the landing's siding, quay and jetty, with an open boat shed and the ways a hull slides down sideways
  // into the river (src/catalogue/assets/water.ts). Tugs and barges are built there, and tie up there.
  "kit-boatyard": {
    asset: "water-boatyard",
    name: msg("boatyard"),
    track: straight("kit-boatyard", 216),
    rails: "track",
    place: { t: 108, l: LANDING_TRACK },
    footprint: [
      { t: 108, l: 38, w: 216, d: 36 },
      { t: 138, l: 92, w: 80, d: 44 },
    ],
    wetFrom: LANDING_WET,
    splices: true,
    depot: "boatyard",
  },
  // A shipyard: a stone quay by the sea, a gantry crane over a long berth whose ways run down into the water.
  "kit-shipyard": {
    asset: "water-shipyard",
    name: msg("shipyard"),
    track: straight("kit-shipyard", 216),
    rails: "track",
    place: { t: 108, l: LANDING_TRACK },
    footprint: [{ t: 108, l: 38, w: 216, d: 36 }],
    wetFrom: LANDING_WET,
    splices: true,
    depot: "shipyard",
  },
  // A ferry slip: a stone pier carrying the line to the shore's edge, its hinged ramp and the frame that holds it out
  // over the sea past the track's end (the pier's end, the model's x 55, at the piece's far end).
  "kit-ferry-slip": {
    asset: "water-ferry-slip",
    name: msg("ferry slip"),
    track: straight("kit-ferry-slip", 216),
    rails: "track",
    place: { t: 216 - 55, l: 0 },
    // The pier along the last 150 of the line, and the hut beside it.
    footprint: [
      { t: 141, l: 0, w: 150, d: 56 },
      { t: 101, l: -40, w: 34, d: 24 },
    ],
    depot: "slip",
  },
  "kit-harbour-crane": {
    asset: "mech-harbour-crane",
    name: msg("harbour crane"),
    track: straight("kit-harbour-crane", 162),
    rails: "track",
    // Its four legs straddle the line.
    footprint: [
      { t: 81, l: 27, w: 60, d: 10 },
      { t: 81, l: -27, w: 60, d: 10 },
    ],
    splices: true,
    depot: "loader-planks",
    moves: "stopped",
  },
  "kit-magnet-crane": {
    asset: "mech-magnet-crane",
    name: msg("magnet crane"),
    track: straight("kit-magnet-crane", 216),
    rails: "track",
    // On its yard disc beside the line, its jib (the model's +x) reaching over the track.
    place: { t: 108, l: 82, turn: Math.PI / 2 },
    footprint: [{ t: 108, l: 82, w: 120, d: 120 }],
    splices: true,
    depot: "loader-planks",
    moves: "stopped",
  },
  // Unloaders: any goods, which vanish into them.
  "kit-tipping-dump": {
    asset: "mech-tipping-dump",
    name: msg("wagon tipper"),
    track: straight("kit-tipping-dump", 216),
    rails: "track",
    // Its pit on the left (the model's +z).
    place: { t: 108, l: 0 },
    footprint: [{ t: 108, l: 52, w: 104, d: 68 }],
    splices: true,
    depot: "unloader",
    moves: "stopped",
  },
  "kit-drop-hopper": {
    asset: "mech-drop-hopper",
    name: msg("drop hopper"),
    track: straight("kit-drop-hopper", 162),
    rails: "track",
    // Its bin on four legs over the line.
    footprint: [
      { t: 81, l: 32, w: 68, d: 8 },
      { t: 81, l: -32, w: 68, d: 8 },
    ],
    splices: true,
    depot: "unloader",
    moves: "stopped",
  },
  "kit-goods-shed": {
    asset: "bldg-goods-shed",
    name: msg("goods shed"),
    track: straight("kit-goods-shed", 108),
    rails: "track",
    // Its loading dock (the model's +z side, its edge at z 39) to the track.
    place: { t: 54, l: TRACK_HALF + PLATFORM_GAP + 39, turn: Math.PI },
    footprint: [{ t: 54, l: 50, w: 104, d: 60 }],
    splices: true,
    depot: "unloader",
    moves: "stopped",
  },
  // The weighbridge: trains crawl over it while its dial swings.
  "kit-weighbridge": {
    asset: "mech-weighbridge",
    name: msg("weighbridge"),
    track: straight("kit-weighbridge", 108),
    rails: "track",
    // Its hut on the left (the model's −z).
    place: { t: 54, l: 0, turn: Math.PI },
    footprint: [{ t: 54, l: 50, w: 40, d: 34 }],
    splices: true,
    crawl: 30,
    moves: "occupied",
  },
  // The loop-the-loop: a show, not track. A 216 straight trains crawl over, the loop standing beside it on its
  // trestles; while an engine crosses, a toy copy of it runs the loop (src/render/loop-show.ts) and the engine comes
  // back at the far end.
  "kit-loop-the-loop": {
    asset: "mech-loop-the-loop",
    name: msg("loop-the-loop"),
    track: straight("kit-loop-the-loop", 216),
    rails: "track",
    // The model's loop stands in its x/y plane (running radius 54, its ring 40 deep, its trestles' feet 56 either side
    // of it): beside the line, its plane along the track and its middle at the piece's. (Over the line, the ring
    // would cross the track.) Its own slabs of track either side are left out, and its little car (the show's copy
    // runs instead).
    place: { t: 108, l: LOOP_BESIDE },
    footprint: [{ t: 108, l: LOOP_BESIDE, w: 128, d: 116 }],
    splices: true,
    // 216 at 40 mm/s: the show lasts 5.4 s.
    crawl: 40,
    show: "loop",
    without: ["car"],
  },
  // A turntable: eight roads round a pit (radius 92), an eighth of a turn apart, and a deck across it that joins two
  // opposite ones. A tap turns the deck to the next road (not with a train on it); trains run on to a road the deck
  // doesn't lie along as to the end of the line (they turn back). Its model draws the deck's rails.
  "kit-turntable": {
    asset: "mech-turntable",
    name: msg("turntable"),
    track: turntable("kit-turntable"),
    rails: "model",
    // The model's origin is the pit's centre.
    place: { t: PIT, l: 0 },
    // The pit, inside the roads that leave its rim.
    footprint: [{ t: PIT, l: 0, w: 124, d: 124 }],
    moves: "state",
  },
  // A transfer table: three roads side by side (60 apart) each side of a pit, and a deck that slides across to join
  // one pair. A tap moves it to the next (not with a train on it).
  "kit-transfer-table": {
    asset: "mech-transfer-table",
    name: msg("transfer table"),
    track: { ...roads("kit-transfer-table", [0, 60, -60].map((l) => pose(0, l, 0)), 120, false), gated: true },
    rails: "model",
    // The model's origin is the pit's middle.
    place: { t: 60, l: 0 },
    footprint: [{ t: 60, l: 0, w: 116, d: 196 }],
    moves: "state",
  },
  // A train lift: a tower over a platform as long as an engine and two cars, its low end on one level and its high
  // end a level up, straight on. A train that comes onto the platform halts there; after a moment it's carried up (or
  // down) with it, and drives off the far end. A tap sends the platform to the other end (empty, or with a train
  // standing on it). The model draws the platform's rails.
  "kit-train-lift": {
    asset: "mech-train-lift",
    name: msg("train lift"),
    track: trainLift("kit-train-lift"),
    rails: "model",
    // The model's origin is the platform's middle.
    place: { t: LIFT_LENGTH / 2, l: 0 },
    // Its frame on the ground (posts and platform: t 0 to 288, l ±38), but for a notch at each end over the line so
    // the track joined there stays clear (its discs reach 14 mm: `TRACK_RADIUS` in src/game/depot-footprint.ts): a band
    // along each side the full length, and the middle between them stopping short of each end. And its counterweights,
    // overhead.
    footprint: [
      { t: LIFT_LENGTH / 2, l: (LIFT_FRAME_HALF + LIFT_BAND_IN) / 2, w: LIFT_LENGTH, d: LIFT_FRAME_HALF - LIFT_BAND_IN, trackPad: LIFT_TRACK_PAD },
      { t: LIFT_LENGTH / 2, l: -(LIFT_FRAME_HALF + LIFT_BAND_IN) / 2, w: LIFT_LENGTH, d: LIFT_FRAME_HALF - LIFT_BAND_IN, trackPad: LIFT_TRACK_PAD },
      { t: LIFT_LENGTH / 2, l: 0, w: LIFT_LENGTH - 2 * LIFT_END_NOTCH, d: 2 * LIFT_BAND_IN },
      { ...LIFT_WEIGHT, overhead: true },
      { ...LIFT_WEIGHT, l: -LIFT_WEIGHT.l, overhead: true },
    ],
    moves: "state",
  },
  // A lift bridge: the line across a river at the ground, its span between two towers going straight up for a boat
  // (a tap, or the water's hook `Sim.raiseBridge`), trains waiting at its ends meanwhile. The model draws the span's rails.
  "kit-lift-bridge": {
    asset: "mech-lift-bridge",
    name: msg("lift bridge"),
    track: liftBridge("kit-lift-bridge"),
    rails: "model",
    place: { t: LIFT_BRIDGE_LENGTH / 2, l: 0 },
    // Its towers' feet on the banks at each end (the span itself is over the water).
    footprint: [
      { t: 7, l: 30, w: 14, d: 14, trackPad: 2 },
      { t: 7, l: -30, w: 14, d: 14, trackPad: 2 },
      { t: LIFT_BRIDGE_LENGTH - 7, l: 30, w: 14, d: 14, trackPad: 2 },
      { t: LIFT_BRIDGE_LENGTH - 7, l: -30, w: 14, d: 14, trackPad: 2 },
    ],
    moves: "state",
  },
  // A drive-through wash on a 108 straight: trains crawl through while its brushes spin and its sprays drip.
  "kit-train-wash": {
    asset: "mech-train-wash",
    name: msg("train wash"),
    track: straight("kit-train-wash", 108),
    rails: "track",
    // Its frame's posts either side of the line.
    footprint: [
      { t: 54, l: 36, w: 76, d: 10 },
      { t: 54, l: -36, w: 76, d: 10 },
    ],
    splices: true,
    crawl: 40,
    moves: "occupied",
  },
  // The line runs through the arch on a 108 straight; the portcullis rises as a train comes and drops behind it.
  // Signal skins: the signal piece with a catalogue model for its post. The same block working (red while the line
  // ahead is occupied, or while it's held by a tap), shown by the model, whose moving parts follow the aspect
  // ("state"). Each model faces its own +x: turned round, it faces trains coming in from connector 0, its post on the
  // piece's +l side (where the plain signal's post stands), just past the stop point.
  "kit-semaphore-signal": {
    asset: "mech-semaphore-signal",
    name: msg("signal"),
    track: signalTrack("kit-semaphore-signal"),
    rails: "track",
    // The model's own slab of track is 36 off its post.
    place: { t: SIGNAL_POST, l: 36, turn: Math.PI },
    footprint: [{ t: SIGNAL_POST, l: 36, w: 14, d: 14 }],
    moves: "state",
  },
  "kit-colour-light-signal": {
    asset: "mech-colour-light-signal",
    name: msg("signal"),
    track: signalTrack("kit-colour-light-signal"),
    rails: "track",
    // The model's own slab of track is 30 off its post.
    place: { t: SIGNAL_POST, l: 30, turn: Math.PI },
    footprint: [{ t: SIGNAL_POST, l: 30, w: 12, d: 12 }],
    moves: "state",
  },
  // A gantry over two roads a double track apart (as the double straight's), a signal head over each, both guarding
  // trains running from the roads' first ends: each road's signal works its own block.
  "kit-signal-gantry": {
    asset: "mech-signal-gantry",
    name: msg("signal gantry"),
    track: { ...roads("kit-signal-gantry", sideBySide(2), SIGNAL_LENGTH, false), signal: SIGNAL_STOP },
    rails: "track",
    // Its middle between the roads, its legs outside them.
    place: { t: SIGNAL_POST, l: ROADS / 2, turn: Math.PI },
    footprint: [
      { t: SIGNAL_POST, l: ROADS / 2 - GANTRY_LEG, w: 14, d: 14 },
      { t: SIGNAL_POST, l: ROADS / 2 + GANTRY_LEG, w: 14, d: 14 },
    ],
    moves: "state",
  },
  // A skin of the buffer: a timber buffer stop whose lamp lights while a train stands against it (on its piece).
  "kit-buffer-stop-lamp": {
    asset: "mech-buffer-stop-lamp",
    name: msg("buffer stop"),
    track: bufferTrack("kit-buffer-stop-lamp"),
    rails: "track",
    // Its sprung buffers' faces (the model's x 16) where a plain buffer block's are, 76 along the piece.
    place: { t: 60, l: 0 },
    footprint: [],
    moves: "occupied",
  },
  "kit-castle-gate": {
    asset: "bldg-castle-gate",
    name: msg("castle gate"),
    track: straight("kit-castle-gate", 108),
    rails: "track",
    // Its towers either side of the line (the wall between them stands over the track).
    footprint: [
      { t: 54, l: 46, w: 40, d: 44 },
      { t: 54, l: -46, w: 40, d: 44 },
    ],
    splices: true,
    moves: "occupied",
  },
  ...(Object.fromEntries(SECRET_KINDS.map((k) => [secretKitOf(k), secretKit(k)])) as Record<KitTypeId, KitDef>),
};

const byType = new Map<string, KitDef>(Object.entries(KITS));

/** The kit a piece type is, or undefined (a map lookup: cheap enough for every piece on every move). */
export const kitOf = (type: PieceTypeId): KitDef | undefined => byType.get(type);

/** Is this piece type a train lift (its track a `lift`)? */
export const isLift = (type: PieceTypeId): boolean => !!byType.get(type)?.track.lift;

/** Is this piece type a found secret site's kit (`secretKit`)? */
export const isSecretKit = (type: PieceTypeId): boolean => type.startsWith("kit-secret-");

/** The secret kind a kit piece type is (`secretKitOf`), or null. */
export const secretKindOf = (type: PieceTypeId): SecretKind | null => (isSecretKit(type) ? (type.slice("kit-secret-".length) as SecretKind) : null);

/** Is this piece type a kit? */
export const isKit = (type: PieceTypeId): type is KitTypeId => byType.has(type);

/** The kit piece types, in the order they're listed. */
export const KIT_TYPES = Object.keys(KITS) as readonly KitTypeId[];

/** The kit that draws this catalogue asset, if any (for the tray: its shelf offers the kit, not the prop). */
const byAsset = new Map<string, KitTypeId>();
// (The first kit of an asset: the lookout halt wears the mountain station's chalet, and the catalogue's chalet is still
// the mountain station.)
// (The metro stop's ticket booth is its entrance only: the catalogue's booth stays a prop.)
// (A secret's found model is a prop in Sandbox's tray: its kit is laid only by the game, when the site is found.)
for (const t of KIT_TYPES) if (!byAsset.has(KITS[t].asset) && t !== METRO_KIT && !isSecretKit(t)) byAsset.set(KITS[t].asset, t);
export const kitForAsset = (asset: string): KitTypeId | undefined => byAsset.get(asset);

/** Where a kit's model stands in its piece's frame (see `KitDef.place`). */
export function kitPlace(kit: KitDef): { t: number; l: number; turn: number; up?: number } {
  if (kit.place) return { t: kit.place.t, l: kit.place.l, turn: kit.place.turn ?? 0, ...(kit.place.up ? { up: kit.place.up } : {}) };
  const end = kit.track.connectors[1]?.pose;
  return { t: end ? end.x / 2 : 0, l: end ? end.z / 2 : 0, turn: 0 };
}

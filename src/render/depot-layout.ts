import { Vector3 } from "three";
import { CARGO_KINDS, type CargoKind, type DepotRole } from "../economy";
import type { PieceTypeId, Pose } from "../track";
import { kitOf, TRACK_WIDTH } from "../track";
import { STATION_CRANE_AT } from "../game/world";
import { TRACK_GAP } from "../game/depot-tracks";
import { PAD_H, PALLET_H } from "./industry-dressing";

/**
 * Where everything stands at a depot (split from depot-view.ts): each role's yard layout (piles, crane, pad), a depot
 * of several tracks' span, its crane's rails, a harbour derrick's swing, and a town station's footprint. Data and pure
 * geometry only: nothing here is drawn or runs per frame.
 */

/** A pile's place in depot coordinates: `t` along the depot track from its socket end, `l` across (yard side +). */
export interface PileSpot {
  t: number;
  l: number;
  /** Ground height under the pile. */
  y: number;
  across: number;
  /** Units lie along the track (t) or across it (l). */
  axis: "t" | "l";
  /** Rows of units end to end along their length, before they stack (default 1): a lower, wider pile. */
  rows?: number;
  /** Draw at most this many (a warehouse's piles hold more than look right stacked). */
  show?: number;
}

export interface CraneSpec {
  kind: "jib" | "gantry";
  /** Jib: the mast; gantry: the beam's middle. */
  t: number;
  l: number;
  /** Height the hook travels at (jib arm / gantry beam underside). */
  height: number;
  /** A gantry's legs stand this far either side of its beam's middle (default `GANTRY_HALF`; longer over a depot's several tracks). */
  half?: number;
}

export interface DepotLayout {
  pad: { t: number; l: number; w: number; d: number } | null;
  crane: CraneSpec;
  piles: Partial<Record<CargoKind, PileSpot>>;
  /** Where wagons stop, along the track. */
  trackT: number;
}

export const SIDE = TRACK_WIDTH / 2;
/** Where a yard's piles stand: on their pallets, on the pad. */
const YARD = PAD_H + PALLET_H;

/** A kit piece's depot (a Sandbox loader or unloader): nothing of its own drawn here, its kit's model does that. */
const KIT_DEPOT: DepotLayout = { pad: null, crane: { kind: "jib", t: 108, l: 40, height: 72 }, piles: {}, trackT: 108 };

/** A layout's first pile spot (or, with none, one under its crane): where a good it has no pile for is set down. */
export function firstSpot(layout: DepotLayout): PileSpot {
  let spot = firstSpots.get(layout);
  if (!spot) {
    spot = CARGO_KINDS.map((k) => layout.piles[k]).find((s) => !!s) ?? { t: layout.crane.t, l: layout.crane.l, y: PAD_H, across: 1, axis: "t", show: 0 };
    firstSpots.set(layout, spot);
  }
  return spot;
}
const firstSpots = new Map<DepotLayout, PileSpot>();

/** An airship mast's mast (depot coordinates) and height above the pad: where the airship ties up (`AirshipView`). */
export const MAST = { t: 170, l: 100 };
export const MAST_HEIGHT = 110;

/** Where everything stands at each kind of depot (depot coordinates; see PileSpot). */
export const DEPOT_LAYOUT: Record<DepotRole, DepotLayout> = {
  forest: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    // Crane arms that swing over the track clear the engine's chimney (63 mm).
    crane: { kind: "jib", t: 108, l: 40, height: 72 },
    piles: { log: { t: 108, l: 82, y: YARD, across: 4, axis: "t" } },
    trackT: 108,
  },
  sawmill: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "gantry", t: 108, l: 45, height: 66 },
    piles: {
      log: { t: 108, l: 52, y: YARD, across: 3, axis: "t" },
      planks: { t: 108, l: 96, y: YARD, across: 2, axis: "t" },
    },
    trackT: 108,
  },
  workshop: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    // (Its yard holds up to WORKSHOP_CAP: the pile shows as many as it always has.) Iron bars by the gate, and a
    // harbour's stone (taken only while one's price needs it) between the planks and the shed.
    piles: {
      planks: { t: 60, l: 84, y: YARD, across: 2, axis: "t", show: 12 },
      iron: { t: 24, l: 84, y: YARD, across: 2, axis: "l", show: 6 },
      stone: { t: 98, l: 80, y: YARD, across: 2, rows: 2, axis: "t", show: 8 },
    },
    trackT: 60,
  },
  // The farm chain: a farm yard (grain from the fields) and a mill (grain into flour), laid out like the others.
  farm: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 108, l: 40, height: 72 },
    piles: { grain: { t: 100, l: 76, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 108,
  },
  warehouse: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    // A pile of each good in a row along the track, each one unit wide (a warehouse holds 24 of each).
    piles: {
      log: { t: 24, l: 58, y: YARD, across: 1, axis: "l", show: 6 },
      planks: { t: 42, l: 58, y: YARD, across: 1, axis: "l", show: 6 },
      grain: { t: 60, l: 62, y: YARD, across: 1, axis: "l", show: 6 },
      flour: { t: 76, l: 62, y: YARD, across: 1, axis: "l", show: 6 },
      stone: { t: 92, l: 62, y: YARD, across: 1, axis: "l", show: 6 },
    },
    trackT: 60,
  },
  quarry: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "gantry", t: 108, l: 45, height: 66 },
    piles: { stone: { t: 105, l: 67, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 108,
  },
  // Mining and iron (Phase C): a mine's coal and ore piles under a gantry; a foundry's inputs and its iron.
  mine: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "gantry", t: 108, l: 45, height: 66 },
    piles: {
      coal: { t: 92, l: 60, y: YARD, across: 2, rows: 2, axis: "t" },
      ore: { t: 124, l: 60, y: YARD, across: 2, rows: 2, axis: "t" },
    },
    trackT: 108,
  },
  foundry: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "gantry", t: 60, l: 45, height: 66 },
    piles: {
      coal: { t: 44, l: 60, y: YARD, across: 2, rows: 2, axis: "t" },
      ore: { t: 76, l: 60, y: YARD, across: 2, rows: 2, axis: "t" },
      iron: { t: 34, l: 96, y: YARD, across: 2, axis: "t" },
    },
    trackT: 60,
  },
  // Made goods and power (Phase C): the carpenter's planks and furniture, the smithy's iron and tools, the power
  // station's coal.
  carpenter: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      planks: { t: 44, l: 66, y: YARD, across: 2, axis: "t" },
      furniture: { t: 80, l: 64, y: YARD, across: 2, rows: 2, axis: "t" },
    },
    trackT: 60,
  },
  smithy: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      iron: { t: 40, l: 66, y: YARD, across: 2, axis: "t" },
      tools: { t: 80, l: 64, y: YARD, across: 2, rows: 2, axis: "t" },
    },
    trackT: 60,
  },
  power: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "gantry", t: 60, l: 45, height: 66 },
    piles: { coal: { t: 60, l: 62, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  // A harbour (Phase D): a pile of each good along the quay, waiting for the boats; the water is past the yard's far
  // side (l > 114), where the boats tie up.
  // A school (Game mode's research): goods are set down at its door and go into the research (it keeps no piles: one
  // drop spot for every good, no pallets). The schoolhouse stands at the far end of the yard.
  school: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: Object.fromEntries(CARGO_KINDS.map((k) => [k, { t: 60, l: 80, y: PAD_H, across: 1, axis: "t", show: 0 }])),
    trackT: 60,
  },
  // An airport (Game mode): a passenger stop, no piles. Its terminal and control tower at the far end; a little
  // baggage jib by the track; the planes park on the apron past the yard (`PlanesView`).
  airport: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 40, l: 40, height: 56 },
    piles: {},
    trackT: 108,
  },
  // An airship's mooring mast (Game mode): a passenger stop, no piles; the mast at the yard's far side, where the
  // airship ties up (`AirshipView`).
  mast: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 40, l: 40, height: 56 },
    piles: {},
    trackT: 108,
  },
  harbour: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    // (Spread along the quay's 180 mm, however many kinds of goods there are: 15 mm apart for 13.)
    piles: Object.fromEntries(CARGO_KINDS.map((k, i) => [k, { t: 18 + i * Math.min(17.5, 180 / (CARGO_KINDS.length - 1)), l: 62, y: YARD, across: 1, axis: "l", show: 4 }])),
    trackT: 60,
  },
  // The dairy chain and the orchard: the dairy's churns and the bakery's flour, milk and bread under a jib, at the near
  // end; their buildings (the catalogue's models, `building`) at the far end. The orchard's apple trees stand in rows
  // along the yard's back, its crates by the track.
  dairy: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { milk: { t: 60, l: 70, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  bakery: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      flour: { t: 38, l: 64, y: YARD, across: 3, axis: "t" },
      milk: { t: 60, l: 64, y: YARD, across: 3, axis: "t" },
      bread: { t: 82, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  cocoagrove: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { cocoa: { t: 60, l: 66, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  orchard: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { fruit: { t: 60, l: 66, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  // The next nodes (tech-tree spec, 2026-11-02): one good in, one out (two in for the ice cream factory and the
  // brickworks), under a jib at the near end, as the bakery's; their buildings at the far end.
  creamery: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      milk: { t: 46, l: 64, y: YARD, across: 3, axis: "t" },
      cheese: { t: 74, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  brickworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      stone: { t: 38, l: 64, y: YARD, across: 3, axis: "t" },
      coal: { t: 60, l: 64, y: YARD, across: 3, axis: "t" },
      bricks: { t: 82, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  // Tank wagons' wells: an oil well's drums of oil and a water pump's drums of water, under a jib.
  oilwell: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { oil: { t: 60, l: 70, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  waterpump: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { water: { t: 60, l: 70, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  carworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      iron: { t: 38, l: 64, y: YARD, across: 2, axis: "t" },
      planks: { t: 60, l: 64, y: YARD, across: 2, axis: "t" },
      autos: { t: 84, l: 64, y: YARD, across: 2, axis: "t" },
    },
    trackT: 60,
  },
  postoffice: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      mail: { t: 46, l: 64, y: YARD, across: 3, axis: "t" },
      post: { t: 74, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  icecream: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      milk: { t: 38, l: 64, y: YARD, across: 3, axis: "t" },
      fruit: { t: 60, l: 64, y: YARD, across: 3, axis: "t" },
      icecream: { t: 82, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  juicer: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      fruit: { t: 46, l: 64, y: YARD, across: 3, axis: "t" },
      juice: { t: 74, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  // The goods chains (2026-11-04): the two fields keep their crops along the yard's back and their goods by the
  // track, as the orchard does; the works take two goods in (one at the dye works) under a jib at the near end.
  beetfield: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { sugar: { t: 60, l: 66, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  flowerfield: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: { flowers: { t: 60, l: 66, y: YARD, across: 3, rows: 2, axis: "t" } },
    trackT: 60,
  },
  jamworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      fruit: { t: 38, l: 64, y: YARD, across: 3, axis: "t" },
      sugar: { t: 60, l: 64, y: YARD, across: 3, axis: "t" },
      jam: { t: 82, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  chocworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      cocoa: { t: 38, l: 64, y: YARD, across: 3, axis: "t" },
      milk: { t: 60, l: 64, y: YARD, across: 3, axis: "t" },
      chocolate: { t: 82, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  dyeworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      flowers: { t: 46, l: 64, y: YARD, across: 3, axis: "t" },
      paint: { t: 74, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  // A glassworks (grand projects): coal in, glass out, under a jib; its furnace and sand pit at the far end.
  glassworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      coal: { t: 46, l: 64, y: YARD, across: 3, axis: "t" },
      glass: { t: 74, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  toyworks: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    crane: { kind: "jib", t: 60, l: 40, height: 72 },
    piles: {
      planks: { t: 38, l: 64, y: YARD, across: 2, axis: "t" },
      paint: { t: 60, l: 64, y: YARD, across: 3, axis: "t" },
      toys: { t: 82, l: 64, y: YARD, across: 3, axis: "t" },
    },
    trackT: 60,
  },
  mill: {
    pad: { t: 108, l: 72, w: 196, d: 84 },
    // The gantry spans the piles at the near end; the windmill stands at the far end (t 160).
    crane: { kind: "gantry", t: 60, l: 45, height: 66 },
    piles: {
      grain: { t: 60, l: 65, y: YARD, across: 3, rows: 2, axis: "t" },
      flour: { t: 60, l: 98, y: YARD, across: 2, rows: 2, axis: "t" },
    },
    trackT: 60,
  },
  town: {
    pad: null,
    // Above the chimney, below the station canopy (76 mm).
    crane: { kind: "jib", t: 46, l: SIDE + 12, height: 66 },
    // On the platform's goods corner, bundles lying across it.
    piles: {
      planks: { t: 20.5, l: SIDE + 23, y: 14, across: 2, axis: "l" },
      // Flour sacks beside the planks, short of the crane's mast.
      flour: { t: 34, l: SIDE + 23, y: 14, across: 2, axis: "l" },
      // Stone past the crane's mast.
      stone: { t: 57, l: SIDE + 23, y: 14, across: 2, axis: "l" },
    },
    trackT: STATION_CRANE_AT,
  },
  // Sandbox's cargo machines are kit pieces: their models do the drawing (KitView), not this view (see `setWorld`).
  "loader-log": KIT_DEPOT,
  "loader-grain": KIT_DEPOT,
  "loader-coal": KIT_DEPOT,
  "loader-planks": KIT_DEPOT,
  unloader: KIT_DEPOT,
  // Water transport's kits (a landing, a ferry slip): their models do the drawing.
  landing: KIT_DEPOT,
  slip: KIT_DEPOT,
  boatyard: KIT_DEPOT,
  shipyard: KIT_DEPOT,
};

/** A layout turned across its track (l → −l): its crane and piles on the other side of the line. */
function acrossTheLine(layout: DepotLayout): DepotLayout {
  const piles: Partial<Record<CargoKind, PileSpot>> = {};
  for (const kind of CARGO_KINDS) {
    const spot = layout.piles[kind];
    if (spot) piles[kind] = { ...spot, l: -spot.l };
  }
  return { ...layout, pad: layout.pad && { ...layout.pad, l: -layout.pad.l }, crane: { ...layout.crane, l: -layout.crane.l }, piles };
}

/**
 * A town's station upgraded in place to a big station's kit (`Town.upgraded`, `Layout.retype`): still the town's goods
 * station, so it keeps the plain station's goods corner (the jib crane and the plank, flour and stone piles), at the
 * same place along the track (wagons still stop at `STATION_CRANE_AT`), but on the kit's first platform: across the
 * line, where its people wait too (`buildWaiting`). Its kit's model draws the rest. A big station built as one is a
 * halt (passengers only): it has no goods corner.
 */
const UPGRADED_STATION: Readonly<Record<string, DepotLayout>> = {
  "kit-two-platform-station": acrossTheLine(DEPOT_LAYOUT.town),
  "kit-grand-terminus": acrossTheLine(DEPOT_LAYOUT.town),
  "kit-grand-central-1": acrossTheLine(DEPOT_LAYOUT.town),
  "kit-grand-central-2": acrossTheLine(DEPOT_LAYOUT.town),
  "kit-grand-central-3": acrossTheLine(DEPOT_LAYOUT.town),
};

/**
 * How a depot on a piece of `type` is drawn here: its role's yard, an upgraded town station's goods corner, or null for
 * one this view doesn't draw (a kit piece's own: a Sandbox loader, or a halt; its kit's model does the drawing).
 */
export function siteLayout(role: DepotRole, type: PieceTypeId, station: boolean): DepotLayout | null {
  if (!kitOf(type)) return DEPOT_LAYOUT[role];
  return role === "town" && station ? (UPGRADED_STATION[type] ?? null) : null;
}

/** Gantry legs stand this far out on each side of the beam's middle. */
export const GANTRY_HALF = 70;

/**
 * Where a depot's crane frame may stand along its rails (t, depot coordinates): the yard's length, or the piece's
 * without a yard. A wagon beyond them is reached for from their end.
 */
export function craneRails(layout: DepotLayout): [number, number] {
  const pad = layout.pad;
  return pad ? [pad.t - pad.w / 2 + 10, pad.t + pad.w / 2 - 10] : [12, 204];
}

/** A depot's frame: its piece's pose, and the height its track stands at (a level up on a raised square). */
export type SitePose = Pose & { readonly y?: number };

/** A harbour derrick's mast top (depot coordinates). */
export const JIB_MAST = { t: 199, l: 105, y: 62 } as const;
/** Seconds of a derrick's round while a boat's tied up: swing to the hold, hold, swing back to the quay, hold. */
const JIB_ROUND = 8;
const _mast = new Vector3();

/**
 * Where a harbour's derrick's jib points (radians about y from out over the water, +l, toward +t) at game time `t`,
 * with a boat tied up at `boat` (its middle and heading, world; null: none) at a harbour at `pose`: at rest, out over
 * the water; with a boat, over the nearest point of its hold within reach for a while, then back over the quay.
 */
export function jibYaw(pose: SitePose, boat: { x: number; z: number; heading: number; len: number } | null, t: number): number {
  if (!boat) return 0;
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  const mast = toWorld(pose, JIB_MAST.t, JIB_MAST.l, 0, _mast);
  // The hold's centre line, the point on it nearest the mast (its middle two thirds: not the bridge or the bow).
  const dx = Math.cos(boat.heading);
  const dz = Math.sin(boat.heading);
  const along = Math.max(-boat.len / 3, Math.min(boat.len / 3, (mast.x - boat.x) * dx + (mast.z - boat.z) * dz));
  const hx = boat.x + dx * along - mast.x;
  const hz = boat.z + dz * along - mast.z;
  // Into the yard's frame: dt along the track, dl across it.
  const hold = Math.atan2(c * hx + s * hz, -s * hx + c * hz);
  const quay = Math.PI;
  const u = (((t % JIB_ROUND) + JIB_ROUND) % JIB_ROUND) / JIB_ROUND;
  const ease = (f: number) => f * f * (3 - 2 * f);
  // (The shorter way round between the two.)
  let span = hold - quay;
  while (span > Math.PI) span -= Math.PI * 2;
  while (span < -Math.PI) span += Math.PI * 2;
  // (Over the hold a quarter of the round, 2 s: long enough to read as loading, not a swing that turns straight back.)
  if (u < 0.3) return quay + span * ease(u / 0.3);
  if (u < 0.55) return hold;
  if (u < 0.85) return hold - span * ease((u - 0.55) / 0.3);
  return quay;
}

/** Depot coordinates → world (y is passed through). */
export function toWorld(pose: SitePose, t: number, l: number, y: number, out: Vector3): Vector3 {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return out.set(pose.x + c * t - s * l, y + (pose.y ?? 0), pose.z + s * t + c * l);
}

/**
 * A town station's whole footprint in its own frame (t along the 216 mm piece, l across): the canopy over the track,
 * the platform, and the station house behind it.
 */
const STATION_T = 216;
const STATION_L_MIN = -(TRACK_WIDTH / 2 + 6);
const STATION_L_MAX = TRACK_WIDTH / 2 + 73;
/** Height (mm above the piece) the tap ray is tested at: between the platform (14) and the canopy (76). */
export const STATION_TAP_Y = 45;

/** Is a ground point on a town station at `pose`, or within `margin` mm of its footprint? */
export function inStationFootprint(pose: Pose, x: number, z: number, margin: number): boolean {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  const dx = x - pose.x;
  const dz = z - pose.z;
  const t = c * dx + s * dz;
  const l = -s * dx + c * dz;
  return t >= -margin && t <= STATION_T + margin && l >= STATION_L_MIN - margin && l <= STATION_L_MAX + margin;
}

/** A layout's pile kinds, in `CARGO_KINDS` order (made once a layout: asked for each depot every tick). */
const pileKinds = new WeakMap<DepotLayout["piles"], readonly CargoKind[]>();
export function pileKindsOf(layout: DepotLayout): readonly CargoKind[] {
  let kinds = pileKinds.get(layout.piles);
  if (!kinds) pileKinds.set(layout.piles, (kinds = CARGO_KINDS.filter((k) => !!layout.piles[k])));
  return kinds;
}

/** A depot of several tracks' gantry: its near legs this far beyond its last track, its far ones this far into the yard. */
const SPAN_OUT = 34;
const SPAN_IN = 118;

/**
 * A depot's layout with `tracks` tracks (depot tracks): its one crane a gantry from just beyond its last track over
 * them all to the yard's edge (a jib crane becomes one too), at the same place along it; the rest as it was.
 */
export function spanLayout(spec: DepotLayout, tracks: number): DepotLayout {
  if (tracks <= 1) return spec;
  const near = -(tracks - 1) * TRACK_GAP - SPAN_OUT;
  const far = SPAN_IN;
  return { ...spec, crane: { kind: "gantry", t: spec.crane.t, l: (near + far) / 2, height: 66, half: (far - near) / 2 } };
}

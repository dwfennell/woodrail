import { Box3, BoxGeometry, type Camera, ConeGeometry, Frustum, CylinderGeometry, TorusGeometry, Group, InstancedBufferAttribute, InstancedMesh, LatheGeometry, Matrix4, Mesh, Object3D, Plane, Quaternion, Sphere, SphereGeometry, Vector2, Vector3, type Ray, BufferAttribute, BufferGeometry, type Material } from "three";
import { compact } from "./compact";
import { FAR_HYSTERESIS, FAR_PX_PER_MM, farIndexLater, useFarDetail } from "./far-detail";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CARGO, CARGO_KINDS, type CargoKind, type CargoSlot, type CraneMove, type DepotRole, type DepotState, type Economy } from "../economy";
import type { Layout, PieceTypeId, Pose } from "../track";
import { kitOf, TRACK_WIDTH } from "../track";
import { STATION_CRANE_AT } from "../game/world";
import { TRACK_GAP } from "../game/depot-tracks";
import type { BoatLoads } from "./river-boats-view";
import { AUTO_HEIGHT, AUTO_LENGTH, AUTO_WIDTH, BUNDLE_HEIGHT, BUNDLE_LENGTH, BUNDLE_WIDTH, CRATE_HEIGHT, LOG_LENGTH, LOG_RADIUS, pileSlot, SACK_HEIGHT, SACK_LENGTH, SACK_WIDTH, STONE_HEIGHT, TOOLBOX_PITCH, unitSize, wagonSlot } from "./cargo-layout";
import { addPart, hasPart, partPieces } from "./blender-models";
import { Batcher } from "./dressing/batcher";
import { gpuOnly } from "./gpu-only";
import { setCullBox, tileAt } from "./dressing/tiles";
import type { Materials } from "./materials";
import { TIMBER_DECK } from "./train-models";
import { dressIndustry, PAD_H, PALLET_H, pallet } from "./industry-dressing";
import { nonIndexed } from "./non-indexed";
import { HEAP_COLORS, HEAP_KINDS, HEAP_PROFILE, HOPPER_HEAP, hopperLook, type HeapKind } from "./hopper-load";
import { bakeMotes, IndustryMotes, MOTE_SIZE, moteStatics, type MoteHandle } from "./industry-motes";
import { AMBIENT_MIN_PX, type AmbientEye } from "./ambient";
import type { ClockAt } from "./clock-view";

/** A pile's place in depot coordinates: `t` along the depot track from its socket end, `l` across (yard side +). */
interface PileSpot {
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

interface CraneSpec {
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

const SIDE = TRACK_WIDTH / 2;
/** Where a yard's piles stand: on their pallets, on the pad. */
const YARD = PAD_H + PALLET_H;

/** A kit piece's depot (a Sandbox loader or unloader): nothing of its own drawn here, its kit's model does that. */
const KIT_DEPOT: DepotLayout = { pad: null, crane: { kind: "jib", t: 108, l: 40, height: 72 }, piles: {}, trackT: 108 };

/** A layout's first pile spot (or, with none, one under its crane): where a good it has no pile for is set down. */
function firstSpot(layout: DepotLayout): PileSpot {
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

/** Each industry's buildings as a Blender part (tools/blender/dressing.py), with its colours. */
/**
 * Where an upgrade's machine stands in its yard (depot frame: t along the track, l out from it), for Game mode's
 * upgrades (Harvesters II and the like; models in dressing.glb, from Asset Gen).
 */
const UPGRADE_SPOTS: Record<string, { t: number; l: number; turn?: number }> = {
  // Forest yard: the free end beyond the hut's far side, booms reaching away from the track (turned so the model's +x
  // runs out across the yard), clear of the log pile and the jib.
  "upgrade-log-loader": { t: 40, l: 66, turn: -Math.PI / 2 },
  "upgrade-steam-log-crane": { t: 40, l: 66, turn: -Math.PI / 2 },
  // Sawmill: the far end, past the plank pile and the gantry.
  "upgrade-saw-bench": { t: 176, l: 72 },
  "upgrade-steam-saw-house": { t: 172, l: 92 },
  // Farm yard: the open ground between the grain pile and the barn, off the crop beds.
  "upgrade-tractor": { t: 136, l: 46 },
  // Mill: beside the flour sacks, between the piles and the windmill.
  "upgrade-millstones": { t: 112, l: 96 },
  // Quarry: between the tool shed and the stone pile, its chute toward the track.
  "upgrade-stone-crusher": { t: 68, l: 92 },
  // Tech tree 4's machines, drawn from code (`CODE_MACHINES`): each on the yard's open ground beside its piles.
  "upgrade-winding-engine": { t: 40, l: 84 },
  "upgrade-furnace": { t: 184, l: 42 },
  "upgrade-lathe": { t: 162, l: 38 },
  "upgrade-steam-hammer": { t: 162, l: 38 },
  // Lift and load: the goods lift against the warehouse's near end, its cage toward the track.
  "upgrade-goods-lift": { t: 104, l: 92 },
};

type Add = (m: Material, g: BufferGeometry, t: number, l: number, y: number) => void;
/**
 * Upgrade machines with no Blender part, drawn from code in the yard's frame (t, l about their spot; y up from the
 * pad): a few rounded boxes and cylinders each, in the yard's own paints, batched with the yard (no draw call of their
 * own). Static: they stand still, so they cost nothing per frame.
 */
const CODE_MACHINES: Record<string, (add: Add, mats: Materials, t: number, l: number) => void> = {
  // Mines II: a winding engine house, its chimney, and a winding wheel on a frame.
  "upgrade-winding-engine": (add, m, t, l) => {
    add(m.lacquer("#8a4b32"), new RoundedBoxGeometry(30, 22, 24, 2, 2), t, l, 11);
    add(m.lacquer("#3a3a3a"), new RoundedBoxGeometry(34, 3, 28, 1, 1.2), t, l, 23.5);
    add(m.lacquer("#5a5048"), new CylinderGeometry(2.6, 3.2, 26, 10), t + 10, l + 8, 38);
    for (const dl of [-7, 7]) add(m.naturalWood, new RoundedBoxGeometry(3, 34, 3, 1, 0.8), t - 4, l + dl - 22, 17);
    add(m.lacquer("#c8442f"), new CylinderGeometry(9, 9, 2.4, 18).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), t - 4, l - 22, 35);
  },
  // Foundry II: a second furnace, round and tapering, with a glowing mouth and a stack.
  "upgrade-furnace": (add, m, t, l) => {
    add(m.lacquer("#6e6259"), new CylinderGeometry(8, 11, 28, 14), t, l, 14);
    add(m.lacquer("#ff8a2a"), new RoundedBoxGeometry(3, 8, 10, 1, 1), t, l - 10, 9);
    add(m.lacquer("#3a3a3a"), new CylinderGeometry(3.5, 4.2, 22, 10), t, l, 39);
  },
  // Joinery: a turning lathe on its bench, a chair leg in it.
  "upgrade-lathe": (add, m, t, l) => {
    add(m.naturalWood, new RoundedBoxGeometry(30, 12, 12, 1, 1.5), t, l, 6);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(8, 10, 10, 1, 1.5), t - 10, l, 17);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(5, 8, 8, 1, 1.2), t + 11, l, 16);
    add(m.blockWood, new CylinderGeometry(2, 2.6, 16, 10).rotateZ(Math.PI / 2), t, l, 17);
  },
  // Lift and load: a tall goods lift (a blue tower, a yellow cage half way up with crates in it, a red winding wheel on
  // top) and two more storeys on the warehouse beside it, for goods stacked three high.
  "upgrade-goods-lift": (add, m, t, l) => {
    for (const dt of [-6, 6]) for (const dl of [-7, 7]) add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(3, 82, 3, 1, 0.8), t + dt, l + dl, 41);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(16, 4, 18, 1, 1), t, l, 83);
    add(m.lacquer("#e6b52c"), new RoundedBoxGeometry(11, 12, 13, 1, 1.2), t, l, 44);
    add(m.naturalWood, new RoundedBoxGeometry(7, 6, 8, 1, 1), t, l - 1, 41);
    add(m.lacquer("#c8442f"), new CylinderGeometry(6, 6, 2.4, 16).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), t, l, 91);
    // The warehouse's upper storeys: brown, a red roof on top (over the old one), windows toward the track.
    add(m.lacquer("#7a4a2a"), new RoundedBoxGeometry(86, 30, 38, 2, 3), t + 50, l, 58);
    add(m.lacquer("#c8442f"), new RoundedBoxGeometry(92, 5, 43, 1, 2), t + 50, l, 75);
    for (const dt of [-30, -10, 10, 30]) add(m.lacquer("#f0ebe0"), new RoundedBoxGeometry(8, 9, 1.5, 1, 0.6), t + 50 + dt, l - 19.5, 60);
  },
  // Tool works: a steam hammer, its frame over an anvil, and its little boiler.
  "upgrade-steam-hammer": (add, m, t, l) => {
    add(m.lacquer("#3a3a3a"), new RoundedBoxGeometry(14, 8, 12, 1, 1.5), t, l, 4);
    for (const dt of [-8, 8]) add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(3, 34, 4, 1, 0.8), t + dt, l, 17);
    add(m.lacquer("#2f6db5"), new RoundedBoxGeometry(20, 4, 6, 1, 1), t, l, 36);
    add(m.lacquer("#5a5048"), new RoundedBoxGeometry(7, 10, 7, 1, 1.2), t, l, 23);
    add(m.lacquer("#c8442f"), new CylinderGeometry(5, 5, 16, 12), t, l + 16, 8);
  },
};

const INDUSTRY_MODELS: Partial<Record<DepotRole, { part: string; slots: Record<string, string> }>> = {
  workshop: { part: "industry-workshop", slots: { roof: "#2f6db5", doors: "#c8442f", sign: "#e6b52c" } },
  sawmill: { part: "industry-sawmill-shed", slots: { roof: "#c8442f" } },
  forest: { part: "industry-forest-hut", slots: { roof: "#3c8f4e" } },
  farm: { part: "industry-farm", slots: { silo: "#f0ebe0", roof: "#c8442f" } },
  mill: { part: "industry-mill", slots: { cap: "#2f6db5" } },
  quarry: { part: "industry-quarry", slots: { roof: "#c8442f" } },
  // (In the goods-shed kit's look and colours, bldg-goods-shed: no slots.)
  warehouse: { part: "industry-warehouse", slots: {} },
  mine: { part: "industry-mine", slots: {} },
  carpenter: { part: "industry-carpenter", slots: {} },
  smithy: { part: "industry-smithy", slots: {} },
  power: { part: "industry-power", slots: {} },
  harbour: { part: "industry-harbour", slots: { roof: "#2f6fb0" } },
  foundry: { part: "industry-foundry", slots: {} },
};

/**
 * Industries dressed with the catalogue's own models (no Blender part of their own): each model, where it stands in the
 * yard (depot frame), turned by `turn` (default a quarter turn: a building's front, +z, to the track) and scaled by
 * `scale`. Loaded on first use (`catalogueModel`); till then, and in unit tests, stand-ins are drawn from code.
 */
const CATALOGUE_DRESSING: Partial<Record<DepotRole, readonly { asset: string; t: number; l: number; turn?: number; scale?: number }[]>> = {
  // The dairy at the far end, cows grazing between it and the churns.
  dairy: [
    { asset: "bldg-dairy", t: 160, l: 84 },
    { asset: "life-cow", t: 104, l: 98, turn: 0.4 },
    { asset: "life-cow", t: 122, l: 80, turn: 2.6 },
  ],
  bakery: [{ asset: "bldg-bakery", t: 156, l: 84 }],
  // The creamery: the catalogue's red barn, a cow at its door.
  creamery: [
    { asset: "bldg-red-barn", t: 160, l: 86 },
    { asset: "life-cow", t: 110, l: 98, turn: 0.9 },
  ],
  // The brickworks: the catalogue's factory with its banded chimney (a brick works, its notes say).
  brickworks: [{ asset: "bldg-factory", t: 156, l: 86 }],
  // The car factory: the catalogue's goods shed as its assembly hall, and a new car waiting by the door.
  // The airport: the catalogue's control tower, its radar turning in the catalogue (here it stands).
  airport: [{ asset: "bldg-control-tower", t: 176, l: 92 }],
  carworks: [
    { asset: "bldg-goods-shed", t: 162, l: 86 },
    { asset: "veh-family-car", t: 116, l: 100, turn: 0.4, scale: 0.6 },
  ],
  // The post office: the catalogue's, a postie with a sack at its door.
  postoffice: [
    { asset: "bldg-post-office", t: 160, l: 86 },
    { asset: "life-postie", t: 116, l: 100, turn: 0.5 },
  ],
  // The ice cream factory: the catalogue's kiosk (its cone turns in the catalogue; here it stands) and a seller.
  icecream: [
    { asset: "bldg-ice-cream-kiosk", t: 160, l: 88 },
    { asset: "life-ice-cream-seller", t: 118, l: 100, turn: 0.6 },
  ],
  // The juice works: the catalogue's watermill as its cider press, and an apple tree by it.
  juicer: [
    { asset: "bldg-watermill", t: 160, l: 86 },
    { asset: "scene-apple-tree", t: 112, l: 96, turn: 1.1 },
  ],
  // The goods chains' (2026-11-04), beside their own buildings and crops (`chainYard`, drawn from code): a farmer in
  // the beet, beehives by the flowers, the jam kitchen a thatched cottage with an apple tree, a chef at the chocolate
  // factory's door, and the catalogue's toy shop (a pinwheel on its roof) as the toy workshop.
  beetfield: [{ asset: "life-farmer", t: 120, l: 98, turn: 0.8 }],
  flowerfield: [{ asset: "scene-beehives", t: 192, l: 96, turn: 0.3, scale: 0.8 }],
  jamworks: [
    { asset: "bldg-thatched-cottage", t: 160, l: 86 },
    { asset: "scene-apple-tree", t: 114, l: 98, turn: 2.2 },
  ],
  chocworks: [{ asset: "life-chef", t: 120, l: 96, turn: 0.5 }],
  toyworks: [{ asset: "bldg-toy-shop", t: 160, l: 86 }],
  // Two rows of apple trees beyond the crates.
  orchard: [
    { asset: "scene-apple-tree", t: 112, l: 70, turn: 0 },
    { asset: "scene-apple-tree", t: 148, l: 72, turn: 1.3 },
    { asset: "scene-apple-tree", t: 184, l: 70, turn: 2.1 },
    { asset: "scene-apple-tree", t: 96, l: 100, turn: 0.7 },
    { asset: "scene-apple-tree", t: 132, l: 102, turn: 2.9 },
    { asset: "scene-apple-tree", t: 168, l: 100, turn: 1.8 },
  ],
};

/** A unit of grain lifted to or from a hopper is held about here (car-local y). */
const HOPPER_LOAD = HOPPER_HEAP + 2;

/** Gantry legs stand this far out on each side of the beam's middle. */
export const GANTRY_HALF = 70;
const JIB_ARM = 46;
/** Height of the hook's travel above the top of what it carries. */
const HOOK_DROP = 6;

/**
 * Where a depot's crane frame may stand along its rails (t, depot coordinates): the yard's length, or the piece's
 * without a yard. A wagon beyond them is reached for from their end.
 */
function craneRails(layout: DepotLayout): [number, number] {
  const pad = layout.pad;
  return pad ? [pad.t - pad.w / 2 + 10, pad.t + pad.w / 2 - 10] : [12, 204];
}

/** A crane frame's parts (load in place: it travels): a gantry's legs and beam, a jib's foot, mast and cap. */
type FramePart = "leg" | "beam" | "foot" | "mast" | "cap";
const FRAME_PARTS: readonly FramePart[] = ["leg", "beam", "foot", "mast", "cap"];
/** Each part's shape at a set size (scaled to a crane's: `framePieces`), t along x, l along z, centred. */
const FRAME_GEOMETRY: Record<FramePart, () => BufferGeometry> = {
  leg: () => new RoundedBoxGeometry(6, 72, 6, 1, 1.2),
  beam: () => new RoundedBoxGeometry(6, 5, GANTRY_HALF * 2 + 6, 1, 1.2),
  foot: () => new RoundedBoxGeometry(14, 6, 14, 1, 1.5),
  mast: () => new CylinderGeometry(2.8, 3.2, 60, 12),
  cap: () => new CylinderGeometry(4.2, 4.2, 3, 14),
};

/** A crane's frame as parts: where each stands across the depot (l) and up (y), and its scale up (sy) and across (sz). */
function framePieces(c: CraneSpec, base: number): { part: FramePart; l: number; y: number; sy: number; sz: number }[] {
  if (c.kind === "jib")
    return [
      { part: "foot", l: c.l, y: base + 3, sy: 1, sz: 1 },
      { part: "mast", l: c.l, y: (base + c.height + 4) / 2, sy: (c.height + 4 - base) / 60, sz: 1 },
      { part: "cap", l: c.l, y: c.height + 5, sy: 1, sz: 1 },
    ];
  // Gantry: two legs either side of the track and yard, and a beam across. (Spanning a depot's several tracks: longer,
  // `half`.)
  const half = c.half ?? GANTRY_HALF;
  return [
    { part: "leg", l: c.l - half, y: (c.height + 6) / 2, sy: (c.height + 6) / 72, sz: 1 },
    { part: "leg", l: c.l + half, y: (c.height + 6) / 2, sy: (c.height + 6) / 72, sz: 1 },
    { part: "beam", l: c.l, y: c.height + 6.5, sy: 1, sz: (half * 2 + 6) / (GANTRY_HALF * 2 + 6) },
  ];
}

/** Depot coordinates → world (y is passed through). */
/** Cranes' moving parts are drawn only this near the camera (mm): further off they're too small to see work. */
const CRANE_REACH = 8000;

/** A depot's frame: its piece's pose, and the height its track stands at (a level up on a raised square). */
type SitePose = Pose & { readonly y?: number };

/** A harbour derrick's mast top (depot coordinates). */
const JIB_MAST = { t: 199, l: 105, y: 62 } as const;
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

function toWorld(pose: SitePose, t: number, l: number, y: number, out: Vector3): Vector3 {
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
const STATION_TAP_Y = 45;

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

/** Rotation that turns a unit's length (x) along depot axis `axis`. */
function axisYaw(pose: Pose, axis: "t" | "l"): number {
  return axis === "t" ? -pose.heading : -pose.heading - Math.PI / 2;
}

interface CraneParts {
  /** Jib: turns about the mast; gantry: unused (the trolley moves). */
  arm: Group | null;
  trolley: Group;
  rope: Mesh;
  /** Hook position and arm angle kept between frames, so the crane stays where it last worked. */
  hook: Vector3;
  /** Where the hook was as its current leg began (the run along the train, or a move's empty reach to its source). */
  rest: Vector3;
  /** The current leg (car, run or move, which way, what), and its last phase: a new one starts from `rest`. */
  leg: number;
  legPhase: number;
  /** Its home: the hook hanging over the track under the crane, where it's stowed once no wagon is being worked. */
  home: Vector3;
  /** Going home: where the hook was as it set off, and the game time (s) it has been on its way; null when at home or working. */
  stowFrom: Vector3 | null;
  stowT: number;
}

/** A layout's pile kinds, in `CARGO_KINDS` order (made once a layout: asked for each depot every tick). */
const pileKinds = new WeakMap<DepotLayout["piles"], readonly CargoKind[]>();
function pileKindsOf(layout: DepotLayout): readonly CargoKind[] {
  let kinds = pileKinds.get(layout.piles);
  if (!kinds) pileKinds.set(layout.piles, (kinds = CARGO_KINDS.filter((k) => !!layout.piles[k])));
  return kinds;
}

interface Site {
  depot: DepotState;
  pose: SitePose;
  layout: DepotLayout;
  /** The piece's type it was drawn for (a town's station is drawn again when it changes: `syncStations`). */
  drawn: PieceTypeId;
  /** Its tile (`tileAt`, at its track's crane stop), whose static parts hold its own, and that stop's ground point. */
  tile: number;
  at: { x: number; z: number };
  crane: CraneParts;
  /** What turns while it works: a sawmill's saw, a mill's sails. */
  blade: Object3D | null;
  /** Where its blade turns and how big it is (mm across), for `AmbientEye.sees`. */
  bladeAt: { x: number; y: number; z: number; size: number } | null;
  /** Its little things that move while it works (pigs, an axe, a tub wagon: `industry-motes.ts`). */
  motes: MoteHandle[];
  /** This frame's crane move (scratch, reused), and whether there is one. */
  readonly move: CraneMove;
  moving: boolean;
  /** Its piles as last drawn (a signature of their counts), so a change is drawn only if it's in view. */
  piles: number;
  /** Picking owners for this depot's piles, made once. */
  readonly pileOwners: Record<CargoKind, CargoSlot>;
  /** How many tracks it was drawn for (depot tracks: its gantry spans them all). */
  tracks: number;
  /**
   * Where its crane's frame (a gantry's legs and beam, a jib's mast) stands along its rails now (t, depot coordinates):
   * it travels along a standing train to the wagon it works (load in place). Its home, `layout.crane.t`, at first.
   */
  frameT: number;
  /**
   * Its static parts in world space, merged per material, and its yard clocks: made the first time its tile is built,
   * then kept, so a tile built again (a neighbour picked up or put down) only merges them (`buildTile`).
   */
  statics?: { parts: Map<Material, BufferGeometry>; clocks: [number, ClockAt][] };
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

/** One kind of goods as drawn: its parts (instanced, a unit per instance), who each drawn unit belongs to, and the copy a crane or a hand carries. */
interface UnitMeshes {
  readonly parts: InstancedMesh[];
  /** (Null for a load on a barge's deck: a tap there is the boat's, `RiverBoatsView.boatAt`.) */
  readonly owners: (CargoSlot | null)[];
  readonly carried: Group;
  /** Units placed so far (`src`). */
  n: number;
  /**
   * Of those, the yards' piles: the first `piles` (placed first, by `placeAll`). What follows, the loads on wagons and
   * barges, is placed again alone when only trains moved (`placeLoads`), the piles kept.
   */
  piles: number;
  /** The piles drawn at the last cull (the first `pilesDrawn` instances), and the nearest of them in view (mm). */
  pilesDrawn: number;
  pilesNearest: number;
  /**
   * Every unit placed (`n` matrices), in view or not. What's drawn is in its parts' instance matrices (one buffer, shared
   * by its parts): all of these, or once `cullUnits` is called, those whose bounds meet the view or the sun's shadow
   * camera (on a late map, ~2000 units in 61 yards were 315k triangles in every frame, a few yards in view).
   */
  src: Float32Array;
  /** Drawn instance → unit placed (`cullUnits`), or null: drawn as placed. */
  drawn: Int32Array | null;
  /** Its parts' bounding radius about the unit's origin (mm), for `cullUnits`. */
  radius: number;
  /** Instances last sent to the GPU. */
  sent: number;
  /** Its parts' own geometry, and their far versions (`farUnitGeometry`: undefined till made, null if none). */
  near: BufferGeometry[];
  far: (BufferGeometry | null | undefined)[];
  /** Drawn in the far versions (every unit in view small enough: see `drawUnits`). */
  isFar: boolean;
}

/** Far versions of goods' geometry, by the real one (made once asked for: `farUnitGeometry`). */
const farUnits = new WeakMap<BufferGeometry, Promise<BufferGeometry | null>>();
/**
 * A goods part's far version (as `far-detail.ts`'s for static meshes: the same surface within `FAR_ERROR`, an index of
 * its own over the same vertices), made off the main thread the first time it's wanted. Null if it saves too little.
 */
function farUnitGeometry(near: BufferGeometry): Promise<BufferGeometry | null> {
  let made = farUnits.get(near);
  if (!made) {
    made = farIndexLater(near).then((index) => {
      if (!index) return null;
      const far = new BufferGeometry();
      for (const name of Object.keys(near.attributes)) far.setAttribute(name, near.getAttribute(name));
      far.setIndex(new BufferAttribute(near.getAttribute("position").count <= 65535 ? Uint16Array.from(index) : index, 1));
      if (!near.boundingSphere) near.computeBoundingSphere();
      far.boundingSphere = near.boundingSphere;
      far.boundingBox = near.boundingBox;
      return far;
    });
    farUnits.set(near, made);
  }
  return made;
}

/** One kind of goods (its parts) as drawn: one instance matrix buffer shared by its parts, and its bounding radius. */
function unitMeshes(parts: InstancedMesh[], carried: Group): UnitMeshes {
  let radius = 0;
  for (const p of parts) {
    if (!p.geometry.boundingSphere) p.geometry.computeBoundingSphere();
    const b = p.geometry.boundingSphere!;
    radius = Math.max(radius, b.center.length() + b.radius);
  }
  for (const p of parts.slice(1)) p.instanceMatrix = parts[0].instanceMatrix;
  return { parts, owners: [], carried, n: 0, piles: 0, pilesDrawn: 0, pilesNearest: Infinity, src: new Float32Array((parts[0]?.instanceMatrix.count ?? 0) * 16), drawn: null, radius, sent: -1, near: parts.map((p) => p.geometry), far: parts.map(() => undefined), isFar: false };
}
const _viewFrustum = new Frustum();
const _shadowFrustum = new Frustum();
const _vp = new Matrix4();
const ease = (x: number) => x * x * (3 - 2 * x);
/** The first part of a crane's move (0–1) in which its hook goes empty to the unit's source (it jumped there before). */
const REACH = 0.2;
/**
 * How long (game seconds) a crane takes to go home, from wherever its last leg left the hook, once no wagon is being
 * worked (QA 2026-11-16: a farm's jib left turned out over the track, its rope reaching to where a wagon had stood).
 */
const STOW_S = 1.2;

const _m = new Matrix4();
const _q = new Quaternion();
const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _s = new Vector3(1, 1, 1);
const _s2 = new Vector3(1, 1, 1);
const _up = new Vector3(0, 1, 0);
const _down = new Vector3(0, -1, 0);
const _plane = new Plane();

/**
 * Depots as toys: the static yards, sheds and cranes (batched), the moving crane parts, the piles, and the cargo
 * riding on every timber wagon. Updated every frame from the economy.
 */
export class DepotView {
  readonly group = new Group();
  private sites: Site[] = [];
  /** Each kind of goods' meshes (logs, plank bundles, sacks). */
  private units!: Record<CargoKind, UnitMeshes>;
  /** Heaps in hoppers (one per loaded hopper), by what they hold. */
  private heaps!: Record<HeapKind, UnitMeshes>;
  /** Every kind's meshes and the heaps, to loop over without allocating. */
  private allUnits: UnitMeshes[] = [];
  private static readonly MAX_UNITS = 2048;
  private static readonly START_UNITS = 32;
  /** A unit being carried by hand: one fewer is drawn at its source. */
  dragging: CargoSlot | null = null;
  /** Picking owners for wagon loads by car id, made once per car. */
  private readonly carOwners = new Map<number, CargoSlot>();
  private cargoMeshes: InstancedMesh[] = [];
  /** Made goods on barges' decks, drawn with the wagons' loads (`RiverBoatsView`): set once by the game. */
  boatLoads: BoatLoads | null = null;
  /** `boatLoads.loadsVersion` when the loads were last placed. */
  private boatLoadsSeen = -1;
  /** The game time (s) at the last `update`: what turns, turns by the game time gone since. */
  private simSeen = -1;
  /** The wagon loads as last drawn (a signature: cars, kinds, counts). */
  private wagonsSeen = -1;

  /** Every industry's motes, instanced across the map. */
  private readonly motes: IndustryMotes;

  /**
   * The player asks for less motion (`prefers-reduced-motion`): what loops while an industry works (the saw, sails,
   * wheels, motes) stands still. Cranes still carry goods (that's play, not decoration).
   *
   * Test hook: `window.__woodrailStillIndustries = true` set before the game starts (`stillIndustries` in
   * scripts/e2e/pin-clocks.mjs) holds them still the same way. Under software GL a frame takes about a second and the
   * sim gets 0.1 s of it, so the map's own forest works (and its axe draws every frame while in view) for hours of a
   * test's time: every `settled()` with it in view ran out its 60 s. e2e:life doesn't set it: it tests the motion.
   */
  calm =
    !!(globalThis as { __woodrailStillIndustries?: unknown }).__woodrailStillIndustries ||
    (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

  constructor(private readonly mats: Materials) {
    this.rebuildUnits();
    this.frames = this.makeFrames(16);
    this.motes = new IndustryMotes(mats);
    this.group.add(this.motes.group);
    if (typeof matchMedia === "function") matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", (e) => (this.calm = e.matches || !!(globalThis as { __woodrailStillIndustries?: unknown }).__woodrailStillIndustries));
  }

  /**
   * (Re)make the goods' and heaps' meshes from the parts loaded now: the modelled sacks, blocks, loads and heaps where
   * they're in, stand-ins where not. Call again once Game mode's parts arrive (`loadGameModels`), then `setWorld`.
   */
  rebuildUnits(): void {
    this.shape++;
    const mats = this.mats;
    for (const u of this.allUnits) {
      for (const m of u.parts) {
        this.group.remove(m);
        m.dispose();
      }
      if (u.carried.parent) this.group.remove(u.carried);
    }
    const log = new CylinderGeometry(LOG_RADIUS, LOG_RADIUS, LOG_LENGTH, 14).rotateZ(Math.PI / 2);
    const boards = mergeGeometries(
      [0, 1, 2].map((k) => nonIndexed(new RoundedBoxGeometry(BUNDLE_LENGTH, BUNDLE_HEIGHT / 3 - 0.3, BUNDLE_WIDTH, 1, 0.5).translate(0, -BUNDLE_HEIGHT / 3 + (k * BUNDLE_HEIGHT) / 3, 0))),
    )!;
    const strap = new BoxGeometry(2.4, BUNDLE_HEIGHT + 0.4, BUNDLE_WIDTH + 0.4);
    const logMat = mats.lacquer("#a8743f");
    const strapMat = mats.lacquer("#c8442f");
    // A sack (grain golden, flour white) with a tie at its neck; stand-ins until the models come.
    const sack = new RoundedBoxGeometry(SACK_LENGTH, SACK_HEIGHT, SACK_WIDTH, 2, 2.4);
    const tie = new CylinderGeometry(1.6, 2.2, 2.4, 10).rotateZ(Math.PI / 2).translate(SACK_LENGTH / 2 + 0.6, 0, 0);
    // Coal and ore: lumps in a little heap; iron: bars in a bundle (stand-ins until the models come).
    const lumps = (color: string): [BufferGeometry, Material][] => [[new RoundedBoxGeometry(SACK_LENGTH, STONE_HEIGHT, SACK_WIDTH, 2, 3.2), mats.lacquer(color)]];
    const bars = mergeGeometries([0, 1, 2].map((k) => nonIndexed(new RoundedBoxGeometry(SACK_LENGTH, STONE_HEIGHT / 2 - 0.3, SACK_WIDTH / 3 - 0.4, 1, 0.5).translate(0, -STONE_HEIGHT / 4, (k - 1) * (SACK_WIDTH / 3)))).concat([nonIndexed(new RoundedBoxGeometry(SACK_LENGTH * 0.9, STONE_HEIGHT / 2 - 0.3, SACK_WIDTH / 2, 1, 0.5).translate(0, STONE_HEIGHT / 4, 0))]))!;
    const looks: Record<Exclude<CargoKind, "stone">, [BufferGeometry, Material][]> & { stone?: [BufferGeometry, Material][] } = {
      coal: hasPart("load-coal") ? partPieces(mats, "load-coal").map(([g, m]) => [g.translate(0, -STONE_HEIGHT / 2, 0), m]) : lumps("#2a2b2e"),
      ore: hasPart("load-ore") ? partPieces(mats, "load-ore").map(([g, m]) => [g.translate(0, -STONE_HEIGHT / 2, 0), m]) : lumps("#9a4f2c"),
      furniture: hasPart("load-furniture") ? partPieces(mats, "load-furniture").map(([g, m]) => [g.translate(0, -CRATE_HEIGHT / 2, 0), m]) : [[sack, mats.lacquer("#a0612e")], [tie, strapMat]],
      tools: hasPart("load-tools") ? partPieces(mats, "load-tools").map(([g, m]) => [g.translate(0, -TOOLBOX_PITCH / 2, 0), m]) : [[sack, mats.lacquer("#8a5a2b")], [tie, mats.lacquer("#7d8a98")]],
      iron: hasPart("load-iron") ? partPieces(mats, "load-iron").map(([g, m]) => [g.translate(0, -7.5 / 2, 0), m]) : [[bars, mats.lacquer("#7d8a98")]],
      log: [[log, logMat]],
      planks: [
        [boards, mats.naturalWood],
        [strap, strapMat],
      ],
      grain: [
        [sack, mats.lacquer("#d9a441")],
        [tie, strapMat],
      ],
      flour: [
        [sack, mats.lacquer("#f1ebdd")],
        [tie, mats.lacquer("#2f6db5")],
      ],
      // The dairy chain and the orchard (stand-ins of turned and boxed shapes; no models yet): a churn with a blue lid,
      // a tray of three loaves, a crate of apples.
      milk: [
        [new CylinderGeometry(3.6, 4.2, CRATE_HEIGHT - 2, 14), mats.lacquer("#d8dadc")],
        [new CylinderGeometry(2.4, 2.4, 2, 12).translate(0, CRATE_HEIGHT / 2 - 1, 0), mats.lacquer("#2f6db5")],
      ],
      bread: [
        [new RoundedBoxGeometry(SACK_LENGTH, 3, SACK_WIDTH, 1, 0.8).translate(0, -CRATE_HEIGHT / 2 + 1.5, 0), mats.naturalWood],
        [mergeGeometries([-1, 0, 1].map((k) => nonIndexed(new RoundedBoxGeometry(SACK_LENGTH / 3 - 0.4, 5, SACK_WIDTH - 1.5, 2, 1.8).translate((k * SACK_LENGTH) / 3, 0.5, 0))))!, mats.lacquer("#c98a3e")],
      ],
      fruit: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 2.5, SACK_WIDTH, 1, 0.8).translate(0, -1.25, 0), mats.naturalWood],
        [new RoundedBoxGeometry(SACK_LENGTH - 2, 2.5, SACK_WIDTH - 2, 2, 1.2).translate(0, CRATE_HEIGHT / 2 - 1.5, 0), mats.lacquer("#c8442f")],
      ],
      // The next nodes' goods: a stack of red bricks;
      bricks: [[mergeGeometries([-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [0, 1].map((h) => nonIndexed(new RoundedBoxGeometry(SACK_LENGTH / 2 - 0.6, STONE_HEIGHT / 2 - 0.4, SACK_WIDTH / 2 - 0.4, 1, 0.4).translate((i * SACK_LENGTH) / 4, -STONE_HEIGHT / 4 + h * (STONE_HEIGHT / 2), (j * SACK_WIDTH) / 4))))))!, mats.lacquer("#b5532f")]],
      // a little red toy car (body, a sky-blue cabin, four black wheels: a car factory's), and a crate of fish on ice;
      autos: [
        [new RoundedBoxGeometry(AUTO_LENGTH, 4.6, AUTO_WIDTH, 1, 1.6).translate(0, -1.2, 0), mats.lacquer("#c8442f")],
        [new RoundedBoxGeometry(AUTO_LENGTH * 0.52, 3.8, AUTO_WIDTH - 1.6, 1, 1.4).translate(-1, 2.6, 0), mats.lacquer("#bfe0f2")],
        [mergeGeometries([-1, 1].flatMap((i) => [-1, 1].map((j) => nonIndexed(new CylinderGeometry(2.3, 2.3, 1.6, 10).rotateX(Math.PI / 2).translate(i * (AUTO_LENGTH / 2 - 4.5), -AUTO_HEIGHT / 2 + 2.3, j * (AUTO_WIDTH / 2 - 0.4))))))!, mats.lacquer("#2a2a2a")],
      ],
      fish: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 3, SACK_WIDTH, 1, 0.8).translate(0, -1.5, 0), mats.naturalWood],
        [new RoundedBoxGeometry(SACK_LENGTH - 2, 1.4, SACK_WIDTH - 2, 1, 0.6).translate(0, CRATE_HEIGHT / 2 - 3.2, 0), mats.lacquer("#e4f1f7")],
        [mergeGeometries([-1, 0, 1].map((i) => nonIndexed(new SphereGeometry(1, 10, 6).scale(5, 1.3, 1.9).translate(i * 0.8, CRATE_HEIGHT / 2 - 2, i * 2.4))))!, mats.lacquer("#7d93a6")],
      ],
      // Tank wagons' goods: a black drum of oil with a yellow band, and a blue drum of water with a white one;
      oil: [
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.6, SACK_WIDTH / 2 - 0.6, CRATE_HEIGHT - 0.6, 14), mats.lacquer("#2a2b2e")],
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.3, SACK_WIDTH / 2 - 0.3, 1.6, 14), mats.lacquer("#e6b52c")],
      ],
      water: [
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.6, SACK_WIDTH / 2 - 0.6, CRATE_HEIGHT - 0.6, 14), mats.lacquer("#3d86b8")],
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.3, SACK_WIDTH / 2 - 0.3, 1.6, 14), mats.lacquer("#f6f3ec")],
      ],
      // a sack of mail (pale canvas, a red tie), and a red crate of sorted post, letters on top;
      mail: [
        [sack, mats.lacquer("#e9e1cf")],
        [tie, strapMat],
      ],
      post: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 2, SACK_WIDTH, 1, 0.8).translate(0, -1, 0), mats.lacquer("#c8442f")],
        [mergeGeometries([-1, 0, 1].map((i) => nonIndexed(new RoundedBoxGeometry(SACK_LENGTH / 3 - 1, 1.2, SACK_WIDTH - 4, 1, 0.3).translate((i * SACK_LENGTH) / 3, CRATE_HEIGHT / 2 - 1.4 + Math.abs(i) * 0.3, 0))))!, mats.lacquer("#f6f3ec")],
      ],
      // a tub of ice cream (pink, a cream lid);
      icecream: [
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.4, SACK_WIDTH / 2 - 1.4, CRATE_HEIGHT - 2, 14).translate(0, -1, 0), mats.lacquer("#e98aa8")],
        [new CylinderGeometry(SACK_WIDTH / 2, SACK_WIDTH / 2, 2, 14).translate(0, CRATE_HEIGHT / 2 - 1, 0), mats.lacquer("#f6f3ec")],
      ],
      // a round cheese on a board; a crate of juice bottles (amber, green caps).
      cheese: [
        [new RoundedBoxGeometry(SACK_LENGTH, 2, SACK_WIDTH, 1, 0.6).translate(0, -CRATE_HEIGHT / 2 + 1, 0), mats.naturalWood],
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.3, SACK_WIDTH / 2 - 0.3, CRATE_HEIGHT - 3, 16).translate(0, 0.5, 0), mats.lacquer("#f1c446")],
        [new CylinderGeometry(SACK_WIDTH / 2 - 0.1, SACK_WIDTH / 2 - 0.1, 1.2, 16).translate(0, CRATE_HEIGHT / 2 - 2.2, 0), mats.lacquer("#c8442f")],
      ],
      juice: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 4, SACK_WIDTH, 1, 0.8).translate(0, -2, 0), mats.naturalWood],
        [mergeGeometries([-1, 0, 1].flatMap((i) => [-1, 1].map((j) => nonIndexed(new CylinderGeometry(1.5, 1.5, 5, 8).translate((i * SACK_LENGTH) / 3.4, 1.5, (j * SACK_WIDTH) / 4.5)))))!, mats.lacquer("#e6a52c")],
        [mergeGeometries([-1, 0, 1].flatMap((i) => [-1, 1].map((j) => nonIndexed(new CylinderGeometry(0.9, 0.9, 1.2, 8).translate((i * SACK_LENGTH) / 3.4, 4.4, (j * SACK_WIDTH) / 4.5)))))!, mats.lacquer("#3c8f4e")],
      ],
      // The goods chains' (2026-11-04): a white sack of sugar with a pink tie; a crate of red jam jars, gingham lids;
      sugar: [
        [sack, mats.lacquer("#f6f3ec")],
        [tie, mats.lacquer("#e98aa8")],
      ],
      jam: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 4, SACK_WIDTH, 1, 0.8).translate(0, -2, 0), mats.naturalWood],
        [mergeGeometries([-1, 0, 1].flatMap((i) => [-1, 1].map((j) => nonIndexed(new CylinderGeometry(2.1, 2.1, 4.6, 10).translate((i * SACK_LENGTH) / 3.4, 1.2, (j * SACK_WIDTH) / 4.5)))))!, mats.lacquer("#a3243b")],
        [mergeGeometries([-1, 0, 1].flatMap((i) => [-1, 1].map((j) => nonIndexed(new CylinderGeometry(2.4, 2.4, 1, 10).translate((i * SACK_LENGTH) / 3.4, 3.9, (j * SACK_WIDTH) / 4.5)))))!, mats.lacquer("#f6f3ec")],
      ],
      // a brown sack of cocoa beans; a box of chocolate bars in gold foil;
      cocoa: [
        [sack, mats.lacquer("#7a4a2a")],
        [tie, mats.naturalWood],
      ],
      chocolate: [
        [new RoundedBoxGeometry(SACK_LENGTH, 3, SACK_WIDTH, 1, 0.6).translate(0, -CRATE_HEIGHT / 2 + 1.5, 0), mats.lacquer("#e98aa8")],
        [mergeGeometries([0, 1].flatMap((h) => [-1, 1].map((j) => nonIndexed(new RoundedBoxGeometry(SACK_LENGTH - 2, 2.6, SACK_WIDTH / 2 - 0.8, 1, 0.5).translate(0, -1.2 + h * 2.8, (j * SACK_WIDTH) / 4)))))!, mats.lacquer("#5a3320")],
        [mergeGeometries([-1, 1].map((j) => nonIndexed(new RoundedBoxGeometry(4, 1.2, SACK_WIDTH / 2 - 0.4, 1, 0.3).translate(SACK_LENGTH / 2 - 4, 2.9, (j * SACK_WIDTH) / 4))))!, mats.lacquer("#e6b52c")],
      ],
      // a crate of flowers (red, yellow and pink heads on green); tins of paint (red, yellow, blue lids);
      flowers: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 4, SACK_WIDTH, 1, 0.8).translate(0, -2, 0), mats.naturalWood],
        [new RoundedBoxGeometry(SACK_LENGTH - 2, 2, SACK_WIDTH - 2, 1, 0.8).translate(0, 1.2, 0), mats.lacquer("#5fae3c")],
        ...(["#c8442f", "#e6b52c", "#d9559a"] as const).map((c, n): [BufferGeometry, Material] => [mergeGeometries([0, 1].map((j) => nonIndexed(new SphereGeometry(1.9, 8, 6).translate(((n - 1) * SACK_LENGTH) / 3.2 + (j ? 1.6 : -1.6), 3.2, (j ? 1 : -1) * (SACK_WIDTH / 4.2)))))!, mats.lacquer(c)]),
      ],
      paint: [
        [new RoundedBoxGeometry(SACK_LENGTH, 1.6, SACK_WIDTH, 1, 0.4).translate(0, -CRATE_HEIGHT / 2 + 0.8, 0), mats.naturalWood],
        [mergeGeometries([-1, 0, 1].map((i) => nonIndexed(new CylinderGeometry(3.2, 3.2, CRATE_HEIGHT - 3.4, 12).translate((i * SACK_LENGTH) / 3.3, -0.1, 0))))!, mats.lacquer("#cfd3d6")],
        ...(["#c8442f", "#e6b52c", "#2f6db5"] as const).map((c, i): [BufferGeometry, Material] => [new CylinderGeometry(3.3, 3.3, 1.2, 12).translate(((i - 1) * SACK_LENGTH) / 3.3, CRATE_HEIGHT / 2 - 1.5, 0), mats.lacquer(c)]),
      ],
      // a crate of glass: panes standing on edge in a beech crate, pale blue;
      glass: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 5, SACK_WIDTH, 1, 0.8).translate(0, -2.5, 0), mats.naturalWood],
        [mergeGeometries([-1, 0, 1].map((i) => nonIndexed(new BoxGeometry(SACK_LENGTH - 3, CRATE_HEIGHT - 1, 0.8).translate(0, 0.5, (i * SACK_WIDTH) / 4))))!, mats.lacquer("#bcdcea")],
      ],
      // a toy box: an open blue crate, a teddy (brown, a round head and ears) and a red ball in it.
      toys: [
        [new RoundedBoxGeometry(SACK_LENGTH, CRATE_HEIGHT - 4, SACK_WIDTH, 1, 0.8).translate(0, -2, 0), mats.lacquer("#2f6db5")],
        [mergeGeometries([nonIndexed(new SphereGeometry(3, 10, 8).translate(-2.5, 1.4, 0)), nonIndexed(new SphereGeometry(2.3, 10, 8).translate(-2.5, 4.6, 0)), ...[-1, 1].map((j) => nonIndexed(new SphereGeometry(0.9, 6, 5).translate(-2.5, 6.4, j * 1.7)))])!, mats.lacquer("#a0612e")],
        [new SphereGeometry(2.4, 10, 8).translate(4.2, 1.6, 0), mats.lacquer("#c8442f")],
      ],
    };
    // The modelled sack when it's loaded (its base at y 0: units are placed by their centre).
    if (hasPart("load-flour-sack")) looks.flour = partPieces(mats, "load-flour-sack").map(([g, m]) => [g.translate(0, -SACK_HEIGHT / 2, 0), m]);
    // Cut stone: grey blocks (the modelled block when it's loaded).
    looks.stone = hasPart("load-stone-block")
      ? partPieces(mats, "load-stone-block").map(([g, m]) => [g.translate(0, -STONE_HEIGHT / 2, 0), m])
      : [[new RoundedBoxGeometry(SACK_LENGTH, STONE_HEIGHT, SACK_WIDTH, 2, 1.6), mats.lacquer("#b9b4aa")]];
    // A hopper's load: one heap of its goods in its bin, sunk by how empty it is (`hopperLook`; its modelled coal is
    // hidden when the car is built, so an empty hopper shows its open bin).
    // (Sandbox never loads Game mode's parts: a plain mound of the goods' colour stands in, the modelled heap's shape.)
    const mound = new LatheGeometry(HEAP_PROFILE.map(([r, y]) => new Vector2(r, y)), 20).scale(29.5, 7, 12.5);
    const heapOf = (part: string, kind: HeapKind): [BufferGeometry, Material][] => {
      if (!hasPart(part)) return [[mound, mats.lacquer(HEAP_COLORS[kind])]];
      const pieces = partPieces(mats, part);
      return kind === "grain" ? pieces.map(([g]) => [g, mats.lacquer(HEAP_COLORS.grain)]) : pieces;
    };
    const heapUnit = (looksOf: [BufferGeometry, Material][]): UnitMeshes => {
      const parts = looksOf.map(([g, m]) => this.instanced(g, m));
      this.group.add(...parts);
      return unitMeshes(parts, new Group());
    };
    this.heaps = {
      grain: heapUnit(heapOf("load-grain-heap", "grain")),
      stone: heapUnit(heapOf("load-stone-heap", "stone")),
      coal: heapUnit(heapOf("load-coal-heap", "coal")),
      ore: heapUnit(heapOf("load-ore-heap", "ore")),
    };
    const units = {} as Record<CargoKind, UnitMeshes>;
    for (const kind of CARGO_KINDS) {
      const look = looks[kind]!;
      const parts = look.map(([g, m]) => this.instanced(g, m));
      this.group.add(...parts);
      // The unit on the crane hook (one of each kind, shown as needed).
      const carried = new Group().add(...look.map(([g, m]) => new Mesh(g, m)));
      carried.traverse((o) => (o.castShadow = true));
      carried.visible = false;
      this.group.add(carried);
      units[kind] = unitMeshes(parts, carried);
    }
    this.units = units;
    this.allUnits = [...CARGO_KINDS.map((k) => units[k]), ...HEAP_KINDS.map((k) => this.heaps[k])];
    this.cargoMeshes = this.allUnits.flatMap((u) => u.parts);
  }

  /**
   * The goods' and heaps' instanced meshes: wagons' loads ride in them with the piles (one buffer a kind), so they move
   * with the trains (the sun's shadow map draws them over the still casters kept: `ShadowSplit`).
   */
  get shadowMovers(): readonly Object3D[] {
    return this.cargoMeshes;
  }

  /** A crane frame part's paint. */
  private frameMat(part: FramePart): Material {
    return part === "foot" || part === "mast" ? this.mats.naturalWood : this.mats.lacquer(part === "cap" ? "#c8442f" : "#2f6db5");
  }

  /**
   * Where a yard's crane frame may travel along its rails (t, depot coordinates): the stretch of the yard round its home
   * that its legs, beam or mast pass clear of everything standing there (a shed's posts and roof, a building, an
   * upgrade's machine). Found from the yard's own static parts, once per kind of yard (and its upgrades), at the depot's
   * origin. A wagon beyond the rails is reached for from their end.
   */
  private railsOf(site: Site): readonly [number, number] {
    const { layout } = site;
    const c = layout.crane;
    const extras = this.extras?.(site.depot.role) ?? [];
    const key = `${site.depot.role}|${c.kind}|${c.t}|${c.l}|${c.half ?? GANTRY_HALF}|${!!layout.pad}|${extras.join(",")}`;
    const known = this.rails.get(key);
    if (known) return known;
    const parts: BufferGeometry[] = [];
    const at0 = { ...site, pose: { x: 0, z: 0, heading: 0 } } as Site;
    // (A school's building and clocks: not wanted here.)
    const sink = this.clockSink;
    this.clockSink = null;
    this.buildStatic(at0, { add: (_m, g) => void parts.push(g) }, true, "instanced", "none");
    this.clockSink = sink;
    const base = layout.pad ? PAD_H : 14;
    // What the frame sweeps, across (l) and up (y), and how wide it is along the rails.
    const half = c.half ?? GANTRY_HALF;
    const bands =
      c.kind === "jib"
        ? [{ l0: c.l - 7.5, l1: c.l + 7.5, y0: base + 0.5, y1: c.height + 7 }]
        : [
            { l0: c.l - half - 3.5, l1: c.l - half + 3.5, y0: base + 0.5, y1: c.height + 6 },
            { l0: c.l + half - 3.5, l1: c.l + half + 3.5, y0: base + 0.5, y1: c.height + 6 },
            { l0: c.l - half - 3.5, l1: c.l + half + 3.5, y0: c.height + 3.5, y1: c.height + 9.5 },
          ];
    // (Its half width along the rails, and a little room.)
    const reach = c.kind === "jib" ? 8 : 4;
    const [p0, p1] = craneRails(layout);
    let lo = p0;
    let hi = p1;
    const tri = [0, 0, 0];
    for (const g of parts) {
      const pos = g.getAttribute("position");
      const index = g.getIndex();
      const n = index ? index.count : pos.count;
      for (let k = 0; k + 2 < n; k += 3) {
        let t0 = Infinity;
        let t1 = -Infinity;
        let l0 = Infinity;
        let l1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (let j = 0; j < 3; j++) {
          tri[j] = index ? index.getX(k + j) : k + j;
          const x = pos.getX(tri[j]);
          const y = pos.getY(tri[j]);
          const z = pos.getZ(tri[j]);
          t0 = Math.min(t0, x);
          t1 = Math.max(t1, x);
          l0 = Math.min(l0, z);
          l1 = Math.max(l1, z);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        if (!bands.some((b) => l1 >= b.l0 && l0 <= b.l1 && y1 >= b.y0 && y0 <= b.y1)) continue;
        // In the frame's way along t0..t1: the rails stop short of it on the home side.
        if (t1 + reach <= c.t) lo = Math.max(lo, t1 + reach);
        else if (t0 - reach >= c.t) hi = Math.min(hi, t0 - reach);
        else {
          lo = c.t;
          hi = c.t;
        }
      }
      g.dispose();
    }
    const out: readonly [number, number] = [Math.min(lo, c.t), Math.max(hi, c.t)];
    this.rails.set(key, out);
    return out;
  }
  /** `railsOf`, by kind of yard. */
  private readonly rails = new Map<string, readonly [number, number]>();

  /**
   * The cranes' frames, one instanced mesh per part for every depot (a draw each, however many depots): room for `room`
   * of each part.
   */
  private makeFrames(room: number): Record<FramePart, InstancedMesh> {
    const out = {} as Record<FramePart, InstancedMesh>;
    for (const part of FRAME_PARTS) {
      const old = this.frames?.[part];
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        old.dispose();
      }
      const mesh = new InstancedMesh(FRAME_GEOMETRY[part](), this.frameMat(part), room);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      out[part] = mesh;
    }
    this.framesDirty = true;
    return out;
  }
  private frames: Record<FramePart, InstancedMesh>;
  /** A crane's frame moved, or the sites changed: `placeFrames` places them all again. */
  private framesDirty = true;

  /** Place every site's crane frame where it stands now (`Site.frameT`). Only once something moved (`framesDirty`). */
  private placeFrames(): void {
    if (!this.framesDirty) return;
    this.framesDirty = false;
    let n = 0;
    for (const site of this.sites) n += site.layout.crane.kind === "gantry" ? 2 : 1;
    if (n > this.frames.leg.instanceMatrix.count) this.frames = this.makeFrames(Math.max(n, this.frames.leg.instanceMatrix.count * 2));
    const counts: Record<FramePart, number> = { leg: 0, beam: 0, foot: 0, mast: 0, cap: 0 };
    for (const site of this.sites) {
      const { pose, layout } = site;
      _q.setFromAxisAngle(_up, -pose.heading);
      for (const f of framePieces(layout.crane, layout.pad ? PAD_H : 14)) {
        toWorld(pose, site.frameT, f.l, f.y, _v);
        _s2.set(1, f.sy, f.sz);
        this.frames[f.part].setMatrixAt(counts[f.part]++, _m.compose(_v, _q, _s2));
      }
    }
    for (const part of FRAME_PARTS) {
      const mesh = this.frames[part];
      mesh.count = counts[part];
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  private instanced(g: BufferGeometry, m: Material): InstancedMesh {
    // Room for a few to start with, grown as needed (`room`) up to MAX_UNITS: 58 kinds of goods and heaps with room
    // for 2048 each were 7 MB of instance matrices on the GPU, nearly all empty.
    const mesh = new InstancedMesh(g, m, DepotView.START_UNITS);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  /**
   * Extra machines in a kind of yard (Game mode's upgrades: part ids from `UPGRADE_SPOTS`). Null: none. Set it, then
   * `setWorld` to draw them.
   */
  extras: ((role: DepotRole) => readonly string[]) | null = null;

  /**
   * A catalogue building for a yard (Game mode: a school's schoolhouse, or the college or library it grew into with its
   * town), as baked parts in its own frame, drawn at `scale` (1 if none) so it fits the yard; null or none: a stand-in
   * is drawn. `depot` is the yard's (only `role` for the held piece's model). Set it, then `setWorld` to draw it.
   */
  /**
   * A catalogue model's parts by asset id (for `CATALOGUE_DRESSING`): null if there's none, undefined while it loads
   * (the caller redraws the yards once it has: `setWorld`).
   */
  catalogueModel: ((asset: string) => { parts: readonly { geometry: BufferGeometry; material: Material }[] } | null | undefined) | null = null;
  building: ((role: DepotRole, depot?: DepotState) => { parts: readonly { geometry: BufferGeometry; material: Material }[]; scale?: number; clock?: string } | null | undefined) | null = null;

  /**
   * The yards' clocks (a college's, a library's: a building with `clock`, its hands' key, drawn bare of them), by depot
   * id: their hands are drawn by `ClockView`. Kept as tiles are built again; `onClocks` is told when they change.
   */
  readonly yardClocks = new Map<number, ClockAt>();
  onClocks: (() => void) | null = null;
  /** The depots whose yard clocks each tile drew, by tile key. */
  private readonly clockDepots = new Map<number, number[]>();
  /** While a tile is built: where its yards' clocks go. */
  private clockSink: ((depotId: number, at: ClockAt) => void) | null = null;

  /** Each tile's static parts (yards, sheds, crane masts: batched), by `tileAt` key. */
  private readonly tiles = new Map<number, Group>();

  /** Rebuild for a world: one site per economy depot. */
  setWorld(economy: Economy, layout: Layout): void {
    for (const child of [...this.group.children]) {
      if (!child.userData.depotStatic && !child.userData.depotMoving) continue;
      this.group.remove(child);
      child.traverse((o) => {
        if (o instanceof Mesh) o.geometry.dispose();
      });
    }
    for (const site of this.sites) for (const g of site.statics?.parts.values() ?? []) g.dispose();
    for (const parts of this.models.values()) for (const g of parts.values()) g.dispose();
    this.models.clear();
    this.shape++;
    this.layout = layout;
    this.sites = [];
    this.tiles.clear();
    this.clockDepots.clear();
    if (this.yardClocks.size > 0) {
      this.yardClocks.clear();
      this.onClocks?.();
    }
    this.carOwners.clear();
    for (const depot of economy.allDepots()) {
      const site = this.makeSite(depot, economy, layout);
      if (site) this.sites.push(site);
    }
    const handles = this.motes.place(this.sites.map((s) => ({ role: s.depot.role, x: s.pose.x, y: s.pose.y ?? 0, z: s.pose.z, heading: s.pose.heading })));
    this.sites.forEach((s, k) => (s.motes = handles[k]));
    this.tracksSeen = economy.tracksVersion;
    this.tracksPieces = layout.piecesVersion;
    for (const key of new Set(this.sites.map((s) => s.tile))) this.buildTile(key);
  }

  /**
   * `setWorld`, but only for the sites that changed: a depot's piece picked up (lifted), put down, moved, retyped,
   * added or gone. Their crane parts are dropped or made, and only their tiles' static parts built again; the rest
   * stand as they are (QA 2026-11-04: picking a harvester up rebuilt every yard on the map, 8–19 ms). What a full
   * rebuild is for (`extras`, `building` changed) still needs `setWorld`.
   */
  syncSites(economy: Economy, layout: Layout): void {
    const tiles = new Set<number>();
    const kept = new Set<DepotState>();
    const live = new Set(economy.allDepots());
    this.sites = this.sites.filter((site) => {
      const piece = layout.getPiece(site.depot.pieceId);
      const same =
        live.has(site.depot) &&
        !!piece &&
        !layout.isLifted(site.depot.pieceId) &&
        piece.type === site.drawn &&
        piece.pose.x === site.pose.x &&
        piece.pose.z === site.pose.z &&
        piece.pose.heading === site.pose.heading &&
        piece.y === site.pose.y;
      if (same) {
        kept.add(site.depot);
        return true;
      }
      tiles.add(site.tile);
      this.dropSite(site);
      return false;
    });
    for (const depot of live) {
      if (kept.has(depot)) continue;
      const site = this.makeSite(depot, economy, layout);
      if (!site) continue;
      this.sites.push(site);
      tiles.add(site.tile);
    }
    if (tiles.size === 0) return;
    // (Everything placed afresh on the next update, as after `setWorld`.)
    this.shape++;
    this.layout = layout;
    this.carOwners.clear();
    const handles = this.motes.place(this.sites.map((s) => ({ role: s.depot.role, x: s.pose.x, y: s.pose.y ?? 0, z: s.pose.z, heading: s.pose.heading })));
    this.sites.forEach((s, k) => (s.motes = handles[k]));
    for (const key of tiles) this.buildTile(key);
  }

  /**
   * Draw again only the town stations whose piece changed type since they were drawn (`Layout.retype`: upgraded in
   * place to a big station's kit, or back by undo): each one's crane and piles, and the static parts of its tile. No
   * other site is touched. Cheap when nothing changed (a look at each depot's piece). True if any was drawn again.
   */
  syncStations(economy: Economy, layout: Layout): boolean {
    let changed = false;
    for (const depot of economy.allDepots()) {
      if (depot.role !== "town" || !economy.stationPieces.has(depot.pieceId)) continue;
      const piece = layout.getPiece(depot.pieceId);
      const k = this.sites.findIndex((s) => s.depot === depot);
      const was = k === -1 ? null : this.sites[k];
      if ((was?.drawn ?? null) === (piece && !layout.isLifted(depot.pieceId) ? piece.type : null)) continue;
      // (A station never drawn and still not drawable: nothing to do.)
      if (!was && (!piece || !siteLayout("town", piece.type, true))) continue;
      const tiles = new Set<number>();
      if (was) {
        tiles.add(was.tile);
        this.dropSite(was);
        this.sites.splice(k, 1);
      }
      const site = this.makeSite(depot, economy, layout);
      if (site) {
        tiles.add(site.tile);
        this.sites.push(site);
      }
      for (const key of tiles) this.buildTile(key);
      changed = true;
      this.shape++;
    }
    return changed;
  }

  /**
   * Draw again only the depots whose number of tracks changed since they were drawn (depot tracks: an upgrade, or its
   * undo or redo): each one's crane, and the static parts of its tile. Nothing is looked at unless the economy's tracks
   * or the layout's pieces changed. True if any was drawn again.
   */
  syncTracks(economy: Economy, layout: Layout): boolean {
    if (this.tracksSeen === economy.tracksVersion && this.tracksPieces === layout.piecesVersion) return false;
    this.tracksSeen = economy.tracksVersion;
    this.tracksPieces = layout.piecesVersion;
    let changed = false;
    for (let k = 0; k < this.sites.length; k++) {
      const was = this.sites[k];
      if (economy.trackCount(was.depot.id) === was.tracks) continue;
      const site = this.makeSite(was.depot, economy, layout);
      if (!site) continue;
      site.motes = was.motes;
      this.dropSite(was);
      this.sites[k] = site;
      for (const key of new Set([was.tile, site.tile])) this.buildTile(key);
      changed = true;
    }
    return changed;
  }
  private tracksSeen = -1;
  private tracksPieces = -1;

  /**
   * Depot `depotId`'s crane as drawn (for checks): the piece type it was drawn for, its mast or beam in the depot's
   * frame (t along the track, l across), and its trolley (the same object until that site is drawn again). Null if
   * this view doesn't draw that depot.
   */
  craneOf(depotId: number): { drawn: PieceTypeId; t: number; l: number; trolley: Object3D } | null {
    const site = this.sites.find((s) => s.depot.id === depotId);
    return site ? { drawn: site.drawn, t: site.layout.crane.t, l: site.layout.crane.l, trolley: site.crane.trolley } : null;
  }

  /** A site for `depot` (its crane's moving parts added to the group), or null if this view doesn't draw it. */
  private makeSite(depot: DepotState, economy: Economy, layout: Layout): Site | null {
    const piece = layout.getPiece(depot.pieceId);
    // A depot piece being carried shows its buildings in the hand instead (see `model`). A kit piece's depot (a
    // Sandbox loader or unloader, a halt) is drawn by its kit's model, its own crane working (KitView); a town's station
    // upgraded to a kit keeps its goods corner (`siteLayout`).
    if (!piece || layout.isLifted(depot.pieceId)) return null;
    const own = siteLayout(depot.role, piece.type, economy.stationPieces.has(depot.pieceId));
    if (!own) return null;
    const tracks = economy.trackCount(depot.id);
    const spec = spanLayout(own, tracks);
    const pose: SitePose = { ...piece.pose, y: piece.y };
    const at = toWorld(pose, spec.trackT, 0, 0, new Vector3());
    const site: Site = {
      depot,
      pose: pose,
      layout: spec,
      drawn: piece.type,
      tile: tileAt(at.x, at.z),
      at: { x: at.x, z: at.z },
      crane: this.buildCrane(pose, spec.crane),
      blade: null,
      bladeAt: null,
      motes: [],
      move: { kind: "log", toPile: false, carId: -1, phase: 0, run: -1 },
      frameT: spec.crane.t,
      moving: false,
      piles: -1,
      pileOwners: Object.fromEntries(CARGO_KINDS.map((k) => [k, { kind: "pile", depotId: depot.id, cargo: k }])) as Record<CargoKind, CargoSlot>,
      tracks,
    };
    if (depot.role === "sawmill") site.blade = this.buildBlade(pose);
    if (depot.role === "mill") site.blade = this.buildSails(pose);
    if (depot.role === "mine") site.blade = this.buildWheel(pose, "industry-mine-wheel", 112, 96, 66);
    if (depot.role === "power") site.blade = this.buildWheel(pose, "industry-power-wheel", 112, 72, 22);
    if (depot.role === "oilwell") site.blade = this.buildPumpjack(pose);
    if (depot.role === "harbour" && hasPart("industry-harbour-jib")) site.blade = this.buildJib(pose);
    if (site.blade) {
      site.blade.updateWorldMatrix(true, true);
      const box = new Box3().setFromObject(site.blade);
      const c = box.getCenter(new Vector3());
      const d = box.getSize(new Vector3());
      site.bladeAt = { x: c.x, y: c.y, z: c.z, size: Math.max(d.x, d.y, d.z) };
    }
    // The crane's moving parts are small: drawn only within `CRANE_REACH` of the camera.
    for (const o of [site.crane.arm, site.crane.trolley, site.crane.rope, site.blade]) {
      if (!o) continue;
      setCullBox(o, [site.at], 160);
      o.userData.maxDistance = CRANE_REACH;
    }
    // Park the hook over the track, under the crane: its home.
    toWorld(pose, spec.crane.t, 0, spec.crane.height - 14, site.crane.home);
    site.crane.hook.copy(site.crane.home);
    this.framesDirty = true;
    return site;
  }

  /** Take a site's moving parts out of the group (its statics go with its tile's rebuild). */
  private dropSite(site: Site): void {
    this.framesDirty = true;
    for (const g of site.statics?.parts.values() ?? []) g.dispose();
    site.statics = undefined;
    for (const o of [site.crane.arm, site.crane.trolley, site.crane.rope, site.blade]) {
      if (!o) continue;
      this.group.remove(o);
      o.traverse((m) => {
        if (m instanceof Mesh) m.geometry.dispose();
      });
    }
  }

  /** (Re)build one tile's static parts, batched, from the sites standing in it. */
  private buildTile(key: number): void {
    const old = this.tiles.get(key);
    if (old) {
      this.group.remove(old);
      old.traverse((o) => {
        if (o instanceof Mesh) o.geometry.dispose();
      });
      this.tiles.delete(key);
    }
    const sites = this.sites.filter((s) => s.tile === key);
    const hadClocks = this.clockDepots.get(key) ?? [];
    for (const id of hadClocks) this.yardClocks.delete(id);
    this.clockDepots.delete(key);
    if (sites.length === 0) {
      if (hadClocks.length > 0) this.onClocks?.();
      return;
    }
    // Static parts batched per tile (see `tiles.ts`), so those out of view are skipped. Each site's own are made once
    // (`Site.statics`) and merged here with the rest of the tile's.
    const clocks: number[] = [];
    const buckets = new Map<Material, BufferGeometry[]>();
    for (const site of sites) {
      const own = (site.statics ??= this.siteStatics(site));
      for (const [id, at] of own.clocks) {
        this.yardClocks.set(id, at);
        clocks.push(id);
      }
      for (const [m, g] of own.parts) {
        let list = buckets.get(m);
        if (!list) buckets.set(m, (list = []));
        list.push(g);
      }
    }
    this.clockDepots.set(key, clocks);
    if (clocks.length > 0 || hadClocks.length > 0) this.onClocks?.();
    const statics = new Group();
    statics.userData.depotStatic = true;
    for (const [m, list] of buckets) {
      const merged = list.length === 1 ? list[0].clone() : mergeGeometries(list);
      if (!merged) continue;
      const mesh = useFarDetail(new Mesh(compact(merged), m));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      statics.add(mesh);
    }
    // Yards reach about 250 mm from their track's middle.
    setCullBox(statics, sites.flatMap(({ at: p }) => [{ x: p.x - 260, z: p.z - 260 }, { x: p.x + 260, z: p.z + 260 }]), 160);
    // Only drawn, and picked by a ray (a tap opens a depot): positions kept, the rest freed once on the GPU.
    gpuOnly(statics, { pickable: true });
    this.group.add(statics);
    this.tiles.set(key, statics);
  }

  /** A site's static parts, made (`buildStatic`) and merged per material, and its yard clocks (see `Site.statics`). */
  private siteStatics(site: Site): NonNullable<Site["statics"]> {
    const b = new Batcher(this.mats.paint);
    const clocks: [number, ClockAt][] = [];
    this.clockSink = (id, at) => clocks.push([id, at]);
    this.buildStatic(site, b, true, "instanced", this.railsOf(site));
    this.clockSink = null;
    // (Kept to merge each time its tile is built again: compacted (quantised and welded) as the tile's meshes are then
    // too, so it's kept at about a quarter of the bytes, and a tile built again merges them without welding afresh.)
    const parts = b.merged();
    for (const g of parts.values()) compact(g);
    return { parts, clocks };
  }

  /**
   * A depot's yard and buildings in its piece's own frame (the piece at the origin, heading 0), as one group: shown
   * with the piece while it's held, and in the tray's picture. The caller disposes its geometry.
   */
  model(role: DepotRole): Group {
    // (Made once per kind and kept till the yards are all drawn again (`setWorld`: an upgrade, a school grown); each
    // call hands out copies, the caller's to dispose: picking an industry up made it afresh, 2-7 ms.)
    let parts = this.models.get(role);
    if (!parts) {
      const site = { depot: { role }, pose: { x: 0, z: 0, heading: 0 }, layout: DEPOT_LAYOUT[role] } as unknown as Site;
      const b = new Batcher(this.mats.paint);
      this.buildStatic(site, b);
      this.models.set(role, (parts = b.merged()));
    }
    const out = new Group();
    for (const [m, g] of parts) {
      const mesh = new Mesh(g.clone(), m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      out.add(mesh);
    }
    return out;
  }

  /** `model`'s parts per kind (see there). */
  private readonly models = new Map<DepotRole, Map<Material, BufferGeometry>>();

  /**
   * An industry's yard and buildings (its static parts only, no upgrades) for a piece at `pose`, each part handed to
   * `add` in world space: an old industry's ruin is drawn from them, all in one grey (see `RuinsView`).
   */
  staticParts(role: DepotRole, pose: SitePose, add: (m: Material, g: BufferGeometry) => void): void {
    const site = { depot: { role, sheds: 0 }, pose, layout: DEPOT_LAYOUT[role] } as unknown as Site;
    this.buildStatic(site, { add }, false, "machines");
  }

  /**
   * Static parts: yard pad, crane mast or gantry frame, and the sawmill's shed and saw table. Its motes (pigs, a tub
   * wagon) are "instanced" (only what stands still beside them is drawn here: `IndustryMotes` draws them), or drawn
   * here at rest: all of them, or an old industry's ruin's "machines" only.
   */
  private buildStatic(site: Site, b: Pick<Batcher, "add">, upgrades = true, motes: "instanced" | "baked" | "machines" = "baked", crane: "home" | "none" | readonly [number, number] = "home"): void {
    const { pose, layout } = site;
    const mats = this.mats;
    const place = (g: BufferGeometry, t: number, l: number, y: number) => {
      g.rotateY(-pose.heading);
      toWorld(pose, t, l, y, _v);
      return g.translate(_v.x, _v.y, _v.z);
    };
    // The yard: an industry's own ground and props, or the plain beech pad; then a pallet under each pile.
    const add = (m: Material, g: BufferGeometry, t: number, l: number, y: number) => b.add(m, place(g, t, l, y));
    if (layout.pad && !dressIndustry(site.depot.role, add, mats)) b.add(mats.blockWood, place(new RoundedBoxGeometry(layout.pad.w, PAD_H, layout.pad.d, 2, 1.5), layout.pad.t, layout.pad.l, PAD_H / 2));
    if (layout.pad && site.depot.role !== "school") {
      for (const kind of CARGO_KINDS) {
        const spot = layout.piles[kind];
        if (!spot) continue;
        const size = unitSize(kind);
        const len = size.x * (spot.rows ?? 1) + 0.6 * ((spot.rows ?? 1) - 1) + 3;
        const wide = spot.across * (size.z + 0.6) + 2.4;
        if (spot.axis === "t") pallet(add, mats, kind, spot.t, spot.l, len, wide);
        else pallet(add, mats, kind, spot.t, spot.l, wide, len);
      }
    }
    if (layout.pad) {
      moteStatics(site.depot.role, add, mats, motes !== "machines");
      if (motes !== "instanced") bakeMotes(site.depot.role, add, mats, motes !== "machines");
    }
    const c = layout.crane;
    const base = layout.pad ? PAD_H : 14;
    // The crane (load in place: it travels along its rails to the wagon it works). A yard on the map has its rails
    // here and its frame drawn apart, where it stands now (`placeFrames`); a picture of the yard (the tray's, a held
    // piece's, a ruin's) has the frame at home, here. ("none": neither, to find where the rails may run: `railsOf`.)
    if (Array.isArray(crane)) {
      const [r0, r1] = crane as readonly [number, number];
      for (const l of c.kind === "jib" ? [c.l] : [c.l - (c.half ?? GANTRY_HALF), c.l + (c.half ?? GANTRY_HALF)]) {
        // (On the yard's pad where it stands on it, else on the ground.)
        const onPad = !!layout.pad && Math.abs(l - layout.pad.l) <= layout.pad.d / 2 + 4;
        if (r1 - r0 > 1) b.add(mats.lacquer("#5a5d63"), place(new BoxGeometry(r1 - r0 + 8, 1.4, c.kind === "jib" ? 10 : 7), (r0 + r1) / 2, l, (onPad ? base : 0) + 0.7));
      }
    } else if (crane === "home") {
      for (const f of framePieces(c, base)) b.add(this.frameMat(f.part), place(FRAME_GEOMETRY[f.part]().scale(1, f.sy, f.sz), c.t, f.l, f.y));
    }
    for (const id of (upgrades && this.extras?.(site.depot.role)) || []) {
      const spot = UPGRADE_SPOTS[id];
      if (spot && hasPart(id)) addPart(b, mats, id, (g) => place(spot.turn ? g.rotateY(spot.turn) : g, spot.t, spot.l, PAD_H));
      else if (spot && CODE_MACHINES[id]) CODE_MACHINES[id]((m, g, t, l, y) => add(m, g, t, l, PAD_H + y), mats, spot.t, spot.l);
    }
    // A harbour's dock sheds along its quay (Asset Gen's shed, or a stand-in).
    for (let k = 0; k < (site.depot.role === "harbour" ? site.depot.sheds : 0); k++) {
      const t = 55 + k * 50;
      if (hasPart("industry-dock-shed")) addPart(b, mats, "industry-dock-shed", (g) => place(g, t, 100, PAD_H), { roof: "#7a5a3a", doors: "#2f6fb0" });
      else {
        b.add(mats.blockWood, place(new RoundedBoxGeometry(30, 18, 20, 2, 2), t, 100, PAD_H + 9));
        b.add(mats.lacquer("#7a5a3a"), place(new RoundedBoxGeometry(34, 3, 24, 1, 1.2), t, 100, PAD_H + 19));
      }
    }
    if (site.depot.role === "school") {
      // The school's building (the catalogue's model, when the game has it built: a schoolhouse, or the college or
      // library it grew into), its front to the track, at the yard's far end; else a stand-in.
      const house = this.building?.("school", site.depot.id === undefined ? undefined : site.depot);
      if (house) {
        const k = house.scale ?? 1;
        for (const p of house.parts) b.add(p.material, place(p.geometry.clone().scale(k, k, k).rotateY(Math.PI / 2), 150, 80, PAD_H));
        // Its clock's hands, drawn apart (the model is bare of them), where the model stands.
        if (house.clock && this.clockSink && site.depot.id !== undefined) {
          toWorld(pose, 150, 80, PAD_H, _v);
          const matrix = new Matrix4().makeRotationY(-pose.heading + Math.PI / 2).scale(new Vector3(k, k, k)).setPosition(_v);
          this.clockSink(site.depot.id, { key: house.clock, matrix });
        }
        return;
      }
      b.add(mats.lacquer("#e6b52c"), place(new RoundedBoxGeometry(70, 34, 40, 2, 3), 150, 84, PAD_H + 17));
      for (const side of [-1, 1]) {
        const slope = new RoundedBoxGeometry(76, 4, 26, 1, 1.5);
        slope.translate(0, 0, (side * 22) / 2);
        slope.rotateX(side * 0.45);
        b.add(mats.lacquer("#c8442f"), place(slope, 150, 84, PAD_H + 40));
      }
      b.add(mats.blockWood, place(new RoundedBoxGeometry(12, 14, 12, 1, 1.5), 150, 84, PAD_H + 52));
      b.add(mats.lacquer("#2f6db5"), place(new RoundedBoxGeometry(14, 22, 3, 1, 1), 150, 63.5, PAD_H + 11));
      return;
    }
    // Tank wagons' wells: their own code-built yards (a pumpjack and a tank; a pump house and a water tower).
    if (site.depot.role === "oilwell" || site.depot.role === "waterpump") {
      this.foodStandIns(site.depot.role, place, b);
      return;
    }
    // The goods chains' own buildings and crops, drawn from code (no catalogue model is one), beside their dressing.
    const chain = this.chainYard(site.depot.role, place, b);
    // Fixed yard equipment stands beyond the loading pallets with either the model or its stand-in.
    if (site.depot.role === "dairy") {
      const churn = [[0, 0], [5.8, 0], [6.2, 2], [6.2, 12], [3.8, 15], [3.8, 17], [4.5, 17.5], [4.5, 19], [0, 19]];
      for (const t of [126, 141]) {
        b.add(mats.nickel, place(new LatheGeometry(churn.map(([r, y]) => new Vector2(r, y)), 16), t, 54, PAD_H));
        b.add(mats.lacquer("#31587d"), place(new CylinderGeometry(6.4, 6.4, 2.6, 16), t, 54, PAD_H + 8));
      }
    } else if (site.depot.role === "bakery") {
      const brick = mats.lacquer("#a8583e");
      b.add(brick, place(new RoundedBoxGeometry(15, 42, 14, 1, 1), 186, 100, PAD_H + 21));
      b.add(brick, place(new RoundedBoxGeometry(18, 4, 17, 1, 0.7), 186, 100, PAD_H + 42));
      b.add(mats.coal, place(new BoxGeometry(10, 0.6, 9), 186, 100, PAD_H + 44));
    } else if (site.depot.role === "juicer") {
      b.add(mats.lacquer("#9c583a"), place(new CylinderGeometry(8, 7, 11, 16), 119, 52, PAD_H + 6));
      for (const t of [109, 129]) b.add(mats.naturalWood, place(new BoxGeometry(3, 23, 4), t, 52, PAD_H + 12));
      b.add(mats.naturalWood, place(new BoxGeometry(24, 4, 6), 119, 52, PAD_H + 23));
      b.add(mats.magnet, place(new CylinderGeometry(1.8, 1.8, 18, 12), 119, 52, PAD_H + 21));
      b.add(mats.lacquer("#a44333"), place(new BoxGeometry(14, 2.8, 3), 119, 52, PAD_H + 30));
    }
    const dressing = CATALOGUE_DRESSING[site.depot.role];
    if (dressing) {
      // The catalogue's models once they're all loaded (one of them missing: the stand-ins, drawn whole).
      const models = dressing.map((d) => this.catalogueModel?.(d.asset));
      if (models.every((m) => !!m)) {
        dressing.forEach((d, i) => {
          const k = d.scale ?? 1;
          for (const p of models[i]!.parts) b.add(p.material, place(p.geometry.clone().scale(k, k, k).rotateY(d.turn ?? Math.PI / 2), d.t, d.l, PAD_H));
        });
        return;
      }
      this.foodStandIns(site.depot.role, place, b);
      return;
    }
    if (chain) return;
    const model = INDUSTRY_MODELS[site.depot.role];
    if (model && hasPart(model.part)) {
      // The industry's buildings, modelled in Blender in this depot frame (tools/blender/dressing.py, "Industries").
      addPart(b, mats, model.part, (g) => g.rotateY(-pose.heading).translate(pose.x, pose.y ?? 0, pose.z), model.slots);
      // (The harbour's derrick's jib is a moving part of its own: `buildJib`, swung in `update`.)
      return;
    }
    // Stand-ins drawn from code (unit tests, where the models aren't loaded).
    if (site.depot.role === "sawmill") {
      // The saw shed: an open-sided shed over the track and the saw table at the socket end of the yard, so the
      // track runs through it while the gantry and piles stay in the open where you can watch them.
      const near = -SIDE - 8;
      const far = 104;
      const shedL = (near + far) / 2;
      // Each post stops under the sloping roof (ridge 84 mm up, falling 0.33 per mm out from it).
      for (const t of [16, 74]) {
        for (const l of [near, far]) {
          const h = 84 - Math.abs(l - shedL) * Math.tan(0.32) - 2;
          b.add(mats.lacquer("#f0ebe0"), place(new CylinderGeometry(2.4, 2.4, h, 10), t, l, h / 2));
        }
      }
      const span = far - near + 14;
      // Gable roof, ridge along the track.
      for (const side of [-1, 1]) {
        const slope = new RoundedBoxGeometry(70, 3.5, span / 2 + 4, 1, 1.2);
        slope.translate(0, 0, (side * (span / 2 + 4)) / 2);
        slope.rotateX(side * 0.32);
        b.add(mats.lacquer("#c8442f"), place(slope, 45, shedL, 84));
      }
      // Saw table at the socket end of the yard.
      b.add(mats.naturalWood, place(new RoundedBoxGeometry(44, 14, 26, 2, 2), 44, 74, PAD_H + 7));
    }
    if (site.depot.role === "workshop") {
      // The workshop: a long beech shed with a blue roof and big red doors, at the far end of the yard.
      b.add(mats.blockWood, place(new RoundedBoxGeometry(84, 40, 54, 2, 3), 156, 84, PAD_H + 20));
      for (const side of [-1, 1]) {
        const slope = new RoundedBoxGeometry(92, 4, 34, 1, 1.5);
        slope.translate(0, 0, (side * 30) / 2);
        slope.rotateX(side * 0.42);
        b.add(mats.lacquer("#2f6db5"), place(slope, 156, 84, PAD_H + 46));
      }
      // Doors on the track side, and a printed sky-blue window either side of them.
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(30, 28, 3, 1, 1), 156, 56, PAD_H + 14));
      for (const t of [126, 186]) b.add(mats.lacquer("#bfe0f2"), place(new RoundedBoxGeometry(14, 10, 2, 1, 0.8), t, 56.5, PAD_H + 26));
    }
    if (site.depot.role === "farm") {
      // A round silo with a red cap, and a little barn, at the far end of the yard.
      b.add(mats.lacquer("#f0ebe0"), place(new CylinderGeometry(13, 13, 56, 18), 184, 66, PAD_H + 28));
      b.add(mats.lacquer("#c8442f"), place(new CylinderGeometry(4, 14, 10, 18), 184, 66, PAD_H + 61));
      b.add(mats.blockWood, place(new RoundedBoxGeometry(36, 26, 30, 2, 2.5), 176, 98, PAD_H + 13));
      for (const side of [-1, 1]) {
        const slope = new RoundedBoxGeometry(40, 3.5, 20, 1, 1.2);
        slope.translate(0, 0, (side * 18) / 2);
        slope.rotateX(side * 0.5);
        b.add(mats.lacquer("#c8442f"), place(slope, 176, 98, PAD_H + 30));
      }
    }
    if (site.depot.role === "mill") {
      // A windmill: a beech tower with a blue cap (its sails turn while it grinds; see `buildSails`).
      b.add(mats.blockWood, place(new CylinderGeometry(13, 17, 62, 16), 34, 92, PAD_H + 31));
      b.add(mats.lacquer("#2f6db5"), place(new ConeGeometry(16, 16, 16), 34, 92, PAD_H + 70));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(10, 14, 2, 1, 0.8), 34, 74.5, PAD_H + 7));
    }
    if (site.depot.role === "warehouse") {
      // A brown goods shed with a red roof and a loading dock toward the track, at the far end of the yard.
      b.add(mats.lacquer("#7a4a2a"), place(new RoundedBoxGeometry(90, 38, 40, 2, 3), 154, 92, PAD_H + 19));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(95, 5, 45, 1, 2), 154, 92, PAD_H + 40));
      b.add(mats.naturalWood, place(new RoundedBoxGeometry(100, 12, 18, 1, 1.2), 154, 62, PAD_H + 6));
    }
    if (site.depot.role === "quarry") {
      // A rock face of grey blocks stepping up at the far side of the yard.
      for (const [t, l, w, h] of [[140, 104, 40, 30], [178, 104, 36, 46], [160, 96, 30, 16]] as const) b.add(mats.lacquer("#a9a49a"), place(new RoundedBoxGeometry(w, h, 18, 2, 3), t, l, PAD_H + h / 2));
    }
    if (site.depot.role === "mine") {
      // A winding tower (two posts and a wheel) over the shaft, and an engine house with a chimney.
      for (const l of [86, 106]) b.add(mats.lacquer("#5a4a3a"), place(new RoundedBoxGeometry(4, 70, 4, 1, 1), 172, l, PAD_H + 35));
      b.add(mats.lacquer("#c8442f"), place(new CylinderGeometry(12, 12, 3, 20).rotateX(Math.PI / 2), 172, 96, PAD_H + 70));
      b.add(mats.blockWood, place(new RoundedBoxGeometry(34, 26, 26, 2, 2.5), 136, 98, PAD_H + 13));
      b.add(mats.lacquer("#8a4b3a"), place(new CylinderGeometry(3.5, 4, 30, 10), 128, 104, PAD_H + 41));
    }
    if (site.depot.role === "foundry") {
      // A brick furnace with a tall chimney and a casting shed.
      b.add(mats.lacquer("#9a4f3a"), place(new RoundedBoxGeometry(36, 34, 30, 2, 3), 160, 96, PAD_H + 17));
      b.add(mats.lacquer("#7a3f30"), place(new CylinderGeometry(4.5, 5.5, 60, 12), 172, 104, PAD_H + 50));
      b.add(mats.lacquer("#ffb347"), place(new RoundedBoxGeometry(10, 8, 2, 1, 0.8), 160, 80.5, PAD_H + 10));
      b.add(mats.blockWood, place(new RoundedBoxGeometry(40, 24, 26, 2, 2.5), 116, 100, PAD_H + 12));
    }
    if (site.depot.role === "carpenter") {
      // A workshop shed with a red roof, a bench out front.
      b.add(mats.blockWood, place(new RoundedBoxGeometry(60, 30, 30, 2, 3), 160, 96, PAD_H + 15));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(66, 4, 36, 1, 1.5), 160, 96, PAD_H + 32));
      b.add(mats.naturalWood, place(new RoundedBoxGeometry(24, 10, 10, 1, 1), 124, 76, PAD_H + 5));
    }
    if (site.depot.role === "smithy") {
      // A stone forge with a chimney and a glowing hearth; an anvil.
      b.add(mats.lacquer("#8f8a80"), place(new RoundedBoxGeometry(40, 28, 30, 2, 3), 160, 96, PAD_H + 14));
      b.add(mats.lacquer("#5a524a"), place(new CylinderGeometry(4, 5, 34, 10), 174, 104, PAD_H + 40));
      b.add(mats.lacquer("#ffb347"), place(new RoundedBoxGeometry(12, 8, 2, 1, 0.8), 156, 80.5, PAD_H + 9));
      b.add(mats.lacquer("#3a3a3e"), place(new RoundedBoxGeometry(12, 8, 6, 1, 1), 124, 80, PAD_H + 4));
    }
    if (site.depot.role === "harbour") {
      // Timber quay edging along the water side, a few bollards, and a little harbour office at the far end.
      b.add(mats.naturalWood, place(new RoundedBoxGeometry(196, 6, 8, 1, 1.5), 108, 112, PAD_H - 1));
      for (const t of [30, 80, 130, 180]) b.add(mats.lacquer("#3a3a3e"), place(new CylinderGeometry(2.5, 3, 7, 10), t, 110, PAD_H + 3.5));
      b.add(mats.lacquer("#e9e1cf"), place(new RoundedBoxGeometry(26, 24, 22, 2, 2.5), 184, 92, PAD_H + 12));
      b.add(mats.lacquer("#2f6fb0"), place(new RoundedBoxGeometry(30, 4, 26, 1, 1.5), 184, 92, PAD_H + 26));
    }
    if (site.depot.role === "mast") {
      // A tall red mooring mast on a beech foot, a little waiting room by the platform.
      b.add(mats.naturalWood, place(new CylinderGeometry(16, 18, 6, 20), MAST.t, MAST.l, PAD_H + 3));
      b.add(mats.lacquer("#c8442f"), place(new CylinderGeometry(3.5, 5, MAST_HEIGHT, 12), MAST.t, MAST.l, PAD_H + MAST_HEIGHT / 2));
      b.add(mats.lacquer("#e6b52c"), place(new CylinderGeometry(7, 7, 5, 16), MAST.t, MAST.l, PAD_H + MAST_HEIGHT));
      b.add(mats.lacquer("#f0ebe0"), place(new RoundedBoxGeometry(44, 20, 26, 2, 2.5), 80, 88, PAD_H + 10));
      b.add(mats.lacquer("#3f8f4a"), place(new RoundedBoxGeometry(50, 4, 32, 1, 1.5), 80, 88, PAD_H + 22));
    }
    if (site.depot.role === "airport") {
      // A white terminal with a blue roof by the platform, and a windsock on its pole.
      b.add(mats.lacquer("#f0ebe0"), place(new RoundedBoxGeometry(70, 22, 30, 2, 2.5), 100, 90, PAD_H + 11));
      b.add(mats.lacquer("#2f6db5"), place(new RoundedBoxGeometry(76, 4, 36, 1, 1.5), 100, 90, PAD_H + 24));
      b.add(mats.lacquer("#8d8f93"), place(new CylinderGeometry(1.2, 1.2, 40, 8), 30, 104, PAD_H + 20));
      b.add(mats.lacquer("#e07a2e"), place(new ConeGeometry(4, 16, 10).rotateZ(Math.PI / 2), 38, 104, PAD_H + 38));
    }
    if (site.depot.role === "power") {
      // A brick turbine hall with two tall chimneys.
      b.add(mats.lacquer("#9a4f3a"), place(new RoundedBoxGeometry(70, 40, 34, 2, 3), 150, 94, PAD_H + 20));
      for (const t of [130, 170]) b.add(mats.lacquer("#7a3f30"), place(new CylinderGeometry(4.5, 5.5, 70, 12), t, 108, PAD_H + 35));
    }
    if (site.depot.role === "forest") {
      // A small beech hut with a green roof at the far end of the yard.
      b.add(mats.blockWood, place(new RoundedBoxGeometry(30, 26, 24, 2, 2.5), 186, 96, PAD_H + 13));
      b.add(mats.lacquer("#3c8f4e"), place(new RoundedBoxGeometry(36, 4, 30, 1, 1.5), 186, 96, PAD_H + 28));
    }
  }

  /**
   * The goods chains' yards (2026-11-04), drawn from code in the toy style (lacquered blocks, turned shapes): rows of
   * sugar beet (purple-pink roots, leafy tops) and a little boiling shed; rows of flowers in five paints; a chocolate
   * factory (a brown hall, its roof a bar of chocolate, a pink awning); a dye works (a shed and three vats of red,
   * yellow and blue); the toy workshop's alphabet blocks and a rocking horse by the toy shop. Static: nothing moves, so
   * they cost nothing once batched. True if `role` is one of them.
   */
  private chainYard(role: DepotRole, place: (g: BufferGeometry, t: number, l: number, y: number) => BufferGeometry, b: Pick<Batcher, "add">): boolean {
    const mats = this.mats;
    if (role === "beetfield" || role === "flowerfield") {
      // Rows of crop along the yard's back, soil strips under them.
      const rows = [76, 88, 100, 112];
      // (From t 92, past the goods' pallets by the jib, to t 172, short of the shed or the hives at the far end.)
      for (const l of rows) b.add(mats.lacquer("#6b4a2e"), place(new RoundedBoxGeometry(80, 2, 8, 1, 0.8), 132, l, PAD_H + 1));
      if (role === "beetfield") {
        for (const [r, l] of rows.entries()) {
          for (let i = 0; i < 5; i++) {
            const t = 98 + i * 16 + (r % 2) * 4;
            // A round root half out of the soil, three broad leaves fanning up from it.
            b.add(mats.lacquer("#b0306a"), place(new SphereGeometry(3.4, 9, 7), t, l, PAD_H + 3.4));
            for (let k = 0; k < 3; k++) b.add(mats.lacquer("#5fae3c"), place(new SphereGeometry(1, 6, 5).scale(1.1, 3.6, 2.2).translate(0, 3.2, 0).rotateX(0.5).rotateY((k * Math.PI * 2) / 3 + i), t, l, PAD_H + 6));
          }
        }
        // A white boiling shed with a blue roof and a chimney, at the far end.
        b.add(mats.lacquer("#f6f3ec"), place(new RoundedBoxGeometry(30, 22, 26, 2, 2.5), 192, 94, PAD_H + 11));
        b.add(mats.lacquer("#2f6db5"), place(new RoundedBoxGeometry(34, 4, 30, 1, 1.5), 192, 94, PAD_H + 24));
        b.add(mats.lacquer("#9a4f3a"), place(new CylinderGeometry(2.6, 3, 14, 10), 200, 102, PAD_H + 32));
        return true;
      }
      const paints = ["#c8442f", "#e6b52c", "#d9559a", "#7b4fa0", "#f6f3ec"];
      for (const [r, l] of rows.entries()) {
        const head = paints[r % paints.length];
        for (let i = 0; i < 7; i++) {
          const t = 98 + i * 11 + (r % 2) * 3;
          b.add(mats.lacquer("#3c8f4e"), place(new CylinderGeometry(0.6, 0.6, 7, 5), t, l, PAD_H + 4.5));
          b.add(mats.lacquer(i % 4 === 3 ? paints[(r + 2) % paints.length] : head), place(new SphereGeometry(2.3, 8, 6), t, l, PAD_H + 8.5));
        }
      }
      return true;
    }
    if (role === "chocworks") {
      // A brown hall, its roof a bar of chocolate (eight squares), a pink awning and a cream chimney.
      b.add(mats.lacquer("#8a5a3b"), place(new RoundedBoxGeometry(58, 30, 38, 2, 3), 160, 88, PAD_H + 15));
      for (let i = 0; i < 4; i++) for (const dl of [-9, 9]) b.add(mats.lacquer("#5a3320"), place(new RoundedBoxGeometry(14, 4, 17, 1, 1.5), 139 + i * 14, 88 + dl, PAD_H + 32));
      b.add(mats.lacquer("#e98aa8"), place(new RoundedBoxGeometry(40, 2, 9, 1, 0.8).rotateX(-0.35), 160, 66, PAD_H + 22));
      b.add(mats.lacquer("#efd9a7"), place(new CylinderGeometry(3.5, 4, 22, 10), 182, 100, PAD_H + 44));
      return true;
    }
    if (role === "dyeworks") {
      // A cream shed with a purple roof, and three round vats of red, yellow and blue before it.
      // (The shed at the far end, the vats well before it: seen from the track's side, its roof would hide them.)
      b.add(mats.lacquer("#efd9a7"), place(new RoundedBoxGeometry(40, 28, 34, 2, 3), 186, 94, PAD_H + 14));
      b.add(mats.lacquer("#7b4fa0"), place(new RoundedBoxGeometry(46, 5, 40, 1, 2), 186, 94, PAD_H + 31));
      for (const [i, c] of ["#c8442f", "#e6b52c", "#2f6db5"].entries()) {
        const t = 100 + i * 18;
        b.add(mats.naturalWood, place(new CylinderGeometry(7, 7.5, 12, 14), t, 96, PAD_H + 6));
        b.add(mats.lacquer(c), place(new CylinderGeometry(6.2, 6.2, 1, 14), t, 96, PAD_H + 12.2));
      }
      return true;
    }
    if (role === "glassworks") {
      // A brick furnace house with a tall cone and a glow at its mouth, and a sand pit by the yard's end.
      b.add(mats.lacquer("#b5532f"), place(new RoundedBoxGeometry(44, 26, 36, 2, 3), 184, 94, PAD_H + 13));
      b.add(mats.lacquer("#8a3a22"), place(new CylinderGeometry(6, 13, 34, 14), 184, 94, PAD_H + 43));
      b.add(mats.lacquer("#e6b52c"), place(new RoundedBoxGeometry(12, 8, 2, 1, 0.8), 162, 94, PAD_H + 9));
      b.add(mats.naturalWood, place(new RoundedBoxGeometry(34, 4, 26, 1, 1.5), 122, 98, PAD_H + 2));
      b.add(mats.lacquer("#e8d39a"), place(new SphereGeometry(13, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.2, 0.5, 0.9), 122, 98, PAD_H + 4));
      return true;
    }
    if (role === "toyworks") {
      // Alphabet blocks stacked by the shop, and a red rocking horse.
      for (const [i, [t, l, h, c]] of ([[116, 100, 0, "#c8442f"], [128, 100, 0, "#2f6db5"], [122, 100, 1, "#e6b52c"], [122, 88, 0, "#3c8f4e"]] as const).entries()) b.add(mats.lacquer(c), place(new RoundedBoxGeometry(10, 10, 10, 1, 1.5).rotateY(i * 0.3), t, l, PAD_H + 5 + h * 10));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(14, 7, 5, 1, 2), 196, 100, PAD_H + 11));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(5, 6, 5, 1, 1.5), 203, 100, PAD_H + 16));
      for (const dt of [-5, 5]) b.add(mats.naturalWood, place(new CylinderGeometry(0.8, 0.8, 7, 6), 196 + dt, 100, PAD_H + 5));
      b.add(mats.naturalWood, place(new TorusGeometry(10, 1, 6, 16, Math.PI * 0.6).rotateZ(Math.PI * 1.2).rotateY(Math.PI / 2), 196, 100, PAD_H + 10.5));
      return true;
    }
    return role === "jamworks";
  }

  /** The buildings of the industries dressed from the catalogue (`CATALOGUE_DRESSING`), drawn from code till its models load. */
  private foodStandIns(role: DepotRole, place: (g: BufferGeometry, t: number, l: number, y: number) => BufferGeometry, b: Pick<Batcher, "add">): void {
    const mats = this.mats;
    if (role === "orchard") {
      // Apple trees: a beech trunk, a round green crown, a few red apples.
      for (const d of CATALOGUE_DRESSING.orchard!) {
        b.add(mats.naturalWood, place(new CylinderGeometry(2.4, 3, 20, 8), d.t, d.l, PAD_H + 10));
        b.add(mats.lacquer("#5fae3c"), place(new SphereGeometry(12, 12, 9), d.t, d.l, PAD_H + 28));
        for (const [dt, dl, dy] of [[8, -6, 30], [-6, 8, 26], [2, -10, 22]] as const) b.add(mats.lacquer("#c8442f"), place(new SphereGeometry(2.4, 8, 6), d.t + dt, d.l + dl, PAD_H + dy));
      }
      return;
    }
    if (role === "brickworks") {
      // A brick shed with a tall banded chimney.
      b.add(mats.lacquer("#9a4f3a"), place(new RoundedBoxGeometry(60, 30, 36, 2, 3), 160, 88, PAD_H + 15));
      b.add(mats.lacquer("#3a3a3e"), place(new RoundedBoxGeometry(66, 5, 42, 1, 2), 160, 88, PAD_H + 32));
      b.add(mats.lacquer("#7a3f30"), place(new CylinderGeometry(4.5, 5.5, 70, 12), 182, 100, PAD_H + 35));
      return;
    }
    if (role === "oilwell") {
      // A pumpjack's base and its two posts (its beam nods while it pumps: `buildPumpjack`), and a black storage tank.
      b.add(mats.lacquer("#3a3a3e"), place(new RoundedBoxGeometry(52, 6, 22, 1, 2), 150, 92, PAD_H + 3));
      for (const l of [84, 100]) b.add(mats.lacquer("#3a3a3e"), place(new RoundedBoxGeometry(4, 34, 4, 1, 1), 150, l, PAD_H + 17));
      b.add(mats.lacquer("#2a2b2e"), place(new CylinderGeometry(16, 16, 30, 20), 190, 96, PAD_H + 15));
      b.add(mats.lacquer("#e6b52c"), place(new CylinderGeometry(16.4, 16.4, 4, 20), 190, 96, PAD_H + 24));
      return;
    }
    if (role === "waterpump") {
      // A brick pump house with a blue roof, and a tall blue water tank on legs.
      b.add(mats.lacquer("#b5532f"), place(new RoundedBoxGeometry(40, 26, 30, 2, 3), 150, 92, PAD_H + 13));
      b.add(mats.lacquer("#2f6db5"), place(new RoundedBoxGeometry(46, 5, 36, 1, 2), 150, 92, PAD_H + 28));
      for (const [t, l] of [[180, 88], [196, 88], [180, 104], [196, 104]] as const) b.add(mats.lacquer("#5a4a3a"), place(new RoundedBoxGeometry(3, 40, 3, 1, 1), t, l, PAD_H + 20));
      b.add(mats.lacquer("#3d86b8"), place(new CylinderGeometry(14, 14, 20, 20), 188, 96, PAD_H + 50));
      b.add(mats.lacquer("#f6f3ec"), place(new ConeGeometry(15, 7, 20), 188, 96, PAD_H + 63));
      return;
    }
    if (role === "carworks") {
      // A long blue assembly hall with a saw-tooth roof, and a red car by its door.
      b.add(mats.lacquer("#2f6db5"), place(new RoundedBoxGeometry(62, 28, 36, 2, 3), 162, 88, PAD_H + 14));
      for (const t of [144, 162, 180]) b.add(mats.lacquer("#cfc6b6"), place(new RoundedBoxGeometry(16, 8, 40, 1, 1.5), t, 88, PAD_H + 31));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(20, 7, 11, 1, 2), 116, 100, PAD_H + 5));
      return;
    }
    if (role === "postoffice") {
      // A cream post office with a red roof, and a red pillar box by its door.
      b.add(mats.lacquer("#efe4cf"), place(new RoundedBoxGeometry(50, 30, 36, 2, 3), 160, 88, PAD_H + 15));
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(56, 5, 42, 1, 2), 160, 88, PAD_H + 32));
      b.add(mats.lacquer("#c8442f"), place(new CylinderGeometry(4, 4, 16, 12), 120, 104, PAD_H + 8));
      return;
    }
    if (role === "icecream") {
      // A round pink kiosk with a striped roof and a cone on top.
      b.add(mats.lacquer("#e98aa8"), place(new CylinderGeometry(20, 20, 30, 20), 160, 88, PAD_H + 15));
      b.add(mats.lacquer("#f6f3ec"), place(new ConeGeometry(26, 14, 20), 160, 88, PAD_H + 37));
      b.add(mats.lacquer("#d9a441"), place(new ConeGeometry(5, 14, 12).rotateX(Math.PI), 160, 88, PAD_H + 50));
      return;
    }
    if (role === "creamery") {
      // A red barn with a white roof.
      b.add(mats.lacquer("#c8442f"), place(new RoundedBoxGeometry(50, 34, 36, 2, 3), 160, 88, PAD_H + 17));
      b.add(mats.lacquer("#f6f3ec"), place(new RoundedBoxGeometry(56, 5, 42, 1, 2), 160, 88, PAD_H + 36));
      return;
    }
    // The goods chains' catalogue dressing, standing in: a thatched cottage (the jam kitchen), its apple tree; the toy
    // shop, purple; a person (a farmer, a chef) as a turned peg; beehives as two stacked boxes.
    if (role === "jamworks") {
      b.add(mats.lacquer("#f6f3ec"), place(new RoundedBoxGeometry(48, 26, 32, 2, 3), 160, 86, PAD_H + 13));
      b.add(mats.lacquer("#d9a441"), place(new ConeGeometry(34, 18, 4).rotateY(Math.PI / 4).scale(1, 1, 0.75), 160, 86, PAD_H + 35));
      b.add(mats.naturalWood, place(new CylinderGeometry(2.4, 3, 20, 8), 114, 98, PAD_H + 10));
      b.add(mats.lacquer("#5fae3c"), place(new SphereGeometry(12, 12, 9), 114, 98, PAD_H + 28));
      return;
    }
    if (role === "toyworks") {
      b.add(mats.lacquer("#7b4fa0"), place(new RoundedBoxGeometry(48, 32, 34, 2, 3), 160, 86, PAD_H + 16));
      b.add(mats.lacquer("#e6b52c"), place(new RoundedBoxGeometry(54, 5, 40, 1, 2), 160, 86, PAD_H + 34));
      return;
    }
    if (role === "beetfield" || role === "chocworks") {
      const at = CATALOGUE_DRESSING[role]![0];
      b.add(mats.lacquer(role === "chocworks" ? "#f6f3ec" : "#2f6db5"), place(new CylinderGeometry(3, 3.6, 12, 10), at.t, at.l, PAD_H + 6));
      b.add(mats.lacquer("#efd9a7"), place(new SphereGeometry(3, 10, 8), at.t, at.l, PAD_H + 15));
      return;
    }
    if (role === "flowerfield") {
      for (const dt of [-8, 8]) b.add(mats.lacquer(dt < 0 ? "#f6f3ec" : "#e6b52c"), place(new RoundedBoxGeometry(11, 16, 11, 1, 1.2), 192 + dt, 96, PAD_H + 8));
      return;
    }
    if (role === "juicer") {
      // A stone press house with a blue water wheel on its side.
      b.add(mats.lacquer("#cfc6b6"), place(new RoundedBoxGeometry(48, 30, 34, 2, 3), 160, 88, PAD_H + 15));
      b.add(mats.lacquer("#7a4a2a"), place(new RoundedBoxGeometry(54, 5, 40, 1, 2), 160, 88, PAD_H + 32));
      b.add(mats.lacquer("#2f6db5"), place(new CylinderGeometry(13, 13, 5, 18).rotateX(Math.PI / 2), 160, 68, PAD_H + 15));
      return;
    }
    // A shed at the far end: the dairy white with a red roof, the bakery cream with a brown one and a chimney.
    const [wall, roof] = role === "dairy" ? ["#f6f3ec", "#c8442f"] : ["#efd9a7", "#7a4a2a"];
    b.add(mats.lacquer(wall), place(new RoundedBoxGeometry(56, 30, 36, 2, 3), 158, 88, PAD_H + 15));
    b.add(mats.lacquer(roof), place(new RoundedBoxGeometry(62, 5, 42, 1, 2), 158, 88, PAD_H + 32));
    if (role === "dairy") for (const t of [110, 128]) b.add(mats.lacquer("#3a3a3e"), place(new RoundedBoxGeometry(22, 12, 10, 2, 3), t, 92, PAD_H + 8));
  }

  private buildCrane(pose: SitePose, c: CraneSpec): CraneParts {
    const mats = this.mats;
    const trolley = new Group();
    trolley.add(new Mesh(new RoundedBoxGeometry(7, 4, 7, 1, 1.2), mats.lacquer("#2a2b2e")));
    const rope = new Mesh(new CylinderGeometry(0.5, 0.5, 1, 6).translate(0, -0.5, 0), mats.lacquer("#2a2b2e"));
    let arm: Group | null = null;
    if (c.kind === "jib") {
      arm = new Group();
      toWorld(pose, c.t, c.l, c.height, arm.position);
      // Arm along +x from the mast, painted red with a cream tip.
      arm.add(new Mesh(new RoundedBoxGeometry(JIB_ARM, 4, 4, 1, 1.2).translate(JIB_ARM / 2 - 4, 2, 0), mats.lacquer("#c8442f")));
      arm.add(new Mesh(new RoundedBoxGeometry(5, 4.4, 4.4, 1, 1.2).translate(JIB_ARM - 4, 2, 0), mats.lacquer("#fbf6ec")));
      arm.userData.depotMoving = true;
      this.group.add(arm);
    }
    for (const o of [trolley, rope]) o.userData.depotMoving = true;
    trolley.traverse((o) => (o.castShadow = true));
    this.group.add(trolley, rope);
    return { arm, trolley, rope, hook: new Vector3(), rest: new Vector3(), leg: -1, legPhase: 0, home: new Vector3(), stowFrom: null, stowT: 0 };
  }

  private buildBlade(pose: SitePose): Object3D {
    const blade = hasPart("industry-saw-blade") ? this.partObject("industry-saw-blade") : new Mesh(new CylinderGeometry(11, 11, 1.4, 28).rotateX(Math.PI / 2), this.mats.magnet);
    toWorld(pose, 44, 74, PAD_H + 14 + 4, blade.position);
    return this.addMoving(blade, pose);
  }

  /**
   * A harbour's derrick's jib, turning on its mast's top (the yard's t 199, l 105, 62 up: tools/blender/dressing.py,
   * `industry_harbour_jib`), its boom along +l: out over the water at rest, swung between the quay and a boat's hold
   * while one's tied up (`update`).
   */
  private buildJib(pose: SitePose): Object3D {
    const jib = this.partObject("industry-harbour-jib");
    toWorld(pose, JIB_MAST.t, JIB_MAST.l, JIB_MAST.y, jib.position);
    const o = this.addMoving(jib, pose);
    o.userData.jibYaw = 0;
    return o;
  }

  /**
   * An oil well's pumpjack beam: a black beam on its posts' pivot with a horse's head at the well's end. It nods (its
   * angle set by the game's time, not turned on) while the well pumps; see `update`.
   */
  private buildPumpjack(pose: SitePose): Object3D {
    const mats = this.mats;
    const beam = new Group();
    beam.add(new Mesh(new RoundedBoxGeometry(46, 4, 6, 1, 1.2), mats.lacquer("#2a2b2e")));
    beam.add(new Mesh(new RoundedBoxGeometry(6, 12, 7, 1, 1.5).translate(-24, -3, 0), mats.lacquer("#e6b52c")));
    beam.add(new Mesh(new RoundedBoxGeometry(8, 8, 8, 1, 2).translate(20, -4, 0), mats.lacquer("#c8442f")));
    // (Its pivot's axis across the beam: the posts stand either side of it.)
    beam.rotation.order = "YXZ";
    toWorld(pose, 150, 92, PAD_H + 36, beam.position);
    return this.addMoving(beam, pose);
  }

  /** A windmill's sails, facing the track; they turn (like the saw) while the mill grinds. */
  /**
   * A wheel turning while its yard works, its hub at `t`, `l` and height `h` in the depot's frame (the model's x, z
   * and y): the mine's winding wheel, the power station's flywheel (Asset Gen's parts; none without the models).
   */
  private buildWheel(pose: SitePose, part: string, t: number, l: number, h: number): Object3D | null {
    if (!hasPart(part)) return null;
    const wheel = this.partObject(part, {});
    toWorld(pose, t, l, h, wheel.position);
    return this.addMoving(wheel, pose);
  }

  private buildSails(pose: SitePose): Object3D {
    if (hasPart("industry-mill-sails")) {
      const sails = this.partObject("industry-mill-sails", { sails: "#f1ebdd" });
      toWorld(pose, 160, 64, 60, sails.position);
      return this.addMoving(sails, pose);
    }
    const arm = new RoundedBoxGeometry(4, 34, 1.4, 1, 0.5).translate(0, 17, 0);
    const sails = new Mesh(mergeGeometries([0, 1, 2, 3].map((k) => arm.clone().rotateZ((k * Math.PI) / 2)))!, this.mats.lacquer("#f1ebdd"));
    toWorld(pose, 34, 74, PAD_H + 58, sails.position);
    return this.addMoving(sails, pose);
  }

  /** A part as an object of its own (to move), its pieces as meshes. */
  private partObject(name: string, slots: Readonly<Record<string, string>> = {}): Object3D {
    const g = new Group();
    for (const [geometry, material] of partPieces(this.mats, name, slots)) g.add(new Mesh(geometry, material));
    return g;
  }

  /** Something of a depot's that moves on its own, turned to the depot and added to the view. */
  private addMoving(o: Object3D, pose: SitePose): Object3D {
    o.rotation.y = -pose.heading;
    o.traverse((m) => (m.castShadow = true));
    o.userData.depotMoving = true;
    this.group.add(o);
    return o;
  }

  /** World pose of pile unit k (its centre), written to `pos`; returns its yaw. */
  private pileUnit(site: Site, kind: CargoKind, k: number, pos: Vector3): number {
    // (A good its yard has no pile for, a town's iron or tools: the crane sets it down where its first pile stands, and
    // it's counted, not drawn. Before, the crane's move threw, every frame.)
    const spot = site.layout.piles[kind] ?? firstSpot(site.layout);
    const slot = pileSlot(kind, k, spot.across, spot.rows);
    // Pile-local: x along the unit, z across. Turn into depot axes.
    const t = spot.axis === "t" ? spot.t + slot.x : spot.t + slot.z;
    const l = spot.axis === "t" ? spot.l + slot.z : spot.l + slot.x;
    toWorld(site.pose, t, l, spot.y + slot.y, pos);
    return axisYaw(site.pose, spot.axis);
  }

  /** World matrix of wagon unit k on car `car` (its model root). */
  private wagonUnit(car: Object3D, kind: CargoKind, k: number, out: Matrix4, count = k + 1): Matrix4 {
    car.updateWorldMatrix(true, false);
    const slot = wagonSlot(kind, k, count);
    const deck = car.userData.carKind === "hopper" ? HOPPER_LOAD : TIMBER_DECK;
    return out.makeTranslation(slot.x, deck + slot.y, slot.z).premultiply(car.matrixWorld);
  }

  /** Is there room for one more of these units (making more, up to MAX_UNITS)? */
  private room(u: UnitMeshes): boolean {
    if (u.n >= DepotView.MAX_UNITS) return false;
    if ((u.n + 1) * 16 > u.src.length) {
      const grown = new Float32Array(Math.min(DepotView.MAX_UNITS, Math.max(DepotView.START_UNITS, (u.src.length / 16) * 2)) * 16);
      grown.set(u.src);
      u.src = grown;
    }
    return true;
  }

  /** A load on a barge's deck (no owner: a tap there is the boat's). */
  private readonly putBoat = (kind: CargoKind, m: Matrix4): void => this.put(kind, m, null);

  /** Draw one unit of cargo this frame. */
  private put(kind: CargoKind, m: Matrix4, owner: CargoSlot | null): void {
    const u = this.units[kind];
    if (!this.room(u)) return;
    u.owners[u.n] = owner;
    m.toArray(u.src, u.n * 16);
    u.n++;
  }

  /** A hopper's heap (its goods' colour), in its bin, its base at `y` (car-local): one instance, no draw call of its own. */
  private putHeap(kind: HeapKind, car: Object3D, y: number, owner: CargoSlot): void {
    const u = this.heaps[kind];
    if (!this.room(u)) return;
    car.updateWorldMatrix(true, false);
    _m.makeTranslation(0, y, 0).premultiply(car.matrixWorld);
    u.owners[u.n] = owner;
    _m.toArray(u.src, u.n * 16);
    u.n++;
  }

  /** Is a crane lifting a unit off this car right now? */
  private liftedOff(carId: number): number {
    for (const site of this.sites) if (site.moving && site.move.phase >= 0 && site.move.toPile && site.move.carId === carId) return 1;
    return 0;
  }

  private carOwner(carId: number): CargoSlot {
    let o = this.carOwners.get(carId);
    if (!o) this.carOwners.set(carId, (o = { kind: "car", carId }));
    return o;
  }

  /**
   * Draw piles, wagon loads and cranes for this frame. Allocation-free. Returns "moving" while something here is
   * animating in or near the view (a crane working, the saw turning, a unit in a hand), "changed" when a pile in view or
   * a load just grew or shrank (one new frame shows it), else "still".
   *
   * What turns (a saw, sails, a wheel) turns by `simSeconds`, the game's time: paused, it holds still, and on resuming
   * it carries on from there. Paused, or out of view (its moving parts culled by `cullTiles`, whose boxes reach a
   * little past the view), a working depot asks for no frames: a camera move draws anyway, and the next frame sees it
   * in view.
   */
  update(
    economy: Economy,
    carIds: ArrayLike<number>,
    carCount: number,
    carObject: (id: number) => Object3D | undefined,
    simSeconds: number,
    paused: boolean,
    trainsMoved = true,
    eye: AmbientEye | null = null,
  ): "moving" | "changed" | "still" {
    let busy = this.dragging !== null;
    // (Busy only with ambient motion, a saw or motes: see `ambientOnly`.)
    let ambient = false;
    const ran = this.simSeen < 0 ? 0 : Math.max(0, simSeconds - this.simSeen);
    this.simSeen = simSeconds;
    const drag = this.dragging;
    let anyMoving = false;
    this.simNow = simSeconds;
    const working = economy.craneDepots(this.craneScratch);
    for (const site of this.sites) {
      site.moving = working.has(site.depot.id) && economy.craneMove(site.depot.id, site.move);
      // (Going home counts as moving: it's placed, and drawn, till it's there.)
      const stowing = !site.moving && site.crane.hook.distanceToSquared(site.crane.home) > 0.01;
      if (site.moving || stowing) anyMoving = true;
      // (Paused, its crane holds where it is; out of view, it works on unseen.)
      if ((site.moving || stowing) && !paused && site.crane.trolley.visible) busy = true;
    }
    // Piles, loads and cranes are placed again only when something they follow changed: a train moved (its loads ride
    // on it), a crane is working or just stopped, a unit is in a hand, a pile or a load grew or shrank, or the sites
    // were made again. Idle or paused, nothing is placed (it was every tick: every unit's matrix, every crane).
    // (A crane caught mid-work by a pause holds still: placed once at this game time, it isn't placed again till the
    // game runs on. A late map's 61 depots were placed every tick while paused: 1.4 s in 10 s at 4× CPU.)
    const held = paused && simSeconds === this.placedAtSim;
    // The piles (most of the units: ~2000 in a late map's 61 yards) are placed again only when one of them is drawn
    // with another count, a unit is in a hand, or the sites or the track changed. Trains moving, a crane working or a
    // wagon's load changing place only the loads (on wagons and barges, after the piles in each kind's buffer) and the
    // cranes at work: the cranes now, the loads not until a frame is drawn (`cullUnits`), so trains moving out of
    // sight place nothing. (Every pile was placed again every tick a train moved or any crane on the map worked.)
    const pilesStale = drag !== null || this.shape !== this.shapeSeen || (this.layout?.revision ?? 0) !== this.revisionSeen || this.pilesChanged(drag);
    const wagons = pilesStale ? 0 : this.wagonsKey(economy, carIds, carCount, drag);
    const loadsStale =
      !pilesStale &&
      (trainsMoved ||
        ((anyMoving || !this.atRest) && !held) ||
        this.framesDirty ||
        economy.wagonCapacity !== this.capacitySeen ||
        (this.boatLoads?.loadsVersion ?? -1) !== this.boatLoadsSeen ||
        wagons !== this.wagonsSeen);
    if (pilesStale) {
      this.placeAll(economy, carIds, carCount, carObject, drag);
      this.placedAtSim = simSeconds;
    } else if (loadsStale) {
      this.placeCranes(economy, carObject, false, null);
      if (wagons !== this.wagonsSeen) {
        this.wagonsSeen = wagons;
        this.placedChanged = true;
      }
      this.capacitySeen = economy.wagonCapacity;
      const l = this.loads;
      l.economy = economy;
      l.carIds = carIds;
      l.carCount = carCount;
      l.carObject = carObject;
      this.loadsStale = true;
      this.placedAtSim = simSeconds;
      // (Nothing culls for a view, so nothing would place them at a frame drawn: placed now, as everything is.)
      if (!this.cullsUnits) this.placeLoads();
    }
    const changed = this.placedChanged;
    this.placedChanged = false;

    // The saw spins while the sawmill is cutting (by the game's time: paused, it stops where it is), and the other
    // industries' motes move while they work: only those on screen and big enough there to see them move (`eye`, the
    // ambient rule: out of view or too small, they stand where they were and ask for nothing; a camera move bringing
    // one into view draws, and the next frame poses it). Asked for less motion, all stand still. With no train on the
    // map, what they make has nowhere to go: they fill their yards quietly, standing still, so a map with nothing
    // running on it (Sandbox's opening view) draws nothing (a forest takes 3 min to fill its yard).
    // A harbour's derrick swings between the quay and a boat tied up there (by the game's time, so paused it holds),
    // or rests out over the water; asking for frames only while it moves on screen and big enough to see.
    let jibRested = false;
    if (this.harbourBoat)
      for (const site of this.sites) {
        if (site.depot.role !== "harbour" || !site.blade) continue;
        const boat = this.calm ? null : this.harbourBoat(site.depot.id);
        const yaw = jibYaw(site.pose, boat, simSeconds);
        if (yaw === site.blade.userData.jibYaw) continue;
        site.blade.userData.jibYaw = yaw;
        site.blade.rotation.y = -site.pose.heading + yaw;
        const at = site.bladeAt;
        if (!boat) jibRested = true;
        else if (site.blade.visible && (!eye || !at || eye.sees(at.x, at.y, at.z, at.size, AMBIENT_MIN_PX.blade))) ambient = true;
      }
    if (ran > 0 && !this.calm && economy.sim.trainCount > 0)
      for (const site of this.sites) {
        if ((!site.blade && site.motes.length === 0) || !economy.working(site.depot)) continue;
        if (site.blade) {
          // (A pumpjack nods, by the game's time; the rest turn.)
          if (site.depot.role === "oilwell") site.blade.rotation.z = Math.sin(simSeconds * 2.2) * 0.3;
          // (A mill's sails at 1.25 rad/s, a turn about every 5 s: half what they were, #27 "turns a bit too fast".)
          else site.blade.rotateZ(ran * (site.depot.role === "mill" ? 1.25 : site.depot.role === "mine" ? 3 : site.depot.role === "power" ? 5 : 14));
          const at = site.bladeAt;
          if (site.blade.visible && (!eye || !at || eye.sees(at.x, at.y, at.z, at.size, AMBIENT_MIN_PX.blade))) ambient = true;
        }
        if (site.motes.length > 0 && site.crane.trolley.visible) {
          let seen = !eye;
          for (const m of site.motes) {
            const e = m.anchor.elements;
            if (!seen && eye!.sees(e[12], e[13], e[14], MOTE_SIZE[m.kind], AMBIENT_MIN_PX.mote, MOTE_SIZE[m.kind] * 3)) seen = true;
          }
          if (seen) {
            for (const m of site.motes) this.motes.pose(m, simSeconds);
            ambient = true;
          }
        }
      }
    this.motes.flush();
    this.ambientOnly = ambient && !busy;
    return busy || ambient ? "moving" : changed || jibRested ? "changed" : "still";
  }

  /** Bumped when the sites or the units' meshes are made again: everything is placed afresh on the next update. */
  private shape = 0;
  private shapeSeen = -1;
  /** The track's `Layout.revision` when last placed (a piece moved: placed again, whatever moved with it). */
  private layout: Layout | null = null;
  private revisionSeen = -1;
  private capacitySeen = -1;
  /** Were the cranes last placed at rest (none working, nothing in a hand)? Until then, placed every update. */
  private atRest = false;
  /** The game's time when last placed (`update`: paused there, a crane mid-work isn't placed again). */
  private placedAtSim = -1;
  /** The game's time (s) at this update, for a crane going home (`STOW_S`). */
  private simNow = 0;
  /** A pile in view, or a load, grew or shrank when last placed (for `update`'s "changed"). */
  private placedChanged = false;
  /**
   * The boat tied up at a harbour now (its middle, heading and length), or null: its derrick swings to it. Set by the
   * game (`BoatsView.dockedAt`).
   */
  harbourBoat: ((depotId: number) => { x: number; z: number; heading: number; len: number } | null) | null = null;

  /** `update`'s scratch: the depots whose crane may be working (`Economy.craneDepots`). */
  private readonly craneScratch = new Set<number>();

  /** Would a pile be drawn with another count than when last placed (`Site.piles`)? No units placed. */
  private pilesChanged(drag: CargoSlot | null): boolean {
    for (const site of this.sites) if (this.pileSig(site, drag) !== site.piles) return true;
    return false;
  }

  /** A site's piles as counts drawn (a unit on the hook or in a hand not counted), as one number. */
  private pileSig(site: Site, drag: CargoSlot | null): number {
    let sig = 0;
    for (const kind of pileKindsOf(site.layout)) sig = sig * 257 + this.pileCount(site, kind, drag) + 1;
    return sig;
  }

  private pileCount(site: Site, kind: CargoKind, drag: CargoSlot | null): number {
    let count = Math.min(site.depot.piles[CARGO[kind].index], site.layout.piles[kind]!.show ?? Infinity);
    if (site.moving && site.move.phase >= 0 && !site.move.toPile && site.move.kind === kind) count--; // being lifted off this pile
    if (drag?.kind === "pile" && drag.depotId === site.depot.id && drag.cargo === kind) count--; // in a hand
    return count;
  }

  /** The wagons' loads as drawn (each car's goods, less a unit on a hook or in a hand), as one number. */
  private wagonsKey(economy: Economy, carIds: ArrayLike<number>, carCount: number, drag: CargoSlot | null): number {
    let wagons = carCount;
    for (let i = 0; i < carCount; i++) {
      const id = carIds[i];
      const cargo = economy.cargoOf(id);
      wagons = (Math.imul(wagons, 31) + id * 977 + (cargo.kind ? CARGO[cargo.kind].index + 1 : 0) * 61 + cargo.count - this.liftedOff(id) - (drag?.kind === "car" && drag.carId === id ? 1 : 0)) | 0;
    }
    return wagons;
  }

  /** Place every pile's and wagon load's units, and every crane (`site.moving` set for this update). */
  private placeAll(economy: Economy, carIds: ArrayLike<number>, carCount: number, carObject: (id: number) => Object3D | undefined, drag: CargoSlot | null): void {
    for (const kind of CARGO_KINDS) this.units[kind].n = 0;
    // Piles.
    for (const site of this.sites) {
      for (const kind of CARGO_KINDS) {
        if (!site.layout.piles[kind]) continue;
        const count = this.pileCount(site, kind, drag);
        const owner = site.pileOwners[kind];
        for (let k = 0; k < count; k++) {
          const yaw = this.pileUnit(site, kind, k, _v);
          _q.setFromAxisAngle(_up, yaw);
          this.put(kind, _m.compose(_v, _q, _s), owner);
        }
      }
      // A pile out of view changed: nothing to draw now (a camera move bringing it into view draws it).
      const sig = this.pileSig(site, drag);
      if (sig !== site.piles) {
        site.piles = sig;
        if (site.crane.trolley.visible) this.placedChanged = true;
      }
    }
    for (const kind of CARGO_KINDS) this.units[kind].piles = this.units[kind].n;
    this.pilesPlaced = true;
    this.loadsStale = false;
    this.placeLoadUnits(economy, carIds, carCount, carObject, drag);
    this.placeCranes(economy, carObject, true, drag);
    const wagons = this.wagonsKey(economy, carIds, carCount, drag);
    if (wagons !== this.wagonsSeen) {
      this.wagonsSeen = wagons;
      this.placedChanged = true;
    }
    this.shapeSeen = this.shape;
    this.revisionSeen = this.layout?.revision ?? 0;
    this.capacitySeen = economy.wagonCapacity;
  }

  /** What `placeLoads` places at the next frame drawn (as `update` was last given them). */
  private readonly loads: { economy: Economy | null; carIds: ArrayLike<number>; carCount: number; carObject: (id: number) => Object3D | undefined } = {
    economy: null,
    carIds: [],
    carCount: 0,
    carObject: () => undefined,
  };
  /** Only loads changed or moved since the units were last placed: they're placed at the next frame drawn. */
  private loadsStale = false;
  /** The piles were placed since the last cull (`cullUnits` culls them again, not only the loads after them). */
  private pilesPlaced = true;

  /** Place the wagons' (and barges') loads again, the piles kept (see `update`). */
  private placeLoads(): void {
    this.loadsStale = false;
    const l = this.loads;
    if (!l.economy) return;
    this.placeLoadUnits(l.economy, l.carIds, l.carCount, l.carObject, null);
  }

  /** Place the loads after the piles (each kind's units from `piles` on); draw them unless culled. */
  private placeLoadUnits(economy: Economy, carIds: ArrayLike<number>, carCount: number, carObject: (id: number) => Object3D | undefined, drag: CargoSlot | null): void {
    for (const k of HEAP_KINDS) this.heaps[k].n = 0;
    for (const kind of CARGO_KINDS) this.units[kind].n = this.units[kind].piles;

    // Wagon loads.
    for (let i = 0; i < carCount; i++) {
      const id = carIds[i];
      const cargo = economy.cargoOf(id);
      if (!cargo.kind || cargo.count === 0) continue;
      const car = carObject(id);
      if (!car) continue;
      const count = cargo.count - this.liftedOff(id) - (drag?.kind === "car" && drag.carId === id ? 1 : 0);
      const owner = this.carOwner(id);
      if (car.userData.carKind === "hopper") {
        const look = hopperLook(cargo.kind, count, economy.wagonCapacity);
        if (look) this.putHeap(look.heap, car, look.y, owner);
        if (look || count <= 0) continue;
      }
      for (let k = 0; k < count; k++) this.put(cargo.kind, this.wagonUnit(car, cargo.kind, k, _m, count), owner);
    }
    // Barges' decks (a boat out of view keeps its loads where it was last seen: its version moves only in view).
    if (this.boatLoads) {
      this.boatLoads.forEachLoad(this.putBoat);
      this.boatLoadsSeen = this.boatLoads.loadsVersion;
    }
    // (Drawn as placed, all of them, until the game culls them for its view: `cullUnits`, on the next frame drawn.)
    this.unitsPlaced = true;
    if (!this.cullsUnits) for (const u of this.allUnits) this.drawUnits(u, false, false);
  }

  /**
   * Place the cranes, and their frames where they've run to (or a crane on its way home): `all`, or only those not at
   * rest (working, going home, or just stopped: a crane at rest at home stands as it was last placed).
   */
  private placeCranes(economy: Economy, carObject: (id: number) => Object3D | undefined, all: boolean, drag: CargoSlot | null): void {
    for (const kind of CARGO_KINDS) this.units[kind].carried.visible = false;
    let anyMoving = false;
    for (const site of this.sites) {
      const crane = site.crane;
      if (site.moving) anyMoving = true;
      if (!all && !site.moving && crane.leg === -1 && !crane.stowFrom && crane.hook.distanceToSquared(crane.home) <= 0.01) continue;
      this.updateCrane(site, economy, carObject);
      if (crane.stowFrom) anyMoving = true;
    }
    this.placeFrames();
    this.atRest = !anyMoving && drag === null;
  }

  /** The last `update` was "moving" only for ambient motion (a saw, motes), not a crane or a drag: drawn at the ambient rate. */
  ambientOnly = false;

  /** World centre of the k-th unit on a car (or over the depot track if the car's model is missing). */
  private onCar(site: Site, car: Object3D | undefined, kind: CargoKind, k: number, out: Vector3): Vector3 {
    if (car) return out.setFromMatrixPosition(this.wagonUnit(car, kind, Math.max(0, k), _m));
    return toWorld(site.pose, site.layout.trackT, 0, 30, out);
  }

  private updateCrane(site: Site, economy: Economy, carObject: (id: number) => Object3D | undefined): void {
    const { crane, pose, layout } = site;
    const move = site.moving ? site.move : null;
    // The unit hangs well clear below the arm or beam while it travels.
    const travelY = layout.crane.height - 14 + (pose.y ?? 0);
    let unitYaw = -pose.heading;
    // (Load in place: each leg (the run along the train to a wagon, a unit's move) starts from where the hook was.)
    if (move) {
      const leg = move.carId * 64 + (move.phase < 0 ? 32 : 0) + (move.toPile ? 16 : 0) + CARGO[move.kind].index;
      const p = move.phase < 0 ? move.run : move.phase;
      if (leg !== crane.leg || p < crane.legPhase) crane.rest.copy(crane.hook);
      crane.leg = leg;
      crane.legPhase = p;
      crane.stowFrom = null;
    } else {
      crane.leg = -1;
      // No wagon being worked: it goes home, eased over `STOW_S` of the game's time from where it was (held while
      // paused: the game's time stands still), and once there stays put.
      if (crane.hook.distanceToSquared(crane.home) > 0.01 || crane.stowFrom) {
        if (!crane.stowFrom) {
          crane.stowFrom = crane.hook.clone();
          crane.stowT = this.simNow;
        }
        const r = ease(Math.min(1, Math.max(0, this.simNow - crane.stowT) / STOW_S));
        crane.hook.lerpVectors(crane.stowFrom, crane.home, r);
        if (r >= 1) {
          crane.hook.copy(crane.home);
          crane.stowFrom = null;
        }
      }
    }
    let carrying = false;
    if (move && move.phase < 0) {
      // Running along the standing train to the wagon: the hook, empty, from where it was to over the wagon.
      const car = carObject(move.carId);
      this.onCar(site, car, move.kind, Math.max(0, economy.cargoOf(move.carId).count - 1), _b);
      const r = ease(move.run);
      crane.hook.set(crane.rest.x + (_b.x - crane.rest.x) * r, travelY, crane.rest.z + (_b.z - crane.rest.z) * r);
    } else if (move) {
      carrying = true;
      // Source and destination centres of the unit being moved.
      const car = carObject(move.carId);
      const cargo = economy.cargoOf(move.carId);
      // (No higher than the pile is drawn: a warehouse or workshop holds more than it shows.)
      const pileCount = Math.min(site.depot.piles[CARGO[move.kind].index], layout.piles[move.kind]?.show ?? Infinity);
      let pileYaw: number;
      if (move.toPile) {
        this.onCar(site, car, move.kind, cargo.count - 1, _a);
        pileYaw = this.pileUnit(site, move.kind, pileCount, _b);
      } else {
        pileYaw = this.pileUnit(site, move.kind, Math.max(0, pileCount - 1), _a);
        this.onCar(site, car, move.kind, cargo.count, _b);
      }
      // Reach (the first fifth: the hook, empty, from where it was to over the source), then lift (a quarter of the
      // rest), travel (half), lower (a quarter).
      const reach = Math.min(1, move.phase / REACH);
      const p = Math.max(0, (move.phase - REACH) / (1 - REACH));
      const lift = Math.min(1, p / 0.25);
      const travel = Math.min(1, Math.max(0, (p - 0.25) / 0.5));
      const lower = Math.max(0, (p - 0.75) / 0.25);
      const startY = _a.y;
      const endY = _b.y;
      const y = p < 0.25 ? startY + (travelY - startY) * ease(lift) : p < 0.75 ? travelY : travelY + (endY - travelY) * ease(lower);
      if (move.phase < REACH) {
        carrying = false;
        // (Across, then down to it.)
        const r = ease(Math.min(1, reach / 0.6));
        const down = ease(Math.max(0, (reach - 0.6) / 0.4));
        crane.hook.set(crane.rest.x + (_a.x - crane.rest.x) * r, travelY + (startY + unitSize(move.kind).y / 2 - HOOK_DROP - travelY) * down, crane.rest.z + (_a.z - crane.rest.z) * r);
      } else if (layout.crane.kind === "jib") {
        // Swing about the mast, easing the angle and reach.
        toWorld(pose, site.frameT, layout.crane.l, 0, _v);
        const a0 = Math.atan2(_a.z - _v.z, _a.x - _v.x);
        const a1 = Math.atan2(_b.z - _v.z, _b.x - _v.x);
        let da = a1 - a0;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        const r0 = Math.hypot(_a.x - _v.x, _a.z - _v.z);
        const r1 = Math.hypot(_b.x - _v.x, _b.z - _v.z);
        const a = a0 + da * ease(travel);
        const r = r0 + (r1 - r0) * ease(travel);
        crane.hook.set(_v.x + Math.cos(a) * r, y, _v.z + Math.sin(a) * r);
      } else {
        crane.hook.set(_a.x + (_b.x - _a.x) * ease(travel), y, _a.z + (_b.z - _a.z) * ease(travel));
      }
      if (carrying) {
        // The unit turns from its source's lie to its destination's (wagons lie along the track, so does a t-pile).
        const carYaw = -pose.heading;
        const from = move.toPile ? carYaw : pileYaw;
        const to = move.toPile ? pileYaw : carYaw;
        unitYaw = from + (to - from) * ease(travel);
        const unit = this.units[move.kind].carried;
        unit.visible = true;
        unit.position.copy(crane.hook);
        unit.rotation.set(0, unitYaw, 0);
      }
    }
    // The frame stands over the hook along its rails (a gantry's beam over it, a jib's mast beside it): it travels with
    // the hook, to the end of its rails at most.
    const hook = crane.hook;
    const dx = hook.x - pose.x;
    const dz = hook.z - pose.z;
    const [r0, r1] = this.railsOf(site);
    const frameT = Math.min(r1, Math.max(r0, Math.cos(pose.heading) * dx + Math.sin(pose.heading) * dz));
    if (Math.abs(frameT - site.frameT) > 1e-3) {
      site.frameT = frameT;
      this.framesDirty = true;
    }
    // Arm toward the hook (jib), trolley on the beam over the hook (gantry), rope from the trolley to the unit's top:
    // straight down, or reaching at a slant to a wagon past the rails' end.
    const topY = carrying && move ? hook.y + unitSize(move.kind).y / 2 : hook.y;
    if (crane.arm) {
      toWorld(pose, site.frameT, layout.crane.l, layout.crane.height, crane.arm.position);
      const ax = hook.x - crane.arm.position.x;
      const az = hook.z - crane.arm.position.z;
      crane.arm.rotation.y = -Math.atan2(az, ax);
      const reach = Math.min(JIB_ARM - 6, Math.hypot(ax, az));
      const ang = Math.atan2(az, ax);
      crane.trolley.position.set(crane.arm.position.x + Math.cos(ang) * reach, crane.arm.position.y - 2, crane.arm.position.z + Math.sin(ang) * reach);
    } else {
      toWorld(pose, site.frameT, -Math.sin(pose.heading) * dx + Math.cos(pose.heading) * dz, layout.crane.height + 1, crane.trolley.position);
    }
    const tp = crane.trolley.position;
    _a.set(hook.x - tp.x, topY + (carrying ? 0 : HOOK_DROP) - tp.y, hook.z - tp.z);
    const ropeLen = Math.max(0.5, _a.length());
    crane.rope.position.copy(tp);
    crane.rope.quaternion.setFromUnitVectors(_down, _a.divideScalar(ropeLen));
    crane.rope.scale.set(1, ropeLen, 1);
  }

  /** The pile or wagon a picked cargo unit belongs to, or null. */
  cargoAt(object: Object3D, instanceId: number | undefined): CargoSlot | null {
    if (instanceId === undefined) return null;
    for (const u of this.allUnits) if (u.parts.includes(object as InstancedMesh)) return u.owners[u.drawn ? u.drawn[instanceId] : instanceId] ?? null;
    return null;
  }

  /** Units placed since `cullUnits` last drew them. */
  private unitsPlaced = true;
  /** The game culls units for its view (`cullUnits`): placing them leaves the drawing to it. */
  private cullsUnits = false;
  /** The view's and the shadow camera's matrices `cullUnits` last culled for, its pixel scale, and `farsMade`. */
  private readonly culledFor = new Float64Array(35);
  /** The camera `cullUnits` last culled for, and its pixels a millimetre at a millimetre away (0: no far versions). */
  private readonly eye = new Vector3();
  private pxScale = 0;
  /** Goods' far versions made so far (one landing culls again, to draw it). */
  private farsMade = 0;

  /**
   * Draw only the units whose bounds meet the view, or the sun's shadow camera when its shadow map is drawn this frame
   * (`shadow`; null when it isn't, and the map drawn before stands: it was drawn from the units its camera saw then).
   * Call before each frame drawn. Nothing done when nothing's been placed and neither camera moved.
   */
  cullUnits(view: Camera, shadow: Camera | null, pxScale = 0): void {
    this.cullsUnits = true;
    // (Trains moved since: their loads and the cranes placed now, for this frame.)
    if (this.loadsStale) this.placeLoads();
    _vp.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse);
    const key = this.culledFor;
    let same = key[32] === (shadow ? 1 : 0) && key[33] === pxScale && key[34] === this.farsMade;
    key[33] = pxScale;
    key[34] = this.farsMade;
    this.pxScale = pxScale;
    this.eye.setFromMatrixPosition(view.matrixWorld);
    for (let i = 0; i < 16; i++) if (key[i] !== _vp.elements[i]) ((same = false), (key[i] = _vp.elements[i]));
    _viewFrustum.setFromProjectionMatrix(_vp);
    if (shadow) {
      _vp.multiplyMatrices(shadow.projectionMatrix, shadow.matrixWorldInverse);
      for (let i = 0; i < 16; i++) if (key[16 + i] !== _vp.elements[i]) ((same = false), (key[16 + i] = _vp.elements[i]));
      _shadowFrustum.setFromProjectionMatrix(_vp);
    }
    key[32] = shadow ? 1 : 0;
    if (same && !this.unitsPlaced) return;
    // (The same view, and only loads placed again: the piles drawn last time stand, and only the loads are culled.)
    const keepPiles = same && !this.pilesPlaced;
    this.unitsPlaced = false;
    this.pilesPlaced = false;
    this.cullShadow = !!shadow;
    for (const u of this.allUnits) this.drawUnits(u, true, keepPiles);
  }
  /** Whether `drawUnits` keeps units the shadow camera sees too. */
  private cullShadow = false;

  /**
   * A kind's goods drawn in their far versions where every unit of it in view is small enough (a millimetre at the
   * nearest under `FAR_PX_PER_MM` pixels: the far version's half-millimetre error under a quarter of a pixel), near again
   * 10% nearer; asked for the first time they're wanted (off the main thread: drawn near till they're made). Those only
   * in the sun's shadow camera don't count: a shadow map's texel is a millimetre or more.
   */
  private farUnits(u: UnitMeshes, nearest: number): void {
    const wantFar = this.pxScale > 0 && nearest < Infinity && this.pxScale / Math.max(1, nearest) < FAR_PX_PER_MM * (u.isFar ? FAR_HYSTERESIS : 1);
    // (None in view: as they were, so a kind seen again close by isn't drawn far for a frame.)
    if (nearest === Infinity) return;
    u.isFar = wantFar;
    u.parts.forEach((p, i) => {
      if (wantFar && u.far[i] === undefined) {
        u.far[i] = null;
        void farUnitGeometry(u.near[i]).then((far) => {
          u.far[i] = far;
          if (far) this.farsMade++;
        });
      }
      const g = (wantFar && u.far[i]) || u.near[i];
      if (p.geometry !== g) p.geometry = g;
    });
  }
  private readonly unitSphere = new Sphere();

  /**
   * Put a kind's units in its instance matrices (all, or `cull`: those in view) and send what changed to the GPU.
   * `keepPiles` (culling for the view last culled for, the piles not placed since): the piles drawn then stand, and
   * only the units after them (the loads) are culled and sent.
   */
  private drawUnits(u: UnitMeshes, cull: boolean, keepPiles: boolean): void {
    if (u.parts.length === 0) return;
    let attr = u.parts[0].instanceMatrix;
    if (attr.count < u.n) {
      attr = new InstancedBufferAttribute(new Float32Array(Math.min(DepotView.MAX_UNITS, Math.max(u.n, attr.count * 2)) * 16), 16);
      for (const p of u.parts) p.instanceMatrix = attr;
      // (A new buffer holds no piles yet.)
      keepPiles = false;
    }
    const out = attr.array as Float32Array;
    let k = 0;
    // The first instance sent this time (all of them, unless the piles drawn before stand).
    let from = 0;
    if (!cull) {
      out.set(u.src.subarray(0, u.n * 16));
      k = u.n;
      u.drawn = null;
    } else {
      if (!u.drawn || u.drawn.length < u.n) {
        const drawn = new Int32Array(Math.max(u.n, DepotView.START_UNITS));
        if (u.drawn) drawn.set(u.drawn.subarray(0, Math.min(u.drawn.length, drawn.length)));
        u.drawn = drawn;
      }
      const sphere = this.unitSphere;
      let nearest = Infinity;
      let i = 0;
      if (keepPiles && u.drawn) {
        i = u.piles;
        k = from = u.pilesDrawn;
        nearest = u.pilesNearest;
      }
      const e = u.src;
      for (; i < u.n; i++) {
        if (i === u.piles) {
          u.pilesDrawn = k;
          u.pilesNearest = nearest;
        }
        const o = i * 16;
        // (Its scale, the longest of its axes: a wagon's load may be stretched.)
        const sx = e[o] * e[o] + e[o + 1] * e[o + 1] + e[o + 2] * e[o + 2];
        const sy = e[o + 4] * e[o + 4] + e[o + 5] * e[o + 5] + e[o + 6] * e[o + 6];
        const sz = e[o + 8] * e[o + 8] + e[o + 9] * e[o + 9] + e[o + 10] * e[o + 10];
        sphere.center.set(e[o + 12], e[o + 13], e[o + 14]);
        sphere.radius = u.radius * Math.sqrt(Math.max(sx, sy, sz));
        if (_viewFrustum.intersectsSphere(sphere)) nearest = Math.min(nearest, this.eye.distanceTo(sphere.center) - sphere.radius);
        else if (!(this.cullShadow && _shadowFrustum.intersectsSphere(sphere))) continue;
        // (Copied value by value: a view of `src` per unit was an allocation per unit per frame.)
        const d = k * 16;
        for (let j = 0; j < 16; j++) out[d + j] = e[o + j];
        u.drawn[k++] = i;
      }
      if (u.n <= u.piles) {
        u.pilesDrawn = k;
        u.pilesNearest = nearest;
      }
      this.farUnits(u, nearest);
    }
    for (const p of u.parts) {
      p.count = k;
      // Units move: let the next raycast recompute the bounds it tests first.
      p.boundingSphere = null;
      p.boundingBox = null;
    }
    // Only the units drawn go up to the GPU (a kind's buffer has room for up to `MAX_UNITS`); a kind with none drawn,
    // now as before, sends nothing.
    if (k === 0 && u.sent === 0) return;
    u.sent = k;
    // (Ranges still there weren't sent: its parts weren't drawn since. Everything drawn goes up then, piles too.)
    if (attr.updateRanges.length > 0) from = 0;
    attr.clearUpdateRanges();
    if (k > from) {
      attr.addUpdateRange(from * 16, (k - from) * 16);
      attr.needsUpdate = true;
    }
  }

  /** Is this object part of a depot (building, crane or cargo)? */
  isDepotPart(object: Object3D): boolean {
    for (let o: Object3D | null = object; o; o = o.parent) if (o === this.group) return true;
    return false;
  }

  /**
   * The depot (economy id) whose yard a ground point is on (a little past its edge counts), −1 if none: what a tap on
   * a depot's building or yard means. By the yard itself, not by nearness to its crane or piles: those sit at one end,
   * and a tap on a workshop's far end went to the town's station beside it (QA). The nearest yard's middle wins.
   */
  depotAt(x: number, z: number, edge = 8): number {
    let best = -1;
    let bestD = Infinity;
    for (const site of this.sites) {
      const pad = site.layout.pad;
      if (!pad) continue;
      const c = Math.cos(site.pose.heading);
      const s = Math.sin(site.pose.heading);
      const dx = x - site.pose.x;
      const dz = z - site.pose.z;
      const t = c * dx + s * dz - pad.t;
      const l = -s * dx + c * dz - pad.l;
      if (Math.abs(t) > pad.w / 2 + edge || Math.abs(l) > pad.d / 2 + edge) continue;
      const d = Math.hypot(t, l);
      if (d < bestD) {
        bestD = d;
        best = site.depot.id;
      }
    }
    return best;
  }

  /**
   * Every place a route can stop at, for the "tap a place" rings while a route is planned: its yard's middle and a
   * radius (mm) round it (a town's station: the platform's middle; a kit's halt: its track). Cheap: a loop over the sites.
   */
  placeSpots(): { depotId: number; x: number; y: number; z: number; r: number }[] {
    const out: { depotId: number; x: number; y: number; z: number; r: number }[] = [];
    for (const site of this.sites) {
      const pad = site.layout.pad;
      const t = pad ? pad.t : site.layout.trackT;
      const l = pad ? pad.l : 0;
      toWorld(site.pose, t, l, 0, _v);
      const r = pad ? Math.max(70, Math.hypot(pad.w, pad.d) / 2 + 10) : site.depot.role === "town" ? 150 : 90;
      out.push({ depotId: site.depot.id, x: _v.x, y: _v.y, z: _v.z, r });
    }
    return out;
  }

  /** The depot (economy id) whose yard is nearest a ground point, within `range` mm; −1 if none. */
  depotNear(x: number, z: number, range = 140): number {
    let best = -1;
    let bestD = range;
    for (const site of this.sites) {
      const c = site.layout.crane;
      const pile = Object.values(site.layout.piles)[0]!;
      for (const [t, l] of [[c.t, c.l], [pile.t, pile.l], [site.layout.trackT, 0]]) {
        toWorld(site.pose, t, l, 0, _v);
        const d = Math.hypot(_v.x - x, _v.z - z);
        if (d < bestD) {
          bestD = d;
          best = site.depot.id;
        }
      }
    }
    return best;
  }

  /**
   * The town (depot id) whose station is under a tap ray: the platform, canopy or station house, `margin` mm of slack
   * all round for a fingertip. Cheap: one plane test per town. −1 if none.
   */
  stationUnder(ray: Ray, margin: number): number {
    for (const site of this.sites) {
      if (site.depot.role !== "town") continue;
      _plane.set(_up, -((site.pose.y ?? 0) + STATION_TAP_Y));
      if (!ray.intersectPlane(_plane, _v)) continue;
      if (inStationFootprint(site.pose, _v.x, _v.z, margin)) return site.depot.id;
    }
    return -1;
  }

  /** Every pile in the world (economy depot id, cargo, ground centre), for dropping cargo by hand. */
  piles(): { depotId: number; cargo: CargoKind; x: number; z: number }[] {
    const out: { depotId: number; cargo: CargoKind; x: number; z: number }[] = [];
    for (const site of this.sites) {
      for (const kind of CARGO_KINDS) {
        const spot = site.layout.piles[kind];
        if (!spot) continue;
        toWorld(site.pose, spot.t, spot.l, 0, _v);
        out.push({ depotId: site.depot.id, cargo: kind, x: _v.x, z: _v.z });
      }
    }
    return out;
  }

  /** A loose copy of a unit for the hand to carry. */
  makeHeld(kind: CargoKind): Group {
    const g = this.units[kind].carried.clone();
    g.visible = true;
    g.traverse((o) => (o.castShadow = true));
    return g;
  }

  dispose(): void {
    for (const m of this.cargoMeshes) m.dispose();
  }
}

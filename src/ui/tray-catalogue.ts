import type { GameMode } from "../game/modes";
import type { CarKind, CarLook } from "../sim";
import { kitForAsset, type PieceTypeId } from "../track";
import { fileOf, loadFile } from "../catalogue/registry";
import { type Msg, msg } from "../i18n";
import type { RoadPieceId } from "../roads";
import { BRIDGE_PROP_SHELVES, PROP_TABS, type PropShelf } from "../catalogue/shelves";

/**
 * What the tray offers, as data: tabs, each holding shelves (groups), each holding items. Which tabs show depends on
 * the mode: Sandbox has everything, Game mode the railway itself.
 */
export type TrayItem =
  /** `unlearned: "hide"`: in Game mode, not shown until its blueprint is learned (a railway kit), not shown "Locked". */
  | { kind: "piece"; type: PieceTypeId; label: Msg; auto?: boolean; unlearned?: "hide" }
  /** `gameDetail`: what it does in Game mode, shown with its name (a tooltip; a tap on a phone). */
  | { kind: "train"; cars: CarKind[]; looks?: CarLook[]; label: Msg; unlearned?: "hide"; gameDetail?: Msg }
  /** A catalogue model, placed as a decorative prop. */
  | { kind: "prop"; asset: string; label: Msg; unlearned?: "hide" }
  /** A road piece (the Roads tab): fills one square, snaps to the roads beside it. */
  | { kind: "road"; piece: RoadPieceId; label: Msg; auto?: boolean; unlearned?: "hide" }
  /** A land-editing tool (the Land tab): chosen with a tap, then used by tapping the land. */
  | { kind: "tool"; tool: LandTool; label: Msg }
  /**
   * A signal (signals spec §4): dragged onto laid track it goes on a joint, facing the way the finger moved; tapped,
   * it's ready (the Signal tool): each tap on the track then puts one on the nearest joint. A pair, one each way;
   * `oneWay`: one alone, facing the way the finger moved (dragged or drawn along the track).
   */
  | { kind: "signal"; label: Msg; oneWay?: boolean };

/** The Signal (a mark on a joint, not a piece: the old signal pieces and their skins are no longer offered). */
export const SIGNAL_ITEM: TrayItem = { kind: "signal", label: msg("Signal") };
/** A one-way signal: the Signal alone, facing one way (the user: "easier to place one-sided signals"). */
export const ONE_WAY_SIGNAL_ITEM: TrayItem = { kind: "signal", label: msg("One way"), oneWay: true };

/** Land-editing tools: move the map's scenery (trees, fields, the shed), or raise or lower a square a block. */
export type LandTool = "move" | "raise" | "lower";

export const TRACK_ITEMS: TrayItem[] = [
  // Starts as a long straight and shrinks (in 18 mm steps) to meet a free end along its line.
  { kind: "piece", type: "straight-216", label: msg("Auto"), auto: true },
  { kind: "piece", type: "straight-216", label: msg("Long") },
  { kind: "piece", type: "straight-144", label: msg("Medium") },
  { kind: "piece", type: "straight-108", label: msg("Short") },
  { kind: "piece", type: "straight-54", label: msg("Mini") },
  { kind: "piece", type: "straight-36", label: msg("Tiny") },
  { kind: "piece", type: "straight-288", label: msg("Extra long") },
  { kind: "piece", type: "curve-large", label: msg("Curve") },
  { kind: "piece", type: "curve-small", label: msg("Tight curve") },
  { kind: "piece", type: "curve-wide", label: msg("Wide curve") },
  { kind: "piece", type: "s-curve", label: msg("S-curve") },
  { kind: "piece", type: "s-curve-short", label: msg("Short S") },
  { kind: "piece", type: "switch", label: msg("Switch") },
  { kind: "piece", type: "switch-y", label: msg("Y switch") },
  { kind: "piece", type: "switch-3way", label: msg("Three-way") },
  { kind: "piece", type: "crossing", label: msg("Crossing") },
  { kind: "piece", type: "crossing-45", label: msg("45° crossing") },
  { kind: "piece", type: "slip-single", label: msg("Single slip") },
  { kind: "piece", type: "slip-double", label: msg("Double slip") },
  { kind: "piece", type: "switch-3way-double", label: msg("Double three-way") },
  { kind: "piece", type: "signal", label: msg("Signal") },
  { kind: "piece", type: "crossover", label: msg("Crossover") },
  { kind: "piece", type: "split", label: msg("Split") },
  { kind: "piece", type: "double-straight", label: msg("Double track") },
  { kind: "piece", type: "double-curve", label: msg("Double curve") },
  { kind: "piece", type: "ramp-curve", label: msg("Curved ramp") },
  { kind: "piece", type: "ramp-curve-small", label: msg("Tight curved ramp") },
  { kind: "piece", type: "ramp-curve-wide", label: msg("Wide curved ramp") },
  { kind: "piece", type: "balloon-loop-small", label: msg("Small loop") },
  { kind: "piece", type: "wye", label: msg("Wye") },
  { kind: "piece", type: "ramp", label: msg("Ramp") },
  { kind: "piece", type: "rack", label: msg("Rack") },
  { kind: "piece", type: "rack-short", label: msg("Short rack") },
  { kind: "piece", type: "bridge", label: msg("Bridge") },
  { kind: "piece", type: "viaduct", label: msg("Stone viaduct") },
  { kind: "piece", type: "bridge-curve", label: msg("Curved bridge") },
  { kind: "piece", type: "underpass", label: msg("Underpass") },
  { kind: "piece", type: "tunnel-mouth-short", label: msg("Short tunnel mouth") },
  { kind: "piece", type: "tunnel-mouth", label: msg("Tunnel mouth") },
  { kind: "piece", type: "riser", label: msg("Riser") },
  { kind: "piece", type: "buffer", label: msg("Buffer") },
  { kind: "piece", type: "buffer-turnback", label: msg("Turnback") },
  { kind: "piece", type: "balloon-loop", label: msg("Balloon loop") },
];

/** A caboose's tray detail in Game mode: at a train's tail it makes the train a tenth faster (`CABOOSE_BONUS`). */
export const CABOOSE_DETAIL = msg("Makes its train a bit faster");

export const TRAIN_ITEMS: TrayItem[] = [
  { kind: "train", cars: ["engine", "hopper", "passenger", "caboose"], label: msg("Full train") },
  { kind: "train", cars: ["engine", "timber", "timber", "timber"], label: msg("Flatbed train") },
  { kind: "train", cars: ["engine"], label: msg("Engine") },
  { kind: "train", cars: ["engine"], looks: ["tank"], label: msg("Tank engine") },
  { kind: "train", cars: ["engine"], looks: ["diesel"], label: msg("Diesel") },
  { kind: "train", cars: ["engine"], looks: ["electric"], label: msg("Electric") },
  { kind: "train", cars: ["engine"], looks: ["express"], label: msg("Express") },
  { kind: "train", cars: ["engine"], looks: ["goods"], label: msg("Goods engine") },
  { kind: "train", cars: ["engine"], looks: ["rack"], label: msg("Rack engine") },
  // (Game mode's once Metro is learned: a motor car and two cars, as one.)
  { kind: "train", cars: ["engine", "passenger", "passenger"], looks: ["metro", "metro", "metro"], label: msg("Metro train"), unlearned: "hide" },
  // (Game mode's once its grand project is finished: a gift, src/game/grand.ts.)
  { kind: "train", cars: ["engine", "passenger", "passenger"], looks: ["royal", "royal", "royal"], label: msg("Royal Train"), unlearned: "hide" },
  { kind: "train", cars: ["engine", "passenger", "passenger", "passenger"], looks: ["flyer", "flyer", "flyer", "flyer"], label: msg("The Flyer"), unlearned: "hide" },
  { kind: "train", cars: ["hopper"], label: msg("Hopper") },
  { kind: "train", cars: ["timber"], label: msg("Flatbed wagon") },
  { kind: "train", cars: ["van"], label: msg("Goods van") },
  // (Game mode's once Dairy farm is learned.)
  { kind: "train", cars: ["tanker"], label: msg("Milk tank wagon"), unlearned: "hide" },
  // (Game mode's once Cold van is learned.)
  { kind: "train", cars: ["reefer"], label: msg("Cold van"), unlearned: "hide" },
  // (Game mode's once Car carrier is learned.)
  { kind: "train", cars: ["carrier"], label: msg("Car carrier"), unlearned: "hide" },
  // (Game mode's once Tank wagons is learned.)
  { kind: "train", cars: ["oiltank"], label: msg("Tank wagon"), unlearned: "hide" },
  // (Game mode's once Breakdown crane is learned.)
  { kind: "train", cars: ["crane"], label: msg("Breakdown crane"), unlearned: "hide" },
  // (Game mode's once Post office is learned.)
  { kind: "train", cars: ["mailvan"], label: msg("Mail van"), unlearned: "hide" },
  // (Game mode's once Sorting van is learned.)
  { kind: "train", cars: ["sortvan"], label: msg("Sorting van"), unlearned: "hide" },
  // (Game mode's once Circus is learned: two, a gift.)
  { kind: "train", cars: ["cage"], label: msg("Circus cage"), unlearned: "hide" },
  // (Game mode's once Scenery kit is learned.)
  { kind: "train", cars: ["cleaner"], label: msg("Track cleaner"), unlearned: "hide" },
  { kind: "train", cars: ["passenger"], label: msg("Coach") },
  { kind: "train", cars: ["passenger"], looks: ["dining"], label: msg("Dining car") },
  { kind: "train", cars: ["passenger"], looks: ["sleeper"], label: msg("Sleeper") },
  { kind: "train", cars: ["passenger"], looks: ["double-decker"], label: msg("Double-decker") },
  { kind: "train", cars: ["passenger"], looks: ["first-class"], label: msg("First class") },
  { kind: "train", cars: ["passenger"], looks: ["observation"], label: msg("Observation car") },
  { kind: "train", cars: ["caboose"], label: msg("Caboose"), gameDetail: CABOOSE_DETAIL },
  { kind: "train", cars: ["caboose"], looks: ["bay-window"], label: msg("Bay caboose"), gameDetail: CABOOSE_DETAIL },
];

/** A shelf of the tray: a few related items behind one button. */
export interface TrayGroup {
  label: Msg;
  items: TrayItem[];
  /** Shown in these modes only (default: wherever its tab is). */
  modes?: readonly GameMode[];
  /**
   * Game mode: what's learned comes first, the Locked ones after, each in its own order (the Industries shelf: thirty
   * long, a new research's industry was found past a row of Locked ones. QA 2026-11-05 #7).
   */
  knownFirst?: boolean;
  /**
   * Game mode: shown only once something on it is learned (its Locked ones with it). A new game's Industries tab has
   * the one shelf, the workshop's, and so opens straight onto it.
   */
  whenKnown?: boolean;
  /** What's on it, in a line: shown with its name on a long press (a finger) or hover (a mouse). */
  hint?: Msg;
}

const pieces = (...types: PieceTypeId[]) => types.map((t) => TRACK_ITEMS.find((i) => i.kind === "piece" && i.type === t && !i.auto)!);

export const TRACK_GROUPS: TrayGroup[] = [
  { label: msg("Straight"), items: [TRACK_ITEMS[0], ...pieces("straight-288", "straight-216", "straight-144", "straight-108", "straight-54", "straight-36", "double-straight")] },
  { label: msg("Curve"), items: pieces("curve-large", "curve-small", "curve-wide", "s-curve", "s-curve-short", "double-curve") },
  { label: msg("Switch"), items: pieces("switch", "switch-y", "switch-3way", "switch-3way-double", "crossover", "split", "wye", "crossing", "crossing-45", "slip-single", "slip-double") },
  // (Its own shelf, not the end of Switch: the user found it "very tucked away" there.)
  { label: msg("Signals"), items: [SIGNAL_ITEM, ONE_WAY_SIGNAL_ITEM] },
  { label: msg("Ups & downs"), items: pieces("ramp", "ramp-curve", "ramp-curve-small", "ramp-curve-wide", "riser", "rack", "rack-short") },
  // Game mode's Landscaping (a research): raise or lower a square a step, for coins (src/game/landscaping.ts). Beside the
  // ramps, as what you'd reach for to meet a hill. (Sandbox's are on its Land tab, free.)
  { label: msg("Landscaping"), items: [{ kind: "tool", tool: "raise", label: msg("Raise") }, { kind: "tool", tool: "lower", label: msg("Lower") }], modes: ["game"] },
  { label: msg("Ends"), items: pieces("buffer", "buffer-turnback", "balloon-loop", "balloon-loop-small") },
  // (No adapters or dog-bone joiner: any two ends join now. Old maps' adapters and joiners still load.)
];

export const TRAIN_GROUPS: TrayGroup[] = [
  // Made-up trains: Sandbox only. In Game mode a train is made up from its parts (an engine, then its wagons), so no
  // ready-made set picks the cars for the player.
  { label: msg("Trains"), items: TRAIN_ITEMS.slice(0, 2), modes: ["sandbox"] },
  { label: msg("Engines"), items: TRAIN_ITEMS.filter((i) => i.kind === "train" && i.cars.length === 1 && i.cars[0] === "engine") },
  { label: msg("Metro"), items: TRAIN_ITEMS.filter((i) => i.kind === "train" && i.looks?.[0] === "metro") },
  // Grand projects' gifts, each once it's given (`unlearned`: hidden till then).
  { label: msg("Special trains"), items: TRAIN_ITEMS.filter((i) => i.kind === "train" && (i.looks?.[0] === "royal" || i.looks?.[0] === "flyer")), modes: ["game"] },
  { label: msg("Wagons"), items: TRAIN_ITEMS.filter((i) => i.kind === "train" && i.cars.length === 1 && (i.cars[0] === "hopper" || i.cars[0] === "timber" || i.cars[0] === "van" || i.cars[0] === "tanker" || i.cars[0] === "reefer" || i.cars[0] === "carrier" || i.cars[0] === "mailvan" || i.cars[0] === "sortvan" || i.cars[0] === "oiltank" || i.cars[0] === "crane" || i.cars[0] === "cage" || i.cars[0] === "cleaner")) },
  { label: msg("Coaches"), items: TRAIN_ITEMS.filter((i) => i.kind === "train" && i.cars.length === 1 && (i.cars[0] === "passenger" || i.cars[0] === "caboose")) },
];

/**
 * Road pieces, on the Roads tab (in Game mode once Roads is learned; a piece whose own blueprint isn't learned yet, the
 * zebra's or the bridge's and ramps', stays off the tray: `unlearned`, by `ROAD_TECH`).
 */
export const ROAD_GROUPS: TrayGroup[] = [
  {
    label: msg("Roads"),
    items: [
      // Takes its shape from the roads around it, and reshapes them to meet it.
      { kind: "road", piece: "straight", label: msg("Road"), auto: true },
      { kind: "road", piece: "straight", label: msg("Straight") },
      { kind: "road", piece: "curve", label: msg("Bend") },
      { kind: "road", piece: "tee", label: msg("T-junction") },
      { kind: "road", piece: "cross", label: msg("Crossroads") },
      { kind: "road", piece: "end", label: msg("Dead end") },
      { kind: "road", piece: "zebra", label: msg("Zebra crossing"), unlearned: "hide" },
      { kind: "road", piece: "bridge", label: msg("Road bridge"), unlearned: "hide" },
      // Either half: the one that fits where it's dropped (see RoadPlacer.fit).
      { kind: "road", piece: "ramp-low", label: msg("Ramp"), unlearned: "hide" },
    ],
  },
];

/** The track bridges: a shelf of the Track tab (with the catalogue's decorative bridges after it, in Sandbox). */
export const BRIDGE_GROUPS: TrayGroup[] = [{ label: msg("Bridges"), items: pieces("bridge", "bridge-curve", "viaduct", "underpass", "tunnel-mouth-short", "tunnel-mouth") }];

const depot = (type: PieceTypeId, label: Msg): TrayItem => ({ kind: "piece", type, label });

/**
 * Industries the player builds (Game mode): depot pieces placed like track, on shelves by what they make (spec
 * 2026-12-01-tray-shelves.md: one shelf of 36 was "too many things"). A shelf shows once something on it is learned
 * (`whenKnown`), its learned ones first, the rest Locked after them.
 */
export const INDUSTRY_GROUPS: TrayGroup[] = [
  {
    label: msg("Wood & crafts"),
    hint: msg("Trees to planks, and the crafts that use them: furniture, paint, toys"),
    knownFirst: true,
    whenKnown: true,
    items: [depot("depot-forest", msg("Harvester")), depot("depot-sawmill", msg("Sawmill")), depot("depot-carpenter", msg("Carpenter's yard")), depot("depot-flowers", msg("Flower field")), depot("depot-dyeworks", msg("Dye works")), depot("depot-toyworks", msg("Toy workshop"))],
  },
  {
    label: msg("Farms & food"),
    hint: msg("Fields, farms and orchards, and the kitchens that make their food"),
    knownFirst: true,
    whenKnown: true,
    items: [
      depot("depot-farm", msg("Farm yard")),
      depot("depot-mill", msg("Mill")),
      depot("depot-dairy", msg("Dairy farm")),
      depot("depot-bakery", msg("Bakery")),
      depot("depot-orchard", msg("Orchard")),
      // (On the tray only once the far shore's old one is restored.)
      { kind: "piece", type: "depot-cocoagrove", label: msg("Cocoa orchard"), unlearned: "hide" },
      depot("depot-juicer", msg("Juice works")),
      depot("depot-creamery", msg("Creamery")),
      depot("depot-icecream", msg("Ice cream factory")),
      depot("depot-beet", msg("Sugar beet field")),
      depot("depot-jam", msg("Jam kitchen")),
      depot("depot-chocolate", msg("Chocolate factory")),
    ],
  },
  {
    label: msg("Mines & works"),
    hint: msg("Stone, coal, ore, oil and water from the ground, and the works that use them"),
    knownFirst: true,
    whenKnown: true,
    items: [
      depot("depot-quarry", msg("Quarry")),
      depot("depot-mine", msg("Mine")),
      depot("depot-foundry", msg("Foundry")),
      depot("depot-brickworks", msg("Brickworks")),
      depot("depot-glassworks", msg("Glassworks")),
      depot("depot-smithy", msg("Smithy")),
      depot("depot-carworks", msg("Car factory")),
      depot("depot-oilwell", msg("Oil well")),
      depot("depot-waterpump", msg("Water pump")),
    ],
  },
  {
    label: msg("Town & power"),
    hint: msg("Your workshop and schools, post offices, and power for electric trains"),
    knownFirst: true,
    whenKnown: true,
    items: [
      depot("depot-workshop", msg("Workshop")),
      depot("depot-school", msg("School")),
      depot("depot-postoffice", msg("Post office")),
      depot("depot-power", msg("Power station")),
      { kind: "prop", asset: "mech-wind-turbine", label: msg("Wind turbine"), unlearned: "hide" },
      { kind: "prop", asset: "mech-radio-mast", label: msg("Radio mast"), unlearned: "hide" },
    ],
  },
];

/**
 * Sandbox's industries (free, as everything there): the goods chains' makers and users, and a warehouse. Not the
 * workshop or school (Game mode's research and building), nor the harbour (Game mode's boats), nor the chocolate factory
 * (its cocoa comes by boat, or from the far shore: no sea here). Each works from what's
 * around it, as in Game mode (a harvester by trees, a farm yard by a field); its card says what it lacks.
 */
export const SANDBOX_INDUSTRY_GROUPS: TrayGroup[] = [
  {
    label: msg("Industries"),
    items: [...INDUSTRY_GROUPS.flatMap((g) => g.items), depot("depot-warehouse", msg("Warehouse"))].filter((i) => i.kind === "piece" && !["depot-workshop", "depot-school", "depot-chocolate", "depot-cocoagrove"].includes(i.type)),
  },
];

/** A kit piece on Game mode's tray: hidden till its blueprint is learned (see `THING_RULES` for which). */
const kit = (type: PieceTypeId, label: Msg): TrayItem => ({ kind: "piece", type, label, unlearned: "hide" });
const furniture = (asset: string, label: Msg): TrayItem => ({ kind: "prop", asset, label, unlearned: "hide" });

/**
 * Game mode's railway kits (src/track/kits.ts) and lineside furniture: the track kits on the Track tab, buildings and
 * services beside the industries. Each shows once its blueprint is learned (Sandbox has them all on its catalogue
 * shelves instead).
 */
export const GAME_TRACK_KITS: TrayGroup = {
  label: msg("Railway kit"),
  modes: ["game"],
  items: [
    // (The signal skins are a Signal's styles now, on its card: signals spec §4, §9.)
    kit("kit-turntable", msg("Turntable")),
    kit("kit-transfer-table", msg("Transfer table")),
    kit("kit-train-lift", msg("Train lift")),
    kit("kit-lift-bridge", msg("Lift bridge")),
    kit("kit-loop-the-loop", msg("Loop-the-loop")),
    kit("kit-buffer-stop-lamp", msg("Buffer stop")),
  ],
};
export const GAME_KIT_GROUPS: TrayGroup[] = [
  {
    // Every stop that isn't a town's own station: halts, big stations and the gifts (Grand Central, given when it's
    // started in a City ★, src/game/grand.ts; the Royal shed), and the bus stop that brings people to one.
    label: msg("Stations"),
    hint: msg("Halts and big stations: more stops where people get on, and a bus stop"),
    items: [
      kit("kit-country-halt", msg("Country halt")),
      kit("kit-platform-furnished", msg("Platform")),
      kit("kit-mountain-station", msg("Mountain station")),
      kit("kit-harbour-station", msg("Harbour station")),
      kit("kit-two-platform-station", msg("Two-platform station")),
      kit("kit-grand-terminus", msg("Terminus")),
      kit("kit-grand-central-1", msg("Grand Central")),
      kit("kit-royal-shed", msg("Royal shed")),
      kit("kit-lookout", msg("Lookout halt")),
      kit("kit-observatory", msg("Observatory")),
      kit("kit-metro-stop", msg("Metro stop")),
      furniture("scene-bus-stop", msg("Bus stop")),
    ],
  },
  {
    // The warehouse, and the yard machines: joined to a yard's track they speed its crane (src/economy/yard-machines.ts).
    label: msg("Loading"),
    hint: msg("A warehouse to store goods, and machines that load trains faster beside a yard"),
    knownFirst: true,
    whenKnown: true,
    items: [
      depot("depot-warehouse", msg("Warehouse")),
      kit("kit-log-loader", msg("Log loader")),
      kit("kit-grain-elevator", msg("Grain elevator")),
      kit("kit-drop-hopper", msg("Drop hopper")),
      kit("kit-goods-shed", msg("Goods shed")),
      kit("kit-gantry-crane", msg("Gantry crane")),
      kit("kit-magnet-crane", msg("Magnet crane")),
      kit("kit-harbour-crane", msg("Harbour crane")),
      kit("kit-cargo-conveyor", msg("Conveyor")),
      kit("kit-tipping-dump", msg("Wagon tipper")),
      kit("kit-coal-chute", msg("Coal chute")),
    ],
  },
  {
    // The engine services top an engine up (`TOPPED_UP`, src/economy/kit-stops.ts).
    label: msg("Engine sheds"),
    hint: msg("Sheds for your engines, and water, coal and fuel stops that top them up"),
    items: [
      kit("kit-engine-shed", msg("Engine shed")),
      kit("kit-water-tower", msg("Water tower")),
      kit("kit-coal-stage", msg("Coal stage")),
      kit("kit-water-crane", msg("Water crane")),
      kit("kit-coaling-crane", msg("Coaling crane")),
      kit("kit-roundhouse-segment", msg("Roundhouse")),
      kit("kit-fuel-station", msg("Fuel station")),
    ],
  },
  {
    // Water and air: the harbour and its ships, a landing for the barges (bought on its card), a ferry slip, a
    // lighthouse by a harbour; the airport and the airship's mast.
    label: msg("Sea & air"),
    hint: msg("Harbours, river boats and ferries, airports and airships"),
    knownFirst: true,
    whenKnown: true,
    items: [
      depot("depot-harbour", msg("Harbour")),
      kit("kit-landing", msg("River landing")),
      kit("kit-boatyard", msg("Boatyard")),
      kit("kit-shipyard", msg("Shipyard")),
      kit("kit-ferry-slip", msg("Ferry slip")),
      furniture("bldg-lighthouse", msg("Lighthouse")),
      depot("depot-airport", msg("Airport")),
      depot("depot-mast", msg("Airship mast")),
    ],
  },
  {
    label: msg("Signal boxes"),
    hint: msg("Tap a signal box to work the points and signals near it; poles reach further"),
    items: [furniture("bldg-signal-box", msg("Signal box")), furniture("mech-lever-frame", msg("Lever frame")), furniture("mech-telegraph-pole", msg("Telegraph pole"))],
  },
  {
    label: msg("Scenery"),
    hint: msg("For looks: gates, a train wash, clocks, and barriers for level crossings"),
    items: [
      kit("kit-castle-gate", msg("Castle gate")),
      kit("kit-train-wash", msg("Train wash")),
      kit("kit-weighbridge", msg("Weighbridge")),
      furniture("bldg-station-clock", msg("Station clock")),
      furniture("mech-whistle-post", msg("Whistle post")),
      furniture("mech-level-crossing", msg("Level crossing")),
      furniture("mech-gated-crossing", msg("Gated crossing")),
    ],
  },
];

/** Game mode's Industries tab, in order: the industries by what they make, then the railway's buildings. */
export const GAME_INDUSTRY_TAB: TrayGroup[] = [...INDUSTRY_GROUPS, ...GAME_KIT_GROUPS];

/** Every industry the player builds in Game mode (the depots on the Industries tab, and the two props among them). */
export const INDUSTRY_ITEMS: TrayItem[] = GAME_INDUSTRY_TAB.flatMap((g) => g.items).filter((i) => (i.kind === "piece" && i.type.startsWith("depot-")) || (i.kind === "prop" && (i.asset === "mech-wind-turbine" || i.asset === "mech-radio-mast")));

/** The Industries tab's shelf holding this tray key (`trayKey`: "piece:depot-mill"), for a guide to open; else undefined. */
export function shelfOf(key: string): string | undefined {
  return GAME_INDUSTRY_TAB.find((g) => g.items.some((i) => trayKey(i) === key))?.label;
}

/**
 * What a shelf shows now: its items but those hidden till learned (`unlearned: "hide"`, by `known`), the learned ones
 * first on a shelf that asks for it (`knownFirst`), and none of the shelves left empty. Game mode's first hour sees only what it can use, or will soon (locked pieces show "Locked").
 */
export function shownGroups(groups: readonly TrayGroup[], known: (item: TrayItem) => boolean): TrayGroup[] {
  return groups
    .map((g) => (g.items.some((i) => "unlearned" in i && i.unlearned === "hide") ? { ...g, items: g.items.filter((i) => !("unlearned" in i && i.unlearned === "hide") || known(i)) } : g))
    .map((g) => {
      if (!g.knownFirst) return g;
      const yes = g.items.filter(known);
      return yes.length === 0 || yes.length === g.items.length ? g : { ...g, items: [...yes, ...g.items.filter((i) => !known(i))] };
    })
    .filter((g) => g.items.length > 0 && (!g.whenKnown || g.items.some(known)));
}

/** A tab of the tray: its shelves, and the modes that show it. */
export interface TrayTab {
  id: string;
  label: Msg;
  modes: readonly GameMode[];
  groups: TrayGroup[];
  /** Shelves of catalogue models (Sandbox only), after `groups`: their code loads when the tab is first opened. */
  props?: readonly PropShelf[];
  /**
   * Things come out turned as set in the tray: show Turn (and, for track, Flip) while one of its shelves is open.
   * "turn" for props, which don't mirror.
   */
  orient?: "turn" | "turn-flip";
  /** Land editing is on while this tab is open. */
  land?: boolean;
  /** The player's favourites (★) come first, ahead of the shelves, on this tab. */
  favourites?: boolean;
  /** In Game mode, shown only once this blueprint is learned (the Roads tab: Roads). */
  gameTech?: string;
  /** Game mode's tabs: its picture, shown in place of the word only when the tabs don't fit beside the tools (a 360 px phone). */
  icon?: string;
}

const BOTH: readonly GameMode[] = ["sandbox", "game"];
const SANDBOX: readonly GameMode[] = ["sandbox"];
const GAME: readonly GameMode[] = ["game"];

export const TRAY_TABS: TrayTab[] = [
  { id: "track", label: msg("Track"), icon: "🛤️", modes: BOTH, groups: [...TRACK_GROUPS, ...BRIDGE_GROUPS, GAME_TRACK_KITS], props: BRIDGE_PROP_SHELVES, orient: "turn-flip", favourites: true },
  { id: "trains", label: msg("Trains"), icon: "🚂", modes: BOTH, groups: TRAIN_GROUPS, favourites: true },
  { id: "industries", label: msg("Industries"), icon: "🏭", modes: GAME, groups: GAME_INDUSTRY_TAB, orient: "turn-flip" },
  // Sandbox's: the industries alone (its kits are on the catalogue's shelves), free, to make goods chains with.
  { id: "industries", label: msg("Industries"), icon: "🏭", modes: SANDBOX, groups: SANDBOX_INDUSTRY_GROUPS, orient: "turn-flip" },
  ...PROP_TABS.map((t): TrayTab => ({ id: t.id, label: t.label, modes: SANDBOX, groups: [], props: t.shelves, orient: "turn" })),
  // (Game mode's once Roads is learned: spec 2026-10-31-roads.md. Its zebra, bridge and ramps wait for their blueprints.)
  { id: "roads", label: msg("Roads"), icon: "🛣️", modes: BOTH, groups: ROAD_GROUPS, orient: "turn", gameTech: "roads" },
  // Opening the Land tab switches land editing on; the tools act on the land itself.
  {
    id: "land",
    label: msg("Land"),
    modes: SANDBOX,
    land: true,
    groups: [
      {
        label: msg("Shape"),
        items: [
          { kind: "tool", tool: "move", label: msg("Move") },
          { kind: "tool", tool: "raise", label: msg("Raise") },
          { kind: "tool", tool: "lower", label: msg("Lower") },
        ],
      },
    ],
  },
];

/** The tabs a mode shows, in order (outside Sandbox, without catalogue models). */
export function trayTabs(mode: GameMode): TrayTab[] {
  const tabs = TRAY_TABS.filter((t) => t.modes.includes(mode)).map((t) => ({ ...t, groups: t.groups.filter((g) => !g.modes || g.modes.includes(mode)) }));
  if (mode === "sandbox") return tabs;
  // Outside Sandbox: no catalogue shelves (Game mode's kits and furniture are on its own shelves: `GAME_KIT_GROUPS`).
  return tabs.map((t) => ({ ...t, props: undefined }));
}

/**
 * Shelves of catalogue models as tray groups, named from the catalogue (loads the files they're in).
 * (Its names are listed for translation in src/catalogue/model-names.ts.)
 */
export async function propGroups(shelves: readonly PropShelf[]): Promise<TrayGroup[]> {
  const names = new Map<string, string>();
  await Promise.all(
    [...new Set(shelves.flatMap((s) => s.assets.map(fileOf)))].map(async (file) => {
      if (!file) return;
      for (const [id, asset] of await loadFile(file)) names.set(id, asset.trayLabel ?? asset.name);
    }),
  );
  return shelves.map((s) => ({ label: s.label, items: s.assets.filter((id) => names.has(id)).map((asset) => shelfItem(asset, names.get(asset)! as Msg)) }));
}

/**
 * What a shelf offers for a catalogue model: the kit piece that draws it, where there is one (taking it out holds a
 * piece, which trains use: see src/track/kits.ts), else the model as a prop. (Shelves are Sandbox's only.)
 */
export function shelfItem(asset: string, label: Msg): TrayItem {
  const kit = kitForAsset(asset);
  return kit ? { kind: "piece", type: kit, label } : { kind: "prop", asset, label };
}

/** Tray thumbnail key for an item. */
export function trayKey(item: TrayItem): string {
  if (item.kind === "piece") return `piece:${item.type}${item.auto ? ":auto" : ""}`;
  if (item.kind === "tool") return `tool:${item.tool}`;
  if (item.kind === "signal") return item.oneWay ? "signal:one-way" : "signal";
  if (item.kind === "road") return `road:${item.auto ? "auto" : item.piece}`;
  return item.kind === "prop" ? `prop:${item.asset}` : `train:${item.label}`;
}

/** Favourites before the player picks any: the pieces most lines are made of. */
export const DEFAULT_FAVOURITES: readonly string[] = ["piece:straight-216:auto", "piece:straight-144", "piece:curve-large", "piece:switch", "piece:buffer"];

/** Can this item be a favourite (a piece or a train, which come out of the tray)? */
export const canFavourite = (item: TrayItem): boolean => item.kind === "piece" || item.kind === "train";

/** The favourite items found among `groups`, in the order they were picked (keys from other tabs are left out). */
export function favouriteItems(keys: readonly string[], groups: readonly TrayGroup[]): TrayItem[] {
  const byKey = new Map<string, TrayItem>();
  for (const g of groups) for (const item of g.items) if (canFavourite(item)) byKey.set(trayKey(item), item);
  return keys.map((k) => byKey.get(k)).filter((i): i is TrayItem => i !== undefined);
}

/** Favourites with `key` added at the end, or taken out if it's there. */
export function toggleFavourite(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key];
}

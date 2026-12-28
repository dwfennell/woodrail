import { COIN_ICON } from "../economy/cargo";
import { iconCounts, type Bag } from "../economy/goods";
import { type Msg, msg, say } from "../i18n";
import type { CarKind, CarLook } from "../sim";
import type { PieceTypeId } from "../track";

/**
 * Everything the player can put on the map in Game mode, by one id: a track piece (`piece:switch`), a car
 * (`car:engine`) or a catalogue model placed as a prop (`prop:bldg-station-clock`: lineside furniture). Industries and
 * kits are track pieces too (`piece:depot-workshop`, `piece:kit-water-tower`).
 */
export type ThingId = `piece:${PieceTypeId}` | `car:${CarKind}` | `prop:${string}` | `look:${CarLook}`;

export const pieceThing = (type: PieceTypeId): ThingId => `piece:${type}`;
export const carThing = (kind: CarKind): ThingId => `car:${kind}`;
/** The thing an engine in this look is: a kind of its own (`look:diesel`), or the plain engine. */
export const engineThing = (look: CarLook): ThingId => (THING_RULES[`look:${look}`] ? `look:${look}` : "car:engine");
/** Is this thing an engine (any kind)? Every `look:` thing is one: a train's look is its engine's. */
export const isEngineThing = (id: ThingId): boolean => id === "car:engine" || id.startsWith("look:");
export const propThing = (asset: string): ThingId => `prop:${asset}`;

/** A school after the one your first village gives you: coins only. */
export const SCHOOL_COINS = 40;

/** What it takes to have one: made at the workshop from `cost`, once `tech` is learned. */
export interface ThingRule {
  readonly label: Msg;
  readonly cost: Bag;
  /** Coins it costs too, paid when the workshop starts making it (industry buildings). */
  readonly coins?: number;
  /** The blueprint that must be learned first (none: known from the start). */
  readonly tech?: string;
  /** Free and unlimited once its blueprint is learned (only a look: the crossing styles). Never made or counted. */
  readonly free?: true;
  /**
   * Given, never made (a special train's cars: late-game spec, "special trains are earned, never bought"): it comes
   * into the toy box once, when its blueprint is learned (`learnGift`), and the workshop and reward cards never offer it.
   */
  readonly gift?: true;
  /**
   * Only a look in Game mode (it moves, but nothing pays or runs better for it): made at the workshop, never handed
   * out in a town's growth crate (`crateFor`).
   */
  readonly looksOnly?: true;
}

/**
 * Things that cost goods, and the blueprint each needs. Anything not listed is free and unlimited, as in Sandbox
 * (plain straights, curves, buffers, adapters). One table read by the tray, the toy box, the workshop and the
 * blueprint board, so a new piece, wagon or industry is one row.
 */
export const THING_RULES: Partial<Record<ThingId, ThingRule>> = {
  "piece:buffer-turnback": { label: msg("Turnback"), cost: { planks: 1 } },
  "piece:switch": { label: msg("Switch"), cost: { planks: 3 }, tech: "switches" },
  "piece:switch-y": { label: msg("Y switch"), cost: { planks: 3 }, tech: "switches" },
  // A Signal is a mark, free once learned (signals spec §4): nothing to make at the workshop.
  "piece:signal": { label: msg("Signal"), cost: {}, tech: "routes", free: true },
  "piece:switch-3way": { label: msg("Three-way"), cost: { planks: 5 }, tech: "junctions" },
  "piece:crossing": { label: msg("Crossing"), cost: { planks: 3 }, tech: "junctions" },
  "piece:crossing-45": { label: msg("45° crossing"), cost: { planks: 3 }, tech: "junctions" },
  // Tech-tree T3 and T4: a three-way with a lever for each side; crossings that can also turn.
  "piece:switch-3way-double": { label: msg("Double three-way"), cost: { planks: 6 }, tech: "double-three-way" },
  "piece:slip-single": { label: msg("Single slip"), cost: { planks: 5 }, tech: "slips" },
  "piece:slip-double": { label: msg("Double slip"), cost: { planks: 6 }, tech: "slips" },
  "piece:crossover": { label: msg("Crossover"), cost: { planks: 5 }, tech: "junctions" },
  // A crossover's board without the line beside its single end: priced and learned as the crossover is.
  "piece:split": { label: msg("Split"), cost: { planks: 5 }, tech: "junctions" },
  "piece:wye": { label: msg("Wye"), cost: { planks: 4 }, tech: "junctions" },
  "piece:double-straight": { label: msg("Double track"), cost: { planks: 2 }, tech: "junctions" },
  "piece:double-curve": { label: msg("Double curve"), cost: { planks: 2 }, tech: "junctions" },
  "piece:balloon-loop": { label: msg("Balloon loop"), cost: { planks: 3 }, tech: "junctions" },
  "piece:balloon-loop-small": { label: msg("Small loop"), cost: { planks: 3 }, tech: "junctions" },
  "piece:ramp": { label: msg("Ramp"), cost: { planks: 2 }, tech: "bridges" },
  "piece:ramp-curve": { label: msg("Curved ramp"), cost: { planks: 2 }, tech: "bridges" },
  "piece:ramp-curve-small": { label: msg("Tight curved ramp"), cost: { planks: 2 }, tech: "bridges" },
  "piece:ramp-curve-wide": { label: msg("Wide curved ramp"), cost: { planks: 2 }, tech: "bridges" },
  "piece:riser": { label: msg("Riser"), cost: { planks: 1 }, tech: "bridges" },
  "piece:bridge": { label: msg("Bridge"), cost: { planks: 4 }, tech: "bridges" },
  "piece:bridge-curve": { label: msg("Curved bridge"), cost: { planks: 5 }, tech: "bridges" },
  // Tech tree 5: a bridge twice as long on four stone arches, for valleys and rivers. Stone from the quarries, and coins.
  "piece:viaduct": { label: msg("Stone viaduct"), cost: { planks: 4, stone: 4 }, coins: 30, tech: "viaduct" },
  // Dug, not made: a bridge one level up over a line digs one by itself (`planUnderpass`). Free once bridges are known.
  "piece:underpass": { label: msg("Underpass"), cost: {}, tech: "bridges", free: true },
  // Dug as much as made: coins for the digging (a tunnel takes two). A short one goes a level down, under a hill; a
  // long one two, under the felt (and anything on it).
  "piece:tunnel-mouth-short": { label: msg("Short tunnel mouth"), cost: { planks: 1 }, coins: 20, tech: "tunnels" },
  // The rack (Mountain railway): a steep ramp only a rack engine climbs, and the lookout halt on a hilltop.
  "piece:rack": { label: msg("Rack"), cost: { planks: 3 }, coins: 20, tech: "rack" },
  "piece:rack-short": { label: msg("Short rack"), cost: { planks: 2 }, coins: 10, tech: "rack" },
  "piece:kit-lookout": { label: msg("Lookout halt"), cost: { planks: 6 }, coins: 40, tech: "rack" },
  // Tech tree 5: the observatory, a lookout's kind of stop for stargazers. Iron for its dome and telescope.
  "piece:kit-observatory": { label: msg("Observatory"), cost: { planks: 10, iron: 4 }, coins: 120, tech: "observatory" },
  // The metro (spec 2026-11-04-rail-types.md §2): dear on purpose. A stop (its platform dug two levels under a town,
  // its entrance on the town's ground) and the metro train (its motor car; its two coaches besides).
  "piece:kit-metro-stop": { label: msg("Metro stop"), cost: { planks: 10, iron: 25 }, coins: 600, tech: "metro" },
  "look:metro": { label: msg("Metro train"), cost: { planks: 12, iron: 15 }, coins: 400, tech: "metro" },
  // The Royal Train: given when its grand project is finished (src/game/grand.ts), never made. One.
  "look:royal": { label: msg("Royal Train"), cost: {}, gift: true },
  // The Flyer: the same, its own project's.
  "look:flyer": { label: msg("The Flyer"), cost: {}, gift: true },
  "piece:tunnel-mouth": { label: msg("Tunnel mouth"), cost: { planks: 2 }, coins: 30, tech: "tunnels" },
  // Each kind of engine is a thing of its own, made and counted apart (`engineThing`): a tank engine in the toy box
  // is never put down as a diesel. `car:engine` is the plain one. All cost the same; the better ones cost research.
  "car:engine": { label: msg("Engine"), cost: { planks: 6 } },
  "look:tank": { label: msg("Tank engine"), cost: { planks: 6 }, tech: "tank" },
  "look:diesel": { label: msg("Diesel"), cost: { planks: 6 }, tech: "diesel" },
  "look:electric": { label: msg("Electric engine"), cost: { planks: 6 }, tech: "electric" },
  "look:express": { label: msg("Express engine"), cost: { planks: 6 }, tech: "express" },
  "look:goods": { label: msg("Goods engine"), cost: { planks: 6 }, tech: "goods-engine" },
  "look:rack": { label: msg("Rack engine"), cost: { planks: 6 }, tech: "rack" },
  "car:timber": { label: msg("Flatbed wagon"), cost: { planks: 3 } },
  "car:hopper": { label: msg("Hopper"), cost: { planks: 3 }, tech: "farming" },
  "car:passenger": { label: msg("Coach"), cost: { planks: 4 }, tech: "passengers" },
  "car:caboose": { label: msg("Caboose"), cost: { planks: 2 }, tech: "brake-vans" },
  "car:van": { label: msg("Van"), cost: { planks: 3 }, tech: "mills" },
  "car:tanker": { label: msg("Milk tank wagon"), cost: { planks: 3 }, tech: "dairy" },
  "car:reefer": { label: msg("Cold van"), cost: { planks: 4 }, tech: "reefer" },
  "car:carrier": { label: msg("Car carrier"), cost: { planks: 3, iron: 2 }, tech: "car-carrier" },
  "car:oiltank": { label: msg("Tank wagon"), cost: { planks: 3 }, tech: "tankers" },
  "car:crane": { label: msg("Breakdown crane"), cost: { planks: 8 }, tech: "breakdown" },
  "car:mailvan": { label: msg("Mail van"), cost: { planks: 3 }, tech: "post-office" },
  // (Dearer than a mail van: it sorts on the move, so it needs no post office stop.)
  "car:sortvan": { label: msg("Sorting van"), cost: { planks: 5 }, tech: "mail" },
  // The circus train's cages: a gift, two of them, when Circus is learned (src/game/circus.ts).
  "car:cage": { label: msg("Circus cage"), cost: {}, tech: "circus", gift: true },
  "piece:depot-workshop": { label: msg("Workshop"), cost: { planks: 12 } },
  // Industry buildings cost coins as well as goods: what towns pay you builds the economy.
  "piece:depot-sawmill": { label: msg("Sawmill"), cost: { planks: 10 }, coins: 300, tech: "sawmills" },
  "piece:depot-forest": { label: msg("Harvester"), cost: { planks: 5 }, coins: 150, tech: "harvesters" },
  "piece:depot-farm": { label: msg("Farm yard"), cost: { planks: 6 }, coins: 90, tech: "farming" },
  "piece:depot-mill": { label: msg("Mill"), cost: { planks: 8 }, coins: 400, tech: "mills" },
  // The dairy chain and the orchard (tech-tree I3, I4): mostly coins, as the spec asks of new nodes.
  "piece:depot-dairy": { label: msg("Dairy farm"), cost: { planks: 8 }, coins: 180, tech: "dairy" },
  "piece:depot-bakery": { label: msg("Bakery"), cost: { planks: 10 }, coins: 260, tech: "bakery" },
  "piece:depot-orchard": { label: msg("Orchard"), cost: { planks: 6 }, coins: 150, tech: "orchard" },
  // (A gift: on the tray only once the far shore's old one is restored, for half this. spec 2026-12-24-far-shore.md.)
  "piece:depot-cocoagrove": { label: msg("Cocoa orchard"), cost: { planks: 8 }, coins: 300, tech: "chocolate", gift: true },
  // The next nodes (tech-tree spec, 2026-11-02): chains past the farm and the mine, mostly coins.
  "piece:depot-juicer": { label: msg("Juice works"), cost: { planks: 8 }, coins: 200, tech: "juice" },
  "piece:depot-creamery": { label: msg("Creamery"), cost: { planks: 10 }, coins: 240, tech: "creamery" },
  "piece:depot-icecream": { label: msg("Ice cream factory"), cost: { planks: 12 }, coins: 360, tech: "ice-cream" },
  "piece:depot-brickworks": { label: msg("Brickworks"), cost: { planks: 10 }, coins: 320, tech: "brickworks" },
  "piece:depot-postoffice": { label: msg("Post office"), cost: { planks: 8 }, coins: 180, tech: "post-office" },
  "piece:depot-carworks": { label: msg("Car factory"), cost: { planks: 12, iron: 4 }, coins: 420, tech: "car-factory" },
  // Tank wagons' wells (Tank wagons): oil anywhere, water by a river or lake.
  "piece:depot-oilwell": { label: msg("Oil well"), cost: { planks: 8 }, coins: 220, tech: "tankers" },
  "piece:depot-waterpump": { label: msg("Water pump"), cost: { planks: 6 }, coins: 160, tech: "tankers" },
  // The goods chains (2026-11-04): mostly coins, as the spec asks of new nodes.
  "piece:depot-beet": { label: msg("Sugar beet field"), cost: { planks: 6 }, coins: 150, tech: "sugar" },
  "piece:depot-jam": { label: msg("Jam kitchen"), cost: { planks: 10 }, coins: 260, tech: "jam" },
  "piece:depot-chocolate": { label: msg("Chocolate factory"), cost: { planks: 12 }, coins: 380, tech: "chocolate" },
  "piece:depot-flowers": { label: msg("Flower field"), cost: { planks: 6 }, coins: 150, tech: "paint" },
  "piece:depot-dyeworks": { label: msg("Dye works"), cost: { planks: 10 }, coins: 240, tech: "paint" },
  // Grand projects (src/game/grand.ts): glass for the Cathedral's stained glass, of coal.
  "piece:depot-glassworks": { label: msg("Glassworks"), cost: { planks: 10, stone: 6 }, coins: 300, tech: "glassworks" },
  "piece:depot-toyworks": { label: msg("Toy workshop"), cost: { planks: 14 }, coins: 440, tech: "toys" },
  "piece:depot-airport": { label: msg("Airport"), cost: { planks: 16, iron: 8 }, coins: 450, tech: "airport" },
  "piece:depot-mast": { label: msg("Airship mast"), cost: { planks: 8, iron: 4 }, coins: 250, tech: "airship" },
  "piece:depot-quarry": { label: msg("Quarry"), cost: { planks: 7 }, coins: 180, tech: "quarries" },
  "piece:depot-mine": { label: msg("Mine"), cost: { planks: 10 }, coins: 310, tech: "mines" },
  "piece:depot-foundry": { label: msg("Foundry"), cost: { planks: 15 }, coins: 480, tech: "foundry" },
  "piece:depot-carpenter": { label: msg("Carpenter's yard"), cost: { planks: 7 }, coins: 210, tech: "carpentry" },
  "piece:depot-smithy": { label: msg("Smithy"), cost: { planks: 8, iron: 4 }, coins: 260, tech: "smithy" },
  "piece:depot-power": { label: msg("Power station"), cost: { planks: 12, iron: 6 }, coins: 380, tech: "electricity" },
  "piece:depot-warehouse": { label: msg("Warehouse"), cost: { planks: 9 }, coins: 280, tech: "warehouses" },
  "piece:depot-harbour": { label: msg("Harbour"), cost: { planks: 15, stone: 10 }, coins: 480, tech: "harbours" },
  // Water transport (docs/superpowers/specs/2026-11-04-water-transport.md): a river landing for the barges, a ferry
  // slip for the train ferry, and a lighthouse by a harbour (ships call twice as often).
  "piece:kit-landing": { label: msg("River landing"), cost: { planks: 6 }, coins: 160, tech: "barges" },
  "piece:kit-boatyard": { label: msg("Boatyard"), cost: { planks: 8 }, coins: 180, tech: "barges" },
  "piece:kit-shipyard": { label: msg("Shipyard"), cost: { planks: 12, stone: 8 }, coins: 360, tech: "shipyards" },
  "piece:kit-ferry-slip": { label: msg("Ferry slip"), cost: { planks: 10, stone: 6 }, coins: 300, tech: "ferry" },
  "prop:bldg-lighthouse": { label: msg("Lighthouse"), cost: { planks: 6, stone: 6 }, tech: "lighthouse" },
  // The school, where blueprints are researched (src/game/research.ts): beside a town, one per town.
  "piece:depot-school": { label: msg("School"), cost: {}, coins: SCHOOL_COINS },

  // Railway kits (src/track/kits.ts) and lineside furniture in Game mode: each row names the blueprint that unlocks it
  // (docs/superpowers/specs/2026-10-17-track-props-design.md, "Game mode availability"). Priced against the pieces
  // like them: an engine service like a switch, a shed or roundhouse like the
  // workshop; planks only (kits make the railway, not the economy). Sandbox's cargo loaders and unloaders are here
  // as yard machines: in Game mode they're no depot (`syncIndustries`), so no endless heap and nothing vanishes, but
  // joined to a yard's track they speed its crane (src/economy/yard-machines.ts).
  // (No signal skins: the semaphore and colour light are a Signal's looks on its card, the colour light once
  // Electricity is learned (`signalStylesFor`, signal-hand.ts). The skin kits are Sandbox's alone.)
  // Engine shed: the shed, and engine services (steam engines stop at them for water or coal, and are topped up:
  // `TOPPED_UP`, src/economy/kit-stops.ts).
  "piece:kit-engine-shed": { label: msg("Engine shed"), cost: { planks: 12 }, tech: "engine-shed", looksOnly: true },
  "piece:kit-water-tower": { label: msg("Water tower"), cost: { planks: 4 }, tech: "engine-shed" },
  "piece:kit-coal-stage": { label: msg("Coal stage"), cost: { planks: 5 }, tech: "engine-shed" },
  "piece:kit-water-crane": { label: msg("Water crane"), cost: { planks: 3 }, tech: "engine-shed" },
  "piece:kit-coaling-crane": { label: msg("Coaling crane"), cost: { planks: 5 }, tech: "engine-shed" },
  // Turntable and roundhouse.
  "piece:kit-turntable": { label: msg("Turntable"), cost: { planks: 10 }, tech: "turntable" },
  "piece:kit-roundhouse-segment": { label: msg("Roundhouse"), cost: { planks: 12 }, tech: "turntable", looksOnly: true },
  "piece:kit-transfer-table": { label: msg("Transfer table"), cost: { planks: 8 }, tech: "turntable" },
  // Halts: more passenger stops for the town nearest them (`HALT_KITS`, src/game/world.ts).
  "piece:kit-country-halt": { label: msg("Country halt"), cost: { planks: 6 }, tech: "halts" },
  "piece:kit-mountain-station": { label: msg("Mountain station"), cost: { planks: 8 }, tech: "halts" },
  "piece:kit-harbour-station": { label: msg("Harbour station"), cost: { planks: 8 }, tech: "halts" },
  "piece:kit-platform-furnished": { label: msg("Platform"), cost: { planks: 4 }, tech: "halts" },
  // Scenery kit: sights on the line with small behaviours, and the furniture beside it.
  "piece:kit-castle-gate": { label: msg("Castle gate"), cost: { planks: 8 }, tech: "scenery", looksOnly: true },
  "piece:kit-train-wash": { label: msg("Train wash"), cost: { planks: 5 }, tech: "scenery", looksOnly: true },
  "piece:kit-weighbridge": { label: msg("Weighbridge"), cost: { planks: 4 }, tech: "scenery", looksOnly: true },
  "car:cleaner": { label: msg("Track cleaner"), cost: { planks: 3 }, tech: "scenery", looksOnly: true },
  "prop:bldg-station-clock": { label: msg("Station clock"), cost: { planks: 2 }, tech: "scenery", looksOnly: true },
  "prop:mech-whistle-post": { label: msg("Whistle post"), cost: { planks: 1 }, tech: "scenery", looksOnly: true },
  // Signal boxes (tech tree 4): the box and lever frame (from the Scenery kit before), and the Telegraph's poles.
  "prop:bldg-signal-box": { label: msg("Signal box"), cost: { planks: 4 }, tech: "signal-boxes" },
  "prop:mech-lever-frame": { label: msg("Lever frame"), cost: { planks: 2 }, tech: "signal-boxes" },
  "prop:mech-telegraph-pole": { label: msg("Telegraph pole"), cost: { planks: 1 }, tech: "telegraph" },
  // A spark of power with no coal (src/game/power.ts): only on a hilltop.
  "prop:mech-wind-turbine": { label: msg("Wind turbine"), cost: { planks: 4, iron: 2 }, coins: 60, tech: "wind" },
  // In a town, with a spark of power: more people come to its stations (src/game/radio.ts).
  "prop:mech-radio-mast": { label: msg("Radio mast"), cost: { planks: 4, iron: 3 }, coins: 120, tech: "radio" },
  // Big stations: passenger stops of their own (looks only for now: not a town's halt).
  "piece:kit-two-platform-station": { label: msg("Two-platform station"), cost: { planks: 10 }, tech: "big-stations" },
  "piece:kit-grand-terminus": { label: msg("Grand terminus"), cost: { planks: 14 }, tech: "big-stations" },
  // Grand Central (a grand project, src/game/grand.ts): given as it's started in a City ★, never made; a kit per
  // build stage, the one placed retyped (and the toy box's count moved along) as each stage is done.
  "piece:kit-grand-central-1": { label: msg("Grand Central"), cost: {}, gift: true },
  // The Royal shed (the Royal Train's reward, src/game/royal.ts): given with it, never made.
  "piece:kit-royal-shed": { label: msg("Royal shed"), cost: {}, gift: true },
  "piece:kit-grand-central-2": { label: msg("Grand Central"), cost: {}, gift: true },
  "piece:kit-grand-central-3": { label: msg("Grand Central"), cost: {}, gift: true },
  // Fun track.
  "piece:kit-train-lift": { label: msg("Train lift"), cost: { planks: 10 }, tech: "fun-track" },
  // Tech tree 5: the line over a river at the ground, its span lifting for boats. Iron for the towers, and coins.
  "piece:kit-lift-bridge": { label: msg("Lift bridge"), cost: { planks: 6, iron: 2 }, coins: 60, tech: "lift-bridge" },
  "piece:kit-loop-the-loop": { label: msg("Loop-the-loop"), cost: { planks: 8 }, tech: "fun-track", looksOnly: true },
  "piece:kit-buffer-stop-lamp": { label: msg("Buffer stop with a lamp"), cost: { planks: 2 }, tech: "fun-track", looksOnly: true },
  // Fuel stop.
  "piece:kit-fuel-station": { label: msg("Fuel station"), cost: { planks: 5 }, tech: "fuel-stop" },
  // Loading kits and big cranes: yard machines, joined to a yard's track they speed its crane (src/economy/yard-machines.ts).
  "piece:kit-log-loader": { label: msg("Log loader"), cost: { planks: 5 }, tech: "loading-kits" },
  "piece:kit-grain-elevator": { label: msg("Grain elevator"), cost: { planks: 5 }, tech: "loading-kits" },
  "piece:kit-drop-hopper": { label: msg("Drop hopper"), cost: { planks: 4 }, tech: "loading-kits" },
  "piece:kit-goods-shed": { label: msg("Goods shed"), cost: { planks: 6 }, tech: "loading-kits" },
  "piece:kit-gantry-crane": { label: msg("Gantry crane"), cost: { planks: 8 }, tech: "big-cranes" },
  "piece:kit-magnet-crane": { label: msg("Magnet crane"), cost: { planks: 8 }, tech: "big-cranes" },
  "piece:kit-harbour-crane": { label: msg("Harbour crane"), cost: { planks: 8 }, tech: "big-cranes" },
  "piece:kit-cargo-conveyor": { label: msg("Conveyor"), cost: { planks: 6 }, tech: "big-cranes" },
  "piece:kit-tipping-dump": { label: msg("Wagon tipper"), cost: { planks: 6 }, tech: "big-cranes" },
  "piece:kit-coal-chute": { label: msg("Coal chute"), cost: { planks: 5 }, tech: "big-cranes" },
  // Crossing styles: only a look, so free once learned (Crossing gates, the Roads branch; Scenery kit's before).
  "prop:mech-level-crossing": { label: msg("Level crossing"), cost: {}, tech: "road-crossings", free: true },
  "prop:mech-gated-crossing": { label: msg("Gated crossing"), cost: {}, tech: "road-crossings", free: true },
  // Buses (roads spec D6): a bus stop beside a station brings a bus.
  "prop:scene-bus-stop": { label: msg("Bus stop"), cost: {}, tech: "buses", free: true },
};

/**
 * Cars in a look of their own that needs a blueprint (the passenger line's coaches, the express engine). Other looks
 * come with the car.
 */
export const LOOK_TECH: Partial<Record<CarLook, string>> = { dining: "dining", "first-class": "first-class", "double-decker": "double-decker", express: "express", tank: "tank", diesel: "diesel", electric: "electric", goods: "goods-engine", rack: "rack", metro: "metro", sleeper: "sleeper", observation: "observation" };

/** A thing's whole price, for cards, by icon as tickets show it: "12\uE000 30🪙" ("free" if nothing). */
export function costText(rule: Pick<ThingRule, "cost" | "coins">): string {
  return [iconCounts(rule.cost), rule.coins ? `${rule.coins}${COIN_ICON}` : ""].filter(Boolean).join(" ") || "free";
}

/** What a new game's toy box holds: enough for a first timber train, its turnbacks and a workshop. */
export const STARTING_BOX: Partial<Record<ThingId, number>> = {
  "car:engine": 1,
  "car:timber": 3,
  "piece:buffer-turnback": 2,
  "piece:depot-workshop": 1,
};

export const ruleOf = (id: ThingId): ThingRule | undefined => THING_RULES[id];

/** A thing's name as a label ("Switch"), in the player's language. */
export const thingName = (id: ThingId): string => {
  const rule = THING_RULES[id];
  return rule ? say(rule.label) : id;
};

/**
 * Free and unlimited (not counted in the toy box)? Anything without a rule, and what's free once learned (a crossing
 * style). Whether it's known yet is `Progress.knows`.
 */
export const isFree = (id: ThingId): boolean => THING_RULES[id]?.free !== undefined || !THING_RULES[id];

/** Only a look in Game mode (see `ThingRule.looksOnly`): never in a growth crate. */
export const isLooksOnly = (id: ThingId): boolean => THING_RULES[id]?.looksOnly === true;

/** Given once, never made (see `ThingRule.gift`). */
export const isGift = (id: ThingId): boolean => THING_RULES[id]?.gift === true;

/** A tray item that puts things on the map: a piece, a train, or a catalogue model (a prop). */
export type ThingItem = { kind: "piece"; type: PieceTypeId } | { kind: "train"; cars: readonly CarKind[]; looks?: readonly CarLook[] } | { kind: "prop"; asset: string };

/** The things a tray item puts on the map, with how many of each (a train: its cars). */
export function thingsFor(item: ThingItem): Map<ThingId, number> {
  const out = new Map<ThingId, number>();
  if (item.kind === "piece") out.set(pieceThing(item.type), 1);
  else if (item.kind === "prop") out.set(propThing(item.asset), 1);
  else {
    // (An engine is counted as its kind: a tank engine, the metro train's motor car.)
    item.cars.forEach((c, i) => {
      const id = c === "engine" ? engineThing(item.looks?.[i] ?? "classic") : carThing(c);
      out.set(id, (out.get(id) ?? 0) + 1);
    });
  }
  return out;
}

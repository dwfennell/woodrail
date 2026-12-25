import { CARGO, CARRIES, GOODS_ICON, type CargoKind } from "../economy/cargo";
import { carriesLine } from "../economy/wagons";
import { RECIPES, type DepotRole } from "../economy/economy";
import type { Bag } from "../economy/goods";
import { ENGINES, type EngineKind } from "../game/engines";
import { speedWord } from "../game/train-summary";
import { LIFT_NAME } from "../game/lift-notice";
import { INDUSTRY_ROLE } from "../game/world";
import type { CarKind, CarLook } from "../sim";
import { isFit, isJoin, isKit, KITS, SECRET_KINDS, SECRET_NAMES, secretKitOf, type KitTypeId, type PieceTypeId } from "../track";
import type { TrayItem } from "./tray-catalogue";
import { capital, listed } from "../lib/words";

/**
 * What a thing is called, and a line on what it does: the piece card's title and hint (a placed piece tapped), and the
 * tray's details (a long press on a phone, hover with a mouse). Short and plain: a child reads it, and a card at
 * 360 px fits the detail in two lines (`DETAIL_MAX` characters).
 */
export interface ItemInfo {
  readonly name: string;
  readonly detail: string;
}

/** The longest a detail may be (two lines of the card's hint at 360 px). */
export const DETAIL_MAX = 64;

const p = (name: string, detail: string): ItemInfo => ({ name, detail });

/** Every piece the tray offers, and the old ones that still load. Kits and the Auto piece's fits are named below. */
const PIECES: Partial<Record<PieceTypeId, ItemInfo>> = {
  "straight-288": p("Extra long straight", "The longest straight piece."),
  "straight-216": p("Long straight", "A long straight piece."),
  "straight-144": p("Medium straight", "A straight piece, middle length."),
  "straight-108": p("Short straight", "A short straight piece."),
  "straight-54": p("Mini straight", "A very short straight, for small gaps."),
  "straight-36": p("Tiny straight", "The shortest straight, for tiny gaps."),
  "straight-72": p("Straight", "A short straight piece."),
  "straight-90": p("Straight", "A short straight piece."),
  "straight-126": p("Straight", "A straight piece."),
  "straight-162": p("Straight", "A straight piece."),
  "straight-180": p("Straight", "A straight piece."),
  "straight-198": p("Straight", "A long straight piece."),
  "curve-large": p("Curve", "A bend. Eight make a circle."),
  "curve-small": p("Tight curve", "A small, sharp bend. Eight make a small circle."),
  "curve-wide": p("Wide curve", "A big, gentle bend. Eight make a big circle."),
  "s-curve": p("S-curve", "Moves the line over to one side."),
  "s-curve-short": p("Short S", "Moves the line over a little."),
  switch: p("Switch", "One line splits in two. Tap it to change the way."),
  "switch-y": p("Y switch", "Splits into two curves, left and right. Tap to change."),
  "switch-3way": p("Three-way switch", "Splits three ways: left, ahead or right. Tap to change."),
  crossing: p("Crossing", "Two lines cross straight over each other."),
  "crossing-45": p("45° crossing", "Two lines cross at a slant."),
  "slip-single": p("Single slip", "A crossing that can turn onto the other line. Tap to change."),
  "slip-double": p("Double slip", "A crossing that turns either way onto the other line. Tap it."),
  "switch-3way-double": p("Double three-way", "A three-way with two levers, one for each side. Tap a lever."),
  signal: p("Signal", "Tap it for red or green. Trains stop at red."),
  crossover: p("Crossover", "Double track with a link: trains can change lines."),
  split: p("Split", "One line splits into two, side by side. Tap to change the way."),
  "double-straight": p("Double track", "Two straight lines side by side."),
  "double-curve": p("Double curve", "Two lines bending side by side."),
  "ramp-curve": p("Curved ramp", "Turns a corner and goes up one level."),
  "ramp-curve-small": p("Tight curved ramp", "A sharp turn up one level."),
  "ramp-curve-wide": p("Wide curved ramp", "A gentle turn up one level."),
  "balloon-loop-small": p("Small loop", "Trains go round and come back the way they came."),
  wye: p("Wye", "A track triangle: run in, back out, and come out turned round."),
  ramp: p("Ramp", "Goes up one level, or down."),
  rack: p("Rack", "Two levels up in a ramp's length, for a rack engine."),
  "rack-short": p("Short rack", "A level up in half a ramp's length, for a rack engine."),
  bridge: p("Bridge", "Carries the line over a road or track."),
  "bridge-curve": p("Curved bridge", "A bend up high, over a road or track."),
  viaduct: p("Stone viaduct", "A long stone bridge on four arches, across a valley or a river."),
  "far-bridge": p("Bridge to the Far Shore", "Carries your trains over the sea."),
  "far-bridge-ramp": p("Bridge to the Far Shore", "Up onto the bridge over the sea."),
  underpass: p("Underpass", "Dips the line so a bridge one level up fits over it."),
  "tunnel-mouth": p("Tunnel mouth", "Takes the line two levels down, under anything on the felt."),
  "tunnel-mouth-short": p("Short tunnel mouth", "Takes the line a level down, up to a hill's side to go under it."),
  riser: p("Riser", "A block to hold track up a level."),
  buffer: p("Buffer", "The end of the line. Trains turn back here."),
  "buffer-turnback": p("Turnback buffer", "The end of the line, with a flag. Trains turn back."),
  "balloon-loop": p("Balloon loop", "Trains go round and come back the way they came."),
  "adapter-peg": p("Adapter", "An old joining piece."),
  "adapter-socket": p("Adapter", "An old joining piece."),
  joiner: p("Joiner", "An old joining piece."),
  station: p("Station", "Trains stop here for passengers."),
  "depot-workshop": p("Workshop", "Bring planks and iron here to build new things."),
  "depot-school": p("School", "Children learn here: it helps your research."),
  "depot-sawmill": p("Sawmill", "Turns logs into planks."),
  "depot-forest": p("Harvester", "Cuts logs in the forest."),
  "depot-farm": p("Farm yard", "Grows grain for the mill."),
  "depot-mill": p("Mill", "Grinds grain into flour."),
  "depot-quarry": p("Quarry", "Cuts stone from the hill."),
  "depot-mine": p("Mine", "Digs up coal and ore."),
  "depot-foundry": p("Foundry", "Makes iron from coal and ore."),
  "depot-carpenter": p("Carpenter's yard", "Makes furniture from planks."),
  "depot-smithy": p("Smithy", "Makes tools from iron."),
  "depot-dairy": p("Dairy farm", "Cows give milk, for tank wagons."),
  "depot-bakery": p("Bakery", "Bakes bread from flour and milk."),
  "depot-cocoagrove": p("Cocoa orchard", "Gives cocoa by the sack. It grows only on the far shore."),
  "depot-orchard": p("Orchard", "Apple trees give fruit, by the crate."),
  "depot-juicer": p("Juice works", "Presses fruit into juice, in bottles by the crate."),
  "depot-creamery": p("Creamery", "Makes cheese from milk."),
  "depot-icecream": p("Ice cream factory", "Makes ice cream from milk and fruit, for cold vans."),
  "depot-brickworks": p("Brickworks", "Fires bricks from stone and coal."),
  "depot-postoffice": p("Post office", "Sorts the towns' mail into post for towns."),
  "depot-carworks": p("Car factory", "Builds cars from iron and planks, for car carriers."),
  "depot-oilwell": p("Oil well", "Pumps oil, for tank wagons."),
  "depot-waterpump": p("Water pump", "Pumps water from a river or lake nearby, for tank wagons."),
  "depot-beet": p("Sugar beet field", "Beets boiled down into sugar, in sacks for vans."),
  "depot-jam": p("Jam kitchen", "Makes jam from fruit and sugar, in jars."),
  "depot-chocolate": p("Chocolate factory", "Makes chocolate from cocoa and milk."),
  "depot-flowers": p("Flower field", "Rows of flowers, picked into crates for flatbeds."),
  "depot-dyeworks": p("Dye works", "Boils flowers into bright paint, in tins."),
  "depot-glassworks": p("Glassworks", "Melts sand from its own pit with coal into panes of glass."),
  "depot-toyworks": p("Toy workshop", "Makes toys from planks and paint."),
  "depot-airport": p("Airport", "Planes call by themselves: trains bring riders to fly."),
  "depot-mast": p("Airship mast", "Riders brought here fly a tour over your railway."),
  "depot-power": p("Power station", "Burns coal for 4 sparks: electric engines, faster yards."),
  "depot-harbour": p("Harbour", "Ships bring and take goods here."),
  "depot-warehouse": p("Warehouse", "Keeps goods until a train takes them."),
};

/** Railway kits (src/track/kits.ts): their track with a building or machine beside it. */
const KIT_INFO: Record<string, ItemInfo> = {
  "kit-platform-furnished": p("Platform", "Passenger trains stop here."),
  "kit-country-halt": p("Country halt", "A little stop where passenger trains wait."),
  "kit-mountain-station": p("Mountain station", "A station up in the hills."),
  "kit-metro-stop": p("Metro stop", "Under a town, its entrance by a green."),
  "kit-lookout": p("Lookout halt", "On a hilltop: riders come for the view, at twice the fare."),
  "kit-observatory": p("Observatory", "On a hilltop: stargazers come by train, at three times the fare."),
  "kit-harbour-station": p("Harbour station", "A station by the water."),
  // The secrets' halts (src/game/secrets.ts): laid by the game when a secret is found.
  ...Object.fromEntries(SECRET_KINDS.map((k) => [secretKitOf(k), p(`${SECRET_NAMES[k].name} halt`, "A secret found: tourists ride out at twice the fare.")])),
  "kit-landing": p("River landing", "Trains and barges leave goods here for each other."),
  "kit-ferry-slip": p("Ferry slip", "Trains ride the ferry abroad from here."),
  "kit-boatyard": p("Boatyard", "Builds tugs and barges from goods trains bring."),
  "kit-shipyard": p("Shipyard", "Builds cargo ships and ferries from goods trains bring."),
  "kit-two-platform-station": p("Two-platform station", "A station on two lines."),
  "kit-grand-terminus": p("Grand terminus", "A big station at the end of the line."),
  "kit-royal-shed": p("Royal shed", "The Royal Train's own shed: it stands here when it isn't out."),
  "kit-grand-central-1": p("Grand Central", "Grand Central going up: three roads through, a stop on each."),
  "kit-grand-central-2": p("Grand Central", "Grand Central going up: its train shed half built."),
  "kit-grand-central-3": p("Grand Central", "Three roads under a glass shed: three trains stop at once."),
  "kit-engine-shed": p("Engine shed", "A home for engines to rest in."),
  "kit-roundhouse-segment": p("Roundhouse", "A shed bay for engines, round a turntable."),
  "kit-water-tower": p("Water tower", "Steam engines stop here for water."),
  "kit-coal-stage": p("Coal stage", "Steam engines stop here for coal."),
  "kit-water-crane": p("Water crane", "Steam engines stop here for water."),
  "kit-coaling-crane": p("Coaling crane", "Steam engines stop here for coal."),
  "kit-fuel-station": p("Fuel station", "Diesel engines stop here to fill up."),
  "kit-log-loader": p("Log loader", "Loads logs onto trains."),
  "kit-grain-elevator": p("Grain elevator", "Loads grain into hoppers."),
  "kit-cargo-conveyor": p("Conveyor", "A belt that loads goods onto trains."),
  "kit-coal-chute": p("Coal chute", "Pours coal into hoppers."),
  "kit-gantry-crane": p("Gantry crane", "A big crane that lifts goods on and off."),
  "kit-harbour-crane": p("Harbour crane", "Lifts goods between ships and trains."),
  "kit-magnet-crane": p("Magnet crane", "A crane with a magnet for iron."),
  "kit-tipping-dump": p("Wagon tipper", "Tips wagons over to empty them."),
  "kit-drop-hopper": p("Drop hopper", "Wagons drop their load through the floor."),
  "kit-goods-shed": p("Goods shed", "Trains load and unload goods inside."),
  "kit-weighbridge": p("Weighbridge", "Weighs the wagons as they roll over."),
  "kit-loop-the-loop": p("Loop-the-loop", "Trains go right round, upside down!"),
  "kit-turntable": p("Turntable", "Spins an engine round to face the other way."),
  "kit-transfer-table": p("Transfer table", "Slides an engine across to another line."),
  "kit-train-lift": p(LIFT_NAME, "Lifts a train up or down a level."),
  "kit-lift-bridge": p("Lift bridge", "Over a river at the ground. Tap: up it goes for a boat."),
  "kit-train-wash": p("Train wash", "Trains roll through and come out clean."),
  "kit-semaphore-signal": p("Semaphore signal", "An arm signal. Tap it: trains stop at red."),
  "kit-colour-light-signal": p("Colour light signal", "A light signal. Tap it: trains stop at red."),
  "kit-signal-gantry": p("Signal gantry", "Signals over the line. Tap: trains stop at red."),
  "kit-buffer-stop-lamp": p("Buffer stop", "The end of the line, with a lamp."),
  "kit-castle-gate": p("Castle gate", "Trains go in and out through the castle gate."),
};

/**
 * Lineside furniture that does something (src/game/lineside.ts, buses.ts, crossings): what, in a line. Any other model
 * is just a model.
 */
const PROP_INFO: Record<string, string> = {
  "bldg-signal-box": "Tap it to work the points and signals near it.",
  "mech-lever-frame": "Tap it to work the points and signals near it.",
  "mech-telegraph-pole": "A chain of poles carries a signal box's reach.",
  "mech-whistle-post": "Engines whistle as they pass it.",
  "bldg-station-clock": "A clock for the platform.",
  "mech-level-crossing": "Goes where track crosses a road.",
  "mech-gated-crossing": "Goes where track crosses a road.",
  "scene-bus-stop": "Near a station: a bus brings people from a town.",
};

/** Further lines for a tray item that does more than its detail says (Game mode's ways to use it). */
const PIECE_FACTS: Partial<Record<PieceTypeId, string>> = {
  "tunnel-mouth-short": "Or lay a Long straight up to a hill: it digs.",
  "tunnel-mouth": "Or Draw across a hill: the line goes under.",
};


/** A placed piece's name and what it does. Every piece type has one (pieces.test / piece-info.test). */
export function pieceInfo(type: PieceTypeId): ItemInfo {
  const named = PIECES[type] ?? KIT_INFO[type];
  if (named) return named;
  // The Auto piece's shapes: a straight cut to fit, or an S-bend to meet a free end a little to one side.
  if (isFit(type) || isJoin(type)) return /^fit-\d+-0-/.test(type) ? p("Straight", "Cut to fit the gap.") : p("S-bend", "Moves the line over a little to meet the track.");
  // A kit added without its own line here: its name, from kits.ts.
  if (isKit(type)) return p(capital(KITS[type as KitTypeId].name), "Track with something beside it.");
  return p("Track piece", "A piece of track.");
}

/** Has this piece type a name of its own (not the fallbacks)? For the test that every catalogue piece is named. */
export const hasOwnName = (type: PieceTypeId): boolean => !!(PIECES[type] ?? KIT_INFO[type]) || isFit(type) || isJoin(type);


/** What a wagon or coach is for. */
const CAR_DETAIL: Record<CarKind, string> = {
  engine: "",
  hopper: "",
  timber: "",
  van: "",
  passenger: "Carries passengers between stations.",
  caboose: "Goes at the back of the train.",
  cleaner: "Brushes the track clean as it runs.",
  tanker: "Carries milk from a dairy farm.",
  reefer: "Keeps cheese, fish and ice cream cold on the way.",
  carrier: "Carries new cars from a car factory, on two decks.",
  oiltank: "Carries oil from an oil well, or water from a water pump.",
  crane: "Lifts a derailed train back on, or a stuck train off.",
  mailvan: "Carries towns' mail to a post office, and the post on to towns.",
  sortvan: "Sorts towns' mail into post as the train runs: no stop at the post office.",
  cage: "The circus's lion: where it stops, the big top goes up.",
};

const LOOK_DETAIL: Partial<Record<CarLook, string>> = {
  dining: "Passengers eat on the way.",
  sleeper: "Bunks: riders going a long way pay more.",
  observation: "Glass all round: riders pay more over bridges and hills.",
  "double-decker": "Two floors of passengers.",
  "first-class": "Comfy seats for passengers.",
  "bay-window": "Goes at the back. Its windows look out to the sides.",
  royal: "The Royal Train's saloon: its riders pay three times the fare.",
  flyer: "The Flyer's carriage: its riders pay half as much again.",
};

/** An engine's numbers, kid-clear: how many cars it pulls, how fast, and what it needs. */
function engineDetail(look: CarLook): string {
  const e = ENGINES[look] ?? ENGINES.classic!;
  const speed = e.speed === 1 ? "usual speed" : e.speed > 1 ? `${e.speed}× as fast` : `${e.speed}× speed`;
  return `Pulls ${e.pulls} cars, ${speed}${e.quick >= 2 ? ", quick to start" : ""}.${e.electric ? " Needs a spark of power." : ""}`;
}

/** A tray item's name and what it does (the details a long press or hover shows). */
export function trayInfo(item: TrayItem): ItemInfo {
  switch (item.kind) {
    case "piece":
      if (item.auto) return p("Auto straight", "Grows or shrinks to fit the gap it meets.");
      return pieceInfo(item.type);
    case "train": {
      if (item.cars.length > 1) return p(item.label, `An engine and ${item.cars.length - 1} cars, ready to go.`);
      const kind = item.cars[0];
      const look = item.looks?.[0] ?? "classic";
      if (kind === "engine") return p(item.label, engineDetail(look));
      const carries = CARRIES[kind];
      // What it carries, every good with its icon (the player asked which wagon a quarry's stone needs: the tray says
      // it too, all of a goods van's dozen, not "and more").
      if (carries) return p(item.label, carriesDetail(kind));
      return p(item.label, LOOK_DETAIL[look] ?? CAR_DETAIL[kind]);
    }
    case "road":
      return p(item.auto ? "Auto road" : item.label, item.auto ? "Takes its shape from the roads beside it." : "A road piece. Cars drive on it.");
    case "tool":
      return p(item.label, item.tool === "move" ? "Drag trees, fields and the shed to move them." : item.tool === "raise" ? "Tap the land to raise it a block." : "Tap the land to lower it a block.");
    case "prop":
      return p(item.label, PROP_INFO[item.asset] ?? "A model to put by your railway.");
    case "signal":
      return item.oneWay
        ? p("One-way signal", "Drag it along the track the way trains go: it faces that way.")
        : p("Signal", "Drag onto a joint: a pair, one each way, for trains to wait at.");
  }
}

/**
 * The card shown above the tray while an item is ready to place (clicked, or a road tapped), or for a moment after a
 * tap on a phone: its name, what it does in a line, and what sets it apart (`facts`: a train's pulls and speed and its
 * key stat, an industry's recipe). Hud.showPlaceCard adds a Game-mode note and how to unlock a locked one.
 */
export interface PlaceCardInfo extends ItemInfo {
  readonly facts: readonly string[];
}


/** What sets an engine apart from the others, in a line ("Starts and stops in half the time."), or "". */
export function engineKeyStat(e: EngineKind): string {
  // (Against the engines a player builds: the Royal Train's and the Flyer's, grand projects' rewards, are better, and apart.)
  const all = (Object.entries(ENGINES) as [string, EngineKind][]).filter(([look]) => look !== "royal" && look !== "flyer").map(([, k]) => k);
  if (e === ENGINES.flyer) return "The Flyer's: the fastest engine there is.";
  if (e === ENGINES.royal) return "The Royal Train's: faster and stronger than the express.";
  const classic = ENGINES.classic!;
  if (e.quick >= 2) return `Starts and stops in ${e.quick === 2 ? "half" : `1/${e.quick} of`} the time.`;
  if (e.electric) return "Needs a spark of power: at steam speed without.";
  if (e.speed >= Math.max(...all.map((x) => x.speed))) return "The fastest engine.";
  if (e.pulls >= Math.max(...all.map((x) => x.pulls))) return e.quick < 1 ? "Pulls the most cars, but slow to start." : "Pulls the most cars.";
  if (e === classic) return "A good all-round engine.";
  if (e.pulls > classic.pulls && e.speed > classic.speed) return "Pulls more than the Engine, and faster.";
  return "";
}

const goods = (bag: Bag): string =>
  listed(
    (Object.entries(bag) as [CargoKind, number][])
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n > 1 ? `${n} ` : ""}${CARGO[k].label.toLowerCase()}`),
  );

/** An industry's recipe in a line ("Makes planks from logs · every 8 s"), or "" for one that makes nothing itself. */
export function recipeWords(role: DepotRole): string {
  const c = RECIPES[role]?.cycle;
  if (!c) return "";
  const makes = goods(c.makes);
  if (!makes) return "";
  const uses = goods(c.uses);
  return `Makes ${makes}${uses ? ` from ${uses}` : ""} · every ${c.seconds} s`;
}

/**
 * A wagon's line of what it carries: every good, its icon and name, when that fits a detail ("Carries 🌾 grain, 🪨
 * stone, ⚫ coal, ⛏️ ore."); else their icons ("Carries 🪵  🔩 🍎 🧱 🌷."), the names on its place card
 * (`carriesFacts`).
 */
function carriesDetail(kind: CarKind): string {
  const full = `Carries ${carriesLine(kind)}.`;
  return full.length <= DETAIL_MAX ? full : `Carries ${(CARRIES[kind] ?? []).map((k) => GOODS_ICON[k]).join(" ")}.`;
}

/** A wagon whose detail is only icons: its goods by name, with icons, in lines that fit (its place card's facts). */
function carriesFacts(kind: CarKind): string[] {
  if (`Carries ${carriesLine(kind)}.`.length <= DETAIL_MAX) return [];
  const lines: string[] = [];
  for (const k of CARRIES[kind] ?? []) {
    const word = `${GOODS_ICON[k]} ${CARGO[k].label.toLowerCase()}`;
    const last = lines.length - 1;
    if (last >= 0 && `${lines[last]}, ${word}`.length <= DETAIL_MAX) lines[last] = `${lines[last]}, ${word}`;
    else lines.push(word);
  }
  return lines;
}

export function placeCardInfo(item: TrayItem): PlaceCardInfo {
  const info = trayInfo(item);
  // A wagon: every good it carries, by name (its detail may have room only for their icons).
  if (item.kind === "train" && item.cars.length === 1 && CARRIES[item.cars[0]]) return { ...info, facts: carriesFacts(item.cars[0]) };
  if (item.kind === "train" && item.cars.length === 1 && item.cars[0] === "engine") {
    const e = ENGINES[item.looks?.[0] ?? "classic"] ?? ENGINES.classic!;
    const stat = engineKeyStat(e);
    return { name: info.name, detail: e.electric ? "Pulls a train fast with a spark, at steam speed without." : "Pulls a train of wagons and coaches.", facts: [`Pulls ${e.pulls} cars · ${speedWord(e.speed)}`, ...(stat ? [stat] : [])] };
  }
  if (item.kind === "piece" && item.type.startsWith("depot-")) {
    // (By the piece's role: a jam kitchen's is "jamworks", not "jam".)
    const role = INDUSTRY_ROLE[item.type] ?? (item.type.slice("depot-".length) as DepotRole);
    const recipe = role in RECIPES ? recipeWords(role) : "";
    return { ...info, facts: recipe ? [recipe] : [] };
  }
  if (item.kind === "signal") {
    return {
      ...info,
      facts: [item.oneWay ? "Best for double track and one-way rings." : "Best for two-way track and passing loop ends."],
    };
  }
  const fact = item.kind === "piece" ? PIECE_FACTS[item.type] : undefined;
  return { ...info, facts: fact ? [fact] : [] };
}

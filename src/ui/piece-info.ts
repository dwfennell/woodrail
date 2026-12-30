import { CARRIES, GOODS_ICON, goodsName, type CargoKind } from "../economy/cargo";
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
import { mid, type Msg, msg, say, tr, trn } from "../i18n";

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

/** As the tables below keep it: marked, and said (`said`) when it's shown. */
interface Marked {
  readonly name: Msg;
  readonly detail: Msg;
}

const p = (name: Msg, detail: Msg): Marked => ({ name, detail });
const said = (i: Marked): ItemInfo => ({ name: say(i.name), detail: say(i.detail) });

/** Every piece the tray offers, and the old ones that still load. Kits and the Auto piece's fits are named below. */
const PIECES: Partial<Record<PieceTypeId, Marked>> = {
  "straight-288": p(msg("Extra long straight"), msg("The longest straight piece.")),
  "straight-216": p(msg("Long straight"), msg("A long straight piece.")),
  "straight-144": p(msg("Medium straight"), msg("A straight piece, middle length.")),
  "straight-108": p(msg("Short straight"), msg("A short straight piece.")),
  "straight-54": p(msg("Mini straight"), msg("A very short straight, for small gaps.")),
  "straight-36": p(msg("Tiny straight"), msg("The shortest straight, for tiny gaps.")),
  "straight-72": p(msg("Straight"), msg("A short straight piece.")),
  "straight-90": p(msg("Straight"), msg("A short straight piece.")),
  "straight-126": p(msg("Straight"), msg("A straight piece.")),
  "straight-162": p(msg("Straight"), msg("A straight piece.")),
  "straight-180": p(msg("Straight"), msg("A straight piece.")),
  "straight-198": p(msg("Straight"), msg("A long straight piece.")),
  "curve-large": p(msg("Curve"), msg("A bend. Eight make a circle.")),
  "curve-small": p(msg("Tight curve"), msg("A small, sharp bend. Eight make a small circle.")),
  "curve-wide": p(msg("Wide curve"), msg("A big, gentle bend. Eight make a big circle.")),
  "s-curve": p(msg("S-curve"), msg("Moves the line over to one side.")),
  "s-curve-short": p(msg("Short S"), msg("Moves the line over a little.")),
  switch: p(msg("Switch"), msg("One line splits in two. Tap it to change the way.")),
  "switch-y": p(msg("Y switch"), msg("Splits into two curves, left and right. Tap to change.")),
  "switch-3way": p(msg("Three-way switch"), msg("Splits three ways: left, ahead or right. Tap to change.")),
  crossing: p(msg("Crossing"), msg("Two lines cross straight over each other.")),
  "crossing-45": p(msg("45° crossing"), msg("Two lines cross at a slant.")),
  "slip-single": p(msg("Single slip"), msg("A crossing that can turn onto the other line. Tap to change.")),
  "slip-double": p(msg("Double slip"), msg("A crossing that turns either way onto the other line. Tap it.")),
  "switch-3way-double": p(msg("Double three-way"), msg("A three-way with two levers, one for each side. Tap a lever.")),
  signal: p(msg("Signal"), msg("Tap it for red or green. Trains stop at red.")),
  crossover: p(msg("Crossover"), msg("Double track with a link: trains can change lines.")),
  split: p(msg("Split"), msg("One line splits into two, side by side. Tap to change the way.")),
  "double-straight": p(msg("Double track"), msg("Two straight lines side by side.")),
  "double-curve": p(msg("Double curve"), msg("Two lines bending side by side.")),
  "ramp-curve": p(msg("Curved ramp"), msg("Turns a corner and goes up one level.")),
  "ramp-curve-small": p(msg("Tight curved ramp"), msg("A sharp turn up one level.")),
  "ramp-curve-wide": p(msg("Wide curved ramp"), msg("A gentle turn up one level.")),
  "balloon-loop-small": p(msg("Small loop"), msg("Trains go round and come back the way they came.")),
  wye: p(msg("Wye"), msg("A track triangle: run in, back out, and come out turned round.")),
  ramp: p(msg("Ramp"), msg("Goes up one level, or down.")),
  rack: p(msg("Rack"), msg("Two levels up in a ramp's length, for a rack engine.")),
  "rack-short": p(msg("Short rack"), msg("A level up in half a ramp's length, for a rack engine.")),
  bridge: p(msg("Bridge"), msg("Carries the line over a road or track.")),
  "bridge-curve": p(msg("Curved bridge"), msg("A bend up high, over a road or track.")),
  viaduct: p(msg("Stone viaduct"), msg("A long stone bridge on four arches, across a valley or a river.")),
  "far-bridge": p(msg("Bridge to the Far Shore"), msg("Carries your trains over the sea.")),
  "far-bridge-ramp": p(msg("Bridge to the Far Shore"), msg("Up onto the bridge over the sea.")),
  underpass: p(msg("Underpass"), msg("Dips the line so a bridge one level up fits over it.")),
  "tunnel-mouth": p(msg("Tunnel mouth"), msg("Takes the line two levels down, under anything on the felt.")),
  "tunnel-mouth-short": p(msg("Short tunnel mouth"), msg("Takes the line a level down, up to a hill's side to go under it.")),
  riser: p(msg("Riser"), msg("A block to hold track up a level.")),
  buffer: p(msg("Buffer"), msg("The end of the line. Trains turn back here.")),
  "buffer-turnback": p(msg("Turnback buffer"), msg("The end of the line, with a flag. Trains turn back.")),
  "balloon-loop": p(msg("Balloon loop"), msg("Trains go round and come back the way they came.")),
  "adapter-peg": p(msg("Adapter"), msg("An old joining piece.")),
  "adapter-socket": p(msg("Adapter"), msg("An old joining piece.")),
  joiner: p(msg("Joiner"), msg("An old joining piece.")),
  station: p(msg("Station"), msg("Trains stop here for passengers.")),
  "depot-workshop": p(msg("Workshop"), msg("Bring planks and iron here to build new things.")),
  "depot-school": p(msg("School"), msg("Children learn here: it helps your research.")),
  "depot-sawmill": p(msg("Sawmill"), msg("Turns logs into planks.")),
  "depot-forest": p(msg("Harvester"), msg("Cuts logs in the forest.")),
  "depot-farm": p(msg("Farm yard"), msg("Grows grain for the mill.")),
  "depot-mill": p(msg("Mill"), msg("Grinds grain into flour.")),
  "depot-quarry": p(msg("Quarry"), msg("Cuts stone from the hill.")),
  "depot-mine": p(msg("Mine"), msg("Digs up coal and ore.")),
  "depot-foundry": p(msg("Foundry"), msg("Makes iron from coal and ore.")),
  "depot-carpenter": p(msg("Carpenter's yard"), msg("Makes furniture from planks.")),
  "depot-smithy": p(msg("Smithy"), msg("Makes tools from iron.")),
  "depot-dairy": p(msg("Dairy farm"), msg("Cows give milk, for tank wagons.")),
  "depot-bakery": p(msg("Bakery"), msg("Bakes bread from flour and milk.")),
  "depot-cocoagrove": p(msg("Cocoa orchard"), msg("Gives cocoa by the sack. It grows only on the far shore.")),
  "depot-orchard": p(msg("Orchard"), msg("Apple trees give fruit, by the crate.")),
  "depot-juicer": p(msg("Juice works"), msg("Presses fruit into juice, in bottles by the crate.")),
  "depot-creamery": p(msg("Creamery"), msg("Makes cheese from milk.")),
  "depot-icecream": p(msg("Ice cream factory"), msg("Makes ice cream from milk and fruit, for cold vans.")),
  "depot-brickworks": p(msg("Brickworks"), msg("Fires bricks from stone and coal.")),
  "depot-postoffice": p(msg("Post office"), msg("Sorts the towns' mail into post for towns.")),
  "depot-carworks": p(msg("Car factory"), msg("Builds cars from iron and planks, for car carriers.")),
  "depot-oilwell": p(msg("Oil well"), msg("Pumps oil, for tank wagons.")),
  "depot-waterpump": p(msg("Water pump"), msg("Pumps water from a river or lake nearby, for tank wagons.")),
  "depot-beet": p(msg("Sugar beet field"), msg("Beets boiled down into sugar, in sacks for vans.")),
  "depot-jam": p(msg("Jam kitchen"), msg("Makes jam from fruit and sugar, in jars.")),
  "depot-chocolate": p(msg("Chocolate factory"), msg("Makes chocolate from cocoa and milk.")),
  "depot-flowers": p(msg("Flower field"), msg("Rows of flowers, picked into crates for flatbeds.")),
  "depot-dyeworks": p(msg("Dye works"), msg("Boils flowers into bright paint, in tins.")),
  "depot-glassworks": p(msg("Glassworks"), msg("Melts sand from its own pit with coal into panes of glass.")),
  "depot-toyworks": p(msg("Toy workshop"), msg("Makes toys from planks and paint.")),
  "depot-airport": p(msg("Airport"), msg("Planes call by themselves: trains bring riders to fly.")),
  "depot-mast": p(msg("Airship mast"), msg("Riders brought here fly a tour over your railway.")),
  "depot-power": p(msg("Power station"), msg("Burns coal for 4 sparks: electric engines, faster yards.")),
  "depot-harbour": p(msg("Harbour"), msg("Ships bring and take goods here.")),
  "depot-warehouse": p(msg("Warehouse"), msg("Keeps goods until a train takes them.")),
};

/** Railway kits (src/track/kits.ts): their track with a building or machine beside it. */
const KIT_INFO: Record<string, Marked> = {
  "kit-platform-furnished": p(msg("Platform"), msg("Passenger trains stop here.")),
  "kit-country-halt": p(msg("Country halt"), msg("A little stop where passenger trains wait.")),
  "kit-mountain-station": p(msg("Mountain station"), msg("A station up in the hills.")),
  "kit-metro-stop": p(msg("Metro stop"), msg("Under a town, its entrance by a green.")),
  "kit-lookout": p(msg("Lookout halt"), msg("On a hilltop: riders come for the view, at twice the fare.")),
  "kit-observatory": p(msg("Observatory"), msg("On a hilltop: stargazers come by train, at three times the fare.")),
  "kit-harbour-station": p(msg("Harbour station"), msg("A station by the water.")),
  "kit-landing": p(msg("River landing"), msg("Trains and barges leave goods here for each other.")),
  "kit-ferry-slip": p(msg("Ferry slip"), msg("Trains ride the ferry abroad from here.")),
  "kit-boatyard": p(msg("Boatyard"), msg("Builds tugs and barges from goods trains bring.")),
  "kit-shipyard": p(msg("Shipyard"), msg("Builds cargo ships and ferries from goods trains bring.")),
  "kit-two-platform-station": p(msg("Two-platform station"), msg("A station on two lines.")),
  "kit-grand-terminus": p(msg("Grand terminus"), msg("A big station at the end of the line.")),
  "kit-royal-shed": p(msg("Royal shed"), msg("The Royal Train's own shed: it stands here when it isn't out.")),
  "kit-grand-central-1": p(msg("Grand Central"), msg("Grand Central going up: three roads through, a stop on each.")),
  "kit-grand-central-2": p(msg("Grand Central"), msg("Grand Central going up: its train shed half built.")),
  "kit-grand-central-3": p(msg("Grand Central"), msg("Three roads under a glass shed: three trains stop at once.")),
  "kit-engine-shed": p(msg("Engine shed"), msg("A home for engines to rest in.")),
  "kit-roundhouse-segment": p(msg("Roundhouse"), msg("A shed bay for engines, round a turntable.")),
  "kit-water-tower": p(msg("Water tower"), msg("Steam engines stop here for water.")),
  "kit-coal-stage": p(msg("Coal stage"), msg("Steam engines stop here for coal.")),
  "kit-water-crane": p(msg("Water crane"), msg("Steam engines stop here for water.")),
  "kit-coaling-crane": p(msg("Coaling crane"), msg("Steam engines stop here for coal.")),
  "kit-fuel-station": p(msg("Fuel station"), msg("Diesel engines stop here to fill up.")),
  "kit-log-loader": p(msg("Log loader"), msg("Loads logs onto trains.")),
  "kit-grain-elevator": p(msg("Grain elevator"), msg("Loads grain into hoppers.")),
  "kit-cargo-conveyor": p(msg("Conveyor"), msg("A belt that loads goods onto trains.")),
  "kit-coal-chute": p(msg("Coal chute"), msg("Pours coal into hoppers.")),
  "kit-gantry-crane": p(msg("Gantry crane"), msg("A big crane that lifts goods on and off.")),
  "kit-harbour-crane": p(msg("Harbour crane"), msg("Lifts goods between ships and trains.")),
  "kit-magnet-crane": p(msg("Magnet crane"), msg("A crane with a magnet for iron.")),
  "kit-tipping-dump": p(msg("Wagon tipper"), msg("Tips wagons over to empty them.")),
  "kit-drop-hopper": p(msg("Drop hopper"), msg("Wagons drop their load through the floor.")),
  "kit-goods-shed": p(msg("Goods shed"), msg("Trains load and unload goods inside.")),
  "kit-weighbridge": p(msg("Weighbridge"), msg("Weighs the wagons as they roll over.")),
  "kit-loop-the-loop": p(msg("Loop-the-loop"), msg("Trains go right round, upside down!")),
  "kit-turntable": p(msg("Turntable"), msg("Spins an engine round to face the other way.")),
  "kit-transfer-table": p(msg("Transfer table"), msg("Slides an engine across to another line.")),
  "kit-train-lift": p(LIFT_NAME, msg("Lifts a train up or down a level.")),
  "kit-lift-bridge": p(msg("Lift bridge"), msg("Over a river at the ground. Tap: up it goes for a while.")),
  "kit-train-wash": p(msg("Train wash"), msg("Trains roll through and come out clean.")),
  "kit-semaphore-signal": p(msg("Semaphore signal"), msg("An arm signal. Tap it: trains stop at red.")),
  "kit-colour-light-signal": p(msg("Colour light signal"), msg("A light signal. Tap it: trains stop at red.")),
  "kit-signal-gantry": p(msg("Signal gantry"), msg("Signals over the line. Tap: trains stop at red.")),
  "kit-buffer-stop-lamp": p(msg("Buffer stop"), msg("The end of the line, with a lamp.")),
  "kit-castle-gate": p(msg("Castle gate"), msg("Trains go in and out through the castle gate.")),
};

/**
 * Lineside furniture that does something (src/game/lineside.ts, buses.ts, crossings): what, in a line. Any other model
 * is just a model.
 */
const PROP_INFO: Record<string, Msg> = {
  "bldg-signal-box": msg("Tap it to work the points and signals near it."),
  "mech-lever-frame": msg("Tap it to work the points and signals near it."),
  "mech-telegraph-pole": msg("A chain of poles carries a signal box's reach."),
  "mech-whistle-post": msg("Engines whistle as they pass it."),
  "bldg-station-clock": msg("A clock for the platform."),
  "mech-level-crossing": msg("Goes where track crosses a road."),
  "mech-gated-crossing": msg("Goes where track crosses a road."),
  "scene-bus-stop": msg("Near a station: a bus brings people from a town."),
};

/** Further lines for a tray item that does more than its detail says (Game mode's ways to use it). */
const PIECE_FACTS: Partial<Record<PieceTypeId, Msg>> = {
  "tunnel-mouth-short": msg("Or lay a Long straight up to a hill: it digs."),
  "tunnel-mouth": msg("Or Draw across a hill: the line goes under."),
};


/** A placed piece's name and what it does. Every piece type has one (pieces.test / piece-info.test). */
export function pieceInfo(type: PieceTypeId): ItemInfo {
  const named = PIECES[type] ?? KIT_INFO[type];
  if (named) return said(named);
  // The secrets' halts (src/game/secrets.ts): laid by the game when a secret is found.
  const secret = SECRET_KINDS.find((k) => secretKitOf(k) === type);
  if (secret) return { name: tr("{place} halt", { place: say(SECRET_NAMES[secret].name) }), detail: tr("A secret found: tourists ride out at twice the fare.") };
  // The Auto piece's shapes: a straight cut to fit, or an S-bend to meet a free end a little to one side.
  if (isFit(type) || isJoin(type)) return /^fit-\d+-0-/.test(type) ? { name: tr("Straight"), detail: tr("Cut to fit the gap.") } : { name: tr("S-bend"), detail: tr("Moves the line over a little to meet the track.") };
  // A kit added without its own line here: its name, from kits.ts.
  if (isKit(type)) return { name: capital(say(KITS[type as KitTypeId].name)), detail: tr("Track with something beside it.") };
  return { name: tr("Track piece"), detail: tr("A piece of track.") };
}

/** Has this piece type a name of its own (not the fallbacks)? For the test that every catalogue piece is named. */
export const hasOwnName = (type: PieceTypeId): boolean => !!(PIECES[type] ?? KIT_INFO[type]) || SECRET_KINDS.some((k) => secretKitOf(k) === type) || isFit(type) || isJoin(type);


/** What a wagon or coach is for. */
const CAR_DETAIL: Record<CarKind, Msg | null> = {
  engine: null,
  hopper: null,
  timber: null,
  van: null,
  passenger: msg("Carries passengers between stations."),
  caboose: msg("Goes at the back of the train."),
  cleaner: msg("Brushes the track clean as it runs."),
  tanker: msg("Carries milk from a dairy farm."),
  reefer: msg("Keeps cheese, fish and ice cream cold on the way."),
  carrier: msg("Carries new cars from a car factory, on two decks."),
  oiltank: msg("Carries oil from an oil well, or water from a water pump."),
  crane: msg("Lifts a derailed train back on, or a stuck train off."),
  mailvan: msg("Carries towns' mail to a post office, and the post on to towns."),
  sortvan: msg("Sorts towns' mail into post as the train runs: no stop at the post office."),
  cage: msg("The circus's lion: where it stops, the big top goes up."),
};

const LOOK_DETAIL: Partial<Record<CarLook, Msg>> = {
  dining: msg("Passengers eat on the way."),
  sleeper: msg("Bunks: riders going a long way pay more."),
  observation: msg("Glass all round: riders pay more over bridges and hills."),
  "double-decker": msg("Two floors of passengers."),
  "first-class": msg("Comfy seats for passengers."),
  "bay-window": msg("Goes at the back. Its windows look out to the sides."),
  royal: msg("The Royal Train's saloon: its riders pay three times the fare."),
  flyer: msg("The Flyer's carriage: its riders pay half as much again."),
};

/** An engine's numbers, kid-clear: how many cars it pulls, how fast, and what it needs. */
function engineDetail(look: CarLook): string {
  const e = ENGINES[look] ?? ENGINES.classic!;
  const cars = { pulls: e.pulls, speed: e.speed };
  const does = e.speed === 1 ? tr("Pulls {pulls} cars, usual speed", { pulls: e.pulls }) : e.speed > 1 ? tr("Pulls {pulls} cars, {speed}× as fast", cars) : tr("Pulls {pulls} cars, {speed}× speed", cars);
  const all = e.quick >= 2 ? tr("{does}, quick to start.", { does }) : `${does}.`;
  return e.electric ? `${all} ${tr("Needs a spark of power.")}` : all;
}

/** A tray item's name and what it does (the details a long press or hover shows). */
export function trayInfo(item: TrayItem): ItemInfo {
  switch (item.kind) {
    case "piece":
      if (item.auto) return { name: tr("Auto straight"), detail: tr("Grows or shrinks to fit the gap it meets.") };
      return pieceInfo(item.type);
    case "train": {
      const name = say(item.label);
      if (item.cars.length > 1) return { name, detail: trn(item.cars.length - 1, "An engine and {n} cars, ready to go.", "An engine and {n} cars, ready to go.") };
      const kind = item.cars[0];
      const look = item.looks?.[0] ?? "classic";
      if (kind === "engine") return { name, detail: engineDetail(look) };
      const carries = CARRIES[kind];
      // What it carries, every good with its icon (the player asked which wagon a quarry's stone needs: the tray says
      // it too, all of a goods van's dozen, not "and more").
      if (carries) return { name, detail: carriesDetail(kind) };
      const detail = LOOK_DETAIL[look] ?? CAR_DETAIL[kind];
      return { name, detail: detail ? say(detail) : "" };
    }
    case "road":
      return item.auto ? { name: tr("Auto road"), detail: tr("Takes its shape from the roads beside it.") } : { name: say(item.label), detail: tr("A road piece. Cars drive on it.") };
    case "tool":
      return { name: say(item.label), detail: item.tool === "move" ? tr("Drag trees, fields and the shed to move them.") : item.tool === "raise" ? tr("Tap the land to raise it a block.") : tr("Tap the land to lower it a block.") };
    case "prop":
      return { name: say(item.label), detail: say(PROP_INFO[item.asset] ?? msg("A model to put by your railway.")) };
    case "signal":
      return item.oneWay
        ? { name: tr("One-way signal"), detail: tr("Drag it along the track the way trains go: it faces that way.") }
        : { name: tr("Signal"), detail: tr("Drag onto a joint: a pair, one each way, for trains to wait at.") };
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
  if (e === ENGINES.flyer) return tr("The Flyer's: the fastest engine there is.");
  if (e === ENGINES.royal) return tr("The Royal Train's: faster and stronger than the express.");
  const classic = ENGINES.classic!;
  if (e.quick >= 2) return e.quick === 2 ? tr("Starts and stops in half the time.") : tr("Starts and stops in 1/{n} of the time.", { n: e.quick });
  if (e.electric) return tr("Needs a spark of power: at steam speed without.");
  if (e.speed >= Math.max(...all.map((x) => x.speed))) return tr("The fastest engine.");
  if (e.pulls >= Math.max(...all.map((x) => x.pulls))) return e.quick < 1 ? tr("Pulls the most cars, but slow to start.") : tr("Pulls the most cars.");
  if (e === classic) return tr("A good all-round engine.");
  if (e.pulls > classic.pulls && e.speed > classic.speed) return tr("Pulls more than the Engine, and faster.");
  return "";
}

const goods = (bag: Bag): string =>
  listed(
    (Object.entries(bag) as [CargoKind, number][])
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n > 1 ? `${n} ` : ""}${mid(goodsName(k))}`),
  );

/** An industry's recipe in a line ("Makes planks from logs · every 8 s"), or "" for one that makes nothing itself. */
export function recipeWords(role: DepotRole): string {
  const c = RECIPES[role]?.cycle;
  if (!c) return "";
  const makes = goods(c.makes);
  if (!makes) return "";
  const uses = goods(c.uses);
  return uses ? tr("Makes {goods} from {uses} · every {s} s", { goods: makes, uses, s: c.seconds }) : tr("Makes {goods} · every {s} s", { goods: makes, s: c.seconds });
}

/**
 * A wagon's line of what it carries: every good, its icon and name, when that fits a detail ("Carries 🌾 grain, 🪨
 * stone, ⚫ coal, ⛏️ ore."); else their icons ("Carries 🪵  🔩 🍎 🧱 🌷."), the names on its place card
 * (`carriesFacts`).
 */
function carriesDetail(kind: CarKind): string {
  const full = tr("Carries {goods}.", { goods: carriesLine(kind) });
  return full.length <= DETAIL_MAX ? full : tr("Carries {goods}.", { goods: (CARRIES[kind] ?? []).map((k) => GOODS_ICON[k]).join(" ") });
}

/** A wagon whose detail is only icons: its goods by name, with icons, in lines that fit (its place card's facts). */
function carriesFacts(kind: CarKind): string[] {
  if (tr("Carries {goods}.", { goods: carriesLine(kind) }).length <= DETAIL_MAX) return [];
  const lines: string[] = [];
  for (const k of CARRIES[kind] ?? []) {
    const word = `${GOODS_ICON[k]} ${mid(goodsName(k))}`;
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
    return { name: info.name, detail: e.electric ? tr("Pulls a train fast with a spark, at steam speed without.") : tr("Pulls a train of wagons and coaches."), facts: [tr("Pulls {pulls} cars · {speed}", { pulls: e.pulls, speed: speedWord(e.speed) }), ...(stat ? [stat] : [])] };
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
      facts: [item.oneWay ? tr("Best for double track and one-way rings.") : tr("Best for two-way track and passing loop ends.")],
    };
  }
  const fact = item.kind === "piece" ? PIECE_FACTS[item.type] : undefined;
  return { ...info, facts: fact ? [say(fact)] : [] };
}

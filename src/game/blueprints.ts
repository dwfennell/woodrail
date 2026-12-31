/**
 * Every blueprint in Game mode: the one list the Research picker, the rules for researching (`tech.ts`,
 * `research.ts`) and the roadmap page (`npm run blueprints:page`) all read. Every one is in the game and researched at a
 * school: only what's built gets a row (ideas not built yet live on the design pages, not here). To add one, build it
 * and add its row (and give it its things in `THING_RULES`, or its feature in the game).
 *
 * Its words are `msg`: shown with `say` (the wiki, in English, reads them as they are).
 */

import { goodsName, type CargoKind } from "../economy/cargo";
import { mid, msg, say, tr, type Msg } from "../i18n";

export type BranchId = "track" | "trains" | "logistics" | "industry" | "food" | "craft" | "learning" | "civic" | "leisure" | "water" | "passengers" | "roads";

export interface Branch {
  readonly id: BranchId;
  readonly label: Msg;
  readonly sub: Msg;
  /** A paint colour for the branch's band and tags. */
  readonly color: string;
}

export const BRANCHES: readonly Branch[] = [
  { id: "track", label: msg("Track"), sub: msg("pieces and the line"), color: "#b98552" },
  { id: "trains", label: msg("Trains"), sub: msg("engines and wagons"), color: "#c8442f" },
  { id: "logistics", label: msg("Logistics"), sub: msg("routes, cranes, stores"), color: "#2f6db5" },
  { id: "industry", label: msg("Industry"), sub: msg("raw goods and factories"), color: "#d9a520" },
  { id: "food", label: msg("Food"), sub: msg("farms to ice cream"), color: "#3c8f4e" },
  { id: "craft", label: msg("Crafting"), sub: msg("the workshop's benches"), color: "#c9557f" },
  { id: "learning", label: msg("Learning"), sub: msg("school to space"), color: "#7b4fa0" },
  { id: "civic", label: msg("Town life"), sub: msg("the town's own buildings"), color: "#1f8a8a" },
  { id: "leisure", label: msg("Leisure and sports"), sub: msg("days out by train"), color: "#5c9e3c" },
  { id: "water", label: msg("Water and air"), sub: msg("harbours, ships, planes"), color: "#3d86b8" },
  { id: "passengers", label: msg("Passengers"), sub: msg("by people carried"), color: "#e0a526" },
  { id: "roads", label: msg("Roads"), sub: msg("roads between towns"), color: "#6f6a62" },
];

/** Things counted over a game, that a blueprint can ask you to have done. */
export type Stat = "riders" | "blueprints" | "loadsMoved" | "logsCut" | "planksSawn" | "stoneCut" | "grainGrown" | "flourGround" | "coalDug" | "ironCast";

/** That many done, in words: "200 loads moved". */
function countWords(stat: Stat, n: number): string {
  switch (stat) {
    case "riders":
      return tr("{n} carried||people, to learn a blueprint", { n });
    case "blueprints":
      return tr("{n} blueprints learned", { n });
    case "loadsMoved":
      return tr("{n} loads moved", { n });
    case "logsCut":
      return tr("{n} logs cut", { n });
    case "planksSawn":
      return tr("{n} planks sawn", { n });
    case "stoneCut":
      return tr("{n} stone cut", { n });
    case "grainGrown":
      return tr("{n} grain grown", { n });
    case "flourGround":
      return tr("{n} flour ground", { n });
    case "coalDug":
      return tr("{n} coal dug", { n });
    case "ironCast":
      return tr("{n} iron cast", { n });
  }
}

/** Something you must have achieved (not paid) before a blueprint can be learned. */
export type Need =
  | { readonly kind: "count"; readonly stat: Stat; readonly n: number }
  /** This many of a good delivered to towns, all game. */
  | { readonly kind: "delivered"; readonly good: string; readonly n: number }
  /** One of your towns at this level (1 a village, 2 a town, 3 a city, 4 a city ★), or `towns` of them. */
  | { readonly kind: "level"; readonly level: number; readonly towns?: number }
  /**
   * Something on your map: a town's landmark (a market) or, later, a city's major building; or your school's growth
   * (`CITY_SCHOOL`: a school beside a city, its library wing).
   */
  | { readonly kind: "landmark"; readonly id: string; readonly label: Msg };

/** Its price in planks, goods and coins: what researching it costs is worked out from it (`researchFrom`). */
export interface Price {
  readonly planks?: number;
  readonly coins?: number;
  readonly goods?: Readonly<Record<string, number>>;
}

export interface Blueprint {
  readonly id: string;
  readonly label: Msg;
  readonly branch: BranchId;
  /** One line for the board. */
  readonly blurb: Msg;
  /** What it brings, in words (the things it unlocks are listed from `THING_RULES` too). */
  readonly brings: Msg;
  /**
   * Its name cut short for the pill and locked tiles ("Bridges", of Bridges and ramps). None: its name.
   */
  readonly short?: Msg;
  /** Blueprints to learn first. */
  readonly needs: readonly string[];
  readonly price: Price;
  /** What you must have done first, beyond the blueprints it needs. */
  readonly requires: readonly Need[];
  /**
   * Its tier: how long its study takes (`STUDY_SECONDS`), coins from tier 2, and from tier 3 a school beside a city
   * (`CITY_SCHOOL`). None: tier 1.
   */
  readonly tier?: 1 | 2 | 3;
  /**
   * Shown to a new player from the start (the rest are a "?" until something next to them is learned).
   */
  readonly key?: boolean;
  /** How to start using it, said when it's learned ("Tap a train, then Plan a route"): where it isn't a thing to make. */
  readonly how?: Msg;
  /** What it lets you do that isn't a thing to make (train routes), with an icon for the board. */
  readonly feature?: { readonly label: Msg; readonly icon: string };
  /** What researching it at a school takes (see `ResearchCost`). */
  readonly research: ResearchCost;
  /**
   * The school it must be studied at (tech tree 3, the user's "certain tech done in a college or university"): a
   * College in a city (a school whose town is a city, once College is learned) or a University (such a College once
   * University is learned). Shown as a need ("a College in a city"), and only such a school takes its goods. Only on
   * tier-3 rows (it stands for their school beside a city). None: any school.
   */
  readonly school?: SchoolLevel;
}

/** A school's level, from a schoolhouse up: what a blueprint's `school` asks for. */
export type SchoolLevel = "college" | "university";
/** How a grade ranks (a University is a College too). */
export const SCHOOL_RANK: Record<SchoolLevel | "school", number> = { school: 0, college: 1, university: 2 };

/**
 * What a research costs: goods delivered to a school (by kind: "planks", "grain"…), and from tier 2 coins, paid when
 * it starts (src/game/research.ts). Coins never stand in for goods.
 */
export interface ResearchCost {
  readonly goods: Readonly<Record<string, number>>;
  readonly coins?: number;
}

/**
 * A blueprint's research cost from its price: its planks and goods; its coins only from tier 2 (tier 1 is goods
 * only). The rows that ask for a good of the chain before them (the spec's table) give their own.
 */
export function researchFrom(price: Price, tier: number): ResearchCost {
  const goods: Record<string, number> = { ...(price.planks ? { planks: price.planks } : {}), ...price.goods };
  return { goods, ...(tier >= 2 && price.coins ? { coins: price.coins } : {}) };
}

const count = (stat: Stat, n: number): Need => ({ kind: "count", stat, n });
const delivered = (good: string, n: number): Need => ({ kind: "delivered", good, n });
const level = (l: number, towns?: number): Need => ({ kind: "level", level: l, ...(towns ? { towns } : {}) });
const landmark = (id: string, label: Msg): Need => ({ kind: "landmark", id, label });
/** A school of yours beside a city (its library wing): every tier-3 research needs one. */
export const CITY_SCHOOL_ID = "city-school";
const CITY_SCHOOL = landmark(CITY_SCHOOL_ID, msg("a school beside a city"));
/** Your schools' grades, as landmarks a blueprint can require (`landmarksAt` adds them; `school` on a row asks). */
export const COLLEGE_SCHOOL_ID = "college-school";
export const UNIVERSITY_SCHOOL_ID = "university-school";
export const SCHOOL_NEED: Record<SchoolLevel, Need> = { college: landmark(COLLEGE_SCHOOL_ID, msg("a College in a city")), university: landmark(UNIVERSITY_SCHOOL_ID, msg("a University")) };
const TOWN = level(2);
const CITY = level(3);
const CITY_STAR = level(4);

type Row = Omit<Blueprint, "requires" | "price" | "research"> & { requires?: readonly Need[]; price?: Price; research?: ResearchCost };
/**
 * A row: its research from its price, and among what it requires from tier 3 a school beside a city, or the school it
 * must be studied at (a College in a city, a University: each a city's school already).
 */
const row = (r: Row): Blueprint => ({ price: {}, ...r, requires: [...(r.requires ?? []), ...(r.school ? [SCHOOL_NEED[r.school]] : r.tier === 3 ? [CITY_SCHOOL] : [])], research: tierCoins(r.id, r.research ?? researchFrom(r.price ?? {}, r.tier ?? 1), r.tier ?? 1) });

/**
 * Tier-3 research costs `TIER3_COINS` times the coins its row says (spec 2026-11-28-late-game-coin-sinks.md, D: late
 * research from about 40 minutes of a City's income to about 80). Tier 1 is free and tier 2 as written, and so are a
 * City's first two (`CITY_FIRST`): the play-through learns Quarries from minute 90 (30 seeds of 41) and Mines from
 * 163, in the second hour's pinch; doubled, seed 16 ended the 180 minutes with 92 coins and a 19-minute research stall.
 */
export const TIER3_COINS = 2;
export const CITY_FIRST: ReadonlySet<string> = new Set(["quarries", "mines"]);
function tierCoins(id: string, cost: ResearchCost, tier: number): ResearchCost {
  return tier === 3 && cost.coins && !CITY_FIRST.has(id) ? { ...cost, coins: cost.coins * TIER3_COINS } : cost;
}
/** A research cost of goods (and coins), for the rows that ask for a good of the chain before them. */
const study = (goods: Record<string, number>, coins?: number): ResearchCost => ({ goods, ...(coins ? { coins } : {}) });

export const BLUEPRINTS: readonly Blueprint[] = [
  // Track
  row({ id: "switches", label: msg("Switches"), branch: "track", tier: 1, key: true, needs: [], price: { planks: 3 }, blurb: msg("Branch a line in two."), brings: msg("Switch, Y switch") }),
  row({ id: "bridges", label: msg("Bridges and ramps"), short: msg("Bridges"), branch: "track", tier: 1, key: true, needs: [], price: { planks: 10 }, blurb: msg("Ramp up and over rivers and other lines, and raise track higher."), brings: msg("Ramps, bridges, risers") }),
  row({ id: "junctions", label: msg("Junctions and loops"), short: msg("Junctions"), branch: "track", tier: 1, key: true, needs: ["switches"], price: { planks: 6 }, blurb: msg("Three-ways, crossings, double track, and loops to turn a train round."), brings: msg("Crossings, wye, three-way, double track, balloon loops") }),
  // Signal boxes (tech tree 4, S1): the signal box and lever frame move here from the Scenery kit, so Signals and routes
  // leads on.
  row({ id: "signal-boxes", label: msg("Signal boxes"), branch: "track", tier: 2, needs: ["routes"], price: { planks: 4, coins: 80 }, blurb: msg("A signal box works the points and signals near it: tap it and throw them from one place."), brings: msg("Signal box, lever frame"), how: msg("Put a signal box beside your points and signals, then tap it") }),
  row({ id: "tunnels", label: msg("Tunnels"), branch: "track", tier: 2, needs: ["bridges"], price: { planks: 12, coins: 120 }, blurb: msg("Under a hill instead of over it, or under another line. Lay a straight up to a hill's side, or draw across it, and the line goes under."), brings: msg("Tunnel mouth, short tunnel mouth") }),
  row({ id: "engine-shed", label: msg("Engine shed"), branch: "track", tier: 2, needs: ["junctions"], price: { planks: 10, coins: 100 }, blurb: msg("A shed to park engines in, and water and coal by the line: a steam engine stops at them for a moment, topped up, and runs 1.1× for 2 minutes."), brings: msg("Engine shed, water tower, coal stage, water crane, coaling crane") }),
  row({ id: "turntable", label: msg("Turntable and roundhouse"), short: msg("Turntable"), branch: "track", tier: 2, needs: ["engine-shed"], price: { planks: 12, coins: 160 }, requires: [TOWN], blurb: msg("Turn an engine round on the spot, stable it in a roundhouse, or slide it across to another road. Tap a road and the turntable turns to it."), brings: msg("Turntable, roundhouse, transfer table"), feature: { label: msg("Tap a road to turn a turntable to it"), icon: "🎯" } }),
  row({ id: "double-three-way", label: msg("Double three-way"), branch: "track", tier: 2, needs: ["junctions"], price: { planks: 6, coins: 60 }, blurb: msg("A three-way switch you can set with two levers."), brings: msg("Double three-way") }),
  row({ id: "slips", label: msg("Slips"), branch: "track", tier: 2, needs: ["junctions", "routes"], price: { planks: 8, coins: 120 }, blurb: msg("A crossing that can also turn."), brings: msg("Single slip, double slip") }),
  row({ id: "landscaping", label: msg("Landscaping"), branch: "track", tier: 2, needs: ["bridges"], price: { planks: 6, coins: 200 }, requires: [CITY], blurb: msg("Raise or lower the land a square and a step at a time, with Raise and Lower on the Track tab. Dear: more for a higher step."), brings: msg("Raise and Lower"), feature: { label: msg("Raise and Lower (Track tab)"), icon: "⛰️" } }),
  // Kits that were Sandbox's only, in Game mode as looks (tech-tree spec T1, T2): no new pieces, nothing in the sim.
  row({ id: "big-stations", label: msg("Big stations"), branch: "track", tier: 2, needs: ["stations"], price: { planks: 6, coins: 120 }, requires: [TOWN], blurb: msg("Big stations with room for more trains."), brings: msg("Two-platform station, grand terminus") }),
  row({ id: "fun-track", label: msg("Fun track"), branch: "track", tier: 1, needs: ["bridges"], price: { planks: 5 }, blurb: msg("A lift for trains, and a loop the loop!"), brings: msg("Train lift, loop-the-loop, buffer stop with a lamp") }),
  // Tech tree 5: mostly coins (§3), stone from the quarries it needs.
  row({ id: "viaduct", label: msg("Stone viaduct"), branch: "track", tier: 3, needs: ["bridges", "quarries"], price: { planks: 10, coins: 160, goods: { stone: 12 } }, blurb: msg("A long stone bridge on four arches: across a valley between two hills, or a river, in one piece."), brings: msg("Stone viaduct") }),
  row({ id: "lift-bridge", label: msg("Lift bridge"), branch: "track", tier: 3, needs: ["bridges", "harbours", "foundry"], price: { planks: 10, coins: 180, goods: { iron: 8 } }, blurb: msg("The line across a river at the ground, no ramps up: tap the span to raise it for a while, and trains wait until it's down again."), brings: msg("Lift bridge") }),
  // The rack (spec 2026-11-04-rail-types.md): mid game, coins rather than planks (the tech tree's rule before City).
  row({ id: "rack", label: msg("Mountain railway"), branch: "track", tier: 2, needs: ["bridges", "tank"], price: { planks: 8, coins: 120 }, requires: [TOWN], blurb: msg("A rack up the side of a hill: two levels in one ramp's length. Only a rack engine climbs it. A lookout halt on a hilltop: riders pay twice the fare for the view."), brings: msg("Rack, short rack, rack engine, lookout halt") }),
  // The metro (spec 2026-11-04-rail-types.md §2): late, and the dearest way to carry people on purpose (the user: "It
  // should be expensive to move folks by metro"). Stops, the train and digging under a town each cost more (things.ts,
  // metro.ts).
  row({ id: "metro", label: msg("Metro"), branch: "track", tier: 3, needs: ["tunnels", "electricity"], price: { planks: 10, coins: 400, goods: { iron: 20 } }, requires: [CITY_STAR], blurb: msg("Trains under a city. A metro stop under a town, its entrance on a green: riders of its own, and the town grows over the line. Dear: stops, trains, digging under the town and the power they draw."), brings: msg("Metro stop, metro train") }),

  // Trains
  row({ id: "tank", label: msg("Tank engine"), branch: "trains", tier: 1, key: true, needs: [], price: { planks: 4 }, blurb: msg("Pulls 3 cars (a classic engine pulls 4), but gets going and stops in half the time."), brings: msg("Tank engine") }),
  row({ id: "goods-engine", label: msg("Goods engine"), branch: "trains", tier: 2, needs: ["tank", "mills"], price: { planks: 16, coins: 40 }, research: study({ planks: 6, flour: 6 }, 40), requires: [count("loadsMoved", 200)], blurb: msg("Pulls 8 cars at 0.8× speed, for long freight trains."), brings: msg("Goods engine") }),
  row({ id: "diesel", label: msg("Diesel"), branch: "trains", tier: 2, needs: ["tank", "mills"], price: { planks: 18, coins: 60 }, research: study({ planks: 7, flour: 8 }, 120), requires: [TOWN], blurb: msg("Pulls 6 cars at 1.2×."), brings: msg("Diesel engine") }),
  row({ id: "breakdown", label: msg("Breakdown crane"), branch: "trains", tier: 2, needs: ["goods-engine", "cranes1"], price: { planks: 8, coins: 120 }, blurb: msg("A crane wagon that drives out to a derailed train and lifts it back on by itself, or lifts a stuck train off the line."), brings: msg("Breakdown crane") }),
  row({ id: "tankers", label: msg("Tank wagons"), branch: "trains", tier: 2, needs: ["dairy"], price: { planks: 6, coins: 120 }, blurb: msg("Oil from an oil well and water from a water pump, carried in tank wagons. Towns buy both."), brings: msg("Tank wagon, oil well, water pump") }),
  row({ id: "reefer", label: msg("Cold van"), branch: "trains", tier: 2, needs: ["creamery"], price: { planks: 4, coins: 100 }, blurb: msg("A white van that keeps cheese and ice cream cold on the way. Ice cream rides in nothing else."), brings: msg("Cold van") }),
  row({ id: "mail", label: msg("Sorting van"), branch: "trains", tier: 2, needs: ["post-office"], price: { planks: 6, coins: 140 }, blurb: msg("A travelling post office: it sorts the mail into post as the train runs, so the post goes on to towns without a stop at the post office."), brings: msg("Sorting van") }),
  row({ id: "electric", label: msg("Electric engine"), branch: "trains", tier: 3, school: "university", needs: ["diesel", "electricity"], price: { planks: 20, coins: 100, goods: { iron: 10 } }, blurb: msg("Pulls 6 cars at 1.4×, quietly, with a spark of power (at steam speed without)."), brings: msg("Electric engine") }),
  row({ id: "brake-vans", label: msg("Brake vans"), branch: "trains", tier: 1, needs: ["tank"], price: { planks: 4 }, blurb: msg("A caboose at the end makes a train a bit faster."), brings: msg("Caboose") }),
  row({ id: "fuel-stop", label: msg("Fuel stop"), branch: "trains", tier: 2, needs: ["diesel"], price: { planks: 5, coins: 60 }, blurb: msg("A diesel fuel stop for the line: a diesel stops there a moment, topped up, and runs 1.1× for 2 minutes."), brings: msg("Fuel station") }),
  row({ id: "boilers", label: msg("Better boilers"), branch: "trains", tier: 2, needs: ["goods-engine"], price: { planks: 6, coins: 150 }, requires: [count("loadsMoved", 400)], blurb: msg("All your engines go a bit faster."), brings: msg("Faster engines"), feature: { label: msg("Every engine 1.1× as fast"), icon: "🔥" } }),
  // Tech tree 3 (2026-11-03): iron's chain gets an end, as ice cream's did, the wagon first (cars ride in nothing else).
  row({ id: "car-carrier", label: msg("Car carrier"), branch: "trains", tier: 2, needs: ["car-factory"], price: { planks: 4, coins: 120 }, blurb: msg("A yellow wagon with two decks, for a car factory's new cars. They ride in nothing else."), brings: msg("Car carrier") }),

  // Logistics
  // Signals and routes (the user, 2026-11-05: "probably signals and routes should be in the same tech tree item"): one
  // row, so a player who starts routing trains has block control the same moment (without signals a network with no
  // passing place is one block, and routed trains wait for each other across the map: #29). Its price is about the two
  // old rows' (Train routes 5 planks and 40 coins, Signals 4 planks) in value, in coins more than planks: planks are
  // what the early game is short of. Balance seeds 1-29: 9 planks + 40 coins missed 3 of the first 9; 5 + 60, 1 of 9
  // (and 5 of 20 more); 4 + 60, 3 of 29, as main (3 of 29). Old saves' "signals" is this row (`RENAMED`).
  row({ id: "routes", label: msg("Signals and routes"), branch: "logistics", tier: 2, key: true, needs: ["switches"], price: { planks: 4, coins: 30 }, blurb: msg("Signals split a line into blocks, so trains follow each other closer and wait for each other at a loop. And routes: give a train its stops, and it sets the switches on its way."), brings: msg("Signal, routes on the engine card"), how: msg("Tap a train, then Plan a route · Signals are free on the Track tab"), feature: { label: msg("Routes on the engine card"), icon: "🗺️" } }),
  row({ id: "warehouses", label: msg("Warehouses"), branch: "logistics", tier: 2, key: true, needs: ["routes"], price: { planks: 8, coins: 50 }, blurb: msg("Keep goods for later: routed trains drop them off and pick them up."), brings: msg("Warehouse") }),
  // Depot tracks (docs/superpowers/specs/2026-11-04-depot-tracks.md): the Goods yard planned here (a warehouse of three
  // sidings) is any crane industry's upgrade from its card: a warehouse with three tracks is that goods yard.
  row({ id: "sidings", label: msg("Sidings"), branch: "logistics", tier: 2, needs: ["warehouses", "junctions"], price: { planks: 6, coins: 120 }, blurb: msg("Give an industry a second and a third track: its crane reaches over them all, so the next train waits beside it, not out on the line."), brings: msg("More tracks at industries"), how: msg("Tap an industry, then Second track"), feature: { label: msg("More tracks at industries"), icon: "🛤️" } }),
  row({ id: "cranes1", label: msg("Quicker cranes"), branch: "logistics", tier: 1, key: true, needs: [], price: { planks: 4 }, blurb: msg("Every crane moves a load in 0.45 s instead of 0.6 s."), brings: msg("Faster cranes"), feature: { label: msg("Cranes load in 0.45 s"), icon: "🏗️" } }),
  row({ id: "cranes2", label: msg("Two-arm cranes"), branch: "logistics", tier: 2, needs: ["cranes1"], price: { planks: 7, coins: 80 }, requires: [count("loadsMoved", 200)], blurb: msg("Cranes move a load in 0.3 s."), brings: msg("A second arm on every crane"), feature: { label: msg("Cranes load in 0.3 s"), icon: "🏗️" } }),
  row({ id: "cranes3", label: msg("Grab cranes"), branch: "logistics", tier: 3, school: "university", needs: ["cranes2", "smithy"], price: { planks: 8, coins: 200, goods: { tools: 8 } }, requires: [CITY_STAR], blurb: msg("Cranes lift two loads at a time."), brings: msg("Grab cranes"), feature: { label: msg("Cranes lift two at once"), icon: "🏗️" } }),
  // Sandbox's loaders, cranes and unloaders, in Game mode as looks only (no heaps, nothing taken: spec I1, I2).
  row({ id: "loading-kits", label: msg("Loading kits"), branch: "logistics", tier: 1, needs: ["cranes1"], price: { planks: 5 }, blurb: msg("Yard machines: join one to a yard's track and its crane loads its goods 1.5× as fast."), brings: msg("Log loader, grain elevator, drop hopper, goods shed") }),
  row({ id: "big-cranes", label: msg("Big cranes"), branch: "logistics", tier: 3, school: "college", needs: ["cranes2", "mines"], price: { planks: 10, coins: 200 }, blurb: msg("Giant cranes and chutes: join one to a yard's track and its crane loads its goods twice as fast."), brings: msg("Gantry, magnet and harbour cranes, conveyor, wagon tipper, coal chute") }),
  // Tech tree 5: every warehouse made tall (economy.ts `setWarehouseLift`), mostly coins (§3).
  row({ id: "lift-load", label: msg("Lift and load"), short: msg("Lift||short for Lift and load, a research"), branch: "logistics", tier: 3, needs: ["warehouses", "cranes2"], price: { planks: 10, coins: 220 }, blurb: msg("Your warehouses get a goods lift and two more floors: they hold three times as much, and load two wagons' worth at a time."), brings: msg("A goods lift at every warehouse"), feature: { label: msg("Warehouses: 3× room, 2× loading"), icon: "🏗️" } }),

  // Industry
  row({ id: "harvesters", label: msg("Harvesters"), branch: "industry", tier: 1, key: true, needs: [], price: { planks: 5 }, blurb: msg("A forest yard of your own, beside the trees."), brings: msg("Forest yard") }),
  row({ id: "harvesters2", label: msg("Harvesters II"), branch: "industry", tier: 2, needs: ["harvesters"], price: { planks: 6, coins: 80 }, requires: [count("logsCut", 100)], blurb: msg("Forest yards work 1.5× as fast."), brings: msg("A log loader in each yard"), feature: { label: msg("Forest yards 1.5× as fast"), icon: "🪓" } }),
  row({ id: "harvesters3", label: msg("Harvesters III"), branch: "industry", tier: 3, school: "college", needs: ["harvesters2"], price: { planks: 10, coins: 200 }, requires: [count("logsCut", 400)], blurb: msg("Forest yards work twice as fast."), brings: msg("A steam log crane"), feature: { label: msg("Forest yards twice as fast"), icon: "🪓" } }),
  row({ id: "sawmills", label: msg("Sawmills"), branch: "industry", tier: 2, key: true, needs: [], price: { planks: 8, coins: 40 }, blurb: msg("Build your own sawmill, wherever you like."), brings: msg("Sawmill") }),
  row({ id: "sawmills2", label: msg("Sawmills II"), branch: "industry", tier: 2, needs: ["sawmills"], price: { planks: 7, coins: 80 }, requires: [count("planksSawn", 100)], blurb: msg("Sawmills work 1.5× as fast."), brings: msg("A second saw"), feature: { label: msg("Sawmills 1.5× as fast"), icon: "🪚" } }),
  row({ id: "sawmills3", label: msg("Sawmills III"), branch: "industry", tier: 3, school: "college", needs: ["sawmills2"], price: { planks: 12, coins: 200 }, requires: [count("planksSawn", 400)], blurb: msg("Sawmills work twice as fast."), brings: msg("A steam saw house"), feature: { label: msg("Sawmills twice as fast"), icon: "🪚" } }),
  row({ id: "quarries", label: msg("Quarries"), branch: "industry", tier: 3, key: true, needs: ["mills"], price: { planks: 24, coins: 40 }, research: study({ planks: 8, flour: 6 }, 80), blurb: msg("Cut stone from the hills, for growing cities."), brings: msg("Quarry") }),
  row({ id: "quarries2", label: msg("Quarries II"), branch: "industry", tier: 3, school: "college", needs: ["quarries"], price: { planks: 6, coins: 200, goods: { stone: 20 } }, requires: [count("stoneCut", 60)], blurb: msg("Quarries work 1.5× as fast."), brings: msg("A stone crusher"), feature: { label: msg("Quarries 1.5× as fast"), icon: "⛏️" } }),
  row({ id: "brickworks", label: msg("Brickworks"), branch: "industry", tier: 3, school: "college", needs: ["quarries", "mines"], price: { planks: 12, coins: 180 }, blurb: msg("Stone and coal fired into bricks: a second use for a mine's coal. Grand projects are built of them."), brings: msg("Brickworks") }),
  row({ id: "mines", label: msg("Mines"), branch: "industry", tier: 3, needs: ["quarries", "goods-engine"], price: { planks: 20, coins: 80 }, research: study({ planks: 6, stone: 10 }, 160), requires: [delivered("stone", 20)], blurb: msg("A pithead in the hills brings up coal and iron ore, for a foundry."), brings: msg("Mine") }),
  row({ id: "foundry", label: msg("Foundry"), branch: "industry", tier: 3, needs: ["mines"], price: { planks: 30, coins: 120 }, research: study({ stone: 10, coal: 10 }, 240), requires: [CITY_STAR], blurb: msg("Coal and ore make iron, which the biggest cities want and the workshop works with."), brings: msg("Foundry") }),
  row({ id: "mines2", label: msg("Mines II"), branch: "industry", tier: 3, school: "college", needs: ["mines"], price: { planks: 6, coins: 220, goods: { coal: 20 } }, requires: [count("coalDug", 60)], blurb: msg("Mines bring up coal and ore 1.5× as fast."), brings: msg("A winding engine at each pithead"), feature: { label: msg("Mines 1.5× as fast"), icon: "⛏️" } }),
  row({ id: "foundry2", label: msg("Foundry II"), branch: "industry", tier: 3, school: "college", needs: ["foundry"], price: { planks: 6, coins: 260, goods: { iron: 12 } }, requires: [count("ironCast", 40)], blurb: msg("Foundries cast iron 1.5× as fast."), brings: msg("A second furnace in each foundry"), feature: { label: msg("Foundries 1.5× as fast"), icon: "🔥" } }),
  row({ id: "car-factory", label: msg("Car factory"), branch: "industry", tier: 3, school: "university", needs: ["foundry"], price: { planks: 6, coins: 220, goods: { iron: 12 } }, requires: [delivered("iron", 20)], blurb: msg("Iron and planks make new cars: the dearest goods on the price list."), brings: msg("Car factory") }),

  // Food
  row({ id: "farming", label: msg("Farming"), branch: "food", tier: 1, key: true, needs: [], price: { planks: 6 }, blurb: msg("A farm yard by the fields, hoppers for its grain, and fields to plant."), brings: msg("Farm yard, hopper, fields") }),
  row({ id: "farming2", label: msg("Farming II"), branch: "food", tier: 2, needs: ["farming"], price: { planks: 6, coins: 80 }, requires: [count("grainGrown", 60)], blurb: msg("Farm yards work 1.5× as fast."), brings: msg("A tractor in each yard"), feature: { label: msg("Farm yards 1.5× as fast"), icon: "🚜" } }),
  row({ id: "mills", label: msg("Mills"), branch: "food", tier: 2, key: true, needs: ["farming"], price: { planks: 16, coins: 20 }, research: study({ planks: 6, grain: 6 }, 20), blurb: msg("Grind grain into flour, for the towns."), brings: msg("Mill, van") }),
  row({ id: "mills2", label: msg("Mills II"), branch: "food", tier: 2, needs: ["mills"], price: { planks: 8, coins: 100 }, requires: [count("flourGround", 60)], blurb: msg("Mills work 1.5× as fast."), brings: msg("More millstones"), feature: { label: msg("Mills 1.5× as fast"), icon: "⚙️" } }),
  // The dairy chain (tech-tree I3, I4) and the orchard: after the first City, mostly coins (spec §3: nothing new takes
  // planks before the first City). The bakery is the first recipe of two goods from two chains: flour + milk → bread.
  row({ id: "dairy", label: msg("Dairy farm"), branch: "food", tier: 2, needs: ["farming"], price: { planks: 10, coins: 80 }, requires: [CITY], blurb: msg("Cows give milk, carried in tank wagons. Towns buy it."), brings: msg("Dairy farm, milk tank wagon") }),
  row({ id: "orchard", label: msg("Orchards"), branch: "food", tier: 2, needs: ["farming"], price: { planks: 8, coins: 60 }, requires: [CITY], blurb: msg("Apple trees give fruit by the crate, on flatbeds. Towns buy it."), brings: msg("Orchard") }),
  row({ id: "bakery", label: msg("Bakery"), branch: "food", tier: 2, needs: ["mills", "dairy"], price: { planks: 12, coins: 120 }, blurb: msg("Flour and milk make bread, which every town buys."), brings: msg("Bakery") }),
  // The next nodes (spec "Next nodes", 2026-11-02): chains off the orchard and the dairy, after the first City, mostly
  // coins. Their goods towns always buy (`STAPLES`); no study asks for them.
  row({ id: "creamery", label: msg("Creamery"), branch: "food", tier: 2, needs: ["dairy"], price: { planks: 10, coins: 140 }, blurb: msg("A dairy's milk made into cheese. Towns buy it."), brings: msg("Creamery") }),
  row({ id: "juice", label: msg("Juice works"), branch: "food", tier: 2, needs: ["orchard"], price: { planks: 8, coins: 120 }, blurb: msg("An orchard's fruit pressed into juice, in bottles by the crate. Towns buy it."), brings: msg("Juice works") }),
  // The goods chains (2026-11-04), each ending (A + B) -> C as the bakery does, after the first City and mostly coins
  // (spec §3). Sugar from a field of beet; fruit and sugar make jam (the juice works' neighbour, the user's own example).
  row({ id: "sugar", label: msg("Sugar beet"), branch: "food", tier: 2, needs: ["farming"], price: { planks: 6, coins: 80 }, requires: [CITY], blurb: msg("A field of sugar beet, boiled down into sacks of sugar. Towns buy it."), brings: msg("Sugar beet field") }),
  row({ id: "jam", label: msg("Jam kitchen"), branch: "food", tier: 2, needs: ["juice", "sugar"], price: { planks: 10, coins: 160 }, blurb: msg("An orchard's fruit and a field's sugar make jam, in jars by the crate. Towns buy it."), brings: msg("Jam kitchen") }),
  row({ id: "ice-cream", label: msg("Ice cream factory"), branch: "food", tier: 3, school: "college", needs: ["reefer", "orchard"], price: { planks: 6, coins: 200, goods: { cheese: 8 } }, blurb: msg("Milk and fruit make ice cream, carried in cold vans. Towns pay more for it than for any other food."), brings: msg("Ice cream factory") }),
  row({ id: "fishing", label: msg("Fishing boats"), branch: "food", tier: 3, school: "college", needs: ["harbours"], price: { planks: 8, coins: 160 }, blurb: msg("Every boat that calls at your harbours brings a catch of fish. Towns buy fish."), brings: msg("Fish at every harbour"), feature: { label: msg("A catch of fish with every boat"), icon: "🐟" } }),
  // Cocoa comes by boat (nothing to order: every boat that calls lands some, as Fishing boats' catch), and with a
  // dairy's milk makes chocolate: studied at a College in a city, as the other late chains.
  row({ id: "chocolate", label: msg("Chocolate factory"), branch: "food", tier: 3, school: "college", needs: ["harbours", "dairy"], price: { planks: 10, coins: 220 }, blurb: msg("Every boat that calls at your harbours brings cocoa beans; cocoa and milk make chocolate. Towns buy it."), brings: msg("Chocolate factory, cocoa at every harbour"), feature: { label: msg("Cocoa with every boat"), icon: "🫘" } }),

  // Crafting
  row({ id: "carpentry", label: msg("Carpenter's bench"), branch: "craft", tier: 2, key: true, needs: [], price: { planks: 7, coins: 30 }, requires: [delivered("planks", 50)], blurb: msg("A carpenter's yard makes furniture from planks: the biggest cities want it."), brings: msg("Carpenter's yard, furniture") }),
  row({ id: "joinery", label: msg("Joinery"), branch: "craft", tier: 2, needs: ["carpentry"], price: { planks: 6, coins: 140 }, requires: [delivered("furniture", 30)], blurb: msg("A turning lathe in every carpenter's yard: furniture made 1.5× as fast."), brings: msg("A lathe in each carpenter's yard"), feature: { label: msg("Carpenters 1.5× as fast"), icon: "🪑" } }),
  // The toy chain (2026-11-04): a flower field (a new kind of field) -> flowers -> dye works -> paint; then planks +
  // paint -> toys, the very top of the made goods, studied at a University.
  row({ id: "paint", label: msg("Dye works"), branch: "craft", tier: 2, needs: ["farming"], price: { planks: 8, coins: 120 }, requires: [CITY], blurb: msg("Flower fields grow flowers, and a dye works boils them into bright paint, for toys and grand projects."), brings: msg("Flower field, dye works") }),
  // Grand projects (src/game/grand.ts): glass for the Cathedral's windows. After the brickworks' kiln, by a City ★.
  row({ id: "glassworks", label: msg("Glassworks"), branch: "craft", tier: 3, needs: ["brickworks"], price: { planks: 6, coins: 200, goods: { bricks: 12 } }, requires: [CITY_STAR], blurb: msg("A furnace fired with coal melts sand from its own pit into glass: the Cathedral's stained glass."), brings: msg("Glassworks") }),
  row({ id: "toys", label: msg("Toy workshop"), branch: "craft", tier: 3, school: "university", needs: ["carpentry", "paint"], price: { planks: 8, coins: 260, goods: { furniture: 8, paint: 6 } }, requires: [delivered("furniture", 20)], blurb: msg("Planks and paint make toys. Towns pay more for them than for any made good but cars."), brings: msg("Toy workshop") }),
  row({ id: "scenery", label: msg("Scenery kit"), branch: "craft", tier: 1, key: true, needs: [], price: { planks: 5 }, blurb: msg("Sights for the line (a castle gate, a train wash, a weighbridge, a track cleaner) and furniture beside it (clocks, whistle posts)."), brings: msg("Castle gate, train wash, weighbridge, track cleaner, lineside furniture") }),
  // Your own colours (the user's ask, 2026-11-05): after the Dye works, a pot of paint a coat.
  row({ id: "paint-trains", label: msg("Paint your trains"), branch: "craft", tier: 2, needs: ["paint"], price: { planks: 6, coins: 120 }, blurb: msg("Your own colours at the paint shop, for an engine and its wagons: a pot of paint from the workshop a coat."), brings: msg("Your own colours (the paint shop)"), feature: { label: msg("Your own colours (an engine's paint shop)"), icon: "✨" } }),
  row({ id: "smithy", label: msg("Smithy"), branch: "craft", tier: 3, school: "college", needs: ["foundry", "carpentry"], price: { coins: 200, goods: { iron: 10 } }, blurb: msg("A smithy makes tools from iron, and your wagons hold 5 instead of 3."), brings: msg("Smithy, tools, heavy wagons"), feature: { label: msg("Wagons hold 5"), icon: "🧰" } }),
  row({ id: "toolworks", label: msg("Tool works"), branch: "craft", tier: 3, school: "university", needs: ["smithy"], price: { planks: 6, coins: 300, goods: { tools: 12 } }, requires: [delivered("tools", 30)], blurb: msg("A steam hammer in every smithy: tools made 1.5× as fast."), brings: msg("A steam hammer in each smithy"), feature: { label: msg("Smithies 1.5× as fast"), icon: "🔧" } }),
  // Time control (late-game spec, Clockmaker CA): a clock on the HUD, 2×; the Clock tower, 3×.
  row({ id: "clockmaker", label: msg("Clockmaker"), branch: "learning", tier: 3, school: "college", needs: ["smithy", "college"], price: { planks: 10, coins: 150, goods: { iron: 6, tools: 6, furniture: 6 } }, blurb: msg("A clock for your railway: tap it to run everything twice as fast."), brings: msg("2× speed (the clock by Pause)"), feature: { label: msg("The clock by Pause: 2×"), icon: "⏱" } }),

  // Learning
  // (The school is the building you place, not a blueprint; beside a city it grows a library wing, for tier 3.)
  row({ id: "study-hall", label: msg("Study hall"), branch: "learning", tier: 1, key: true, needs: [], price: { planks: 4 }, blurb: msg("Easy lessons go twice as fast."), brings: msg("Quicker easy lessons"), feature: { label: msg("Tier-1 study 2× at any school"), icon: "📚" } }),
  row({ id: "college", label: msg("College"), branch: "learning", tier: 2, needs: ["routes"], price: { planks: 10, coins: 120 }, requires: [count("blueprints", 10)], blurb: msg("Schools by towns become colleges: lessons are studied twice as fast once their goods are in, and a college in a city teaches the hard lessons."), brings: msg("Colleges"), feature: { label: msg("Study 2× at a town's school; a college in a city teaches the hard lessons"), icon: "🎓" } }),
  row({ id: "reading-room", label: msg("Reading room"), branch: "learning", tier: 2, needs: ["college"], price: { planks: 6, coins: 120 }, blurb: msg("Your schools get ready for the next lesson: once this one's goods are in, they collect the next one's."), brings: msg("Reading rooms"), how: msg("Queue two researches: schools collect for the second once the first one's goods are in"), feature: { label: msg("Schools collect for the next research too"), icon: "📘" } }),
  row({ id: "telegraph", label: msg("Telegraph"), branch: "track", tier: 2, needs: ["signal-boxes"], price: { planks: 6, coins: 120 }, blurb: msg("Wires along the line: a signal box works the points and signals by every telegraph pole wired to it, and sees the trains there: call one home."), brings: msg("Telegraph poles"), how: msg("Put telegraph poles in a chain from a signal box along the line, then tap the box"), feature: { label: msg("Signal boxes reach along the wires, and call trains home"), icon: "🔔" } }),
  row({ id: "electricity", label: msg("Electricity"), branch: "learning", tier: 3, school: "college", needs: ["mines", "college", "foundry"], price: { planks: 24, coins: 120, goods: { iron: 10 } }, research: study({ iron: 10, coal: 10 }, 240), blurb: msg("A power station burns coal for 4 sparks of power: each runs an electric engine or speeds up a yard."), brings: msg("Power station, colour-light signals"), feature: { label: msg("Colour-light signals"), icon: "🚦" } }),
  row({ id: "university", label: msg("University"), branch: "learning", tier: 3, school: "college", needs: ["college", "carpentry"], price: { planks: 8, coins: 300, goods: { furniture: 10 } }, requires: [count("blueprints", 20)], blurb: msg("A College in a city becomes a University: the hardest lessons are taught there, and every hard lesson needs a third fewer goods. The Research picker shows every blueprint left to find."), brings: msg("Universities, hard lessons for fewer goods"), feature: { label: msg("Tier-3 research: a third fewer goods"), icon: "🏛️" } }),
  // Power as sparks (late-game spec, W1): a turbine on a hilltop makes a spark, with no coal.
  row({ id: "wind", label: msg("Wind farm"), branch: "learning", tier: 3, school: "college", needs: ["electricity"], price: { planks: 16, coins: 160, goods: { iron: 6 } }, blurb: msg("Wind turbines on the hilltops: a spark of power each, with no coal."), brings: msg("Wind turbines"), feature: { label: msg("Wind turbine (Industries tab, on a hilltop)"), icon: "⚡" } }),
  // The radio, kept simple (the user's pick, 2026-11-05): a mast in a town, with a spark, brings it more riders.
  row({ id: "radio", label: msg("Radio mast"), branch: "learning", tier: 3, school: "college", needs: ["electricity"], price: { planks: 16, coins: 150, goods: { iron: 6 } }, blurb: msg("A radio mast in a town, with a spark of power: half as many people again come to its stations."), brings: msg("Radio mast"), feature: { label: msg("Radio mast (Industries tab, in a town)"), icon: "⚡" } }),
  // Tech tree 5: a lookout's kind of stop (the rack's), for stargazers; on the way to the rocket.
  row({ id: "observatory", label: msg("Observatory"), branch: "learning", tier: 3, needs: ["university", "foundry"], price: { planks: 14, coins: 300, goods: { iron: 10 } }, blurb: msg("A telescope on a hilltop, with a halt: stargazers ride there from any town and pay three times the fare."), brings: msg("Observatory") }),

  // Town life
  row({ id: "town-hall", label: msg("Town hall"), branch: "civic", tier: 2, needs: [], price: { planks: 4, coins: 80 }, requires: [CITY], blurb: msg("Build a town hall in a town (from its card) to plan its places: a park, a fire station and more."), feature: { label: msg("Town hall (built from a town's card)"), icon: "🏛️" }, brings: msg("Town hall, Places on a town's card") }),
  row({ id: "post-office", label: msg("Post office"), branch: "civic", tier: 2, needs: ["routes"], price: { planks: 10, coins: 120 }, requires: [TOWN], blurb: msg("Towns post mail. A red mail van takes it to a post office, and the sorted post on to towns: they pay well, and post vans drive their streets."), brings: msg("Post office, mail van") }),
  row({ id: "fire-station", label: msg("Fire station"), branch: "civic", tier: 2, needs: ["town-hall"], price: { planks: 4, coins: 100 }, blurb: msg("A fire station keeps a town safe: +1 😊, so it needs fewer goods to grow."), feature: { label: msg("Fire station (on a town's card)"), icon: "🔥" }, brings: msg("Fire station (+1 😊)") }),
  row({ id: "police", label: msg("Police station"), branch: "civic", tier: 2, needs: ["town-hall"], price: { planks: 4, coins: 100 }, blurb: msg("Friendly faces on the corner: +1 😊, so the town needs fewer goods to grow."), feature: { label: msg("Police station (on a town's card)"), icon: "🌟" }, brings: msg("Police station (+1 😊)") }),
  row({ id: "hospital", label: msg("Hospital"), branch: "civic", tier: 3, needs: ["college", "town-hall"], price: { planks: 6, coins: 150 }, blurb: msg("Doctors for a whole city: +1 😊, and room for one more (a town counts 4 smiles, 5 with a hospital)."), feature: { label: msg("Hospital (on a town's card)"), icon: "🏥" }, brings: msg("Hospital (+1 😊, room for one more)") }),
  row({ id: "bank", label: msg("Bank"), branch: "civic", tier: 3, needs: ["warehouses", "town-hall"], price: { planks: 6, coins: 200 }, blurb: msg("One bank on the map: land and lowering hills cost a quarter less."), feature: { label: msg("Bank (on a town's card)"), icon: "🪙" }, brings: msg("Bank (one per map)") }),
  row({ id: "museum", label: msg("Museum"), branch: "civic", tier: 3, needs: ["university", "town-hall"], price: { planks: 6, coins: 200 }, blurb: msg("One museum on the map: visitors all year, who pay half again for their ride there. Only a town's best visitor place counts."), feature: { label: msg("Museum (on a town's card)"), icon: "🖼️" }, brings: msg("Museum (one per map)") }),
  row({ id: "clock-tower", label: msg("Clock tower"), branch: "civic", tier: 3, needs: ["foundry", "town-hall"], price: { planks: 6, coins: 150, goods: { iron: 10 } }, blurb: msg("The whole town keeps time: +1 😊, and room for one more (a town counts 4 smiles, 5 with a clock tower). With the Clockmaker's clock, the railway can run at 3×."), feature: { label: msg("Clock tower (on a town's card)"), icon: "⏱️" }, brings: msg("Clock tower (+1 😊, room for one more)") }),

  // Leisure and sports
  row({ id: "park", label: msg("Park and bandstand"), short: msg("Park"), branch: "leisure", tier: 2, needs: ["town-hall"], price: { planks: 4, coins: 60 }, blurb: msg("Towns with a park grow a little faster: +1 😊."), feature: { label: msg("Park (on a town's card)"), icon: "🌳" }, brings: msg("Park, bandstand (+1 😊)") }),
  row({ id: "beach", label: msg("Beach and pier"), short: msg("Beach"), branch: "leisure", tier: 2, needs: ["stations", "park"], price: { planks: 4, coins: 120 }, blurb: msg("Day trippers in summer: riders who get off there pay twice the fare. Only a town's best visitor place counts."), feature: { label: msg("Beach (on a town's card)"), icon: "🏖️" }, brings: msg("Pier, beach huts (summer visitors)") }),
  row({ id: "sports-field", label: msg("Sports field"), branch: "leisure", tier: 2, needs: ["park"], price: { planks: 4, coins: 100 }, blurb: msg("Weekend matches: +1 😊, and visitors in spring and autumn. Only a town's best visitor place counts."), feature: { label: msg("Sports field (on a town's card)"), icon: "⚽" }, brings: msg("Sports field (+1 😊)") }),
  row({ id: "swimming", label: msg("Swimming baths"), branch: "leisure", tier: 3, needs: ["park", "electricity"], price: { planks: 6, coins: 150 }, blurb: msg("Visitors all year round, and +1 😊. Only a town's best visitor place counts."), feature: { label: msg("Swimming baths (on a town's card)"), icon: "🌊" }, brings: msg("Swimming baths (+1 😊, visitors)") }),
  row({ id: "stadium", label: msg("Football stadium"), branch: "leisure", tier: 3, needs: ["sports-field", "stations"], price: { planks: 10, coins: 300, goods: { stone: 20 } }, blurb: msg("One stadium on the map: crowds ride trains to it from every town, and pay more. Only a town's best visitor place counts."), feature: { label: msg("Stadium (on a town's card)"), icon: "🏟️" }, brings: msg("Stadium (one per map)") }),
  row({ id: "golf", label: msg("Golf course"), branch: "leisure", tier: 3, needs: ["park", "bank"], price: { planks: 6, coins: 200 }, blurb: msg("Quiet visitors who pay first-class fares. Only a town's best visitor place counts."), feature: { label: msg("Golf course (on a town's card)"), icon: "⛳" }, brings: msg("Golf course (visitors)") }),
  row({ id: "cinema", label: msg("Cinema"), branch: "leisure", tier: 3, needs: ["electricity", "park"], price: { planks: 6, coins: 150 }, blurb: msg("Visitors to the pictures, the most in winter. Only a town's best visitor place counts."), feature: { label: msg("Cinema (on a town's card)"), icon: "🎬" }, brings: msg("Cinema (visitors)") }),
  row({ id: "theatre", label: msg("Theatre"), branch: "leisure", tier: 3, needs: ["college", "stations", "park"], price: { planks: 6, coins: 180 }, blurb: msg("A city's theatre draws visitors all year: riders to its town pay twice the fare. Only a town's best visitor place counts."), feature: { label: msg("Theatre (on a town's card)"), icon: "🎭" }, brings: msg("Theatre (visitors)") }),
  // The touring circus (late-game spec K1): its train is a gift, two cage wagons, never bought.
  row({ id: "circus", label: msg("Circus"), branch: "leisure", tier: 3, school: "college", needs: ["goods-engine", "first-class"], price: { planks: 16, coins: 200 }, requires: [level(3, 3)], blurb: msg("Two circus cages, a gift: where a train with them comes to a town, the big top goes up. Fares there pay double."), brings: msg("Circus train (two cage wagons)"), feature: { label: msg("Circus cages (Trains tab, Wagons)"), icon: "✨" } }),
  row({ id: "funfair", label: msg("Funfair"), branch: "leisure", tier: 3, needs: ["park", "bakery"], price: { planks: 4, coins: 180, goods: { bread: 10 } }, blurb: msg("A carousel and stalls: visitors all year, and food sells for a quarter more there. Only a town's best visitor place counts."), feature: { label: msg("Funfair (on a town's card)"), icon: "🎠" }, brings: msg("Carousel, stalls (visitors)") }),
  row({ id: "sailing", label: msg("Sailing club"), branch: "leisure", tier: 3, needs: ["harbours", "park"], price: { planks: 6, coins: 150 }, blurb: msg("Regattas in summer: riders who get off there pay twice the fare. Only a town's best visitor place counts."), feature: { label: msg("Sailing club (on a town's card)"), icon: "⛵" }, brings: msg("Sailing club (summer visitors)") }),

  // Water and air
  row({ id: "harbours", label: msg("Harbours"), branch: "water", tier: 3, needs: ["warehouses", "bridges"], price: { planks: 30, coins: 150, goods: { stone: 20 } }, blurb: msg("A quay by the river. Boats call by themselves and take what you leave there, 6 loads a visit, paid at half a town's price."), brings: msg("Harbour, rowing boats") }),
  row({ id: "dock-sheds", label: msg("Dock sheds"), branch: "water", tier: 3, school: "college", needs: ["harbours"], price: { planks: 6, coins: 80 }, blurb: msg("Build sheds beside a harbour's quay (from its card, 30 coins each, up to three): each holds 12 more of every good for the boats."), feature: { label: msg("Dock sheds (on a harbour's card)"), icon: "🏚️" }, brings: msg("Dock shed") }),
  row({ id: "barges", label: msg("River barges"), branch: "water", tier: 2, needs: ["routes", "cranes1"], price: { planks: 6, coins: 120 }, blurb: msg("A landing for your river bank, and tugs with barges to build there: route them between landings like a train. Each barge carries 4 loads of any goods, with no track to lay."), brings: msg("River landing, boatyard (tugs and barges built from planks brought by train)") }),
  row({ id: "shipyards", label: msg("Shipyards"), branch: "water", tier: 3, needs: ["harbours", "barges", "smithy"], price: { planks: 12, coins: 160, goods: { iron: 10 } }, blurb: msg("A shipyard on the shore: trains bring it iron, planks and tools (a Smithy makes tools), and it builds cargo ships (once Cargo ships is learned) and train ferries (Train ferry), launched into the sea."), brings: msg("Shipyard") }),
  row({ id: "ferry", label: msg("Train ferry"), branch: "water", tier: 3, needs: ["shipyards", "junctions"], price: { planks: 12, coins: 160, goods: { iron: 10 } }, blurb: msg("A ferry slip on the shore, and a ferry built at your shipyard: a train routed there rides it abroad, its load sold at a town's full price, and comes back with goods from abroad."), brings: msg("Ferry slip, train ferry") }),
  row({ id: "lighthouse", label: msg("Lighthouse"), branch: "water", tier: 3, needs: ["harbours"], price: { planks: 8, coins: 80, goods: { stone: 10 } }, blurb: msg("A lighthouse on the shore: ships call twice as often at a harbour near it."), brings: msg("Lighthouse") }),
  row({ id: "cargo-ships", label: msg("Cargo ships"), branch: "water", tier: 3, needs: ["shipyards"], price: { planks: 10, coins: 200, goods: { iron: 10 } }, blurb: msg("Build a cargo ship at your shipyard (from iron, planks and tools from a Smithy) and it calls at your harbours instead of rowing boats: each takes 24 loads and pays a town's full price for them."), brings: msg("Cargo ships at every harbour"), feature: { label: msg("Cargo ships at every harbour"), icon: "🚢" } }),
  // The gateway (late-game spec A1): planes call by themselves; trains bring riders to fly and take visitors on.
  row({ id: "airport", label: msg("Airport"), branch: "water", tier: 3, school: "university", needs: ["electricity", "harbours"], price: { planks: 30, coins: 300, goods: { iron: 20 } }, requires: [count("riders", 400)], blurb: msg("Planes call by themselves: bring riders to fly away (12 coins each), and take their visitors on by train."), brings: msg("Airport, planes") }),
  // The sightseeing tour (late-game spec B1): riders brought to a mast fly a loop over the railway.
  row({ id: "airship", label: msg("Airship"), branch: "water", tier: 3, school: "university", needs: ["airport"], price: { planks: 20, coins: 200 }, blurb: msg("Riders brought to its mast fly a loop over your railway: the more bridges, towns and trains to see, the more they pay."), brings: msg("Airship mast") }),

  // Passengers: researched, each once you've carried enough people. Light on planks (the towns need them), and from
  // tier 2 paid mostly in coins, which the passenger line earns (P5).
  row({ id: "passengers", label: msg("Passengers"), branch: "passengers", tier: 1, key: true, needs: [], price: { planks: 6 }, blurb: msg("Coaches carry people between towns: they pay a fare by how far they ride."), brings: msg("Coach") }),
  row({ id: "halts", label: msg("Halts"), branch: "passengers", tier: 1, needs: ["passengers"], price: { planks: 6 }, blurb: msg("Halts and small stations on your lines near a town: more places for its people to get on and off."), brings: msg("Country halt, mountain station, harbour station, platform") }),
  row({ id: "dining", label: msg("Dining car"), branch: "passengers", tier: 1, key: true, needs: ["passengers"], price: { planks: 4 }, requires: [count("riders", 20)], blurb: msg("Everyone on a train with a dining car pays half as much again."), brings: msg("Dining car"), feature: { label: msg("Dining car (Trains tab)"), icon: "🍽️" } }),
  row({ id: "first-class", label: msg("First class"), branch: "passengers", tier: 2, needs: ["dining"], price: { planks: 6, coins: 120 }, requires: [count("riders", 60)], blurb: msg("A first-class coach: three seats, each paying double."), brings: msg("First-class coach"), feature: { label: msg("First-class coach (Trains tab)"), icon: "🥇" } }),
  row({ id: "stations", label: msg("Busy stations"), branch: "passengers", tier: 2, needs: ["first-class"], price: { planks: 8, coins: 160 }, requires: [count("riders", 100)], blurb: msg("Twice as many people come to each station, and more can wait."), brings: msg("More people at stations"), feature: { label: msg("More people at stations"), icon: "🚉" } }),
  row({ id: "double-decker", label: msg("Double-decker"), branch: "passengers", tier: 2, needs: ["stations"], price: { planks: 8, coins: 200 }, requires: [count("riders", 160)], blurb: msg("A coach with eight seats."), brings: msg("Double-decker coach"), feature: { label: msg("Double-decker coach (Trains tab)"), icon: "🚃" } }),
  row({ id: "express", label: msg("Express engine"), branch: "passengers", tier: 2, needs: ["double-decker"], price: { planks: 10, coins: 240 }, requires: [count("riders", 250)], blurb: msg("An engine that runs half as fast again."), brings: msg("Express engine") }),
  // Tech tree 5: two more coaches, each paying on one kind of ride (passengers.ts `SLEEPER`, `OBSERVATION`).
  row({ id: "sleeper", label: msg("Night sleepers"), branch: "passengers", tier: 3, needs: ["express"], price: { planks: 10, coins: 260 }, requires: [count("riders", 400)], blurb: msg("A sleeper coach with bunks: riders going a long way (40 squares or more) pay two and a half times the fare."), brings: msg("Sleeper coach"), feature: { label: msg("Sleeper coach (Trains tab)"), icon: "🌟" } }),
  row({ id: "observation", label: msg("Observation car"), branch: "passengers", tier: 2, needs: ["first-class", "bridges"], price: { planks: 8, coins: 200 }, requires: [count("riders", 200)], blurb: msg("A glass-roofed coach: everyone on its train who rides over a bridge or along a hilltop pays half as much again."), brings: msg("Observation car"), feature: { label: msg("Observation car (Trains tab)"), icon: "⛰️" } }),

  // Roads (spec 2026-10-31-roads.md): the Roads tab in Game mode, each square bought with coins (`ROAD_COINS`). Its
  // pieces are road squares, not things of `THING_RULES`, so the rows name what they open as a feature.
  row({ id: "roads", label: msg("Roads"), branch: "roads", tier: 2, needs: ["passengers"], price: { planks: 2, coins: 60 }, requires: [level(1)], blurb: msg("Lay roads between your towns. Each square of road costs 2 coins."), brings: msg("Road, bend, T-junction, crossroads, dead end"), feature: { label: msg("Roads tab: 2🪙 a square"), icon: "🛣️" } }),
  row({ id: "road-crossings", label: msg("Crossing gates"), branch: "roads", tier: 2, needs: ["roads"], price: { planks: 2, coins: 40 }, blurb: msg("Gates that close the road when a train comes, and a zebra crossing."), brings: msg("Level crossing, gated crossing, zebra crossing") }),
  row({ id: "road-bridges", label: msg("Road bridges"), branch: "roads", tier: 2, needs: ["roads", "bridges"], price: { planks: 3, coins: 80 }, blurb: msg("Roads over rivers and up hills."), brings: msg("Road bridge, road ramps"), feature: { label: msg("Road bridge and ramps (Roads tab)"), icon: "🌉" } }),
  row({ id: "vans", label: msg("Delivery vans"), branch: "roads", tier: 2, needs: ["roads", "warehouses"], price: { planks: 4, coins: 150 }, blurb: msg("Vans take goods from the station to towns off the line."), brings: msg("Delivery van"), feature: { label: msg("A van at a station joined by road to a town off the line"), icon: "🚐" } }),
  row({ id: "buses", label: msg("Buses"), branch: "roads", tier: 2, needs: ["vans", "halts"], price: { planks: 3, coins: 120 }, blurb: msg("A bus brings people to your trains."), brings: msg("Bus stop, bus"), feature: { label: msg("Bus stop (Industries tab, Stations): beside a station, a bus brings people from a town off the line"), icon: "🚌" } }),

];

/**
 * Blueprint ids from older saves, and what they became (risers joined bridges; turning loops joined junctions; Signals
 * joined Train routes as Signals and routes; Turntable controls joined Turntable and roundhouse).
 */
export const RENAMED: Readonly<Record<string, string>> = { heights: "bridges", loops: "junctions", signals: "routes", "turntable-controls": "turntable" };

/**
 * A place's sizes, as its town card's tag names them (village, town, city: `townLevel`). A need says "at Town size", not
 * "a town": every place on the map is called a town, so "2 towns" read as two places of any size.
 */
export const SIZE_NAMES: readonly Msg[] = ["" as Msg, msg("Village"), msg("Town"), msg("City"), msg("City ★")];

/** A good inside a sentence, by its kind ("stone"). */
const goodIn = (kind: string): string => mid(goodsName(kind as CargoKind));

/** A requirement in words, for cards and the roadmap: "200 loads moved", "a school beside a city", "2 places at Town size". */
export function describeNeed(n: Need): string {
  switch (n.kind) {
    case "count":
      return countWords(n.stat, n.n);
    case "delivered":
      return tr("{n} {good} delivered", { n: n.n, good: goodIn(n.good) });
    case "level":
      return n.towns && n.towns > 1 ? tr("{n} places at {size} size", { n: n.towns, size: say(SIZE_NAMES[n.level]) }) : tr("a place at {size} size", { size: say(SIZE_NAMES[n.level]) });
    case "landmark":
      return say(n.label);
  }
}

/**
 * A need, short, for a locked card's tag in the research web (in place of its price, which it can't be bought for yet;
 * QA 2026-11-05 #5): "🏙️ City size", "🏙️ 2 at Town size", "📦 30 furniture", "60 coal dug".
 */
export function needTag(n: Need): string {
  const words = describeNeed(n);
  if (n.kind === "level") return n.towns && n.towns > 1 ? tr("🏙️ {n} at {size} size", { n: n.towns, size: say(SIZE_NAMES[n.level]) }) : tr("🏙️ {size} size", { size: say(SIZE_NAMES[n.level]) });
  if (n.kind === "delivered") return `📦 ${n.n} ${goodIn(n.good)}`;
  return words;
}

/** A price in words: "16 planks + 40 coins", "10 iron + 60 coins". */
export function describePrice(p: Price): string {
  const parts: string[] = [];
  // not shown: only its tests ask
  if (p.planks) parts.push(`${p.planks} planks`);
  for (const [good, n] of Object.entries(p.goods ?? {})) parts.push(`${n} ${good}`);
  // not shown: only its tests ask
  if (p.coins) parts.push(`${p.coins} coins`);
  return parts.join(" + ") || "free";
}

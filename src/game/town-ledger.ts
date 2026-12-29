import { lineLabel } from "./line-name";
import { type Msg, mid, say, tr } from "../i18n";
import { CARGO, GOODS_ICON, goodsName, RECIPES, type CargoKind, type DepotRole, type DepotState } from "../economy";
import { wagonTag } from "../economy/wagons";
import { kindsOf } from "../economy/goods";
import { MARKET_BONUS, schoolGrade, townLandmarks } from "./landmarks";
import { specialtyOf } from "./specialty";
import { techOf } from "./tech";
import { ruleOf, type ThingId } from "./things";
import { statusOf } from "./town-life";
import { FOODS, FULL_PAY, STAPLES, townLevel } from "./towns";
import { hasPostOffice, postLine, POST_TECH } from "./post";
import { DEPOT_NAMES, type World } from "./world";
import { placeName } from "./route-stops";
import { townLinks } from "../roads/graph";
import { listed } from "../lib/words";
import { drawsWords, placesWords, waitingByPlace } from "./passengers";

/**
 * A town's card in Game mode (the town ledger): where it stands and what it's growing into, what it still needs, its
 * school, market and station, and the lines that call. Built from what the game already keeps; `ledgerKey` says when
 * any of it changed, so the card is built again only then (never per frame).
 */
export interface LedgerGood {
  kind: CargoKind;
  icon: string;
  label: string;
  /** The wagon that carries it to the town: "🚃 Flatbed" (`wagonTag`). */
  wagon: string;
  have: number;
  need: number;
}

export interface TownLedger {
  name: string;
  /** Its level now as shown ("Town"), and the next, in English: the card says it (`say`) or picks its sentence by it. */
  level: string;
  next: Msg;
  /** Goods in toward the next level, of how many. */
  have: number;
  need: number;
  goods: LedgerGood[];
  /** A plain fact about what's holding it back (a good no industry on the map makes yet, and how to get one), or null. */
  holding: string | null;
  /**
   * The same as parts, for its button: the good, the industry that makes it (its tray key, `piece:depot-…`, and name),
   * and the blueprint to learn first (null: it's on the tray now). Null when nothing's holding it back, or nothing
   * makes the good.
   */
  missing: { kind: CargoKind; label: string; icon: string; maker: string; makerName: string; tech: string | null; techName: string | null } | null;
  /** Its school, with how it's grown (a college, a library wing), or null. */
  school: { depotId: number; name: string; note: string } | null;
  /** What a market pays for deliveries, against a town without one (1: no market). */
  market: number;
  /** On the far shore: it pays half again for goods (`FAR_PAYS`). */
  far: boolean;
  /** People waiting at the station whose card is open, its room, and the riders carried by all trains all game (once Passengers is learned), or null. */
  /** `to`: who's waiting at its stops by place ("Ashby 3 · Brook 2"; empty: no one, or anywhere). */
  station: { waiting: number; room: number; carried: number; to: string } | null;
  /** What draws people to it ("🖼️ Museum, 🌳 Park"; spec 2026-11-15-passenger-destinations.md), null for nothing. */
  draws: string | null;
  /** "Joined by road to Fernby" (roads spec D2: it grows faster), or null when no road joins it to another town. */
  road: string | null;
  /** Its delivery van's line (roads spec D5: "Van to Fernby (off the line): 3 🪵 waiting", "Goods by van from Ashby"), or null. */
  van: string | null;
  /** Its bus's line (roads spec D6: "Bus from Fernby: brings people to your trains", "Bus to Ashby station"), or null. */
  bus: string | null;
  /** The lines that call at the town, with how many trains run on each (once Train routes is learned). */
  lines: { id: number; name: string; colour: string; trains: number }[];
  /**
   * The staples it buys though it doesn't need them, of what's learned (`STAPLES`: milk once Dairy farm is, bread once
   * Bakery is…): "Also buys, at half price: 🥛 milk and 🥖 bread", led by the post at full pay once Post office is
   * ("Always buys 📮 post, at full pay; and at half price: 🥛 milk"), or null: `buysText`.
   */
  buys: string | null;
  /** Its post (once Post office is learned): "2 ✉️ mail to send · a post van on its streets", or null. */
  post: string | null;
}

/** What the ledger needs of the game beyond the world: what's learned, and the station's room for waiting people. */
export interface LedgerContext {
  learned: ReadonlySet<string>;
  /** Room at a station for waiting people, or null while passengers aren't learned. */
  room: number | null;
  /** People carried by coach, all game. */
  carried: number;
  /** A station's delivery van line, and a key that changes with it (roads spec D5: `DeliveryVans`); none: no vans. */
  van?: { line(d: DepotState): string | null; key(d: DepotState): number };
  /** The same for a station's bus (roads spec D6: `Buses`). */
  bus?: { line(d: DepotState): string | null; key(d: DepotState): number };
}

/** The industries that make each good (the first a player could build: no Sandbox loaders, warehouses or quays). */
const MAKERS: Exclude<DepotRole, "town">[] = ["sawmill", "mill", "quarry", "foundry", "carpenter", "smithy", "mine", "farm", "forest", "dairy", "bakery", "orchard", "juicer", "creamery", "icecream", "brickworks", "carworks", "oilwell", "waterpump", "beetfield", "jamworks", "chocworks", "flowerfield", "dyeworks", "glassworks", "toyworks", "postoffice"];

/** The goods a town always buys (`STAPLES`), by the blueprint that brings its maker, in cargo order. */
const FOOD_TECH: readonly (readonly [CargoKind, string])[] = [
  ["milk", "dairy"],
  ["bread", "bakery"],
  ["fruit", "orchard"],
  ["juice", "juice"],
  ["cheese", "creamery"],
  ["icecream", "ice-cream"],
  ["autos", "car-factory"],
  ["fish", "fishing"],
  ["oil", "tankers"],
  ["water", "tankers"],
  ["sugar", "sugar"],
  ["jam", "jam"],
  ["chocolate", "chocolate"],
  ["toys", "toys"],
];

/** The goods a town always buys at full pay (`FULL_PAY`), by the blueprint that brings their maker. */
const FULL_TECH: readonly (readonly [CargoKind, string])[] = [["post", POST_TECH]];

/**
 * What a town buys though it doesn't need it, of what's learned, or null. Under the card's "Buys what it needs…" line
 * (spec 2026-11-27-towns-buy-what-they-need.md): the staples at half price, "Also buys, at half price: 🥛 milk, 🥖 bread
 * and 🍎 fruit", and the post at full pay, "Always buys 📮 post, at full pay" (both: "Always buys 📮 post, at full pay;
 * and at half price: 🥛 milk"). (The Post row says what the town posts and its vans, not what it buys.)
 */
export function buysText(learned: ReadonlySet<string>, market = false): string | null {
  const named = (k: CargoKind) => `${GOODS_ICON[k]} ${mid(goodsName(k))}`;
  // (A Market city pays full price for food too: `payFor`.)
  const pays = (k: CargoKind) => FULL_PAY.has(k) || (market && FOODS.has(k));
  const full = [...FULL_TECH, ...FOOD_TECH].filter(([k, tech]) => pays(k) && learned.has(tech)).map(([k]) => named(k));
  const foods = FOOD_TECH.filter(([k, tech]) => STAPLES.has(k) && !pays(k) && learned.has(tech)).map(([k]) => named(k));
  if (full.length === 0) return foods.length === 0 ? null : tr("Also buys, at half price: {goods}", { goods: listed(foods) });
  return foods.length === 0 ? tr("Always buys {goods}, at full pay", { goods: listed(full) }) : tr("Always buys {goods}, at full pay; and at half price: {foods}", { goods: listed(full), foods: listed(foods) });
}
/** Goods boats land at a harbour, by the blueprint that brings them (a Port city asks for fish: game/specialty.ts). */
const LANDED: Partial<Record<CargoKind, string>> = { fish: "fishing" };
const makerOf = (kind: CargoKind): Exclude<DepotRole, "town"> | undefined => (LANDED[kind] ? "harbour" : MAKERS.find((r) => RECIPES[r].gives.includes(kind)));
/** The blueprint to learn first for a good: its maker's, or what brings it to a harbour. */
const makerTechOf = (kind: CargoKind, maker: string): string | undefined => LANDED[kind] ?? ruleOf(`piece:depot-${maker}` as ThingId)?.tech;

/** A blueprint's name. */
const techName = (id: string): string => {
  const t = techOf(id);
  return t ? say(t.label as Msg) : id;
};

/**
 * A good nothing on the map makes, and how to get it: build the industry that makes it, or first learn the blueprint
 * for one (at a school).
 */
function howToGet(kind: CargoKind, learned: ReadonlySet<string>, harbour: boolean): string {
  const goods = `${GOODS_ICON[kind]} ${mid(goodsName(kind))}`;
  const maker = makerOf(kind);
  // (A good boats land, with a harbour already up: only its blueprint is missing.)
  if (LANDED[kind] && harbour) return tr("Needs {goods}: boats land it at your harbour once you learn {research} at a school", { goods, research: techName(LANDED[kind]!) });
  if (!maker) return tr("Needs {goods}: nothing makes it yet", { goods });
  const name = mid(say(DEPOT_NAMES[maker]));
  const tech = makerTechOf(kind, maker);
  if (tech && !learned.has(tech)) return tr("Needs {goods}: there's no {maker} yet. Learn {research} at a school", { goods, maker: name, research: techName(tech) });
  return tr("Needs {goods}: there's no {maker} yet. Build one from the tray", { goods, maker: name });
}

/** The town ledger for the town of depot `d` (its station or a halt). */
export function townLedger(world: World, d: DepotState, ctx: LedgerContext): TownLedger | null {
  const town = world.landscape.towns.find((t) => t.id === d.townId);
  if (!town) return null;
  const status = statusOf(world, town.id);
  const goods = kindsOf(status.wants).map((kind) => ({ kind, icon: GOODS_ICON[kind], label: goodsName(kind), wagon: wagonTag(kind), have: status.got[kind] ?? 0, need: status.wants[kind]! }));
  const have = goods.reduce((t, g) => t + g.have, 0);
  const need = goods.reduce((t, g) => t + g.need, 0);
  // What's holding it back, plainly: a good it still needs that nothing on the map makes yet.
  const depots = world.economy.allDepots();
  const landed = (k: CargoKind) => !!LANDED[k] && ctx.learned.has(LANDED[k]!) && depots.some((x) => x.role === "harbour");
  const missing = goods.find((g) => g.have < g.need && !landed(g.kind) && !depots.some((x) => RECIPES[x.role].gives.includes(g.kind) && x.role !== "warehouse" && x.role !== "harbour"));
  const holding = missing ? howToGet(missing.kind, ctx.learned, depots.some((x) => x.role === "harbour")) : null;
  const maker = missing ? makerOf(missing.kind) : undefined;
  const makerTech = missing && maker ? makerTechOf(missing.kind, maker) : undefined;
  const unlearned = makerTech && !ctx.learned.has(makerTech) ? makerTech : null;
  const missingParts: TownLedger["missing"] =
    missing && maker
      ? { kind: missing.kind, label: missing.label, icon: missing.icon, maker: `piece:depot-${maker}`, makerName: say(DEPOT_NAMES[maker]), tech: unlearned, techName: unlearned ? techName(unlearned) : null }
      : null;
  const s = depots.find((x) => x.role === "school" && x.townId === town.id);
  let school: TownLedger["school"] = null;
  if (s) {
    const grade = schoolGrade(world, s, ctx.learned);
    // (Named as its own card is titled; a college says so in its note.)
    const note = [grade.college ? tr("a college: learns 2× as fast") : "", grade.wing ? tr("library wing") : ""].filter(Boolean).join(" · ") || tr("a schoolhouse");
    school = { depotId: s.id, name: placeName(world, s.id), note };
  }
  const calls = (lineStops: readonly { depotId: number }[]) => lineStops.some((st) => world.economy.depot(st.depotId)?.role === "town" && world.economy.depot(st.depotId)?.townId === town.id);
  const lines = [...world.economy.lines.values()]
    .filter((l) => ctx.learned.has("routes") && calls(l.stops))
    .map((l) => ({ id: l.id, name: lineLabel(l.name), colour: l.colour, trains: [...world.economy.lineIdOf.values()].filter((id) => id === l.id).length }));
  return {
    name: town.name,
    // (A city's specialty beside its level: "City ★ 🥖".)
    level: status.specialty ? `${say(status.name)} ${specialtyOf(status.specialty)!.icon}` : say(status.name),
    next: townLevel(status.level + 1).name,
    have,
    need,
    goods,
    holding,
    missing: missingParts,
    school,
    market: townLandmarks(town).has("market") ? MARKET_BONUS : 1,
    far: !!town.far,
    road: roadLine(world, town.id),
    van: ctx.van?.line(d) ?? null,
    bus: ctx.bus?.line(d) ?? null,
    station: ctx.room === null ? null : { waiting: d.waiting, room: ctx.room, carried: ctx.carried, to: stationTo(world, town.id) },
    draws: ctx.room === null ? null : drawsWords(town),
    lines,
    buys: buysText(ctx.learned, status.specialty === "market"),
    post: postLine(ctx.learned.has(POST_TECH), d.piles[CARGO.mail.index], world.economy.deliveredGoods.get(town.id)?.post ?? 0, hasPostOffice(world.economy)),
  };
}

/** Who's waiting at a town's stops by place, as words; empty when no one is, or they all want anywhere. */
function stationTo(world: World, townId: number): string {
  const by = waitingByPlace(world, townId);
  by.delete(-1);
  return placesWords(world, by);
}

/** "Joined by road to Fernby" ("to Fernby and Ashby"; "to Fernby, Ashby and 2 more"), or null if no road joins it. */
export function roadLine(world: World, townId: number): string | null {
  const names = (townLinks(world.landscape).get(townId) ?? []).map((id) => world.landscape.towns.find((t) => t.id === id)?.name ?? "").filter(Boolean);
  if (names.length === 0) return null;
  const shown = names.length <= 3 ? names : [...names.slice(0, 2), tr("{n} more||towns, at the end of a list", { n: names.length - 2 })];
  return tr("Joined by road to {towns}", { towns: listed(shown) });
}

/** Mix `v` into hash `h`. */
const mix = (h: number, v: number): number => Math.imul(h ^ (v | 0), 0x01000193);

/** A string's characters, mixed in (names: a line renamed changes its chip). */
function mixText(h: number, s: string): number {
  for (let i = 0; i < s.length; i++) h = mix(h, s.charCodeAt(i));
  return mix(h, s.length);
}

/**
 * Changes whenever what the ledger of depot `d` shows does: the town's goods in, its buildings (a market, the town
 * growing), the schools and what's learned (a school's grade), the waiting people, the lines and their trains. A few
 * numbers mixed, no allocation: called every frame while the card is open.
 */
export function ledgerKey(world: World, d: DepotState, ctx: LedgerContext): number {
  let h = mix(0x811c9dc5, d.id);
  h = mix(h, world.economy.delivered.get(d.townId) ?? 0);
  const bag = world.economy.deliveredGoods.get(d.townId);
  if (bag) for (const k in bag) h = mix(h, (bag as Record<string, number>)[k] ?? 0);
  const road = world.economy.roadGot.get(d.townId);
  if (road) for (const k in road) h = mix(h, (road as Record<string, number>)[k] ?? 0);
  // (The land, roads among it: a road laid or taken up may join or part the town.)
  h = mix(h, world.landscape.grid.revision);
  const town = world.landscape.towns.find((t) => t.id === d.townId);
  h = mix(h, town?.buildings.length ?? -1);
  h = mix(h, world.economy.allDepots().length);
  h = mix(h, world.layout.piecesVersion);
  h = mix(h, ctx.learned.size);
  h = mix(h, ctx.room ?? -1);
  h = mix(h, ctx.carried);
  h = mix(h, d.waiting);
  // (Where the town's people want to go: each stop's places.)
  for (const s of world.economy.allDepots()) if (s.role === "town" && s.townId === d.townId) for (let i = 0; i < s.waiting && i < s.wants.length; i++) h = mix(h, s.wants[i]);
  h = mix(h, d.piles[CARGO.mail.index]);
  if (ctx.van) h = mix(h, ctx.van.key(d));
  if (ctx.bus) h = mix(h, ctx.bus.key(d));
  for (const l of world.economy.lines.values()) {
    h = mix(h, l.id);
    h = mixText(h, l.name);
    h = mixText(h, l.colour);
    for (const st of l.stops) h = mix(h, st.depotId);
  }
  for (const [engine, line] of world.economy.lineIdOf) h = mix(mix(h, engine), line);
  return h;
}

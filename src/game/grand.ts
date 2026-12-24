import type { CargoKind } from "../economy/cargo";
import { addInto, type Bag, kindsOf, total } from "../economy/goods";
import { FEAT_FIELD, SURF_LANE, SURF_ROAD, type Landscape, type Town } from "../landscape";
import { checkProp, footprintSamples, TrackIndex, type Footprint } from "../props/placement";
import { footprintInYards, worldYards, type PlacedYard } from "./depot-footprint";
import type { PropPose } from "../props/store";
import { coinsShort } from "./research";
import type { Progress } from "./progress";
import { specialtyOf, type SpecialtyId } from "./specialty";
import type { World } from "./world";

/**
 * Grand projects (spec 2026-11-05-character-and-goals.md, "Grand projects are achievements with a reward"): map-wide
 * builds you work towards once a town is a City ★. Each is an achievement in the Journal: started from a City ★'s card
 * (its coins paid), it goes up on a site beside the city in stages, each stage's goods brought by train to the city's
 * station (as a town's places are: game/places.ts). Finishing it gives its day (a celebration) and a lasting reward.
 *
 * - One of each per map: the one Cathedral, the one Exhibition (the user, 2026-12-24: the same wonder in several cities
 *   made none of them special). One under way per city at a time, and nothing before City ★, so the early game is as it
 *   was. From 2026-11-28 to then each City ★ could build its own: a map with more than one keeps them, and one under way
 *   there can be finished. Those give their city's own reward (`local`), the first finished the map-wide one. From the
 *   sixth started on a map a project costs `LATE_COINS` and `LATE_GOODS` times the goods.
 * - The map is the record: `Economy.grandPlans` holds each project started, keyed by project and city (`planKey`: its
 *   city, stages done, goods so far, its site's prop), saved with the world in the order started. A project with all its stages done is earned, and its reward holds from then
 *   on: rewards are read from the plans (never taken away), but the Exhibition's growth, given once, is saved as a
 *   bag per town (`Economy.grandGift`).
 * - The site is a prop (`grand-<id>-<stage>`: the catalogue's model for that stage, `stage` 0 a fenced plot), its
 *   asset swapped as each stage is done.
 */

export type GrandId = "exhibition" | "cathedral" | "royal-train" | "central" | "ferris-wheel" | "flyer" | "museum";

export interface GrandStage {
  /** What this stage builds ("The iron hall"). */
  readonly name: string;
  /** The goods it takes, brought by train to its city's station. */
  readonly goods: Bag;
  /** Riders carried through its city's station (getting on or off there) it takes too (Grand Central's last stage). */
  readonly riders?: number;
}

export interface Grand {
  readonly id: GrandId;
  readonly name: string;
  readonly icon: string;
  /** The catalogue models' id stem: `grand-exhibition` → `grand-exhibition-0` … `-4`. */
  readonly asset: string;
  readonly stages: readonly GrandStage[];
  /** Coins, paid as it's started. */
  readonly coins: number;
  /** The reward, in a line, said before you start (🎁). */
  readonly reward: string;
  /** The reward in a few words, on its row on a city's card ("Every town grows a step"). */
  readonly short: string;
  /** The reward of a second one on an older map, its city's own, in a line (and in a few words: `localShort`). */
  readonly local: string;
  readonly localShort: string;
  /** Its day: the toast when it's done. */
  readonly day: string;
  /** Built only by a city known for this (game/specialty.ts); none: any City ★. */
  readonly city?: SpecialtyId;
  /** Drawn at this share of its model's size on the map (the models are big: a city's biggest thing). */
  readonly scale: number;
  /**
   * Built as a station of its own (Grand Central): a kit given into the toy box as it's started, put on a line by its
   * city as one of its stops; `kits[stage]` is its kit with `stage` of its stages done (the one placed is retyped).
   */
  readonly kits?: readonly (typeof GRAND_CENTRAL_KITS)[number][];
}

/** A town's level a grand project needs: City ★ (0 a hamlet, 1 a village, 2 a town, 3 a city). */
export const GRAND_LEVEL = 4;

/** The Exhibition's reward: a city's next star this share filled (towns below a city grow a whole level). */
export const EXHIBITION_SHARE = 0.25;
/** The Cathedral's reward: every town needs this share fewer of each good to grow. */
export const CATHEDRAL_CUT = 0.1;
/** The Cathedral's pilgrims: people come to its city's stations this many times as often. */
export const PILGRIMS = 1.5;
/** Grand Central's kits, one per build stage (platforms laid, half built, finished): the same three roads in each. */
export const GRAND_CENTRAL_KITS = ["kit-grand-central-1", "kit-grand-central-2", "kit-grand-central-3"] as const;
export const isGrandCentral = (type: string | undefined): boolean => !!type && type.startsWith("kit-grand-central-");

/** Grand Central's reward: riders on a line through it (or getting on or off there) pay this many times the fare. */
export const HUB_FARE = 1.25;
/** The World's Fair wheel's fair week: in July, people come to its city's stations this many times as often. */
export const FAIR_RIDERS = 3;
/** The month of the fair (0 = January). */
export const FAIR_MONTH = 6;
/** The wheel's tickets: coins it takes each game month. */
export const WHEEL_COINS = 60;
/** The Dinosaur museum's visitors: coins it takes each game month for every sticker earned. */
export const MUSEUM_COINS = 3;

export const GRANDS: readonly Grand[] = [
  {
    id: "exhibition",
    name: "Great Exhibition",
    icon: "🏛️",
    asset: "grand-exhibition",
    city: "market",
    stages: [
      { name: "The foundations", goods: { stone: 20, planks: 20 } },
      { name: "The iron hall", goods: { iron: 16, bricks: 10 } },
      { name: "The stands", goods: { furniture: 10, tools: 6 } },
      { name: "Opening day", goods: { paint: 8, bread: 10 } },
    ],
    coins: 400,
    reward: "Every town grows a step: a level, or a quarter of a city's next star",
    short: "Every town grows a step",
    local: "Its city grows a step: a level, or a quarter of its next star",
    localShort: "Its city grows a step",
    day: "The Great Exhibition opens! Flags and bunting in every town, and every town grows",
    scale: 0.8,
  },
  {
    id: "cathedral",
    name: "Cathedral",
    icon: "⛪",
    asset: "grand-cathedral",
    stages: [
      { name: "The nave", goods: { stone: 30 } },
      { name: "The walls and aisles", goods: { bricks: 14, stone: 10 } },
      { name: "The roofs", goods: { planks: 20, tools: 8 } },
      { name: "Stained glass", goods: { glass: 16, paint: 8 } },
    ],
    coins: 450,
    reward: "Every town grows on a tenth fewer goods, and pilgrims come to its city (1.5× riders)",
    short: "Every town grows on fewer goods",
    local: "Its city grows on a tenth fewer goods again, and pilgrims come to it (1.5× riders)",
    localShort: "Its city grows on fewer goods",
    day: "The Cathedral's bells ring! A wedding at its door, bunting in every town, and every town needs a tenth fewer goods to grow",
    scale: 0.7,
  },
  {
    id: "royal-train",
    name: "Royal Train",
    icon: "👑",
    asset: "grand-royal-train",
    stages: [
      { name: "The frames", goods: { iron: 12, tools: 8 } },
      { name: "The saloons", goods: { planks: 16, furniture: 10 } },
      { name: "Claret and gold", goods: { paint: 12 } },
    ],
    coins: 300,
    reward: "The Royal Train is yours: an engine and two saloons in the tray. Its riders pay three times the fare",
    short: "A royal train for your tray",
    local: "Another Royal Train in the tray: an engine and two saloons. Its riders pay three times the fare",
    localShort: "Another royal train",
    day: "The Royal Train is finished! Claret and gold, in the tray now: its riders pay three times the fare",
    scale: 1,
  },
  {
    id: "central",
    name: "Grand Central",
    icon: "🚉",
    asset: "grand-central",
    stages: [
      { name: "The platforms and shed", goods: { bricks: 16, iron: 12 } },
      { name: "The clock tower", goods: { stone: 24 } },
      // (Named for what counts, `countRider`: a rider by train who gets on or off at the city's station. "Every line
      // meets" said nothing of that: the player asked what it meant, 2026-11-26.)
      { name: "Riders to or from the city", goods: {}, riders: 60 },
    ],
    coins: 500,
    reward: "A hub: its three roads stop three trains at once, and riders on lines through it pay a quarter more",
    short: "A hub station: riders pay more",
    local: "A hub: its three roads stop three trains at once, and riders on lines through it pay a quarter more",
    localShort: "A hub station: riders pay more",
    day: "Grand Central opens! Every line's trains meet under its clock, and riders through it pay a quarter more",
    scale: 1,
    kits: ["kit-grand-central-1", "kit-grand-central-2", "kit-grand-central-3", "kit-grand-central-3"],
  },
  {
    id: "ferris-wheel",
    name: "World's Fair wheel",
    icon: "🎡",
    asset: "grand-ferris-wheel",
    city: "resort",
    stages: [
      { name: "The legs", goods: { iron: 14, tools: 8 } },
      { name: "The wheel", goods: { planks: 16, paint: 8 } },
      { name: "The fair", goods: { icecream: 8, juice: 8, fish: 8 } },
    ],
    coins: 350,
    reward: `Fair week every July (3× riders to its city), and ${WHEEL_COINS} coins a month in tickets`,
    short: "A fair each July, and tickets",
    local: "Fair week every July in its city too (3× riders to it)",
    localShort: "A fair each July there too",
    day: "The World's Fair wheel turns! Fair week every July, and its tickets pay every month",
    scale: 0.85,
  },
  {
    id: "flyer",
    name: "Flyer",
    icon: "🚂",
    asset: "grand-flyer",
    city: "workshop",
    stages: [
      { name: "The frames", goods: { iron: 16, tools: 10 } },
      { name: "The carriages", goods: { planks: 20, furniture: 10 } },
      { name: "The streamlined casing", goods: { paint: 12, glass: 10 } },
    ],
    coins: 500,
    reward: "The Flyer is yours: the fastest engine there is, twice as fast as a plain one, and three carriages in the tray. Its riders pay half as much again",
    short: "The fastest train there is",
    // (One per map since it came, so there's never a second: `Grand.local` is only for older maps' projects.)
    local: "Another Flyer in the tray: an engine and three carriages. Its riders pay half as much again",
    localShort: "Another Flyer",
    day: "The Flyer is finished! The fastest train there is, in the tray now: its riders pay half as much again",
    scale: 1,
  },
  {
    id: "museum",
    name: "Dinosaur museum",
    icon: "🦕",
    asset: "grand-museum",
    city: "university",
    stages: [
      { name: "The great hall", goods: { stone: 24, bricks: 14 } },
      { name: "The wooden dinosaur", goods: { planks: 20, tools: 8 } },
      { name: "The galleries", goods: { glass: 14, paint: 10 } },
    ],
    coins: 450,
    reward: `It opens your sticker book, and pays ${MUSEUM_COINS} coins a month for every sticker you earn`,
    short: "Coins for your stickers, every month",
    local: `It opens your sticker book, and pays ${MUSEUM_COINS} coins a month for every sticker you earn`,
    localShort: "Coins for your stickers, every month",
    day: "The Dinosaur museum opens! Visitors come to see your stickers, and pay every month",
    scale: 0.9,
  },
];

const BY_ID = new Map<string, Grand>(GRANDS.map((g) => [g.id, g]));
export const grandOf = (id: string): Grand | undefined => BY_ID.get(id);

/**
 * The projects started on a map that cost their own coins (`Grand.coins`); from the next, `LATE_COINS` (the 6th, 7th…,
 * the last for every one after) and `LATE_GOODS` times each stage's goods (spec 2026-11-28-late-game-coin-sinks.md, A).
 */
export const FIRST_GRANDS = 5;
export const LATE_COINS: readonly number[] = [4000, 6000, 9000, 13500, 20000];
export const LATE_GOODS = 1.5;

/** Coins the next project started on this map costs, project `g`. */
export function grandCoins(world: Pick<World, "economy">, g: Grand): number {
  const n = world.economy.grandPlans.size;
  return n < FIRST_GRANDS ? g.coins : LATE_COINS[Math.min(n - FIRST_GRANDS, LATE_COINS.length - 1)];
}

/** `economy.grandPlans`' key of project `id` in town `townId` (one of each per map; an older map may hold a project in several). */
export const planKey = (id: string, townId: number): string => `${id}@${townId}`;

/** Project `id`'s plan in town `townId`, if started there. */
export const planIn = (world: Pick<World, "economy">, id: string, townId: number): GrandPlan | undefined => world.economy.grandPlans.get(planKey(id, townId)) as GrandPlan | undefined;

/** Every plan of project `id` on the map, in the order started. */
export function plansOf(world: Pick<World, "economy">, id: string): GrandPlan[] {
  const out: GrandPlan[] = [];
  for (const plan of world.economy.grandPlans.values()) if (plan.id === id) out.push(plan as GrandPlan);
  return out;
}

/** The town whose project `id` is the map's first finished (by the order started: the map-wide reward's), or −1. */
export function firstDone(world: Pick<World, "economy">, id: string): number {
  for (const plan of world.economy.grandPlans.values()) if (plan.id === id && grandDone(id, plan as GrandPlan)) return plan.townId;
  return -1;
}

/** Is project `id` finished in town `townId`? */
export const doneIn = (world: Pick<World, "economy">, id: string, townId: number): boolean => grandDone(id, planIn(world, id, townId));

/** The projects finished in town `townId`, in the order started. */
export function grandsDoneIn(world: Pick<World, "economy">, townId: number): GrandId[] {
  const out: GrandId[] = [];
  for (const plan of world.economy.grandPlans.values()) if (plan.townId === townId && grandDone(plan.id, plan as GrandPlan)) out.push(plan.id as GrandId);
  return out;
}

/** How many towns have a grand project finished (any): the wonders' "two cities with a grand project done" (game arc). */
export function citiesWithGrandDone(world: Pick<World, "economy">): number {
  const towns = new Set<number>();
  for (const plan of world.economy.grandPlans.values()) if (grandDone(plan.id, plan as GrandPlan)) towns.add(plan.townId);
  return towns.size;
}

/** A stage's goods (and riders) for `plan`: the stage's own, `LATE_GOODS` times for a project started late (`big`). */
export function stageWants(stage: GrandStage, plan: Pick<GrandPlan, "big">): { goods: Bag; riders: number } {
  if (!plan.big) return { goods: stage.goods, riders: stage.riders ?? 0 };
  const goods: Bag = {};
  for (const k of kindsOf(stage.goods)) goods[k] = Math.ceil(stage.goods[k]! * LATE_GOODS);
  return { goods, riders: Math.ceil((stage.riders ?? 0) * LATE_GOODS) };
}

/** A grand project started on this map: its city, how many of its stages are done, its goods so far, its site. */
export interface GrandPlan {
  id: GrandId;
  townId: number;
  /** Stages done (0 to `stages.length`: all done, it's earned). */
  stage: number;
  /** The goods the stage under way has had, by kind. */
  got: Bag;
  /** Its site's prop id (−1: none: Grand Central, built as its city's station). */
  prop: number;
  /** Riders through its city's station since its stage that counts them began (Grand Central's last). */
  riders?: number;
  /** Started after the map's first `FIRST_GRANDS`: `LATE_GOODS` times the goods. Not saved: a save keeps the order. */
  big?: boolean;
}

/** Is this plan's project finished (every stage done)? */
export function grandDone(id: string, plan: Pick<GrandPlan, "stage"> | undefined): boolean {
  const g = grandOf(id);
  return !!g && !!plan && plan.stage >= g.stages.length;
}

/** Is project `id` finished on this map (in any city)? */
export const earned = (world: Pick<World, "economy">, id: GrandId): boolean => firstDone(world, id) >= 0;

/** The project under way in town `townId` (not finished), or null. */
export function grandUnderWay(world: Pick<World, "economy">, townId: number): { id: GrandId; plan: GrandPlan } | null {
  for (const plan of world.economy.grandPlans.values()) if (plan.townId === townId && !grandDone(plan.id, plan as GrandPlan)) return { id: plan.id as GrandId, plan: plan as GrandPlan };
  return null;
}

/** How many more of `kind` the stage under way of `plan` wants (0: none, or it's finished). */
export function stageLacks(id: string, plan: Pick<GrandPlan, "stage" | "got" | "big">, kind: CargoKind): number {
  const g = grandOf(id);
  const stage = g?.stages[plan.stage];
  return stage ? Math.max(0, (stageWants(stage, plan).goods[kind] ?? 0) - (plan.got[kind] ?? 0)) : 0;
}

/** Has the stage under way had every good it wants? */
export function stageFilled(id: string, plan: GrandPlan): boolean {
  const stage = grandOf(id)?.stages[plan.stage];
  return !!stage && kindsOf(stage.goods).every((k) => stageLacks(id, plan, k) === 0) && (plan.riders ?? 0) >= stageWants(stage, plan).riders;
}

/** Riders the stage under way of town `townId`'s project still wants through its station (0: none, or not that kind). */
export function ridersLack(world: Pick<World, "economy">, townId: number): number {
  for (const plan of world.economy.grandPlans.values()) {
    if (plan.townId !== townId || grandDone(plan.id, plan as GrandPlan)) continue;
    const s = grandOf(plan.id)?.stages[plan.stage];
    const want = s ? stageWants(s, plan).riders : 0;
    if (want > (plan.riders ?? 0)) return want - (plan.riders ?? 0);
  }
  return 0;
}

/**
 * A rider got off at `to`, having got on at `from` (town ids): one carried through a city whose project's stage counts
 * riders (Grand Central's) counts toward it. Returns whether one was counted (its stage may be done: `advanceGrands`).
 */
export function countRider(world: Pick<World, "economy">, fromTown: number, toTown: number): boolean {
  for (const plan of world.economy.grandPlans.values()) {
    if (plan.townId !== fromTown && plan.townId !== toTown) continue;
    const s = grandOf(plan.id)?.stages[plan.stage];
    const want = s ? stageWants(s, plan).riders : 0;
    if (grandDone(plan.id, plan as GrandPlan) || (plan.riders ?? 0) >= want) continue;
    plan.riders = (plan.riders ?? 0) + 1;
    return true;
  }
  return false;
}

/**
 * Grand Central's fare bonus (`HUB_FARE`), once it's finished: for a rider on a train whose line stops at its station,
 * or who got on or off there. `engine` is the rider's train's engine (its line: `Economy.lineIdOf`); 1: no bonus.
 */
export function hubFare(world: Pick<World, "economy" | "layout">, from: { pieceId: number }, to: { pieceId: number }, engine: number | undefined): number {
  if (!earned(world, "central")) return 1;
  const at = (pieceId: number) => isGrandCentral(world.layout.getPiece(pieceId)?.type);
  if (at(from.pieceId) || at(to.pieceId)) return HUB_FARE;
  const line = engine === undefined ? undefined : world.economy.lines.get(world.economy.lineIdOf.get(engine) ?? -1);
  if (!line) return 1;
  for (const s of line.stops) {
    const d = world.economy.depot(s.depotId);
    if (d && at(d.pieceId)) return HUB_FARE;
  }
  return 1;
}

/**
 * What Grand Central under way needs of the player next, in the tray's and the card's words (a user, 2026-11-30: "it
 * said it was 'in my toy box', but I don't see it"): its kit placed from the tray, then put on a line; once both,
 * undefined (the card's usual note: goods by train).
 */
export function centralNext(world: Pick<World, "economy" | "layout">, town: Pick<Town, "name">): string | undefined {
  const id = centralPiece(world);
  if (id === -1) return `Place Grand Central by ${town.name}'s line: it's in the tray, Industries tab, Stations`;
  const d = world.economy.depotAtPiece(id);
  const onLine = !!d && [...world.economy.lines.values()].some((l) => l.stops.some((s) => s.depotId === d.id));
  return onLine ? undefined : "Put Grand Central on a line: tap it while making the line, and its trains bring the goods there";
}

/** Grand Central's piece on the map (its kit placed), or −1. */
export function centralPiece(world: Pick<World, "layout">): number {
  for (const id of world.layout.pieceIds()) if (isGrandCentral(world.layout.getPiece(id)!.type)) return id;
  return -1;
}

/**
 * Grand Central's stage done: its kit moves on to `kit` (the stage's), the placed one retyped with its trains and joints,
 * or the one in the toy box swapped; the toy box's count moves along either way, so it's still one, never made.
 */
export function moveCentralKit(world: Pick<World, "layout">, p: Pick<Progress, "owned">, kit: (typeof GRAND_CENTRAL_KITS)[number]): void {
  const id = centralPiece(world);
  const from = id >= 0 ? (world.layout.getPiece(id)!.type as (typeof GRAND_CENTRAL_KITS)[number]) : GRAND_CENTRAL_KITS.find((k) => (p.owned.get(`piece:${k}`) ?? 0) > 0);
  if (!from || from === kit) return;
  if (id >= 0 && !world.layout.retype(id, kit)) return;
  p.owned.set(`piece:${from}`, Math.max(0, (p.owned.get(`piece:${from}`) ?? 0) - 1));
  p.owned.set(`piece:${kit}`, (p.owned.get(`piece:${kit}`) ?? 0) + 1);
}

/** Game mode's rule for Grand Central's place: by its own city (the halt's town), or why not (null: fine). */
export function centralWhy(world: Pick<World, "economy" | "landscape">, type: string, town: { id: number } | null): string | null {
  if (!isGrandCentral(type)) return null;
  const c = plansOf(world, "central")[0];
  const city = c && world.landscape.towns.find((t) => t.id === c.townId);
  if (!city) return null;
  return town?.id === city.id ? null : `Grand Central is ${city.name}'s: put it on a line by ${city.name}`;
}

/** How many of `kind` town `townId`'s project under way still wants for its stage (0: none). A lookup, per unit. */
export function grandLacks(world: Pick<World, "economy">, townId: number, kind: CargoKind): number {
  // (A few plans at most: no map made.)
  for (const plan of world.economy.grandPlans.values()) if (plan.townId === townId) {
    const n = stageLacks(plan.id, plan, kind);
    if (n > 0) return n;
  }
  return 0;
}

/** The asset a project's site shows with `stage` of its stages done (0: the fenced plot). */
export const siteAsset = (g: Grand, stage: number): string => `${g.asset}-${Math.max(0, Math.min(g.stages.length, stage))}`;

/** The stage under way's share done, 0–1 (1: finished). */
export function stageFill(id: string, plan: GrandPlan): number {
  const g = grandOf(id);
  const stage = g?.stages[plan.stage];
  if (!stage) return 1;
  const goods = stageWants(stage, plan).goods;
  let got = 0;
  for (const k of kindsOf(goods)) got += Math.min(goods[k]!, plan.got[k] ?? 0);
  return got / Math.max(1, total(goods));
}

// ---- rewards -------------------------------------------------------------------------------------------------

/**
 * The share of every good fewer that town `townId` needs to grow, from the projects finished: the first Cathedral's
 * tenth for every town, and a tenth more in a city with a Cathedral of its own after the first (its local reward).
 */
export function growthCut(world: Pick<World, "economy">, townId?: number): number {
  const first = firstDone(world, "cathedral");
  if (first < 0) return 0;
  return CATHEDRAL_CUT + (townId !== undefined && townId !== first && doneIn(world, "cathedral", townId) ? CATHEDRAL_CUT : 0);
}

/**
 * What the Exhibition gives a town as it opens, toward its growth (game/town-life.ts, `growthOf`): below a city, all it
 * still lacks for its next level (it grows a level); a city or bigger, a quarter of each good its next star wants (what
 * it lacks, at most). `wants` and `got` are its status now.
 */
export function exhibitionGift(level: number, wants: Bag, got: Bag): Bag {
  const out: Bag = {};
  for (const k of kindsOf(wants)) {
    const lack = Math.max(0, wants[k]! - (got[k] ?? 0));
    const give = level < 3 ? lack : Math.min(lack, Math.ceil(wants[k]! * EXHIBITION_SHARE));
    if (give > 0) out[k] = give;
  }
  return out;
}

/**
 * How much more often people come to town `townId`'s stations from the projects, over plain (0: none): the Cathedral's
 * pilgrims, and the wheel's fair week in July (`month`, 0 = January). Each adds to the base, as other boosts do: they
 * don't multiply.
 */
export function grandRiders(world: Pick<World, "economy">, townId: number, month?: number): number {
  let extra = 0;
  if (doneIn(world, "cathedral", townId)) extra += PILGRIMS - 1;
  if (month === FAIR_MONTH && doneIn(world, "ferris-wheel", townId)) extra += FAIR_RIDERS - 1;
  return extra;
}

/** Is it fair week at the wheels' cities now (July, a wheel finished there)? Their towns' ids, in the order started. */
export function fairTowns(world: Pick<World, "economy">, month: number): number[] {
  if (month !== FAIR_MONTH) return [];
  return plansOf(world, "ferris-wheel").filter((w) => grandDone("ferris-wheel", w)).map((w) => w.townId);
}

/**
 * The museum's visitors for months gone by, counted as the wheel's tickets are (`wheelTickets`): `MUSEUM_COINS` a month
 * for each of the `stickers` earned.
 */
export function museumVisitors(world: Pick<World, "economy">, stickers: number, paidTo: number, month: number): { coins: number; paidTo: number } {
  if (!earned(world, "museum")) return { coins: 0, paidTo: month };
  if (paidTo < 0 || month <= paidTo) return { coins: 0, paidTo: Math.max(paidTo, month) };
  return { coins: MUSEUM_COINS * stickers * (month - paidTo), paidTo: month };
}

/**
 * The wheel's tickets for months gone by: `WHEEL_COINS` for each month from `paidTo` (the last month paid, counted
 * from the game's start; −1: none yet) to `month`, once the wheel's finished. Returns the coins and the month paid to.
 */
export function wheelTickets(world: Pick<World, "economy">, paidTo: number, month: number): { coins: number; paidTo: number } {
  if (!earned(world, "ferris-wheel")) return { coins: 0, paidTo: month };
  if (paidTo < 0 || month <= paidTo) return { coins: 0, paidTo: Math.max(paidTo, month) };
  return { coins: WHEEL_COINS * (month - paidTo), paidTo: month };
}

/** The Royal Train's cars, given into the toy box when it's finished: its engine and its saloons. */
export const ROYAL_GIFT: readonly ["look:royal" | "car:passenger", number][] = [
  ["look:royal", 1],
  ["car:passenger", 2],
];
/** The Flyer's, the same: its engine and its three carriages. */
export const FLYER_GIFT: readonly ["look:flyer" | "car:passenger", number][] = [
  ["look:flyer", 1],
  ["car:passenger", 3],
];

// ---- the town card's row -------------------------------------------------------------------------------------

export type GrandState =
  /** Finished here. */
  | "earned"
  /** Under way here. */
  | "building"
  | "build"
  /** Not enough coins. */
  | "short"
  /** Research is waiting for coins: it comes first. */
  | "saving"
  /** Another project is under way here. */
  | "busy"
  /** Started or finished in another town (one of each per map). */
  | "elsewhere"
  /** This town isn't a City ★ yet. */
  | "level"
  /** Only a city known for something else builds it (`Grand.city`). */
  | "specialty";

export interface GrandTile {
  id: GrandId;
  name: string;
  icon: string;
  reward: string;
  short: string;
  state: GrandState;
  coins: number;
  /** What its button or note says. */
  note: string;
  /**
   * What to do next, while it's under way, when that's more than bringing goods (Grand Central: its kit to place from
   * the tray, then a line to put it on). Shown in place of the card's usual note.
   */
  next?: string;
  /** Under way here: the stage's name, its number and goods, and what it's had. */
  stage?: { n: number; of: number; name: string; goods: Bag; got: Bag; riders?: { want: number; got: number } };
}

/** One project's state for town `town` at `level`. */
export function grandState(world: Pick<World, "economy">, p: Progress, town: Town, level: number, g: Grand): GrandState {
  const plan = planIn(world, g.id, town.id);
  if (plan) return grandDone(g.id, plan) ? "earned" : "building";
  if (plansOf(world, g.id).length > 0) return "elsewhere";
  if (level < GRAND_LEVEL) return "level";
  if (g.city && world.economy.specialties.get(town.id)?.id !== g.city) return "specialty";
  if (grandUnderWay(world, town.id)) return "busy";
  if (coinsShort(p) > 0) return "saving";
  if (p.coins < grandCoins(world, g)) return "short";
  return "build";
}

const NOTES: Record<GrandState, (g: Grand, coins: number) => string> = {
  earned: () => "🥇 Earned",
  building: () => "Under way",
  build: (_g, coins) => `Build · ${coins} 🪙`,
  short: (_g, coins) => `Needs ${coins} 🪙`,
  saving: () => "Research first",
  busy: () => "After the one being built",
  elsewhere: () => "One per map: in another town",
  level: () => "When it's a City ★",
  specialty: (g) => `For a ${specialtyOf(g.city)?.name} city`,
};

/** A project's reward: the map-wide one, but for a second one on an older map, in town `townId`: its city's own. */
export const rewardOf = (world: Pick<World, "economy">, g: Grand, townId?: number): { reward: string; short: string } => {
  const first = firstDone(world, g.id);
  return first < 0 || first === townId || townId === undefined || !planIn(world, g.id, townId) ? { reward: g.reward, short: g.short } : { reward: g.local, short: g.localShort };
};

/** The Grand projects row on a town's card: shown on a city's card (level 3 up), every project with its state. */
export function grandRow(world: Pick<World, "economy" | "layout">, p: Progress, town: Town, level: number): GrandTile[] {
  return GRANDS.map((g) => {
    const state = grandState(world, p, town, level, g);
    const plan = planIn(world, g.id, town.id);
    const coins = grandCoins(world, g);
    const tile: GrandTile = { id: g.id, name: g.name, icon: g.icon, ...rewardOf(world, g, town.id), state, coins, note: NOTES[state](g, coins) };
    if (state === "building" && plan) {
      const s = g.stages[plan.stage];
      const want = stageWants(s, plan);
      tile.stage = { n: plan.stage + 1, of: g.stages.length, name: s.name, goods: want.goods, got: { ...plan.got }, ...(want.riders ? { riders: { want: want.riders, got: plan.riders ?? 0 } } : {}) };
      if (g.kits) tile.next = centralNext(world, town);
    }
    return tile;
  });
}

/** A key that changes whenever the row would say something new (the card draws it again only then). */
export function grandRowKey(world: Pick<World, "economy">, p: Progress, townId: number): number {
  let k = coinsShort(p) > 0 ? 1 : 0;
  for (const g of GRANDS) k = Math.imul(k, 31) + (p.coins >= grandCoins(world, g) ? 1 : 0);
  for (const plan of world.economy.grandPlans.values()) {
    k = Math.imul(k, 31) + plan.id.length + plan.townId * 7 + plan.stage * 131 + (plan.townId === townId ? 1 : 0) + (plan.riders ?? 0) * 977;
    for (const g in plan.got) k = Math.imul(k, 31) + (plan.got[g as CargoKind] ?? 0);
  }
  for (const [id, s] of world.economy.specialties) k = Math.imul(k, 31) + id * 7 + s.id.length * 131 + s.from;
  return k | 0;
}

// ---- the site --------------------------------------------------------------------------------------------------

/** The union of footprints (each scaled by `scale`), in the model's own frame: the site the project takes as it grows. */
export function unionFootprint(fps: readonly (Footprint | undefined)[], scale = 1): Footprint | undefined {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const f of fps) {
    if (!f) continue;
    x0 = Math.min(x0, (f.cx - f.hw) * scale);
    x1 = Math.max(x1, (f.cx + f.hw) * scale);
    z0 = Math.min(z0, (f.cz - f.hd) * scale);
    z1 = Math.max(z1, (f.cz + f.hd) * scale);
  }
  if (!(x1 > x0)) return undefined;
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, hw: (x1 - x0) / 2, hd: (z1 - z0) / 2 };
}

/** How far from a city's middle (mm) its project's site may be. */
export const SITE_REACH = 900;

/**
 * Where a project's site can stand by town `town` (its whole footprint `fp`, every stage's: `unionFootprint`): clear,
 * level land in rings round the town's station, nearest first, along or across the map, by the props' own rule
 * (`checkProp`), out of every placed depot's and kit's yard (`worldYards`: their squares aren't marked on the map, so
 * `checkProp` alone let a site onto a placed workshop's yard: report 2026-11-22), off roads and lanes and off farms'
 * fields (`siteWhy`).
 * Null if there's no room.
 */
export function siteSpot(world: Pick<World, "landscape" | "layout" | "props" | "stations" | "depots">, town: Town, fp: Footprint, footprint: (asset: string) => Footprint | undefined): PropPose | null {
  const ctx = { land: world.landscape, track: new TrackIndex(world.layout), props: world.props, footprint };
  const yards = worldYards(world);
  const station = world.layout.getPiece(world.stations.get(town.id) ?? -1)?.pose ?? town.centre;
  const reach = Math.hypot(fp.hw, fp.hd);
  // (Rings 36 mm apart, from just clear of the station out to the reach: a few hundred checks, on a tap.)
  for (let r = reach; r <= SITE_REACH + reach; r += 36) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / 72));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = Math.round((station.x + Math.cos(a) * r) / 2) * 2;
      const z = Math.round((station.z + Math.sin(a) * r) / 2) * 2;
      if (Math.hypot(x - town.centre.x, z - town.centre.z) > SITE_REACH + reach) continue;
      for (const heading of [0, Math.PI / 2]) {
        const pose = { x, z, heading };
        const c = checkProp(ctx, fp, pose, "land");
        if (c.kind === "clear" && !siteWhy(world.landscape, yards, fp, pose)) return { ...pose, y: c.y };
      }
    }
  }
  return null;
}

/**
 * What a site at `pose` would stand on beyond `checkProp`'s rule: a placed depot's or kit's yard (`yards`: `worldYards`),
 * a road or lane, or a farm's field (its industry's ground); null if none. (A prop dropped from the tray may stand by a
 * lane; a project's site is a big fenced plot, and never covers a road or a field.)
 */
export function siteWhy(land: Landscape, yards: readonly PlacedYard[], fp: Footprint, pose: Pick<PropPose, "x" | "z" | "heading">): "yard" | "road" | "field" | null {
  if (footprintInYards(yards, fp, pose)) return "yard";
  const grid = land.grid;
  const pts = footprintSamples(fp, pose);
  for (let i = 0; i < pts.length; i += 2) {
    const cell = grid.cellAtWorld(pts[i], pts[i + 1]);
    if (cell === -1) continue;
    const surf = grid.surface[cell];
    if (surf === SURF_ROAD || surf === SURF_LANE || grid.road[cell] !== 0) return "road";
    if (grid.feature[cell] === FEAT_FIELD) return "field";
  }
  return null;
}

/** Said when a grand project's site is dropped on the tray: it's its city's, never put in the toy box. */
export const GRAND_STAYS = "Grand projects stay on the map: drop it by its city";

/** How a grand project's site moves when the player picks it up (`Interaction.siteMove`). */
export interface SiteMove {
  /** Its whole footprint, every stage's (`unionFootprint`), scaled. */
  readonly fp: Footprint;
  /** Why it can't stand at `pose` beyond the props' rule and the yards (the drag checks those): too far, a road. */
  why(pose: Pick<PropPose, "x" | "z" | "heading">): string | null;
}

/**
 * The rule a site moved by the player keeps (spec 2026-11-22-grand-placement.md, step 1): near its city, as `siteSpot`
 * looks (`SITE_REACH` from its middle, the site's own reach added), and never on a road, a lane or a field (`siteWhy`). The
 * yards are the drag's own check (`Interaction.propInYard`, cached), so not looked at here: this runs on every move.
 */
export function siteMoveRule(land: Landscape, town: Town, g: Grand, fp: Footprint): SiteMove {
  const reach = SITE_REACH + Math.hypot(fp.hw, fp.hd);
  return {
    fp,
    why: (pose) => {
      if (Math.hypot(pose.x - town.centre.x, pose.z - town.centre.z) > reach) return `The ${g.name} stays by ${town.name}`;
      const why = siteWhy(land, [], fp, pose);
      if (why === "road") return `Not on a road: the ${g.name} needs open ground`;
      if (why === "field") return `Not on a farm's field: the ${g.name} needs open ground`;
      return null;
    },
  };
}

export type StartResult = "started" | "no-room" | "not-now";

/**
 * Tap Build on a project's tile: its site found by the city (`spot`, null: no room, nothing paid), its coins paid, its
 * fenced plot put up there (`putUp`: the prop's id), and its first stage's goods awaited at the city's station.
 */
export function startGrand(world: Pick<World, "economy">, p: Progress, town: Town, level: number, id: GrandId, spot: () => PropPose | null, putUp: (asset: string, pose: PropPose, scale: number) => number): StartResult {
  const g = grandOf(id);
  if (!g || grandState(world, p, town, level, g) !== "build") return "not-now";
  const pose = spot();
  if (!pose) return "no-room";
  const big = world.economy.grandPlans.size >= FIRST_GRANDS;
  p.coins -= grandCoins(world, g);
  const prop = putUp(siteAsset(g, 0), pose, g.scale);
  world.economy.grandPlans.set(planKey(id, town.id), { id, townId: town.id, stage: 0, got: {}, prop, ...(big ? { big } : {}) });
  world.economy.acceptsChanged();
  return "started";
}

/** A plan moved on a stage, or finished (`local`: not the map's first of it finished, so its reward is its city's own). */
export type GrandEvent = { kind: "stage"; id: GrandId; townId: number; stage: number } | { kind: "earned"; id: GrandId; townId: number; local: boolean };

/**
 * Goods came in: every plan whose stage under way has all its goods moves on a stage (its site's model swapped by
 * `swap`); a plan with its last stage done is earned. Returns what happened, for toasts and rewards. Cheap: a few plans.
 */
export function advanceGrands(world: Pick<World, "economy">, swap: (prop: number, asset: string) => void): GrandEvent[] {
  const out: GrandEvent[] = [];
  for (const raw of world.economy.grandPlans.values()) {
    const plan = raw as GrandPlan;
    const g = grandOf(plan.id);
    if (!g) continue;
    while (plan.stage < g.stages.length && stageFilled(g.id, plan)) {
      // (Another of it finished already: this one's reward is its city's own.)
      const local = firstDone(world, g.id) >= 0;
      plan.stage++;
      plan.got = {};
      delete plan.riders;
      if (plan.prop >= 0) swap(plan.prop, siteAsset(g, plan.stage));
      // (Grand Central: its city's station is the site, its kit swapped by the caller on the "stage" event.)
      out.push(plan.stage >= g.stages.length ? { kind: "earned", id: g.id, townId: plan.townId, local } : { kind: "stage", id: g.id, townId: plan.townId, stage: plan.stage });
    }
  }
  if (out.length > 0) world.economy.acceptsChanged();
  return out;
}

/**
 * The Exhibition opens: every town's gift toward its growth (`exhibitionGift`), added to what it has had
 * (`Economy.grandGift`), from `status` (each town's as it is now); a second one and after (`only`), its city's alone.
 * Returns the towns given to.
 */
export function giveExhibition(world: Pick<World, "economy">, land: Landscape, status: (townId: number) => { level: number; wants: Bag; got: Bag }, only?: number): number[] {
  const given: number[] = [];
  for (const t of land.towns) {
    if (only !== undefined && t.id !== only) continue;
    const s = status(t.id);
    const gift = exhibitionGift(s.level, s.wants, s.got);
    if (kindsOf(gift).length === 0) continue;
    const bag = world.economy.grandGift.get(t.id) ?? {};
    addInto(bag, gift);
    world.economy.grandGift.set(t.id, bag);
    given.push(t.id);
  }
  return given;
}

// ---- the Journal's Achievements tab ------------------------------------------------------------------------------

/** A town as the Achievements tab sees it: its level, and its goods toward the next. */
export interface TownStanding {
  town: Town;
  level: number;
  /** Its level's name ("City ★"). */
  name: string;
  have: number;
  need: number;
}

/** A town a project could be built in, on its achievement's list ("Build it in"): a tap opens its card there. */
export interface AchievementCity {
  townId: number;
  name: string;
  /** Its level's name, stamped ("City ★"). */
  level: string;
  /** What it can do: "Ready: start it for 400 🪙", "Building the Cathedral: one at a time", "41 of 60 goods to City ★". */
  note: string;
  /** It can start it now (a peg, listed first). */
  ready: boolean;
  /** A City ★ (its card opens on Projects; otherwise on Grow). */
  star: boolean;
}

export interface AchievementView {
  id: GrandId;
  name: string;
  icon: string;
  reward: string;
  /** Stages done, and how many. */
  done: number;
  of: number;
  earned: boolean;
  /** Where it is (the first city's name it was started in), once started. */
  town: string | null;
  /** Every city it's started in, in the order started: its stages done there, and if finished. */
  builtIn: { townId: number; name: string; done: number; earned: boolean }[];
  /** What's next: "Stage 2 of 4: The iron hall", "Pick a City ★ to build it in" … */
  line: string;
  /** The City ★s it could be built in next (not started there), ready ones first, then the Cities nearly one (with no City ★, the towns nearest to one; at most 4). */
  cities: AchievementCity[];
}

/** How many towns a project's "Build it in" list shows at most. */
export const CITY_ROWS = 4;

/** Each town's row for project `g` (not started): what it can do with it, by `grandState`. */
function cityRows(world: Pick<World, "economy">, p: Progress, g: Grand, towns: readonly TownStanding[]): AchievementCity[] {
  const stars = towns.filter((t) => t.level >= GRAND_LEVEL);
  // (For one kind of city's project: what this one is, or that it's still to pick.)
  const known = (townId: number) => {
    const s = specialtyOf(world.economy.specialties.get(townId)?.id);
    return s ? `It's a ${s.name} city: this is for a ${specialtyOf(g.city)?.name} city` : `Make it a ${specialtyOf(g.city)?.name} city first`;
  };
  const rows = stars.map((t): AchievementCity & { order: number } => {
    const state = grandState(world, p, t.town, t.level, g);
    const busy = grandUnderWay(world, t.town.id);
    const coins = grandCoins(world, g);
    const note =
      state === "build"
        ? `Ready: start it for ${coins} 🪙`
        : state === "short"
          ? `Needs ${coins} 🪙 (you have ${Math.floor(p.coins)})`
          : state === "saving"
            ? "Research first: it's waiting for coins"
            : state === "busy" && busy
              ? `Building the ${grandOf(busy.id)?.name ?? "project"}: one at a time`
              : state === "specialty"
                ? known(t.town.id)
                : NOTES[state](g, coins);
    return { townId: t.town.id, name: t.town.name, level: t.name, note, ready: state === "build", star: true, order: state === "build" ? 0 : 1 };
  });
  // Then the Cities nearly City ★; with no City ★ on the map, the towns nearest to one (the biggest, the fullest), so
  // the list is never a dead end.
  const others = towns
    .filter((t) => t.level < GRAND_LEVEL && (t.level >= GRAND_LEVEL - 1 || stars.length === 0))
    .sort((a, b) => b.level - a.level || b.have / Math.max(1, b.need) - a.have / Math.max(1, a.need))
    .map((t) => ({ townId: t.town.id, name: t.town.name, level: t.name, note: `${t.have} of ${t.need} goods to grow`, ready: false, star: false, order: 2 }));
  return [...rows.sort((a, b) => a.order - b.order), ...others].slice(0, CITY_ROWS).map(({ order: _, ...r }) => r);
}

/**
 * The Achievements tab: every grand project, its stages done, and where it's built; one not started lists the towns it
 * could be built in (`towns`: every town's standing, from `statusOf`).
 */
export function achievements(world: Pick<World, "economy" | "landscape">, p: Progress, towns: readonly TownStanding[]): AchievementView[] {
  const anyCityStar = towns.some((t) => t.level >= GRAND_LEVEL);
  return GRANDS.map((g) => {
    const plans = plansOf(world, g.id);
    const nameOf = (townId: number) => world.landscape.towns.find((t) => t.id === townId)?.name ?? "your railway";
    const builtIn = plans.map((pl) => ({ townId: pl.townId, name: nameOf(pl.townId), done: Math.min(pl.stage, g.stages.length), earned: grandDone(g.id, pl) }));
    const town = builtIn[0]?.name ?? null;
    const isEarned = builtIn.some((b) => b.earned);
    // (The bar: finished, or the furthest one under way.)
    const done = isEarned ? g.stages.length : Math.max(0, ...builtIn.map((b) => b.done));
    const where = builtIn.map((b) => (b.earned ? `Earned in ${b.name}` : `Stage ${b.done + 1} of ${g.stages.length} in ${b.name}: ${g.stages[b.done].name.replace(/^The /, "the ")}`));
    const line = where.length > 0 ? where.join(" · ") : anyCityStar ? "Pick a City ★ to build it in" : "Grow a town into a City ★ to build it";
    // (One per map: started, there's no other city for it.)
    const cities = plans.length > 0 ? [] : cityRows(world, p, g, towns);
    return { id: g.id, name: g.name, icon: g.icon, reward: rewardOf(world, g).reward, done, of: g.stages.length, earned: isEarned, town, builtIn, line, cities };
  });
}

/** How many of the grand projects are earned on this map (each counted once, wherever it's built). */
export function earnedCount(world: Pick<World, "economy">): number {
  let n = 0;
  for (const g of GRANDS) if (earned(world, g.id)) n++;
  return n;
}

/**
 * What a riders stage counts, in words (Grand Central's last, `countRider`): before it starts, "60 riders to or from
 * the city by train"; under way, with `got`, "Riders to or from the city by train: 12 / 60".
 */
export function ridersWords(want: number, got?: number): string {
  return got === undefined ? `${want} riders to or from the city by train` : `Riders to or from the city by train: ${Math.min(got, want)} / ${want}`;
}

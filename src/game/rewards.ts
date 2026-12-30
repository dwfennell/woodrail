import { statusOf } from "./town-life";
import { CARGO, GOODS_ICON, goodsName, type CargoKind } from "../economy/cargo";
import { capOf, RECIPES } from "../economy/economy";
import { kindsOf, total, type Bag } from "../economy/goods";
import type { Town } from "../landscape";
import { workshops } from "./crafting";
import { amountAt, BOOST_FLOOR, CARD_AMOUNTS, CARD_KINDS, CARDS_PER_OFFER, type CardKind, type GrowthCard, type Offer } from "./growth-cards";
import { MARKET_BONUS, townLandmarks } from "./landmarks";
import { FUNFAIR_FOOD, townPlaces } from "./places";
import { TAKEN_KEPT, type Progress, type Taken } from "./progress";
import { deliver, lacking, lacks } from "./research";
import { techOf } from "./tech";
import { isEngineThing, isFree, isGift, isLooksOnly, ruleOf, thingName, THING_RULES, type ThingId } from "./things";
import { FOODS, payFor, type TownStatus } from "./towns";
import type { World } from "./world";
import type { CarKind } from "../sim";
import { trainIcon } from "../ui/icons";
import { languageCode, mid, type Msg, say, tr, trn } from "../i18n";

/**
 * What Game mode gives for what happens on the railway, in one place for the game and for headless playthroughs:
 * coins for goods a town receives, and when a town grows a choice of three cards (planks, coins, a crate, a wagon, a
 * research boost, rare cargo), never a blueprint: blueprints are researched at a school.
 */

/**
 * A town received `n` units of `kind` (it was `before` then; the game's towns had had `soFar` of that kind before these,
 * `deliveredSoFar`): pay for them. Returns the coins paid.
 */
export function payDelivery(p: Progress, kind: CargoKind, n: number, before: TownStatus, soFar: number, town?: Town): number {
  // A town with a market pays half again.
  // A town on the far shore pays half again (spec 2026-12-24-far-shore.md), a market's on top.
  // A town with a funfair pays a quarter more for food (game/places.ts).
  const fair = town && FOODS.has(kind) && townPlaces(town).has("funfair") ? FUNFAIR_FOOD : 1;
  const bonus = (town && townLandmarks(town).has("market") ? MARKET_BONUS : 1) * fair * (town?.far ? FAR_PAYS : 1);
  // The first `FIRST_LOADS` of each good a game's towns receive pay double (spec 2026-11-28-late-game-coin-sinks.md §5:
  // the second hour's pinch), and never again: a few hundred coins over a game's first hours.
  const doubled = Math.max(0, Math.min(n, FIRST_LOADS - soFar));
  let paid = Math.round(payFor(kind, before) * (n + doubled) * bonus);
  // The game's first flour pays a bonus, once: the mill (400 coins, minute ~48) pays its way sooner.
  if (kind === "flour" && n > 0 && !p.firstFlour) {
    p.firstFlour = true;
    paid += FIRST_FLOUR_BONUS;
  }
  p.coins += paid;
  return paid;
}

/** What a far shore town pays for goods, against one at home: why trains go over the bridge. */
export const FAR_PAYS = 1.5;

/** How many units of each good, the game's first, pay double (`payDelivery`). */
export const FIRST_LOADS = 5;

/** How many units of `kind` the game's towns have received in all (what `payDelivery`'s `soFar` counts, less these `n`). */
export function deliveredSoFar(world: World, kind: CargoKind): number {
  let total = 0;
  for (const bag of world.economy.deliveredGoods.values()) total += bag[kind] ?? 0;
  return total;
}

/**
 * The News when a game's towns receive their very first goods (`allBefore`: every good they'd had before these, 0): the
 * first loads pay double, said once. A save past it (any goods received) never hears it.
 */
export function firstLoadsNews(allBefore: number, town: string): string | null {
  return allBefore === 0 ? tr("First delivery! {town} pays double: the first {n} of each good pay twice", { town, n: FIRST_LOADS }) : null;
}

/** How many goods of every kind the game's towns have received in all. */
export function deliveredAll(world: World): number {
  let n = 0;
  for (const bag of world.economy.deliveredGoods.values()) n += total(bag);
  return n;
}

/** Coins the first flour delivered in a game pays on top of its price (QA: coins sat near 0 after the mill was bought). */
export const FIRST_FLOUR_BONUS = 60;

/** A save from before the first-flour bonus whose map has had flour already: no bonus to come. */
export function flourBefore(p: Progress, world: World): void {
  for (const bag of world.economy.deliveredGoods.values()) if ((bag.flour ?? 0) > 0) p.firstFlour = true;
}

/** The school's piece (the first village's present). */
const SCHOOL: ThingId = "piece:depot-school";

/** Industry buildings (and the workshop): never in a crate. */
const isBuilding = (id: ThingId) => id.startsWith("piece:depot-");

/**
 * A crate for a town that grew to `level`: `level + 1` different things you know how to make (no buildings, and
 * nothing that's only a look in Game mode: `isLooksOnly`), two of a piece of track, one of a car or furniture. Empty if
 * you know nothing that costs anything yet.
 */
export function crateFor(p: Progress, level: number, random: () => number, except?: ThingId): [ThingId, number][] {
  // (Of the engines, the plain one: the others are picked at the workshop, not drawn. The metro train as before.)
  // No engine before Signals and routes: on one line a second train only meets the first head on (it comes with them).
  const engineOk = p.learned.has("routes");
  const known = (Object.keys(THING_RULES) as ThingId[]).filter((id) => id !== except && !isBuilding(id) && !isFree(id) && !isGift(id) && !isLooksOnly(id) && p.knows(id) && (engineOk || id !== "car:engine") && (!isEngineThing(id) || id === "car:engine" || id === "look:metro"));
  const out: [ThingId, number][] = [];
  while (out.length < level + 1 && known.length > 0) {
    const id = known.splice(Math.floor(random() * known.length), 1)[0];
    out.push([id, id.startsWith("piece:") ? 2 : 1]);
  }
  return out;
}

/** "2 Switches, 1 Coach": what's in a crate (or a gift), for cards and toasts. */
export function describeThings(things: readonly [ThingId, number][]): string {
  return things.map(([id, n]) => countOf(id, n)).join(", ");
}

/** "1 Coach", "2 Switches"; in a language whose plurals aren't made by adding an "s", "2 × Weiche". */
const countOf = (id: ThingId, n: number): string => (n === 1 ? `1 ${thingName(id)}` : languageCode() === "en" ? `${n} ${plural(ruleOf(id)?.label ?? id)}` : `${n} × ${thingName(id)}`);

/** "Turnbacks", "Switches", "Flatbed wagons". */
function plural(label: string): string {
  return /(s|x|ch|sh)$/.test(label) ? `${label}es` : `${label}s`;
}

/**
 * The first time any of your towns reaches a level, a present: a timber wagon and a school for your first village, an
 * industry building for your first town, an engine (once Signals and routes are learned; before, two switches or wagons in its
 * place) and the grandest industry you know for your first city. Returns what was given (into the toy box), or empty if that level was reached before. (No second
 * engine before Signals and routes: on one line two trains only turn each other back. It comes with them: see `learnGift`.)
 */
export function firstTimeGift(p: Progress, level: number): [ThingId, number][] {
  if (level <= p.bestLevel) return [];
  const gifts: [ThingId, number][] = [];
  for (let l = p.bestLevel + 1; l <= Math.min(level, 3); l++) gifts.push(...giftFor(p, l));
  p.bestLevel = level;
  for (const [id, n] of gifts) p.add(id, n);
  return gifts;
}

/**
 * A present for learning blueprint `id`: Signals and routes bring a second engine (a passing loop with signals is where two trains
 * can share a line), unless you've two already. Returns what was given (into the toy box), or empty.
 */
export function learnGift(p: Progress, id: string): [ThingId, number][] {
  // The circus train's cages (late-game spec K1: special trains are gifts, one each, never bought).
  if (id === "circus") {
    if ((p.owned.get("car:cage") ?? 0) > 0) return [];
    p.add("car:cage", 2);
    return [["car:cage", 2]];
  }
  if (id !== "routes" || p.engines() >= 2) return [];
  p.add("car:engine", 1);
  return [["car:engine", 1]];
}

function giftFor(p: Progress, level: number): [ThingId, number][] {
  // Industry buildings you know, cheapest first (by the coins they'd cost). (Not the school: the first village's.)
  const industries = (Object.keys(THING_RULES) as ThingId[]).filter((id) => isBuilding(id) && id !== SCHOOL && THING_RULES[id]!.coins && p.knows(id));
  industries.sort((a, b) => THING_RULES[a]!.coins! - THING_RULES[b]!.coins!);
  // The first village: a wagon, and a school to research blueprints at (beside a town).
  if (level === 1) return [["car:timber", 1], [SCHOOL, 1]];
  if (level === 2) return industries.length > 0 ? [[industries[0], 1], ["piece:buffer-turnback", 2]] : [["piece:depot-workshop", 1], ["piece:buffer-turnback", 2]];
  // The first city: an engine only once Signals and routes are learned (till then it would only meet the first train head on);
  // before, a stand-in worth as much (QA: with no industry known yet, the present was empty).
  const engine: [ThingId, number] = p.learned.has("routes") ? ["car:engine", 1] : standIn(p);
  return [engine, ...(industries.length > 0 ? [[industries[industries.length - 1], 1] as [ThingId, number]] : [])];
}

/**
 * The first city's present in the engine's place before Signals and routes, worth what it is (6 planks): two switches toward the
 * passing loop signals will need, once Switches are learned; till then two flatbed wagons (a longer train for the one
 * engine).
 */
function standIn(p: Progress): [ThingId, number] {
  return p.knows("piece:switch") ? ["piece:switch", 2] : ["car:timber", 2];
}

/** Room for planks left in the workshops' yards (each up to its cap). */
export function plankRoom(world: World): number {
  let n = 0;
  for (const d of workshops(world)) n += Math.max(0, capOf(d.role) - d.piles[CARGO.planks.index]);
  return n;
}

/** Put up to `n` planks into the workshops' yards, first workshop first. Returns how many went in. */
function plankYards(world: World, n: number): number {
  let left = n;
  for (const d of workshops(world)) {
    const i = CARGO.planks.index;
    const put = Math.min(left, Math.max(0, capOf(d.role) - d.piles[i]));
    d.piles[i] += put;
    left -= put;
  }
  return n - left;
}

/** Is a school on the map? */
function schoolPlaced(world: World): boolean {
  return world.economy.allDepots().some((d) => d.role === "school");
}

/**
 * What a research boost of `share` puts into the current research now: that share of each good it lacks (rounded up),
 * at least `BOOST_FLOOR` of it, but no more than it lacks. A good that would come to fewer than the floor (it lacks
 * only a few) is left out, so every good a card shows is the floor or more (QA N2: "+1\uE000 2🌾"). Empty if none is.
 */
export function boostGoods(p: Progress, share: number): Bag {
  const out: Bag = {};
  const short = lacks(p);
  for (const k of kindsOf(short)) {
    const n = Math.min(short[k]!, Math.max(BOOST_FLOOR, Math.ceil(short[k]! * share)));
    if (n >= BOOST_FLOOR) out[k] = n;
  }
  return out;
}

/** Is a boost worth a card now: `BOOST_FLOOR` goods or more in all (else another kind takes its place)? */
export function boostWorth(p: Progress, share: number): boolean {
  return total(boostGoods(p, share)) >= BOOST_FLOOR;
}

/**
 * A rare good for the current research: one it lacks that none of your depots makes (grain before a farm, stone before
 * a quarry). Null if there's none.
 */
export function rareGood(p: Progress, world: World): CargoKind | null {
  const short = kindsOf(lacks(p));
  if (short.length === 0) return null;
  const made = new Set<CargoKind>();
  for (const d of world.economy.allDepots()) for (const k of RECIPES[d.role].gives) made.add(k);
  return short.find((k) => !made.has(k)) ?? null;
}

/** Wagons a card can give (known ones; not the engine, which a city gives, nor the track cleaner). */
function wagonsKnown(p: Progress): ThingId[] {
  return (Object.keys(THING_RULES) as ThingId[]).filter((id) => id.startsWith("car:") && id !== "car:engine" && id !== "car:cleaner" && !isGift(id) && p.knows(id));
}

/** A card of `kind` for a town that grew to `level`, or null if that kind can't be offered now. */
export function cardFor(p: Progress, world: World, kind: CardKind, level: number, random: () => number): GrowthCard | null {
  switch (kind) {
    case "planks": {
      // Only what fits in the yards (the card says so), so none is lost.
      const n = Math.min(amountAt(CARD_AMOUNTS.planks, level), plankRoom(world));
      return n > 0 ? { kind, n } : null;
    }
    case "coins":
      return { kind, n: amountAt(CARD_AMOUNTS.coins, level) };
    case "crate": {
      const things = crateFor(p, amountAt(CARD_AMOUNTS.crate, level) - 1, random);
      return things.length > 0 ? { kind, things } : null;
    }
    case "wagon": {
      // A city's is an engine, but only once Signals and routes are learned (before, a second train only meets the first head on).
      if (level >= 3 && p.learned.has("routes")) return { kind, id: "car:engine" };
      const known = wagonsKnown(p);
      return known.length > 0 ? { kind, id: known[Math.floor(random() * known.length)] } : null;
    }
    case "boost": {
      // Only while a research is picked and short of goods, enough of them to be worth a card.
      const share = amountAt(CARD_AMOUNTS.boost, level);
      return boostWorth(p, share) ? { kind, share } : null;
    }
    case "rare": {
      // From a town up, with a school to bring it to, and only a good the research lacks that you can't make.
      const n = amountAt(CARD_AMOUNTS.rare, level);
      const good = n > 0 && schoolPlaced(world) ? rareGood(p, world) : null;
      return good ? { kind, good, n } : null;
    }
  }
}

/**
 * Cards that are each a real choice: the wagon card's car is never in the crate beside it (QA: a crate with the wagon's
 * car and more made the wagon card no choice). The crate keeps its size where it can; the wagon card takes another
 * known wagon not in the crate. With none, the wagon card goes if enough other kinds are left for a full offer;
 * else (a new game's first village knows only the flatbed and turnbacks: coins, a crate and the wagon are all it can
 * offer) the crate is drawn again without the wagon's car, smaller if nothing else is known, so three cards stay (QA:
 * a first village offered only two, coins and a crate). The wagon card goes then only if the crate would be empty.
 * (The other kinds aren't counted in things: none holds another.)
 */
function apart(p: Progress, pool: GrowthCard[], random: () => number): GrowthCard[] {
  const c = pool.findIndex((x) => x.kind === "crate");
  const k = pool.findIndex((x) => x.kind === "wagon");
  if (c === -1 || k === -1) return pool;
  const crate = pool[c] as Extract<GrowthCard, { kind: "crate" }>;
  const inCrate = new Set(crate.things.map(([id]) => id));
  const wagon = pool[k] as Extract<GrowthCard, { kind: "wagon" }>;
  if (!inCrate.has(wagon.id)) return pool;
  const others = wagonsKnown(p).filter((id) => !inCrate.has(id));
  if (others.length > 0) {
    pool[k] = { kind: "wagon", id: others[Math.floor(random() * others.length)] };
    return pool;
  }
  // Enough other kinds for a full offer: the wagon card goes, the crate keeps its size. Else (a new game's first
  // village: coins, a crate, the flatbed) the crate is drawn again without the wagon's car.
  const things = pool.length > CARDS_PER_OFFER ? [] : crateFor(p, crate.things.length - 1, random, wagon.id);
  if (things.length > 0) pool[c] = { kind: "crate", things };
  else pool.splice(k, 1);
  return pool;
}

/**
 * A town grew to `level` (1 a village, 2 a town, 3 a city…): it offers three cards of different kinds, drawn from those
 * that can be offered now, with amounts by its level. Never a blueprint. The offer waits in `p.offers` till one is
 * taken. Returns it (null if none could be offered, or the level is unknown).
 */
export function offerOnGrowth(p: Progress, world: World, townName: string, level: number, random: () => number): Offer | null {
  if (level <= 0) return null;
  const pool = apart(p, CARD_KINDS.map((k) => cardFor(p, world, k, level, random)).filter((c): c is GrowthCard => c !== null), random);
  const cards: GrowthCard[] = [];
  while (cards.length < CARDS_PER_OFFER && pool.length > 0) cards.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  if (cards.length === 0) return null;
  const offer: Offer = { from: townName, level, cards };
  p.offers.push(offer);
  return offer;
}

/**
 * A v12 save's offers (`p.oldOffers`), now its map is in: each drawn again as a growing town's cards, at its town's
 * level now (a village's if the town's not found). True if any were.
 */
export function redrawOldOffers(p: Progress, world: World, random: () => number): boolean {
  if (p.oldOffers.length === 0) return false;
  for (const from of p.oldOffers.splice(0)) {
    const town = world.landscape.towns.find((t) => t.name === from);
    const level = town ? statusOf(world, town.id).level : 0;
    offerOnGrowth(p, world, from, Math.max(1, level), random);
  }
  return true;
}

/** A card as the growth sheet shows it: a big icon, its amount, one line, and whether it can be taken now (if not, why). */
export interface CardView {
  kind: CardKind;
  icon: string;
  amount: string;
  line: string;
  ok: boolean;
  why?: string;
  /** What the toast says once it's taken, where that's more than the amount: "+3\uE000 to Bridges" (QA: where it went). */
  taken?: string;
}

/** A car's picture, as the toy box and the tray draw it ("car:hopper" → a hopper's side view). */
export function carIcon(id: ThingId): string {
  return `<span class="gs-car">${trainIcon([id.slice(4) as CarKind])}</span>`;
}

/** "4\uE000 3🌾". */
const goodsLine = (bag: Bag) =>
  kindsOf(bag)
    .map((k) => `${bag[k]}${GOODS_ICON[k]}`)
    .join(" ");

/** A research's name. */
const researchName = (id: string): string => say(techOf(id)!.label as Msg);

/** A card taken, its goods gone into research `id`: "+3\uE000 to Bridges". */
const intoResearch = (goods: string, id: string): string => tr("+{goods} to {research}", { goods, research: researchName(id) });

/** How a card reads now (what it gives depends on the yards and the research as they are now). */
export function cardView(p: Progress, world: World, card: GrowthCard): CardView {
  switch (card.kind) {
    case "planks": {
      const n = Math.min(card.n, plankRoom(world));
      const line = tr("Into your workshop's yard");
      if (n > 0) return { kind: card.kind, icon: GOODS_ICON.planks, amount: trn(n, "+{n} planks", "+{n} planks"), line, ok: true };
      return { kind: card.kind, icon: GOODS_ICON.planks, amount: trn(card.n, "+{n} planks", "+{n} planks"), line, ok: false, why: workshops(world).length === 0 ? tr("Place your workshop first") : tr("Your workshop's yard is full") };
    }
    case "coins":
      return { kind: card.kind, icon: "🪙", amount: trn(card.n, "+{n} coins", "+{n} coins"), line: tr("To spend as you like"), ok: true };
    case "crate":
      // One kind of thing: the crate says what's in it ("A crate: 2 Turnbacks"; QA 2026-11-03: "A crate: 1 thing" over
      // "2 Turnbacks" read as a mismatch). Several: how many kinds, then the list.
      if (card.things.length === 1) return { kind: card.kind, icon: "📦", amount: tr("A crate: {things}", { things: describeThings(card.things) }), line: tr("Into the tray"), ok: true };
      return { kind: card.kind, icon: "📦", amount: tr("A crate: {n} things", { n: card.things.length }), line: describeThings(card.things), ok: true };
    case "wagon":
      // The car itself, drawn as the toy box and the tray draw it (QA: it was always 🚃).
      return { kind: card.kind, icon: carIcon(card.id), amount: `1 ${thingName(card.id)}`, line: tr("Into the tray"), ok: true };
    case "boost": {
      const bag = boostGoods(p, card.share);
      const id = p.research.current;
      const pct = Math.round(card.share * 100);
      if (id && boostWorth(p, card.share)) return { kind: card.kind, icon: "📘", amount: `+${goodsLine(bag)}`, line: tr("{pct}% of what {research} still needs", { pct, research: researchName(id) }), ok: true, taken: intoResearch(goodsLine(bag), id) };
      return { kind: card.kind, icon: "📘", amount: tr("{pct}% research boost", { pct }), line: tr("Goods into your research"), ok: false, why: kindsOf(lacks(p)).length > 0 ? tr("Your research is nearly in") : tr("Pick a research that needs goods") };
    }
    case "rare": {
      const label = mid(goodsName(card.good));
      const n = Math.min(card.n, lacking(p, card.good));
      const line = tr("Rare cargo for your research");
      const id = p.research.current;
      if (n > 0) return { kind: card.kind, icon: GOODS_ICON[card.good], amount: `+${n} ${label}`, line, ok: true, ...(id ? { taken: intoResearch(`${n} ${label}`, id) } : {}) };
      return { kind: card.kind, icon: GOODS_ICON[card.good], amount: `+${card.n} ${label}`, line, ok: false, why: tr("Your research needs no {goods} now", { goods: label }) };
    }
  }
}

/**
 * Take card `i` of offer `k`: it's applied (planks into the yards, coins, things into the toy box, goods into the
 * research) and the offer is done. Returns how it read (for the toast), or null if it can't be taken now (the offer
 * keeps waiting). Goods into the research change what schools take: the caller tells the economy.
 */
export function takeCard(p: Progress, world: World, k: number, i: number): CardView | null {
  const card = p.offers[k]?.cards[i];
  if (!card) return null;
  const view = cardView(p, world, card);
  if (!view.ok) return null;
  const gave: Taken = { from: p.offers[k].from, level: p.offers[k].level };
  const into = p.research.current;
  const goods = (g: CargoKind, n: number) => {
    const took = deliver(p, g, n);
    if (took > 0 && into !== null) {
      gave.to = into;
      (gave.goods ??= []).push([g, took]);
    }
  };
  switch (card.kind) {
    case "planks":
      plankYards(world, card.n);
      break;
    case "coins":
      p.coins += card.n;
      gave.coins = card.n;
      break;
    case "crate":
      for (const [id, n] of card.things) p.add(id, n);
      gave.owned = card.things.map(([id, n]) => [id, n]);
      break;
    case "wagon":
      p.add(card.id, 1);
      gave.owned = [[card.id, 1]];
      break;
    case "boost": {
      const bag = boostGoods(p, card.share);
      for (const g of kindsOf(bag)) goods(g, bag[g]!);
      break;
    }
    case "rare":
      goods(card.good, card.n);
      break;
  }
  p.taken.push(gave);
  if (p.taken.length > TAKEN_KEPT) p.taken.splice(0, p.taken.length - TAKEN_KEPT);
  p.offers.splice(k, 1);
  return view;
}

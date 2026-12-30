import type { Bag } from "../economy/goods";
import { addInto, addTo, kindsOf, minus, plus, total } from "../economy/goods";
import type { CargoKind } from "../economy/cargo";
import type { DepotState } from "../economy";
import { LandEditor } from "../landscape/edit";
import { CELL, type Town } from "../landscape";
import { propsInRect } from "../props/placement";
import { joinedByRoad } from "../roads/graph";
import { ROW_CIVIC } from "../props/rows";
import { addTownProps, fitScale, PLACE_MIN_FIT, setTownStoreys } from "../props/towns";
import type { SignBadge } from "../render/landscape-view";
import type { Footprint } from "../props/placement";
import type { PropStore } from "../props/store";
import { buildOnLots, changedBuildings, laysStreets, lotPoint, nextLots, type Lot } from "./town-growth";
import { dueLandmarks } from "./landmarks";
import { hasPostOffice, mailEveryAt, POST_TECH, SANDBOX_MAIL_LEVEL } from "./post";
import { placeOf, smileCap, planDone, planLacks, townPlaces, townSmiles, type Place } from "./places";
import { withFairSmile } from "./fairs";
import { visitSmile } from "./royal";
import { grandLacks, growthCut, stageLacks } from "./grand";
import { secretOfStop } from "./secrets";
import { wonderAt, wonderLacks, wonderTake } from "./wonders";
import { housesBy, STAPLES, townStatus, wantsWith, type TownStatus } from "./towns";
import type { World } from "./world";

/** How many goods a town has received in all (`total(receivedBy(…))`, without making the bag). */
export function receivedTotal(world: World, townId: number): number {
  let n = world.economy.delivered.get(townId) ?? 0;
  const bag = world.economy.deliveredGoods.get(townId);
  if (bag) for (const k in bag) if (k !== "planks") n += bag[k as keyof Bag] ?? 0;
  return n;
}

/** Everything a town has received, by kind. */
export function receivedBy(world: World, townId: number): Bag {
  // Planks from `delivered` (saves from before goods were counted by kind have only that).
  return { ...world.economy.deliveredGoods.get(townId), planks: world.economy.delivered.get(townId) ?? 0 };
}

/**
 * Linked towns (roads spec D2): of what a town receives while it's joined by road to another town (`Economy.roadGot`),
 * one in this many counts twice toward its growth, so it wants about a tenth less to grow. Credited as the goods
 * arrive and never taken back: a road taken up later doesn't shrink a town.
 */
/** A landmark takes a 2×2 block this near its town (mm from its centre); one farther out only where no two-square lot is nearer. */
const BLOCK_NEAR = 3 * CELL;
export const ROAD_BONUS_EVERY = 9;

/** What a town's road has added toward its growth, by kind (see `ROAD_BONUS_EVERY`). */
export function roadBonus(world: World, townId: number): Bag {
  const got = world.economy.roadGot.get(townId);
  const out: Bag = {};
  if (got) for (const k of kindsOf(got)) if (got[k]! >= ROAD_BONUS_EVERY) out[k] = Math.floor(got[k]! / ROAD_BONUS_EVERY);
  return out;
}

/**
 * What counts toward a town's growth: everything it received, its road's bonus, and what the Great Exhibition gave it
 * (game/grand.ts). Its level is `townStatus` of it.
 */
export function growthOf(world: World, townId: number): Bag {
  const received = receivedBy(world, townId);
  const bonus = roadBonus(world, townId);
  addInto(received, bonus);
  const gift = world.economy.grandGift.get(townId);
  if (gift) addInto(received, gift);
  return received;
}

/** A town's smiles (game/places.ts: its smiling places), 0 for a town not on the map. */
export function smilesOf(world: World, townId: number): number {
  const town = world.landscape?.towns.find((t) => t.id === townId);
  // (And a fair's smile for its year: game/fairs.ts.)
  // (And a royal visit's, for its month: game/royal.ts.)
  if (!town) return 0;
  const cap = smileCap(town);
  return Math.min(cap, withFairSmile(world, townId, townSmiles(town), cap) + visitSmile(world, townId));
}

/** Where a town stands now: what counts toward its growth, less what its places cut (`townStatus`). */
export function statusOf(world: World, townId: number): TownStatus {
  return townStatus(growthOf(world, townId), smilesOf(world, townId), growthCut(world, townId), world.economy.specialties.get(townId));
}

/**
 * A town never falls back a level it reached (the user, 2026-12-27: growth's rewards once). Its level is worked out with
 * its smiles, and a fair's or a royal visit's runs out: a town lifted over a level by one fell back as it went, and the
 * next grew it into the same level again, its new buildings and pick-one cards with it. So the few goods it's short of
 * for `level` without that smile are given to it (`Economy.grandGift`, which counts toward growth and is saved).
 * Returns whether it was short.
 */
export function keepLevel(world: World, townId: number, level: number): boolean {
  if (statusOf(world, townId).level >= level) return false;
  let needs: Bag = {};
  for (let k = 0; k < level; k++) needs = plus(needs, wantsWith(k, smilesOf(world, townId), growthCut(world, townId), world.economy.specialties.get(townId)));
  const gift = world.economy.grandGift.get(townId) ?? {};
  addInto(gift, minus(needs, growthOf(world, townId)));
  world.economy.grandGift.set(townId, gift);
  return true;
}

/** The badge a town's sign shows in Game mode: the first thing it still wants, and how far along it is. */
export function needBadge(status: TownStatus): SignBadge | null {
  const kinds = kindsOf(status.wants);
  const kind = kinds.find((k) => (status.got[k] ?? 0) < status.wants[k]!) ?? kinds[0];
  if (!kind) return null;
  return { wants: kind, got: status.got[kind] ?? 0, of: status.wants[kind]! };
}

/**
 * What TownLife needs of the game: the world it changes, and how to redraw what it changed. The Game is one; a
 * headless playthrough (tests) is another.
 */
export interface TownLifeHost extends World {
  props: PropStore;
  /** Catalogue models' footprints, so growth keeps clear of placed models (none known: nothing in the way). */
  footprintOf(asset: string): Footprint | undefined;
  /** Squares changed in these plots: redraw them (`roads`: street squares were laid too, so the road pieces as well). */
  editLand(slots: readonly number[], roads?: boolean): void;
  propsChanged(): void;
  setSignBadge(townId: number, badge: SignBadge | null): void;
}

export interface TownLifeEvents {
  /** A town grew a level: where its new buildings went (none if it had no room). */
  grew(town: Town, status: TownStatus, built: { x: number; z: number }[]): void;
  /** Goods reached a town in play (not on loading): `n` units of `kind`, with the town as it was before them. */
  received(town: Town, kind: CargoKind, n: number, before: TownStatus): void;
  /** Is this blueprint learned? (A landmark that comes with one waits for it.) */
  knows?(tech: string): boolean;
  /**
   * Does school `d` take `kind` from trains now (the research still lacks some, and `d` is a school it can be studied
   * at)? A lookup: the crane asks per unit.
   */
  school?(kind: CargoKind, d: DepotState): boolean;
  /**
   * Does station `d`'s delivery van take `kind` now, for the town off the line it serves (roads spec D5:
   * `DeliveryVans.takes`)? The station takes it from trains though its own town doesn't want it, onto the van's yard.
   */
  vanTakes?(d: DepotState, kind: CargoKind): boolean;
  /** Goods went on station `d`'s van yard (its van loads up and goes). */
  vanYard?(d: DepotState): void;
  /**
   * A unit both station `d`'s own town and its van want: is it the van's turn? (Every other one: `DeliveryVans.share`.)
   * Asked once per unit as it lands.
   */
  vanShare?(d: DepotState): boolean;
  /** A place went up in a town (its goods all in, or bought outright): where. */
  placeBuilt?(town: Town, place: Place, at: { x: number; z: number }): void;
  /** A place's goods are all in but there's no lot for it yet: it waits (told once per place). */
  placeStuck?(town: Town, place: Place): void;
  /** Goods went into a city's grand project (game/grand.ts): its stage may be done. Told once an update. */
  grandGoods?(): void;
}

/** A town's place under way and its goods: what it still lacks of `kind` (0: none, or no place under way). */
export function placeLacks(world: World, townId: number, kind: CargoKind): number {
  const plan = world.economy.placePlans.get(townId);
  return plan ? planLacks(plan, kind) : 0;
}

/**
 * Game mode's towns, in play: each grows when it has received what it wants, putting up new buildings, and its sign
 * shows what it wants now. Levels are worked out from what was received (nothing else is saved); a town grows only
 * on a delivery seen in play, never on loading.
 */
export class TownLife {
  /** Each town's level when last looked at. */
  private levels = new Map<number, number>();
  /** What each town had received when last looked at. */
  private had = new Map<number, Bag>();
  /** What each sign shows now (a key), so an unchanged frame repaints nothing. */
  private shown = new Map<number, number>();
  /** Towns whose place under way had goods since last looked at (its last may be in). */
  private placeGoods = new Set<number>();
  /** Places told stuck (no room), by town, so it's said once. */
  private stuck = new Map<number, string>();
  /** Bumped as a place goes up or opens: towns' smiles may have changed (`wants`' cache). */
  private placesVersion = 0;
  /** Goods went into a grand project since the last update (its stage may be done). */
  private grandIn = false;

  /** The wonder's site whose halt this depot is (the summit's), or undefined: a few lookups, asked per unit offered. */
  private wonderSite(d: DepotState): import("../landscape").SecretSite | undefined {
    const site = secretOfStop(this.game, d);
    return site && wonderAt(site) ? site : undefined;
  }

  constructor(
    private readonly game: TownLifeHost,
    private readonly events: TownLifeEvents,
  ) {}

  /** A world was loaded or a mode entered: take the towns as they are, and show their needs. */
  reset(): void {
    this.levels.clear();
    this.shown.clear();
    this.statuses.clear();
    // A town takes from trains only what it still wants for its next level: the rest rides on to the next town (spec
    // 2026-11-27-towns-buy-what-they-need.md: Rookhurst took the bricks Dimbleby's cathedral was waiting for).
    // (The staples, everyday food, cars, oil, water, toys and the post, are always taken: `STAPLES`.)
    // A school takes only what its research still lacks (`TownLifeEvents.school`; none: nothing).
    // (And a city's grand project under way takes what its stage lacks: game/grand.ts.)
    // (A wonder's halt takes only what its stage under way lacks: game/wonders.ts.)
    this.game.economy.accepts = (d, kind) =>
      d.role === "school" ? !!this.events.school?.(kind, d) : d.role !== "town" ? true : this.wonderSite(d) ? wonderLacks(this.wonderSite(d)!, kind) > 0 : placeLacks(this.game, d.townId, kind) > 0 || grandLacks(this.game, d.townId, kind) > 0 || this.wants(d.townId, kind) || STAPLES.has(kind) || !!this.events.vanTakes?.(d, kind);
    // A grand project's goods go into its stage as they land, after the town's place under way has had its own.
    this.game.economy.grandTake = (d, kind) => {
      for (const plan of this.game.economy.grandPlans.values()) {
        if (plan.townId !== d.townId || stageLacks(plan.id, plan, kind) <= 0) continue;
        addTo(plan.got, kind, 1);
        this.grandIn = true;
        return true;
      }
      return false;
    };
    this.grandIn = this.game.economy.grandPlans.size > 0;
    this.game.economy.wonderStop = (d) => !!this.wonderSite(d);
    this.game.economy.wonderTake = (d, kind) => {
      const site = this.wonderSite(d);
      return !!site && wonderTake(site, kind);
    };
    // A place under way in a town takes the goods it lacks first, as they land (game/places.ts).
    this.game.economy.placeWants = (townId, kind) => placeLacks(this.game, townId, kind);
    this.game.economy.onPlaceGoods = (d) => this.placeGoods.add(d.townId);
    this.placeGoods = new Set(this.game.economy.placePlans.keys());
    this.stuck.clear();
    // A good its delivery van takes goes on the van's yard (roads spec D5): all of it if its own town doesn't want it,
    // else every other unit (the station shares with the town off the line, as a school shares a load).
    this.game.economy.toVan = this.events.vanTakes
      ? (d, kind) => !!this.events.vanTakes?.(d, kind) && (!(this.wants(d.townId, kind) || STAPLES.has(kind)) || !!this.events.vanShare?.(d))
      : null;
    this.game.economy.onVanYard = this.events.vanYard ? (d) => this.events.vanYard?.(d) : null;
    // Towns post mail once Post office is learned, quicker the bigger they are (src/game/post.ts).
    // (Only at its station: a halt is a stop for its people, not a second post box. And only while a post office stands
    // on the map: no mail piling up, the game's state changing each second, for nothing that could take it.)
    this.game.economy.mailEvery = (d) => mailEveryAt(!!this.events.knows?.(POST_TECH), this.game.stations.get(d.townId) === d.pieceId, hasPostOffice(this.game.economy), this.levels.get(d.townId) ?? 0);
    // A town joined by road to another counts some of what it receives twice toward growing (roads spec D2).
    this.game.economy.joinedByRoad = (townId) => joinedByRoad(this.game.landscape, townId);
    for (const t of this.game.landscape.towns) {
      this.levels.set(t.id, statusOf(this.game, t.id).level);
      this.had.set(t.id, receivedBy(this.game, t.id));
    }
    // Its houses as tall as its size (a save from before towns grew upward: they rise now; else nothing changes).
    let taller = 0;
    for (const t of this.game.landscape.towns) taller += setTownStoreys(this.game.landscape, t, this.game.props, this.levels.get(t.id) ?? 0);
    if (taller > 0) this.game.propsChanged();
    this.update();
  }

  /** Signs off: back to Sandbox's plain names and counts. */
  clear(): void {
    for (const t of this.game.landscape.towns) this.game.setSignBadge(t.id, null);
    this.shown.clear();
    this.levels.clear();
    this.game.economy.accepts = null;
    this.game.economy.wonderTake = null;
    this.game.economy.wonderStop = null;
    this.game.economy.toVan = null;
    this.game.economy.onVanYard = null;
    this.game.economy.joinedByRoad = null;
    this.game.economy.placeWants = null;
    this.game.economy.onPlaceGoods = null;
    this.game.economy.grandTake = null;
    // Sandbox's towns post mail too, once a post office stands (no research there): its post offices sort it.
    this.game.economy.mailEvery = (d) => mailEveryAt(true, this.game.stations.get(d.townId) === d.pieceId, hasPostOffice(this.game.economy), SANDBOX_MAIL_LEVEL);
  }

  /** Does a town still want some of `kind` for its next level? (Cached per town until something more arrives.) */
  wants(townId: number, kind: CargoKind): boolean {
    const goods = this.game.economy.deliveredGoods.get(townId);
    const road = this.game.economy.roadGot.get(townId);
    const key = (this.game.economy.delivered.get(townId) ?? 0) + (goods ? total(goods) : 0) + (road ? total(road) : 0) + this.placesVersion * 1e7;
    let s = this.statuses.get(townId);
    if (!s || s.key !== key) this.statuses.set(townId, (s = { key, status: statusOf(this.game, townId) }));
    return (s.status.got[kind] ?? 0) < (s.status.wants[kind] ?? 0);
  }
  private readonly statuses = new Map<number, { key: number; status: TownStatus }>();

  /** How many more of `kind` a town wants for its next level (0: none). Cached as `wants` is. */
  lacks(townId: number, kind: CargoKind): number {
    if (!this.wants(townId, kind)) return 0;
    const s = this.statuses.get(townId)!.status;
    return (s.wants[kind] ?? 0) - (s.got[kind] ?? 0);
  }

  /** Call each frame: cheap unless something was delivered. */
  update(): void {
    if (this.grandIn) {
      this.grandIn = false;
      this.events.grandGoods?.();
    }
    // A place whose last goods are in goes up (or waits for room).
    if (this.placeGoods.size > 0) {
      for (const townId of this.placeGoods) this.finishPlace(townId);
      this.placeGoods.clear();
    }
    for (const town of this.game.landscape.towns) {
      // Deliveries only add up: their total changes whenever anything arrives (any good, not just planks). A place
      // going up may cut what it wants (its smiles: `placesVersion`). (A number, summed without a copy: this runs
      // every frame for every town, paused too.)
      const key = receivedTotal(this.game, town.id) + this.placesVersion * 2 ** 32;
      if (this.shown.get(town.id) === key) continue;
      this.shown.set(town.id, key);
      const received = receivedBy(this.game, town.id);
      // (Its level from what it received and its road's bonus; what's said to have arrived is only what did.)
      const bonus = roadBonus(this.game, town.id);
      this.keepTownLevel(town);
      const status = statusOf(this.game, town.id);
      const had = this.had.get(town.id);
      if (had) {
        const gift = this.game.economy.grandGift.get(town.id);
        const before = townStatus(gift ? plus(plus(had, bonus), gift) : plus(had, bonus), smilesOf(this.game, town.id), growthCut(this.game, town.id), this.game.economy.specialties.get(town.id));
        for (const k of kindsOf(minus(received, had))) this.events.received(town, k, received[k]! - (had[k] ?? 0), before);
      }
      this.had.set(town.id, received);
      const was = this.levels.get(town.id) ?? status.level;
      this.levels.set(town.id, status.level);
      if (status.level > was) this.grow(town, was, status);
      this.game.setSignBadge(town.id, needBadge(status));
    }
  }

  /** What a town is now (for the map view and cards). */
  status(townId: number): TownStatus {
    return statusOf(this.game, townId);
  }

  /** Town `townId`'s place under way: up, if its goods are all in and there's a lot for it. */
  private finishPlace(townId: number): void {
    const plan = this.game.economy.placePlans.get(townId);
    const town = this.game.landscape.towns.find((t) => t.id === townId);
    const place = plan && placeOf(plan.id);
    if (!plan || !town || !place || !planDone(plan)) return;
    const at = this.addPlace(town, place);
    if (!at) {
      if (this.stuck.get(townId) !== place.id) this.events.placeStuck?.(town, place);
      this.stuck.set(townId, place.id);
      return;
    }
    this.stuck.delete(townId);
    this.game.economy.placePlans.delete(townId);
    this.game.economy.acceptsChanged();
    this.events.placeBuilt?.(town, place, at);
  }

  /** Try again to put up the places waiting for room (a town grew, or something moved). Cheap: a few towns. */
  retryPlaces(): void {
    for (const townId of this.game.economy.placePlans.keys()) this.placeGoods.add(townId);
  }

  /** The editor growth uses: clear of track, props and stations' ways in, every town still reachable. */
  private editor(): LandEditor {
    const g = this.game;
    return new LandEditor(g.landscape, g.layout, { inRect: (x0, z0, x1, z1) => propsInRect(g.props, (a) => g.footprintOf(a), x0, z0, x1, z1) });
  }

  /** The lot a place would go up on in `town` now, or null (no room). Changes nothing. */
  lotFor(town: Town, place: Place): Lot | null {
    const m = place.models;
    const lots = nextLots(this.game.landscape, town, this.editor(), 1, { wide: m.two.length > 0 ? 1 : 0, big: m.four?.length ? 1 : 0 });
    // (Asked for a wide lot, it may give a street's one square first and the wide one beyond: the biggest that fits.)
    const fits = (lot: Lot) => {
      const squares = lot.cells.length >= 4 ? 4 : lot.cells.length;
      const list = squares === 4 ? [...(m.four ?? []), ...m.two] : squares === 2 ? m.two : m.one;
      return list.some((a) => fitScale(a, squares, PLACE_MIN_FIT) !== null);
    };
    return [...lots].sort((a, b) => b.cells.length - a.cells.length).find(fits) ?? null;
  }

  /**
   * Put a place up in `town` on a lot of its own (growth by one lot: no other building changes), and return where; null
   * with nothing changed if there's no room. Its smiles count at once: the town may grow a level.
   */
  addPlace(town: Town, place: Place): { x: number; z: number } | null {
    const g = this.game;
    const lot = this.lotFor(town, place);
    if (!lot) return null;
    lot.landmark = place.id;
    delete lot.changes;
    const level = this.levels.get(town.id) ?? 0;
    const slots = buildOnLots(g.landscape, town, [lot], level);
    addTownProps(g.landscape, g.props, (id) => this.levels.get(id) ?? 0);
    g.editLand(slots, laysStreets([lot]));
    g.propsChanged();
    this.placeOpened();
    return lotPoint(g.landscape, lot);
  }

  /**
   * A blueprint learned: plain buildings already standing in a place's model (`Place.opensFree`) become that place,
   * free, in towns big enough for it and without one (one per map: the first). Returns the towns, for a toast.
   */
  openFree(place: Place): Town[] {
    if (!place.opensFree) return [];
    const opened: Town[] = [];
    const looks = new Set<string>([place.opensFree, ...Object.values(ROW_CIVIC[place.opensFree] ?? {})]);
    const dressed = new Map<number, string>();
    for (const p of this.game.props.all()) if (p.building !== undefined) dressed.set(p.building, p.asset);
    for (const town of this.game.landscape.towns) {
      if (place.onePerMap && opened.length > 0) break;
      if ((this.levels.get(town.id) ?? 0) < place.level || townPlaces(town).has(place.id)) continue;
      // (Dressed as the place's model: in rows, as any of the models that one becomes by its lot.)
      const b = town.buildings.find((x) => !x.landmark && looks.has(dressed.get(x.id) ?? ""));
      if (!b) continue;
      b.landmark = place.id;
      opened.push(town);
    }
    if (opened.length > 0) this.placeOpened();
    return opened;
  }

  /**
   * A grand project's reward changed what towns need or have toward growing (the Exhibition's gift, the Cathedral's
   * cut), or a fair's or royal visit's smile came or went: wants and levels are looked at again, and towns grow on the
   * next update. (None falls back a level: at once, so a card drawn or a save made before that update has it right.)
   */
  rewardsChanged(): void {
    this.placeOpened();
    for (const t of this.game.landscape.towns) this.keepTownLevel(t);
  }

  /** `town` keeps the level it was last seen at (`keepLevel`). */
  private keepTownLevel(town: Town): void {
    const level = this.levels.get(town.id);
    if (level === undefined || !keepLevel(this.game, town.id, level)) return;
    this.statuses.delete(town.id);
    this.game.economy.acceptsChanged();
  }

  /** A place stood up or opened: smiles may have changed, so wants and levels are looked at again. */
  private placeOpened(): void {
    this.placesVersion++;
    this.statuses.clear();
    this.game.economy.acceptsChanged();
  }

  private grow(town: Town, from: number, status: TownStatus): void {
    const g = this.game;
    const houses = housesBy(status.level) - housesBy(from);
    const editor = new LandEditor(g.landscape, g.layout, { inRect: (x0, z0, x1, z1) => propsInRect(g.props, (a) => g.footprintOf(a), x0, z0, x1, z1) });
    // Its landmarks go up as it reaches their levels (every one it hasn't got, if it grew by more than one): each on a
    // lot of its own, a two-square one if there is one (they're big buildings), so ask for that many.
    // The biggest (with 2×2 models) take a 2×2 block where there's room, first.
    const due = dueLandmarks(g.landscape, town, status.level, (t) => this.events.knows?.(t) ?? false);
    const big = due.filter((m) => m.models.four?.length);
    let lots = nextLots(g.landscape, town, editor, houses, { wide: due.length, big: big.length });
    // (Only near the town's square, though: with no block free but out at the edge, two squares closer in are better.)
    const away = (lot: Lot) => Math.hypot(lotPoint(g.landscape, lot).x - town.centre.x, lotPoint(g.landscape, lot).z - town.centre.z);
    const nearest = (ls: Lot[], squares: number) => Math.min(...ls.filter((l) => l.cells.length === squares).map(away));
    const block = nearest(lots, 4);
    if (Number.isFinite(block) && block > BLOCK_NEAR) {
      const plain = nextLots(g.landscape, town, editor, houses, { wide: due.length });
      if (nearest(plain, 2) < block - CELL) lots = plain;
    }
    for (const mark of [...big, ...due.filter((m) => !big.includes(m))]) {
      const free = lots.filter((l) => !l.landmark);
      const of = (n: number) => free.find((l) => l.cells.length === n);
      // One that comes with a blueprint has a big building of its own: it waits for two squares or more
      // (here when it next grows, or in the next town to grow).
      const lot = (big.includes(mark) ? of(4) : undefined) ?? of(2) ?? (mark.tech ? of(4) : free.find((l) => l.cells.length < 4) ?? free[0]);
      if (lot) lot.landmark = mark.id;
    }
    if (lots.length > 0) {
      const slots = buildOnLots(g.landscape, town, lots, status.level);
      // A building that changed (a house that's now a shop, or has a second floor) is dressed again.
      const changed = new Set(changedBuildings(lots));
      for (const p of [...g.props.all()]) if (p.building !== undefined && changed.has(p.building)) g.props.remove(p.id);
      // New buildings in the styles of the town's size now (`extraStyles`).
      addTownProps(g.landscape, g.props, (id) => this.levels.get(id) ?? 0);
      g.editLand(slots, laysStreets(lots));
    }
    // Some of its houses grow upward, the middle most, the edge and the new ones staying single-storey (issue #17):
    // only this town's props whose storeys change are redrawn.
    // A place waiting for room may find some now.
    if (g.economy.placePlans.size > 0) this.retryPlaces();
    const taller = setTownStoreys(g.landscape, town, g.props, status.level);
    if (lots.length > 0 || taller > 0) g.propsChanged();
    this.events.grew(
      town,
      status,
      lots.map((l) => lotPoint(g.landscape, l)),
    );
  }
}

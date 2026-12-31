import type { DepotState } from "../economy";
import { CARGO, type CargoKind } from "../economy/cargo";
import { describe as describeGoods, total } from "../economy/goods";
import type { SecretControls } from "../ui/secret-controls";
import type { WaterControls } from "../ui/water-controls";
import type { Airports } from "./airports";
import type { Airships, Sights } from "./airship";
import type { AppContext } from "./app-context";
import type { Buses } from "./buses";
import { keepsForOrder, shopOwes, shopOwing, shopSpare, workshops, workshopStock, yardKeeps } from "./crafting";
import type { DeliveryVans } from "./delivery-vans";
import { tooHeavy } from "./engines";
import { fairsCounting } from "./fairs";
import type { Goal } from "./goals";
import type { GrandController } from "./grand-controller";
import { BOAT_SAIL, type HarbourTrade } from "./harbours";
import type { JournalEntry, JournalPlace, NoteInput } from "./journal";
import { metroDraw, settleDigging, squaresDugUnder } from "./metro";
import { anyInWorks } from "./overhauls";
import { peopleArrive } from "./passengers";
import { simElapsed, type StudyClock } from "./research";
import type { TownCars } from "./town-cars";
import type { Counters } from "./upgrades";
import { STORE_NO_ROUTE } from "./warehouse-text";
import { keptText } from "./workshop-text";
import { say, tr, trn } from "../i18n";

export interface SecondTickHost extends AppContext {
  /** A game is being played (not the title, not switching). */
  readonly playing: () => boolean;
  readonly goal: () => Goal | null;
  readonly deliveryVans: DeliveryVans;
  readonly buses: Buses;
  readonly townCars: TownCars;
  readonly harbourTrade: HarbourTrade;
  readonly airships: Airships;
  readonly airports: Airports;
  readonly counters: Counters;
  /** Each town's seconds toward its next person (passengers.ts). */
  readonly peopleClock: Map<number, number>;
  /** Each metro train's seconds since it last drew a coal (metro.ts). */
  readonly metroClock: Map<number, number>;
  /** The harbour boats' clock, and people coming to stations, on game time (see `simElapsed`). */
  readonly harbourClock: StudyClock;
  readonly peopleSeconds: StudyClock;
  /** River barges and secrets on screen (made once the HUD and interaction are). */
  readonly water: () => WaterControls | null;
  readonly secrets: () => SecretControls | null;
  readonly grand: () => GrandController;
  readonly sightsOf: (d: DepotState) => Sights;
  readonly depotPlace: (depotId: number) => JournalPlace | undefined;
  readonly note: (n: NoteInput, ms?: number, hold?: boolean) => JournalEntry | null;
  readonly radioBoost: () => (townId: number) => number;
  readonly syncPower: () => void;
  readonly tickCircus: () => void;
  readonly tickFairs: (seconds: number) => void;
  readonly tickOverhauls: (seconds: number) => void;
  readonly tickRoyal: (seconds: number) => void;
  /** Is a picked group of track in the hand (`Interaction.movingGroup`)? */
  readonly movingGroup: () => boolean;
}

/**
 * The game's once-a-second tick, pulled out of `main.ts`: the workshop's yard keeps (planks kept for an order, its
 * spare, what's owed), a hand-run train's warehouse toast, delivery vans' runs, and in Game mode on game time:
 * harbour boats, airships, planes, barges, counters for the blueprints, too-heavy trains, people arriving, secrets,
 * the circus, fairs, overhauls, the Royal Train, the World's Fair, power, the metro's coal, digging under towns, buses,
 * town cars, and the people waiting on platforms.
 *
 * `boot()` registers `second` on its timer where it did, so the timers run in the same order. Nothing here runs per
 * frame; it allocates no more than the code it came from did.
 */
export class SecondTick {
  /** Planks kept for the workshop: it holds fewer than its waiting tray order needs (`orderPlanks`; worked out once a second). */
  private planksKept = false;
  private readonly keepPlanks = (kind: string) => kind === "planks" && this.planksKept;
  /** Planks the yard keeps with no order: enough for the next industry (`shopSpare`; worked out once a second). */
  yardSpare: ReturnType<typeof shopSpare>;
  /**
   * What the workshop's yard takes while a town on the line wants planks: its order's, or the spare (`yardKeeps`).
   * The yard's own keep amount (its card's stepper, `DepotState.keeps`) or, not set, the game's: planks, the spare; other
   * goods, none (it takes them all). A waiting order's planks still come first (`yardKeeps`).
   */
  private readonly shopKeeps = (kind: CargoKind, d: DepotState) => {
    const set = d.keeps[CARGO[kind].index];
    return kind === "planks" ? yardKeeps(this.host.progress(), set ?? this.yardSpare.planks) : set;
  };
  /** Stone the workshop takes from trains: only as much as a harbour's price still needs there (`shopOwes`). */
  private readonly owes = (kind: CargoKind) => shopOwes(this.host.game.world, this.host.progress(), kind);
  /** Was some owed at the last look (routed lines plan again when that changes: a blueprint learned, a price paid, a harbour built or restored). */
  private owing = false;
  private readonly warnedHeavy = new Set<number>();
  /** Warehouses a hand-run train has been told about (this session): each says why it trades nothing, once. */
  private readonly storesTold = new Set<number>();
  /** Workshops a routed train passing with planks (no stop there) has been told about (this session), once each. */
  private readonly shopsTold = new Set<number>();

  constructor(private readonly host: SecondTickHost) {
    this.yardSpare = shopSpare(host.progress());
  }

  /**
   * Another railway (a new game, one opened from the title): what was said once to the last one's trains and places
   * can be said to this one's. (Depot and train ids start again: a new railway's warehouse with an old one's number
   * never got its toast.)
   */
  reset(): void {
    this.warnedHeavy.clear();
    this.storesTold.clear();
    this.shopsTold.clear();
  }

  updatePlanksKept(): void {
    const { game } = this.host;
    const mode = this.host.mode();
    const progress = this.host.progress();
    game.economy.reserved = mode === "game" ? this.keepPlanks : null;
    game.economy.shopKeeps = mode === "game" ? this.shopKeeps : null;
    game.economy.owes = mode === "game" ? this.owes : null;
    const owingNow = mode === "game" && shopOwing(game.world, progress);
    if (owingNow !== this.owing) {
      this.owing = owingNow;
      game.economy.acceptsChanged();
    }
    if (mode !== "game" || workshops(game.world).length === 0) {
      this.planksKept = false;
      return;
    }
    this.planksKept = keepsForOrder(progress, workshopStock(game.world).planks ?? 0);
    // (Cached by its inputs: blueprints learned, the map's pieces, the goal, the research.)
    this.yardSpare = shopSpare(progress, game.world, this.host.goal()?.id ?? null);
  }

  /** The once-a-second tick (on `boot()`'s timer). */
  readonly second = (): void => {
    const h = this.host;
    const { game, hud } = h;
    this.updatePlanksKept();
    if (h.playing() && !game.paused) this.storeToasts();
    // Delivery vans' runs: worked out again only after the land, the track or what's learned changed.
    h.deliveryVans.sync();
    const sailed = simElapsed(h.harbourClock, game.simSeconds);
    const mode = h.mode();
    if (mode !== "game" || !h.playing() || game.paused || sailed <= 0) return;
    const progress = h.progress();
    const scheduleSave = h.scheduleSave;
    for (const e of h.harbourTrade.update(game.world, progress, sailed)) {
      if (e.kind === "arrive") game.boats.arrive(e.depotId, e.way, e.seconds ?? BOAT_SAIL, e.ship, e.after ?? 0);
      else if (e.kind === "leave") game.boats.leave(e.depotId, e.way, BOAT_SAIL);
      else if (e.kind === "gone") game.boats.remove(e.depotId);
      else if (e.kind === "bought") {
        hud.setCoins(progress.coins);
        const full = e.short === "room";
        const got = { goods: describeGoods(e.goods), coins: e.coins };
        // An order that all went back is a refusal (a plain toast); a delivery is logged quietly.
        // (A standing order that went back again for the same reason isn't said again: the card says it.)
        if (total(e.goods) === 0) {
          if (!e.quiet) hud.toast(full ? tr("Your order went back: the quay was full") : tr("Your order went back: too few coins"), false, 3200);
        }
        // (A full order is routine, not news: only one cut short is, as a problem to see to.)
        else if (e.short) h.note({ kind: "event", key: `bought:${e.depotId}`, qty: e.coins, text: "", place: h.depotPlace(e.depotId), format: () => (full ? tr("A boat brought {goods}: −{coins} coins (the rest went back: the quay was full)", got) : tr("A boat brought {goods}: −{coins} coins (the rest went back: too few coins)", got)) });
        scheduleSave("progress");
      } else if (e.kind === "caught") {
        // (A catch is routine, as a delivery is: the fish on the quay show it.)
        scheduleSave("progress");
      } else if (e.kind === "sold") {
        hud.setCoins(progress.coins);
        // (Goods sold to a boat are routine, as deliveries are: the coins show it, the News doesn't.)
        scheduleSave("progress");
      }
    }
    // Airships take off with their riders, and land: each rider pays the tour's fare.
    for (const t of h.airships.update(game.world, progress, game.simSeconds, h.sightsOf)) {
      hud.setCoins(progress.coins);
      h.note({ kind: "event", key: `tour:${t.depotId}`, qty: t.paid, text: "", place: h.depotPlace(t.depotId), format: () => trn(t.riders, "An airship tour landed: {n} rider, +{coins} coins", "An airship tour landed: {n} riders, +{coins} coins", { coins: t.paid }) });
      scheduleSave("progress");
    }
    // Planes land at airports: the lounge flies off (paying), visitors get off for the trains.
    for (const v of h.airports.update(game.world, progress, game.simSeconds)) {
      if (v.paid > 0) {
        hud.setCoins(progress.coins);
        h.note({ kind: "event", key: `flew:${v.depotId}`, qty: v.paid, text: "", place: h.depotPlace(v.depotId), format: () => trn(v.flew, "A plane took {n} rider: +{coins} coins", "A plane took {n} riders: +{coins} coins", { coins: v.paid }) });
      }
      if (v.paid > 0 || v.visitors > 0) scheduleSave("progress");
    }
    // The player's boats move on, drop and pick up.
    h.water()?.tick(sailed);
    // What's been done (logs cut, loads moved, goods delivered) toward the blueprints that ask for it.
    // (The picker shows the counts only as requirements met, or riders: the workshop's clock sees those in its key.)
    h.counters.collect(game.economy, progress);
    // A train set going that's too heavy for its engines says so, once.
    for (const t of game.sim.trains()) {
      const id = t.id;
      const why = t.cars.some((c) => c.kind === "engine" && c.lever !== 0) ? tooHeavy(game.world, t) : null;
      if (why && !this.warnedHeavy.has(id)) hud.toast(why, false, 4200);
      if (why) this.warnedHeavy.add(id);
      else this.warnedHeavy.delete(id);
    }
    // (On game time: at 2× people come twice as fast, as everything else does.)
    const gameSeconds = simElapsed(h.peopleSeconds, game.simSeconds);
    // (A town with a powered radio mast sends more: src/game/radio.ts. The towns counted again only when the power or
    // the props change.)
    peopleArrive(game.world, progress, gameSeconds, h.peopleClock, h.radioBoost());
    // Secrets: midsummer at the stones, an open card's trips.
    h.secrets()?.tick();
    // The circus (late-game spec K1): a show opens where its train stands at a town, and closes after three months.
    if (h.mode() === "game" && progress.learned.has("circus")) h.tickCircus();
    // Town fairs: a month of stalls, a year of its smile, counted on game time (src/game/fairs.ts).
    if (h.mode() === "game" && fairsCounting(game.world)) h.tickFairs(sailed);
    // Engines in the works for an overhaul, counted on game time (src/game/overhauls.ts).
    if (h.mode() === "game" && anyInWorks(game.world)) h.tickOverhauls(sailed);
    // The Royal Train: its shed, and its visits to Cities, on game time (src/game/royal.ts).
    // (Only once a grand project's on the map: the Royal Train is one's reward. A few pieces and trains looked at.)
    if (h.mode() === "game" && (game.economy.royalShed || game.economy.grandPlans.size > 0 || game.economy.royalVisits.size > 0)) h.tickRoyal(sailed);
    // The World's Fair wheel's tickets, each month, and its fair week (src/game/grand.ts).
    if (h.mode() === "game" && game.economy.grandPlans.size > 0) h.grand().tick();
    // Sparks: a power station's coal may have run out (or come), a train put on or away (src/game/power.ts).
    h.syncPower();
    // Metro trains draw power: a coal from a power station now and then, as they run (not while paused: they stand,
    // though they keep their speed for after). On game time too.
    if (!game.paused) metroDraw(game.world, gameSeconds, h.metroClock);
    // (A town grown out over a line two levels down: those squares weren't dug for it, so nothing's paid.)
    // (Nor while a group of track is in the hand: held over a town a second, it was dug for nothing.)
    if (h.mode() === "game" && !h.movingGroup()) settleDigging(h.progress(), squaresDugUnder(game.world), false);
    // A bus at a station's stop goes for the people waiting in its town off the line.
    if (h.mode() === "game" && !game.paused) h.buses.update();
    // (Placed again only when what the towns have had or the land changed: a key compared, else nothing.)
    h.townCars.sync();
    // (Nothing else may be drawing: new arrivals redraw their platform themselves.)
    this.showWaiting();
  };

  /**
   * A hand-run train with wagons beside a warehouse: it trades nothing there (only routed trains do), so a toast says
   * why and what to do, once per warehouse; and a routed train passing a workshop that isn't one of its stops, with
   * planks the workshop would take, once per workshop. Once a second: a lookup per bogie of each train.
   */
  private storeToasts(): void {
    const { game, hud } = this.host;
    for (const t of game.sim.trains()) {
      const d = game.economy.storeItSkips(t.id);
      if (!d || this.storesTold.has(d.id) || game.economy.routeOfTrain(t)) continue;
      this.storesTold.add(d.id);
      hud.toast(say(STORE_NO_ROUTE), false, 4200);
    }
    // A routed train passing the workshop with planks, no stop there: it keeps them (once per workshop).
    for (const { id } of game.sim.trains()) {
      const kept = game.economy.keptAt(id);
      if (!kept || kept.why !== "not-stop" || kept.depot.role !== "workshop" || this.shopsTold.has(kept.depot.id)) continue;
      this.shopsTold.add(kept.depot.id);
      hud.toast(keptText(kept.why, kept.kind, "workshop", tr("the workshop")), false, 4200);
    }
  }

  /** The peg dolls on each platform are the people waiting (Game mode, once coaches are known; else the usual few). */
  showWaiting(): void {
    const { game } = this.host;
    const live = this.host.mode() === "game" && this.host.progress().learned.has("passengers");
    // (At its station: a halt's people aren't drawn.)
    for (const d of game.economy.allDepots()) if (d.role === "town" && game.world.stations.get(d.townId) === d.pieceId) game.setWaiting(d.townId, live ? d.waiting : null);
  }
}

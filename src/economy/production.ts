/**
 * Industries: what each kind of depot takes, gives and makes (`RECIPES`, its cycle by goods' indices), how much its
 * piles hold (`capOf`, `capAt`, `roomFor`, `pilesOf`), and the making itself: each working depot's cycle a tick
 * (`working`), the towns' mail (`mailEvery`) and the sorting vans' post, and the count of what's been made (`made`).
 * Split out of `Economy` (economy.ts), which keeps the public calls and hands them on, and runs `Production.tick` at
 * the end of its own tick.
 */
import { CARGO, CARGO_KINDS, CARGO_SLOTS, POSTAL, type CargoKind } from "./cargo";
import { PILE_CAP, ticks } from "./constants";
import { SIM_DT, type Sim } from "../sim";
import type { Bag } from "./goods";
import type { DepotRole } from "../lib/depot-role";
import type { CarCargo, DepotState } from "./economy";

/**
 * What a kind of depot does: the goods trains bring it (unloaded onto its piles), the goods it gives them, and what it
 * makes by itself, a cycle at a time. One row per kind of industry: a new one is a row here (and a model).
 */
export interface Recipe {
  readonly takes: readonly CargoKind[];
  /**
   * Goods it takes only while the mode says some are owed (`Economy.owes`), and only as many: a workshop's stone, for
   * a harbour's price. It keeps a pile of each. None owed (or no mode to say: Sandbox), trains keep them.
   */
  readonly owed?: readonly CargoKind[];
  readonly gives: readonly CargoKind[];
  /**
   * One cycle every `seconds` (at rate 1): uses `uses` from its piles, adds `makes` to them. Runs while it has what it
   * uses and room for at least one good it makes; a good is made only up to its pile's cap (a mine full of ore still
   * brings up coal). `eats`: uses one of whatever it has of `takes` (a town using up its goods).
   */
  readonly cycle?: { readonly uses: Bag; readonly makes: Bag; readonly seconds: number; readonly eats?: boolean };
  /** Most units each pile holds (default `PILE_CAP`). */
  readonly cap?: number;
  /** Serves only routed trains, at their stops (it takes and gives the same goods: a train must say which). */
  readonly routedOnly?: boolean;
  /** Its piles of what it gives never run down (a Sandbox loader's endless heap): kept full. */
  readonly endless?: boolean;
  /** What it takes vanishes into it (a Sandbox unloader): its piles stay empty, so it always has room. */
  readonly sink?: boolean;
}

/**
 * Most planks (and iron) a workshop's yard holds: enough for the dearest blueprint or building (30 planks), so one
 * workshop can pay for any of them. (At 12, a blueprint of 14 planks or more could never be paid, and the planks kept
 * for it starved the towns.)
 */
export const WORKSHOP_CAP = 30;

/** Ticks between looks at the towns' mail (a second's worth). */
const MAIL_LOOK = Math.round(1 / SIM_DT);
/**
 * Seconds of running a sorting van takes per sack of mail on it (Game mode's Sorting van): its whole load turns to post
 * once it has run that long for each sack. Slower than a post office (10 s a sack, `RECIPES.postoffice`), and only while
 * its train is moving, so the van saves the stop but not the time.
 */
export const SORT_SECONDS = 15;

export const RECIPES: Record<DepotRole, Recipe> = {
  forest: { takes: [], gives: ["log"], cycle: { uses: {}, makes: { log: 1 }, seconds: 15 } },
  sawmill: { takes: ["log"], gives: ["planks"], cycle: { uses: { log: 1 }, makes: { planks: 1 }, seconds: 8 } },
  // A town also posts mail (Game mode, once Post office is learned: `Economy.mailEvery`) and takes the sorted post.
  town: { takes: ["planks", "flour", "stone", "iron", "furniture", "tools", "milk", "bread", "fruit", "juice", "cheese", "icecream", "bricks", "autos", "fish", "oil", "water", "sugar", "jam", "chocolate", "flowers", "paint", "toys", "glass", "post"], gives: ["mail"], cycle: { uses: {}, makes: {}, seconds: 30, eats: true } },
  // Takes goods in to make things from (Game mode's crafting draws on its pile; it makes nothing by itself).
  // Stone only while a harbour's price still needs some at the workshop (`owed`, `Economy.owes`): it isn't a building
  // good, so it isn't kept for its own sake, and doesn't take the towns' stone.
  // (And paint for your own colours on trains, once Paint your trains is learned: `owed`, game/crafting.ts's `shopOwes`.)
  workshop: { takes: ["planks", "iron"], owed: ["stone", "paint"], gives: [], cap: WORKSHOP_CAP },
  // The farm chain (Game mode): a farm yard by the fields fills hoppers with grain; a mill grinds it into flour.
  farm: { takes: [], gives: ["grain"], cycle: { uses: {}, makes: { grain: 1 }, seconds: 12 } },
  mill: { takes: ["grain"], gives: ["flour"], cycle: { uses: { grain: 1 }, makes: { flour: 1 }, seconds: 8 } },
  // The dairy chain (tech-tree I3, I4): a dairy farm's cows give milk; a bakery bakes bread of flour and milk, the
  // first recipe of two goods brought from two chains. An orchard's trees give fruit. Towns take all three.
  dairy: { takes: [], gives: ["milk"], cycle: { uses: {}, makes: { milk: 1 }, seconds: 12 } },
  bakery: { takes: ["flour", "milk"], gives: ["bread"], cycle: { uses: { flour: 1, milk: 1 }, makes: { bread: 1 }, seconds: 10 } },
  orchard: { takes: [], gives: ["fruit"], cycle: { uses: {}, makes: { fruit: 1 }, seconds: 14 } },
  // The next nodes (tech-tree spec, 2026-11-02): a juice works presses an orchard's fruit into juice.
  juicer: { takes: ["fruit"], gives: ["juice"], cycle: { uses: { fruit: 1 }, makes: { juice: 1 }, seconds: 10 } },
  // A creamery makes cheese of a dairy's milk.
  creamery: { takes: ["milk"], gives: ["cheese"], cycle: { uses: { milk: 1 }, makes: { cheese: 1 }, seconds: 12 } },
  // An ice cream factory: milk and fruit, from two chains, make ice cream (carried only in cold vans).
  icecream: { takes: ["milk", "fruit"], gives: ["icecream"], cycle: { uses: { milk: 1, fruit: 1 }, makes: { icecream: 1 }, seconds: 12 } },
  // A post office sorts the towns' mail into post for towns (the post: mail vans carry both). One every 10 s: two
  // big cities' mail, so one office isn't worth 80 coins a minute (docs/balance-2026-11-05.md).
  postoffice: { takes: ["mail"], gives: ["post"], cycle: { uses: { mail: 1 }, makes: { post: 1 }, seconds: 10 } },
  // Stone cut from a hillside (Game mode's quarries).
  quarry: { takes: [], gives: ["stone"], cycle: { uses: {}, makes: { stone: 1 }, seconds: 14 } },
  // Mining and iron (Phase C): a mine in the hills brings up coal and ore; a foundry makes iron of them.
  // Coal 2 a cycle (it feeds foundries, brickworks, glassworks and power stations), ore 1: a foundry's iron is still
  // ore-bound as before, and there's coal to spare.
  mine: { takes: [], gives: ["coal", "ore"], cycle: { uses: {}, makes: { coal: 2, ore: 1 }, seconds: 18 } },
  foundry: { takes: ["coal", "ore"], gives: ["iron"], cycle: { uses: { coal: 1, ore: 1 }, makes: { iron: 1 }, seconds: 10 } },
  // A brickworks fires bricks of a quarry's stone and a mine's coal (the next nodes, 2026-11-02).
  brickworks: { takes: ["stone", "coal"], gives: ["bricks"], cycle: { uses: { stone: 1, coal: 1 }, makes: { bricks: 1 }, seconds: 12 } },
  // A car factory builds cars of a foundry's iron and a sawmill's planks (tech tree 3): they leave on a car carrier.
  carworks: { takes: ["iron", "planks"], gives: ["autos"], cycle: { uses: { iron: 1, planks: 1 }, makes: { autos: 1 }, seconds: 14 } },
  // Tank wagons' wells: an oil well pumps oil, a water pump water from the river or lake beside it.
  oilwell: { takes: [], gives: ["oil"], cycle: { uses: {}, makes: { oil: 1 }, seconds: 14 } },
  waterpump: { takes: [], gives: ["water"], cycle: { uses: {}, makes: { water: 1 }, seconds: 10 } },
  // The goods chains (2026-11-04), each ending (A + B) -> C as the bakery does: a sugar beet field's sugar and an
  // orchard's fruit make jam; cocoa (landed at harbours) and a dairy's milk make chocolate; a flower field's flowers
  // make paint at a dye works, and a toy workshop makes toys of paint and planks.
  beetfield: { takes: [], gives: ["sugar"], cycle: { uses: {}, makes: { sugar: 1 }, seconds: 12 } },
  jamworks: { takes: ["fruit", "sugar"], gives: ["jam"], cycle: { uses: { fruit: 1, sugar: 1 }, makes: { jam: 1 }, seconds: 12 } },
  chocworks: { takes: ["cocoa", "milk"], gives: ["chocolate"], cycle: { uses: { cocoa: 1, milk: 1 }, makes: { chocolate: 1 }, seconds: 14 } },
  // The far shore's cocoa orchard (spec 2026-12-24-far-shore.md): cocoa grown, not waited for at the quay.
  cocoagrove: { takes: [], gives: ["cocoa"], cycle: { uses: {}, makes: { cocoa: 1 }, seconds: 14 } },
  flowerfield: { takes: [], gives: ["flowers"], cycle: { uses: {}, makes: { flowers: 1 }, seconds: 12 } },
  dyeworks: { takes: ["flowers"], gives: ["paint"], cycle: { uses: { flowers: 1 }, makes: { paint: 1 }, seconds: 10 } },
  // A glassworks (grand projects, src/game/grand.ts): coal fires its furnace; its sand is dug from the pit beside it
  // (a beach, a riverbank or plain ground: any map has some), so coal is all a train brings.
  glassworks: { takes: ["coal"], gives: ["glass"], cycle: { uses: { coal: 1 }, makes: { glass: 1 }, seconds: 12 } },
  toyworks: { takes: ["planks", "paint"], gives: ["toys"], cycle: { uses: { planks: 1, paint: 1 }, makes: { toys: 1 }, seconds: 14 } },
  // Made goods: a carpenter's yard makes furniture of planks, a smithy tools of iron.
  carpenter: { takes: ["planks"], gives: ["furniture"], cycle: { uses: { planks: 3 }, makes: { furniture: 1 }, seconds: 12 } },
  smithy: { takes: ["iron"], gives: ["tools"], cycle: { uses: { iron: 2 }, makes: { tools: 1 }, seconds: 14 } },
  // A power station burns coal; while it has some, electric engines run.
  power: { takes: ["coal"], gives: [], cycle: { uses: { coal: 1 }, makes: {}, seconds: 60 } },
  // A harbour (Game mode) takes any good onto its quay for the boats that call by themselves (`src/game/harbours.ts`).
  harbour: { takes: CARGO_KINDS.filter((k) => !POSTAL.has(k)), gives: [] },
  // An airport (Game mode): a passenger stop, no goods. Riders brought there wait in its lounge for a plane; planes
  // leave visitors there for a train to take on (`src/game/airports.ts`).
  airport: { takes: [], gives: [] },
  // A mooring mast (Game mode): riders brought there board the airship for a tour (`src/game/airship.ts`).
  mast: { takes: [], gives: [] },
  // A school (Game mode's research): goods go into the research, not onto piles. What it takes is the mode's say
  // (`accepts`: only what the research still lacks); each unit is handed to `intoSink` as it lands.
  school: { takes: CARGO_KINDS.filter((k) => k !== "log" && !POSTAL.has(k)), gives: [], cap: WORKSHOP_CAP, sink: true },
  // Keeps goods for later: everything, more of it. Routed trains drop or pick up there as their stops say.
  // (Not the post: mail goes to a post office, the post to towns.)
  warehouse: { takes: CARGO_KINDS.filter((k) => !POSTAL.has(k)), gives: CARGO_KINDS.filter((k) => !POSTAL.has(k)), cap: 24, routedOnly: true },
  // A river landing (Game mode's River barges, src/game/boats.ts): a warehouse with a jetty. Routed trains drop or pick
  // up there as their stops say, and so do the barges the player routes on the river.
  landing: { takes: CARGO_KINDS.filter((k) => !POSTAL.has(k)), gives: CARGO_KINDS.filter((k) => !POSTAL.has(k)), cap: 24, routedOnly: true },
  // A ferry slip (Game mode's Train ferry, src/game/ferry.ts): a train routed there rides the ferry abroad and back.
  // Nothing is craned on or off: the ferry sells its load abroad and brings goods back in its wagons.
  slip: { takes: [], gives: [] },
  // Yards (src/game/yards.ts): trains bring a boatyard planks and iron for tugs and barges, a shipyard iron, planks and
  // tools for cargo ships and ferries; the yard's order uses them up.
  boatyard: { takes: ["planks", "iron"], gives: [], cap: 24 },
  shipyard: { takes: ["planks", "iron", "tools"], gives: [], cap: 40 },
  // Sandbox's cargo machines: an endless heap of one good, and somewhere goods vanish.
  "loader-log": { takes: [], gives: ["log"], endless: true },
  "loader-grain": { takes: [], gives: ["grain"], endless: true },
  "loader-coal": { takes: [], gives: ["coal"], endless: true },
  "loader-planks": { takes: [], gives: ["planks"], endless: true },
  unloader: { takes: [...CARGO_KINDS], gives: [], sink: true },
};

/**
 * Each role's cycle (`Recipe.cycle`) by goods' indices, worked out once (`working` and `Economy.tick` ask every depot
 * every tick): what it takes (for `eats`), and what it uses and makes, each with its count, in the recipe's order.
 */
type CycleIndex = {
  readonly takes: readonly number[];
  readonly uses: readonly number[];
  readonly usesN: readonly number[];
  readonly makes: readonly CargoKind[];
  readonly makesAt: readonly number[];
  readonly makesN: readonly number[];
};
const CYCLES = Object.fromEntries(
  (Object.keys(RECIPES) as DepotRole[]).map((role): [DepotRole, CycleIndex] => {
    const r = RECIPES[role];
    const uses = (r.cycle ? Object.keys(r.cycle.uses) : []) as CargoKind[];
    const makes = (r.cycle ? Object.keys(r.cycle.makes) : []) as CargoKind[];
    return [
      role,
      {
        takes: r.takes.map((k) => CARGO[k].index),
        uses: uses.map((k) => CARGO[k].index),
        usesN: uses.map((k) => r.cycle!.uses[k]!),
        makes,
        makesAt: makes.map((k) => CARGO[k].index),
        makesN: makes.map((k) => r.cycle!.makes[k]!),
      },
    ];
  }),
) as Record<DepotRole, CycleIndex>;

/** Most units a pile of this kind of depot holds. */
export function capOf(role: DepotRole): number {
  return RECIPES[role].cap ?? PILE_CAP;
}

/** What a harbour's dock shed adds to each of its piles (Game mode; up to `MAX_SHEDS`). */
export const SHED_CAP = 12;
export const MAX_SHEDS = 3;

/** How many of a cycle's `n` of `kind` fit on this depot's pile: all, the rest up to the cap, or none. */
export function roomFor(d: DepotState, kind: CargoKind, n: number): number {
  return Math.max(0, Math.min(n, capAt(d) - d.piles[CARGO[kind].index]));
}

/** How much each pile of this depot holds: its kind's, and its dock sheds' (a harbour's). */
export function capAt(d: DepotState): number {
  return capOf(d.role) * (d.stack ?? 1) + d.sheds * SHED_CAP;
}

/** The piles a kind of depot keeps: what it takes and what it gives. */
export function pilesOf(role: DepotRole): CargoKind[] {
  const r = RECIPES[role];
  return CARGO_KINDS.filter((k) => r.takes.includes(k) || r.gives.includes(k) || !!r.owed?.includes(k));
}

/** Ticks in one cycle of `seconds` at `rate` (whole ticks, so production stays in step with the sim). */
function cycleTicks(seconds: number, rate: number): number {
  return Math.max(1, Math.round(ticks(seconds) / rate));
}

/** What the production needs of the economy. */
export interface ProductionHost {
  readonly sim: Sim;
  /** Car id → its goods (the economy's own map: a sorting van's mail turns to post there). */
  readonly cargo: Map<number, CarCargo>;
  /** The depots on the map (`Economy.allDepots`). */
  allDepots(): readonly DepotState[];
  /** A sorting van's load turned to post (`Economy.loadsVersion`, and routed trains' plans: `wantsStamp`). */
  sorted(): void;
}

export class Production {
  constructor(private readonly host: ProductionHost) {}

  /** Units of each good made at industries, by cargo index, since this economy began (counters for Game mode). */
  readonly made = new Int32Array(CARGO_SLOTS);

  /**
   * A tick of making (the end of `Economy.tick`): each working depot on the map runs its cycle, and once a second the
   * towns post mail and the sorting vans sort theirs. `ticksRun`: the economy's ticks run, this one counted.
   */
  tick(ticksRun: number): void {
    // (Only depots on the map: one whose piece was taken up makes nothing till it's back.)
    for (const d of this.host.allDepots()) {
      if (!this.working(d)) {
        d.timer = 0;
        continue;
      }
      d.timer++;
      const cycle = RECIPES[d.role].cycle!;
      if (d.timer < cycleTicks(cycle.seconds, d.rate)) continue;
      d.timer = 0;
      const c = CYCLES[d.role];
      if (cycle.eats) {
        for (const i of c.takes) if (d.piles[i] > 0) d.piles[i]--;
        continue;
      }
      for (let k = 0; k < c.uses.length; k++) d.piles[c.uses[k]] -= c.usesN[k];
      // Only what fits is made: a full pile's share of the cycle isn't (a mine full of ore makes coal), and a pile
      // with room for less than the cycle makes is topped up to its cap.
      for (let k = 0; k < c.makes.length; k++) {
        const n = roomFor(d, c.makes[k], c.makesN[k]);
        if (n === 0) continue;
        d.piles[c.makesAt[k]] += n;
        this.made[c.makesAt[k]] += n;
      }
  }
  // Towns post mail (Game mode's Post office), looked at once a second.
  if (this.mailEvery && ticksRun % MAIL_LOOK === 0) this.postMail(this.mailEvery);
  // Sorting vans sort their mail on the move (Sorting van), looked at once a second.
  if (ticksRun % MAIL_LOOK === 0 && this.host.cargo.size > 0) this.sortOnTheMove();
  }

  /**
   * Is this depot making (or using) something now: it has what its cycle uses and room for at least one of the goods
   * it makes? (A mine whose ore is full goes on bringing up coal; `roomFor` says how much of each it makes.) A
   * sawmill's saw spins while true.
   */
  working(d: DepotState): boolean {
    const cycle = RECIPES[d.role].cycle;
    if (!cycle || d.rate <= 0) return false;
    // (By goods' indices, worked out once: `CYCLES`.)
    const c = CYCLES[d.role];
    if (cycle.eats) {
      for (const i of c.takes) if (d.piles[i] > 0) return true;
      return false;
    }
    for (let k = 0; k < c.uses.length; k++) if (d.piles[c.uses[k]] < c.usesN[k]) return false;
    for (let k = 0; k < c.makes.length; k++) if (roomFor(d, c.makes[k], c.makesN[k]) > 0) return true;
    // (A cycle that makes nothing, as a power station's, runs on its inputs alone.)
    return c.makes.length === 0;
  }

  /**
   * Seconds between a town's sacks of mail (Game mode: once Post office is learned, quicker the bigger the town); 0:
   * it posts none. Asked once a second per town. Null: towns post none (Sandbox).
   */
  mailEvery: ((d: DepotState) => number) | null = null;
  /** Each town depot's mail so far toward its next sack (0–1). Not saved: a fraction of a sack at most is lost. */
  private readonly mailDue = new Map<number, number>();

  /** Each sorting van's running so far toward its load being sorted (s). Not saved: a load's sorting starts again. */
  private readonly sortRun = new Map<number, number>();

  /**
   * A second of sorting: each sorting van with mail on board, its train moving, runs a second more; once it has run
   * `SORT_SECONDS` for each sack, the whole load is post. A van with no mail forgets its count. Cheap: one pass over the
   * trains' cars, once a second, only while some wagon has goods.
   */
  private sortOnTheMove(): void {
    for (const train of this.host.sim.trains()) {
      for (const car of train.cars) {
        if (car.kind !== "sortvan") continue;
        const c = this.host.cargo.get(car.id);
        if (!c || c.kind !== "mail") {
          this.sortRun.delete(car.id);
          continue;
        }
        if (train.derailed || Math.abs(train.speed) < 1) continue;
        const run = (this.sortRun.get(car.id) ?? 0) + MAIL_LOOK * SIM_DT;
        if (run + 1e-6 < SORT_SECONDS * c.count) {
          this.sortRun.set(car.id, run);
          continue;
        }
        this.sortRun.delete(car.id);
        this.host.cargo.set(car.id, { kind: "post", count: c.count });
        this.made[CARGO.post.index] += c.count;
        this.host.sorted();
      }
    }
  }

  /** How far a sorting van's mail is sorted (0 to 1; 0 with no mail on board). */
  sortedShare(carId: number): number {
    const c = this.host.cargo.get(carId);
    if (!c || c.kind !== "mail") return 0;
    return Math.min(1, (this.sortRun.get(carId) ?? 0) / (SORT_SECONDS * c.count));
  }

  /** A second's mail: each town on the map adds 1/`every` of a sack, and a whole one lands on its pile (while there's room). */
  private postMail(every: (d: DepotState) => number): void {
    const i = CARGO.mail.index;
    for (const d of this.host.allDepots()) {
      if (d.role !== "town") continue;
      const s = every(d);
      if (s <= 0) continue;
      let due = (this.mailDue.get(d.id) ?? 0) + (MAIL_LOOK * SIM_DT) / s;
      if (due >= 1) {
        due -= 1;
        if (d.piles[i] < capAt(d)) {
          d.piles[i]++;
          this.made[i]++;
        } else due = 0;
      }
      this.mailDue.set(d.id, due);
    }
  }
}

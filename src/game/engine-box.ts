import type { Economy } from "../economy";
import type { CarKind, CarLook, Sim } from "../sim";

/**
 * Engines in the toy box (the user, 2026-12-31: a removed engine keeps its overhaul, paint and name). `Sim.boxed` holds
 * them by car id; here, which one comes out.
 */

/** Where the box and the engines' overhauls are kept. */
interface Box {
  readonly sim: Sim;
  readonly economy: Pick<Economy, "overhauls">;
}

/** How much is an engine's own: its overhauls first, then its paint. */
const worthOf = ({ sim, economy }: Box, id: number): number => 2 * (economy.overhauls.get(id)?.grade ?? 0) + (sim.liveryOf(id) ? 1 : 0);

/**
 * An engine on the map went from `was` to `look` (Swap engine, or its undo), `free` of `look` left in the tray now. If
 * the one it used up was an engine in the box, that one becomes the `was` that went in: it would be stuck there
 * otherwise, with no `look` left to take out. The plainest of them goes.
 */
export function tradeBoxed(world: Box, look: CarLook, was: CarLook, free: number): void {
  const there = [...world.sim.boxed].filter((id) => world.sim.lookOf(id) === look);
  if (there.length <= free) return;
  const plainest = there.reduce((a, b) => (worthOf(world, b) < worthOf(world, a) ? b : a));
  world.sim.setLook(plainest, was);
}

/** The engine of `look` to take out of the box: the most overhauled, then a painted one, then the last put in. None: undefined. */
function outOfBox(world: Box, look: CarLook, taken: ReadonlySet<number>): number | undefined {
  const { sim } = world;
  let best: number | undefined;
  let bestWorth = -1;
  for (const id of sim.boxed) {
    if (taken.has(id) || sim.lookOf(id) !== look) continue;
    const worth = worthOf(world, id);
    if (worth >= bestWorth) {
      best = id;
      bestWorth = worth;
    }
  }
  return best;
}

/**
 * Car ids for a train out of the tray: an engine in the box of the same kind comes back as it was, by its own id; fresh
 * ids for the rest. (In the box still till it's put down: a drag let go over the tray changes nothing.)
 */
export function idsFromBox(world: Box, cars: readonly CarKind[], looks?: readonly CarLook[]): number[] {
  const taken = new Set<number>();
  return cars.map((kind, i) => {
    const boxed = kind === "engine" ? outOfBox(world, looks?.[i] ?? "classic", taken) : undefined;
    if (boxed === undefined) return world.sim.newCarIds(1)[0];
    taken.add(boxed);
    return boxed;
  });
}

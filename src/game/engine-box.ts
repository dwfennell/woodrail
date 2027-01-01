import type { CarKind, CarLook } from "../sim";
import type { World } from "./world";

/**
 * Engines in the toy box (the user, 2026-12-31: a removed engine keeps its overhaul, paint and name). `Sim.boxed` holds
 * them by car id; here, which one comes out.
 */

/** The engine of `look` to take out of the box: the most overhauled, then a painted one, then the last put in. None: undefined. */
function outOfBox(world: Pick<World, "sim" | "economy">, look: CarLook, taken: ReadonlySet<number>): number | undefined {
  const { sim, economy } = world;
  let best: number | undefined;
  let bestWorth = -1;
  for (const id of sim.boxed) {
    if (taken.has(id) || sim.lookOf(id) !== look) continue;
    const worth = 2 * (economy.overhauls.get(id)?.grade ?? 0) + (sim.liveryOf(id) ? 1 : 0);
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
export function idsFromBox(world: Pick<World, "sim" | "economy">, cars: readonly CarKind[], looks?: readonly CarLook[]): number[] {
  const taken = new Set<number>();
  return cars.map((kind, i) => {
    const boxed = kind === "engine" ? outOfBox(world, looks?.[i] ?? "classic", taken) : undefined;
    if (boxed === undefined) return world.sim.newCarIds(1)[0];
    taken.add(boxed);
    return boxed;
  });
}

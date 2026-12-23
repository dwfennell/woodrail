/**
 * The sim's clock: ticks a second, and a tick's length. Its own module so the sim's parts (decks.ts, bridges.ts,
 * lifts.ts) read them without importing sim.ts (which imports them). sim.ts exports them too.
 */
export const SIM_HZ = 120;
export const SIM_DT = 1 / SIM_HZ;

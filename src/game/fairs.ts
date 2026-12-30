import { tr, trn } from "../i18n";
import type { DepotState } from "../economy";
import type { Town } from "../landscape";
import { MONTH_S } from "./calendar";
import { MAX_SMILES, TREATS_OPEN_LEVEL } from "./places";
import type { Progress } from "./progress";
import { coinsShort } from "./research";
import type { World } from "./world";

/**
 * Town fairs (spec docs/superpowers/specs/2026-11-28-late-game-coin-sinks.md, C): a late-game treat a player buys for a
 * town they like. Held from its card (Build tab), once a game year a town, for coins by its size: for a month bunting,
 * a market stall and an ice cream kiosk stand by its station and riders to it pay `FAIR_FARE` times the fare; the town
 * keeps a fair's 😊 for the year (within the smiles a town can have). Open once any town is a City, as treats are.
 *
 * The map is the record: `Economy.fairs` holds each town's last fair (its month and year left, counted down on game
 * time once a second, never per frame, and its props), saved with the world. A town with a record has held one.
 */

/** What a fair costs by the town's level (0 a hamlet … 5 a City ★★ and up). */
export const FAIR_COINS: readonly number[] = [300, 300, 600, 1200, 2500, 4000];
/** How long a fair runs, and how long until a town may hold another (its smile's year), in seconds of game time. */
export const FAIR_SECONDS = MONTH_S;
export const FAIR_YEAR = 12 * MONTH_S;
/** Riders to a town at its fair pay this many times the fare. */
export const FAIR_FARE = 2;
/** What goes up by the station for the month (the catalogue's: bunting, a stall, a kiosk). */
export const FAIR_PROPS: readonly string[] = ["scene-bunting", "scene-market-stall", "bldg-ice-cream-kiosk"];

/** A town's fair: seconds of it left (0: over), seconds of its year left (0: another may be held), its props. */
export interface FairRecord {
  left: number;
  year: number;
  props: number[];
}

/** A fair's price for a town at `level`. */
export const fairCoins = (level: number): number => FAIR_COINS[Math.max(0, Math.min(FAIR_COINS.length - 1, level))];

/** Is there a fair in town `townId` now? */
export const fairOn = (world: Pick<World, "economy">, townId: number): boolean => (world.economy.fairs.get(townId)?.left ?? 0) > 0;

/** The smile a fair leaves its town for its year (0 or 1): `smilesOf` adds it, within the town's `smileCap`. */
export const fairSmile = (world: Pick<World, "economy">, townId: number): number => ((world.economy.fairs.get(townId)?.year ?? 0) > 0 ? 1 : 0);

/** A town's smiles with its fair's: `placed` (its places' own) and the fair's, at most `cap` (the town's `smileCap`). */
export const withFairSmile = (world: Pick<World, "economy">, townId: number, placed: number, cap = MAX_SMILES): number => Math.min(cap, placed + fairSmile(world, townId));

/** A rider getting off at `to`: the fare's factor (a town at its fair pays double). */
export function fairFare(world: Pick<World, "economy">, to: Pick<DepotState, "role" | "townId">): number {
  return to.role === "town" && fairOn(world, to.townId) ? FAIR_FARE : 1;
}

export type FairState =
  /** Its fair is on. */
  | "on"
  /** Held this year: another when its year is up. */
  | "rested"
  | "hold"
  /** Not enough coins. */
  | "short"
  /** Research is waiting for coins: it comes first. */
  | "saving"
  /** Not open yet (no town is a City). */
  | "closed";

export interface FairTile {
  state: FairState;
  coins: number;
  /** What its button or note says. */
  note: string;
  /** Game seconds left of the fair (`on`) or of its year (`rested`). */
  left: number;
}

/** Town `town`'s fair, as its card shows it. */
export function fairTile(world: Pick<World, "economy">, p: Progress, town: Town, level: number): FairTile {
  const coins = fairCoins(level);
  const r = world.economy.fairs.get(town.id);
  const months = (s: number) => Math.max(1, Math.ceil(s / MONTH_S));
  if (r && r.left > 0) return { state: "on", coins, note: tr("🎠 The fair is on"), left: r.left };
  if (r && r.year > 0) return { state: "rested", coins, note: trn(months(r.year), "Another in {n} month||a fair", "Another in {n} months||a fair"), left: r.year };
  if (p.bestLevel < TREATS_OPEN_LEVEL) return { state: "closed", coins, note: tr("When a town is a City"), left: 0 };
  if (coinsShort(p) > 0) return { state: "saving", coins, note: tr("Research first"), left: 0 };
  if (p.coins < coins) return { state: "short", coins, note: tr("Needs {coins} 🪙", { coins }), left: 0 };
  return { state: "hold", coins, note: tr("Hold a fair · {coins} 🪙", { coins }), left: 0 };
}

/**
 * Tap Hold a fair: its coins paid, its props put up by the station (`putUp`: each prop's id, none if there's no room:
 * the fair goes on without them), its month and year begun. Returns whether it was held.
 */
export function holdFair(world: Pick<World, "economy">, p: Progress, town: Town, level: number, putUp: () => number[]): boolean {
  const tile = fairTile(world, p, town, level);
  if (tile.state !== "hold") return false;
  p.coins -= tile.coins;
  world.economy.fairs.set(town.id, { left: FAIR_SECONDS, year: FAIR_YEAR, props: putUp() });
  return true;
}

/**
 * `seconds` of game time: every fair's month and year count down; a fair whose month is over takes its props down
 * (`takeDown`). Returns the towns whose fair closed (for the toast) and whose year is up (its smile gone: towns'
 * wants looked at again). Cheap: a record a town at most.
 */
export function fairTick(world: Pick<World, "economy">, seconds: number, takeDown: (prop: number) => void): { closed: number[]; yearUp: number[] } {
  const closed: number[] = [];
  const yearUp: number[] = [];
  for (const [townId, r] of world.economy.fairs) {
    if (r.year > 0) {
      r.year = Math.max(0, r.year - seconds);
      if (r.year === 0) yearUp.push(townId);
    }
    if (r.left <= 0) continue;
    r.left = Math.max(0, r.left - seconds);
    if (r.left > 0) continue;
    for (const prop of r.props) takeDown(prop);
    r.props = [];
    closed.push(townId);
  }
  return { closed, yearUp };
}

/** Is any fair's month or year still counting (the second's tick has work)? */
export function fairsCounting(world: Pick<World, "economy">): boolean {
  for (const r of world.economy.fairs.values()) if (r.year > 0 || r.left > 0) return true;
  return false;
}

/** Has every town on the map held a fair (the sticker)? */
export function fairsEverywhere(world: Pick<World, "economy" | "landscape">): boolean {
  const towns = world.landscape.towns;
  return towns.length > 0 && towns.every((t) => world.economy.fairs.has(t.id));
}

/**
 * Where a fair's props can stand by a town's station (`at` its pose): each the nearest clear spot in rings round it
 * that `fits` (the props' own rule, with what's been put up already standing), at most one each. Pure: the caller
 * places them.
 */
export function fairSpots(at: { x: number; z: number }, fits: (asset: string, pose: { x: number; z: number; heading: number }) => number | null): { asset: string; pose: { x: number; z: number; heading: number; y: number } }[] {
  const out: { asset: string; pose: { x: number; z: number; heading: number; y: number } }[] = [];
  for (const asset of FAIR_PROPS) {
    let found = false;
    for (let ring = 2; ring <= 8 && !found; ring++)
      for (let k = 0; k < 12 && !found; k++) {
        const a = (k / 12) * Math.PI * 2 + ring * 0.4;
        const pose = { x: Math.round(at.x + Math.cos(a) * ring * 48), z: Math.round(at.z + Math.sin(a) * ring * 48), heading: a + Math.PI / 2 };
        const y = fits(asset, pose);
        if (y !== null) {
          out.push({ asset, pose: { ...pose, y } });
          found = true;
        }
      }
  }
  return out;
}

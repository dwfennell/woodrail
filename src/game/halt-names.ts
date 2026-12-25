import { CELL } from "../landscape/grid";
import type { Landscape } from "../landscape";
import type { DepotState, Economy } from "../economy";
import { isSecretKit, LOOKOUT_KIT, METRO_KIT, OBSERVATORY_KIT, SECRET_NAMES, secretKindOf, type PieceTypeId } from "../track";

/**
 * Game mode's extra stops (halts, `HALT_KITS` in world.ts) each have a name of their own, so a halt never reads as its
 * town's station on a line ("Rookhurst station" beside "Rookhurst"): its town and where it stands from the town's
 * middle ("Rookhurst West"), or its kind where that says more ("Rookhurst Terminus", "Rookhurst Metro", "Rookhurst
 * Lookout"), numbered when the name's taken ("Rookhurst West 2"). A name is given once, as the halt becomes a stop,
 * and saved with its depot (`DepotState.name`): it changes only when what it says stops being true (the halt serves
 * another town, or is moved round to another side of it), never because another halt came or went.
 */

type Town = Landscape["towns"][number];
type Pose = { x: number; z: number; heading: number };

/** Where a halt's platform middle is: 108 along its piece (as `haltTown` measures it). */
export function platformMiddle(pose: Pose): { x: number; z: number } {
  return { x: pose.x + 108 * Math.cos(pose.heading), z: pose.z + 108 * Math.sin(pose.heading) };
}

/**
 * The side of a town a point is on: North, East, South or West of its middle (north is −z, the far side of the map as
 * a new game first looks at it).
 */
export function compassPoint(town: Pick<Town, "centre">, at: { x: number; z: number }): string {
  const dx = at.x - town.centre.x;
  const dz = at.z - town.centre.z;
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? "East" : "West";
  return dz < 0 ? "North" : "South";
}

/** A halt's kind, where its name says it rather than where it stands. */
const KIND_WORD: Partial<Record<PieceTypeId, string>> = {
  "kit-grand-terminus": "Terminus",
  [METRO_KIT]: "Metro",
  [LOOKOUT_KIT]: "Lookout",
  [OBSERVATORY_KIT]: "Observatory",
};

/**
 * What a halt of kind `type` at `pose`, a stop of `town`, is called before any number: "Rookhurst West", "Rookhurst
 * Terminus"; a found secret's by the secret, as its toasts say it ("Castle halt"). Null for a halt with no town (none is named then).
 */
export function haltBaseName(type: PieceTypeId, town: Pick<Town, "name" | "centre"> | null, pose: Pose): string | null {
  const secret = isSecretKit(type) ? secretKindOf(type) : null;
  if (secret) return `${SECRET_NAMES[secret].name} halt`;
  if (!town) return null;
  return `${town.name} ${KIND_WORD[type] ?? compassPoint(town, platformMiddle(pose))}`;
}

/** The longest name a halt is given (and saved): a long town's name, a kind word and a number fit well within it. */
export const HALT_NAME_MAX = 64;

/** Is `name` the name `base` gives, with or without its number ("Rookhurst West", "Rookhurst West 2")? */
export function nameFits(name: string, base: string): boolean {
  return name === base || (name.startsWith(`${base} `) && /^[0-9]+$/.test(name.slice(base.length + 1)));
}

/**
 * Give halt depot `d` its name for `base` if the one it has doesn't fit (it has none yet, or it's another town's or
 * another side's now): `base`, or the first number free among the other stops' names. True if it was named.
 */
export function nameHalt(economy: Economy, d: DepotState, base: string | null): boolean {
  if (base === null) return false;
  base = base.slice(0, HALT_NAME_MAX - 4).trimEnd();
  if (d.name !== undefined && nameFits(d.name, base)) return false;
  const taken = new Set<string>();
  for (const o of economy.allDepots()) if (o !== d && o.name !== undefined) taken.add(o.name);
  let name = base;
  for (let k = 2; taken.has(name); k++) name = `${base} ${k}`;
  d.name = name;
  haltNames.version++;
  return true;
}

/** Counts halts named or renamed: what route-stops.ts's cached names are kept by, besides the layout's revision. */
export const haltNames = { version: 0 };

/**
 * How much further than the nearest town another may be and still be offered on a halt's card as the one it serves
 * (the player's map: one 8.5 squares from Rookhurst and 9.0 from Dimbleby).
 */
export const TOWN_CHOICE_SLACK = 5 * CELL;

/**
 * The towns a halt at `pose` may serve, nearest first: those within `reach` of its platform's middle and no more than
 * `TOWN_CHOICE_SLACK` further than the nearest. Empty when none is in reach. A few towns: cheap.
 */
export function townsInReach(land: Pick<Landscape, "towns">, pose: Pose, reach: number): Town[] {
  const at = platformMiddle(pose);
  const near: { town: Town; d: number }[] = [];
  for (const t of land.towns) {
    const d = Math.hypot(t.centre.x - at.x, t.centre.z - at.z);
    if (d <= reach) near.push({ town: t, d });
  }
  near.sort((a, b) => a.d - b.d);
  return near.filter((n) => n.d - near[0].d <= TOWN_CHOICE_SLACK).map((n) => n.town);
}

/** How far a halt at `pose` is from a town's middle, in squares (to a half: "8.5 squares"). */
export function squaresFrom(town: Pick<Town, "centre">, pose: Pose): number {
  const at = platformMiddle(pose);
  return Math.round((2 * Math.hypot(town.centre.x - at.x, town.centre.z - at.z)) / CELL) / 2;
}

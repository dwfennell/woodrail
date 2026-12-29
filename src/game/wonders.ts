import type { CargoKind } from "../economy/cargo";
import { addTo, type Bag, kindsOf } from "../economy/goods";
import type { SecretSite } from "../landscape";
import type { Progress } from "./progress";
import type { World } from "./world";
import { type Msg, msg, num, say, tr } from "../i18n";
import { stageInside } from "./grand";

/**
 * The game's wonders (spec docs/superpowers/specs/2026-11-28-game-arc.md): three great builds on every Game map, in
 * view from the start, opened one after another and built in stages from goods brought by train. Step 1: the first,
 * the Summit Railway, a hotel on the map's peak.
 *
 * The summit is a secret site of its own kind (src/landscape/secrets.ts: `planSummit`, its peak raised under it), so
 * it's drawn in the mist till found, its halt laid as track reaches it, and riders from every town go there as to a
 * secret (`isSightStop`). What makes it a wonder:
 * - it's found only once it's open (`wonderOpen`: a town grown to a City, and its rows learned: the rack and tunnels,
 *   the "stems" that lead to it);
 * - its hotel goes up a stage at a time: a stage is started on its card (its coins paid), takes its goods at its halt
 *   (as a city's grand project takes them at its station: `wonderLacks`, `wonderTake`), and the last its riders too;
 *   then it's done (`advanceWonder`), and the next can be started.
 * Its progress is on the site (`SecretSite.stage`, `got`, `under`, `ridersFrom`), saved with the land.
 */

export type WonderId = "summit";

export interface WonderStage {
  /** What this stage builds ("The foundations"). */
  readonly name: Msg;
  /** The goods it takes, brought by train to the wonder's halt. */
  readonly goods: Bag;
  /** Coins, paid as it's started. */
  readonly coins: number;
  /** Riders off at the halt it takes too, from when it starts (the summit's opening night). */
  readonly riders?: number;
}

export interface Wonder {
  readonly id: WonderId;
  readonly name: Msg;
  /** "The Summit Railway": its card's title. */
  readonly title: Msg;
  readonly icon: string;
  /** The secret site kind it stands on. */
  readonly kind: SecretSite["kind"];
  /** The town level it opens at (0 a hamlet … 3 a city), somewhere on the map. */
  readonly level: number;
  /** The rows that lead to it: learned, all of them, before it opens. */
  readonly stems: readonly { id: string; label: Msg }[];
  readonly stages: readonly WonderStage[];
  /** What it is, in a line (its card, and the Journal). */
  readonly blurb: Msg;
  /** Said when its last stage is done (its toast). */
  readonly day: Msg;
}

/** A City (`TOWN_LEVELS`): the summit opens when a town grows into one. */
export const SUMMIT_LEVEL = 3;

export const WONDERS: readonly Wonder[] = [
  {
    id: "summit",
    name: msg("Summit Railway"),
    title: msg("The Summit Railway"),
    icon: "⛰️",
    kind: "summit",
    level: SUMMIT_LEVEL,
    stems: [
      { id: "rack", label: msg("Mountain railway") },
      { id: "tunnels", label: msg("Tunnels") },
    ],
    stages: [
      { name: msg("The foundations"), goods: { stone: 24, planks: 20 }, coins: 500 },
      { name: msg("The lodge"), goods: { bricks: 16, planks: 16, iron: 8 }, coins: 1000 },
      { name: msg("The glass dining room"), goods: { glass: 12, furniture: 10 }, coins: 1500 },
      { name: msg("Opening night"), goods: { bread: 10, icecream: 8 }, coins: 0, riders: 80 },
    ],
    blurb: msg("A hotel on the map's peak, built in stages from goods brought up by train"),
    day: msg("The Summit hotel opens! Its windows light up over the valley, and tourists ride up from every town"),
  },
];

const BY_ID = new Map<string, Wonder>(WONDERS.map((w) => [w.id, w]));
export const wonderOf = (id: WonderId): Wonder => BY_ID.get(id)!;

/** The wonder a site is (by its kind), or undefined (a plain secret). */
export const wonderAt = (site: Pick<SecretSite, "kind">): Wonder | undefined => WONDERS.find((w) => w.kind === site.kind);

/** The wonder's site on the map (planned, placed in land the map has), or undefined: its plot isn't bought yet. */
export function wonderSite(world: Pick<World, "landscape">, id: WonderId): SecretSite | undefined {
  const kind = wonderOf(id).kind;
  return (world.landscape.secrets ?? []).find((s) => s.kind === kind);
}

/** What opening a wonder needs, each ticked or not: its town level, and each of its rows. */
export interface WonderNeed {
  label: string;
  done: boolean;
}

/** A wonder's needs to open, and whether all are met: `best`, the best town level on the map; `learned`, the rows. */
export function wonderOpen(w: Wonder, best: number, learned: ReadonlySet<string>): { open: boolean; needs: WonderNeed[] } {
  const needs: WonderNeed[] = [{ label: tr("A town grown into a City"), done: best >= w.level }, ...w.stems.map((s) => ({ label: tr("{research} learned", { research: say(s.label) }), done: learned.has(s.id) }))];
  return { open: needs.every((n) => n.done), needs };
}

/** Stages done (0 to its stages' count). */
export const stagesDone = (site: Pick<SecretSite, "stage">): number => site.stage ?? 0;

/** Is every stage of this site's wonder done? */
export function wonderDone(site: SecretSite): boolean {
  const w = wonderAt(site);
  return !!w && stagesDone(site) >= w.stages.length;
}

/** The stage under way (started, its coins paid), or null. */
export function stageUnderWay(site: SecretSite): WonderStage | null {
  const w = wonderAt(site);
  if (!w || !site.under || !site.found) return null;
  return w.stages[stagesDone(site)] ?? null;
}

/** The stage to start next (none under way, not all done), or null. */
export function nextStage(site: SecretSite): WonderStage | null {
  const w = wonderAt(site);
  if (!w || site.under || !site.found) return null;
  return w.stages[stagesDone(site)] ?? null;
}

/** How many more of `kind` the stage under way at this site takes (0: none, or none under way). A lookup. */
export function wonderLacks(site: SecretSite, kind: CargoKind): number {
  // Built: what its month's order of treats still lacks (`TREATS`).
  if (wonderDone(site)) {
    const o = site.order;
    return o && o.kind === kind ? Math.max(0, o.want - o.got) : 0;
  }
  const st = stageUnderWay(site);
  if (!st) return 0;
  return Math.max(0, (st.goods[kind] ?? 0) - ((site.got as Bag | undefined)?.[kind] ?? 0));
}

/** A unit of `kind` landed at the site's halt: into its stage if it lacks one (true), else nothing (false). */
export function wonderTake(site: SecretSite, kind: CargoKind): boolean {
  if (wonderLacks(site, kind) <= 0) return false;
  if (wonderDone(site) && site.order) {
    site.order.got++;
    return true;
  }
  addTo((site.got ??= {}) as Bag, kind, 1);
  return true;
}

/** Riders off at its halt since the stage under way started (its trips then: `ridersFrom`). */
export const ridersSince = (site: SecretSite): number => Math.max(0, (site.trips ?? 0) - (site.ridersFrom ?? 0));

/** The stage under way's goods and riders all in? */
export function stageFilled(site: SecretSite): boolean {
  const st = stageUnderWay(site);
  if (!st) return false;
  return kindsOf(st.goods).every((k) => ((site.got as Bag | undefined)?.[k] ?? 0) >= (st.goods[k] ?? 0)) && ridersSince(site) >= (st.riders ?? 0);
}

/** How far the stage under way is (0 to 1): goods and riders together, by count. */
export function stageFill(site: SecretSite): number {
  const st = stageUnderWay(site);
  if (!st) return 0;
  let want = st.riders ?? 0;
  let have = Math.min(want, ridersSince(site));
  for (const k of kindsOf(st.goods)) {
    want += st.goods[k] ?? 0;
    have += Math.min(st.goods[k] ?? 0, (site.got as Bag | undefined)?.[k] ?? 0);
  }
  return want === 0 ? 1 : have / want;
}

/**
 * Start the next stage at a site (its card's Start): its coins paid. Returns why not, or null once started: none to
 * start (one under way, all done, not found), or the coins short.
 */
export function startStage(site: SecretSite, p: Pick<Progress, "coins">): string | null {
  const st = nextStage(site);
  if (!st) return tr("Nothing to start");
  if (p.coins < st.coins) return tr("🪙 {coins} short", { coins: num(st.coins - p.coins) });
  p.coins -= st.coins;
  site.under = true;
  site.got = {};
  site.ridersFrom = site.trips ?? 0;
  return null;
}

/** A filled stage done: the next stage's turn (none under way). Returns the stage done (its index), or −1. */
export function advanceWonder(site: SecretSite): number {
  if (!stageFilled(site)) return -1;
  const done = stagesDone(site);
  site.stage = done + 1;
  site.under = false;
  site.got = {};
  delete site.ridersFrom;
  return done;
}

/**
 * A tap on a wonder whose site is on land not bought yet (in view from the start) is a secret's tap with this id: −100
 * less its place in `WONDERS` (a site on the map's land has its own id, 0 or more; −1 is no card). `wonderOfTap` reads
 * it back.
 */
export const wonderTapId = (index: number): number => -100 - index;
export const wonderOfTap = (id: number): Wonder | undefined => (id <= -100 ? WONDERS[-100 - id] : undefined);

/** A wonder's row on the Journal's Achievements tab: its stages done and how it stands, in a line. */
export interface WonderRow {
  id: WonderId;
  icon: string;
  name: string;
  done: number;
  of: number;
  built: boolean;
  line: string;
}

/** Every wonder's row (`best`: the best town level on the map; `learned`: the rows). Cheap: a few lookups. */
export function wonderRows(world: Pick<World, "landscape">, best: number, learned: ReadonlySet<string>): WonderRow[] {
  return WONDERS.map((w) => {
    const site = wonderSite(world, w.id);
    const o = wonderOpen(w, best, learned);
    const done = site ? stagesDone(site) : 0;
    const built = done >= w.stages.length;
    const missing = [...(best >= w.level ? [] : [tr("A town grown into a City")]), ...w.stems.filter((s) => !learned.has(s.id)).map((s) => say(s.label))];
    const line = built
      ? tr("Built! {trips} tourist trips", { trips: num(site?.trips ?? 0) })
      : !o.open
        ? tr("Opens with: {needs}", { needs: missing.join(", ") })
        : !site
          ? tr("Open! Its peak is on land for sale: add that land")
          : !site.found
            ? tr("Open! Lay track up to its halt on the peak")
            : site.under
              ? tr("Stage {n} of {of}: {stage}, its goods coming", { n: done + 1, of: w.stages.length, stage: stageInside(w.stages[done].name) })
              : tr("Stage {n} of {of}: start {stage} on its card", { n: done + 1, of: w.stages.length, stage: stageInside(w.stages[done].name) });
    return { id: w.id, icon: w.icon, name: say(w.title), done, of: w.stages.length, built, line };
  });
}

// ——— After its day: tourists, and the hotel's monthly order of treats (spec §3.1 "After") ———

/** Tourists off at a built summit's halt pay this many times the plain fare (a lookout's is `LOOKOUT_FARE`, 2). */
export const SUMMIT_FARE = 3;
/** …and with its month's order of treats filled, this many (folded in with a fair's and the circus's: the most of them). */
export const TREATS_FARE = 4;
/** Coins for filling a month's order, once. */
export const TREATS_BONUS = 300;
/** What the hotel orders, one a month: a treat the towns' chains make. */
export const TREATS: readonly CargoKind[] = ["icecream", "jam", "chocolate", "juice", "cheese"];

/** The month's order (`month`: months since the game began): which treat, how many (8 to 12). Seeded, the same each time. */
export function orderOf(month: number, siteId: number): { kind: CargoKind; want: number } {
  let h = (month * 2654435761 + siteId * 40503 + 12345) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  return { kind: TREATS[h % TREATS.length], want: 8 + ((h >>> 8) % 5) };
}

/**
 * A built wonder's order for `month`, put up when the month turns (the last one, filled or not, gone: never filled
 * costs nothing). True if it changed. A lookup and a compare otherwise: called from the secrets' tick, not per frame.
 */
export function refreshOrder(site: SecretSite, month: number): boolean {
  if (!wonderDone(site) || site.order?.month === month) return false;
  site.order = { month, ...orderOf(month, site.id), got: 0 };
  return true;
}

/** Is this month's order filled? */
export const orderFilled = (site: SecretSite): boolean => wonderDone(site) && !!site.order && site.order.got >= site.order.want;

/** An order just filled and not yet paid for: marks it paid and returns its bonus (0 otherwise). */
export function payOrder(site: SecretSite): number {
  if (!orderFilled(site) || site.order!.paid) return 0;
  site.order!.paid = true;
  return TREATS_BONUS;
}

/**
 * The fare's times for a rider off at `site`'s halt, all told: a built summit's ×3, with its month's order filled ×4.
 * 0: not a built wonder's (its fare is a plain lookout's).
 */
export function wonderFare(site: SecretSite | undefined): number {
  if (!site || !wonderDone(site)) return 0;
  return orderFilled(site) ? TREATS_FARE : SUMMIT_FARE;
}

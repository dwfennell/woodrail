import { lineLabel } from "./line-name";
import { CARGO, goodsName, CARGO_KINDS, GOODS_ICON, type CargoKind } from "../economy/cargo";
import { isStore, pilesOf, RECIPES } from "../economy/economy";
import type { TownStatus } from "./towns";
import type { DepotRole } from "../economy";
import { DEPOT_NAMES, type World } from "./world";
import { mid, say, tr, type Msg } from "../i18n";
import { placeName } from "./route-stops";
import { SITE_ROLES, type MapSite, type SiteRole } from "../landscape";
import { OLD_SITES, siteBlueprint } from "./map-sites";
import type { LineCall } from "./line-pegs";

/** One thing the map view points out: where it is, what it's called, and a line about it. */
export interface MapMarker {
  /** Unique within a map: "town:3", "depot:1", "site:7" (an industry the player put down), "ruin:2" / "ruin-around:…". */
  key: string;
  kind: "town" | "halt" | "ruin" | Exclude<DepotRole, "town">;
  /** A ruin's: its icon by role, shown alone in a small round badge (no label). */
  icon?: string;
  /** A ruin's: its blueprint isn't learned yet (a lock on its badge). */
  locked?: boolean;
  /** A ruin on the player's land (a site id): tapped, its card opens. Unset on the land around (not tappable there). */
  ruin?: number;
  x: number;
  z: number;
  title: string;
  /** A short line under the title ("Village · wants planks 3/8", "Logs 5"). */
  detail: string;
  /** 0–1 toward a town's next level. */
  fill?: number;
  /** A depot's or industry's goods as icons ("🪵"): beside its name on a compact label (a short band: on its side). */
  glyph?: string;
  /**
   * The colours of the lines calling at this stop, by line id (`callsAt`): a peg each after its name, collapsed to
   * "+N" by the label (spec 2026-12-10-station-line-pegs.md). Unset for none.
   */
  lines?: readonly string[];
  /** Those lines' names, for its screen reader label ("Red line, Blue line"). */
  lineNames?: readonly string[];
}

/** A depot's goods as icons: what it makes, else what it takes in (a workshop, a school). */
export function depotGlyph(role: DepotRole): string {
  const r = RECIPES[role];
  return (r.gives.length > 0 ? r.gives : r.takes).map((k) => GOODS_ICON[k]).join("");
}

const label =(k: CargoKind) => `${GOODS_ICON[k]} ${mid(goodsName(k))}`;

/**
 * A place's stock for its map label: each good it holds or makes, with its count ("🪵 Logs 12 · 🪚 Planks 0"). A place
 * that keeps every good (a warehouse, a harbour) lists only what it has, or "Empty" (the user: no "0 <thing>" rows for
 * what a warehouse hasn't got). Owed goods (a workshop's stone) only while it holds some.
 */
export function stockLine(role: DepotRole, piles: ArrayLike<number>): string {
  const kinds = pilesOf(role);
  const owed = RECIPES[role].owed ?? [];
  const keepsAll = isStore(role) || role === "harbour";
  const shown = kinds.filter((k) => (piles[CARGO[k].index] ?? 0) > 0 || (!keepsAll && !owed.includes(k)));
  if (keepsAll && shown.length === 0) return tr("Empty");
  return shown.map((k) => `${GOODS_ICON[k]} ${goodsName(k)} ${piles[CARGO[k].index]}`).join(" · ");
}

/**
 * Everything the map view shows: every town (its level and what it wants), and every depot with its stock. Built from
 * the world as it is, by kind, so a new kind of site is a row here, not a new view.
 */
export function mapMarkers(world: World, statusOf: (townId: number) => TownStatus, calls: ReadonlyMap<number, readonly LineCall[]> = new Map()): MapMarker[] {
  const out: MapMarker[] = [];
  // (The lines calling at a depot, as pegs on its label.)
  const linesAt = (depotId: number | undefined): Pick<MapMarker, "lines" | "lineNames"> => {
    const c = depotId === undefined ? undefined : calls.get(depotId);
    return c && c.length > 0 ? { lines: c.map((l) => l.colour), lineNames: c.map((l) => lineLabel(l.name)) } : {};
  };
  for (const t of world.landscape.towns) {
    const s = statusOf(t.id);
    const wants = CARGO_KINDS.filter((k) => (s.wants[k] ?? 0) > 0)
      .map((k) => `${label(k)} ${s.got[k] ?? 0}/${s.wants[k]}`)
      .join(", ");
    const station = world.stations.get(t.id);
    const stationDepot = station === undefined ? undefined : world.economy.depotAtPiece(station)?.id;
    out.push({ key: `town:${t.id}`, kind: "town", x: t.centre.x, z: t.centre.z, title: t.name, detail: tr("{level} · wants {goods}", { level: say(s.name as Msg), goods: wants }), fill: s.fill, ...linesAt(stationDepot) });
  }
  for (const d of world.landscape.depots) {
    const pieceId = world.depots.get(d.id);
    const state = pieceId === undefined ? undefined : world.economy.depotAtPiece(pieceId);
    const stock = state ? stockLine(d.kind, state.piles) : "";
    out.push({ key: `depot:${d.id}`, kind: d.kind, x: d.centre.x, z: d.centre.z, title: state ? placeName(world, state.id) : say(DEPOT_NAMES[d.kind]), detail: stock, glyph: depotGlyph(d.kind), ...linesAt(state?.id) });
  }
  // The industries the player has put down (a workshop): not the map's own, nor a town's station.
  const own = new Set(world.depots.values());
  for (const d of world.economy.allDepots()) {
    if (d.role === "town" || own.has(d.pieceId)) continue;
    const piece = world.layout.getPiece(d.pieceId);
    const title = placeName(world, d.id);
    if (!piece || !title) continue;
    // (A school's goods go into its research: it has no piles to list. A workshop's stone only while it holds some.)
    const stock = d.role === "school" ? "" : stockLine(d.role, d.piles);
    out.push({ key: `site:${d.id}`, kind: d.role, x: piece.pose.x, z: piece.pose.z, title, detail: stock, glyph: depotGlyph(d.role), ...linesAt(d.id) });
  }
  // Extra stops (Game mode's halts): each by its own name, the town it serves under it.
  for (const d of world.economy.allDepots()) {
    if (d.role !== "town" || d.name === undefined || world.economy.stationPieces.has(d.pieceId)) continue;
    const piece = world.layout.getPiece(d.pieceId);
    if (!piece) continue;
    const town = world.landscape.towns.find((t) => t.id === d.townId);
    const { x, z } = piece.pose;
    out.push({ key: `halt:${d.id}`, kind: "halt", x: x + 108 * Math.cos(piece.pose.heading), z: z + 108 * Math.sin(piece.pose.heading), title: d.name, detail: town ? tr("A stop of {town}", { town: town.name }) : "", ...linesAt(d.id) });
  }
  return out;
}

/** A ruin's icon on the map, by what it was: its goods (stone, ore), or what it stands by. */
export const RUIN_ICON: Record<SiteRole, string> = { farm: "🌾", quarry: "🪨", mine: "⛏️", harbour: "⚓", cocoagrove: "🫘" };

/** A standing ruin the world shows: on the player's land (`around` false) or on the land around (`around` true). */
export interface RuinOnMap {
  site: MapSite;
  around: boolean;
}

/**
 * What the ruins' markers are made from: the ruins shown (by version), the land's squares (by its grid's revision: a
 * harbour's water can only change with them, by a land tool), and which of their blueprints are learned.
 */
export function ruinMarkersKey(version: number, learned: (id: string) => boolean, landRevision = 0): string {
  return `${version}|${landRevision}|` + SITE_ROLES.map((r) => (ruinLocked(r, learned) ? "1" : "0")).join("");
}

const ruinLocked = (role: SiteRole, learned: (id: string) => boolean) => {
  const bp = siteBlueprint(role);
  return !!bp && !learned(bp.id);
};

/**
 * The map view's ruin markers: one per standing ruin (on the player's land and on the land around shown), its icon by
 * role and a lock while its blueprint isn't learned. Restored and cleared ruins aren't shown (they aren't standing).
 * Tapped, one on the player's land opens its card (`ruin`). A harbour on the player's land its boats can't reach
 * (`stranded`: `harbourStranded`) isn't marked either: it can never be opened, and its card still says why when the
 * ruin itself is tapped. (The land around's harbours all reach the open sea: they're made only where they do.)
 */
export function ruinMarkers(ruins: readonly RuinOnMap[], learned: (id: string) => boolean, stranded: (site: MapSite) => boolean = () => false): MapMarker[] {
  const out: MapMarker[] = [];
  for (const { site, around } of ruins) {
    if (site.cleared || (!around && stranded(site))) continue;
    const locked = ruinLocked(site.role, learned);
    // (A site on the land around is numbered in its own plot's land: keyed by its plot too.)
    out.push({
      key: around ? `ruin-around:${site.plot.px},${site.plot.pz}:${site.id}` : `ruin:${site.id}`,
      kind: "ruin",
      x: site.centre.x,
      z: site.centre.z,
      title: say(OLD_SITES[site.role]),
      detail: "",
      icon: RUIN_ICON[site.role],
      locked,
      ...(around ? {} : { ruin: site.id }),
    });
  }
  return out;
}

/**
 * What the map view frames when it opens: every place marked on the player's land (towns, depots, industries and the
 * ruins there, each a label or a badge to tap), or the land's corners if nothing is. Not the land around's ruins
 * (they're only gone to), nor the land's bare corners: on a phone on its side the room between the bars is a strip, and
 * pulled back to show the corners too, the labels crowd so close most of them are hidden.
 */
export function mapFramePoints(markers: readonly MapMarker[], land: { x0: number; z0: number; x1: number; z1: number }): { x: number; z: number }[] {
  const out = markers.filter((m) => !m.key.startsWith("ruin-around:")).map((m) => ({ x: m.x, z: m.z }));
  if (out.length > 0) return out;
  return [
    { x: land.x0, z: land.z0 },
    { x: land.x1, z: land.z0 },
    { x: land.x1, z: land.z1 },
    { x: land.x0, z: land.z1 },
  ];
}

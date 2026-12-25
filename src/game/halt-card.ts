import { connectorRef, getPieceDef, type Layout, type PieceTypeId } from "../track";
import { CELL } from "../landscape";
import { pieceInfo } from "../ui/piece-info";
import { haltBaseName, nameHalt, squaresFrom } from "./halt-names";
import { HALT_KITS, HALT_REACH, haltChoices, isSightStop, METRO_ENTRANCE, METRO_KIT, stopTown, type World } from "./world";

/**
 * An extra stop's card (Game mode's halts, `HALT_KITS`): its own name, the town it serves or why it serves none, a
 * tap to serve the other town when two are nearly as near, and a line of help where its kind needs one.
 */
export interface HaltCardView {
  /** Its own name ("Rookhurst West"), or its kind's when it has none (it's no town's stop yet). */
  readonly title: string;
  /** Which town it serves ("Country halt · a stop of Rookhurst: …"), or that it serves none and why. */
  readonly serves: string;
  /** It serves no town (said as a warning). */
  readonly none: boolean;
  /** A line of help for its kind (a two-platform station's second road), or "". */
  readonly help: string;
  /** The other towns it could serve instead, each a chip ("Serve Dimbleby instead"). */
  readonly others: readonly { townId: number; label: string; title: string }[];
}

/** A two-platform station's second road: only of use once points join both its ends to the line. */
export const TWO_ROADS_HELP = "Its second road helps only once points join both its ends, making a passing loop";

/** Said of a halt with no track joined to it. */
export const NOT_JOINED = "Serves no town yet: it isn't joined to the track. Lay track to its ends";

/** Said of a halt with no town near (one moved away from it). */
export const TOO_FAR = `Serves no town: it's too far from any. A halt serves a town within ${Math.round(HALT_REACH / CELL)} squares`;

/** Is any of the piece's road ends joined to other track? A few map lookups. */
export function joinedToTrack(layout: Layout, pieceId: number): boolean {
  const p = layout.getPiece(pieceId);
  if (!p) return false;
  const n = getPieceDef(p.type, p.flipped).connectors.length;
  for (let i = 0; i < n; i++) if (layout.joinedConnector(connectorRef(pieceId, i)) !== -1) return true;
  return false;
}

/** Is the piece one of Game mode's extra stops (a halt kit, not a town's own station upgraded to one)? */
export function isExtraStop(world: Pick<World, "layout" | "economy">, pieceId: number): boolean {
  const p = world.layout.getPiece(pieceId);
  return !!p && HALT_KITS.has(p.type) && !world.economy.stationPieces.has(pieceId);
}

/** The card for extra stop `pieceId` (null: it isn't one). Built on a tap and after a change, never per frame. */
export function haltCard(world: Pick<World, "layout" | "economy" | "landscape">, pieceId: number): HaltCardView | null {
  if (!isExtraStop(world, pieceId)) return null;
  const p = world.layout.getPiece(pieceId)!;
  const type: PieceTypeId = p.type;
  const kind = pieceInfo(type).name;
  const d = world.economy.depotAtPiece(pieceId);
  const town = d ? world.landscape.towns.find((t) => t.id === d.townId) : undefined;
  const title = d?.name ?? kind;
  const help = type === "kit-two-platform-station" ? TWO_ROADS_HELP : "";
  const near = stopTown(world.landscape, type, p.pose);
  // The other towns nearly as near, to serve instead (a chip each): offered joined or not, so a halt can be made the
  // right town's before its track is laid.
  const others =
    d && town && near
      ? haltChoices(world.landscape, type, p.pose)
          .filter((t) => t.id !== town.id)
          .map((t) => ({ townId: t.id, label: `Serve ${t.name} instead`, title: `${t.name} is ${squaresFrom(t, p.pose)} squares away, ${town.name} ${squaresFrom(town, p.pose)}` }))
      : [];
  const none = (serves: string) => ({ title, serves: `${kind} · ${serves}`, none: true, help, others });
  if (!joinedToTrack(world.layout, pieceId)) return none(town && near && !isSightStop(type) ? `${NOT_JOINED} to make it ${town.name}'s stop` : NOT_JOINED);
  if (!near || !d || !town) return none(type === METRO_KIT ? `Serves no town: ${METRO_ENTRANCE.toLowerCase()}` : TOO_FAR);
  if (isSightStop(type)) return { title, serves: `${kind} · riders from every town get off here (${town.name} is nearest)`, none: false, help, others: [] };
  const where = type === METRO_KIT ? `a metro stop under ${town.name}` : `a stop of ${town.name}`;
  return { title, serves: `${kind} · ${where}: passengers only, goods trains run through`, none: false, help, others };
}

/**
 * The player chose on its card the town halt `pieceId` serves: one of its choices (`haltChoices`). It's kept (saved
 * with it) while that town is still one of them, and the halt is named afresh for it. False if it can't be.
 */
export function pickHaltTown(world: Pick<World, "layout" | "economy" | "landscape">, pieceId: number, townId: number): boolean {
  const p = world.layout.getPiece(pieceId);
  const d = world.economy.depotAtPiece(pieceId);
  if (!p || !d || !isExtraStop(world, pieceId) || d.townId === townId) return false;
  const town = haltChoices(world.landscape, p.type, p.pose).find((t) => t.id === townId);
  if (!town) return false;
  d.townId = townId;
  d.picked = true;
  // (Its people waiting wanted to leave from the other town's stop: they go home.)
  d.waiting = 0;
  d.wants.length = 0;
  nameHalt(world.economy, d, haltBaseName(p.type, town, p.pose));
  return true;
}

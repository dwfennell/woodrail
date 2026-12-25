import { CELL, hillsOf, SURF_ROAD, type Landscape } from "../landscape";
import { roadAt } from "./graph";
import { EDGE_E, EDGE_N, EDGE_S, EDGE_W, edgesOf } from "./pieces";

/** Half a road's board across (mm; `BOARD_HALF` in the road dressing): it runs from a square's middle out to its ports. */
const ROAD_HALF = 32;

/**
 * Is there a road under this plan point (a lane, a town's street, a road bridge over a river), its surface lower than
 * `below` (world y)? The square's middle and its arms out to the edges it has ports on. For a raised piece's end pier
 * (`openEnds`): asked as the layout changes, never per frame.
 */
export function roadUnder(land: Landscape, x: number, z: number, below: number): boolean {
  const g = land.grid;
  const i = g.cellAtWorld(x, z);
  if (i < 0) return false;
  const road = roadAt(land, i);
  if (road === 0 && g.surface[i] !== SURF_ROAD) return false;
  if (hillsOf(g).groundAt(x, z) >= below) return false;
  const dx = x - (Math.floor(x / CELL) + 0.5) * CELL;
  const dz = z - (Math.floor(z / CELL) + 0.5) * CELL;
  if (Math.abs(dx) <= ROAD_HALF && Math.abs(dz) <= ROAD_HALF) return true;
  const edges = edgesOf(road);
  if (Math.abs(dz) <= ROAD_HALF && ((dx > 0 && edges & (1 << EDGE_E)) || (dx < 0 && edges & (1 << EDGE_W)))) return true;
  return Math.abs(dx) <= ROAD_HALF && ((dz > 0 && !!(edges & (1 << EDGE_S))) || (dz < 0 && !!(edges & (1 << EDGE_N))));
}

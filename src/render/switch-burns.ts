/**
 * A switch's burned-in chevrons: the routes it sets and which way they're run, where along them the chevrons lie (clear
 * of the piece's other grooves at each size they're drawn), and their shape, geometry and material. Moved out of
 * `track-view.ts`, which draws them (and re-exports what's public here).
 */
import { BufferAttribute, BufferGeometry, Color, MeshBasicMaterial, MultiplyBlending } from "three";
import { createSample, pathLength, samplePath, wayAt, type PathDef, type PieceDef } from "../track";

/**
 * The set route's burned-in chevrons: this many along it, pointing away from the end it's set from. They lie where the
 * route has parted from the switch's other track (`switchArrowPoses`); these fractions of its length are the fallback.
 */
export const SWITCH_ARROW_AT = [0.42, 0.62, 0.82] as const;
/**
 * A chevron's size (mm) for placing it, at its own size: half its length and width; and the room kept round it (what
 * the old painted chevrons' rims took: the burns keep their places), most of which its singed edge fills.
 */
const ARROW = { half: 4.4, wide: 6, margin: 1.4 } as const;
/** The chevrons' scales further out (see `arrowScaleFor`): the bigger one is as long as the track is wide. */
export const ARROW_FAR_SCALES = [1.6, 2.6] as const;
/**
 * The wood (mm) left between neighbouring chevrons drawn bigger, singes and all: a couple of pixels where they're drawn
 * smallest on screen (QA on switch-burned-2: at about 2800 mm the gaps were 1–2 px).
 */
export const BURN_GAP = 2.4;
/** A burn's shape (mm): half its length and width, its arms' thickness square across them, and its singe's width. */
export interface BurnSize {
  half: number;
  wide: number;
  arm: number;
  singe: number;
}
/**
 * A burn's shape at each size it's drawn (`arrowScaleFor`): its own, close to; further out, bigger, but no wider than
 * the wood between the grooves (10 mm either side of the middle), singe and all. Burned across a groove, its dark arms
 * ran into the groove's dark line and the row read as a zigzag; kept between them, it's a sharp ">" the grooves frame.
 * Its arms are shallower than its row's chevrons are apart, by `BURN_GAP` of wood (`clearSpan`), so they never burn
 * over each other: at the middle size, short, to fit three in where the routes part; at the biggest, longest, its rows
 * at least 28 mm apart and its tip short of the next one's back, its arms thin enough that its notch stays open (QA on
 * switch-burned-2: at 6 mm it filled in and read as a solid "▶").
 */
export const BURN_SIZES: readonly BurnSize[] = [
  { half: ARROW.half, wide: ARROW.wide, arm: 2.4, singe: 0.8 },
  { half: 5.4, wide: 8.2, arm: 2.5, singe: 0.4 },
  { half: 10.8, wide: 8.6, arm: 5.0, singe: 0.7 },
];
/**
 * How far (mm) a chevron's middle stands from the centre line of any other track through the switch: clear of that
 * track's groove (its far edge 16 mm out) by the chevron's half-width with its margin (7.4), and a little more.
 */
export const SWITCH_ARROW_CLEAR = 24;
/**
 * Chevron burns: what each multiplies the wood under it by (the wood's own grain, light and shadow show through). Close
 * to, a scorched brown light enough that the grain reads through it (QA on switch-burned: at #4a2a14 the wood went near
 * black, its grain lost). Drawn bigger further out, the same brown: a deeper char stood off the birch better (QA on
 * switch-burned-3) but read as stark black glyphs, which the owner didn't like; their size carries them now. A pinned
 * switch's is a red brand at every size, strongly red, told apart by hue.
 */
export const SWITCH_ARROW_BURN = "#7a5340";
// (Drawn bigger further out, the same scorched brown: the near-black char, #4a2a14, read as black "^ v" glyphs from
// the usual high camera, not burns in the wood (owner, 2026-11-04: "I don't like the switch direction style at this
// zoom level").)
export const SWITCH_ARROW_BURN_FAR = SWITCH_ARROW_BURN;
export const SWITCH_ARROW_PINNED = "#ff2a0c";
export const arrowBurn = new Color(SWITCH_ARROW_BURN);
export const arrowBurnFar = new Color(SWITCH_ARROW_BURN_FAR);
export const arrowPinned = new Color(SWITCH_ARROW_PINNED);
/** How long a lever takes to swing over (and the chevrons to slide across), s. */
export const SWITCH_SWING_S = 0.12;
/** The burns lie this far (mm) above the track's top, pulled forward in depth too: in the wood, not on it. */
export const ARROW_LIFT = 0.05;

/**
 * A chevron burned into the track, pointing along +x, flat and facing up: its charred core (4 triangles), and round it
 * a singe fading out to nothing (12), as vertex colours with alpha for a multiplying blend (`burnMaterial`).
 */
/**
 * A burn's outline, pointing along +x (piece-local x, z, mm): its charred core's (outer tip, a back corner, the inner
 * edge, the other back corner) and its singe's outer edge round it, corner for corner.
 */
export function burnOutline(size: BurnSize): { core: number[][]; singe: number[][] } {
  const { half: a, wide: w, arm, singe } = size;
  // The arms' slant off the chevron's axis, and how far in along x and z their inner edges lie (the arms `arm` thick
  // square across them, their back ends cut square to the axis, as a stencilled ">").
  const slant = Math.atan2(w, 2 * a);
  const inX = arm / Math.sin(slant);
  const inZ = arm / Math.cos(slant);
  // The core's outline, in order round it: outer tip, a back corner, the inner edge, the other back corner.
  const ring = [
    [a, 0],
    [-a, w],
    [-a, w - inZ],
    [a - inX, 0],
    [-a, -w + inZ],
    [-a, -w],
  ];
  // The singe's outer edge: each corner pushed out along its mitre (capped at the sharp corners).
  const n = ring.length;
  const area = ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * p[1], 0);
  const out = ring.map((p, i) => {
    const q = ring[(i + n - 1) % n];
    const r = ring[(i + 1) % n];
    // Outward normals of the two edges meeting here.
    const side = area > 0 ? 1 : -1;
    const n1 = norm2(p[1] - q[1], q[0] - p[0], side);
    const n2 = norm2(r[1] - p[1], p[0] - r[0], side);
    const m = norm2(n1[0] + n2[0], n1[1] + n2[1], 1);
    const k = Math.min(2.2, 1 / Math.max(0.2, m[0] * n1[0] + m[1] * n1[1]));
    return [p[0] + m[0] * singe * k, p[1] + m[1] * singe * k];
  });
  return { core: ring, singe: out };
}

/**
 * How deep a burn's arms are along its axis, singe and all (from its singe's tip back to the singe in its notch), and
 * how far it reaches either side of its middle and either way along it: chevrons in a row closer than its depth would
 * burn over each other (a near-black blob, not ">>>": QA on switch-burned).
 */
export function burnExtent(size: BurnSize): { depth: number; reach: number; length: number; slant: number } {
  const { singe } = burnOutline(size);
  return {
    slant: Math.atan2(size.wide, 2 * size.half),
    depth: singe[0][0] - singe[3][0],
    reach: Math.max(...singe.map((p) => Math.abs(p[1]))),
    length: Math.max(...singe.map((p) => Math.abs(p[0]))),
  };
}

export function switchArrowGeometry(size: BurnSize = BURN_SIZES[0]): BufferGeometry {
  const { core: ring, singe: out } = burnOutline(size);
  const n = ring.length;
  const tris: [number[], number, number[], number, number[], number][] = [];
  const [tip, right, rightIn, tipIn, leftIn, left] = ring;
  for (const [p, q, r] of [
    [tip, right, rightIn],
    [tip, rightIn, tipIn],
    [tip, tipIn, leftIn],
    [tip, leftIn, left],
  ]) tris.push([p, 1, q, 1, r, 1]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([ring[i], 1, out[i], 0, out[j], 0], [ring[i], 1, out[j], 0, ring[j], 1]);
  }
  const pos: number[] = [];
  const col: number[] = [];
  for (const [p, pa, q, qa, r, ra] of tris) {
    // Wound to face up (+y): flip a triangle whose normal points down.
    const up = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0;
    const vs: [number[], number][] = up ? [[p, pa], [q, qa], [r, ra]] : [[p, pa], [r, ra], [q, qa]];
    // Full strength at the core's edge, nothing at the singe's: the burn's edge is soft, its shape still crisp.
    for (const [v, s] of vs) pos.push(v[0], 0, v[1]), col.push(1, 1, 1, s ? 1 : 0);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(pos.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
  g.setAttribute("color", new BufferAttribute(new Float32Array(col), 4));
  g.computeBoundingSphere();
  return g;
}

/** A 2D vector scaled to length 1, times `side`. */
function norm2(x: number, z: number, side: number): [number, number] {
  const l = Math.hypot(x, z) || 1;
  return [(x / l) * side, (z / l) * side];
}

/**
 * The burns' material: drawn after the wood, multiplying what's there by the instance colour (vertex alpha fading it
 * to nothing at the singe's edge), so the mark is in the wood, grain and shading and all, not a decal on it. Unlit and
 * writing no depth: the cheapest shader there is, one draw for every switch's chevrons.
 */
export function burnMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: "#ffffff",
    vertexColors: true,
    transparent: true,
    premultipliedAlpha: true,
    blending: MultiplyBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** The routes a switch can set from end `end`, in the order its state picks them, as `routeFrom` does. */
export function routesFrom(def: PieceDef, end: number): PathDef[] {
  return def.paths.filter((p) => p.from === end || p.to === end);
}

/** The routes a switch sets from its trunk (connector 0). */
export function trunkRoutes(def: PieceDef): PathDef[] {
  return routesFrom(def, 0);
}

/** The route a switch's state sets from end `end` (its trunk by default; null for a piece with no choice there). */
export function setRoute(def: PieceDef, state: number, end = 0): PathDef | null {
  const routes = routesFrom(def, end);
  return routes.length > 1 ? routes[wayAt(def, state, end, routes.length)] : null;
}

/**
 * The ends of a switch whose set route its chevrons show: its trunk; on double track (a crossover), every end with a
 * choice, so each line shows the way it's set (QA N4); a wye, each of its corners (a lever at each, #15); a slip, every
 * end with a choice (each line's way across, or onto its curve).
 */
export function arrowEnds(def: PieceDef): number[] {
  const ends = def.web || def.cornerLevers || def.slip ? def.connectors.map((_, i) => i) : [0];
  return ends.filter((e) => routesFrom(def, e).length > 1);
}

/**
 * The roads a switch's chevrons mark in a state, and from which ends trains are sent along them: each end it shows
 * (`arrowEnds`) sets one road; a road so set is also run from its other end when that end sets it too (a wye's curve
 * with both its corners' levers on it, a crossover set over) or has no choice there, the road being its only one (a
 * switch's road set from the trunk, run back from its branch end; each line of a crossover set straight). A road with
 * two ends here is run both ways. A road no lever sets isn't listed: it shows nothing (a switch's other road, though
 * trains trail along it from its branch end, isn't what the lever says).
 */
export function arrowRoads(def: PieceDef, state: number): { route: PathDef; ends: number[] }[] {
  const out: { route: PathDef; ends: number[] }[] = [];
  for (const end of arrowEnds(def)) {
    const route = setRoute(def, state, end)!;
    const had = out.find((o) => o.route === route);
    if (had) had.ends.push(end);
    else out.push({ route, ends: [end] });
  }
  for (const road of out) {
    const other = road.ends[0] === road.route.from ? road.route.to : road.route.from;
    // (A road ending in the piece, as a buffer's does, has no other end to be run from.)
    if (other !== null && !road.ends.includes(other) && routesFrom(def, other).length === 1) road.ends.push(other);
  }
  return out;
}

/**
 * Every chevron a switch shows in a state, road by road (`arrowRoads`). A road run one way, from one end: a row along
 * it, pointing away from that end (">>>"). A road run both ways: a double-headed mark, the first and last chevron of
 * the row from its first end, each pointing out toward the end it's nearer ("<  >"; the user, #15: a wye's curve set
 * at both corners showed one way only; then: "both directions on the straight too, and for the double-track
 * crossover"). Where the row lies is where the road has parted from the piece's other track (`switchArrowPoses`), so
 * the mark keeps clear of other grooves at every size, as the row does. Never two rows facing each other mid-road, like
 * trains meeting (QA on switch clarity 2).
 */
export function switchArrows(def: PieceDef, state: number, scale = 1): { x: number; z: number; heading: number }[] {
  return arrowRoads(def, state).flatMap(({ route, ends }) => {
    const row = switchArrowPoses(route, def, ends[0], scale);
    if (ends.length > 1) {
      const first = row[0];
      return [{ ...first, heading: first.heading + Math.PI }, row[row.length - 1]];
    }
    return row;
  });
}

/**
 * How big the chevrons are drawn for a camera this far off (mm): their own size close to, and up to the track's width
 * from the usual high camera (QA N1: at the default zoom a chevron was a pixel or two, whatever its colour). At each
 * size they lie where the route has parted far enough from the other track for them to clear its groove; where it never
 * does at that size (the biggest, on a short switch), at fixed fractions of the route: from up there grooves don't show.
 * `was` is the scale drawn now, for a margin either side of each step (no flip-flopping while hovering at one).
 */
export function arrowScaleFor(distance: number, was = 1): number {
  const step = (at: number, k: number) => distance > (was >= k ? at - 200 : at);
  return step(2800, ARROW_FAR_SCALES[1]) ? ARROW_FAR_SCALES[1] : step(1800, ARROW_FAR_SCALES[0]) ? ARROW_FAR_SCALES[0] : 1;
}

/**
 * Where a route's chevrons lie on its piece (piece-local x, z and heading, pointing away from end `end`), along the
 * stretch where it's parted from the piece's other track far enough for chevrons drawn `scale` times their size.
 */
export function switchArrowPoses(route: PathDef, def?: PieceDef, end = 0, scale = 1): { x: number; z: number; heading: number }[] {
  const len = pathLength(route.geom);
  const back = route.to === end && route.from !== end;
  const s = createSample();
  /** The pose `d` mm from the end along the route. */
  const at = (d: number) => {
    samplePath(route.geom, back ? len - d : d, s);
    return { x: s.x, z: s.z, heading: back ? s.heading + Math.PI : s.heading };
  };
  const span = def ? clearSpan(route, def, back, scale) : null;
  if (!span) return SWITCH_ARROW_AT.map((f) => at(len * f));
  const [a, b] = span;
  const n = SWITCH_ARROW_AT.length;
  return SWITCH_ARROW_AT.map((_, i) => at(a + ((b - a) * i) / (n - 1)));
}

/** How far (mm) short of a socket end a row of chevrons stops: past its keyhole (`PEG_NECK_LENGTH` + `PEG_HEAD_RADIUS` × 2, and a little). */
const SOCKET_END_MARGIN = 24;
const clearSpans = new WeakMap<PathDef, Map<string, [number, number] | null>>();
/** How far a route is from the piece's other tracks, every `SPAN_STEP` mm along it (each way along it): see `clearSpan`. */
const clearances = new WeakMap<PathDef, Map<boolean, Float64Array>>();
const SPAN_STEP = 2;
let clearanceWork = 0;
/** How many times a route's clearances have been worked out (`clearanceAlong`): for tests, which hold it to once a route and way. */
export const clearancesWorkedOut = (): number => clearanceWork;
/** The most clearance (mm) a row of chevrons asks for, at their biggest size (see `clearSpan`), and a little more. */
const SPAN_REACH = Math.ceil(SWITCH_ARROW_CLEAR - (ARROW.wide + ARROW.margin) + (ARROW.wide + ARROW.margin) * Math.max(...ARROW_FAR_SCALES)) + 1;

/**
 * How far (mm) a route stands from every other track through its piece at each step along it (from its `to` end if
 * `back`): worked out once for each route and way along it, whatever size its chevrons are drawn at, so a step in the
 * zoom only scans it (QA, sc3: the first step to a new size took up to 7 ms).
 */
function clearanceAlong(route: PathDef, def: PieceDef, back: boolean): Float64Array {
  let cached = clearances.get(route);
  if (!cached) clearances.set(route, (cached = new Map()));
  const had = cached.get(back);
  if (had) return had;
  clearanceWork++;
  const len = pathLength(route.geom);
  // The other tracks' points, in squares as big as the most clearance any size asks: only the 3 × 3 round a spot can
  // be near enough to matter (anything further is as good as clear, and recorded as the square's size).
  const G = SPAN_REACH;
  const squares = new Map<number, number[]>();
  const q = createSample();
  for (const p of def.paths) {
    if (p === route) continue;
    const l = pathLength(p.geom);
    for (let d = 0; d <= l; d += SPAN_STEP) {
      samplePath(p.geom, d, q);
      const key = Math.floor(q.x / G) * 4096 + Math.floor(q.z / G);
      let pts = squares.get(key);
      if (!pts) squares.set(key, (pts = []));
      pts.push(q.x, q.z);
    }
  }
  const s = createSample();
  const out = new Float64Array(Math.floor(len / SPAN_STEP) + 1);
  for (let k = 0; k < out.length; k++) {
    const d = k * SPAN_STEP;
    samplePath(route.geom, back ? len - d : d, s);
    const cx = Math.floor(s.x / G);
    const cz = Math.floor(s.z / G);
    let near = G * G;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const pts = squares.get((cx + i) * 4096 + cz + j);
        if (pts) for (let n = 0; n < pts.length; n += 2) near = Math.min(near, (pts[n] - s.x) ** 2 + (pts[n + 1] - s.z) ** 2);
      }
    out[k] = Math.sqrt(near);
  }
  cached.set(back, out);
  return out;
}

/**
 * The first stretch of a switch's route (mm from the end it's set from: its `to` end if `back`) where it's parted from
 * every other track through the piece (`SWITCH_ARROW_CLEAR` from their centre lines, or, drawn bigger, the other
 * track's groove plus the burn's own reach at that size), its chevrons kept inside it, ending short of the far end;
 * null if there's no stretch long enough. Long enough: at their own size, the chevrons a millimetre apart at least;
 * drawn bigger, at least their arms' depth apart (`burnExtent`), so they nest as a ">>>" without burning over each
 * other. Worked out once for each route and way along it (piece definitions are shared).
 */
function clearSpan(route: PathDef, def: PieceDef, back: boolean, scale = 1): [number, number] | null {
  let cached = clearSpans.get(route);
  if (!cached) clearSpans.set(route, (cached = new Map()));
  const key = `${back}|${scale}`;
  if (cached.has(key)) return cached.get(key)!;
  const STEP = SPAN_STEP;
  const far = BURN_SIZES[ARROW_FAR_SCALES.indexOf(scale as (typeof ARROW_FAR_SCALES)[number]) + 1];
  const burn = scale === 1 || !far ? null : burnExtent(far);
  // Room either way along the route for a chevron, and how far a chevron's middle must stand from another track's
  // centre line: clear of its groove (its far edge 16 mm out) by the chevron's half-width at this size, and a little.
  const ARROW_HALF = burn ? burn.length + 0.6 : (ARROW.half + ARROW.margin) * scale;
  const CLEAR = burn ? 16 + burn.reach + 0.6 : SWITCH_ARROW_CLEAR - (ARROW.wide + ARROW.margin) + (ARROW.wide + ARROW.margin) * scale;
  // (Bigger, nested: `BURN_GAP` of wood square across their arms, which is further than that along the row.)
  const needs = (burn ? burn.depth + BURN_GAP / Math.sin(burn.slant) : 2 * ARROW_HALF + 1) * (SWITCH_ARROW_AT.length - 1);
  // (Short of the far end: a little, or clear of the keyhole where that end is a socket (its neck and head reach about
  // 21 mm in), where a chevron was burned half into the hole: a crossover's line B, the far half of its "<  >".)
  const farEnd = back ? route.from : route.to;
  const END_MARGIN = farEnd !== null && def.connectors[farEnd].kind === "socket" ? SOCKET_END_MARGIN : 8;
  const len = pathLength(route.geom);
  const along = clearanceAlong(route, def, back);
  const clear = (d: number) => along[Math.round(d / STEP)] >= CLEAR;
  let from = -1;
  let span: [number, number] | null = null;
  const last = len - END_MARGIN - ARROW_HALF;
  for (let d = 0; d <= last + STEP / 2; d += STEP) {
    const ok = d <= last && clear(d);
    if (ok && from === -1) from = d;
    if ((!ok || d + STEP > last) && from !== -1) {
      const to = ok ? d : d - STEP;
      // (Their own size: measured from the stretch's start, as the row always was. Bigger: from the first one's middle.)
      if ((burn ? to - from - ARROW_HALF : to - from) >= needs) {
        span = [from + ARROW_HALF, to];
        break;
      }
      from = -1;
    }
  }
  cached.set(key, span);
  return span;
}

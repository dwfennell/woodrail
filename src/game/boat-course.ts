/**
 * The course a tug and its barges sail from dock to dock: one smooth line, worked out once per trip (`Fleet.courseOf`)
 * and read by distance (`poseOn`), so every hull turns steadily through a bend and nothing jumps at a dock.
 *
 * Water is found by its squares (`waterPath`), a staircase on any slant. The river is drawn with its staircases ironed
 * out (`smoothLoop`: src/landscape/outline.ts), so a course is ironed the same way and keeps to the middle of the river
 * as drawn. A hull faces the way the course runs over about its own length, not just under its middle. A tow follows its tug's trail: the course begins with the end of the way it came in by, and where the tug
 * leaves back the way it came, a turn beside the dock that each barge makes after it.
 */

type Point = { x: number; z: number };
type Pose = Point & { heading: number };

/** A line of points `step` mm apart (evenly, so a distance finds its place at once), `start` mm in the dock it leaves. */
export interface Course {
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  /** The way a hull faces with its middle at each point (radians, running on past ±π: never a jump). */
  readonly headings: Float64Array;
  readonly step: number;
  readonly length: number;
  readonly start: number;
}

/** About how far apart (mm) a course's points are. */
const STEP = 6;
/** The squares' size a way is ironed at (the river's outline is ironed at a square's corners). */
const SQUARE = 72;
/** How far (mm) ahead of its middle, and behind it, the course's run makes a hull's heading: about half a hull. */
const HULL_REACH = 48;
/** How far (mm) a boat runs straight along its dock, coming in and setting off: so it lies there just as straight. */
const DOCK_RUN = HULL_REACH + STEP;
/** How far apart (mm) the way in and the way out are where a tow turns round at a dock: a hull's beam and a little. */
const TURN_ACROSS = 34;
/** Over how far (mm) the way out then comes back to the middle. */
const TURN_BACK = 260;
/** How much of the way in (mm) a course keeps for the tow still on it: the longest tow and a hull. */
const TRAIL = 480;

function lengthOf(pts: readonly Point[]): number {
  let n = 0;
  for (let k = 1; k < pts.length; k++) n += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
  return n;
}

/** The same line by points evenly about `step` apart, its ends kept. */
function resample(pts: readonly Point[], step: number): Point[] {
  const total = lengthOf(pts);
  const n = Math.max(1, Math.round(total / step));
  const out: Point[] = [pts[0]];
  let k = 1;
  let gone = 0;
  for (let i = 1; i < n; i++) {
    const d = (total * i) / n;
    let len = Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    while (gone + len < d && k < pts.length - 1) {
      gone += len;
      k++;
      len = Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    }
    const f = len > 0 ? (d - gone) / len : 0;
    out.push({ x: pts[k - 1].x + (pts[k].x - pts[k - 1].x) * f, z: pts[k - 1].z + (pts[k].z - pts[k - 1].z) * f });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Iron a line of squares as the river's outline is (`smoothLoop`), the two points at each end held. */
function iron(pts: readonly Point[]): Point[] {
  let out = pts.slice();
  for (let k = 0; k < 16; k++) {
    const f = k % 2 === 0 ? 0.5 : -0.53;
    const p = out;
    out = p.map((q, i) => (i < 2 || i > p.length - 3 ? q : { x: q.x + f * ((p[i - 1].x + p[i + 1].x) / 2 - q.x), z: q.z + f * ((p[i - 1].z + p[i + 1].z) / 2 - q.z) }));
  }
  for (let pass = 0; pass < 4; pass++) {
    const next = [out[0]];
    for (let k = 0; k < out.length - 1; k++) {
      const a = out[k];
      const b = out[k + 1];
      if (k > 0) next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      if (k < out.length - 2) next.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** The way along a dock's line (either end first) that goes more nearly from `a` toward `b`. */
function along(heading: number, a: Point, b: Point): Point {
  const x = Math.cos(heading);
  const z = Math.sin(heading);
  return x * (b.x - a.x) + z * (b.z - a.z) < 0 ? { x: -x, z: -z } : { x, z };
}

/**
 * The smooth way between two docks: `squares` (the water squares' middles between them) ironed, setting off and coming
 * in along each dock's own line, so a boat lies along its jetty or quay.
 */
export function legBetween(from: Pose, squares: readonly Point[], to: Pose): Point[] {
  /** Squares far enough from both docks to steer by. */
  const mid = squares.filter((p) => Math.hypot(p.x - from.x, p.z - from.z) > SQUARE * 1.5 && Math.hypot(p.x - to.x, p.z - to.z) > SQUARE * 1.5);
  const out = along(from.heading, from, mid[0] ?? to);
  const back = along(to.heading, mid[mid.length - 1] ?? from, to);
  const gap = Math.hypot(to.x - from.x, to.z - from.z);
  const run = Math.min(DOCK_RUN, gap / 3);
  const a = { x: from.x + out.x * run, z: from.z + out.z * run };
  const b = { x: to.x - back.x * run, z: to.z - back.z * run };
  const line = resample([a, ...mid, b], SQUARE);
  return iron([from, ...line, to]);
}

/** The direction (unit) a line sets off in, or (`end`) comes in by. */
function facing(pts: readonly Point[], end = false): Point {
  const a = end ? pts[pts.length - 2] : pts[0];
  const b = end ? pts[pts.length - 1] : pts[1];
  const n = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / n, z: (b.z - a.z) / n };
}

/** The last `d` mm of a line. */
function tail(pts: readonly Point[], d: number): Point[] {
  let left = d;
  let k = pts.length - 1;
  while (k > 0 && left > 0) {
    left -= Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    k--;
  }
  return pts.slice(k);
}

/** The course of a trip out along `leg`, by a tow that came in along `came` (null: nowhere). `wet`: is a point on water? */
export function courseFrom(came: readonly Point[] | null, leg: readonly Point[], wet: (x: number, z: number) => boolean): Course {
  const before = came ? tail(came, TRAIL) : [];
  const start = came ? lengthOf(before) : 0;
  let pts: Point[];
  const off = facing(leg);
  const inward = came ? facing(came, true) : off;
  if (!came || off.x * inward.x + off.z * inward.z > 0) pts = [...before, ...leg];
  else {
    // Back the way it came: on along the dock, round, and out beside the tow, on whichever side has the water.
    const dock = leg[0];
    let side = { x: -inward.z, z: inward.x };
    const room = (s: Point) => {
      let n = 0;
      for (const l of [-60, 0, 60]) for (const w of [24, 40, 56]) if (wet(dock.x + inward.x * l + s.x * w, dock.z + inward.z * l + s.z * w)) n++;
      return n;
    };
    const other = { x: -side.x, z: -side.z };
    if (room(other) > room(side)) side = other;
    const r = TURN_ACROSS / 2;
    const cx = dock.x + inward.x * DOCK_RUN + side.x * r;
    const cz = dock.z + inward.z * DOCK_RUN + side.z * r;
    const turn: Point[] = [];
    for (let k = 0; k <= 12; k++) {
      const u = (Math.PI * k) / 12;
      turn.push({ x: cx - side.x * r * Math.cos(u) + inward.x * r * Math.sin(u), z: cz - side.z * r * Math.cos(u) + inward.z * r * Math.sin(u) });
    }
    // The way out, moved across and easing back to its own line (all of it by the next dock).
    const fine = resample(leg, STEP);
    const back = Math.min(TURN_BACK, lengthOf(leg) * 0.6);
    /** Which side of the way out the tow is on: to the way's left or right. */
    const hand = off.x * side.z - off.z * side.x > 0 ? 1 : -1;
    const shifted = fine.map((p, k) => {
      const u = Math.min(1, (k * STEP) / back);
      const w = TURN_ACROSS * (1 - u * u * (3 - 2 * u)) * hand;
      if (w === 0) return p;
      const h = facing([fine[Math.max(0, k - 1)], fine[Math.min(fine.length - 1, k + 1)]]);
      return { x: p.x - h.z * w, z: p.z + h.x * w };
    });
    pts = [...before, ...turn, ...shifted];
  }
  const even = resample(pts, STEP);
  const length = lengthOf(pts);
  return {
    xs: Float64Array.from(even, (p) => p.x),
    zs: Float64Array.from(even, (p) => p.z),
    headings: headingsOf(even),
    step: length / (even.length - 1),
    length,
    start,
  };
}

/** The way a hull faces at each point of a line: the line's own turn, averaged over `HULL_REACH` ahead and behind. */
function headingsOf(pts: readonly Point[]): Float64Array {
  const n = pts.length - 1;
  /** Each step's direction, unwound. */
  const dir = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const h = Math.atan2(pts[k + 1].z - pts[k].z, pts[k + 1].x - pts[k].x);
    dir[k] = k === 0 ? h : dir[k - 1] + Math.atan2(Math.sin(h - dir[k - 1]), Math.cos(h - dir[k - 1]));
  }
  const reach = Math.round(HULL_REACH / STEP);
  return Float64Array.from(pts, (_, k) => {
    let sum = 0;
    // (Past either end it runs straight on.)
    for (let j = k - reach; j < k + reach; j++) sum += dir[Math.max(0, Math.min(n - 1, j))];
    return sum / (2 * reach);
  });
}

/** Where a hull lies with its middle `d` mm along a course (off either end, straight on). */
export function poseOn(c: Course, d: number): Pose {
  const last = c.xs.length - 2;
  const at = d / c.step;
  const k = Math.max(0, Math.min(last, Math.floor(at)));
  const f = at - k;
  const g = Math.max(0, Math.min(1, f));
  return {
    x: c.xs[k] + (c.xs[k + 1] - c.xs[k]) * f,
    z: c.zs[k] + (c.zs[k + 1] - c.zs[k]) * f,
    heading: c.headings[k] + (c.headings[k + 1] - c.headings[k]) * g,
  };
}

/** Seconds a boat takes to get going, and to slow to its dock. */
const EASE_SECONDS = 3;

/** How far through its trip (0–1) a boat is, `t` seconds into its `total`: getting going, steady, slowing to the dock. */
export function tripDone(t: number, total: number): number {
  if (t >= total) return 1;
  const e = Math.min(EASE_SECONDS, total / 3);
  const cruise = 1 / (total - e);
  if (t < e) return (cruise * t * t) / (2 * e);
  if (t > total - e) return 1 - (cruise * (total - t) * (total - t)) / (2 * e);
  return cruise * (t - e / 2);
}

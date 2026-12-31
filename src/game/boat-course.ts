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

/** Iron a line of squares as the river's outline is (`smoothLoop`), the first `first` points and the last `last` held. */
function iron(pts: readonly Point[], first = 2, last = 2): Point[] {
  let out = pts.slice();
  for (let k = 0; k < 16; k++) {
    const f = k % 2 === 0 ? 0.5 : -0.53;
    const p = out;
    out = p.map((q, i) => (i < first || i >= p.length - last ? q : { x: q.x + f * ((p[i - 1].x + p[i + 1].x) / 2 - q.x), z: q.z + f * ((p[i - 1].z + p[i + 1].z) / 2 - q.z) }));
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

/** A leg shorter than this (mm) goes nowhere: two docks with one mooring, or a route's last stop and its first the same. */
const NOWHERE = 24;

/** Does a leg go anywhere (is it long enough to sail)? */
export const goesSomewhere = (leg: readonly Point[]): boolean => lengthOf(leg) >= NOWHERE;

/** The line a tow on a course lies on, back from its dock: the one it leaves, or (`end`) the one it comes to. */
export function trailOf(c: Course, end: boolean): Point[] {
  const last = end ? c.xs.length - 1 : Math.round(c.start / c.step);
  const out: Point[] = [];
  for (let k = Math.max(0, last - Math.ceil(TRAIL / c.step)); k <= last; k++) out.push({ x: c.xs[k], z: c.zs[k] });
  return out;
}

/** Is a course's dock (the one it leaves, or, `end`, the one it comes to) the one at `p`? */
export function docksAt(c: Course, end: boolean, p: Point): boolean {
  const k = end ? c.xs.length - 1 : Math.round(c.start / c.step);
  return Math.hypot(c.xs[k] - p.x, c.zs[k] - p.z) < NOWHERE;
}

/**
 * The course of a trip out along `leg`, by a tow lying back along `came` (null: nowhere known). `wet`: is a point on
 * water? A leg that goes nowhere leaves the tow where it lies; null if there's nowhere to lie either.
 */
export function courseFrom(came: readonly Point[] | null, leg: readonly Point[], wet: (x: number, z: number) => boolean): Course | null {
  const before = came && goesSomewhere(came) ? tail(came, TRAIL) : null;
  if (!goesSomewhere(leg)) return before && courseOver(before, lengthOf(before), HULL_REACH);
  const start = before ? lengthOf(before) : 0;
  let pts: Point[];
  const off = facing(leg);
  const inward = before ? facing(before, true) : off;
  if (!before) pts = [...leg];
  else if (off.x * inward.x + off.z * inward.z > 0) pts = [...before, ...leg];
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
  return courseOver(pts, start, HULL_REACH);
}

/** A course over a line, a hull reaching `reach` mm either side of its middle. */
function courseOver(pts: readonly Point[], start: number, reach: number): Course {
  const even = resample(pts, STEP);
  const length = lengthOf(pts);
  return {
    xs: Float64Array.from(even, (p) => p.x),
    zs: Float64Array.from(even, (p) => p.z),
    headings: headingsOf(even, reach),
    step: length / (even.length - 1),
    length,
    start,
  };
}

/** The way a hull faces at each point of a line: the line's own turn, averaged over `mm` ahead and behind. */
function headingsOf(pts: readonly Point[], mm: number): Float64Array {
  const n = pts.length - 1;
  /** Each step's direction, unwound. */
  const dir = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const h = Math.atan2(pts[k + 1].z - pts[k].z, pts[k + 1].x - pts[k].x);
    dir[k] = k === 0 ? h : dir[k - 1] + Math.atan2(Math.sin(h - dir[k - 1]), Math.cos(h - dir[k - 1]));
  }
  const reach = Math.max(1, Math.round(mm / STEP));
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

/** Boats looked this far ahead and behind before hulls had lengths (mm): the least a hull reaches. */
const LEAST_REACH = 30;
/** The least way (mm) a boat takes to swing off its berth's line. */
const LEAST_SWING = 120;
/** From a berth to past the quay's far end and a hull's half length more (mm). */
const PAST_QUAY = 260;

/**
 * The course of a boat calling at a harbour (a ship, a rowing boat: `len` long) over its way by the squares, from its
 * berth (`leaving`) or to it. Beside its quay (the way's straight run there, a hull's length) it lies along it till
 * it's clear, then swings onto its way over a length more: a long hull turning sooner sweeps the quay with its stern.
 */
export function harbourCourse(way: readonly Point[], len: number, leaving: boolean): Course {
  // (Worked from the berth out, and turned about for one coming in.)
  const out = leaving ? [...way] : [...way].reverse();
  const quay = Math.hypot(out[1].x - out[0].x, out[1].z - out[0].z);
  const alongside = quay >= len * 0.9 && out.length > 2;
  let line: Point[];
  if (alongside) {
    const run = resample(out.slice(0, 2), quay / 3);
    line = iron([...run, ...resample(out.slice(1), SQUARE).slice(1)], 3, 2);
  } else line = iron(resample(out, SQUARE));
  if (!leaving) line.reverse();
  const c = courseOver(line, 0, Math.max(LEAST_REACH, len * 0.4));
  if (!alongside) return c;
  const n = c.headings.length - 1;
  const lies = Math.atan2(line[1].z - line[0].z, line[1].x - line[0].x);
  const end = Math.atan2(line[line.length - 1].z - line[line.length - 2].z, line[line.length - 1].x - line[line.length - 2].x);
  // (The berth's line, unwound as the headings are.)
  const at = leaving ? 0 : n;
  const raw = leaving ? lies : end;
  const berth = raw + Math.round((c.headings[at] - raw) / (2 * Math.PI)) * 2 * Math.PI;
  // (Where the way doubles back past the quay, it goes by stern first, as one backing out does, and turns once it's by:
  // turned on the way's bend, a long hull swept the quay.)
  const swing = Math.max(LEAST_SWING, len);
  /** How nearly the way runs along the berth's line `d` mm from it: 1 ahead, −1 back past it. */
  const runs = (d: number) => {
    const k = Math.min(n, Math.round(d / c.step));
    return Math.cos(c.headings[leaving ? k : n - k] - berth);
  };
  let hold = quay;
  // (As far as it runs straight back: a river's next bend it takes bow first.)
  if (runs(quay + swing) < -0.5) for (hold = quay + swing; hold < 2 * quay + PAST_QUAY && runs(hold) < -0.8; ) hold += STEP;
  for (let k = 0; k <= n; k++) {
    const u = Math.max(0, Math.min(1, ((leaving ? k : n - k) * c.step - hold) / swing));
    if (u < 1) c.headings[k] = berth + (c.headings[k] - berth) * u * u * (3 - 2 * u);
  }
  return c;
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

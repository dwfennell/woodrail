import { normalizeAngle } from "./math";
import { SMALL_CURVE_RADIUS, WIDE_CURVE_RADIUS } from "./constants";
import type { DrawEnd } from "./draw-candidates";
import { SIGMA_SHORT } from "./draw-flat";

/**
 * Drawing track (see `draw-path.ts`): the stroke a line follows, as the finger draws it, and how near a piece's end
 * lies to it: its points and length, its heading and curvature along it, the nearest point on it, whether it runs
 * straight (`flatStroke`), and what an end costs off it. `DrawLine` builds on it.
 */

/** Scoring: how far off the stroke (mm), and off its heading (radians), count as one unit of cost. */
const SIGMA_D = 18;
const SIGMA_H = 0.3;
/** Scoring: this far off the stroke (mm), and off its heading (radians), costs nothing (a hand's wobble). */
const DEAD_D = 5;
const DEAD_H = 0.1;
/** The stroke's heading is taken across this much of it (mm) either side, or at least this much near its ends. */
const HEADING_HALF = 60;
const HEADING_MIN = 30;
/** Overshooting the stroke's end when finishing: this many mm costs one unit. */
const SIGMA_OVER = 40;
/**
 * A curve's radius against the stroke's (see `radiusCost`): this far off (a log ratio, about 10%) costs nothing, and
 * each this much more costs one unit, so the curve a radius step off (the curve on a wide arc, or the wide curve on
 * the curve's arc, about 0.4) costs about 4.
 */
const DEAD_R = 0.1;
const SIGMA_R = 0.15;
/** The stroke bending less than this (curvature, 1/mm) over a curve's stretch is a straight run: its radius isn't asked. */
const FLAT_CURVATURE = 1 / (2 * WIDE_CURVE_RADIUS);
/**
 * A straight stroke (see `DrawLine.flatStroke`): no point of it further than this (mm), or this share of its length, off
 * its chord, over at least `FLAT_SPAN` mm. It's looked at from where the straight run began, or `FLAT_BACK` mm behind
 * where the line has got to on it, up to its end, but over no more than `FLAT_WINDOW` mm.
 */
const FLAT_DEV = 16;
const FLAT_SAG = 0.03;
const FLAT_SPAN = 200;
const FLAT_BACK = 60;
const FLAT_WINDOW = 700;

/** The stroke a line follows (see `DrawLine`): its points, and how pieces' ends are scored against it. */
export abstract class DrawStroke {
  /** Stroke points (mm) and the distance along the stroke to each. */
  protected xs: number[] = [];
  protected zs: number[] = [];
  protected ss: number[] = [];
  /** How far along the stroke the line's end has got. */
  protected progress = 0;
  /** Set by `headingAt`: where along the stroke the heading it gave is true. */
  protected headingTrueAt = 0;
  /** Where along the stroke the straight run the line is on began (see `flatStroke`), or null. */
  protected runFrom: number | null = null;
  /** `tailHeading` as it was when the stroke had `tailAt` points (-1: not yet worked out). */
  protected tailAt = -1;
  protected tail = 0;
  /** The straight stroke's chord (set by `flatStroke`): a point on it and the way it runs. */
  protected readonly chord = { x: 0, z: 0, ux: 1, uz: 0 };

  constructor(readonly start: DrawEnd) {}

  /** Where the stroke has got to: the finger's last point in it. */
  get tip(): { x: number; z: number } {
    const n = this.xs.length - 1;
    return { x: this.xs[n], z: this.zs[n] };
  }

  /** The stroke's length so far (mm). */
  get strokeLength(): number {
    return this.ss[this.ss.length - 1];
  }

  protected push(x: number, z: number): void {
    this.tailAt = -1;
    const n = this.xs.length;
    this.ss.push(n === 0 ? 0 : this.ss[n - 1] + Math.hypot(x - this.xs[n - 1], z - this.zs[n - 1]));
    this.xs.push(x);
    this.zs.push(z);
  }

  /**
   * Is the stroke ahead of the line's end straight (QA N1)? Its chord goes in `chord`. Straight: from where the run
   * began (or a little behind where the line has got to on the stroke) to its end, its first and last quarters' means
   * are well apart, and no point strays far off the line that fits its points best (least squares, so a hand's wobble
   * averages out).
   */
  protected flatStroke(): boolean {
    const len = this.strokeLength;
    const s0 = Math.max(0, len - FLAT_WINDOW, Math.min(this.runFrom ?? Infinity, this.progress - FLAT_BACK));
    const span = len - s0;
    let flat = span >= FLAT_SPAN;
    if (flat) {
      this.meanPoint(s0, s0 + span / 4, 0);
      this.meanPoint(len - span / 4, len, 2);
      const cx = MEAN[2] - MEAN[0];
      const cz = MEAN[3] - MEAN[1];
      const cl = Math.hypot(cx, cz);
      if (cl < span / 2) flat = false;
      else {
        const c = this.chord;
        // The line that fits the points best (least squares: through their mean, along their spread's main axis), run
        // the stroke's way. (A hand's wobble tilts it less than it does the chord between two stretches' means.)
        let n = 0;
        let mx = 0;
        let mz = 0;
        for (let i = this.xs.length - 1; i >= 0 && this.ss[i] >= s0; i--, n++) {
          mx += this.xs[i];
          mz += this.zs[i];
        }
        mx /= n;
        mz /= n;
        let sxx = 0;
        let sxz = 0;
        let szz = 0;
        for (let i = this.xs.length - 1; i >= 0 && this.ss[i] >= s0; i--) {
          const dx = this.xs[i] - mx;
          const dz = this.zs[i] - mz;
          sxx += dx * dx;
          sxz += dx * dz;
          szz += dz * dz;
        }
        const axis = 0.5 * Math.atan2(2 * sxz, sxx - szz);
        const way = Math.cos(axis) * cx + Math.sin(axis) * cz < 0 ? -1 : 1;
        c.x = mx;
        c.z = mz;
        c.ux = way * Math.cos(axis);
        c.uz = way * Math.sin(axis);
        const reach = Math.max(FLAT_DEV, FLAT_SAG * span);
        for (let i = this.xs.length - 1; i >= 0 && this.ss[i] >= s0 && flat; i--) if (Math.abs((this.zs[i] - c.z) * c.ux - (this.xs[i] - c.x) * c.uz) > reach) flat = false;
      }
    }
    if (!flat) this.runFrom = null;
    else this.runFrom ??= Math.max(0, this.progress - FLAT_BACK);
    return flat;
  }

  /** The mean of the stroke's points from s0 to s1 (or the point at s0, if there are none), into MEAN[k] and MEAN[k + 1]. */
  private meanPoint(s0: number, s1: number, k: number): void {
    let lo = 0;
    let hi = this.ss.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ss[mid] < s0) lo = mid + 1;
      else hi = mid;
    }
    let x = 0;
    let z = 0;
    let n = 0;
    for (let i = lo; i < this.ss.length && this.ss[i] <= s1; i++, n++) {
      x += this.xs[i];
      z += this.zs[i];
    }
    if (n > 0) {
      MEAN[k] = x / n;
      MEAN[k + 1] = z / n;
    } else {
      const p = this.pointAt(s0);
      MEAN[k] = p.x;
      MEAN[k + 1] = p.z;
    }
  }

  /**
   * A curve (signed radius `bend`) against how tightly the stroke bends over the stretch it covers (s0 to s1, up to the
   * stroke's end). The stroke's curvature is measured over each half of the stretch (how far it turns along it), and the
   * tighter half counts: a curve starting early, on the straight before a bend, is held to the bend's radius, not to the
   * average of the straight and the bend (which a wider curve would fit, its ends on the stroke all the same). The
   * curvature is taken within the curves there are: tighter than the tight curve (a corner) asks for the tight curve,
   * gentler than the wide one for the wide one.
   */
  protected radiusCost(bend: number, s0: number, s1: number): number {
    if (bend === 0) return 0;
    s1 = Math.min(s1, this.strokeLength);
    if (s1 - s0 < 20) return 0;
    const sign = bend > 0 ? 1 : -1;
    const h0 = this.headingAt(s0);
    const at0 = this.headingTrueAt;
    const hm = this.headingAt((s0 + s1) / 2);
    const atm = this.headingTrueAt;
    const h1 = this.headingAt(s1);
    const at1 = this.headingTrueAt;
    const k1 = atm - at0 > 5 ? (sign * normalizeAngle(hm - h0)) / (atm - at0) : 0;
    const k2 = at1 - atm > 5 ? (sign * normalizeAngle(h1 - hm)) / (at1 - atm) : 0;
    const k = Math.max(k1, k2);
    if (k < FLAT_CURVATURE) return 0;
    const ratio = Math.min(1 / SMALL_CURVE_RADIUS, Math.max(1 / WIDE_CURVE_RADIUS, k)) * Math.abs(bend);
    const err = Math.max(0, Math.abs(Math.log(ratio)) - DEAD_R);
    return (err / SIGMA_R) ** 2;
  }

  /** Finishing: what it costs to end the line at `e`, short of the stroke's end. */
  protected stopCost(e: DrawEnd): number {
    const n = this.xs.length - 1;
    const dh = Math.max(0, Math.abs(normalizeAngle(e.heading - this.headingAt(this.strokeLength))) - DEAD_H);
    return (Math.hypot(this.xs[n] - e.x, this.zs[n] - e.z) / SIGMA_SHORT) ** 2 + (dh / SIGMA_H) ** 2;
  }

  /**
   * How far an end lies from the stroke, and off its heading there, searching the stroke from `from` up to a little
   * past one piece's length. Past the stroke's end it carries on straight (the way the finger was going); finishing,
   * that overshoot costs.
   */
  protected endCost(e: { x: number; z: number; heading: number }, from: number, length: number, finishing: boolean): { cost: number; s: number; h: number; back: boolean } {
    const near = this.nearest(e.x, e.z, from - 10, from + length * 1.6 + 40);
    const hs = this.headingAt(near.s);
    const dh = normalizeAngle(e.heading - hs);
    // A few mm, or a few degrees, off is as good as on: a hand doesn't draw truer than that.
    const d = Math.max(0, near.d - DEAD_D);
    const h = Math.max(0, Math.abs(dh) - DEAD_H);
    let cost = (d / SIGMA_D) ** 2 + (h / SIGMA_H) ** 2;
    const over = near.s - this.strokeLength;
    if (finishing && over > 0) cost += (over / SIGMA_OVER) ** 2;
    return { cost, s: near.s, h: hs, back: near.s < from + length * 0.3 };
  }

  /** Nearest point on the stroke between distances s0 and s1 (extended straight past its end): distance and where. */
  protected nearest(x: number, z: number, s0: number, s1: number): { d: number; s: number } {
    const n = this.xs.length;
    let bestD = Infinity;
    let bestS = 0;
    // Start at the first segment reaching s0 (binary search: the stroke may be long).
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ss[mid + 1] !== undefined && this.ss[mid + 1] < s0) lo = mid + 1;
      else hi = mid;
    }
    // (Squared distances, the root taken once: this is most of what scoring a piece costs.)
    const xs = this.xs;
    const zs = this.zs;
    const ss = this.ss;
    let bestD2 = Infinity;
    for (let i = Math.max(0, lo); i < n - 1 && ss[i] <= s1; i++) {
      const ax = xs[i];
      const az = zs[i];
      const sx = xs[i + 1] - ax;
      const sz = zs[i + 1] - az;
      const l2 = sx * sx + sz * sz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / l2)) : 0;
      const dx = ax + sx * t - x;
      const dz = az + sz * t - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = ss[i] + (ss[i + 1] - ss[i]) * t;
      }
    }
    bestD = Math.sqrt(bestD2);
    // Past the end: carry the stroke on straight, the way the finger was going over its last few centimetres.
    const h = this.tailHeading();
    const ex = this.xs[n - 1];
    const ez = this.zs[n - 1];
    const along = (x - ex) * Math.cos(h) + (z - ez) * Math.sin(h);
    if (along > 0) {
      const d = Math.abs(-(x - ex) * Math.sin(h) + (z - ez) * Math.cos(h));
      if (d < bestD) {
        bestD = d;
        bestS = this.strokeLength + along;
      }
    }
    return { d: bestD, s: bestS };
  }

  /** The way the finger was going at the end of the stroke: across its last few centimetres (past a hand's wobble). */
  protected tailHeading(): number {
    // (Asked for every piece scored: worked out once for each length of the stroke.)
    if (this.tailAt === this.ss.length) return this.tail;
    this.tailAt = this.ss.length;
    return (this.tail = this.tailHeadingOf());
  }

  private tailHeadingOf(): number {
    const len = this.strokeLength;
    const a = this.pointAt(Math.max(0, len - HEADING_HALF));
    const n = this.xs.length - 1;
    if (Math.hypot(this.xs[n] - a.x, this.zs[n] - a.z) < 4) return this.headingAt(len);
    return Math.atan2(this.zs[n] - a.z, this.xs[n] - a.x);
  }

  /**
   * The stroke's heading at distance s: smoothed over a few centimetres either side. Where along the stroke that heading
   * is true of a circle goes in `headingTrueAt`: near the stroke's ends the window is lopsided, and its chord runs the
   * way a circle does halfway along it, not at s.
   */
  protected headingAt(s: number): number {
    const len = this.strokeLength;
    this.headingTrueAt = s;
    if (len < 1) return this.start.heading;
    // Across a long stretch either side, so a hand's wobble averages out: the same either side where it can (on a
    // circle, that chord runs the way the circle does at s). Near the stroke's ends, one side reaches up to twice as far
    // as the other has room to (and a few centimetres at least), which lags a curve no more than a short window would.
    const c = Math.max(0, Math.min(len, s));
    const back = Math.min(c, HEADING_HALF, Math.max(HEADING_MIN, 2 * (len - c)));
    const on = Math.min(len - c, HEADING_HALF, Math.max(HEADING_MIN, 2 * c));
    this.headingTrueAt = c + (on - back) / 2;
    const a = this.pointAt(c - back);
    const b = this.pointAt(c + on);
    if (Math.hypot(b.x - a.x, b.z - a.z) < 4) return this.start.heading;
    return Math.atan2(b.z - a.z, b.x - a.x);
  }

  protected pointAt(s: number): { x: number; z: number } {
    const n = this.xs.length;
    if (s <= 0) return { x: this.xs[0], z: this.zs[0] };
    let lo = 0;
    let hi = n - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (this.ss[mid] <= s) lo = mid;
      else hi = mid;
    }
    const span = this.ss[hi] - this.ss[lo];
    const t = span > 0 ? Math.min(1, (s - this.ss[lo]) / span) : 0;
    return { x: this.xs[lo] + (this.xs[hi] - this.xs[lo]) * t, z: this.zs[lo] + (this.zs[hi] - this.zs[lo]) * t };
  }
}

/**
 * A piece turning (radians) more or less than the stroke does along it: a steady curve is followed by curves of its
 * radius, not by a tighter one making up for a straight run on too far (whose ends can sit on the stroke all the same).
 */
export function turnCost(piece: number, stroke: number): number {
  const d = Math.max(0, Math.abs(normalizeAngle(piece - stroke)) - DEAD_H);
  return (d / SIGMA_H) ** 2;
}

const MEAN = [0, 0, 0, 0];

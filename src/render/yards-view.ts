import { Group, Mesh, type Object3D } from "three";
import type { YardBuild } from "../economy";
import { berthOf, isYard, LAUNCH_SECONDS, progressOf, SAIL_OFF_SECONDS, sailOffWay } from "../game/yards";
import type { Waters } from "../game/boats";
import type { Pose } from "../track";
import { AMBIENT_MIN_PX, type AmbientEye } from "./ambient";
import { FLOAT_Y } from "./boats-view";
import { modelKey, type PropLibrary } from "./props/library";

/** A yard's hull on its ways, by stage (half built: keel and ribs; then planked), and what slides into the water. */
const STAGES: Record<YardBuild, [string, string, string]> = {
  tug: ["water-tug-frame", "water-tug-planked", "water-river-tug"],
  barge: ["water-tug-frame", "water-tug-planked", "water-barge"],
  ship: ["water-ship-frame", "water-ship-planked", "water-cargo-ship"],
  ferry: ["water-ship-frame", "water-ship-planked", "water-train-ferry"],
};
/** The ways' top (the yards' quay, mm): where a hull being built stands. */
const WAYS_TOP = 12;
/** A cargo ship's length (mm), for the ambient rule; and room round it (and its shadow) when asking if it's in view. */
const SHIP_SIZE = 260;
const SHIP_REACH = 260;
/** Of its sail off, the share it takes to turn from broadside (as it slid off the ways) to its way out. */
const TURN_SHARE = 0.25;

interface Shown {
  key: string;
  /** The yard's pose it was placed for (another object once moved). */
  pose: Pose | undefined;
  root: Group;
}

interface Launch {
  depotId: number;
  root: Group;
  start: number;
  /** A cargo ship sails off out to sea after its slide (`SAIL_OFF_SECONDS`); a tug, barge or ferry is gone at once. */
  sails: boolean;
  /** Sailing off: its way out, distances along it, and when it set out (game seconds). */
  way?: { x: number; z: number }[];
  along?: number[];
  sailStart?: number;
  /** The heading it slid off the ways at (radians, the yard's line). */
  heading?: number;
  /** Was it in view and big enough at the last frame (so its leaving the view is drawn too)? */
  seen?: boolean;
}

/** What the yards' moving hulls asked for this frame: a slide (a flourish: full rate), a ship sailing off in view (ambient), or nothing. */
export type YardsMotion = "sliding" | "sailing" | null;

/**
 * The yards (src/game/yards.ts): a hull standing on each building yard's ways, its stage by the goods gone into it (a
 * keel and ribs, then planked), placed only when that changes; and a finished hull sliding sideways down into the
 * water for `LAUNCH_SECONDS` (a flourish: frames only while it slides). A cargo ship then turns and sails off out to
 * sea over `SAIL_OFF_SECONDS` (ambient motion: frames only while it's in view and big enough to see, `AmbientEye`),
 * off to call at the harbours, and is gone. Nothing at all while no yard builds.
 */
export class YardsView {
  readonly group = new Group();
  private readonly shown = new Map<number, Shown>();
  private readonly launches: Launch[] = [];
  private readonly models = new Map<string, Promise<Object3D | null>>();
  /** Game seconds at the last `update` (launches are timed by the game's clock). */
  private now = 0;
  /** A ship sailed off unseen since the shadows were last drawn for it (its old shadow may be on the map). */
  shadowsStale = false;

  constructor(
    private readonly library: PropLibrary,
    private readonly invalidate: () => void,
  ) {
    this.group.name = "yards";
  }

  clear(): void {
    this.shown.clear();
    this.launches.length = 0;
    this.group.clear();
  }

  /**
   * A hull just finished at a yard: it slides down into the water. A cargo ship then sails off out to sea, unless
   * `sails` is false (a harbour's boats take it on from where its slide ends: `BoatsView.arrive`'s `after`).
   */
  launch(depotId: number, build: YardBuild, sails = true, now = this.now): void {
    const root = new Group();
    this.group.add(root);
    const l: Launch = { depotId, root, start: now, sails: sails && build === "ship" };
    this.launches.push(l);
    void this.model(STAGES[build][2]).then((m) => {
      if (m) root.add(m.clone());
      this.invalidate();
    });
  }

  private onWays(root: Group, world: Waters, id: number): void {
    const at = berthOf(world, id);
    if (!at) return;
    root.position.set(at.x, WAYS_TOP, at.z);
    root.rotation.y = -at.heading;
  }

  /**
   * Each frame: hulls on the ways (placed only when their stage or yard changes), launches sliding, and launched ships
   * sailing off (by `eye`, the ambient rule: one out of view or too small to see moves on unseen).
   */
  update(world: Waters, eye: AmbientEye | null = null, now = this.now): YardsMotion {
    // (Game time: paused, a launch holds still and asks for no frames; at 2× or 3× it keeps pace.)
    const moved = now !== this.now;
    this.now = now;
    const orders = world.economy.yardOrders;
    if (orders.size === 0 && this.shown.size === 0 && this.launches.length === 0) return null;
    for (const [id, s] of this.shown) {
      if (orders.has(id)) continue;
      this.group.remove(s.root);
      this.shown.delete(id);
      this.invalidate();
    }
    for (const [id, o] of orders) {
      const d = world.economy.depot(id);
      if (!isYard(d)) continue;
      const stage = progressOf(o) < 0.5 ? 0 : 1;
      const key = `${o.build}|${stage}`;
      let s = this.shown.get(id);
      // The yard moved (each move of a piece gives it a new pose): the hull goes with it, its model kept, so it's never
      // gone for a frame.
      const pose = world.layout.getPiece(d.pieceId)?.pose;
      if (s && s.key === key) {
        if (pose && s.pose !== pose) {
          s.pose = pose;
          this.onWays(s.root, world, id);
          this.invalidate();
        }
        continue;
      }
      if (s) this.group.remove(s.root);
      s = { key, pose, root: new Group() };
      this.shown.set(id, s);
      this.group.add(s.root);
      this.onWays(s.root, world, id);
      const root = s.root;
      void this.model(STAGES[o.build][stage]).then((m) => {
        if (m && this.shown.get(id)?.root === root) root.add(m.clone());
        this.invalidate();
      });
    }
    let sliding = false;
    let sailing = false;
    for (let i = this.launches.length - 1; i >= 0; i--) {
      const l = this.launches[i];
      if (l.way && l.along && l.sailStart !== undefined) {
        const u = Math.min(1, (now - l.sailStart) / SAIL_OFF_SECONDS);
        // Getting going (eased in), and turning from broadside to its way out over the first part.
        this.place(l, u * u, Math.min(1, u / TURN_SHARE));
        const p = l.root.position;
        const seen = !eye || eye.sees(p.x, p.y, p.z, SHIP_SIZE, AMBIENT_MIN_PX.boat, SHIP_REACH);
        if (seen || l.seen) sailing = true;
        else this.shadowsStale = true;
        l.seen = seen;
        if (u >= 1) {
          this.group.remove(l.root);
          this.launches.splice(i, 1);
          this.invalidate();
        }
        continue;
      }
      const at = berthOf(world, l.depotId);
      const u = Math.min(1, (now - l.start) / LAUNCH_SECONDS);
      if (at && u >= 1 && l.sails) {
        // Off the ways and afloat: it sails off out to sea (to call at the harbours).
        const way = sailOffWay(world, l.depotId);
        if (way && way.length >= 2) {
          const along = [0];
          for (let k = 1; k < way.length; k++) along.push(along[k - 1] + Math.hypot(way[k].x - way[k - 1].x, way[k].z - way[k - 1].z));
          l.way = way;
          l.along = along;
          l.sailStart = now;
          l.heading = at.heading;
          l.seen = true;
          this.place(l, 0, 0);
          sliding = true;
          continue;
        }
      }
      if (!at || u >= 1) {
        this.group.remove(l.root);
        this.launches.splice(i, 1);
        this.invalidate();
        continue;
      }
      // Slowly off the ways, then faster into the water, settling as it floats.
      const f = u * u;
      l.root.position.set(at.x + (at.out.x - at.x) * f, WAYS_TOP * (1 - f) + FLOAT_Y * f, at.z + (at.out.z - at.z) * f);
      l.root.rotation.set(0, -at.heading, 0);
      sliding = true;
    }
    if (!moved) return null;
    return sliding ? "sliding" : sailing ? "sailing" : null;
  }

  /** How many launched ships are sailing off out to sea now (for tests). */
  get sailingOff(): number {
    let n = 0;
    for (const l of this.launches) if (l.way) n++;
    return n;
  }

  /** Put a ship sailing off `d` (0–1) of the way along its way, turned `turn` (0–1) from broadside to the way it goes. */
  private place(l: Launch, d: number, turn: number): void {
    const way = l.way!;
    const along = l.along!;
    const dist = d * (along[along.length - 1] || 1);
    let k = 0;
    while (k < way.length - 2 && along[k + 1] < dist) k++;
    const a = way[k];
    const b = way[k + 1];
    const f = (dist - along[k]) / Math.max(1e-6, along[k + 1] - along[k]);
    l.root.position.set(a.x + (b.x - a.x) * f, FLOAT_Y, a.z + (b.z - a.z) * f);
    const from = l.heading ?? 0;
    const to = Math.atan2(b.z - a.z, b.x - a.x);
    // The shorter way round (a hull that slid off sideways turns a quarter, either way).
    let dh = to - from;
    dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI;
    const e = turn * turn * (3 - 2 * turn);
    l.root.rotation.set(0, -(from + dh * e), 0);
  }

  private model(asset: string): Promise<Object3D | null> {
    let p = this.models.get(asset);
    if (!p) {
      p = this.library
        .load(modelKey(asset))
        .then((model) => {
          if (!model) return null;
          const g = new Group();
          for (const part of model.parts) {
            const m = new Mesh(part.geometry, part.material);
            m.userData.sharedGeometry = true;
            m.castShadow = true;
            g.add(m);
          }
          return g as Object3D;
        })
        .catch(() => null);
      this.models.set(asset, p);
    }
    return p;
  }
}

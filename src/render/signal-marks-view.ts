/**
 * Signal marks on joints (docs/superpowers/specs/2026-10-31-signals.md §4, §5): a post on the driver's right of each
 * mark, its head red or green as the sim shows it. Drawn instanced (one draw for the posts, one for the heads), worked
 * out again only when the marks, the track or an aspect changed (`sync` returns true then: the caller redraws). And the
 * block tint shown while a signal is held or its card is open: one mesh, built when its joint changes.
 */
import { BoxGeometry, ExtrudeGeometry, Shape, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Object3D, Vector3, type Camera, type Material } from "three";
import { createSample, getPieceDef, pathLength, pieceOfRef, samplePath, type Layout, type PieceTypeId, type Signal } from "../track";
import { POST_BACK, POST_SIDE, standAt, type Block, type MarkStand } from "../game/signal-place";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { kitModelKey } from "./props/library";
import type { Materials } from "./materials";
import { SEMAPHORE_CLEAR } from "./kit-motions";
import { nonIndexed } from "./non-indexed";


/** What the view reads of the sim: each mark's aspect (true: clear). */
export interface MarkAspects {
  markClear(id: number): boolean;
  readonly signalsVersion: number;
}

/** A model's style as drawn: a mark's own, or a gantry over two marks side by side on double track (decision 7). */
type Look = "plain" | "semaphore" | "colour-light" | "gantry";

/** The signal piece's length: a model is drawn in its piece's frame, its far end (x = this) on the mark's joint. */
const PIECE_LENGTH = 144;
/** The toy colour light: where its post stands in the piece's frame (the driver's right: `standAt`'s), and how tall it is. */
const TOY_SIDE = POST_SIDE;
const TOY_BACK = POST_BACK;
/**
 * Toy scale, a level crossing's height (the user: signals "kind of overwhelm the ui", a forest of tall black posts on a
 * busy map): 40 mm, below an engine's chimney, where it was 54 with a head half as big again.
 */
const TOY_HEIGHT = 40;
/** Its head: deep (along the track), tall and wide; its lamps' radius and heights. */
const HEAD_D = 6;
const HEAD_H = 16;
const HEAD_W = 9;
const LENS_R = 2.9;
const RED_Y = TOY_HEIGHT - 4.5;
const GREEN_Y = TOY_HEIGHT - 11.5;
/** The head's colour: a dark stained wood, as the toys' (it was near black, which read as a hole in the felt). */
export const SIGNAL_HEAD = "#5e4636";
/** The lenses lean back this far (rad) toward the sky, so a camera above sees into them (signals audit U1). */
const LENS_TILT = Math.PI / 6;
/**
 * The chevron on the ground by the post's foot, on its far side from the track, pointing the way the signal guards, lit
 * with its aspect (signals audit U2: a pair was two dark boxes, and which faced which way couldn't be told). Its
 * length and width, how far its tip is past the post along the track, and how far out from the post (mm): out from
 * the track, not before the post along it, where on a curve it went under the track. Part of the lit lamp's geometry.
 */
const CHEVRON_L = 12;
const CHEVRON_W = 11;
const CHEVRON_TIP = 6;
const CHEVRON_OUT = 10;

/** A flat arrowhead pointing +x (a filled wedge, notched at its back: a V read as a tick), its tip at x = 0, lying on the ground. */
function chevron(): BufferGeometry {
  const sh = new Shape();
  sh.moveTo(0, 0);
  sh.lineTo(-CHEVRON_L, CHEVRON_W / 2);
  sh.lineTo(-CHEVRON_L * 0.7, 0);
  sh.lineTo(-CHEVRON_L, -CHEVRON_W / 2);
  sh.closePath();
  // (Shape in x/y, laid flat: y becomes z, extruded 1 mm up.)
  return new ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, 1.2, 0);
}
/** The lit lamps: unlit by the sun, so they glow (one shader for both, as the block tint's). */
const LIT_RED = new MeshBasicMaterial({ color: "#ff3a24" });
const LIT_GREEN = new MeshBasicMaterial({ color: "#3dff6e" });
/** A mirror across the track's centre line (the model's z): a post on the left. */
const MIRROR_Z = new Matrix4().makeScale(1, 1, -1);
/** How long an arm takes to glide between red and clear (s). */
export const ARM_GLIDE_S = 0.3;
/** Roads of double track a gantry spans: this far apart (mm), side by side. */
const ROADS = 72;

/** One part of a look: its geometry and material, its frame in the model, and whether it's a moving arm or a lens. */
interface Part {
  geometry: BufferGeometry;
  material: Material;
  /** The part's frame in the model's (an arm's pivot, unrotated). */
  frame: Matrix4;
  role: "fixed" | "arm" | "red" | "green";
  /** A gantry's lens: which road's head (0 or 1, in the model's frame). */
  head?: number;
  /** For an arm: its rotation about x at red and at clear. */
  red?: number;
  clear?: number;
  shadow: boolean;
  /**
   * The part is its own mirror image across its frame's z = 0 (a toy light's foot, post, head and lenses): a mark drawn
   * mirrored (on the left) draws it mirrored back about its own middle, which is the same shape, by the plain batch.
   */
  symmetric?: boolean;
}

/** A part drawn instanced for every mark (or gantry) of its look: one draw however many there are. */
interface Batch {
  part: Part;
  mesh: InstancedMesh;
  /** Instances (marks' indices into `MarkShown`) this frame: for a lens, those lit that colour. */
  n: number;
}

interface MarkShown {
  id: number;
  look: Look;
  /** The model's frame in the world (for a gantry, its road 0's mark's); mirrored across the track for a post on the left. */
  world: Matrix4;
  /** Its post on the left of the track (`standAt`: no room on the right): drawn mirrored, by the mirrored batches. */
  mirrored: boolean;
  /** The road this mark's head is over (a gantry's: 0 or 1), its arm's angle now, and gliding from/to. */
  road: number;
  clear: boolean;
  held: boolean;
  angle: number;
  from: number;
  to: number;
  t: number;
  /** Where its post's top (a gantry's: its head) is, for picking. */
  top: Vector3;
  /** A gantry's other mark (its drawing is the first's), or −1. */
  partner: number;
}

/** The library the kit models come from (the semaphore's, the colour light's and the gantry's). */
export interface MarkModels {
  model(key: string): { parts: readonly { geometry: BufferGeometry; material: Material }[] } | null | undefined;
  load(key: string): Promise<unknown>;
  moversOf(type: PieceTypeId): Group | undefined;
}

const KIT_OF: Record<Exclude<Look, "plain">, PieceTypeId> = { semaphore: "kit-semaphore-signal", "colour-light": "kit-colour-light-signal", gantry: "kit-signal-gantry" };

/**
 * The Signal's tray picture: the toy colour light (it reads as a signal at a glance, not as track: the user's "signals
 * look like tracks when placing"), turned to face the camera, both lamps lit, an arrow on the track the way it guards;
 * the Signal's (a pair, one each way) an arrow back as well, `oneWay` (the One way's) the one.
 */
export function signalThumbnail(mats: Materials, oneWay = false): Group {
  // (Painted, not lit: a lamp's own green, bright enough to read on the map, is neon on the tray's maple.)
  const green = mats.lacquer("#2f8b3f");
  const light = () => {
    const l = new Group();
    for (const p of toyLight(mats)) {
      if (p.role === "fixed" && p.material !== mats.naturalWood && p.shadow === false) continue;
      const mesh = new Mesh(p.geometry, p.role === "green" ? green : p.material);
      mesh.applyMatrix4(new Matrix4().makeTranslation(-(PIECE_LENGTH - TOY_BACK), 0, -TOY_SIDE).multiply(p.frame));
      l.add(mesh);
    }
    return l;
  };
  const g = new Group();
  g.add(light());
  // (Big arrows on the track's centre line, flat, in the lamp's painted green: the one way it guards, past the post; a
  // pair's both ways, the same light with an arrow back too. The same light on both tiles: the arrows are the difference.)
  const arrow = (x: number, back: boolean) => {
    const a = new Mesh(chevron().scale(2.2, 1, 2.2), green);
    a.position.set(x, 0, -TOY_SIDE);
    if (back) a.rotation.y = Math.PI;
    g.add(a);
  };
  arrow(TOY_BACK + 26, false);
  if (!oneWay) arrow(TOY_BACK - 30, true);
  g.rotation.y = 2.3;
  return g;
}

/**
 * The toy colour light (the user: signals "should be green and red lights"): a wooden foot, a cream post and a dark
 * head beside the track, its red lamp over its green, both lenses facing the trains it guards. The unlit lamps are dim
 * glass (fixed); the lit one a bright lens just in front of its own (drawn only for the aspect shown, as a kit colour
 * light's: a change only rewrites the instances).
 */
function toyLight(mats: Materials): Part[] {
  const at = new Matrix4().makeTranslation(PIECE_LENGTH - TOY_BACK, 0, TOY_SIDE);
  const fixed = (geometry: BufferGeometry, material: Material, shadow = true): Part => ({ geometry, material, frame: at, role: "fixed", shadow, symmetric: true });
  const lit = (geometry: BufferGeometry, material: Material, role: "red" | "green"): Part => ({ geometry, material, frame: at, role, shadow: false });
  // (A lens: a short disc, its face toward −x, where trains come from, leaning back toward the sky.)
  const lens = (r: number, y: number, x: number) => new CylinderGeometry(r, r, 1.6, 16).rotateZ(Math.PI / 2).rotateZ(-LENS_TILT).translate(x, y, 0);
  // (A lit lamp: its lens and the chevron by the foot, one geometry, one draw. Only the front lights: no lamp on top of
  // the head; the user, of the dome the audit's U1 had put there: "the lights on top we can get rid of... just the
  // front-facing lights are fine".)
  const lamp = (y: number) => {
    const arrow = chevron().translate(CHEVRON_TIP, 0, CHEVRON_OUT);
    const g = mergeGeometries([nonIndexed(lens(LENS_R + 0.3, y, headX - 1.2)), nonIndexed(arrow)]);
    if (!g) throw new Error("signal lamp: geometries don't merge");
    return g;
  };
  const headX = -HEAD_D / 2;
  return [
    fixed(new CylinderGeometry(4, 4.6, 2.5, 16).translate(0, 1.25, 0), mats.naturalWood),
    fixed(new CylinderGeometry(1.3, 1.5, TOY_HEIGHT - HEAD_H, 10).translate(0, (TOY_HEIGHT - HEAD_H) / 2, 0), mats.lacquer("#f6f1e6")),
    fixed(new BoxGeometry(HEAD_D, HEAD_H, HEAD_W).translate(0, TOY_HEIGHT - HEAD_H / 2, 0), mats.lacquer(SIGNAL_HEAD)),
    fixed(lens(LENS_R, RED_Y, headX - 0.4), mats.lacquer("#5b1d16"), false),
    fixed(lens(LENS_R, GREEN_Y, headX - 0.4), mats.lacquer("#1b4424"), false),
    lit(lamp(RED_Y), LIT_RED, "red"),
    lit(lamp(GREEN_Y), LIT_GREEN, "green"),
  ];
}

export class SignalMarksView {
  readonly group = new Group();
  /** Each look's parts, once its model is loaded (plain's at once). */
  private readonly parts = new Map<Look, Part[]>();
  private readonly batches = new Map<Part, Batch>();
  /** The same parts for marks drawn mirrored (a post on the left): their own meshes, mirrored, so faces wind right. */
  private readonly mirroredBatches = new Map<Part, Batch>();
  private shown: MarkShown[] = [];
  private byId = new Map<number, MarkShown>();
  private key = "";
  /** Marks not drawn (picked up, in the hand: a signal and its set partner). */
  hidden: readonly number[] = [];
  /** Loads asked for (a look's model is fetched once). */
  private readonly asked = new Set<Look>();

  constructor(
    private layout: Layout,
    private readonly sim: MarkAspects,
    private readonly mats: Materials,
    private readonly models: MarkModels | null = null,
  ) {
    this.parts.set("plain", this.toyParts());
  }

  /** The toy colour light's parts (`toyLight`). */
  private toyParts(): Part[] {
    return toyLight(this.mats);
  }

  /** A kit look's parts from the library (its model bare of moving parts, and those), or null till it's loaded. */
  private kitParts(look: Exclude<Look, "plain">): Part[] | null {
    if (!this.models) return null;
    const type = KIT_OF[look];
    const bare = this.models.model(kitModelKey(type, true));
    const movers = this.models.moversOf(type);
    if (!bare || !movers) {
      if (!this.asked.has(look)) {
        this.asked.add(look);
        this.models.load(kitModelKey(type)).then(
          () => {
            this.key = "";
            this.onLoaded?.();
          },
          () => {},
        );
      }
      return null;
    }
    const out: Part[] = bare.parts.map((p) => ({ geometry: p.geometry, material: p.material, frame: new Matrix4(), role: "fixed", shadow: true }));
    movers.updateMatrixWorld(true);
    const rootInv = movers.matrixWorld.clone().invert();
    movers.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const part = mesh.parent!;
      const name = part.name;
      // (The part's frame in the model, unrotated: its holder's, and its own place.)
      const frame = new Matrix4().multiplyMatrices(rootInv, part.parent!.matrixWorld).multiply(new Matrix4().makeTranslation(part.position.x, part.position.y, part.position.z));
      const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (name === "arm") out.push({ geometry: mesh.geometry, material, frame, role: "arm", red: 0, clear: SEMAPHORE_CLEAR, shadow: false });
      else if (name === "red" || name === "green") out.push({ geometry: mesh.geometry, material, frame, role: name, shadow: false });
      else if (/^[rg][01]$/.test(name)) out.push({ geometry: mesh.geometry, material, frame, role: name[0] === "r" ? "red" : "green", head: Number(name[1]), shadow: false });
    });
    return out;
  }

  /** Called when a look's model has loaded (the caller redraws). */
  onLoaded: (() => void) | null = null;

  /**
   * A key of the ground posts stand on (the map's squares, the props), set by the game: a change stands each mark again
   * (`standAt`: a hill raised beside one, a barn put down, takes its post to the other side).
   */
  groundKey: (() => string) | null = null;

  setLayout(layout: Layout): void {
    this.layout = layout;
    this.key = "";
  }

  /** The batch drawing a part (made the first time a mark of its look is drawn), mirrored or not. */
  private batch(part: Part, need: number, mirrored = false): Batch {
    const batches = mirrored ? this.mirroredBatches : this.batches;
    let b = batches.get(part);
    if (!b || b.mesh.instanceMatrix.count < need) {
      if (b) {
        this.group.remove(b.mesh);
        b.mesh.dispose();
      }
      const mesh = new InstancedMesh(part.geometry, part.material, Math.max(8, need * 2));
      mesh.castShadow = part.shadow;
      mesh.receiveShadow = part.role === "fixed";
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.userData = { kind: "signal-mark", sharedGeometry: true };
      // (Mirrored across z: three turns its faces' winding for a mesh whose matrix mirrors; each instance's matrix is
      // mirrored back first (`draw`), so the two together put the mirror image where the instance says.)
      if (mirrored) mesh.scale.z = -1;
      this.group.add(mesh);
      b = { part, mesh, n: 0 };
      batches.set(part, b);
    }
    return b;
  }

  /** `sync`'s marks, their stands and their pairs, and the key they were worked out for (all but the aspects). */
  private standKey = "";
  private stands: { marks: Signal[]; poses: Map<number, MarkStand>; partner: Map<number, number> } | null = null;

  /** The marks shown, where each stands, and which pair up side by side (`sync`). */
  private standsOf(L: Layout): { marks: Signal[]; poses: Map<number, MarkStand>; partner: Map<number, number> } {
    const marks = [...L.signals()].filter((m) => !this.hidden.includes(m.id) && !L.isLifted(pieceOfRef(m.at)));
    const poses = new Map<number, MarkStand>();
    for (const m of marks) {
      const j = standAt(L, m.at);
      if (j) poses.set(m.id, j);
    }
    // Side by side on double track, the same way: a gantry over the two (decision 7).
    const partner = new Map<number, number>();
    for (const a of marks)
      for (const b of marks) {
        if (a.id >= b.id || partner.has(a.id) || partner.has(b.id)) continue;
        const pa = poses.get(a.id);
        const pb = poses.get(b.id);
        if (!pa || !pb || Math.abs(Math.sin((pa.heading - pb.heading) / 2)) > 0.02) continue;
        const dx = pb.x - pa.x;
        const dz = pb.z - pa.z;
        const along = dx * Math.cos(pa.heading) + dz * Math.sin(pa.heading);
        const across = -dx * Math.sin(pa.heading) + dz * Math.cos(pa.heading);
        if (Math.abs(along) < 12 && Math.abs(Math.abs(across) - ROADS) < 8 && Math.abs(pa.y - pb.y) < 4) {
          partner.set(a.id, b.id);
          partner.set(b.id, a.id);
        }
      }
    return { marks, poses, partner };
  }

  /**
   * Bring the drawing up to date; true if anything changed (redraw). Cheap when nothing did: one string compare. Marks,
   * track and aspects worked out again only on a change; an aspect change starts its arm's glide (`animate`).
   */
  sync(): boolean {
    const L = this.layout;
    const standKey = `${L.signalsVersion}:${L.revision}:${this.hidden.join(",")}:${L.signalCount}:${this.groundKey?.() ?? ""}`;
    const key = `${standKey}:${this.sim.signalsVersion}`;
    if (key === this.key) return false;
    this.key = key;
    // (What changed, for the game: the marks themselves (where they stand, their look), or only aspects (arms and lamps,
    // which cast no shadow: the marks that changed, `changedTops`).)
    this.changedLayout = this.standKey !== standKey || this.stands === null;
    this.changedTops.length = 0;
    const was = this.byId;
    this.shown = [];
    this.byId = new Map();
    // Where the marks stand, and which pair up: worked out again only when the track, the marks or the ground changed,
    // not on an aspect alone (`standAt` looks for room beside the line among the track, the props and the yards: a
    // late map's 2 s in 20 at 4× CPU, every time a signal changed aspect as its trains ran).
    if (standKey !== this.standKey) {
      this.standKey = standKey;
      this.stands = this.standsOf(L);
    }
    const { marks, poses, partner } = this.stands!;
    let count = 0;
    for (const m of marks) {
      const j = poses.get(m.id);
      if (!j) continue;
      count++;
      const other = partner.get(m.id) ?? -1;
      let look: Look = other !== -1 ? "gantry" : m.style;
      let road = 0;
      if (look === "gantry") {
        // (Road 0 is the one on the left of the way they guard, road 1 a double track to its right.)
        const o = poses.get(other)!;
        road = -(o.x - j.x) * Math.sin(j.heading) + (o.z - j.z) * Math.cos(j.heading) > 0 ? 0 : 1;
      }
      if (look !== "plain" && !this.parts.has(look)) {
        const parts = this.kitParts(look);
        if (parts) this.parts.set(look, parts);
        // (Not loaded yet: drawn plain till it is.)
        else look = "plain";
      }
      if (look === "plain" && other !== -1) road = 0;
      const world = new Matrix4().makeRotationY(-j.heading).setPosition(j.x, j.y, j.z).multiply(new Matrix4().makeTranslation(-PIECE_LENGTH, 0, -road * ROADS));
      // (A post with no room on the driver's right stands on the left: the model mirrored across the track, `standAt`'s.)
      const mirrored = look !== "gantry" && j.side === -1;
      if (mirrored) world.multiply(MIRROR_Z);
      const clear = !m.held && this.sim.markClear(m.id);
      const prior = was.get(m.id);
      const arm = this.parts.get(look)!.find((p) => p.role === "arm");
      const target = arm ? (clear ? arm.clear! : arm.red!) : 0;
      const top = this.topIn(look, world, road);
      const s: MarkShown = { id: m.id, look, world, mirrored, road, clear, held: m.held, angle: target, from: target, to: target, t: 1, top, partner: look === "gantry" ? other : -1 };
      if (!prior || prior.look !== look || prior.mirrored !== mirrored || prior.road !== road || prior.partner !== s.partner || !prior.world.equals(world)) this.changedLayout = true;
      else if (prior.clear !== clear || prior.held !== m.held) this.changedTops.push(top);
      // (Its aspect changed while drawn the same: its arm glides there from where it was.)
      if (prior && prior.look === look && prior.to !== target) {
        s.angle = prior.angle;
        s.from = prior.angle;
        s.t = 0;
      }
      this.shown.push(s);
      this.byId.set(m.id, s);
    }
    // (A mark gone: its drawing went with it.)
    if (count !== was.size) this.changedLayout = true;
    this.draw();
    return true;
  }

  /**
   * What the last `sync` that changed anything changed: the marks themselves (where they stand, their look: their posts
   * cast shadows), else only aspects, of the marks whose post tops are in `changedTops` (arms and lamps: no shadow).
   */
  changedLayout = true;
  readonly changedTops: Vector3[] = [];

  /** Where a look's post top (a gantry's head over `road`) stands, in the world. */
  private topIn(look: Look, world: Matrix4, road: number): Vector3 {
    const local = look === "plain" ? new Vector3(PIECE_LENGTH - TOY_BACK, TOY_HEIGHT, TOY_SIDE) : look === "gantry" ? new Vector3(PIECE_LENGTH - 20, 90, road * ROADS) : new Vector3(PIECE_LENGTH - 20, 100, look === "semaphore" ? 36 : 30);
    return local.applyMatrix4(world);
  }

  /** Write every batch's instances: fixed parts once a mark (a gantry once for its two), arms at their angles, lit lenses. */
  private draw(): void {
    for (const b of this.allBatches()) b.n = 0;
    const m4 = new Matrix4();
    const rot = new Matrix4();
    const count = new Map<Look, number>();
    for (const s of this.shown) count.set(s.look, (count.get(s.look) ?? 0) + 1);
    for (const s of this.shown) {
      // (A gantry is drawn once, by the mark over road 0; its other mark adds its own head's lens.)
      const parts = this.parts.get(s.look)!;
      const owner = s.look !== "gantry" || s.road === 0 || !this.byId.has(s.partner);
      for (const part of parts) {
        if (part.role === "fixed" && !owner) continue;
        if (part.role === "arm") {
          rot.makeRotationX(s.angle);
          m4.multiplyMatrices(s.world, part.frame).multiply(rot);
        } else if (part.role === "red" || part.role === "green") {
          // (A lens: the lit one only; a gantry's, its own head's: head 1 over road 0, head 0 over road 1.)
          const lit = s.clear ? "green" : "red";
          if (part.role !== lit) continue;
          if (part.head !== undefined && part.head !== 1 - s.road) continue;
          m4.multiplyMatrices(s.look === "gantry" && !owner ? this.byId.get(s.partner)!.world : s.world, part.frame);
        } else m4.multiplyMatrices(s.world, part.frame);
        // (Mirrored, a part that's its own mirror image is mirrored again about its middle: unmirrored, the plain batch.)
        const flip = s.mirrored && !part.symmetric;
        if (s.mirrored && part.symmetric) m4.multiply(MIRROR_Z);
        const b = this.batch(part, count.get(s.look)!, flip);
        if (flip) m4.premultiply(MIRROR_Z);
        b.mesh.setMatrixAt(b.n++, m4);
      }
    }
    for (const b of this.allBatches()) {
      b.mesh.count = b.n;
      b.mesh.visible = b.n > 0;
      b.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Arms gliding to a new aspect (`ARM_GLIDE_S`): moved on by `dt` seconds. True while any is still on its way (the
   * caller draws a frame); nothing to do (false) once all are at rest. Arms cast no shadow, so a glide never redraws them.
   */
  animate(dt: number, seen?: (top: Vector3) => boolean): boolean {
    let moving = false;
    // (With `seen`: true only while an arm it sees is gliding. One out of sight glides on unseen, asking for no frame.)
    let shown = !seen;
    for (const s of this.shown) {
      if (s.t >= 1) continue;
      s.t = Math.min(1, s.t + dt / ARM_GLIDE_S);
      const e = s.t * s.t * (3 - 2 * s.t);
      s.angle = s.from + (s.to - s.from) * e;
      moving = true;
      if (!shown && seen!(s.top)) shown = true;
    }
    if (moving) this.draw();
    return moving && shown;
  }

  /** Is any arm still gliding? */
  get gliding(): boolean {
    return this.shown.some((s) => s.t < 1);
  }

  /** Draws in use (the performance readout, and the e2e: a few however many signals). */
  get drawCalls(): number {
    let n = 0;
    for (const b of this.allBatches()) if (b.n > 0) n++;
    return n;
  }

  private *allBatches(): Iterable<Batch> {
    yield* this.batches.values();
    yield* this.mirroredBatches.values();
  }

  /** The mark nearest a screen point (CSS px) within `slack` px of its post (top to foot), or −1. */
  pick(x: number, y: number, camera: Camera, width: number, height: number, slack: number): number {
    return this.pickNear(x, y, camera, width, height, slack).id;
  }

  /**
   * The drawn mark whose post (its foot to its top, as seen on screen) is nearest a screen point, within `slack` px, and
   * how far (`d`); `id` −1 for none. From the list of drawn marks the view keeps (built again only when marks change):
   * two projections a mark, no raycast.
   */
  pickNear(x: number, y: number, camera: Camera, width: number, height: number, slack: number): { id: number; d: number } {
    let best = -1;
    let bestD = slack;
    const v = pickScratch;
    for (const s of this.shown) {
      v.set(s.top.x, s.top.y, s.top.z).project(camera);
      if (v.z > 1) continue;
      const tx = (v.x * 0.5 + 0.5) * width;
      const ty = (-v.y * 0.5 + 0.5) * height;
      v.set(s.top.x, s.top.y - TOY_HEIGHT, s.top.z).project(camera);
      const fx = (v.x * 0.5 + 0.5) * width;
      const fy = (-v.y * 0.5 + 0.5) * height;
      // (Nearest point of the post's line on screen, foot to top.)
      const dx = tx - fx;
      const dy = ty - fy;
      const len2 = dx * dx + dy * dy;
      const u = len2 > 0 ? Math.max(0, Math.min(1, ((x - fx) * dx + (y - fy) * dy) / len2)) : 0;
      const d = Math.hypot(fx + u * dx - x, fy + u * dy - y);
      if (d < bestD) {
        bestD = d;
        best = s.id;
      }
    }
    return { id: best, d: bestD };
  }

  /** Where a drawn mark's post top (a gantry's: its head) is (world), for tests and cards; null if it isn't drawn. */
  topOf(id: number): { x: number; y: number; z: number } | null {
    const s = this.byId.get(id);
    return s ? { x: s.top.x, y: s.top.y, z: s.top.z } : null;
  }

  /** How a drawn mark is drawn, for tests: its look, its arm's angle, and whether it's shown clear. */
  shownOf(id: number): { look: Look; angle: number; clear: boolean; mirrored: boolean } | null {
    const s = this.byId.get(id);
    return s ? { look: s.look, angle: s.angle, clear: s.clear, mirrored: s.mirrored } : null;
  }

  dispose(): void {
    for (const b of this.allBatches()) b.mesh.dispose();
    this.batches.clear();
    this.mirroredBatches.clear();
  }
}

/**
 * A mark in the hand: the toy colour light itself (its parts, as drawn: so it stands just where the placed one will),
 * its green lamp lit, and an arrow on the track the way it guards. Its frame is the joint's (`placeGhost`).
 */
export function markGhost(mats: Materials): Group {
  const g = new Group();
  const model = new Group();
  model.name = "model";
  for (const p of toyLight(mats)) {
    if (p.role === "red") continue;
    const mesh = new Mesh(p.geometry, p.material);
    mesh.applyMatrix4(new Matrix4().makeTranslation(-PIECE_LENGTH, 0, 0).multiply(p.frame));
    model.add(mesh);
  }
  g.add(model);
  // (The arrow lies on the track, pointing the way trains it guards go: local +x, set by `placeGhost`.)
  const arrow = new Mesh(new ConeGeometry(9, 22, 3).rotateZ(-Math.PI / 2), new MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9, depthTest: false }));
  arrow.name = "arrow";
  arrow.renderOrder = 3;
  // (Over the track's centre, a little before the post.)
  arrow.position.set(-TOY_BACK - 12, 6, 0);
  g.add(arrow);
  return g;
}

/**
 * A signal set in the hand (the user: "the preview when moving and placing should always include both"): two marks'
 * ghosts, the second for the partner on the joint's other end (`placeSetGhost`).
 */
export function markSetGhost(mats: Materials): Group {
  const g = new Group();
  const a = markGhost(mats);
  a.name = "post0";
  const b = markGhost(mats);
  b.name = "post1";
  g.add(a, b);
  return g;
}

/**
 * Stand a set's ghost on a joint: its first post at joint end `at`, the second (when `both`) at the joint's other end,
 * facing the other way. False if `at` is no joint end.
 */
export function placeSetGhost(ghost: Object3D, layout: Layout, at: number, both: boolean, arrowScale = 1): boolean {
  const [a, b] = [ghost.getObjectByName("post0"), ghost.getObjectByName("post1")];
  if (!a || !b || !placeGhost(a, layout, at, arrowScale)) return false;
  const other = both ? layout.joinedConnector(at) : -1;
  b.visible = other !== -1 && placeGhost(b, layout, other, arrowScale);
  return true;
}

/**
 * Stand a mark's ghost at a joint end as the mark would stand there (`standAt`: its post on the driver's right, or the
 * left when the right has no room; mirrored as the drawn one is), the arrow on the track. False if `at` is no joint.
 */
export function placeGhost(ghost: Object3D, layout: Layout, at: number, arrowScale = 1): boolean {
  const p = standAt(layout, at);
  if (!p) return false;
  ghost.position.set(p.x, p.y, p.z);
  ghost.rotation.set(0, -p.heading, 0);
  const model = ghost.getObjectByName("model");
  if (model) model.scale.z = p.side;
  // (The arrow kept big enough to read zoomed out (`arrowScale`, from the hand): which way a one-way signal will face.)
  const arrow = ghost.getObjectByName("arrow");
  if (arrow) {
    arrow.scale.setScalar(arrowScale);
    arrow.position.set(-TOY_BACK - 12 * arrowScale, 6, 0);
  }
  return true;
}

const tintSample = createSample();
const pickScratch = new Vector3();
const AHEAD = new Color("#3fcf5a");
const BEHIND = new Color("#4a8ff0");

/**
 * The tint over a signal's blocks: the one it guards green, the one it ends blue (signals spec §4). One mesh, its
 * geometry built when `show` is given another joint (or the track changed), dropped by `hide`.
 */
export class BlockTint {
  readonly mesh: Mesh;
  private key = "";

  constructor() {
    this.mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false, side: DoubleSide }));
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.userData = { kind: "block-tint" };
  }

  /** Show the tint for these blocks, `key` naming them (the same key: nothing rebuilt). */
  show(layout: Layout, key: string, of: () => { ahead: Block; behind: Block }): void {
    this.mesh.visible = true;
    if (key === this.key) return;
    this.key = key;
    const blocks = of();
    const pos: number[] = [];
    const col: number[] = [];
    const strip = (block: Block, c: Color) => {
      for (const [id, bits] of block) {
        const p = layout.getPiece(id);
        if (!p || layout.isLifted(id)) continue;
        const def = getPieceDef(p.type, p.flipped);
        const ch = Math.cos(p.pose.heading);
        const sh = Math.sin(p.pose.heading);
        def.paths.forEach((path, i) => {
          if (((bits >> i) & 1) === 0) return;
          const len = pathLength(path.geom);
          const n = Math.max(2, Math.ceil(len / 12));
          let prev: number[] | null = null;
          for (let k = 0; k <= n; k++) {
            samplePath(path.geom, (len * k) / n, tintSample);
            // (Across the track: ±16 mm either side of the centre line.)
            const nx = -Math.sin(tintSample.heading) * 16;
            const nz = Math.cos(tintSample.heading) * 16;
            const lx = [tintSample.x - nx, tintSample.x + nx];
            const lz = [tintSample.z - nz, tintSample.z + nz];
            const y = p.y + tintSample.y + 3.5;
            const w = [0, 1].map((j) => [p.pose.x + lx[j] * ch - lz[j] * sh, y, p.pose.z + lx[j] * sh + lz[j] * ch]);
            const cur = [...w[0], ...w[1]];
            if (prev) {
              const [a, b, c2, d] = [prev.slice(0, 3), prev.slice(3), cur.slice(0, 3), cur.slice(3)];
              pos.push(...a, ...b, ...c2, ...b, ...d, ...c2);
              for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
            }
            prev = cur;
          }
        });
      }
    };
    strip(blocks.behind, BEHIND);
    strip(blocks.ahead, AHEAD);
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("color", new BufferAttribute(new Float32Array(col), 3));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
  }

  /** Hide it (the key is kept: shown again for the same joint, nothing is rebuilt). */
  hide(): boolean {
    const was = this.mesh.visible;
    this.mesh.visible = false;
    return was;
  }

  /** Forget the built tint (the track changed under it). */
  reset(): void {
    this.key = "";
  }
}

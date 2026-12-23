import { Box3, BufferAttribute, Color, Group, Matrix4, Mesh, Quaternion, SRGBColorSpace, Vector3, type BufferGeometry, type Material, type Object3D } from "three";
import { isRow, rowFootprint, rowPaint } from "../../props/rows";
import { Kit } from "../../catalogue/kit";
import { loadAsset } from "../../catalogue/registry";
import type { Footprint } from "../../props/placement";
import { kitOf, kitPlace, type PieceTypeId } from "../../track";
import { Batcher } from "../dressing/batcher";
import { compact } from "../compact";
import { motionOf, type MotionParts } from "../kit-motions";
import type { Materials } from "../materials";
import { catalogueModel, loadModelSet, modelOf } from "../blender-models";
import { scaleOf } from "../../catalogue/scale";
import { mostStoreys, stackOf } from "../../props/storeys";
import { CLOCK_ASSETS, HAND_NAMES, type ClockHand, type ClockHands } from "../clock-hands";

/**
 * Models with a part that spins in the game, drawn on its own (`TurbinesView`): the part's name. The prop is drawn bare
 * of it (`drawnKey`), and the part is kept apart, in its own frame (`PropLibrary.spinner`).
 */
export const SPINNERS: Readonly<Record<string, string>> = { "mech-wind-turbine": "rotor", "grand-ferris-wheel-3": "wheel" };

/**
 * Parts that ride a spinner round but stay upright (a wheel's gondolas), by the spinner's asset: their nodes' name.
 * Drawn apart too, one copy per node, each at its place on the turning spinner.
 */
export const RIDERS: Readonly<Record<string, string>> = { "grand-ferris-wheel-3": "gondola" };

/** A model's spinning part (see `SPINNERS`): its parts in its own frame, and where that frame stands in the model's. */
export interface Spinner {
  readonly parts: { geometry: BufferGeometry; material: Material }[];
  readonly base: Matrix4;
  /**
   * Its riders (`RIDERS`): one's parts, in its own frame, and where each rides in the spinner's frame (at rest). Riders
   * of their own colours (`userData.tint` on each, its tinted parts marked too) are baked with those parts white, and
   * `tints` has each one's colour, for its instance (the painted part's `instanceColor`: no more draws).
   */
  readonly riders?: { readonly parts: { geometry: BufferGeometry; material: Material }[]; readonly at: readonly Vector3[]; readonly tints?: readonly Color[] };
}

/** A catalogue model baked for drawing many copies: a few merged parts, and its size on the ground. */
export interface PropModel {
  name: string;
  /** One geometry per material (every lacquer colour folded into the vertex-coloured paint). */
  parts: { geometry: BufferGeometry; material: Material }[];
  footprint: Footprint;
  height: number;
}

/**
 * Builds catalogue models on first use and keeps them: the asset's code is fetched (its catalogue file's chunk), its
 * `build` run once, and the result baked into a handful of merged parts. Nothing is built for models never used.
 */
export class PropLibrary {
  /** A Kit per colour variant (0: the model's own colours). */
  private readonly kits = new Map<string, Kit>();
  /** Built models by key (`modelKey`). */
  private readonly models = new Map<string, PropModel | null>();
  /** Footprints by asset (the same for all its colour variants). */
  private readonly footprints = new Map<string, Footprint>();
  private readonly pending = new Map<string, Promise<PropModel | null>>();
  /** A clock model's hands (see `CLOCK_ASSETS`), by model key (a kit's: `kitModelKey(type)`). */
  private readonly hands = new Map<string, ClockHands>();
  /** A spinning model's part (see `SPINNERS`), by model key. */
  private readonly spinners = new Map<string, Spinner>();
  /** A moving kit's moving parts, by kit type: the template its live copies are cloned from (see `bakeMovers`). */
  private readonly movers = new Map<PieceTypeId, Group>();
  /** How to bake a plain model's parts again (see `release`), by key. */
  private readonly rebakes = new Map<string, () => PropModel["parts"]>();
  private readonly released = new Set<string>();
  /** Called when a model finishes loading (to draw props that were waiting for it). */
  onLoaded: ((assetId: string) => void) | null = null;

  constructor(private readonly mats: Materials) {

  }

  /** The model if it's built (null if the asset doesn't exist; undefined if not loaded yet). `key`: see `modelKey`. */
  model(key: string): PropModel | null | undefined {
    return this.models.get(key);
  }

  footprint = (assetId: string): Footprint | undefined => this.footprints.get(assetId);

  /**
   * Let go of a model's geometry: its props are drawn from a batch that has its own copy (`PropsView`), and a town's
   * houses are most of the page's memory twice over otherwise. Its parts keep their materials; their geometry is
   * baked again, the same, if it's asked for (a prop picked up, a tray picture): a moment's work, rarely. Only plain
   * models (not kits, not clocks) can be let go; the rest are kept.
   */
  release(key: string): void {
    const model = this.models.get(key);
    const rebake = this.rebakes.get(key);
    if (!model || !rebake || this.released.has(key)) return;
    this.released.add(key);
    const materials = model.parts.map((p) => p.material);
    for (const p of model.parts) p.geometry.dispose();
    let again: PropModel["parts"] | null = null;
    const geometryOf = (i: number): BufferGeometry => {
      if (!again) {
        again = rebake();
        if (again.length !== materials.length || again.some((p, k) => p.material !== materials[k])) console.warn(`Woodrail: model ${key} baked again differently`);
      }
      return again[i]?.geometry ?? again[0].geometry;
    };
    model.parts = materials.map((material, i) => ({
      material,
      get geometry() {
        return geometryOf(i);
      },
    }));
  }

  /** How many models are being fetched now (for `Game.settled`: each lands with a frame). */
  get loading(): number {
    return this.pending.size;
  }

  /** Fetch and build a model, or a colour variant of it (once each; rejects if it can't be fetched). `key`: see `modelKey`. */
  load(key: string): Promise<PropModel | null> {
    const done = this.models.get(key);
    if (done !== undefined) return Promise.resolve(done);
    // A kit's models (whole, and bare of its moving parts) are built together: wait for the whole one's. So are a
    // clock's (whole, and bare of its hands: see `CLOCK_ASSETS`).
    const kitType = key.startsWith(KIT_KEY) ? kitTypeOfKey(key) : undefined;
    if (kitType && key !== kitModelKey(kitType)) return this.load(kitModelKey(kitType)).then(() => this.models.get(key) ?? null);
    if (!kitType && key.endsWith(BARE)) return this.load(key.slice(0, -BARE.length)).then(() => this.models.get(key) ?? null);
    let p = this.pending.get(key);
    if (!p) {
      const kit = kitType ? kitOf(kitType) : undefined;
      const [stacked, v] = kit ? [kit.asset] : key.split("#");
      const variant = Number(v ?? 0);
      // A town house grown taller (`asset^n`): its storey blocks under it (see `stackedModel`).
      const [assetId, up] = stacked.split(STOREYS);
      const storeys = Number(up ?? 0);
      // (A row's storey blocks are in its own set, and its paint is its variant's colours, not a turn of the wheel.)
      const row = isRow(assetId);
      p = Promise.all([loadAsset(assetId), storeys > 0 ? loadModelSet(row ? "rows" : "floors", true) : undefined]).then(([asset, floors]) => {
        let model: PropModel | null = null;
        if (kit && asset) model = this.loadKit(kitType!, asset.name, placedForKit(asset.build(this.kitFor(0, asset.detail)), kitPlace(kit)));
        else if (asset) {
          const build = () => (floors ? stackedModel(floors, assetId, storeys, this.kitFor(variant, undefined, row)) : asset.build(this.kitFor(variant, asset.detail, row)));
          const built = build();
          model = { name: asset.name, ...bake(built, this.mats) };
          // (A plain model can be baked again, the same, if its geometry's been let go: see `release`.)
          if (!CLOCK_ASSETS.has(assetId)) this.rebakes.set(key, () => bake(build(), this.mats).parts);
          // (A row drawn stacked from the start, a house that became a shop, has no plain model loaded: its stack
          // stands on the same tile.)
          if (!floors || (row && !this.footprints.has(assetId))) this.footprints.set(assetId, row ? rowFootprint(assetId) : model.footprint);
          // A clock: also baked bare of its hands (what's drawn, its hands by `ClockView`), and its hands on their own.
          const hands = CLOCK_ASSETS.has(assetId) ? clockHandsOf(built, this.mats) : null;
          if (hands) {
            this.models.set(key + BARE, { name: asset.name, ...bake(built, this.mats, { without: HAND_NAMES }) });
            this.hands.set(key, hands);
          }
          // A model with a spinning part: also baked bare of it (what's drawn), and the part on its own.
          const spins = SPINNERS[assetId];
          if (spins && !floors) {
            const spinner = spinnerOf(built, spins, this.mats, RIDERS[assetId]);
            if (spinner) {
              this.models.set(key + BARE, { name: asset.name, ...bake(built, this.mats, { without: new Set([spins, ...(RIDERS[assetId] ? [RIDERS[assetId]] : [])]) }) });
              this.spinners.set(key, spinner);
            }
          }
        }
        this.models.set(key, model);
        this.pending.delete(key);
        this.onLoaded?.(key);
        return model;
      });
      // A failed load (its models couldn't be fetched) is forgotten, so asking again retries.
      p.catch(() => this.pending.delete(key));
      this.pending.set(key, p);
    }
    return p;
  }

  /**
   * A kit piece's model, in its piece's own frame (see `KitDef.place`), its own slabs of track left out. One that moves
   * (`KIT_MOTIONS`) is posed at rest first, and baked twice: whole (drawn while it's still), and bare of its moving
   * parts (drawn under them while they move: see `moversOf`).
   */
  private loadKit(type: PieceTypeId, name: string, built: Object3D): PropModel {
    const kit = kitOf(type)!;
    const motion = motionOf(kit.asset);
    if (motion) motion.pose(partsOf(built), 0, 0);
    // (Parts the kit leaves out of its model: `KitDef.without`; and a clock's hands, drawn by `ClockView`.)
    const hands = CLOCK_ASSETS.has(kit.asset) ? clockHandsOf(built, this.mats) : null;
    if (hands) this.hands.set(kitModelKey(type), hands);
    const left = kit.without || hands ? new Set([...(kit.without ?? []), ...(hands ? HAND_NAMES : [])]) : undefined;
    const whole = { name, ...bake(built, this.mats, { slabs: false, without: left }) };
    // A harbour's: also without its own water, for one that stands with that on the river or the sea (`KitDef.wetFrom`).
    if (kit.wetFrom !== undefined) this.models.set(kitModelKey(type, false, true), { name, ...bake(built, this.mats, { slabs: false, without: left, dry: true }) });
    if (!motion) return whole;
    const names = new Set(motion.parts);
    const movers = bakeMovers(built, names, this.mats);
    if (!movers) return whole;
    this.movers.set(type, movers);
    this.models.set(kitModelKey(type, true), { name, ...bake(built, this.mats, { slabs: false, without: new Set([...names, ...(left ?? [])]) }) });
    return whole;
  }

  /**
   * A moving kit's moving parts at rest, in its piece's frame, to be cloned for each kit piece of it that moves (the
   * clones share its geometry). Undefined if it has none, or its model isn't loaded yet.
   */
  moversOf(type: PieceTypeId): Group | undefined {
    return this.movers.get(type);
  }

  /** A spinning model's part (see `SPINNERS`), by its model key: undefined while it isn't loaded, or if it has none. */
  spinner(key: string): Spinner | undefined {
    return this.spinners.get(key);
  }

  /**
   * A clock model's hands (see `CLOCK_ASSETS`), by its model key (`modelKey`, or a kit's `kitModelKey(type)`): null if
   * it has none, undefined while it isn't loaded yet.
   */
  clockHands(key: string): ClockHands | null | undefined {
    const h = this.hands.get(key);
    if (h) return h;
    return this.models.has(key) ? null : undefined;
  }

  private kitFor(variant: number, detail = PROP_DETAIL, row = false): Kit {
    const key = `${variant}@${detail}${row ? "@row" : ""}`;
    let kit = this.kits.get(key);
    // Fewer segments than the catalogue viewer's: props are small on screen, and many (but see `Asset.detail`).
    if (!kit) this.kits.set(key, (kit = new Kit(this.mats, detail, row ? (variant === UNPAINTED ? undefined : rowPaint(variant)) : variant === 0 ? undefined : (c) => shiftHue(c, variant))));
    return kit;
  }
}

/** A kit piece's model's key in the library (see `kitModelKey`). */
const KIT_KEY = "kit:";

/**
 * A kit piece's model's key: its asset baked without its slabs of track, in the piece's own frame (so it's drawn at
 * the piece's pose).
 */
export const kitModelKey = (type: PieceTypeId, bare = false, onWater = false): string => `${KIT_KEY}${type}${bare ? BARE : ""}${onWater ? ON_WATER : ""}`;

/** The key's suffix for a moving kit's model bare of its moving parts (drawn under them while they're live). */
const BARE = "~bare";

/** The key's suffix for a harbour kit's model without its own water (standing with that on real water). */
const ON_WATER = "~onwater";

/** The kit type a kit model's key is for. */
const kitTypeOfKey = (key: string): PieceTypeId => key.slice(KIT_KEY.length).replace(BARE, "").replace(ON_WATER, "") as PieceTypeId;

/** A model's nodes by name (found once). */
export function partsOf(root: Object3D): MotionParts {
  const byName = new Map<string, Object3D[]>();
  root.traverse((o) => {
    if (!o.name) return;
    let list = byName.get(o.name);
    if (!list) byName.set(o.name, (list = []));
    list.push(o);
  });
  return { get: (name) => byName.get(name) ?? NO_PARTS };
}
const NO_PARTS: readonly Object3D[] = [];

/** A model stood where a kit's place says (turned about its own origin, then set at t, l), in the piece's frame. */
function placedForKit(model: Object3D, at: { t: number; l: number; turn: number; up?: number }): Object3D {
  const placed = new Group();
  placed.add(model);
  placed.rotation.y = at.turn;
  placed.position.set(at.t, at.up ?? 0, at.l);
  const root = new Group();
  root.add(placed);
  return root;
}

/** A model's key in the library: its asset, its storeys more (a town house grown taller), and its colour variant. */
export function modelKey(asset: string, variant?: number, storeys?: number): string {
  // (A row, towns in rows: never more storeys than it can have, whatever its prop gained as another model.)
  if (storeys && isRow(asset)) storeys = Math.min(storeys, mostStoreys(asset));
  const up = storeys ? `${asset}${STOREYS}${storeys}` : asset;
  return variant ? `${up}#${variant}` : up;
}

/** The key's mark for a town house's storeys (`bldg-townhouse^2`). */
const STOREYS = "^";

/**
 * A town house `storeys` storeys taller than modelled, stacked like a wooden toy from its storey blocks (`floors.glb`:
 * see `props/storeys.ts`): its ground block with the door, plain floors, and the house itself on top. In the house's own
 * frame, at its drawn scale, in the colour variant's paint (the blocks wear the same slots as the house).
 */
function stackedModel(floors: ReadonlyMap<string, Object3D>, asset: string, storeys: number, kit: Kit): Object3D {
  const root = new Group();
  for (const { piece, y } of stackOf(asset, storeys)) {
    const o = catalogueModel(modelOf(floors, piece), kit);
    o.position.y = y;
    root.add(o);
  }
  root.scale.setScalar(scaleOf(asset));
  return root;
}

/** The `variant` of a row model left in its stand-in colours (`ROW_SLOTS`). */
const UNPAINTED = -1;

/**
 * The model a placed prop is drawn with: its own, or for a clock (`CLOCK_ASSETS`), its model bare of its hands. A row's
 * is the same one whatever its colours: its paint gives it those as it's drawn (`RowVariants`).
 */
export function drawnKey(asset: string, variant?: number, storeys?: number): string {
  if (isRow(asset)) variant = UNPAINTED;
  return CLOCK_ASSETS.has(asset) || (SPINNERS[asset] && !storeys) ? modelKey(asset, variant, storeys) + BARE : modelKey(asset, variant, storeys);
}

/** A model's part named `name` baked on its own, in its own frame, and where that frame stands in the model's. */
function spinnerOf(root: Object3D, name: string, mats: Materials, riderName?: string): Spinner | null {
  root.updateMatrixWorld(true);
  let node: Object3D | undefined;
  const riders: Object3D[] = [];
  root.traverse((o) => {
    if (!node && o.name === name) node = o;
    if (riderName && o.name === riderName) riders.push(o);
  });
  if (!node) return null;
  const base = root.matrixWorld.clone().invert().multiply(node.matrixWorld);
  // Its riders: where each is in the spinner's frame, and one of them baked at its own origin.
  let rode: Spinner["riders"];
  if (riders.length > 0) {
    const inv = node.matrixWorld.clone().invert();
    const at = riders.map((r) => new Vector3().setFromMatrixPosition(r.matrixWorld).applyMatrix4(inv));
    const tinted = riders.every((r) => typeof r.userData.tint === "string");
    const template = riders[0].clone();
    if (tinted) {
      const white = mats.lacquer("#ffffff");
      template.traverse((o) => {
        if ((o as Mesh).isMesh && o.userData.tint) (o as Mesh).material = white;
      });
    }
    rode = { parts: bakeAlone(template, mats), at, ...(tinted ? { tints: riders.map((r) => new Color(r.userData.tint as string)) } : {}) };
  }
  return { parts: bakeAlone(node, mats), base, ...(rode ? { riders: rode } : {}) };
}

/** A node baked on its own, at its own origin (a copy: the model keeps its own). */
function bakeAlone(node: Object3D, mats: Materials): { geometry: BufferGeometry; material: Material }[] {
  const alone = node.clone();
  alone.position.set(0, 0, 0);
  alone.quaternion.identity();
  alone.scale.set(1, 1, 1);
  const holder = new Group();
  holder.add(alone);
  return bake(holder, mats).parts;
}

/** How many colour variants there are (besides the model's own colours): towns pick among them. */
export const COLOR_VARIANTS = 3;

const hsl = { h: 0, s: 0, l: 0 };
const shifted = new Color();

/** How far each variant turns a colour round the wheel (chosen to stay clear of magentas: red goes green, blue, orange). */
const HUE_STEPS = [0, 0.33, 0.58, 0.1];

/**
 * A colour variant: strong colours (walls, roofs, doors, awnings) turned round the colour wheel; whites, blacks,
 * greys, window glass and earthy browns (brick, wood) left as they are, so a house is still a house.
 */
export function shiftHue(color: string, variant: number): string {
  // In sRGB, the space the colours are written in (three's working space is linear).
  shifted.set(color).getHSL(hsl, SRGBColorSpace);
  if (hsl.s < 0.3 || hsl.l < 0.25 || hsl.l > 0.9) return color;
  const earthy = hsl.h < 0.11 && hsl.l < 0.5 && hsl.s < 0.5;
  if (earthy) return color;
  shifted.setHSL((hsl.h + HUE_STEPS[variant % HUE_STEPS.length]) % 1, hsl.s, hsl.l, SRGBColorSpace);
  return `#${shifted.getHexString()}`;
}

/** Kit detail for props (see `Kit`). */
const PROP_DETAIL = 0.5;

const box = new Box3();

/** Part of a showcase underlay (see `Asset.build`), or inside one. */
function isUnderlay(o: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (p.userData.underlay) return true;
  return false;
}

/**
 * A slab of track in a model (`kit.trackSlab`, which marks it `userData.slab`; or in a Blender model, a node named
 * `slab…`, as tools/blender/kit.py names its `trackSlab`s), or part of one: left out of a kit piece's model, whose real
 * track is drawn under it.
 */
export function isSlab(o: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (p.userData.slab || p.name.startsWith("slab")) return true;
  return false;
}

/** Is this node, or one it's in, named in `names`? */
function within(o: Object3D, names: ReadonlySet<string>): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (names.has(p.name)) return true;
  return false;
}

/**
 * Merge a built model's meshes by material (transforms applied), and measure it. `slabs: false` leaves out its slabs
 * of track (see `isSlab`); `without`, the parts with those names (a kit's moving parts, drawn live instead).
 */
export function bake(root: Object3D, mats: Materials, opts: { slabs?: boolean; without?: ReadonlySet<string>; dry?: boolean } = {}): Omit<PropModel, "name"> {
  root.updateMatrixWorld(true);
  const b = new Batcher(mats.paint);
  const slabs = opts.slabs ?? true;
  const without = opts.without;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.visible || isUnderlay(mesh) || (!slabs && isSlab(mesh)) || (without && within(mesh, without))) return;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    // (`dry`: its own water left out, the real water under it showing instead.)
    if (opts.dry && material === mats.riverFelt) return;
    b.add(material, mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
  });
  const parts = [...b.merged()].map(([material, geometry]) => {
    // Every part in a material is drawn from one batch, which needs the same attributes throughout (the paint's has no uv).
    if (material !== mats.paint && !geometry.getAttribute("uv")) geometry.setAttribute("uv", new BufferAttribute(new Float32Array(geometry.getAttribute("position").count * 2), 2));
    // Kept, batched and drawn many times: welded and in compact vertices (see `compact`; a batcher it's merged into
    // again takes it back as floats).
    return { material, geometry: compact(geometry) };
  });
  box.makeEmpty();
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!);
  }
  const footprint: Footprint = box.isEmpty()
    ? { cx: 0, cz: 0, hw: 4, hd: 4 }
    : { cx: (box.min.x + box.max.x) / 2, cz: (box.min.z + box.max.z) / 2, hw: Math.max(2, (box.max.x - box.min.x) / 2), hd: Math.max(2, (box.max.z - box.min.z) / 2) };
  return { parts, footprint, height: box.isEmpty() ? 0 : box.max.y };
}

const tmp = new Matrix4();
const holderPos = new Vector3();
const holderQuat = new Quaternion();
const holderScale = new Vector3();

/**
 * A model's moving parts (the nodes named in `names`) as a tree of their own, in the root's frame: each part a group
 * with its node's own position, rotation, scale and visibility (so a motion poses it just as it would the node),
 * holding its meshes merged by material in its own frame, and the moving parts inside it in turn. Each stands in a
 * fixed holder giving the frame it moves in (whatever lies between it and the part it's in, or the root). Slabs of
 * track are left out. Null if there are none.
 */
export function bakeMovers(root: Object3D, names: ReadonlySet<string>, mats: Materials): Group | null {
  root.updateMatrixWorld(true);
  const out = new Group();
  out.name = "movers";
  /** A holder for a part built from `node`: the frame `node`'s parent gives it, relative to `outer`'s (or the root's). */
  const holdIn = (outer: Object3D | null, node: Object3D, part: Group): Group => {
    const holder = new Group();
    tmp.copy(node.parent!.matrixWorld);
    if (outer) tmp.premultiply(outer.matrixWorld.clone().invert());
    tmp.decompose(holderPos, holderQuat, holderScale);
    holder.position.copy(holderPos);
    holder.quaternion.copy(holderQuat);
    holder.scale.copy(holderScale);
    holder.add(part);
    return holder;
  };
  const build = (node: Object3D): Group => {
    const g = new Group();
    g.name = node.name;
    g.position.copy(node.position);
    g.rotation.copy(node.rotation);
    g.scale.copy(node.scale);
    g.visible = node.visible;
    const toLocal = node.matrixWorld.clone().invert();
    const b = new Batcher(mats.paint);
    const visit = (o: Object3D) => {
      const mesh = o as Mesh;
      // (A moving part that's hidden at rest, a lamp, keeps its geometry: its visibility is the part's, set above.)
      if (mesh.isMesh && (mesh.visible || o === node) && !isSlab(mesh)) {
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        b.add(material, mesh.geometry.clone().applyMatrix4(tmp.multiplyMatrices(toLocal, mesh.matrixWorld)));
      }
      for (const c of o.children) {
        if (names.has(c.name)) g.add(holdIn(node, c, build(c)));
        else visit(c);
      }
    };
    visit(node);
    for (const [material, geometry] of b.merged()) {
      const mesh = new Mesh(compact(geometry), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.sharedGeometry = true;
      g.add(mesh);
    }
    return g;
  };
  const top = (o: Object3D) => {
    for (const c of o.children) {
      if (names.has(c.name)) out.add(holdIn(null, c, build(c)));
      else top(c);
    }
  };
  top(root);
  return out.children.length > 0 ? out : null;
}

/**
 * A clock model's hands (the nodes named "hour" and "minute", as tools/blender/bldg_parts.py `clock` names them; not
 * one inside another), each merged by material in its own frame, with that frame in the model's (`base`): turned about
 * its x (the face's axis) by the time's angle, it shows the time. Null if the model has none.
 */
export function clockHandsOf(root: Object3D, mats: Materials): ClockHands | null {
  root.updateMatrixWorld(true);
  const hands: ClockHand[] = [];
  const visit = (o: Object3D) => {
    if (HAND_NAMES.has(o.name)) {
      const toLocal = o.matrixWorld.clone().invert();
      const b = new Batcher(mats.paint);
      o.traverse((c) => {
        const mesh = c as Mesh;
        if (!mesh.isMesh || isSlab(mesh)) return;
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        b.add(material, mesh.geometry.clone().applyMatrix4(tmp.multiplyMatrices(toLocal, mesh.matrixWorld)));
      });
      const parts = [...b.merged()].map(([material, geometry]) => {
        if (material !== mats.paint && !geometry.getAttribute("uv")) geometry.setAttribute("uv", new BufferAttribute(new Float32Array(geometry.getAttribute("position").count * 2), 2));
        return { material, geometry: compact(geometry) };
      });
      if (parts.length > 0) hands.push({ kind: o.name as "hour" | "minute", base: o.matrixWorld.clone(), parts });
      return;
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return hands.length > 0 ? { hands } : null;
}

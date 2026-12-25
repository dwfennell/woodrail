import { Box3, BoxGeometry, BufferAttribute, Color, CylinderGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, type BufferGeometry, type InterleavedBufferAttribute, type Material, type Object3D } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CarKind, CarLook } from "../sim";
import { TRACK_THICKNESS } from "../track";
import { Kit } from "../catalogue/kit";
import { buildTrackCleaner, trackCleanerBogies, trackCleanerBrushes } from "../catalogue/assets/track-cleaner";
import { buildMilkTanker, milkTankerBogies } from "../catalogue/assets/milk-tanker";
import { buildColdVan, coldVanBogies } from "../catalogue/assets/cold-van";
import { buildFlyerCoach, buildFlyerEngine, flyerBogies } from "../catalogue/assets/flyer";
import { buildRoyalEngine, buildRoyalSaloon, royalBogies } from "../catalogue/assets/royal-train";
import { buildOilTanker, oilTankerBogies } from "../catalogue/assets/oil-tanker";
import { breakdownCraneBogies, buildBreakdownCrane } from "../catalogue/assets/breakdown-crane";
import { buildMailVan, buildSortingVan, mailVanBogies } from "../catalogue/assets/mail-van";
import { buildCarCarrier, carCarrierBogies } from "../catalogue/assets/car-carrier";
import { buildCircusCage, circusCageBogies } from "../catalogue/assets/circus-cage";
import { buildObservationCar, observationBogies } from "../catalogue/assets/observation-car";
import { blenderCar } from "./blender-models";
import { compact, weld } from "./compact";
import { floatVertices } from "./compact-vertices";
import { nonIndexed } from "./non-indexed";
import { gpuOnlyGeometry } from "./gpu-only";
import { farIndexLater } from "./far-detail";
import { SHADOW_PROXY_LAYER } from "./dressing/blocks";
import { Batcher } from "./dressing/batcher";
import type { Materials } from "./materials";
import { GROOVE_DEPTH } from "./track-geometry";

/** The cars are modelled in Blender (tools/blender/trains.py); these sizes match them. */
export const WHEEL_RADIUS = 6.5;
/** Wheel centres ride in the groove floor. */
export const AXLE_HEIGHT = TRACK_THICKNESS - GROOVE_DEPTH + WHEEL_RADIUS - 0.5;
const DECK = AXLE_HEIGHT + 4;
/** Top of the timber wagon's deck, where cargo sits (car-local y). */
export const TIMBER_DECK = DECK + 4 + 4;

export interface CarModel {
  root: Group;
  /** Spun (round z) by distance travelled. */
  wheels: Object3D[];
  /** Engine only: glows to show the lever. */
  lamp?: Mesh;
}

/** The classic engine's colours, and its second scheme (the other looks have one scheme each). */
const ENGINE_BODY = "#2d6b3f";
const ENGINE_TRIM = "#c8442f";
const SECOND_SCHEME: Readonly<Record<string, string>> = { [ENGINE_BODY]: "#b8432f", [ENGINE_TRIM]: "#1f3f73" };

/**
 * Each engine look's modelled body and trim colours (tools/blender/trains.py), which a livery from the paint shop
 * (game/paint-shop.ts) swaps: a recolour map for `blenderCar`, through the lacquer cache (no new material per car).
 */
export const LIVERY_SLOTS: Readonly<Partial<Record<CarLook, { body: readonly string[]; trim: readonly string[] }>>> = {
  classic: { body: ["#2d6b3f"], trim: ["#c8442f"] },
  goods: { body: ["#1f4a2e"], trim: ["#c8442f"] },
  tank: { body: ["#2f6db5"], trim: ["#c8442f"] },
  diesel: { body: ["#e6b52c"], trim: [] },
  electric: { body: ["#c8442f"], trim: ["#f0ebe0"] },
  express: { body: ["#1f5aa6"], trim: ["#e6b52c"] },
  // (The rack engine is the tank engine's model, the metro's the electric's: painted, their own schemes give way.)
  rack: { body: ["#2f6db5"], trim: ["#c8442f"] },
  metro: { body: ["#c8442f"], trim: ["#f0ebe0"] },
};

/**
 * Wagons' modelled body and trim colours (tools/blender/trains.py), by kind and look, for your own colours from the
 * paint shop (game/paint-shop.ts). The code-modelled wagons (tank wagons, cold van, car carrier, …) aren't painted.
 */
export const WAGON_SLOTS: Readonly<Partial<Record<CarKind, Partial<Record<CarLook, { body: readonly string[]; trim: readonly string[] }>>>>> = {
  hopper: { classic: { body: ["#e6b52c"], trim: ["#2f6db5"] } },
  passenger: {
    classic: { body: ["#2f6db5"], trim: ["#f0ebe0"] },
    dining: { body: ["#7a2a3a"], trim: ["#f0ebe0"] },
    sleeper: { body: ["#1f3f73"], trim: ["#e6b52c"] },
    "double-decker": { body: ["#2d6b3f"], trim: ["#f0ebe0"] },
    "first-class": { body: ["#6e1f2e", "#4a1823"], trim: ["#d9a93a"] },
  },
  caboose: { classic: { body: ["#c8442f"], trim: ["#f0ebe0"] }, "bay-window": { body: ["#e6b52c"], trim: ["#7a4a2a"] } },
  timber: { classic: { body: ["#c8442f"], trim: [] } },
  // (The van's body is a slot, "lacquer slot body": painted, the livery's body; its cream doors and roof ribs take the trim.)
  van: { classic: { body: ["#7a4a2a"], trim: ["#f0ebe0"] } },
};

/** Can a car of `kind` and `look` be painted (an engine, or a wagon with its colours in `WAGON_SLOTS`)? */
export const paintable = (kind: CarKind, look: CarLook): boolean => (kind === "engine" ? !!LIVERY_SLOTS[look] : !!WAGON_SLOTS[kind]?.[look]);

/** A livery's recolour map for an engine of `look` (body and trim to the livery's). */
export function liveryRecolor(look: CarLook, livery: { body: string; trim: string }): Record<string, string> {
  const slots = LIVERY_SLOTS[look];
  const out: Record<string, string> = {};
  if (!slots) return out;
  for (const c of slots.body) out[c] = livery.body;
  for (const c of slots.trim) out[c] = livery.trim;
  return out;
}

/** A wagon's recolour map to a livery's colours (null: one that can't be painted). */
export function wagonRecolor(kind: CarKind, look: CarLook, livery: { body: string; trim: string }): Record<string, string> | null {
  const slots = WAGON_SLOTS[kind]?.[look];
  if (!slots) return null;
  const out: Record<string, string> = {};
  for (const c of slots.body) out[c] = livery.body;
  for (const c of slots.trim) out[c] = livery.trim;
  return out;
}

/** The metro train's colours over the electric engine's (red, cream) and the coach's (blue, cream): silver and red. */
const METRO_SCHEME: Readonly<Record<string, string>> = { "#c8442f": "#c9ccd1", "#2f6db5": "#c9ccd1", "#f0ebe0": "#c8442f" };

/** The rack engine's colours over the tank engine's (blue and red): claret and gold. */
const RACK_SCHEME: Readonly<Record<string, string>> = { "#2f6db5": "#7a2a3a", "#c8442f": "#d9a93a" };

/** The rack engine's cog: a toothed wheel between its frames, low over the rack's strip (it turns with the wheels). */
function rackCog(mats: Materials): Object3D {
  const cog = new Group();
  cog.name = "wheel_cog";
  const metal = mats.lacquer("#2a2b2e");
  const disc = new Mesh(new CylinderGeometry(6, 6, 5, 16), metal);
  disc.rotation.x = Math.PI / 2;
  cog.add(disc);
  for (let k = 0; k < 10; k++) {
    const tooth = new Mesh(new BoxGeometry(2.2, 3, 5), metal);
    const a = (k / 10) * Math.PI * 2;
    tooth.position.set(Math.cos(a) * 7, Math.sin(a) * 7, 0);
    tooth.rotation.z = a;
    cog.add(tooth);
  }
  // (Its lowest teeth just over the strip, 2.5 mm proud of the track's top.)
  cog.position.set(0, TRACK_THICKNESS + 2.5 + 8.5, 0);
  cog.traverse((o) => {
    if ((o as Mesh).isMesh) (o as Mesh).castShadow = true;
  });
  return cog;
}

/** A body panel shorter or lower than this (mm) gets no stripe (a dome, a handrail, a lamp's box). */
const STRIPE_MIN_LENGTH = 14;
const STRIPE_MIN_HEIGHT = 7;
/** One band of a stripe: its height and how far it stands off the panel (mm). */
const BAND = 1.1;
const BAND_DEPTH = 0.5;

/**
 * A livery's painted stripe (paint shop's Lined and Rainbow): along each side of every body-coloured panel big enough
 * for one (`body`: the livery's body material), a band of `colours` stacked top to bottom, at the panel's middle
 * height and widest point (on a boiler too: a band where its round side stands out most). Built once with the car's
 * model (paint is rare): one merged mesh per colour, lacquer materials from the shared cache.
 */
export function addStripes(root: Object3D, mats: Materials, body: readonly Material[], colours: readonly string[]): number {
  if (body.length === 0 || colours.length === 0) return 0;
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const panels: Box3[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || !body.includes(m.material as Material)) return;
    m.geometry.computeBoundingBox();
    const box = m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).applyMatrix4(inv);
    if (box.max.x - box.min.x >= STRIPE_MIN_LENGTH && box.max.y - box.min.y >= STRIPE_MIN_HEIGHT) panels.push(box);
  });
  const parts: BufferGeometry[][] = colours.map(() => []);
  for (const box of panels) {
    const length = box.max.x - box.min.x - 4;
    // The band: its colours stacked, no more than half the panel's height.
    const band = Math.min(BAND, ((box.max.y - box.min.y) * 0.5) / colours.length);
    const mid = (box.min.y + box.max.y) / 2 + (band * colours.length) / 2;
    const x = (box.min.x + box.max.x) / 2;
    colours.forEach((_, i) => {
      for (const z of [box.max.z + BAND_DEPTH / 2 - 0.1, box.min.z - BAND_DEPTH / 2 + 0.1]) parts[i].push(new BoxGeometry(length, band, BAND_DEPTH).translate(x, mid - band * (i + 0.5), z));
    });
  }
  let made = 0;
  colours.forEach((c, i) => {
    if (parts[i].length === 0) return;
    const mesh = new Mesh(mergeGeometries(parts[i])!, mats.lacquer(c));
    mesh.name = "livery-stripe";
    mesh.castShadow = false;
    root.add(mesh);
    made++;
  });
  return made;
}

/** Colours of a car's slots (the van's body). */
/** The van's body: goods brown, as its dark ribbed roof is (the coaches are lacquered, under a light clerestory roof). */
const CAR_SLOTS: Partial<Record<CarKind, Record<string, string>>> = { van: { body: "#7a4a2a" } };

/** Car facing +x, centred on its two axles, y = 0 at the track base. The models must be loaded (loadBlenderModels). */
export function buildCarModel(kind: CarKind, mats: Materials, variant = 0, look: CarLook = "classic", loaded = false, livery?: { body: string; trim: string; stripes?: readonly string[] }): CarModel {
  if (kind === "cleaner") return cleanerModel(mats);
  if (kind === "tanker") return codeCarModel(mats, "tanker", buildMilkTanker, milkTankerBogies);
  if (kind === "reefer") return codeCarModel(mats, "reefer", buildColdVan, coldVanBogies);
  if (kind === "oiltank") return codeCarModel(mats, "oiltank", buildOilTanker, oilTankerBogies);
  if (kind === "crane") return codeCarModel(mats, "crane", buildBreakdownCrane, breakdownCraneBogies);
  if (kind === "carrier") return codeCarModel(mats, "carrier", buildCarCarrier, carCarrierBogies);
  if (kind === "passenger" && look === "observation") return codeCarModel(mats, "passenger", buildObservationCar, observationBogies, "observation");
  if (kind === "mailvan") return codeCarModel(mats, "mailvan", buildMailVan, mailVanBogies);
  if (kind === "sortvan") return codeCarModel(mats, "sortvan", buildSortingVan, mailVanBogies);
  if (kind === "cage") return codeCarModel(mats, "cage", buildCircusCage, circusCageBogies);
  // The Royal Train (a grand project's reward, src/game/grand.ts): claret and gold, the saloon crowned.
  if (kind === "engine" && look === "royal") return codeCarModel(mats, "engine", (k) => buildRoyalEngine(k), royalBogies, "royal-engine");
  if (kind === "passenger" && look === "royal") return codeCarModel(mats, "passenger", (k) => buildRoyalSaloon(k, { crown: true }), royalBogies, "royal-saloon");
  // The Flyer (a Workshop city's): streamlined, deep teal.
  if (kind === "engine" && look === "flyer") return codeCarModel(mats, "engine", (k) => buildFlyerEngine(k), flyerBogies, "flyer-engine");
  if (kind === "passenger" && look === "flyer") return codeCarModel(mats, "passenger", (k) => buildFlyerCoach(k), flyerBogies, "flyer-coach");
  const lamp = new MeshStandardMaterial({ color: new Color("#ffcf6b"), emissive: new Color("#ffaa33"), emissiveIntensity: 0.2, roughness: 0.3 });
  const rack = kind === "engine" && look === "rack";
  const metro = look === "metro";
  // (Painted at the paint shop: its livery; else the classic engine's second scheme on every other one. The rack engine
  // is the tank engine's model in its own colours, with a cog under it; the metro train is the electric engine and a
  // coach in silver and red.)
  const wagon = kind !== "engine" && livery ? wagonRecolor(kind, look, livery) : null;
  const recolor = kind === "engine" && livery ? liveryRecolor(look, livery) : wagon ? wagon : rack ? RACK_SCHEME : metro ? METRO_SCHEME : variant === 1 && kind === "engine" && look === "classic" ? SECOND_SCHEME : {};
  // (A van painted: its body slot in the livery's colour.)
  const slots = kind === "van" && livery ? { body: livery.body } : CAR_SLOTS[kind];
  const model = blenderCar(kind, rack ? "tank" : metro ? (kind === "engine" ? "electric" : "classic") : look, mats, lamp, recolor, slots);
  if (rack) {
    const cog = rackCog(mats);
    model.root.add(cog);
    model.wheels.push(cog);
  }
  // (A lined or rainbow livery: its stripe painted along the body's sides.)
  if (kind === "engine" && livery?.stripes?.length) addStripes(model.root, mats, LIVERY_SLOTS[look] ? [mats.lacquer(livery.body)] : [], livery.stripes);
  if (kind === "hopper" && !loaded) hideModelledLoad(model.root);
  mergeBlenderCar(model.root, mats, `${kind}:${look}:${variant === 1 ? 1 : 0}:${JSON.stringify(recolor)}:${JSON.stringify(slots ?? {})}`);
  model.root.traverse((o) => (o.userData.carKind = kind));
  return model;
}

/** A Blender car's merged paint and its shadow stand-in, shared by every car of the same model and colours. */
interface BlenderCarMerge {
  paint: BufferGeometry | null;
  shadow: BufferGeometry | null;
  copies: number;
}
const blenderCars = new WeakMap<Materials, Map<string, BlenderCarMerge>>();
/** The shadow stand-ins' material (drawn only in the shadow pass, as depth: its colour is never seen). */
const shadowOnly = new MeshBasicMaterial();

/**
 * A Blender car's draw calls cut down, its look the same. The model has one mesh per material, and each lacquer colour
 * is a material of its own (the restyle's cars wear four to six), so a car drew 11 to 15 meshes, and the shadow pass
 * each again. Here its body's lacquer colours become one mesh in the vertex-coloured `paint` (the same satin as
 * lacquer: one draw call for every colour, as `mergeKitCar` does a Kit car's), and the whole car, wheels and lamp
 * too, casts its shadow as one stand-in on the shadow-only layer (a turning wheel's shadow is the same disc). Wheels,
 * the lamp, a livery's stripes and a hopper's modelled coal keep their own meshes. Built once per `key` (model and
 * colours) and shared, freed with the last copy (`disposeObject`). A shell (the selection's rim, `TrainView`) is
 * still made per colour part: the merged mesh keeps them as `userData.shellParts`.
 */
/**
 * A copy of a model's geometry in plain float arrays, to move: its vertex data is quantized integers (scaled by their
 * node) and interleaved, which `floatVertices` leaves as it is.
 */
function plainFloats(g: BufferGeometry): BufferGeometry {
  const out = g.clone();
  for (const [name, a] of Object.entries(out.attributes)) if ((a as InterleavedBufferAttribute).isInterleavedBufferAttribute) out.setAttribute(name, (a as InterleavedBufferAttribute).clone());
  return floatVertices(out);
}

/**
 * How far a car's shadow stand-in may stray from the car (mm) once simplified (`simplerCaster`): a shadow map's texel is
 * 0.6 mm at the closest view, 1.5 mm at a normal one, and its edges are blurred over 2.5 texels.
 */
const CASTER_ERROR = 0.25;

/**
 * A car's shadow stand-in in fewer triangles: the same outline within `CASTER_ERROR` (its rivets, the insides of its
 * wheels and lamps, the steps of its curves gone), made by the far worker and swapped in when it's done (an index of
 * its own over the same vertices; till then, the whole car). It's drawn in every shadow pass a train moves in sight.
 */
function simplerCaster(shadow: BufferGeometry): void {
  let freed = false;
  let swapping = false;
  shadow.addEventListener("dispose", () => (freed ||= !swapping));
  void farIndexLater(shadow, CASTER_ERROR).then((index) => {
    if (!index || freed) return;
    swapIndex(shadow, new BufferAttribute(shadow.getAttribute("position").count <= 65535 ? Uint16Array.from(index) : index, 1), (on) => (swapping = on));
  });
}

/**
 * Give a geometry that may already be on the GPU a new index, freeing the old index's GPU buffer. three frees an
 * attribute's buffer only when its geometry is disposed (and then only the index it has then), so `setIndex` alone
 * leaves the old one on the GPU for good. Here the geometry is disposed with its index alone on it: three lets go of
 * the old index and its binding states, and keeps the vertices' buffers (they weren't on it), so the next frame
 * uploads only the new index. (Its vertices may be drawn-only, `gpuOnly`: they can't be uploaded again.) `swapping`
 * tells the geometry's own dispose listeners it's not being freed.
 */
export function swapIndex(g: BufferGeometry, index: BufferAttribute, swapping: (on: boolean) => void = () => {}): void {
  if (g.index) {
    const attributes = { ...g.attributes };
    for (const name of Object.keys(attributes)) g.deleteAttribute(name);
    swapping(true);
    try {
      g.dispose();
    } finally {
      swapping(false);
      for (const [name, a] of Object.entries(attributes)) g.setAttribute(name, a);
    }
  }
  g.setIndex(index);
}

function mergeBlenderCar(root: Group, mats: Materials, key: string): void {
  root.updateMatrixWorld(true);
  const toLocal = root.matrixWorld.clone().invert();
  const local = (m: Mesh) => new Matrix4().multiplyMatrices(toLocal, m.matrixWorld);
  const underCoal = (o: Object3D) => {
    for (let p: Object3D | null = o; p && p !== root; p = p.parent) if (p.name.startsWith("coal")) return true;
    return false;
  };
  const lacquered: Mesh[] = [];
  const casters: Mesh[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || m.name === "livery-stripe" || underCoal(m)) return;
    casters.push(m);
    let moving = false;
    for (let p: Object3D | null = m; p && p !== root; p = p.parent) if (p.name.startsWith("wheel_") || p.name.startsWith("lamp")) moving = true;
    if (!moving && !Array.isArray(m.material) && m.material.userData.paintColor) lacquered.push(m);
  });
  let byKey = blenderCars.get(mats);
  if (!byKey) blenderCars.set(mats, (byKey = new Map()));
  let entry = byKey.get(key);
  if (!entry) {
    let paint: BufferGeometry | null = null;
    if (lacquered.length > 1) {
      const b = new Batcher(mats.paint);
      for (const m of lacquered) b.add(m.material as Material, plainFloats(m.geometry).applyMatrix4(local(m)));
      const g = b.merged().get(mats.paint);
      paint = g ? compact(g) : null;
    }
    const parts = casters.map((m) => {
      const g = nonIndexed(plainFloats(m.geometry));
      for (const name of Object.keys(g.attributes)) if (name !== "position") g.deleteAttribute(name);
      return g.applyMatrix4(local(m));
    });
    const merged = parts.length ? mergeGeometries(parts) : null;
    for (const g of parts) g.dispose();
    const shadow = merged ? weld(merged) : null;
    // (Only drawn, shared by the copies and freed with the last: their arrays go once they're uploaded. The paint is
    // tapped on, so its positions stay; the selection's rims are drawn from the parts it was made of.)
    if (paint) gpuOnlyGeometry(paint, { pickable: true });
    if (shadow) {
      simplerCaster(shadow);
      gpuOnlyGeometry(shadow);
    }
    byKey.set(key, (entry = { paint, shadow, copies: 0 }));
  }
  const of = entry;
  of.copies++;
  releases.set(root, () => {
    if (--of.copies > 0 || byKey.get(key) !== of) return;
    byKey.delete(key);
    of.paint?.dispose();
    of.shadow?.dispose();
  });
  if (of.paint) {
    const mesh = new Mesh(of.paint, mats.paint);
    mesh.name = "paint";
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.sharedGeometry = true;
    mesh.userData.shellParts = lacquered.map((m) => ({ geometry: m.geometry, matrix: local(m) }));
    // (Its colours, as they're now only in its vertex colours: what a car is painted in, for the e2e's payoff checks.)
    mesh.userData.paintColors = [...new Set(lacquered.map((m) => (m.material as Material).userData.paintColor as string))];
    for (const m of lacquered) m.removeFromParent();
    root.add(mesh);
  }
  if (of.shadow) {
    for (const m of casters) m.castShadow = false;
    const shadow = new Mesh(of.shadow, shadowOnly);
    shadow.name = "shadow";
    shadow.castShadow = true;
    shadow.receiveShadow = false;
    shadow.layers.set(SHADOW_PROXY_LAYER);
    shadow.userData.sharedGeometry = true;
    shadow.userData.shadowProxy = true;
    shadow.raycast = () => {};
    root.add(shadow);
  }
}

/**
 * A hopper is modelled heaped with coal (its `coal…` nodes). On the track it starts empty, its open bin showing: the
 * load it carries is drawn by DepotView as a heap of its goods (`hopperLook`), so the coal is hidden once, here, and
 * nothing toggles it per frame. Only a picture of the car (a tray icon: `loaded`) keeps it.
 */
function hideModelledLoad(root: Object3D): void {
  root.traverse((o) => {
    if (o !== root && o.name.startsWith("coal")) o.visible = false;
  });
}

/**
 * The track cleaner: the catalogue's model (a code model, no Blender one), lifted onto the rails. Its brushes turn
 * with its wheels, by distance run: only while it moves, at no cost of their own.
 */
function cleanerModel(mats: Materials): CarModel {
  // Its wheels (the bogies' four, first in the model) turn as the other cars' do, and its brushes with them.
  return kitCar(mats, "cleaner", "cleaner", buildTrackCleaner, (body) => [...trackCleanerBogies(body).children, ...trackCleanerBrushes(body)]);
}

/** A wagon with a code model (no Blender one: the milk tank wagon, the cold van), lifted onto the rails as the cleaner is. */
function codeCarModel(mats: Materials, kind: CarKind, build: (k: Kit) => Group, bogies: (root: Object3D) => Object3D, key: string = kind): CarModel {
  return kitCar(mats, kind, key, build, (body) => [...bogies(body).children]);
}

/** A Kit-built car's model, merged once, and how many copies of it there are now. */
interface KitCarModel {
  made: Group;
  copies: number;
}

/** Each Materials' Kit-built cars, built and merged once by `key`; every car of the kind is a copy sharing its geometry. */
const kitCars = new WeakMap<Materials, Map<string, KitCarModel>>();

/** What disposing a copy of a Kit-built car does instead (see `disposeObject`): one copy fewer, the last frees it. */
const releases = new WeakMap<Object3D, () => void>();

/**
 * A Kit-built car (`build`, its turning parts `turning`) on the rails, merged as a Blender car is (`mergeKitCar`): built
 * once for each `key`, then copied (the copies share its geometry, `userData.sharedGeometry`). Its geometry is freed
 * with its last copy (`disposeObject`): a tray picture's car, built for it once, doesn't keep it on the GPU.
 */
function kitCar(mats: Materials, kind: CarKind, key: string, build: (k: Kit) => Group, turning: (body: Object3D) => Object3D[]): CarModel {
  let byKey = kitCars.get(mats);
  if (!byKey) kitCars.set(mats, (byKey = new Map()));
  let entry = byKey.get(key);
  if (!entry) {
    const body = build(new Kit(mats, 0.5));
    // Its wheels' feet (y 0, 6 mm wheels) on the groove floor, where the other cars' run.
    body.position.y = AXLE_HEIGHT - 7.5;
    mergeKitCar(body, turning(body), mats);
    const made = new Group();
    made.add(body);
    made.traverse((o) => (o.userData.carKind = kind));
    byKey.set(key, (entry = { made, copies: 0 }));
  }
  const root = entry.made.clone();
  const of = entry;
  of.copies++;
  releases.set(root, () => {
    if (--of.copies > 0 || byKey.get(key) !== of) return;
    byKey.delete(key);
    of.made.traverse((o) => (o as Mesh).isMesh && (o as Mesh).geometry.dispose());
  });
  const wheels: Object3D[] = [];
  root.traverse((o) => {
    if (o.userData.turns) wheels.push(o);
  });
  return { root, wheels };
}

/**
 * A Kit-built car's meshes merged by material in place, as tools/blender/toy.py bakes a Blender car: its lacquer
 * colours as one vertex-coloured paint mesh, each other material one mesh. Moving parts keep a node of their own (each
 * named node, as the crane's turret and hook, and every part in `turning`), their meshes merged in their own frame.
 * Two wheels on an axle (the same x and height, so the same turn round z) become one turning node, the axle. The
 * turning nodes are marked `userData.turns`. A hidden mesh is left as it is. Kit cars drew 21 to 89 meshes each, about
 * 8 now; the shadow pass draws each again.
 */
function mergeKitCar(body: Group, turning: Object3D[], mats: Materials): void {
  body.updateMatrixWorld(true);
  const turns: Object3D[] = [];
  const axles = new Map<string, Group>();
  for (const part of turning) {
    const parent = part.parent!;
    // (A wheel group is a wheel; a named part, a brush, turns on its own.)
    if (part.name) {
      turns.push(part);
      continue;
    }
    const at = `${parent.id}:${part.position.x.toFixed(2)}:${part.position.y.toFixed(2)}`;
    let axle = axles.get(at);
    if (!axle) {
      axle = new Group();
      axle.position.set(part.position.x, part.position.y, 0);
      parent.add(axle);
      axle.updateMatrixWorld(true);
      axles.set(at, axle);
      turns.push(axle);
    }
    axle.attach(part);
  }
  const pivots = new Set<Object3D>([body, ...turns]);
  body.traverse((o) => {
    if (o.name) pivots.add(o);
  });
  for (const t of turns) t.userData.turns = true;
  const paint = mats.paint;
  body.updateMatrixWorld(true);
  for (const pivot of pivots) {
    const toLocal = pivot.matrixWorld.clone().invert();
    const batch = new Batcher(paint);
    const merged: Mesh[] = [];
    const visit = (o: Object3D) => {
      for (const c of o.children) {
        if (pivots.has(c)) continue;
        const mesh = c as Mesh;
        if (mesh.isMesh && mesh.visible && c.children.length === 0) {
          const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          batch.add(material, mesh.geometry.clone().applyMatrix4(new Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld)));
          merged.push(mesh);
        } else visit(c);
      }
    };
    visit(pivot);
    if (merged.length < 2) continue;
    for (const m of merged) m.removeFromParent();
    for (const [material, geometry] of batch.merged()) {
      const mesh = new Mesh(compact(geometry), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.sharedGeometry = true;
      pivot.add(mesh);
    }
  }
  // (The groups left empty.)
  const empty = (o: Object3D): boolean => !(o as Mesh).isMesh && !pivots.has(o) && o.children.every(empty);
  const prune = (o: Object3D) => {
    for (const c of [...o.children]) {
      if (empty(c)) c.removeFromParent();
      else prune(c);
    }
  };
  prune(body);
  // (Every mesh left is shared by the copies too.)
  body.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.userData.sharedGeometry = true;
    }
  });
}

/** Free the GPU geometry a car model owns. Lacquer and wood materials are shared caches and are kept. */
export function disposeObject(root: Object3D): void {
  root.traverse((o) => {
    // (A Kit-built car's copy, here or in a train of them: its shared geometry freed with the last copy.)
    const release = releases.get(o);
    if (release) {
      releases.delete(o);
      release();
    }
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.userData.sharedGeometry) mesh.geometry.dispose();
    if (mesh.userData.ownsMaterial) (mesh.material as Material).dispose();
  });
}

/** Which colour scheme a car wears: it follows the car (its id survives being picked up and put down). */
export const carVariant = (kind: CarKind, id: number): number => (kind === "engine" ? id % 2 : id);

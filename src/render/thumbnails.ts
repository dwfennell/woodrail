import {
  Box3,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Sphere,
  Vector3,
  WebGLRenderTarget,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { CAR_SPECS, COUPLER_GAP, type CarKind, type CarLook } from "../sim";
import { isBridge, type PieceTypeId } from "../track";
import type { Materials } from "./materials";
import { buildCarModel, disposeObject } from "./train-models";
import { signalThumbnail } from "./signal-marks-view";
import { pieceGeometry } from "./track-view";

const W = 176;
const H = 144;
const VIEW = new Vector3(0.95, 1.25, 1.35).normalize();

/** What a tray picture shows: a piece (with its model), a train, or the Signal (a mark: its toy colour light alone). */
export type ThumbnailSubject = { key: string; kind: "piece"; type: PieceTypeId } | { key: string; kind: "train"; cars: readonly CarKind[]; looks?: readonly CarLook[] } | { key: string; kind: "signal"; oneWay?: boolean };

function trainModel(cars: readonly CarKind[], mats: Materials, looks: readonly CarLook[] = []): Group {
  const g = new Group();
  let x = 0;
  cars.forEach((kind, i) => {
    const spec = CAR_SPECS[kind];
    // (A hopper keeps its modelled coal here: the icon says "a wagon for bulk goods"; on the track it starts empty.)
    const model = buildCarModel(kind, mats, i, looks[i], true).root;
    x -= (i === 0 ? 0 : COUPLER_GAP) + spec.length / 2;
    model.position.x = x;
    x -= spec.length / 2;
    g.add(model);
  });
  return g;
}

/**
 * Draws small three-quarter views of models (warmly lit, on a clear background) as image URLs, with the game's
 * renderer and an offscreen target. Keep one while pictures are wanted; `dispose` when done.
 */
export class ThumbnailStudio {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(26, W / H, 1, 5000);
  private readonly target = new WebGLRenderTarget(W, H, { samples: 4 });
  private readonly pixels = new Uint8Array(W * H * 4);
  private readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly box = new Box3();
  private readonly sphere = new Sphere();

  constructor(private readonly renderer: WebGLRenderer) {
    this.scene.add(new HemisphereLight(new Color("#fff6e8"), new Color("#8a6a4a"), 1.9));
    const sun = new DirectionalLight(new Color("#ffe2bf"), 2.4);
    sun.position.set(2, 3, 1.5);
    this.scene.add(sun);
    this.target.texture.colorSpace = SRGBColorSpace;
    this.canvas.width = W;
    this.canvas.height = H;
    // (On the CPU: pictures are put in and encoded out, and a GPU-backed canvas waited on the GPU for both.)
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
    this.image = this.ctx.createImageData(W, H);
  }

  /** A picture of `subject` (framed to fit; `fill` > 1 frames tighter). WebP where the browser can, else PNG. */
  shoot(subject: Object3D, fill = 1): string {
    this.draw(subject, fill, this.target);
    this.renderer.readRenderTargetPixels(this.target, 0, 0, W, H, this.pixels);
    return this.encode(this.pixels);
  }

  /** Targets free for `shootAsync` (each picture in flight has its own). */
  private readonly spare: WebGLRenderTarget[] = [];
  private readonly inFlight = new Set<WebGLRenderTarget>();

  /**
   * As `shoot`, but read back without waiting for the graphics card: drawn now, its pixels fetched once the card has
   * drawn it (three's `readRenderTargetPixelsAsync`: a fence, polled). The main thread isn't held meanwhile (`shoot`'s
   * read waits for everything queued before it: 15 s at 4× CPU, in SwiftShader, for the research board's first pictures).
   */
  async shootAsync(subject: Object3D, fill = 1): Promise<string> {
    const target = this.spare.pop() ?? new WebGLRenderTarget(W, H, { samples: 4 });
    target.texture.colorSpace = SRGBColorSpace;
    this.inFlight.add(target);
    try {
      this.draw(subject, fill, target);
      const pixels = new Uint8Array(W * H * 4);
      await this.renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H, pixels);
      return await this.encodeAsync(pixels);
    } finally {
      this.inFlight.delete(target);
      if (this.disposed) target.dispose();
      else this.spare.push(target);
    }
  }

  private disposed = false;

  /** Draw `subject` into `target` (framed to fit). */
  private draw(subject: Object3D, fill: number, target: WebGLRenderTarget): void {
    const { renderer, scene, camera } = this;
    scene.add(subject);
    this.box.setFromObject(subject).getBoundingSphere(this.sphere);
    const vHalf = (camera.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const dist = ((this.sphere.radius / Math.sin(Math.min(vHalf, hHalf))) * 0.68) / fill;
    camera.position.copy(this.sphere.center).addScaledVector(VIEW, dist);
    camera.lookAt(this.sphere.center);
    const prevTarget = renderer.getRenderTarget();
    const prevAlpha = renderer.getClearAlpha();
    const prevColor = renderer.getClearColor(new Color());
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevColor, prevAlpha);
    scene.remove(subject);
  }

  /** Pixels read back as an image URL. */
  private encode(pixels: Uint8Array): string {
    this.put(pixels);
    return this.canvas.toDataURL("image/webp", 0.85);
  }

  /**
   * As `encode`, the image encoded off the main thread (`toBlob`; `toDataURL` encodes on it: most of the tray pictures'
   * cost on a first visit, 9.7 s at 2× CPU on the Sandbox perf map). The same data URL as `encode` gives.
   */
  private async encodeAsync(pixels: Uint8Array): Promise<string> {
    this.put(pixels);
    // (The canvas is taken as it is now: the next picture may be put in it before this one's encoded.)
    const blob = await new Promise<Blob | null>((resolve) => this.canvas.toBlob(resolve, "image/webp", 0.85));
    if (!blob) return this.canvas.toDataURL("image/webp", 0.85);
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  /** Pixels into the canvas, the right way up (GL rows run bottom-up). */
  private put(pixels: Uint8Array): void {
    for (let y = 0; y < H; y++) this.image.data.set(pixels.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    this.ctx.putImageData(this.image, 0, 0);
  }

  dispose(): void {
    this.disposed = true;
    this.target.dispose();
    for (const t of this.spare) t.dispose();
    this.spare.length = 0;
  }
}

/** A tray subject as a model to photograph, and how to put it away after. */
function subjectModel(s: ThumbnailSubject, mats: Materials, withPiece: (type: PieceTypeId) => Object3D | null): { subject: Object3D; done: () => void } {
  if (s.kind === "signal") {
    const subject = signalThumbnail(mats, s.oneWay);
    return { subject, done: () => disposeObject(subject) };
  }
  if (s.kind === "piece") {
    const mesh = new Mesh(pieceGeometry(s.type, false, isBridge(s.type) ? 1 : 0), [mats.track, mats.trackCut, mats.bridgePaint, mats.viaductStone]);
    const extra = withPiece(s.type);
    if (extra) mesh.add(extra);
    // Long pieces lie diagonally so they fill the square tile.
    mesh.rotation.y = 0.5;
    return { subject: mesh, done: () => mesh.children.forEach((child) => disposeObject(child)) };
  }
  // (A whole train in one look, the metro's or a grand project's gift: its engine and first car, or its nose is out of the picture.)
  const whole = s.cars.length > 2 && !!s.looks && s.looks.every((l) => l === s.looks![0]);
  const subject = trainModel(whole ? s.cars.slice(0, 2) : s.cars, mats, s.looks);
  subject.rotation.y = 0.35;
  return { subject, done: () => disposeObject(subject) };
}

/**
 * As `renderThumbnails`, read back without holding the main thread (`ThumbnailStudio.shootAsync`): all drawn now, each
 * picture's URL as its pixels come back.
 */
export async function renderThumbnailsAsync(
  studio: ThumbnailStudio,
  mats: Materials,
  subjects: readonly ThumbnailSubject[],
  withPiece: (type: PieceTypeId) => Object3D | null = () => null,
): Promise<Map<string, string>> {
  const shots = subjects.map(async (s) => {
    const { subject, done } = subjectModel(s, mats, withPiece);
    try {
      return [s.key, await studio.shootAsync(subject)] as const;
    } finally {
      done();
    }
  });
  return new Map(await Promise.all(shots));
}

/** Pictures of the track pieces and trains in the tray, drawn once at start-up, as image URLs by key. */
export function renderThumbnails(
  renderer: WebGLRenderer,
  mats: Materials,
  subjects: readonly ThumbnailSubject[],
  /** What stands with a piece (an industry's yard and buildings, in the piece's frame), if anything. */
  withPiece: (type: PieceTypeId) => Object3D | null = () => null,
  /**
   * A studio to draw in, kept by the caller across calls (a new one each call sets its lights up afresh, and the
   * shaders are compiled again for them). Without one, a studio for this call.
   */
  kept?: ThumbnailStudio,
): Map<string, string> {
  const out = new Map<string, string>();
  const studio = kept ?? new ThumbnailStudio(renderer);
  for (const s of subjects) {
    const { subject, done } = subjectModel(s, mats, withPiece);
    out.set(s.key, studio.shoot(subject));
    done();
  }
  if (!kept) studio.dispose();
  return out;
}

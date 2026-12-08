import {
  BackSide,
  BufferAttribute,
  Color,
  DepthFormat,
  DepthTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  LessEqualCompare,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  RedFormat,
  Scene,
  SphereGeometry,
  UnsignedIntType,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { SHADOW_PROXY_LAYER } from "./dressing/blocks";
import { HAZE_COLOR, hazeFog, installHaze } from "./haze";
import type { QualitySettings } from "./quality";
import { shadowLook } from "./shadow-strength";

/** Pale blue high overhead; the horizon is the haze colour so hazed ground meets the sky without a seam. */
export const SKY_ZENITH = "#a9c6db";
const SKY_RADIUS = 30000;

export interface Stage {
  group: Group;
  sun: DirectionalLight;
  /** Fit the sun's shadow camera around an area centred at (x, z). */
  fitShadow(x: number, z: number, radius: number): void;
  /** The area the shadow camera currently covers. */
  readonly shadowFit: { x: number; z: number; radius: number };
  /** Keep the sky centred on the camera (call once per frame, before rendering). */
  update(camera: Camera): void;
  /**
   * Make the environment map again: after a lost WebGL context comes back, what was drawn into a render target (as
   * the environment map was) is gone, and three can't upload it again as it does a texture from an image.
   */
  renewEnvironment(): void;
  /** After a lost context is back (three's new shadow map renderer): the environment map made again, shadows as before. */
  restored(): void;
  /** How the next shadow pass is drawn: the still casters kept, the moving ones drawn over them (`ShadowSplit`). */
  readonly shadowSplit: ShadowSplit;
}

/**
 * The sun's shadow map in two parts: what stands still (the track, the land, buildings, trees) drawn once and kept,
 * and what moves with the trains (their cars, the goods riding on them: `movers`) drawn over a copy of it. A frame
 * where only trains moved draws the trains' shadows alone, not the whole map again (a late map's shadow pass was about
 * a third of a frame's JS with trains in sight). The picture is the same: the same casters, drawn the same way, into
 * the same depth map (`movers` drawn after the rest, in a depth test, is as drawn among them). Only for a map up to a
 * phone's (`SPLIT_MAX_SIZE`): the kept depth is a second map's memory.
 */
export interface ShadowSplit {
  /**
   * The next shadow pass: `"all"` (the still casters drawn again and kept, the movers over them), or `"movers"` (the
   * kept still ones copied in, the movers drawn over them; as `"all"` if none are kept). Set by the game each frame it
   * draws the shadow map.
   */
  mode: "all" | "movers";
  /** The casters that move with the trains (each a root: all under it moves). Not kept with the still ones. */
  movers: (() => Iterable<Object3D>) | null;
  /** Shadow passes of each kind (the perf tools' counts). */
  readonly passes: { all: number; movers: number };
}

/** A sky dome coloured by elevation: haze at and below the horizon, rising to pale blue. */
function buildSky(): Mesh {
  const g = new SphereGeometry(SKY_RADIUS, 32, 16);
  const pos = g.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const haze = new Color(HAZE_COLOR);
  const zenith = new Color(SKY_ZENITH);
  const c = new Color();
  for (let i = 0; i < pos.count; i++) {
    const e = Math.max(0, pos.getY(i) / SKY_RADIUS);
    const t = Math.min(1, e / 0.55);
    c.copy(haze).lerp(zenith, t * t * (3 - 2 * t));
    c.toArray(colors, i * 3);
  }
  g.setAttribute("color", new BufferAttribute(colors, 3));
  const sky = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, side: BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  // (Named: it follows the camera, so `skyIntruders` leaves it out.)
  sky.name = "sky";
  return sky;
}

/**
 * The sun's shadow map, made here as three's WebGLShadowMap would make it for a PCF directional light (a depth texture
 * compared in the shader), rather than by three on the first shadow pass. The game skips the first frame's shadow pass
 * (see `Game.frame`), and with no map yet three bound its plain empty texture to every material's `sampler2DShadow`:
 * Chrome refused each of those draws (GL_INVALID_OPERATION, "Mismatch between texture format and sampler type",
 * ~440 on the late map). Made beforehand, the sampler always has a depth texture to compare against.
 */
export function shadowTarget(size: number): WebGLRenderTarget {
  // (three gives every render target a colour attachment; the depth pass needs none, so the smallest renderable one: one
  // byte a texel, not four: 4 MB at 2048², not 16.)
  const target = new WebGLRenderTarget(size, size, { format: RedFormat, generateMipmaps: false });
  const depth = new DepthTexture(size, size, UnsignedIntType);
  depth.name = "sun.shadowMap";
  depth.format = DepthFormat;
  depth.compareFunction = LessEqualCompare;
  depth.minFilter = LinearFilter;
  depth.magFilter = LinearFilter;
  target.depthTexture = depth;
  return target;
}

/** The largest shadow map (px a side) drawn in two parts (`ShadowSplit`): the mobile tier's. */
const SPLIT_MAX_SIZE = 2048;

/** The environment map's cube face size (px): three's default, and on the mobile tier. */
const ENV_SIZE = 256;
const ENV_SIZE_MOBILE = 128;

/** Lights, sky and haze: the world around the toys. */
export function createStage(scene: Scene, renderer: WebGLRenderer, quality: QualitySettings): Stage {
  installHaze();
  const group = new Group();
  scene.add(group);

  let environment: WebGLRenderTarget | null = null;
  const renewEnvironment = () => {
    environment?.dispose();
    const pmrem = new PMREMGenerator(renderer);
    // A soft room's light (at a fifth of its strength, below): half the size on a phone, where its blur hides the
    // difference (a 384 × 512 map, ¼ the memory). The generator's working target and shaders are freed once it's made.
    const room = new RoomEnvironment();
    environment = pmrem.fromScene(room, 0.04, 0.1, 100, { size: quality.tier === "mobile" ? ENV_SIZE_MOBILE : ENV_SIZE });
    scene.environment = environment.texture;
    pmrem.dispose();
    room.dispose();
  };
  renewEnvironment();
  scene.environmentIntensity = 0.22;
  scene.background = new Color(HAZE_COLOR);
  // The land it hazes around is set by the game (see `setHazeLand`).
  scene.fog = hazeFog({ x0: 0, z0: 0, x1: 0, z1: 0 });

  const sky = buildSky();
  group.add(sky);

  // Light: warm afternoon sun, soft sky fill. How dark its shadows are is set in `shadow-strength.ts`.
  const shades = shadowLook();
  const sun = new DirectionalLight(new Color("#ffd2a1"), shades.sun);
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  sun.shadow.bias = -0.00015;
  sun.shadow.normalBias = 0.6;
  sun.shadow.radius = 2.5;
  sun.shadow.blurSamples = 12;
  sun.shadow.intensity = shades.sunShadow;
  const shadowMap = shadowTarget(quality.shadowMapSize);
  sun.shadow.map = shadowMap;
  // (Allocated now, so the first frame binds it: an unallocated one binds as nothing.)
  renderer.initRenderTarget(shadowMap);
  // The still casters' depth, kept between passes (`ShadowSplit`): the same size and format, so it's copied in whole.
  // (Only up to a phone's map, 2048²: 20 MB more on the GPU there, where the shadow pass costs most of the CPU. A
  // desktop's 4096² would be 80 MB more, for a pass its CPU draws quickly: there it's drawn whole, as before.)
  const stillMap = quality.shadowMapSize <= SPLIT_MAX_SIZE ? shadowTarget(quality.shadowMapSize) : null;
  if (stillMap) {
    stillMap.depthTexture!.name = "sun.shadowMap.still";
    renderer.initRenderTarget(stillMap);
  }
  /** Does `stillMap` hold the still casters as the shadow camera sees them now? */
  let stillKept = false;
  const split: ShadowSplit = { mode: "all", movers: null, passes: { all: 0, movers: 0 } };
  // The shadow camera also sees the shadow-only stand-ins (see SHADOW_PROXY_LAYER).
  sun.shadow.camera.layers.enable(SHADOW_PROXY_LAYER);
  // three tests a caster's layers against the view's camera, not the shadow camera: during the shadow pass only, the
  // view's camera sees the stand-ins too. (They still never reach the screen: its list is made before the shadow pass.)
  // (Installed again after a lost context comes back: three makes a new shadow map renderer then.)
  const patchShadows = () => {
    const shadows = renderer.shadowMap;
    const renderShadows = shadows.render.bind(shadows);
    // (The movers, drawn over what's in the map: a holder whose children are they, not their parent (nothing is moved
    // from where it hangs: three's pass reads only `children` and each one's own world matrix); three's clear of the
    // map is skipped for it.)
    const holder = new Group();
    const noClear = () => {};
    const drawMovers = (lights: Parameters<typeof renderShadows>[0], camera: Camera, list: Object3D[]) => {
      holder.children = list;
      const clear = renderer.clear;
      renderer.clear = noClear;
      shadows.needsUpdate = true;
      try {
        renderShadows(lights, holder as unknown as Scene, camera);
      } finally {
        renderer.clear = clear;
        holder.children = [];
      }
    };
    const shown: boolean[] = [];
    renderer.shadowMap.render = (lights, scene, camera) => {
      const had = camera.layers.isEnabled(SHADOW_PROXY_LAYER);
      camera.layers.enable(SHADOW_PROXY_LAYER);
      try {
        const drawing = shadows.enabled && (shadows.autoUpdate || shadows.needsUpdate);
        const movers = drawing && stillMap && split.movers && lights.length === 1 && lights[0] === sun && sun.shadow.map === shadowMap ? [...split.movers()] : null;
        if (!movers) {
          if (drawing) stillKept = false;
          renderShadows(lights, scene, camera);
          return;
        }
        if (split.mode === "movers" && stillKept) {
          // Only the movers moved: the kept still casters copied in, the movers over them.
          renderer.copyTextureToTexture(stillMap!.depthTexture!, shadowMap.depthTexture!);
          split.passes.movers++;
        } else {
          // Everything but the movers, kept; then the movers over it.
          shown.length = 0;
          for (const m of movers) {
            shown.push(m.visible);
            m.visible = false;
          }
          try {
            renderShadows(lights, scene, camera);
          } finally {
            for (let i = 0; i < movers.length; i++) movers[i].visible = shown[i];
          }
          renderer.copyTextureToTexture(shadowMap.depthTexture!, stillMap!.depthTexture!);
          stillKept = true;
          split.passes.all++;
        }
        drawMovers(lights, camera, movers);
      } finally {
        if (!had) camera.layers.disable(SHADOW_PROXY_LAYER);
      }
    };
  };
  patchShadows();
  scene.add(sun);
  scene.add(sun.target);
  scene.add(new HemisphereLight(new Color("#ffeedd"), new Color("#6b4a30"), shades.fill));

  // From the same side as ever (its bearing over the ground: 0.72, 0.48), 55° up: shadows about 0.7× a thing's height
  // (it was 30°, 1.7×: trees' shadows reached well past them), long enough that depth still reads.
  const SUN_ELEVATION = (55 * Math.PI) / 180;
  const bearing = Math.hypot(0.72, 0.48);
  const sunDir = { x: (0.72 / bearing) * Math.cos(SUN_ELEVATION), y: Math.sin(SUN_ELEVATION), z: (0.48 / bearing) * Math.cos(SUN_ELEVATION) };
  const shadowFit = { x: 0, z: 0, radius: 2000 };
  const fitShadow = (x: number, z: number, radius: number) => {
    // (The shadow camera moves: the still casters kept are seen from where it was.)
    stillKept = false;
    shadowFit.x = x;
    shadowFit.z = z;
    shadowFit.radius = radius;
    const dist = 6000;
    sun.position.set(x + sunDir.x * dist, sunDir.y * dist, z + sunDir.z * dist);
    sun.target.position.set(x, 0, z);
    const cam = sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 100;
    cam.far = dist * 2;
    cam.updateProjectionMatrix();
  };
  fitShadow(0, 0, 2000);

  const update = (camera: Camera) => {
    sky.position.copy(camera.position);
    sky.updateMatrixWorld();
  };

  const restored = () => {
    // (The old one's GL objects went with the lost context: dropped, not disposed, which would only warn.)
    environment = null;
    renewEnvironment();
    if (sun.shadow.map === shadowMap) renderer.initRenderTarget(shadowMap);
    if (stillMap) renderer.initRenderTarget(stillMap);
    stillKept = false;
    patchShadows();
  };

  return { group, sun, fitShadow, shadowFit, update, renewEnvironment, restored, shadowSplit: split };
}

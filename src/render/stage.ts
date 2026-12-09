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
import { fitGrid, followGrid, gridCentre, gridEye, lightAxes, SUN_DISTANCE, texelOf, type ShadowGrid } from "./shadow-fit";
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
  /** Fit the sun's shadow camera around an area centred at (x, z), afresh (the still casters' depth kept is dropped). */
  fitShadow(x: number, z: number, radius: number): void;
  /**
   * Follow the view with the sun's shadow camera (see `followGrid`): `"kept"`, `"shifted"` (moved across the light by
   * whole texels: the still casters' depth kept serves, moved with it, and only the strips it uncovers are drawn), or
   * `"refit"` (as `fitShadow`).
   */
  followShadow(x: number, z: number, radius: number): "kept" | "shifted" | "refit";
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
  /**
   * Casters shown since the last shadow pass (by the cull: a tile come into view), drawn over the still casters' depth
   * kept, and kept with it (`ShadowPass` `"added"`). Emptied by every pass. Those under a mover are left to the movers.
   */
  readonly added: Object3D[];
  /** How the next shadow pass would be drawn, as things stand (the game counts it; the pass draws it). */
  plan(): ShadowPass;
  /**
   * The next shadow pass taken as drawn, without drawing it: what it keeps, kept as it would be (the perf tools' runs
   * that skip drawing, counting the passes a phone would draw).
   */
  skip(): void;
  /** Shadow passes of each kind (the perf tools' counts). */
  readonly passes: Record<ShadowPass, number>;
}

/**
 * A shadow pass: `"all"` (every caster drawn), `"shift"` (the still casters' depth kept, moved by whole texels with the
 * shadow camera, the strips it uncovers drawn, and anything `added`), `"added"` (the kept depth with only what came
 * into view drawn over it), `"movers"` (the kept depth as it is); each then with the movers over it.
 */
export type ShadowPass = "all" | "shift" | "added" | "movers";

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
  // From the same side as ever (its bearing over the ground: 0.72, 0.48), 55° up: shadows about 0.7× a thing's height
  // (it was 30°, 1.7×: trees' shadows reached well past them), long enough that depth still reads.
  const SUN_ELEVATION = (55 * Math.PI) / 180;
  const bearing = Math.hypot(0.72, 0.48);
  const sunDir = { x: (0.72 / bearing) * Math.cos(SUN_ELEVATION), y: Math.sin(SUN_ELEVATION), z: (0.48 / bearing) * Math.cos(SUN_ELEVATION) };
  const axes = lightAxes(sunDir);
  const size = quality.shadowMapSize;
  /** Where the shadow camera stands (`ShadowGrid`). */
  let grid: ShadowGrid = fitGrid(0, 0, 2000, size, axes);

  /** Does `stillMap` hold the still casters as the shadow camera sees them now (but for a shift: `keptKa`, `keptKb`)? */
  let stillKept = false;
  /** Where the shadow camera stood, across the light (texels), when `stillMap` was drawn. */
  let keptKa = 0;
  let keptKb = 0;
  const moverSet = new Set<Object3D>();
  const split: ShadowSplit = {
    mode: "all",
    movers: null,
    added: [],
    passes: { all: 0, shift: 0, added: 0, movers: 0 },
    plan: () => {
      if (!stillMap || !split.movers || split.mode === "all" || !stillKept) return "all";
      const du = grid.ka - keptKa;
      const dv = grid.kb - keptKb;
      // (Moved by more than a third of the map: the strips to draw would be most of it.)
      if (Math.abs(du) > size / 3 || Math.abs(dv) > size / 3) return "all";
      if (du !== 0 || dv !== 0) return "shift";
      return split.added.length > 0 ? "added" : "movers";
    },
    skip: () => {
      const pass = split.plan();
      split.passes[pass]++;
      split.added.length = 0;
      if (!stillMap || !split.movers || pass === "movers") return;
      stillKept = true;
      keptKa = grid.ka;
      keptKb = grid.kb;
    },
  };
  // The shadow camera also sees the shadow-only stand-ins (see SHADOW_PROXY_LAYER).
  sun.shadow.camera.layers.enable(SHADOW_PROXY_LAYER);
  // three tests a caster's layers against the view's camera, not the shadow camera: during the shadow pass only, the
  // view's camera sees the stand-ins too. (They still never reach the screen: its list is made before the shadow pass.)
  // (Installed again after a lost context comes back: three makes a new shadow map renderer then.)
  const patchShadows = () => {
    const shadows = renderer.shadowMap;
    const renderShadows = shadows.render.bind(shadows);
    // (Casters drawn over what's in the map: a holder whose children are they, not their parent (nothing is moved
    // from where it hangs: three's pass reads only `children` and each one's own world matrix); three's clear of the
    // map is skipped for it.)
    const holder = new Group();
    const noClear = () => {};
    const drawOver = (lights: Parameters<typeof renderShadows>[0], scene: Scene, camera: Camera) => {
      const clear = renderer.clear;
      renderer.clear = noClear;
      shadows.needsUpdate = true;
      try {
        renderShadows(lights, scene, camera);
      } finally {
        renderer.clear = clear;
      }
    };
    const drawList = (lights: Parameters<typeof renderShadows>[0], camera: Camera, list: Object3D[]) => {
      holder.children = list;
      try {
        drawOver(lights, holder as unknown as Scene, camera);
      } finally {
        holder.children = [];
      }
    };
    const shadowCam = sun.shadow.camera;
    const viewport = sun.shadow.getViewport(0);
    /**
     * The still casters in a strip of the map (texels [x0, x1) × [y0, y1)) drawn: the shadow camera's box narrowed to
     * it (the same depths, and texels where the whole map has them), its viewport to its texels.
     */
    const drawStrip = (lights: Parameters<typeof renderShadows>[0], scene: Scene, camera: Camera, x0: number, x1: number, y0: number, y1: number) => {
      const t = texelOf(grid);
      const r = grid.radius;
      shadowCam.left = -r + x0 * t;
      shadowCam.right = -r + x1 * t;
      shadowCam.bottom = -r + y0 * t;
      shadowCam.top = -r + y1 * t;
      shadowCam.updateProjectionMatrix();
      viewport.set(x0 / size, y0 / size, (x1 - x0) / size, (y1 - y0) / size);
      try {
        drawOver(lights, scene, camera);
      } finally {
        viewport.set(0, 0, 1, 1);
        setBox();
      }
    };
    /** The kept still casters' depth copied into the map, moved by (du, dv) texels; what it doesn't reach cleared. */
    const copyShifted = (du: number, dv: number) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      renderer.setRenderTarget(shadowMap);
      renderer.clear(false, true, false);
      const state = renderer.state;
      state.setScissorTest(false);
      state.bindFramebuffer(gl.READ_FRAMEBUFFER, (renderer.properties.get(stillMap!) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer);
      state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, (renderer.properties.get(shadowMap) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer);
      // Texel i of the map now was texel i + du of the kept one.
      const sx0 = Math.max(0, du);
      const sx1 = size + Math.min(0, du);
      const sy0 = Math.max(0, dv);
      const sy1 = size + Math.min(0, dv);
      gl.blitFramebuffer(sx0, sy0, sx1, sy1, sx0 - du, sy0 - dv, sx1 - du, sy1 - dv, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    };
    const shown: boolean[] = [];
    renderer.shadowMap.render = (lights, scene, camera) => {
      const had = camera.layers.isEnabled(SHADOW_PROXY_LAYER);
      camera.layers.enable(SHADOW_PROXY_LAYER);
      const outer = renderer.getRenderTarget();
      const outerFace = renderer.getActiveCubeFace();
      const outerLevel = renderer.getActiveMipmapLevel();
      try {
        const drawing = shadows.enabled && (shadows.autoUpdate || shadows.needsUpdate);
        const movers = drawing && stillMap && split.movers && lights.length === 1 && lights[0] === sun && sun.shadow.map === shadowMap ? [...split.movers()] : null;
        if (!movers) {
          if (drawing) stillKept = false;
          if (drawing || !shadows.enabled) split.added.length = 0;
          renderShadows(lights, scene, camera);
          return;
        }
        const pass = split.plan();
        split.passes[pass]++;
        if (pass === "movers") {
          // Only the movers moved: the kept still casters copied in, the movers over them.
          renderer.copyTextureToTexture(stillMap!.depthTexture!, shadowMap.depthTexture!);
        } else {
          // The still casters (the movers hidden): all of them drawn, or the kept ones moved, the strips they don't
          // reach and whatever came into view drawn over them; kept.
          shown.length = 0;
          for (const m of movers) {
            shown.push(m.visible);
            m.visible = false;
          }
          try {
            if (pass === "all") renderShadows(lights, scene, camera);
            else {
              const du = grid.ka - keptKa;
              const dv = grid.kb - keptKb;
              if (pass === "shift") {
                copyShifted(du, dv);
                if (du !== 0) drawStrip(lights, scene, camera, du > 0 ? size - du : 0, du > 0 ? size : -du, 0, size);
                if (dv !== 0) drawStrip(lights, scene, camera, 0, size, dv > 0 ? size - dv : 0, dv > 0 ? size : -dv);
              } else renderer.copyTextureToTexture(stillMap!.depthTexture!, shadowMap.depthTexture!);
              // (Not what hangs under a mover: drawn as one, below, never kept. Nor what's since been hidden or taken
              // out of the scene: three's own pass wouldn't draw it.)
              moverSet.clear();
              for (const m of movers) moverSet.add(m);
              let n = 0;
              for (const o of split.added) if (drawnStill(o, moverSet)) split.added[n++] = o;
              split.added.length = n;
              if (n > 0) drawList(lights, camera, split.added);
            }
          } finally {
            for (let i = 0; i < movers.length; i++) movers[i].visible = shown[i];
          }
          renderer.copyTextureToTexture(shadowMap.depthTexture!, stillMap!.depthTexture!);
          stillKept = true;
          keptKa = grid.ka;
          keptKb = grid.kb;
        }
        split.added.length = 0;
        drawList(lights, camera, movers);
      } finally {
        if (!had) camera.layers.disable(SHADOW_PROXY_LAYER);
        renderer.setRenderTarget(outer, outerFace, outerLevel);
      }
    };
  };
  patchShadows();
  scene.add(sun);
  scene.add(sun.target);
  scene.add(new HemisphereLight(new Color("#ffeedd"), new Color("#6b4a30"), shades.fill));

  const shadowFit = { x: 0, z: 0, radius: 2000 };
  /** The shadow camera's box, its whole map's. */
  const setBox = () => {
    const cam = sun.shadow.camera;
    cam.left = -grid.radius;
    cam.right = grid.radius;
    cam.top = grid.radius;
    cam.bottom = -grid.radius;
    cam.near = 100;
    cam.far = SUN_DISTANCE * 2;
    cam.updateProjectionMatrix();
  };
  /** The sun and its shadow camera put where `grid` says. */
  const placeSun = () => {
    gridEye(grid, axes, sun.position);
    sun.target.position.copy(sun.position).addScaledVector(axes.z, -SUN_DISTANCE);
    const centre = gridCentre(grid, axes);
    shadowFit.x = centre.x;
    shadowFit.z = centre.z;
    shadowFit.radius = grid.radius;
  };
  const fitShadow = (x: number, z: number, radius: number) => {
    // (The shadow camera's box changes: the still casters kept are seen from where it was, in its old texels.)
    stillKept = false;
    grid = fitGrid(x, z, radius, size, axes);
    placeSun();
    setBox();
  };
  const followShadow = (x: number, z: number, radius: number) => {
    const kind = followGrid(grid, x, z, radius, axes);
    if (kind === "refit") fitShadow(x, z, radius);
    // (Moved across the light only: the kept still casters' depth serves, moved by as many texels: `plan`.)
    else if (kind === "shifted") placeSun();
    return kind;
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

  return { group, sun, fitShadow, followShadow, shadowFit, update, renewEnvironment, restored, shadowSplit: split };
}

/** Would three's shadow pass draw `o` with the still casters: shown, and all it hangs from, up to the scene, none a mover? */
function drawnStill(o: Object3D, movers: ReadonlySet<Object3D>): boolean {
  for (let x: Object3D | null = o; x; x = x.parent) {
    if (!x.visible || movers.has(x)) return false;
    if ((x as Scene).isScene) return true;
  }
  return false;
}

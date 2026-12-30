import { Color, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial } from "three";
import type { Texture } from "three";
import { withRowColours } from "./row-paint";
import { isRoofPaint, stained } from "./woodblock";
import { withFarGold } from "./far-gold";
import { beechTextures, feltTextures, feltTileTextures, mottleTexture, stitchTexture, type SurfaceTextures } from "./textures";

export interface Materials {
  track: MeshPhysicalMaterial;
  /** Routed grooves and socket holes: bare, slightly darker wood. */
  trackCut: MeshStandardMaterial;
  trackGhost: MeshPhysicalMaterial;
  trackGhostSnap: MeshPhysicalMaterial;
  trackGhostBlocked: MeshPhysicalMaterial;
  /** A piece held in the hand: real wood with an adjustable glowing rim (see `setRim`). */
  held: MeshPhysicalMaterial;
  felt: MeshPhysicalMaterial;
  /** Lighter sage cut-out felt appliqué patches sewn onto open meadows. */
  meadowFelt: MeshPhysicalMaterial;
  /** Darker felt binding strip around the mat's edge, and the cream stitches on it. */
  hemFelt: MeshPhysicalMaterial;
  stitch: MeshStandardMaterial;
  riverFelt: MeshPhysicalMaterial;
  sandFelt: MeshPhysicalMaterial;
  roadFelt: MeshPhysicalMaterial;
  /** Tight contact-grounding rim under terraced hill blocks (vertex-coloured RGBA fade). */
  grounding: MeshBasicMaterial;
  blockWood: MeshStandardMaterial;
  blockTop: MeshStandardMaterial;
  naturalWood: MeshPhysicalMaterial;
  magnet: MeshStandardMaterial;
  nickel: MeshStandardMaterial;
  coal: MeshStandardMaterial;
  glass: MeshPhysicalMaterial;
  /** The painted viaduct under bridge pieces (track geometry's third slot). */
  bridgePaint: MeshPhysicalMaterial;
  /** The stone viaduct's arches (track geometry's fourth slot): sandstone paint. */
  viaductStone: MeshPhysicalMaterial;
  lacquer: (color: string) => MeshPhysicalMaterial;
  /** Lacquer in any colour, taken from the geometry's vertex colours (for merged static scenery). */
  paint: MeshPhysicalMaterial;
  /** Cheaper stand-ins for the scenery around the mat, where distance and haze hide the finer shading. */
  scenery: SceneryMaterials;
  /**
   * Far out, the wood's grain bumps, roughness detail and clear coat (and the lacquer's) are too small to see: drop
   * them for a plain matte finish, and bring them back up close. Cheap to call every frame (does nothing unless
   * `far` changes).
   */
  setFar(far: boolean): void;
}

export interface SceneryMaterials {
  /** Block and tree wood: beech colour, no bump or roughness maps. */
  wood: MeshStandardMaterial;
  /** Green block tops. */
  top: MeshStandardMaterial;
  /** Tree crowns (colour per instance), satin instead of clear-coated lacquer. */
  crown: MeshStandardMaterial;
}

function woodMaterial(t: SurfaceTextures, bump: number): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    map: t.map,
    roughnessMap: t.roughnessMap,
    bumpMap: t.bumpMap,
    bumpScale: bump,
    roughness: 1,
    // A thin satin finish: sheen without mirror-like highlights.
    clearcoat: 0.36,
    clearcoatRoughness: 0.32,
    sheen: 0.15,
    sheenRoughness: 0.6,
    sheenColor: new Color("#fff1dc"),
  });
}

/**
 * The game's materials. `small` (the mobile tier): the felt's maps at half size (see `halved` in textures.ts), a
 * quarter of the memory, the same at play zoom, and the paint without its wood figure (`stained`). (Not the beech: its grain on the track was softer at play zoom.)
 */
export function createMaterials(anisotropy: number, small = false): Materials {
  const beech = beechTextures(anisotropy);
  const track = woodMaterial(beech, 0.6);

  const ghost = (color: string) =>
    new MeshPhysicalMaterial({
      map: beech.map,
      color: new Color(color),
      transparent: true,
      opacity: 0.55,
      roughness: 0.6,
      depthWrite: false,
      emissive: new Color(color),
      emissiveIntensity: 0.15,
    });

  // Keep the same brushed surface on individual pieces and on merged scenery.
  const satinPaint = { roughness: 0.5, clearcoat: 0.36, clearcoatRoughness: 0.32, specularIntensity: 0.7, bumpMap: beech.bumpMap, bumpScale: 0.46 };
  const lacquerCache = new Map<string, MeshPhysicalMaterial>();
  const lacquer = (color: string) => {
    let m = lacquerCache.get(color);
    if (!m) {
      m = new MeshPhysicalMaterial({
        color: new Color(color),
        ...satinPaint,
      });
      // Static scenery batches swap this for `paint` plus vertex colours (one draw call for every colour).
      m.userData.paintColor = color;
      stained(m, beech.map, { plain: small, roof: isRoofPaint(color) });
      lacquerCache.set(color, m);
    }
    return m;
  };

  const trackCut = new MeshStandardMaterial({ map: beech.map, color: new Color("#b49776"), roughness: 0.85, bumpMap: beech.bumpMap, bumpScale: 0.4 });

  const mottle = mottleTexture();
  const feltTiles = feltTileTextures(small);
  const feltMaterial = (color: string, repeat: number, sheen: string, mottleStrength: number, warmth = 0, gold = 0) => {
    const t = feltTextures(anisotropy, color, repeat, feltTiles);
    const m = new MeshPhysicalMaterial({
      // (The felt's colour: its map is a speckle every felt shares.)
      color: t.color,
      map: t.map,
      bumpMap: t.bumpMap,
      bumpScale: 1.6,
      roughness: 1,
      sheen: 0.6,
      sheenRoughness: 0.8,
      sheenColor: new Color(sheen),
    });
    return withFarGold(withWorldMottle(m, mottle, 1400, mottleStrength, warmth), gold);
  };
  // Felt textures tile in uv space: the ground, river and road uvs are in mm / FELT_TILE; the hem strips span 0..1.
  const felt = feltMaterial("#477834", 1, "#8fbf6a", 0.18, 0.55, 1);
  const meadowFelt = feltMaterial("#54883d", 1, "#a0cc76", 0.08, 0, 1);
  const hemFelt = feltMaterial("#2f5223", 24, "#6f9a55", 0.05);
  const riverFelt = feltMaterial("#2a63a0", 1, "#86b4e8", 0.08);
  const roadFelt = feltMaterial("#8d8a82", 1, "#e8e4da", 0.05);
  const sandFelt = feltMaterial("#d9c48f", 1, "#f4e8c4", 0.06);
  const grounding = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const stitch = new MeshStandardMaterial({ map: stitchTexture(anisotropy), transparent: true, alphaTest: 0.3, roughness: 0.9 });
  // Building blocks are bare, unvarnished beech: matte, and a cheap shader for the hundreds on screen.
  const blockWood = new MeshStandardMaterial({ map: beech.map, roughnessMap: beech.roughnessMap, bumpMap: beech.bumpMap, bumpScale: 0.5, roughness: 0.92 });
  // Opaque sage paint: the grain catches light in relief, while the bare sides show its colour.
  const blockTop = withFarGold(stained(new MeshStandardMaterial({ color: new Color("#849e59"), roughness: 0.6, bumpMap: beech.bumpMap, bumpScale: 0.35 }), beech.map, { plain: small }), 0.75);

  const held = withRim(woodMaterial(beech, 0.6));

  // (The land's own finish, so they match it, and share the shaders its blocks wear far out: see `setFar`.)
  const scenery: SceneryMaterials = {
    wood: new MeshStandardMaterial({ map: beech.map, roughness: 0.9 }),
    top: withFarGold(stained(new MeshStandardMaterial({ color: new Color("#849e59"), roughness: 0.65 }), beech.map, { plain: small }), 0.75),
    crown: new MeshStandardMaterial({ roughness: 0.45 }),
  };

  // The detailed materials, and what each wears up close (set back when not far).
  const detailed: MeshStandardMaterial[] = [];
  const close = new Map<MeshStandardMaterial, { bumpMap: Texture | null; roughnessMap: Texture | null; clearcoat: number; sheen: number }>();
  let isFar = false;
  const setFar = (far: boolean) => {
    if (far === isFar) return;
    isFar = far;
    for (const m of [...detailed, ...lacquerCache.values()]) {
      if (!close.has(m)) {
        const p = m as MeshPhysicalMaterial;
        close.set(m, { bumpMap: m.bumpMap, roughnessMap: m.roughnessMap, clearcoat: p.clearcoat ?? 0, sheen: p.sheen ?? 0 });
      }
      const c = close.get(m)!;
      m.bumpMap = far ? null : c.bumpMap;
      m.roughnessMap = far ? null : c.roughnessMap;
      if ((m as MeshPhysicalMaterial).isMeshPhysicalMaterial) {
        (m as MeshPhysicalMaterial).clearcoat = far ? 0 : c.clearcoat;
        (m as MeshPhysicalMaterial).sheen = far ? 0 : c.sheen;
      }
      m.needsUpdate = true;
    }
  };
  const naturalWood = woodMaterial(beech, 0.5);
  const paint = stained(withRowColours(new MeshPhysicalMaterial({ vertexColors: true, ...satinPaint })), beech.map, { shingles: true, plain: small });
  // (Not the felt: its fibre bumps set how light it looks even far out, so dropping them would show as a jump.)
  detailed.push(track, trackCut, held, blockWood, blockTop, naturalWood, paint);

  return {
    setFar,
    held,
    track,
    trackCut,
    trackGhostBlocked: ghost("#ff6b5a"),
    felt,
    meadowFelt,
    hemFelt,
    stitch,
    riverFelt,
    sandFelt,
    roadFelt,
    grounding,
    blockWood,
    blockTop,
    trackGhost: ghost("#ffffff"),
    trackGhostSnap: ghost("#9be37b"),
    naturalWood,
    nickel: new MeshStandardMaterial({ color: "#b7b8b4", metalness: 0.48, roughness: 0.29 }),
    magnet: new MeshStandardMaterial({ color: new Color("#2a2b2e"), metalness: 0.85, roughness: 0.3 }),
    coal: new MeshStandardMaterial({ color: new Color("#302e30"), roughness: 0.51, metalness: 0 }),
    glass: new MeshPhysicalMaterial({ color: new Color("#273941"), roughness: 0.23, clearcoat: 0.65, metalness: 0.2 }),
    lacquer,
    bridgePaint: lacquer("#c8442f"),
    viaductStone: lacquer("#b8b0a2"),
    scenery,
    paint,
  };
}

const RIM_KEY = "rim";

/** Add a fresnel rim glow, driven by `userData.rimColor` / `userData.rimStrength` uniforms. */
function withRim(m: MeshPhysicalMaterial): MeshPhysicalMaterial {
  const uniforms = { rimColor: { value: new Color("#ffffff") }, rimStrength: { value: 0 } };
  m.userData[RIM_KEY] = uniforms;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 rimColor;\nuniform float rimStrength;")
      .replace(
        "#include <opaque_fragment>",
        // not shown: a shader
        "float rimF = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.2);\noutgoingLight += rimColor * rimF * rimStrength;\n#include <opaque_fragment>",
      );
  };
  m.customProgramCacheKey = () => RIM_KEY;
  return m;
}

/**
 * Set the held-piece glow: green when it will snap, red when blocked, off otherwise. The wood takes a light wash of
 * the same colour so the state reads even face-on, where a rim alone is invisible.
 */
export function setRim(m: MeshPhysicalMaterial, color: string, strength: number): void {
  const u = m.userData[RIM_KEY] as { rimColor: { value: Color }; rimStrength: { value: number } } | undefined;
  if (!u) return;
  u.rimColor.value.set(color);
  u.rimStrength.value = strength;
  m.color.set("#ffffff").lerp(u.rimColor.value, Math.min(0.6, strength * 0.5));
}

/** Size (mm) of one felt texture tile on the river and road ribbons. */
export const FELT_TILE = 133;

/**
 * Multiply a material's base colour by a low-frequency noise sampled in world xz (period `scale` mm), so large felt
 * areas vary gently in tone instead of reading as one flat colour. With `warmth`, a broader patch shifts gently between
 * sunlit olive and cool moss using the same noise texture (zero extra textures or draw calls). The strength is a
 * uniform, so felts that differ only in it share one shader program.
 */
export function withWorldMottle<T extends MeshStandardMaterial>(m: T, tex: Texture, scale: number, strength: number, warmth = 0): T {
  const warmCode =
    warmth > 0
      ? `\nfloat patchT = texture2D(mottleMap, vMottleUv * 0.42 + vec2(0.37, 0.71)).r - 0.5;\ndiffuseColor.rgb *= vec3(1.0 + patchT * ${warmth.toFixed(3)}, 1.0 + patchT * ${(warmth * 0.55).toFixed(3)}, 1.0 - patchT * ${(warmth * 0.65).toFixed(3)});`
      : "";
  m.onBeforeCompile = (shader) => {
    shader.uniforms.mottleMap = { value: tex };
    shader.uniforms.mottleStrength = { value: strength * 2 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vMottleUv;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\nvMottleUv = (modelMatrix * vec4(transformed, 1.0)).xz / ${scale.toFixed(1)};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D mottleMap;\nuniform float mottleStrength;\nvarying vec2 vMottleUv;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>\nfloat mottle = texture2D(mottleMap, vMottleUv).r * 0.6 + texture2D(mottleMap, vMottleUv * 3.7).r * 0.4;\ndiffuseColor.rgb *= 1.0 + (mottle - 0.5) * mottleStrength;${warmCode}`,
      );
  };
  m.customProgramCacheKey = () => `mottle-${scale}-${warmth}`;
  return m;
}

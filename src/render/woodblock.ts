import type { Material, MeshStandardMaterial, Texture } from "three";
import { Color } from "three";
import { ROOF_PAINTS, ROW_ROOFS, ROW_SLOTS } from "../props/rows";

/**
 * The fine-woodblock finish: what makes paint look like stain on good timber (bare wood's is in its map:
 * `beechTextures`). All in the materials' own shaders: no texture, draw call or material more.
 */

type Compile = NonNullable<Material["onBeforeCompile"]>;

/** Add to a material's shader, after whatever it does already, under its own program key. */
export function also(m: MeshStandardMaterial, key: string, compile: Compile): void {
  const before = m.onBeforeCompile;
  const was = Object.hasOwn(m, "customProgramCacheKey") ? m.customProgramCacheKey() : "";
  m.onBeforeCompile = (shader, renderer) => {
    before.call(m, shader, renderer);
    compile(shader, renderer);
  };
  m.customProgramCacheKey = () => `${was}|${key}`;
}

const vec = (hex: string): string => {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;
};

/** The beech map's average colour, its channels summed (linear; `beechTextures`): what its grain is measured against. */
const BEECH_MEAN = "1.452";

/**
 * Paint over wood: the beech's figure (`wood`) shows through, laid along each block's longer way by the face it's on,
 * strong in deep colours and faint in pale ones (white paint goes on thicker), and not at all on painted panes. Edges
 * catch a fine line of light. Each building or prop is a shade of its own, by where it stands (only what's drawn in a
 * batch: a train is in this paint too, and would change shade as it ran). Far out (no bump map: see `setFar`) it's plain
 * paint of the same average.
 *
 * `plain` (phones): no figure and no line of light, for what they cost a pixel; the shades and shingles stay.
 * (A plain lacquer that's no roof is then left as it was, sharing three's own program.)
 *
 * `shingles`: the vertex-coloured paint, whose special roofs (`ROOF_PAINTS`, a landmark's `ROW_SLOTS.tiles`) are cut
 * into shingles on their slopes and boards on their flat tops, fading out well before they'd be finer than the pixels. A
 * town house's (`ROW_ROOFS`, `ROW_SLOTS.roof`) is smooth, a few broad boards wide: a street of them, all shingled, was a
 * buzz of lines. `roof`: a lacquer that is all roof, shingled (a kit piece's, drawn in its own lacquer).
 *
 * The vertex-coloured paint's geometry has no uv (`Batcher`): its fine bumps are laid by position, as `mapBoardGrain`
 * lays them on a model.
 */
export function stained<T extends MeshStandardMaterial>(m: T, wood: Texture | null, { shingles = false, plain = false, roof = false } = {}): T {
  const cut = shingles || roof;
  if (plain && !cut) return m;
  const any = (paints: readonly string[]) => paints.map((c) => `all(lessThan(abs(color.rgb - ${vec(c)}), vec3(0.001)))`).join(" || ");
  // (1: shingles. 0.6: a house's smooth boards.)
  const roofs = roof ? "1.0" : `(${any([ROW_SLOTS.tiles, ...Object.values(ROOF_PAINTS)])}) ? 1.0 : (${any([ROW_SLOTS.roof, ...ROW_ROOFS])}) ? 0.6 : 0.0`;
  also(m, `stained${roof ? "-roof" : shingles ? "-shingles" : ""}${plain ? "-plain" : ""}`, (shader) => {
    shader.uniforms.stainWood = { value: wood };
    if (shingles)
      shader.vertexShader = shader.vertexShader.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        #ifdef USE_BUMPMAP
          vBumpMapUv = (bumpMapTransform * vec3(position.x + 0.25 * position.y, position.z + 0.75 * position.y, 1.0)).xy;
        #endif`,
      );
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nvarying float vStainTone;\nvarying vec3 vStainAt;\nvarying vec3 vStainFace;${cut ? "\nflat varying float vStainRoof;" : ""}`)
      .replace("#include <color_vertex>", `#include <color_vertex>${cut ? `\nvStainRoof = ${roofs};` : ""}`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          vStainTone = 0.0;
          #ifdef USE_BATCHING
            vec2 at = batchingMatrix[3].xz;
            vStainTone = fract(sin(dot(floor(at), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          #endif
          vStainAt = position;
          vStainFace = normal;
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform sampler2D stainWood;\nvarying float vStainTone;\nvarying vec3 vStainAt;\nvarying vec3 vStainFace;${cut ? "\nflat varying float vStainRoof;" : ""}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 stainN = normalize(vStainFace);
        ${plain ? "" : FIGURE}
        diffuseColor.rgb *= 1.0 + vStainTone * 0.1;
        ${cut ? SHINGLES : ""}`,
      );
    // (Shingles are oiled, not polished: a varnished roof throws the sun back white.)
    if (cut)
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
        if (vStainRoof > 0.5) {
          material.roughness = max(material.roughness, 0.85);
          material.specularColor *= 0.4;
          #ifdef USE_CLEARCOAT
            material.clearcoat *= 0.15;
          #endif
        }`,
      );
  });
  return m;
}

/** The beech's figure through the paint, and a fine line of light along its edges (see `stained`). */
const FIGURE = `
        #ifdef USE_BUMPMAP
        {
          vec3 n = abs(stainN);
          vec2 uv = (n.y > n.x && n.y > n.z ? vStainAt.xz : n.x > n.z ? vStainAt.zy : vStainAt.xy) / vec2(190.0, 95.0) + vStainTone * 3.7;
          // (One plain sample at its own level: the map's many-tap filtering is for the bare wood, seen edge on.)
          vec2 texels = fwidth(uv) * vec2(1024.0, 256.0);
          float figure = dot(textureLod(stainWood, uv, log2(max(max(texels.x, texels.y), 1.0))).rgb, vec3(1.0)) / ${BEECH_MEAN} - 1.0;
          vec3 c = diffuseColor.rgb;
          float hi = max(c.r, max(c.g, c.b));
          float sat = (hi - min(c.r, min(c.g, c.b))) / max(hi, 0.001);
          float show = mix(0.35, 1.0, smoothstep(0.25, 0.7, sat));
          if (c.b >= c.r && sat < 0.6 && hi > 0.3) show = 0.0; // (a pane's pale blue)
          if (c.g > c.r * 1.35 && c.g > c.b * 2.0) show *= 0.25; // (a lawn)
          diffuseColor.rgb *= clamp(1.0 + figure * 0.68 * show, 0.7, 1.25);
          vec3 v = normalize(vNormal);
          float bend = length(fwidth(v)) / max(length(fwidth(vViewPosition)), 1e-4);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.25 + 0.02, smoothstep(0.3, 0.9, bend) * 0.6);
        }
        #endif`;

/** A course of shingles is 4.2 mm down the slope, a shingle 6.5 mm wide; a flat top's boards are 5 mm; a house's 11.6. */
const SHINGLES = `
        if (vStainRoof > 0.5 && stainN.y > 0.2) {
          bool alongZ = abs(stainN.x) > abs(stainN.z);
          float along = alongZ ? vStainAt.z : vStainAt.x;
          if (vStainRoof < 0.8) {
            float board = along / 11.6;
            float pb = max(fwidth(board), 1e-4);
            float seam = smoothstep(0.468 - pb, 0.485, abs(fract(board) - 0.5));
            diffuseColor.rgb *= 1.0 - seam * 0.2 * (1.0 - smoothstep(0.08, 0.2, pb)) * step(stainN.y, 0.97);
          } else {
            bool flatTop = stainN.y > 0.97;
            float row = flatTop ? vStainAt.x / 5.0 : vStainAt.y / max(sqrt(1.0 - stainN.y * stainN.y), 0.2) / 4.2;
            float course = floor(row);
            float col = flatTop ? 0.0 : along / 6.5 + 0.5 * mod(course, 2.0);
            float pr = max(fwidth(row), 1e-4), pc = max(fwidth(col), 1e-4);
            float up = fract(row), side = abs(fract(col) - 0.5);
            float lip = 1.0 - smoothstep(0.07, 0.07 + pr * 1.5, up);
            float gap = flatTop ? 0.0 : smoothstep(0.455 - pc, 0.47, side);
            float own = fract(sin(dot(vec2(floor(col), course), vec2(41.3, 17.7))) * 9137.3) - 0.5;
            float near = 1.0 - smoothstep(0.15, 0.4, pr);
            diffuseColor.rgb *= 1.0 + near * (0.035 + own * 0.05 + (0.5 - up) * 0.07 - max(lip, gap * 0.7) * 0.18);
          }
        }`;

const ROOFS: ReadonlySet<string> = new Set([...ROW_ROOFS, ...Object.values(ROOF_PAINTS)]);

/** Is this paint only ever a roof's? */
export const isRoofPaint = (colour: string): boolean => ROOFS.has(colour.toLowerCase());

import { Vector4, type MeshStandardMaterial } from "three";
import { farPlots, PLOT_DEPTH, PLOT_WIDTH, type Coast } from "../landscape";
import { also } from "./woodblock";

/**
 * The far shore's golden grass (spec 2026-12-24-far-shore.md, "A look of its own"): the ground's own materials (the
 * felt, its meadow patches, the hills' tops) turn golden on the far shore's plots, by where a point stands in the world.
 * One rectangle, all of it in the shader: no texture, material or draw call more, and the shore's edge is in the sea,
 * so there's no line to see.
 */

/** The far shore's rectangle (x0, z0, x1, z1, mm), for every golden material: nothing till a map with a sea is shown. */
const rect = { value: new Vector4(0, 0, 0, 0) };

/** Say where the far shore is on the map shown (`null`: it has no sea). */
export function setFarGold(c: Coast | null): void {
  const plots = farPlots(c);
  if (plots.length === 0) return void rect.value.set(0, 0, 0, 0);
  const xs = plots.map((p) => p.px);
  const zs = plots.map((p) => p.pz);
  rect.value.set(Math.min(...xs) * PLOT_WIDTH, Math.min(...zs) * PLOT_DEPTH, (Math.max(...xs) + 1) * PLOT_WIDTH, (Math.max(...zs) + 1) * PLOT_DEPTH);
}

/** Make a ground material golden on the far shore, by `strength` (0: as it is, sharing the others' shader program). */
export function withFarGold<T extends MeshStandardMaterial>(m: T, strength = 1): T {
  also(m, "far-gold", (shader) => {
    shader.uniforms.farRect = rect;
    shader.uniforms.farGold = { value: strength };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vFarAt;").replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      {
        vec4 farAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          farAt = instanceMatrix * farAt;
        #endif
        vFarAt = (modelMatrix * farAt).xz;
      }`,
    );
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vFarAt;\nuniform vec4 farRect;\nuniform float farGold;").replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      {
        vec2 farIn = step(farRect.xy, vFarAt) * step(vFarAt, farRect.zw);
        float farLight = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
        diffuseColor.rgb = mix(diffuseColor.rgb, farLight * vec3(1.95, 1.5, 0.5), farIn.x * farIn.y * farGold);
      }`,
    );
  });
  return m;
}

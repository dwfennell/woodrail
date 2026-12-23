import { MeshPhysicalMaterial, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { describe, expect, it } from "vitest";
import { withRowColours } from "./row-paint";
import { richGrain, stained } from "./woodblock";

/** A material's shader as three would hand it over to be changed, changed. */
function compiled(m: MeshPhysicalMaterial): { vertexShader: string; fragmentShader: string; uniforms: Record<string, unknown> } {
  const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  m.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, null as unknown as WebGLRenderer);
  return shader;
}

describe("the fine-woodblock finish", () => {
  // (Each change replaces one of three's own includes: an upgrade that renamed one would drop it without a word.)
  it("finds its places in three's shader, on top of the rows' colours", () => {
    const s = compiled(stained(withRowColours(new MeshPhysicalMaterial({ vertexColors: true })), null, { shingles: true }));
    for (const code of ["varying vec3 vStainAt;", "vStainRoof = (", "vStainAt = position;", "rowColour(vColor.rgb)"]) expect(s.vertexShader).toContain(code);
    for (const code of ["uniform sampler2D stainWood;", "float figure =", "float course =", "material.roughness = max("]) expect(s.fragmentShader).toContain(code);
    expect(s.uniforms).toHaveProperty("stainWood");
    expect(s.uniforms).toHaveProperty("rowVariants");
    expect(compiled(richGrain(new MeshPhysicalMaterial())).fragmentShader).toContain("sampledDiffuseColor.rgb /");
  });

  it("gives each finish a program of its own", () => {
    const paint = () => new MeshPhysicalMaterial();
    const keys = [stained(paint(), null), stained(paint(), null, { plain: true }), stained(paint(), null, { shingles: true }), stained(withRowColours(paint()), null, { shingles: true }), richGrain(paint())].map((m) => m.customProgramCacheKey());
    expect(new Set(keys).size).toBe(keys.length);
  });
});

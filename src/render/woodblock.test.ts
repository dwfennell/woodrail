import { MeshPhysicalMaterial, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { describe, expect, it } from "vitest";
import { withRowColours } from "./row-paint";
import { stained } from "./woodblock";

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
    for (const code of ["varying vec3 vStainAt;", "vStainRoof = ", "vStainAt = position;", "rowColour(vColor.rgb)"]) expect(s.vertexShader).toContain(code);
    for (const code of ["uniform sampler2D stainWood;", "float figure =", "float course =", "float seam =", "material.roughness = max("]) expect(s.fragmentShader).toContain(code);
    expect(s.uniforms).toHaveProperty("stainWood");
    expect(s.uniforms).toHaveProperty("rowVariants");
  });

  it("on a phone, leaves a plain lacquer three's own program", () => {
    const m = new MeshPhysicalMaterial();
    expect(stained(m, null, { plain: true }).customProgramCacheKey()).toBe(new MeshPhysicalMaterial().customProgramCacheKey());
    expect(compiled(stained(new MeshPhysicalMaterial(), null, { plain: true })).vertexShader).toBe(ShaderLib.physical.vertexShader);
  });

  it("shades only what stands still: a train's paint doesn't change as it runs", () => {
    const { vertexShader } = compiled(stained(new MeshPhysicalMaterial(), null));
    const shade = vertexShader.slice(vertexShader.indexOf("vStainTone = 0.0;"), vertexShader.indexOf("vStainAt = position;"));
    expect(shade).toContain("#ifdef USE_BATCHING");
    expect(shade).not.toContain("modelMatrix");
  });

  it("lays the vertex-coloured paint's bumps by position: its geometry has no uv", () => {
    const s = compiled(stained(new MeshPhysicalMaterial({ vertexColors: true }), null, { shingles: true }));
    expect(s.vertexShader).toContain("vBumpMapUv = (bumpMapTransform * vec3(position.x");
  });

  it("gives each finish a program of its own", () => {
    const paint = () => new MeshPhysicalMaterial();
    const keys = [stained(paint(), null), stained(paint(), null, { roof: true, plain: true }), stained(paint(), null, { shingles: true }), stained(withRowColours(paint()), null, { shingles: true })].map((m) => m.customProgramCacheKey());
    expect(new Set(keys).size).toBe(keys.length);
  });
});

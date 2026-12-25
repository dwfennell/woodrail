import { MeshPhysicalMaterial, ShaderLib, Texture, type WebGLRenderer } from "three";
import { describe, expect, it } from "vitest";
import { withWorldMottle } from "./materials";

function compiled(strength: number, warmth = 0) {
  const m = withWorldMottle(new MeshPhysicalMaterial(), new Texture(), 1400, strength, warmth);
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  m.onBeforeCompile(shader as never, null as unknown as WebGLRenderer);
  return { key: m.customProgramCacheKey(), ...shader };
}

/** Felts share a shader program when they differ only in how strongly they're mottled. */
describe("felt mottle", () => {
  it("one program for every strength, each with its own strength", () => {
    const [a, b] = [compiled(0.08), compiled(0.05)];
    expect(a.key).toBe(b.key);
    expect(a.fragmentShader).toBe(b.fragmentShader);
    expect(a.fragmentShader).toContain("* mottleStrength;");
    expect([a.uniforms.mottleStrength.value, b.uniforms.mottleStrength.value]).toEqual([0.16, 0.1]);
  });

  it("the warm felt, whose code differs, keeps a program of its own", () => {
    const [warm, plain] = [compiled(0.18, 0.55), compiled(0.18)];
    expect(warm.fragmentShader).not.toBe(plain.fragmentShader);
    expect(warm.key).not.toBe(plain.key);
  });
});

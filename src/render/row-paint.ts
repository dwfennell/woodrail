import { Color, DataTexture, RedFormat, UnsignedByteType, type Material, type MeshStandardMaterial, type Texture } from "three";
import { ROW_BODIES, ROW_DOORS, ROW_ROOFS, ROW_SECONDS, ROW_SLOTS } from "../props/rows";

/**
 * A town's row buildings coloured as they're drawn: each model is baked once with its slots (body, second body, roof,
 * door) in their stand-in colours (`ROW_SLOTS`), and the paint's vertex shader gives a stand-in vertex the colour of its
 * instance's `variant`, looked up in a small texture (a byte an instance). So a building is kept once, not once for
 * every colour it comes in. No draw call, material or shader program more: every batch in the paint has the lookup,
 * and only the stand-in colours, which nothing else wears, use it.
 */

const vec = (c: string): string => {
  const k = new Color(c);
  return `vec3(${k.r.toFixed(5)}, ${k.g.toFixed(5)}, ${k.b.toFixed(5)})`;
};
const list = (name: string, of: readonly string[]): string => `const vec3 ${name}[${of.length}] = vec3[${of.length}](${of.map(vec).join(", ")});`;

const PARS = `
#ifdef USE_BATCHING
  uniform sampler2D rowVariants;
  ${list("ROW_BODY", ROW_BODIES)}
  ${list("ROW_SECOND", ROW_SECONDS)}
  ${list("ROW_ROOF", ROW_ROOFS)}
  ${list("ROW_DOOR", ROW_DOORS)}
  bool rowSlot(vec3 c, vec3 slot) { vec3 d = abs(c - slot); return max(d.x, max(d.y, d.z)) < 0.001; }
  vec3 rowColour(vec3 c) {
    // (Every stand-in has a channel at full and one at nought: any other paint is let through at once.)
    if (max(c.r, max(c.g, c.b)) < 0.999 || min(c.r, min(c.g, c.b)) > 0.001) return c;
    int slot = rowSlot(c, ${vec(ROW_SLOTS.body)}) ? 0 : rowSlot(c, ${vec(ROW_SLOTS.second)}) ? 1 : rowSlot(c, ${vec(ROW_SLOTS.roof)}) || rowSlot(c, ${vec(ROW_SLOTS.tiles)}) ? 2 : rowSlot(c, ${vec(ROW_SLOTS.door)}) ? 3 : -1;
    if (slot < 0) return c;
    int id = int(getIndirectIndex(gl_DrawID));
    int width = textureSize(rowVariants, 0).x;
    int variant = int(texelFetch(rowVariants, ivec2(id % width, id / width), 0).r * 255.0 + 0.5);
    int body = variant % ${ROW_BODIES.length};
    return slot == 0 ? ROW_BODY[body] : slot == 1 ? ROW_SECOND[body] : slot == 2 ? ROW_ROOF[(variant / ${ROW_BODIES.length}) % ${ROW_ROOFS.length}] : ROW_DOOR[body];
  }
#endif`;

type Lookup = { value: Texture | null };

/** Give the vertex-coloured paint the lookup (once, as it's made). */
export function withRowColours<T extends MeshStandardMaterial>(m: T): T {
  const rowVariants: Lookup = { value: null };
  m.userData.rowVariants = rowVariants;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.rowVariants = rowVariants;
    // (After three's own batching functions, which it calls.)
    shader.vertexShader = shader.vertexShader
      .replace("#include <batching_pars_vertex>", `#include <batching_pars_vertex>${PARS}`)
      .replace("#include <color_vertex>", "#include <color_vertex>\n#ifdef USE_BATCHING\n  vColor.rgb = rowColour(vColor.rgb);\n#endif");
  };
  m.customProgramCacheKey = () => "row-colours";
  return m;
}

/** Does this material colour rows as they're drawn? */
export const coloursRows = (m: Material): boolean => m.userData.rowVariants !== undefined;

/** Texels a row of the lookup. */
const WIDTH = 64;

/** Each instance's `variant`, in one batch (the only one with rows in it), as the paint's shader reads it. */
export class RowVariants {
  private texture: DataTexture | null = null;

  constructor(private readonly material: Material) {}

  /** `capacity`: the most instances the batch has room for (the lookup grows with it). */
  set(instance: number, variant: number, capacity: number): void {
    let data = this.texture?.image.data as Uint8Array | undefined;
    if (!data || data.length < capacity) {
      const grown = new Uint8Array(WIDTH * Math.ceil(capacity / WIDTH));
      if (data) grown.set(data);
      this.texture?.dispose();
      this.texture = new DataTexture(grown, WIDTH, grown.length / WIDTH, RedFormat, UnsignedByteType);
      this.texture.needsUpdate = true;
      (this.material.userData.rowVariants as Lookup).value = this.texture;
      data = grown;
    }
    if (data[instance] === variant) return;
    data[instance] = variant;
    this.texture!.needsUpdate = true;
  }

  get(instance: number): number {
    return (this.texture?.image.data as Uint8Array | undefined)?.[instance] ?? 0;
  }

  dispose(): void {
    const lookup = this.material.userData.rowVariants as Lookup;
    if (lookup.value === this.texture) lookup.value = null;
    this.texture?.dispose();
    this.texture = null;
  }
}

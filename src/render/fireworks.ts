import { BoxGeometry, Color, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, type Scene, Vector3 } from "three";
import type { Flourish } from "./flourishes";

/**
 * Fireworks over a wonder on its day (spec docs/superpowers/specs/2026-11-28-game-arc.md §5, "Its day"): bursts of
 * sparks, one after another, over `at`, for `seconds`. Each burst is a ball of sparks flung out from a point high over
 * the place, slowing, falling and shrinking away. All the sparks are one instanced mesh of tiny unlit cubes (one draw
 * call, no shadow: `shadows: false`), made when it starts and freed when it ends: nothing is kept after.
 */

const BURSTS = 7;
const SPARKS = 36;
const LIFE = 1.6;
const COLOURS = ["#ff5a4e", "#ffd23f", "#5ab0ff", "#7be07b", "#ff8ad8", "#ffffff"];

interface Spark {
  burst: number;
  dir: Vector3;
}

/** A seeded random number source (0…1), so a show looks the same each time. */
function rnd(seed: number): () => number {
  let s = seed * 9301 + 49297;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

export function fireworks(scene: Scene, at: { x: number; y: number; z: number }, seconds = 7, seed = 1): Flourish {
  const R = rnd(seed);
  const n = BURSTS * SPARKS;
  const mesh = new InstancedMesh(new BoxGeometry(3, 3, 3), new MeshBasicMaterial({ toneMapped: false }), n);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = "fireworks";
  // Each burst: when it goes off, where, how big.
  const gap = Math.max(0.3, (seconds - LIFE) / BURSTS);
  const bursts = Array.from({ length: BURSTS }, (_, i) => ({
    t: 0.4 + i * gap,
    x: at.x + (R() - 0.5) * 260,
    y: at.y + 190 + R() * 110,
    z: at.z + (R() - 0.5) * 200,
    r: 70 + R() * 50,
  }));
  const sparks: Spark[] = [];
  const colour = new Color();
  for (let b = 0; b < BURSTS; b++) {
    const c = COLOURS[(b + seed) % COLOURS.length];
    for (let i = 0; i < SPARKS; i++) {
      // Spread round a ball (a golden-angle spiral, a little jitter).
      const y = 1 - (2 * (i + 0.5)) / SPARKS;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.39996 + R() * 0.3;
      sparks.push({ burst: b, dir: new Vector3(Math.cos(a) * r, y, Math.sin(a) * r) });
      mesh.setColorAt(b * SPARKS + i, colour.set(i % 5 === 0 ? "#ffffff" : c));
    }
  }
  const m = new Matrix4();
  const hidden = new Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, hidden);
  scene.add(mesh);
  let t = 0;
  return {
    shadows: false,
    update(dt: number): boolean {
      t += dt;
      for (let i = 0; i < n; i++) {
        const s = sparks[i];
        const b = bursts[s.burst];
        const age = t - b.t;
        if (age < 0 || age > LIFE) {
          mesh.setMatrixAt(i, hidden);
          continue;
        }
        // Flung out fast and slowing, falling as it goes, shrinking away at the end.
        const f = age / LIFE;
        const out = b.r * (1 - (1 - f) * (1 - f));
        const size = f < 0.7 ? 1 : 1 - (f - 0.7) / 0.3;
        m.makeScale(size, size, size).setPosition(b.x + s.dir.x * out, b.y + s.dir.y * out - 40 * f * f, b.z + s.dir.z * out);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      return t < seconds;
    },
    dispose(): void {
      scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
      mesh.dispose();
    },
  };
}

import { PerspectiveCamera, Scene, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { SecretSite } from "../landscape";
import { Flourishes } from "../render/flourishes";
import { DAY_SECONDS, dayTarget, WonderDay } from "./wonder-day";

/** A stand-in for what the scene uses of the game: the director's glides counted, listeners kept. */
function stage() {
  const listeners = new Map<string, Set<() => void>>();
  const on = {
    addEventListener: (t: string, f: () => void) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(f),
    removeEventListener: (t: string, f: () => void) => void listeners.get(t)?.delete(f),
  };
  const fire = (t: string) => {
    for (const f of [...(listeners.get(t) ?? [])]) f();
  };
  const glides: { target: Vector3; distance: number }[] = [];
  let cancels = 0;
  const camera = new PerspectiveCamera();
  camera.position.set(0, 800, 800);
  const game = {
    director: { glideTo: (target: Vector3, distance: number) => void glides.push({ target: target.clone(), distance }), cancel: () => void cancels++ },
    flourishes: new Flourishes(),
    scene: new Scene(),
    camera,
    controls: { target: new Vector3(), ...on },
    renderer: { domElement: on },
  };
  // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the game's parts the scene touches.
  const day = new WonderDay(game as any);
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 30) game.flourishes.update(1 / 30);
  };
  return { game, day, glides, cancels: () => cancels, fire, run, listeners };
}

const summit = (): SecretSite => ({ id: 3, kind: "summit", piece: { x: 400, z: -200, heading: 0 }, plot: { px: 1, pz: 0 }, found: true, stage: 4 });

describe("a wonder's day: its opening scene", () => {
  it("plays once: three shots of the hotel, fireworks over it, then everything it put up is gone", () => {
    const s = stage();
    const site = summit();
    expect(s.day.play(site)).toBe(true);
    expect(site.day).toBe(true);
    expect(s.day.busy).toBe(true);
    s.run(1);
    expect(s.game.scene.getObjectByName("fireworks")).toBeDefined();
    s.run(DAY_SECONDS);
    expect(s.glides).toHaveLength(3);
    // Every shot looks at the hotel, on its peak's top.
    const at = dayTarget(site);
    for (const g of s.glides) expect(g.target.distanceTo(at)).toBeLessThan(1e-6);
    expect(at.y).toBeGreaterThan(144);
    // Played out: no flourish left (no frames asked for), the fireworks gone, the listeners off.
    expect(s.day.busy).toBe(false);
    expect(s.game.flourishes.count).toBe(0);
    expect(s.game.scene.getObjectByName("fireworks")).toBeUndefined();
    expect([...s.listeners.values()].every((l) => l.size === 0)).toBe(true);
    // Never again (as after a reload: `day` is saved).
    expect(s.day.play(site)).toBe(false);
    expect(s.game.flourishes.count).toBe(0);
  });

  it("a tap on the view ends it where it is: the glide stopped, the fireworks gone", () => {
    const s = stage();
    let ended = 0;
    s.day.play(summit(), () => ended++);
    s.run(1);
    expect(s.glides).toHaveLength(1);
    s.fire("pointerdown");
    expect(s.cancels()).toBe(1);
    s.run(0.1);
    expect(ended).toBe(1);
    expect(s.day.busy).toBe(false);
    expect(s.game.flourishes.count).toBe(0);
    expect(s.game.scene.getObjectByName("fireworks")).toBeUndefined();
    // No later shot.
    s.run(DAY_SECONDS);
    expect(s.glides).toHaveLength(1);
  });

  it("a finger or mouse moving the view ends it too", () => {
    const s = stage();
    s.day.play(summit());
    s.run(3);
    s.fire("start");
    s.run(0.1);
    expect(s.day.busy).toBe(false);
    expect(s.glides).toHaveLength(2);
  });
});

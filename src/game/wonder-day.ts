import { Vector3 } from "three";
import { frameOf, frameToWorld, type SecretSite } from "../landscape";
import { fireworks } from "../render/fireworks";
import type { Flourish } from "../render/flourishes";
import type { Game } from "./game";
import { siteLevel } from "./secrets";

/**
 * A wonder's day (spec docs/superpowers/specs/2026-11-28-game-arc.md §3.1 "Its day", §5): the scene played once as its
 * last stage is done. Three shots of it by the camera director (a glide in, a low turn round it, a pull back to see it
 * on its peak), fireworks over it all the while, about 8 seconds. A tap, or a finger or mouse on the view, ends it where
 * it is. Marked played on its site (`SecretSite.day`, saved), so it's never played again, on load or after.
 *
 * It costs frames only while it plays: the director's glides and the fireworks (a flourish) ask for them, and both stop
 * with it. Its hotel's lit windows and flags are its last stage's model (src/catalogue/assets/secrets.ts).
 */

/** How long the day's scene runs, in seconds. */
export const DAY_SECONDS = 8;

/** The shots: when each starts (s), how far, how steep, how far round from the view as it began, how long. */
const SHOTS: readonly { at: number; distance: number; phi: number; turn: number; duration: number }[] = [
  { at: 0, distance: 900, phi: 1.05, turn: 0, duration: 2.2 },
  { at: 2.4, distance: 520, phi: 1.22, turn: 0.9, duration: 3 },
  { at: 5.6, distance: 1150, phi: 0.95, turn: 1.3, duration: 2.2 },
];

/** Where a site's wonder stands, in the world: its middle, a little over its peak's top. */
export function dayTarget(site: SecretSite): Vector3 {
  const p = frameToWorld(frameOf(site.piece), 0, -70);
  return new Vector3(p.x, siteLevel(site) + 50, p.z);
}

export class WonderDay {
  private playing: { flourish: Flourish; done: boolean } | null = null;
  private readonly skip = () => this.stop();

  constructor(private readonly game: Pick<Game, "director" | "flourishes" | "scene" | "camera" | "controls" | "renderer">) {}

  /** Is a day's scene playing? */
  get busy(): boolean {
    return this.playing !== null;
  }

  /**
   * Play `site`'s day, once: marks it played (the caller saves). Returns false if it had been (nothing played).
   * `ended`: called as it ends, played out or skipped.
   */
  play(site: SecretSite, ended?: () => void): boolean {
    if (site.day) return false;
    site.day = true;
    this.show(dayTarget(site), site.id + 1, ended);
    return true;
  }

  /**
   * The scene itself, over `target` (the first train over the Bridge to the Far Shore has it too): `near` times as far
   * off, for something bigger than a hotel. Whoever calls it sees that it's shown once.
   */
  show(target: Vector3, seed: number, ended?: () => void, near = 1): void {
    this.stop();
    const g = this.game;
    const theta0 = Math.atan2(g.camera.position.x - g.controls.target.x, g.camera.position.z - g.controls.target.z);
    const show = fireworks(g.scene, target, DAY_SECONDS - 0.5, seed);
    let t = 0;
    let next = 0;
    const state = { flourish: null as unknown as Flourish, done: false };
    state.flourish = {
      shadows: false,
      update: (dt) => {
        if (state.done) return false;
        t += dt;
        while (next < SHOTS.length && t >= SHOTS[next].at) {
          const s = SHOTS[next++];
          g.director.glideTo(target, s.distance * near, { phi: s.phi, theta: theta0 + s.turn, duration: s.duration });
        }
        show.update(dt);
        return t < DAY_SECONDS;
      },
      dispose: () => {
        state.done = true;
        show.dispose();
        g.renderer.domElement.removeEventListener("pointerdown", this.skip, true);
        g.controls.removeEventListener("start", this.skip);
        if (this.playing === state) this.playing = null;
        ended?.();
      },
    };
    this.playing = state;
    g.renderer.domElement.addEventListener("pointerdown", this.skip, true);
    g.controls.addEventListener("start", this.skip);
    g.flourishes.add(state.flourish);
  }

  /** End the scene playing (if one is) where it is: its fireworks gone, the camera left as it is. */
  stop(): void {
    const p = this.playing;
    if (!p || p.done) return;
    p.done = true;
    this.game.director.cancel();
  }
}

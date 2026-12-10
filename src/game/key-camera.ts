import { type PerspectiveCamera, Spherical, Vector3 } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { CameraDirector } from "./camera-director";

/** Keys that pan the view, and which way. */
type PanKey = "f" | "b" | "l" | "r" | "ccw" | "cw" | "up" | "down" | "fast";

const PAN_KEYS: Record<string, PanKey> = {
  w: "f",
  s: "b",
  a: "l",
  d: "r",
  arrowup: "f",
  arrowdown: "b",
  arrowleft: "l",
  arrowright: "r",
  // Q and E turn the view round the point it looks at.
  q: "ccw",
  e: "cw",
  // R and F tilt it (when they aren't turning or flipping a selected piece: see `Game.keysTaken`).
  r: "up",
  f: "down",
  shift: "fast",
};

/** Key panning covers this many camera-distances a second (so it feels the same at any zoom), easing in this long (s). */
const KEY_PAN_SPEED = 0.9;
const KEY_PAN_EASE = 0.12;
/** Q / E turning speed (radians per second; Shift for faster). */
const KEY_TURN_SPEED = 1.6;
/** R / F tilting speed (radians per second), and the most top-down it goes (as a finger tilt). */
const KEY_TILT_SPEED = 0.8;
const KEY_TILT_MIN = 0.12;

/** Is the user typing into a text field (where keys aren't for the game)? */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/**
 * The view moved by keys (desktop): WASD / arrows pan it along the ground, Q and E turn it, R and F tilt it, each
 * easing up to speed and back to rest. `step` runs once a frame (from `Game.frame`): no allocation, and nothing but a
 * few checks while no key is held and it's at rest.
 */
export class KeyCamera {
  /** Pan keys held now (forward, back, left, right), and the pan's current velocity (world mm/s). */
  private readonly panKeys = new Set<PanKey>();
  private turnVelocity = 0;
  private tiltVelocity = 0;
  private readonly panVelocity = new Vector3();
  private readonly panDir = new Vector3();
  private readonly panSide = new Vector3();
  private readonly tiltOffset = new Vector3();
  private readonly tiltSph = new Spherical();

  /**
   * `keysTaken`: are R and F wanted for something else just now (a selected or held piece)? `panned`: a pan key went
   * down (panning leaves a followed train; turning keeps following it).
   */
  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly controls: OrbitControls,
    private readonly director: CameraDirector,
    keysTaken: () => boolean,
    panned: () => void,
  ) {
    window.addEventListener("keydown", (e) => {
      const key = PAN_KEYS[e.key.toLowerCase()];
      if (!key || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if ((key === "up" || key === "down") && keysTaken()) return;
      e.preventDefault(); // arrows would scroll the page
      this.panKeys.add(key);
      if (key === "f" || key === "b" || key === "l" || key === "r") panned();
    });
    window.addEventListener("keyup", (e) => {
      const key = PAN_KEYS[e.key.toLowerCase()];
      if (key) this.panKeys.delete(key);
    });
    window.addEventListener("blur", () => this.panKeys.clear());
  }

  /** Move the view along the ground with the pan keys: easing up to speed and back to rest, faster zoomed out. */
  step(dt: number): void {
    this.keyTurn(dt);
    this.keyTilt(dt);
    const k = this.panKeys;
    const forward = (k.has("f") ? 1 : 0) - (k.has("b") ? 1 : 0);
    const side = (k.has("r") ? 1 : 0) - (k.has("l") ? 1 : 0);
    if (forward === 0 && side === 0 && this.panVelocity.lengthSq() < 1) {
      this.panVelocity.set(0, 0, 0);
      return;
    }
    if (forward !== 0 || side !== 0) this.director.cancel();
    // Forward is the way the camera looks, flattened onto the ground.
    this.camera.getWorldDirection(this.panDir);
    this.panDir.y = 0;
    if (this.panDir.lengthSq() < 1e-6) this.panDir.set(0, 0, -1);
    this.panDir.normalize();
    this.panSide.set(-this.panDir.z, 0, this.panDir.x);
    const speed = KEY_PAN_SPEED * this.camera.position.distanceTo(this.controls.target) * (k.has("fast") ? 2.5 : 1);
    const goalX = (this.panDir.x * forward + this.panSide.x * side) * speed;
    const goalZ = (this.panDir.z * forward + this.panSide.z * side) * speed;
    const ease = 1 - Math.exp(-dt / KEY_PAN_EASE);
    this.panVelocity.x += (goalX - this.panVelocity.x) * ease;
    this.panVelocity.z += (goalZ - this.panVelocity.z) * ease;
    const dx = this.panVelocity.x * dt;
    const dz = this.panVelocity.z * dt;
    this.controls.target.x += dx;
    this.controls.target.z += dz;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
  }

  /** Turn the view round the point it looks at with Q and E, easing up to speed and back to rest. */
  private keyTurn(dt: number): void {
    const k = this.panKeys;
    const turn = (k.has("cw") ? 1 : 0) - (k.has("ccw") ? 1 : 0);
    if (turn === 0 && Math.abs(this.turnVelocity) < 1e-3) {
      this.turnVelocity = 0;
      return;
    }
    if (turn !== 0) this.director.cancel();
    const goal = turn * KEY_TURN_SPEED * (k.has("fast") ? 2 : 1);
    this.turnVelocity += (goal - this.turnVelocity) * (1 - Math.exp(-dt / KEY_PAN_EASE));
    const a = this.turnVelocity * dt;
    const t = this.controls.target;
    const dx = this.camera.position.x - t.x;
    const dz = this.camera.position.z - t.z;
    const c = Math.cos(a);
    const s = Math.sin(a);
    this.camera.position.x = t.x + dx * c + dz * s;
    this.camera.position.z = t.z - dx * s + dz * c;
    this.camera.lookAt(t);
  }

  /** Tilt the view with R (toward looking straight down) and F (toward the horizon), within the camera's limits. */
  private keyTilt(dt: number): void {
    const k = this.panKeys;
    const tilt = (k.has("down") ? 1 : 0) - (k.has("up") ? 1 : 0);
    if (tilt === 0 && Math.abs(this.tiltVelocity) < 1e-3) {
      this.tiltVelocity = 0;
      return;
    }
    if (tilt !== 0) this.director.cancel();
    const goal = tilt * KEY_TILT_SPEED * (k.has("fast") ? 2 : 1);
    this.tiltVelocity += (goal - this.tiltVelocity) * (1 - Math.exp(-dt / KEY_PAN_EASE));
    const t = this.controls.target;
    this.tiltOffset.subVectors(this.camera.position, t);
    this.tiltSph.setFromVector3(this.tiltOffset);
    this.tiltSph.phi = Math.min(this.controls.maxPolarAngle, Math.max(KEY_TILT_MIN, this.controls.minPolarAngle, this.tiltSph.phi + this.tiltVelocity * dt));
    this.tiltOffset.setFromSpherical(this.tiltSph);
    this.camera.position.copy(t).add(this.tiltOffset);
    this.camera.lookAt(t);
  }
}

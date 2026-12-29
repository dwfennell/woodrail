/**
 * When the browser can't start 3D drawing at all (WebGL 2: most often hardware acceleration switched off, or a driver
 * the browser won't use), the game can't draw a thing. Instead of a blank page and a crash report (three reports
 * 2026-11 to 2026-12: Firefox and Chrome on Windows, Chrome on Linux), a card saying so and what to try.
 */

import { earlyWords } from "../i18n/early";

/** A canvas as far as the check needs one. */
export interface ProbeCanvas {
  getContext(id: "webgl2"): unknown;
}

/**
 * Can WebGL 2 start here? Asked of a canvas of its own (the game's isn't touched), which is let go at once: a page
 * may hold only so many contexts.
 */
export function webglWorks(make: () => ProbeCanvas = () => document.createElement("canvas")): boolean {
  const gl = make().getContext("webgl2") as { getExtension?(name: string): { loseContext?(): void } | null } | null;
  if (!gl) return false;
  gl.getExtension?.("WEBGL_lose_context")?.loseContext?.();
  return true;
}

/** The card, over the loading screen, with a Reload button. */
export function showNoWebgl(reload: () => void = () => location.reload()): HTMLDivElement {
  // (Shown before the language is fetched: early.ts.)
  const { code, words } = earlyWords();
  const r = document.createElement("div");
  r.lang = code;
  r.className = "gl-lost";
  r.setAttribute("role", "alertdialog");
  r.setAttribute("aria-labelledby", "no-webgl-title");
  const card = document.createElement("div");
  card.className = "gl-lost-card";
  const h = document.createElement("h2");
  h.id = "no-webgl-title";
  h.textContent = words.no3d;
  const p = document.createElement("p");
  p.textContent = words.no3dHow;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip primary";
  b.textContent = words.reload;
  b.addEventListener("click", reload);
  card.append(h, p, b);
  r.append(card);
  document.body.append(r);
  b.focus();
  return r;
}

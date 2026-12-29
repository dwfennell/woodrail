// The boot guard: inlined into index.html's <head> (vite.config.ts, `bootGuard`), ahead of the game's own scripts.
//
// The game's entry script imports a dozen chunks before any of its code runs. If one of them can't be fetched (GitHub
// Pages answers 503 for a moment while a deploy goes out, or the connection drops), the browser gives up on the whole
// script: nothing of the game runs, and the loading screen would sit there with its bar at the start, saying nothing.
// The browser fires `error` on the <script type="module"> element then; this catches it (in the capture phase, as an
// element's error doesn't bubble), reloads the page a few times with a growing wait, and after that says so on the
// loading screen with a button to reload.
//
// It must stand alone (no imports but early.ts, a few sentences and which language to say them in, which imports
// nothing): it's compiled on its own into an inline script. The game clears the count of
// tries once its entry runs (`bootStarted`, main.ts).

import { earlyWords } from "./i18n/early";

/** sessionStorage: how many times in a row the page was reloaded because the game's scripts couldn't be fetched. */
export const BOOT_TRIES_KEY = "woodrail.bootTries";

/** The waits before each reload (ms); once they're used up, the page asks instead. */
export const RELOAD_WAITS_MS = [800, 2500, 6000] as const;

/** After `tries` reloads in a row: reload again after a wait, or stop and ask. */
export function nextStep(tries: number): { reloadIn: number } | "ask" {
  return tries < RELOAD_WAITS_MS.length ? { reloadIn: RELOAD_WAITS_MS[tries] } : "ask";
}

/** Did this error event come from a module script (the game's entry, or one of its imports) failing to load? */
export function isModuleScriptFailure(target: EventTarget | null): boolean {
  const el = target as { tagName?: unknown; type?: unknown } | null;
  return !!el && typeof el.tagName === "string" && el.tagName.toUpperCase() === "SCRIPT" && el.type === "module";
}

function readTries(storage: Storage | null): number {
  try {
    const n = Number(storage?.getItem(BOOT_TRIES_KEY) ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

function writeTries(storage: Storage | null, n: number): void {
  try {
    if (n > 0) storage?.setItem(BOOT_TRIES_KEY, String(n));
    else storage?.removeItem(BOOT_TRIES_KEY);
  } catch {
    // No session storage: each failure counts as the first (at worst, a reload every 0.8 s until one gets through).
  }
}

function sessionStore(win: Window): Storage | null {
  try {
    return win.sessionStorage;
  } catch {
    return null;
  }
}

/** The game's entry ran: its scripts were all fetched, so the next failure starts counting afresh. */
export function bootStarted(win: Window = window): void {
  writeTries(sessionStore(win), 0);
}

/** Say on the loading screen that the game couldn't be fetched, with a button to reload. */
function ask(win: Window, reload: () => void): void {
  const doc = win.document;
  const show = (): void => {
    const box = doc.querySelector("#loading > div");
    if (!box || box.querySelector(".boot-failed")) return;
    const { code, words } = earlyWords(win);
    const note = doc.createElement("p");
    note.className = "boot-failed";
    note.textContent = words.noGame;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "load-retry";
    button.textContent = words.tapToReload;
    note.lang = button.lang = code;
    button.addEventListener("click", reload);
    box.append(note, button);
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", show);
  else show();
}

/** Watch for the game's scripts failing to load (once; later failures while it's handled are ignored). */
export function installBootGuard(win: Window = window): void {
  let handled = false;
  win.addEventListener(
    "error",
    (e) => {
      if (handled || !isModuleScriptFailure(e.target)) return;
      handled = true;
      const storage = sessionStore(win);
      const tries = readTries(storage);
      const step = nextStep(tries);
      const reload = (): void => {
        writeTries(storage, tries + 1);
        win.location.reload();
      };
      if (step === "ask") {
        // A tap starts a fresh round of tries.
        ask(win, () => {
          writeTries(storage, 0);
          win.location.reload();
        });
      } else win.setTimeout(reload, step.reloadIn);
    },
    true,
  );
}

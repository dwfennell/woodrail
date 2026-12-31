import type * as DispatcherModule from "./dispatcher";

/**
 * The train dispatcher's code (`dispatcher.ts` with its stretch search and plan-ahead: about 115 KB), loaded on its
 * own, not in the first download: it's a beta, off unless a player turns it on, so most players never run it. Asked
 * for when a game has it on (`Traffic.useStepIn`, `Traffic.useDispatcher`), and there before it first acts: it steps
 * in only once a train has stood stuck for a while. Tests load it in their setup (`src/test-setup.ts`), so
 * `useDispatcher(true)` takes effect at once there, as it always did.
 */
let loaded: typeof DispatcherModule | null = null;
let loading: Promise<void> | null = null;
/** After a fetch that failed for good (offline): not asked for again before this (ms on the clock). */
let notBefore = 0;

/** Fetch attempts before giving up, and the wait before the first retry (doubling after), as the save's schemas. */
const ATTEMPTS = 4;
const FIRST_RETRY_MS = 500;
/** How long a failed load is left alone before `loadDispatcher` tries again (ms): a stuck train asks every tick. */
const RETRY_AFTER_MS = 30_000;

/**
 * Load the dispatcher (once), retrying a failed fetch with backoff. Rejects if it can't be had; a failure is forgotten
 * after `RETRY_AFTER_MS`, so asking again then tries again (until then, the same rejection).
 */
export function loadDispatcher(fetch: () => Promise<typeof DispatcherModule> = () => import("./dispatcher"), retryMs = FIRST_RETRY_MS, now: () => number = Date.now): Promise<void> {
  if (loaded) return Promise.resolve();
  // (One fetch at a time; one that failed for good stands as the answer until `notBefore`.)
  if (loading && (notBefore === 0 || now() < notBefore)) return loading;
  notBefore = 0;
  const p = (async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        loaded = await fetch();
        return;
      } catch (e) {
        if (attempt >= ATTEMPTS) {
          notBefore = now() + RETRY_AFTER_MS;
          throw e;
        }
        await new Promise((r) => setTimeout(r, retryMs * 2 ** (attempt - 1)));
      }
    }
  })();
  // (Its callers ask and go on: a failure is theirs to read if they wait on it, never an unhandled rejection.)
  p.catch(() => {});
  loading = p;
  return p;
}

/** The dispatcher's module if it has loaded (`loadDispatcher`), else null. */
export function dispatcherModule(): typeof DispatcherModule | null {
  return loaded;
}

/** For tests: forget a load (as a page that never asked). */
export function forgetDispatcherForTest(): typeof DispatcherModule | null {
  const was = loaded;
  loaded = null;
  loading = null;
  notBefore = 0;
  return was;
}

/** For tests: put back what `forgetDispatcherForTest` took. */
export function restoreDispatcherForTest(mod: typeof DispatcherModule | null): void {
  loaded = mod;
  loading = null;
  notBefore = 0;
}

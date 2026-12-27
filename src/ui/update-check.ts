// Tells a running game that a newer build has been deployed: it reads version.json (written by `vite build`) when
// the tab comes back into view, never more than every few minutes, and costs nothing in between nor while it's hidden.

/** At most one check this often (ms). */
export const MIN_GAP_MS = 10 * 60 * 1000;

/** What version.json holds. */
export interface VersionInfo {
  build?: unknown;
  commit?: unknown;
  builtAt?: unknown;
}

/** Time for another check? (The first, with no earlier check, always is.) */
export function shouldCheck(now: number, lastCheckedAt: number | null, minGapMs = MIN_GAP_MS): boolean {
  return lastCheckedAt === null || now - lastCheckedAt >= minGapMs;
}

/** The fetched build is a real id, and not this one. */
export function isNewer(current: string, fetched: VersionInfo | null | undefined): boolean {
  const build = fetched?.build;
  return typeof build === "string" && build !== "" && build !== current;
}

/**
 * A newer build found: take it at once, with no ask? Only on the title screen with nothing open over it (Your games, the
 * new-game page): no game to save, and nothing the player was in the middle of. In play, Update is offered instead, and
 * where a newer tab has the railway (`elsewhere`: `persist/page-claim.ts`): this page loading again would take it back.
 */
export function updateQuietly(at: { playing: boolean; titleShown: boolean; sheetOpen: boolean; elsewhere: boolean }): boolean {
  return !at.playing && at.titleShown && !at.sheetOpen && !at.elsewhere;
}

export interface UpdateCheckOptions {
  currentBuild: string;
  /** Called once, with the new build's id, and only with the page in view. */
  onNewVersion: (build: string) => void;
}

/** Start watching for a newer deploy. Returns a function that stops it. Does nothing in dev and tests (no build id). */
export function startUpdateCheck({ currentBuild, onNewVersion }: UpdateCheckOptions): () => void {
  if (!currentBuild) return () => {};
  let last: number | null = null;
  let done = false;
  let timer = 0;

  const stop = (): void => {
    done = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onFocus);
  };
  async function check(): Promise<void> {
    const now = Date.now();
    if (done || !shouldCheck(now, last)) return;
    last = now;
    try {
      // Relative, so it works under a sub-path; no-store, so a cached copy never hides a new deploy.
      const res = await fetch("version.json", { cache: "no-store" });
      if (!res.ok) return;
      const info = (await res.json()) as VersionInfo;
      if (done || !isNewer(currentBuild, info)) return;
      // (Hidden as the answer came: asked again as soon as it's looked at.)
      if (hidden()) {
        last = null;
        return;
      }
      stop();
      onNewVersion(info.build as string);
    } catch {
      // Offline, or no version.json here: try again next time.
    }
  }
  const hidden = (): boolean => document.visibilityState === "hidden";
  function onVisible(): void {
    if (!hidden()) void check();
  }
  function onFocus(): void {
    void check();
  }
  // One check after a while, for a tab that stays in view; each one books the next. Hidden, it isn't made: a forgotten
  // tab would load itself again behind the one being played. It's due, then, as the tab comes back into view.
  const later = (): void => {
    timer = window.setTimeout(() => {
      if (!hidden()) void check();
      if (!done) later();
    }, MIN_GAP_MS);
  };

  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onFocus);
  later();
  return stop;
}

/**
 * Two tabs of the game over one storage: the newest has the railway. Each page writes its own mark as it loads, before
 * it reads anything (`claimPage`), and one that finds another's there writes nothing more of the railway: not over what
 * the newer page has saved, nor into the keys of another game opened there since (`openElsewhere`, asked before every
 * write: one short read).
 *
 * Claimed only as a page loads, never as one is come back to: an old tab has an old railway in play. A reload is a page
 * of its own, and the one before it is gone by then.
 */

const PAGE_KEY = "woodrail.page";

/** The mark in storage once this page had loaded: its own, or (no room for it) what was there. Null: none, never asked. */
let mine: string | null = null;

function mark(): string | null {
  try {
    return localStorage.getItem(PAGE_KEY);
  } catch {
    return null;
  }
}

/** This page has the railway now. Before it reads or writes any of it. */
export function claimPage(): void {
  try {
    localStorage.setItem(PAGE_KEY, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  } catch {
    // No storage, or no room: only a mark that changes from now on is another page's.
  }
  mine = mark();
}

/**
 * Has a page loaded since this one taken the railway? Not when it can't be told: no mark (the storage cleared, or
 * blocked), or this page never claimed one, so a page on its own never stops saving.
 */
export function openElsewhere(): boolean {
  if (mine === null) return false;
  const now = mark();
  return now !== null && now !== mine;
}

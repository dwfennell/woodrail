/**
 * Pure reorder math for route stops: drop-slot index (`dropSlot`), resulting index (`dropTarget`), and the
 * consecutive-duplicate guard (`wouldRepeat`, used by `LineSheet` handle drag and keyboard stop reordering).
 */

/** How long a finger rests on a chip before it lifts (ms), and how far it may stray before that (px). */
export const HOLD_MS = 350;
export const SLOP_PX = 8;

/** Where a chip dropped at `x` goes: the slot (0…n, before stop `slot`) past every stop's middle left of `x`. */
export function dropSlot(middles: readonly number[], x: number): number {
  let slot = 0;
  for (const m of middles) if (m < x) slot++;
  return slot;
}

/** The index stop `from` ends at, put in `slot` (before the stop that was `slot`): `from` itself is no move. */
export function dropTarget(from: number, slot: number): number {
  return slot > from ? slot - 1 : slot;
}

/** Would stop `from` moved to `to` put the same place twice in a row (that's one visit)? As the ← → arrows say. */
export function wouldRepeat(places: readonly number[], from: number, to: number): boolean {
  if (from === to) return false;
  const ids = [...places];
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  return ids.some((id, i) => i > 0 && ids[i - 1] === id);
}

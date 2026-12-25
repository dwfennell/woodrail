/** A sheet over the game that takes no keys itself (the paint shop, the growth rewards, How to play, play stats). */
export interface EscSheet {
  readonly root: Element;
  close(): void;
}

/**
 * Esc (and Android's Back, which presses it: native/back.ts): close the topmost of these sheets that's up (`sheets`,
 * topmost first), it alone. False if none is, or if the key is another dialog's (one that listens for itself, over them).
 */
export function closeTopSheet(sheets: readonly (EscSheet | null | undefined)[], target: EventTarget | null): boolean {
  const top = sheets.find((s) => s && s.root.getClientRects().length > 0);
  if (!top) return false;
  const dialog = (target as Partial<Element> | null)?.closest?.('[role="dialog"], [aria-modal="true"]');
  if (dialog && !top.root.contains(dialog)) return false;
  top.close();
  return true;
}

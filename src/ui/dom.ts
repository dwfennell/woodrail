// The small DOM builders the cards and sheets share. Kept tiny and dependency-free: the entry bundle and the lazy
// chunks (credits, stats, feedback) all import it, so it lands in the entry once and the chunks shrink.

/** Text made safe to put into markup: a name from a save or a player (a pasted map's town can be called anything). */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** An element with its class (always set, even to "") and, if given, its text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A text chip ("chip text <cls>") that acts on a click and keeps the click from reaching the card under it. */
export function chip(label: string, cls: string, onClick: () => void | Promise<void>): HTMLButtonElement {
  const b = el("button", `chip text ${cls}`.trim(), label);
  b.type = "button";
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    void onClick();
  });
  return b;
}

/**
 * A card's button: its class, its label (text, or markup with `html`), a title read aloud as its name, and a click
 * that stays on it.
 */
export function button(cls: string, label: string, title: string, onClick: () => void, opts: { html?: boolean } = {}): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  if (opts.html) b.innerHTML = label;
  else b.textContent = label;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

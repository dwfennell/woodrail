// The HUD's own small DOM builders (split from hud.ts, shared by its cards: hud.ts, depot-card.ts). Not ui/dom.ts's:
// these set markup, and a button greyed by `setRefused` (hud.ts) does nothing when tapped. So nothing named by a save or
// a player (a town, an engine, a line) goes in as `html` or `label`: set it after, by `textContent`.

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

/** Was Shift held on the last button clicked (a finer turn: Turn and Rotate read it)? */
export let shiftClick = false;

export function button(label: string, title: string, onClick: () => void | Promise<void>, cls = "chip"): HTMLButtonElement {
  const b = el("button", cls, label);
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    // Greyed for now (see `setRefused`): it would only be refused.
    if (b.getAttribute("aria-disabled") === "true") return;
    shiftClick = e.shiftKey;
    void onClick();
  });
  return b;
}

/** A switch: a label and a pill with a knob, on or off (role="switch"). Its name is its label; `title` is the tooltip. */
export function toggle(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", "chip text toggle");
  b.title = title;
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", "false");
  b.append(el("span", "toggle-label", label), el("span", "toggle-pill"));
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function setToggle(b: HTMLButtonElement, on: boolean): void {
  b.classList.toggle("active", on);
  b.setAttribute("aria-checked", String(on));
}

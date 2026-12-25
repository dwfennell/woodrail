/**
 * The railway was opened in a newer tab (`persist/page-claim.ts`): this one no longer saves, so a card over everything
 * says so, with Reload (it carries on here from what the other saved). Closed, the old railway can still be looked at.
 */
import { tr } from "../i18n";
import { el } from "./dom";

let up: HTMLElement | null = null;

export function showElsewhereCard(onReload: () => void): void {
  if (up) return;
  // (The lost drawing's card, context-lost.ts: the same look.)
  const root = (up = el("div", "gl-lost"));
  root.setAttribute("role", "alertdialog");
  const card = el("div", "gl-lost-card");
  const text = el("p", "", tr("This railway is open in another tab. Reload to carry on here."));
  root.setAttribute("aria-label", text.textContent ?? "");
  const button = (label: string, cls: string, onTap: () => void) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", onTap);
    return b;
  };
  const reload = button(tr("Reload"), "chip primary", onReload);
  card.append(
    text,
    reload,
    button(tr("Close"), "chip text", closeElsewhereCard),
  );
  root.append(card);
  document.body.append(root);
  reload.focus();
}

/** Its Close (Esc and Android's Back too: `closeNotice`, esc-sheets.ts). False if it isn't up. */
export function closeElsewhereCard(): boolean {
  if (!up) return false;
  up.remove();
  up = null;
  return true;
}

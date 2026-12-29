import { tr } from "../i18n";

/**
 * The words src/style.css draws itself (`content: var(--say-ready)`), as custom properties on <html> in the player's
 * language: set once, as the game's made, so nothing that shows them has to carry them.
 */
export function sayCssWords(root: HTMLElement = document.documentElement): void {
  const words = {
    ready: tr("ready||a badge on a tray tile: tap the map to place it"),
    placing: tr("placing||a badge on a tray tile: it's being put on the map"),
    new: tr("New||a badge on a sticker just earned"),
    more: tr("More"),
    less: tr("Less||shows fewer facts: the other way from More"),
  };
  for (const [k, word] of Object.entries(words)) root.style.setProperty(`--say-${k}`, JSON.stringify(word));
}

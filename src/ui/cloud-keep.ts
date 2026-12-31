import { tr } from "../i18n";

/**
 * Where the game is played: on itch.io (`itch`: its frame's storage is shared with every itch game, so the code
 * typed in can be read by them), and whether this browser may forget the page's saves, the code with them
 * (`mayForget`: storage-life.ts). Unset: neither.
 */
export type CloudWhere = { itch: boolean; mayForget: boolean } | undefined;

/**
 * Why to keep the code, said under it on the Cloud save card and in the toast that offers it: the plainer the more it
 * matters. (Apart from the card, cloud-card.ts, whose code is fetched when it's first opened.)
 */
export function keepCodeText(where: CloudWhere): string {
  if (where?.mayForget) return tr("Write this code down! On iPhone and iPad, itch.io forgets your railway when you leave. Load with this code to get it back.");
  if (where?.itch) return tr("Keep this code somewhere safe: if this browser forgets your railway, Load with a code brings it back.");
  return tr("Keep this code somewhere safe: it's the way back to your railway on any device.");
}

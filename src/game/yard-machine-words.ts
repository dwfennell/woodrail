import { goodsName, YARD_MACHINES, timesWords, type CargoKind, type MachineAt } from "../economy";
import { kitOf, type PieceTypeId } from "../track";
import { listed } from "../lib/words";
import { placeName } from "./route-stops";
import type { World } from "./world";
import { mid, msg, say } from "../i18n";

/**
 * What Game mode's yard machines say (docs/superpowers/specs/2026-11-29-yard-machines.md): on a machine's own card,
 * the yard and goods it speeds, or why it speeds nothing; on a depot's card, the machines speeding it. Worked out from
 * `Economy.yardBoosts` (kept per layout change): only as a card is drawn.
 */
type Places = Pick<World, "economy" | "landscape" | "layout">;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The goods a machine speeds at a yard, in a few words: "coal and ore"; its own words when it suits most of them. */
function goodsWords(type: PieceTypeId, goods: readonly CargoKind[]): string {
  const m = YARD_MACHINES[type]!;
  return goods.length > 3 || goods.length === m.goods.length ? m.words : listed(goods.map((k) => mid(goodsName(k))));
}

/** A machine's name, as its card titles it ("Coal chute"). */
export const machineName = (type: PieceTypeId): string => cap(say(kitOf(type)?.name ?? msg("machine")));

/** The line on a placed yard machine's card (Game mode), or null for any other piece. */
export function machineNote(w: Places, pieceId: number): string | null {
  const p = w.layout.getPiece(pieceId);
  const m = p && YARD_MACHINES[p.type];
  if (!p || !m) return null;
  const f = timesWords(m.factor);
  const yards = w.economy.yardBoosts().yardsOf.get(pieceId) ?? [];
  const sped = yards.filter((y) => y.goods.length > 0);
  if (sped.length > 0) {
    const [y] = sped;
    const more = sped.length > 1 ? ` and ${sped.length - 1} more` : "";
    return `${cap(goodsWords(p.type, y.goods))} ${f} as fast at ${placeName(w, y.depotId)}${more}`;
  }
  if (m.at) return yards.length > 0 ? `Speeds only a harbour's or landing's crane` : `Join it to a harbour's or landing's track: ${f}`;
  if (yards.length > 0) return `Nothing at ${placeName(w, yards[0].depotId)} it suits: it speeds ${m.words}`;
  return `Not joined to a yard: lay it next to one for ${m.words} ${f}`;
}

/** The depot card's lines (Game mode): each machine speeding its crane, best first ("Coal chute: coal and ore 2× as fast"). */
export function depotMachineLines(w: Places, depotId: number): string[] {
  const ms: readonly MachineAt[] = w.economy.yardBoosts().machinesOf.get(depotId) ?? [];
  return ms.map((a) => `${machineName(a.type)}: ${goodsWords(a.type, a.goods)} ${timesWords(YARD_MACHINES[a.type]!.factor)} as fast`);
}

import { CARGO, GOODS_ICON, type CargoKind } from "../economy/cargo";
import { GRANDS } from "../game/grand";
import { SPECIALTIES, specialtyOf, specialWants, type Specialised, type SpecialtyId } from "../game/specialty";
import { listed } from "../lib/words";
import { el } from "./dom";

export interface SpecialtyView {
  town: string;
  level: number;
  now: Specialised | undefined;
  /** Why a kind can't be picked (null: it can). */
  why(id: SpecialtyId): string | null;
  /** The kind whose ticket is open. */
  picked: SpecialtyId;
}

const named = (k: CargoKind) => `${GOODS_ICON[k]} ${CARGO[k].label.toLowerCase()}`;

/**
 * What a City ★ is known for (game/specialty.ts), at the top of its card's Projects tab: before it's picked, a ticket
 * for the kind tapped (its goods, what it does, its project) with the button, the other kinds as rows; after, one tile
 * saying what it is and what this star asks for. Drawn only when the card's key changes.
 */
export function drawSpecialty(box: HTMLElement, v: SpecialtyView, on: { pick(id: SpecialtyId): void; choose(id: SpecialtyId): void }): void {
  const sec = el("div", "places-sec grand-sec special-sec");
  sec.dataset.section = "specialty";
  box.append(sec);
  const s = specialtyOf(v.now?.id);
  if (s) {
    const tile = el("div", "place-tile grand-tile special-now");
    tile.dataset.specialty = s.id;
    const words = el("span", "grand-row-words");
    const w = specialWants(v.now, v.level);
    words.append(el("b", "grand-name", `${s.name} city`), el("span", "grand-short", `${s.perk}.${w ? ` This star it asks for ${named(w.kind)}` : ""}`));
    const head = el("div", "grand-ticket-head");
    head.append(el("span", "grand-icon", s.icon), words);
    tile.append(head);
    sec.append(tile);
    return;
  }
  sec.append(el("p", "places-sub", `What will ${v.town} be known for? Pick one, for good: it asks for goods of its own as it grows, and does something for your railway.`));
  const open = specialtyOf(v.picked)!;
  const box2 = el("div", "place-tile grand-tile grand-ticket special-ticket");
  box2.dataset.specialty = open.id;
  const head = el("div", "grand-ticket-head");
  head.append(el("span", "grand-icon", open.icon), el("b", "grand-name", `${open.name} city`));
  box2.append(head, el("p", "grand-reward", `🎁 ${open.perk}`));
  const facts = el("ul", "special-facts");
  facts.append(el("li", "", `Asks for ${listed(open.goods.map(named))}, one each star`));
  const own = GRANDS.filter((g) => g.city === open.id);
  if (own.length > 0) facts.append(el("li", "", `Can build the ${listed(own.map((g) => `${g.icon} ${g.name}`))}`));
  box2.append(facts);
  const why = v.why(open.id);
  if (why) box2.append(el("p", "grand-note", why));
  else {
    const b = el("button", "place-btn grand-start special-choose", `Make it a ${open.name} city`);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      on.choose(open.id);
    });
    box2.append(b);
  }
  sec.append(box2);
  const rows = el("div", "grand-rows");
  for (const x of SPECIALTIES) {
    if (x === open) continue;
    const r = el("button", "place-tile grand-tile grand-row special-row");
    r.type = "button";
    r.dataset.specialty = x.id;
    const words = el("span", "grand-row-words");
    words.append(el("b", "grand-name", x.name), el("span", "grand-short", x.short));
    r.append(el("span", "grand-icon", x.icon), words);
    r.addEventListener("click", (e) => {
      e.stopPropagation();
      on.pick(x.id);
    });
    rows.append(r);
  }
  sec.append(rows);
}

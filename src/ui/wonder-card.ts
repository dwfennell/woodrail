/**
 * A wonder's card (src/game/wonders.ts; spec docs/superpowers/specs/2026-11-28-game-arc.md §5): the Summit Railway's,
 * opened by a tap on its site. Before it opens: what it is and what opening it needs, each ticked or not. Open but not
 * reached: lay track to its halt on the peak. Reached: its stages, done, under way (its goods and riders so far) or to
 * come, and Start for the next (its coins). Built: its tourist trips. Drawn like a grand project's ticket (the same
 * pegs and dashed stages), and drawn again only when what it shows changes (`show` compares a key), never per frame.
 */

export interface WonderCardNeed {
  label: string;
  done: boolean;
}

export interface WonderCardStage {
  name: string;
  state: "done" | "now" | "later";
  /** Under way: what it has had of what it takes ("🪨 12/24 · 🧑 30/80"); to come: what it'll take. */
  goods: string;
}

export interface WonderCardView {
  id: number;
  icon: string;
  title: string;
  blurb: string;
  /** "closed": not open yet; "open": open, its halt not reached; "building": reached; "done": every stage built. */
  state: "closed" | "open" | "building" | "done";
  needs: WonderCardNeed[];
  stages: WonderCardStage[];
  /** The next stage to start (none under way): its name and coins, and why it can't be started now ("" it can). */
  start: { name: string; coins: number; why: string } | null;
  /** A line under the stages: what's happening, or what to do. */
  note: string;
}

export interface WonderCardHandlers {
  close(): void;
  start(id: number): void;
}

export class WonderCard {
  readonly el: HTMLDivElement;
  private shownKey = "";
  private shownId = -1;

  /** The site whose card is open (−1: none; −100 or below, a wonder on land for sale: `wonderTapId`). */
  get openId(): number {
    return this.el.hidden ? -1 : this.shownId;
  }

  constructor(private readonly h: WonderCardHandlers) {
    this.el = document.createElement("div");
    this.el.className = "card wonder-card";
    this.el.setAttribute("role", "dialog");
    this.el.hidden = true;
  }

  show(view: WonderCardView): void {
    this.shownId = view.id;
    this.el.hidden = false;
    const key = JSON.stringify(view);
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.render(view);
  }

  hide(): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.shownKey = "";
  }

  private render(v: WonderCardView): void {
    const el = this.el;
    el.innerHTML = "";
    el.dataset.state = v.state;
    const ticket = div("place-tile grand-ticket wonder-ticket");
    const head = div("grand-ticket-head");
    const pips = div("grand-pips");
    for (const s of v.stages) pips.append(Object.assign(document.createElement("i"), { className: s.state === "done" ? "done" : s.state === "now" ? "now" : "" }));
    head.append(text("grand-icon", v.icon), text("grand-name card-title", v.title), pips, button("close", "✕", "Close", () => this.h.close()));
    ticket.append(head, text("grand-reward", v.blurb));
    if (v.state === "closed") {
      const list = document.createElement("ul");
      list.className = "grand-stages wonder-needs";
      for (const n of v.needs) {
        const li = document.createElement("li");
        li.className = n.done ? "done" : "";
        li.append(text("grand-stage-mark", ""), text("wonder-need", `${n.done ? "✓" : "○"} ${n.label}`));
        list.append(li);
      }
      ticket.append(list);
    } else {
      const list = document.createElement("ul");
      list.className = "grand-stages";
      for (const s of v.stages) {
        const li = document.createElement("li");
        li.className = s.state === "later" ? "" : s.state;
        li.append(text("grand-stage-mark", ""), text("grand-stage-name", s.name), text("place-goods", s.goods));
        list.append(li);
      }
      ticket.append(list);
    }
    const foot = div("grand-foot");
    foot.append(text("grand-foot-note", v.note));
    if (v.start) {
      const go = button("place-btn grand-start wonder-start", `Start · 🪙 ${v.start.coins.toLocaleString("en-GB")}`, `Start ${v.start.name}`, () => this.h.start(v.id));
      if (v.start.why) {
        go.disabled = true;
        go.title = v.start.why;
      }
      foot.append(go);
    }
    ticket.append(foot);
    el.append(ticket);
  }
}

function div(cls: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = cls;
  return d;
}

function text(cls: string, t: string): HTMLDivElement {
  const d = div(cls);
  d.textContent = t;
  return d;
}

function button(cls: string, label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

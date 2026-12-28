import { tr } from "../i18n";
import type { TownLedger } from "../game/town-ledger";
import type { TownTab } from "../game/town-next";
import { el } from "./dom";
import { skylineSvg } from "./town-skyline";

/** What the card's rows and buttons do when tapped. */
export interface LedgerActions {
  /** The school's row: its card. */
  school(depotId: number): void;
  /** A line's chip: the Lines view. */
  lines(): void;
  /** A tab picked (the card shows its pane; main keeps it open across redraws). */
  tab(tab: TownTab): void;
  /** A good nothing makes: open the tray at its industry (`piece:depot-…`). */
  findMaker(key: string): void;
  /** Its industry not learned yet: the Research board at that blueprint. */
  research(tech: string): void;
}

/** A tab of the card: its words, and a peg when something's ready there (a project to start, a place to build). */
export interface TownTabView {
  id: TownTab;
  label: string;
  ready: boolean;
}

/**
 * The card's Next up: one strip over the panes, in view on every tab, with the card's one painted button. `leads`: the
 * tab that says it in full; its button is See it ›, and the strip is put away while that tab is open.
 */
export interface NextUpView {
  title: string;
  sub: string;
  leads?: TownTab;
  button?: { label: string; paint: "go" | "blue"; cls: string; act(): void };
}

/** A fact row's picture, by its name (the station's rows). */
const ROW_ICON: Record<string, string> = { Market: "🪙", Road: "🛣️", Van: "🚐", Bus: "🚌", Post: "📮", Station: "🚉", "Going to": "🧳", "Draws people": "🧑" };

/** A row of the ledger: what it is on the left, a word on it on the right (a button if it goes somewhere). */
function row(name: string, note: string, onTap?: () => void): HTMLElement {
  const r = onTap ? el("button", "ledger-row go") : el("div", "ledger-row");
  if (onTap) {
    (r as HTMLButtonElement).type = "button";
    r.addEventListener("click", onTap);
  }
  // (The arrow kept to the note's last word, never on a line of its own.)
  const icon = el("span", "ledger-row-icon");
  // (A picture by a class, not text: the row still reads as its name, then its note.)
  icon.dataset.icon = ROW_ICON[name] ?? "📘";
  icon.setAttribute("aria-hidden", "true");
  r.append(icon, el("span", "ledger-row-name", name), el("span", "ledger-row-note", onTap ? `${note}\u00a0›` : note));
  return r;
}

/** The Next up strip: what the town needs most, said plainly, and its button. */
function nextStrip(n: NextUpView, go: (t: TownTab) => void): HTMLElement {
  const t = el("div", "town-next");
  const words = el("div", "town-next-t", n.title);
  if (n.sub) words.append(el("small", "town-next-sub", n.sub));
  t.append(el("i", "town-peg"), words);
  const leads = n.leads;
  if (leads) t.dataset.leads = leads;
  const btn = n.button ?? (leads ? { label: tr("See it\u00a0›"), paint: "blue" as const, cls: "town-next-see", act: () => go(leads) } : null);
  if (btn) {
    const b = el("button", `chip text town-next-btn ${btn.paint === "go" ? "primary" : "paint-blue"} ${btn.cls}`, btn.label);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      btn.act();
    });
    t.append(b);
  }
  return t;
}

/** A good nothing makes, as a row with its way to get one: Find a mill ›, or Show in Research › (or words alone). */
function needRow(v: TownLedger, on: LedgerActions): HTMLElement {
  const r = el("div", "ledger-holding");
  const m = v.missing;
  r.append(el("p", "ledger-holding-t", v.holding ?? ""));
  if (m) {
    const b = el("button", "chip text ledger-holding-btn", m.tech ? `Learn ${m.techName} ›` : `Find a ${m.makerName.toLowerCase()} ›`);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (m.tech) on.research(m.tech);
      else on.findMaker(m.maker);
    });
    r.append(b);
  }
  return r;
}

/**
 * Draw a town's card (see `game/town-ledger.ts`) into `box`, replacing what was there: a header (its level, its goods
 * toward the next, and the town itself drawn small, standing on its goods bar), Next up, a groove of tabs, and a pane
 * for each tab, only `tab`'s showing. The card keeps one height whichever tab is open: the panes scroll inside it
 * (`.town-panes`). Grow (its goods, what holds it back, what it always buys) and Station (school, market, road, post
 * and station rows, its lines) are drawn here; Build and Projects are left empty for main (places, treats and grand
 * projects), and so is the rest of Station (New route, the upgrades). Called only when the card's key changes; a tab's
 * tap only shows its pane.
 */
export function drawLedger(box: HTMLElement, v: TownLedger, town: { id: number; level: number }, tabs: readonly TownTabView[], tab: TownTab, next: NextUpView | null, on: LedgerActions): Record<TownTab, HTMLElement> {
  box.innerHTML = "";
  box.classList.add("ledger", "town-card");
  box.dataset.tab = tab;
  // (A small town has less to say: a shorter card.)
  box.classList.toggle("small", tabs.length <= 2);

  const head = el("div", "ledger-head town-head");
  // A city grows on into a bigger one (City ★, City ★★…): say that, not the stars.
  const grow = v.next.includes("★") ? "grow bigger" : `become a ${v.next.toLowerCase()}`;
  head.append(el("span", "ledger-level", v.level), el("span", "ledger-growing", `${v.have} of ${v.need} goods to ${grow}`));
  const total = el("div", "ledger-bar total");
  const fill = el("div", "ledger-fill");
  fill.style.width = `${Math.round((100 * v.have) / Math.max(1, v.need))}%`;
  total.append(fill);
  const street = el("div", "town-street");
  street.innerHTML = skylineSvg(town.id, town.level);
  street.append(total);
  box.append(head, street);

  // The tabs: a groove with a maple block slid to the open one (as the Journal's and the line sheet's).
  const groove = el("div", "town-tabs");
  groove.setAttribute("role", "tablist");
  const panes = {} as Record<TownTab, HTMLElement>;
  const view = el("div", "town-panes");
  const show = (t: TownTab) => {
    if (box.dataset.tab !== t) view.scrollTop = 0;
    box.dataset.tab = t;
    for (const b of groove.children) {
      const on = (b as HTMLElement).dataset.tab === t;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    }
    for (const [id, pane] of Object.entries(panes)) pane.hidden = id !== t;
  };
  const go = (t: TownTab) => {
    show(t);
    on.tab(t);
  };
  for (const t of tabs) {
    const b = el("button", "town-tab", t.label);
    b.type = "button";
    b.dataset.tab = t.id;
    b.setAttribute("role", "tab");
    if (t.ready) {
      const peg = el("i", "town-peg");
      peg.title = "Something's ready here";
      b.append(peg);
    }
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      go(t.id);
    });
    groove.append(b);
  }
  if (next) box.append(nextStrip(next, go));
  box.append(groove, view);
  for (const t of tabs) {
    const pane = el("div", `town-pane town-pane-${t.id}`);
    pane.dataset.pane = t.id;
    pane.setAttribute("role", "tabpanel");
    panes[t.id] = pane;
    view.append(pane);
  }

  // Grow: a bar for each good it needs, over the wagon that brings it; what holds it back; what it always buys.
  const g = panes.grow;
  const goods = el("div", "ledger-goods");
  for (const good of v.goods) {
    const done = good.have >= good.need;
    const r = el("div", `ledger-good${done ? " done" : ""}`);
    const bar = el("div", "ledger-bar");
    const f = el("div", "ledger-fill");
    f.style.width = `${Math.round((100 * good.have) / Math.max(1, good.need))}%`;
    bar.append(f);
    // (Its bar over the wagon that brings it, small: "🚃 Flatbed". In the bar's column, so the row is hardly taller.)
    const mid = el("span", "ledger-good-mid");
    mid.append(bar);
    if (good.wagon) mid.append(el("span", "ledger-good-wagon", good.wagon));
    r.append(el("span", "ledger-good-name", `${good.icon} ${good.label}`), mid, el("span", "ledger-good-count", done ? `${good.have}/${good.need} ✓` : `${good.have}/${good.need}`));
    goods.append(r);
  }
  g.append(goods);
  // (Said by Next up already when it's the town's first need.)
  if (v.holding && !next?.button?.cls.includes("town-next-need")) g.append(needRow(v, on));
  // (What it pays for first, then the staples it buys besides: spec 2026-11-27-towns-buy-what-they-need.md.)
  g.append(el("p", "ledger-pay", "Buys only what it needs to grow, for a place it's building, or for a grand project. Trains carry the rest on"));
  if (v.buys) g.append(el("p", "ledger-buys", v.buys));

  // Station: what the town has (school, market, road, vans, buses, post, the station), then the lines that call.
  const st = panes.station;
  if (st) {
    const rows = el("div", "ledger-rows");
    if (v.school) {
      const id = v.school.depotId;
      rows.append(row(v.school.name, v.school.note, () => on.school(id)));
    }
    if (v.market > 1) rows.append(row("Market", "pays extra for goods"));
    if (v.far) rows.append(row(tr("Far shore"), tr("pays half as much again for goods")));
    if (v.road) rows.append(row("Road", `${v.road}: grows faster`));
    if (v.van) rows.append(row("Van", v.van));
    if (v.bus) rows.append(row("Bus", v.bus));
    if (v.post) rows.append(row("Post", v.post));
    if (v.station) rows.append(row("Station", `${v.station.waiting} of ${v.station.room} waiting · ${v.station.carried} carried in all`));
    if (v.station?.to) rows.append(row("Going to", v.station.to));
    if (v.draws) rows.append(row("Draws people", v.draws));
    if (rows.childElementCount > 0) st.append(rows);
    if (v.lines.length > 0) {
      const chips = el("div", "ledger-lines");
      for (const l of v.lines) {
        const c = el("button", "ledger-line");
        c.type = "button";
        const dot = el("span", "ledger-line-dot");
        dot.style.background = l.colour;
        c.append(dot, document.createTextNode(`${l.name} · ${l.trains} ${l.trains === 1 ? "train" : "trains"}`));
        c.addEventListener("click", () => on.lines());
        chips.append(c);
      }
      st.append(chips);
    }
  }
  show(tab);
  return panes;
}

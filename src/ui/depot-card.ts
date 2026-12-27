import type { CargoKind, StoreMode } from "../economy";
import type { HudHandlers } from "./hud";
import { button, el, setToggle, toggle } from "./hud-dom";
import { storeHtml, type StoreView } from "./store-rows";
import { tr } from "../i18n";

/**
 * A place's card (split from hud.ts): its name and kind, its goods and the wagons for them, how to use it, Sandbox's
 * chain hints, a warehouse's goods, the crane's switches, and the rooms the game fills (a school's Research, a metro
 * stop's Show the line, the workshop's yard, its machines, power, routes, a town's ledger). Hud owns it, puts the other
 * cards away before it opens (`Hud.showDepotCard`) and keeps its API as delegates. Each part is drawn only when what it
 * shows changes.
 */
export class DepotCard {
  readonly card = el("div", "card depot-card");
  /** Below a depot card's switches: filled by the game for some depots (Game mode's workshop), else hidden. */
  readonly extra = el("div", "depot-extra");
  /** A place's routes (audit F12): the lines that call there, and "New route from here" (filled by main). */
  readonly routes = el("div", "depot-routes");
  /** Game mode's power on a depot card (src/game/power.ts): a power station's sparks, or a yard's Power it. Filled by main. */
  readonly power = el("div", "depot-power");
  /** A depot card's yard machines (Game mode): one line each, what it speeds (`setMachines`). */
  private readonly machines = el("div", "depot-machines");
  private machinesKey = "";
  /** What the yard machines' lines were drawn from (the game's; `show` clears it, to draw them again). */
  machinesFor: object | null = null;
  /** The depot card's choice of how it shares (the workshop's planks): beside the extra, its own so it can move up. */
  readonly yard = el("div", "depot-yard");
  private readonly title = el("div", "card-title");
  /** Under a place's name, what kind of place it is where the name doesn't say ("River landing"). */
  private readonly kind = el("div", "card-sub depot-kind");
  private readonly stock = el("div", "depot-stock");
  /** What the depot card's goods line last drew (`update`). */
  private stockKey = "";
  /** How to use this depot, under its goods (a warehouse's: what it's for), or hidden. */
  private readonly help = el("div", "card-hint depot-help");
  /**
   * The industry's page on the wiki (`setWiki`), or hidden (a town, a station): in the title's row, across from
   * ✕, so the card is no taller (a taller card leaves less map above it for Show to frame things in).
   */
  private readonly wiki = Object.assign(el("a", "learn-more wiki-link", tr("Wiki")), { target: "_blank", rel: "noopener", title: tr("This industry on the Woodrail wiki") });
  /** What the crane's toggles do now, in words (their tooltips never show on a phone). */
  private readonly modeHint = el("div", "card-hint depot-mode-hint");
  /** Sandbox's chain hints on a depot card: how it's doing, and where its goods come from and go (`setChain`). */
  private readonly chain = el("div", "depot-chain");
  /** A warehouse's goods, each with what it lets trains do with it (`StoreView`), or hidden. */
  private readonly store = el("div", "depot-store");
  /** What the warehouse rows show now (drawn again only when it changes), and its "+ Add a good" picker open. */
  private storeShown = "";
  private storeView: StoreView | null = null;
  private storeAdding = false;
  /** A school's card with nothing under way or up next: a button for the Research picker. */
  private readonly pickBtn: HTMLButtonElement;
  /** A metro stop's Show the line (`on.showLine`: main draws its line through the ground). */
  readonly lineBtn: HTMLButtonElement;
  private readonly autoBtn: HTMLButtonElement;
  private readonly waitBtn: HTMLButtonElement;

  constructor(
    private readonly h: Pick<HudHandlers, "depotAuto" | "depotWaitFull" | "toggleBoard" | "closeCards" | "showPlace" | "storeMode" | "storeUnlist" | "storeStock">,
    private readonly on: { showLine(): void; resized(): void },
  ) {
    // Depot card: what's on its piles, and how it treats trains.
    this.card.hidden = true;
    this.autoBtn = toggle(tr("Automatic"), tr("The crane loads and unloads trains by itself"), h.depotAuto);
    this.waitBtn = toggle(tr("Wait for a full load"), tr("Trains wait under the crane until each wagon is full"), h.depotWaitFull);
    const depotRow = el("div", "card-row");
    depotRow.append(this.autoBtn, this.waitBtn);
    this.extra.hidden = true;
    this.pickBtn = button(`📘 ${tr("Research")}`, tr("Pick what the school learns next"), () => h.toggleBoard(true), "chip text primary depot-pick");
    this.pickBtn.hidden = true;
    // (A metro stop's card: its line, shown through the ground for a moment. Main sets `Hud.onShowLine`.)
    this.lineBtn = button(tr("Show the line"), tr("Show the metro line under the town"), () => on.showLine(), "chip text primary depot-line");
    this.lineBtn.hidden = true;
    this.yard.hidden = true;
    this.chain.hidden = true;
    this.store.hidden = true;
    this.store.addEventListener("click", (e) => this.storeClick(e));
    this.card.append(this.title, this.kind, this.chain, this.stock, this.help, this.store, this.pickBtn, this.lineBtn, depotRow, this.modeHint, this.yard, this.machines, this.power, this.extra, this.routes, this.wiki, button("✕", tr("Close"), h.closeCards, "close"));
    this.routes.hidden = true;
    this.power.hidden = true;
    // (Empty till a yard has machines: shown empty, it left a bare band on every place's card.)
    this.machines.hidden = true;
  }

  get open(): boolean {
    return !this.card.hidden;
  }

  /** The open industry card's wiki page (`wiki-link.ts`), or null: none for it. */
  setWiki(url: string | null): void {
    this.wiki.hidden = !url;
    if (url) this.wiki.href = url;
    this.wiki.setAttribute("aria-label", tr("This industry on the Woodrail wiki"));
  }

  /** The open depot card's yard machines, a line each ("🏗 Coal chute: coal and ore 2× as fast"); none hides it. */
  setMachines(lines: readonly string[]): void {
    const key = lines.join("\u0001");
    if (key === this.machinesKey) return;
    this.machinesKey = key;
    this.machines.replaceChildren(
      ...lines.map((l) => {
        const e = el("div", "machine-line");
        e.textContent = `🏗 ${l}`;
        return e;
      }),
    );
    this.machines.hidden = lines.length === 0;
  }

  /** A place's card: its name, and (where the name doesn't say) what kind of place it is under it. */
  show(title: string, kind = ""): void {
    this.title.textContent = title;
    this.kind.textContent = kind;
    this.kind.hidden = kind === "";
    this.lineBtn.hidden = true;
    this.extra.hidden = true;
    this.extra.innerHTML = "";
    this.yard.hidden = true;
    this.yard.innerHTML = "";
    this.setChain(null);
    this.setStore(null);
    this.storeAdding = false;
    // (Back to a depot's own: a town's ledger, once drawn here, marks it.)
    this.extra.className = "depot-extra";
    this.routes.hidden = true;
    this.routes.innerHTML = "";
    this.power.hidden = true;
    this.power.innerHTML = "";
    this.setMachines([]);
    this.machinesFor = null;
    this.card.hidden = false;
    // (A card scrolled on a phone opens at its top again: its title and ✕ in view.)
    this.card.scrollTop = 0;
  }

  /**
   * Refresh the open depot card: one line per pile ("Logs ●●●○○…  5"), and the two switches. `waitFull` is null
   * where it doesn't apply (a depot that gives nothing). `idle`: a school with nothing to research (its line in amber,
   * and a button for the picker).
   */
  update(piles: { label: string; count: number; cap: number; wagon?: string }[], auto: boolean, waitFull: boolean | null, note = "", idle = false, help = "", warn = ""): void {
    // Each good with the wagon that carries it ("🪨 Stone 3/12 · 🚃 Hopper"), kept together on a line; then the note,
    // and (a train standing here with the wrong wagons) what it needs, in amber. Redrawn only when the words change.
    const key = [...piles.map((p) => `${p.label} ${p.count}/${p.cap}|${p.wagon ?? ""}`), note, warn].join("\u0001");
    if (this.stockKey !== key) {
      this.stockKey = key;
      const parts: Node[] = [];
      // (Not drawn, the tiles part them: kept so the line still reads as one, "Logs 3/12 · Planks 0/12".)
      const sep = () => parts.push(el("span", "depot-sep", "   ·   "));
      for (const p of piles) {
        if (parts.length) sep();
        // A tile a good, as a town's goods: its name and count, a bar of how full its pile is, and its wagon.
        const good = el("span", "depot-good");
        const bar = el("i", "ledger-bar");
        const fill = el("i", "ledger-fill");
        fill.style.width = `${Math.min(100, Math.round((100 * p.count) / Math.max(1, p.cap)))}%`;
        bar.append(fill);
        good.append(el("span", "depot-good-name", p.label), " ", el("span", "depot-good-count", `${p.count}/${p.cap}`), bar);
        if (p.wagon) {
          const w = el("span", "depot-wagon");
          w.textContent = p.wagon;
          good.append(" ", w);
        }
        parts.push(good);
      }
      if (note) {
        if (parts.length) sep();
        parts.push(el("span", "depot-note", note));
      }
      if (warn) {
        const n = el("span", "depot-needs");
        n.textContent = warn;
        parts.push(n);
      }
      this.stock.replaceChildren(...parts);
    }
    if (this.help.textContent !== help) this.help.textContent = help;
    this.help.hidden = !help;
    this.stock.classList.toggle("idle", idle);
    this.pickBtn.hidden = !idle;
    setToggle(this.autoBtn, auto);
    this.waitBtn.hidden = waitFull === null;
    setToggle(this.waitBtn, !!waitFull);
    this.waitBtn.disabled = !auto;
    const mode = depotModeText(auto, waitFull);
    if (this.modeHint.textContent !== mode) this.modeHint.textContent = mode;
    this.modeHint.hidden = !mode;
  }

  /** What the depot card's chain block last showed (redrawn only when it changes). */
  private chainShown = "";

  /**
   * The depot card's chain block (Sandbox's chain hints), or none (null): how the industry is doing (`state`: its
   * tone colours it), then a row per good in and out, each with a Show button for the place it names (−1: none).
   */
  setChain(chain: { status: string; tone: "working" | "waiting" | "full" | null; rows: readonly { text: string; show: number }[] } | null): void {
    const key = chain ? JSON.stringify(chain) : "";
    if (key === this.chainShown) return;
    this.chainShown = key;
    this.chain.innerHTML = "";
    this.chain.hidden = !chain || (!chain.status && chain.rows.length === 0);
    if (!chain) return;
    if (chain.status) {
      const st = el("div", `chain-status${chain.tone ? ` ${chain.tone}` : ""}`);
      st.textContent = chain.status;
      st.setAttribute("aria-live", "polite");
      this.chain.append(st);
    }
    for (const r of chain.rows) {
      const row = el("div", "chain-row");
      const text = el("span", "chain-text");
      text.textContent = r.text;
      row.append(text);
      if (r.show >= 0) {
        const show = button(tr("Show"), tr("Show on the map: {what}", { what: r.text }), () => this.h.showPlace?.(r.show), "chip text chain-show");
        show.dataset.depot = String(r.show);
        row.append(show);
      }
      this.chain.append(row);
    }
  }

  /**
   * A warehouse's goods on its card (null: hide them): a row per good it lists or holds, its count and a four-way choice
   * (Takes and gives, Takes only, Gives only, Closed); "Any other goods"; and "+ Add a good" with the goods to list.
   * Drawn again only when what it shows changes (cheap to call every frame the card is open).
   */
  setStore(view: StoreView | null): void {
    const key = view ? JSON.stringify(view) + this.storeAdding : "";
    if (key === this.storeShown) return;
    this.storeShown = key;
    this.storeView = view;
    this.store.hidden = !view;
    this.store.innerHTML = view ? storeHtml(view, this.storeAdding) : "";
    if (view) this.on.resized();
  }

  private storeClick(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || !this.storeView) return;
    e.stopPropagation();
    const kind = (b.dataset.kind || null) as CargoKind | null;
    if (b.dataset.mode) {
      if (b.getAttribute("aria-pressed") !== "true") this.h.storeMode(kind, b.dataset.mode as StoreMode);
    } else if (b.dataset.add !== undefined) {
      this.storeAdding = !this.storeAdding;
      const v = this.storeView;
      this.storeShown = "";
      this.setStore(v);
    } else if (b.dataset.list) {
      this.storeAdding = false;
      this.h.storeMode(b.dataset.list as CargoKind, "both");
    } else if (b.dataset.unlist) this.h.storeUnlist(b.dataset.unlist as CargoKind);
    else if (b.dataset.stock && !b.disabled) this.h.storeStock(b.dataset.stock as CargoKind, b.dataset.step === "-1" ? -1 : 1);
  }

}

/**
 * The line under a depot card's toggles saying what they do now (playthrough: "Wait for a full load" went unexplained
 * as you got going). Only where the card has both toggles (an industry that gives goods).
 */
export function depotModeText(auto: boolean, waitFull: boolean | null): string {
  if (waitFull === null) return "";
  if (!auto) return tr("Trains run straight through; move cargo by hand.");
  return waitFull ? tr("Trains wait under the crane till every wagon is full.") : tr("Trains take what's ready and go on.");
}

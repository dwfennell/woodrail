import { tr, trn } from "../i18n";
import type { ExplainerId } from "./explainer-keys";
import type { HudHandlers } from "./hud";
import { button, el, shiftClick } from "./hud-dom";

/** What the piece card reaches in the HUD (made once by Hud). */
export interface PieceCardHost {
  /** The HUD's root: `card-open` while a card is up, `picking` while picking several pieces. */
  readonly root: HTMLElement;
  /** Put every card away, before this one opens. */
  hideCards(): void;
  /** Open a "Learn more" sheet (the signal's card's Learn more). */
  showExplainer(id: ExplainerId): void;
}

/**
 * The piece card (split from hud.ts): a selected track piece's, prop's or scenery's card (Rotate, Flip, Delete, Select
 * more), the card while picking several pieces, and the rows the game adds to it: a signal's modes, a signal box's
 * levers and the trains in its reach, an extra stop's towns, the Royal shed's Bring out. Hud owns it, puts it away with
 * its other cards (`Hud.hideCards`) and keeps its API as delegates. Built on a tap, never per frame.
 */
export class PieceCard {
  readonly card = el("div", "card piece-card");
  private readonly pieceTitle = el("div", "card-title", tr("Track piece"));
  /** Under the piece card's title: what the piece does (see piece-info.ts). Hidden for props, scenery and groups. */
  private readonly pieceDetail = el("div", "card-hint piece-detail");
  private readonly groupHint = el("div", "card-hint");
  private readonly groupRow = el("div", "card-row");
  private readonly pieceRow = el("div", "card-row");
  /** A signal box's or lever frame's card: the points and signals near it, each a chip to throw (see `showLevers`). */
  private readonly leverList = el("div", "card-row lever-list");
  /** A signal's card: how it works, Auto, Always red or Always green, one pressed (see `showSignalModes`). */
  private readonly signalModes = el("div", "card-row signal-modes");
  /** On a signal's card, under its modes: Learn more (the Signals explainer). */
  private readonly signalLearn = el("button", "learn-more card-learn", tr("Learn more about signals"));
  /** A signal box's card with the Telegraph: the trains in its reach, each with Call home (see `showReachTrains`). */
  private readonly reachList = el("div", "card-row reach-list");
  /** On an extra stop's card (Game mode's halts): a line of help, and a chip for each other town it could serve. */
  private readonly haltRow = el("div", "card-row halt-row");
  private readonly doneBtn: HTMLButtonElement;
  private readonly deleteBtn: HTMLButtonElement;
  private readonly selectMoreBtn: HTMLButtonElement;
  private readonly joinedBtn: HTMLButtonElement;
  private readonly rotateBtn: HTMLButtonElement;
  private readonly flipBtn: HTMLButtonElement;
  /** 👑 Bring out, on the Royal shed's card (`showShedRow`). */
  readonly bringOutBtn = el("button", "chip text bring-out");
  private bringOutTap: (() => void) | null = null;

  constructor(
    h: Pick<HudHandlers, "flip" | "rotate" | "deletePiece" | "selectMore" | "selectJoined" | "doneSelecting" | "closeCards">,
    private readonly host: PieceCardHost,
  ) {
    this.card.hidden = true;
    this.flipBtn = button(tr("Flip"), tr("Mirror this piece (F)"), h.flip, "chip text");
    const pieceRow = this.pieceRow;
    this.rotateBtn = button(tr("Rotate"), tr("Rotate 45° (R; Shift for 15°)"), () => h.rotate(shiftClick), "chip text");
    this.deleteBtn = button(tr("Delete"), tr("Remove this piece (Del)"), h.deletePiece, "chip text danger");
    pieceRow.append(this.rotateBtn, this.flipBtn, this.deleteBtn);
    // Picking several pieces: from a single piece's card, or Shift+click.
    this.selectMoreBtn = button(tr("Select more"), tr("Pick more track to move together (or Shift+click)"), h.selectMore, "chip text select-more");
    this.joinedBtn = button(tr("Joined track"), tr("Add all the track joined to these pieces"), h.selectJoined, "chip text");
    this.doneBtn = button(tr("Done"), tr("Finish picking"), h.doneSelecting, "chip text primary");
    this.groupRow.append(this.joinedBtn, this.doneBtn);
    this.leverList.hidden = true;
    this.reachList.hidden = true;
    this.haltRow.hidden = true;
    this.signalModes.hidden = true;
    this.signalModes.setAttribute("role", "group");
    this.signalModes.setAttribute("aria-label", tr("How this signal works"));
    this.signalLearn.type = "button";
    this.signalLearn.hidden = true;
    this.signalLearn.dataset.explainer = "signals";
    this.signalLearn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.host.showExplainer("signals");
    });
    this.bringOutBtn.type = "button";
    this.bringOutBtn.hidden = true;
    this.bringOutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.bringOutTap?.();
    });
    this.card.append(this.pieceTitle, this.pieceDetail, this.bringOutBtn, this.groupHint, this.signalModes, this.signalLearn, this.leverList, this.reachList, this.haltRow, pieceRow, this.selectMoreBtn, this.groupRow, button("✕", tr("Close"), h.closeCards, "close"));
  }

  /** Put the card away (with the HUD's other cards). */
  hide(): void {
    this.card.hidden = true;
    this.card.classList.remove("group");
  }
  /** The card for a selected track piece, or (with a title, and no Flip) a prop, or (no Rotate either) scenery. */
  showPieceCard(flippable: boolean, title = tr("Track piece"), canFlip = true, canRotate = true, canGroup = false, detail = ""): void {
    this.host.hideCards();
    this.card.hidden = false;
    this.host.root.classList.add("card-open");
    setStatedTitle(this.pieceTitle, title);
    this.pieceDetail.textContent = detail;
    this.pieceDetail.hidden = detail === "";
    this.bringOutBtn.hidden = true;
    this.pieceDetail.classList.remove("warn");
    this.flipBtn.hidden = !canFlip;
    this.rotateBtn.hidden = !canRotate;
    this.flipBtn.disabled = !flippable;
    if (this.rotateBtn.parentElement !== this.pieceRow) this.pieceRow.append(this.rotateBtn, this.flipBtn, this.deleteBtn);
    this.pieceRow.hidden = false;
    this.rotateBtn.textContent = tr("Rotate");
    this.rotateBtn.disabled = false;
    this.deleteBtn.disabled = false;
    this.deleteBtn.textContent = tr("Delete");
    this.deleteBtn.title = tr("Remove this piece (Del)");
    this.selectMoreBtn.hidden = !canGroup;
    this.groupHint.hidden = true;
    this.groupRow.hidden = true;
    this.leverList.hidden = true;
    this.reachList.hidden = true;
    this.haltRow.hidden = true;
    this.signalModes.hidden = true;
    this.signalLearn.hidden = true;
    this.card.classList.remove("group");
  }

  /**
   * On the open piece card, an extra stop's (Game mode's halts): its detail said as a warning when it serves no town
   * (`none`), a line of help (`help`, or none), and a chip for each other town it could serve (`others`); a tap calls
   * `onPick` with its index. Built on the tap and after a pick, never per frame.
   */
  showHaltCard(none: boolean, help: string, others: readonly { label: string; title: string }[], onPick: (i: number) => void): void {
    this.pieceDetail.classList.toggle("warn", none);
    const rows: HTMLElement[] = [];
    if (help) rows.push(el("div", "card-hint halt-help", help));
    for (const [i, o] of others.entries()) {
      const b = button("", o.title, () => onPick(i), "chip text halt-town");
      // (As text: a town's name, from a save, can be anything.)
      b.textContent = o.label;
      rows.push(b);
    }
    this.haltRow.replaceChildren(...rows);
    this.haltRow.hidden = rows.length === 0;
  }

  /** The open piece card's title, changed in place (a signal's: what it shows now, as its aspect changes). */
  setPieceTitle(title: string): void {
    if (this.pieceTitle.textContent !== title) setStatedTitle(this.pieceTitle, title);
  }

  /** The open piece card's detail line said as a warning (`warn-ink`: a signal too short to wait at). */
  setPieceDetailWarn(warn: boolean): void {
    this.pieceDetail.classList.toggle("warn", warn);
  }

  /** The open piece card's delete button said otherwise (a signal's: "Remove signals"); `showPieceCard` sets it back. */
  setDeleteLabel(label: string, title: string): void {
    this.deleteBtn.textContent = label;
    this.deleteBtn.title = title;
  }

  /**
   * On a signal's card: its modes, each a chip (`modes`, the one `on` pressed); a tap on another calls `onPick` with its
   * index. Built when the card is shown or changes, never per frame.
   */
  showSignalModes(modes: readonly { label: string; title: string; lamps: readonly ("red" | "green")[] }[], on: number, onPick: (i: number) => void): void {
    this.signalModes.replaceChildren(
      ...modes.map((m, i) => {
        const b = button("", m.title, () => {
          if (i !== on) onPick(i);
        }, `chip text signal-mode${i === on ? " active" : ""}`);
        // (Its lamps as the signal shows them: round lights drawn in CSS, not emoji the font hasn't got.)
        const lamps = el("span", "signal-mode-lamps");
        lamps.append(...m.lamps.map((c) => el("span", `signal-lamp ${c}`)));
        b.append(lamps, el("span", "signal-mode-name", m.label));
        b.setAttribute("aria-pressed", String(i === on));
        // (Said by its name, as it reads, its description after: WCAG 2.5.3.)
        b.setAttribute("aria-label", m.label);
        b.setAttribute("aria-description", m.title);
        b.dataset.mode = String(i);
        return b;
      }),
    );
    this.signalModes.hidden = false;
    this.signalLearn.hidden = false;
  }

  /**
   * On the open piece card (a signal box or lever frame's): the points and signals near it, each a chip saying which
   * way it's set; a tap throws it (`onThrow` with its index). An empty list says there are none near.
   */
  showLevers(levers: readonly { label: string; title: string }[], onThrow: (i: number) => void): void {
    this.leverList.replaceChildren(
      ...(levers.length === 0 ? [el("div", "card-hint", tr("No points or signals near: put it by a junction"))] : levers.map((l, i) => button(l.label, l.title, () => onThrow(i), "chip text lever-chip"))),
    );
    this.leverList.hidden = false;
  }

  /**
   * On a signal box's card, with the Telegraph: the trains in its reach (`trains`, nearest first), each a row with its
   * name and Call home (`onCall` with its index); `called` marks those already on their way. Built on the tap and after
   * each call, never per frame. An empty list says none are near.
   */
  showReachTrains(trains: readonly { name: string; called: boolean }[], onCall: (i: number) => void): void {
    const head = el("div", "reach-head", tr("🔔 Trains in reach ({n})", { n: trains.length }));
    const rows =
      trains.length === 0
        ? [el("div", "card-hint", tr("No trains near: wire telegraph poles along the line to see further"))]
        : trains.map((t, i) => {
            const row = el("div", "reach-row");
            const call = button(t.called ? tr("Coming home") : tr("Call home"), tr("Call {name} home", { name: t.name }), () => onCall(i), "chip text reach-call");
            call.disabled = t.called;
            const name = el("span", "reach-name");
            // (As text: an engine's name can be anything.)
            name.textContent = `🚂 ${t.name}`;
            row.append(name, call);
            return row;
          });
    this.reachList.replaceChildren(head, ...rows);
    this.reachList.hidden = false;
  }

  /** The card while picking several pieces: how many, what a tap and a drag do, and what can be done to them all. */
  showGroupCard(count: number, canAddJoined: boolean): void {
    if (this.card.hidden || !this.card.classList.contains("group")) {
      this.host.hideCards();
      this.card.hidden = false;
      this.host.root.classList.add("card-open");
      this.card.classList.add("group");
      this.host.root.classList.add("picking");
    }
    this.pieceDetail.hidden = true;
    this.pieceTitle.textContent = trn(count, "{n} piece picked", "{n} pieces picked");
    this.groupHint.textContent = count === 0 ? tr("Tap track to pick it") : tr("Tap track to pick more · drag to move together");
    // One row: what to do to them all, then Done.
    if (this.rotateBtn.parentElement !== this.groupRow) this.groupRow.insertBefore(this.rotateBtn, this.doneBtn);
    this.groupRow.insertBefore(this.deleteBtn, this.doneBtn);
    this.pieceRow.hidden = true;
    this.groupHint.hidden = false;
    this.groupRow.hidden = false;
    this.flipBtn.hidden = true;
    this.rotateBtn.hidden = false;
    this.rotateBtn.textContent = tr("Turn");
    this.rotateBtn.disabled = count === 0;
    this.deleteBtn.disabled = count === 0;
    this.deleteBtn.title = tr("Remove these pieces (Del)");
    this.joinedBtn.disabled = !canAddJoined;
    this.selectMoreBtn.hidden = true;
  }

  /** The Royal shed's row on its piece card: Bring out (`label`, `ready`), or hidden (`label` ""). */
  showShedRow(label: string, ready: boolean, onTap: () => void): void {
    this.bringOutBtn.hidden = label === "";
    this.bringOutBtn.textContent = label;
    this.bringOutBtn.classList.toggle("refused", !ready);
    this.bringOutBtn.setAttribute("aria-disabled", String(!ready));
    this.bringOutTap = ready ? onTap : null;
  }
}

/**
 * A card's title that says a state after a " · " ("Signal · red: a train is on the line ahead"): the name stays the
 * title, one line, and the state goes on its own line under it in body type (docs/agents/card-system.md: a title never
 * wraps into a paragraph). The text is kept whole (the " · " hidden, not dropped), so the title reads as before.
 */
export function setStatedTitle(el: HTMLElement, title: string): void {
  const at = title.indexOf(" · ");
  if (at < 0) {
    el.textContent = title;
    return;
  }
  const main = document.createElement("span");
  main.className = "title-main";
  main.textContent = title.slice(0, at);
  const sep = document.createElement("span");
  sep.className = "title-sep";
  sep.textContent = " · ";
  const state = document.createElement("span");
  state.className = "title-state";
  state.textContent = title.slice(at + 3);
  el.replaceChildren(main, sep, state);
}

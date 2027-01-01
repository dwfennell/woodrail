import { Group, type Vector3 } from "three";
import { capAt, CARGO, CARGO_KINDS, givesChoice, GOODS_ICON, isStore, pilesOf, RECIPES, STOCK_STEP, stockLevel, storeListed, storeModeOf, type CargoKind, type CargoSlot, type DepotState, type StoreMode } from "../economy";
import { canCarry as carCarries, goodsName } from "../economy/cargo";
import { aWagonFor, wagonTag } from "../economy/wagons";
import { buildCarModel, carVariant, disposeObject } from "../render/train-models";
import { ADV_OK, advanceCursor, CAR_SPECS, COUPLER_GAP, createAdvance, createWorldSample, cursorWorld, type CarKind, type CarLook, type Cursor } from "../sim";
import type { Hud } from "../ui/hud";
import { industryWikiUrl } from "../ui/wiki-link";
import { cargoDropTarget, putsBack } from "./cargo-drop";
import { goodsWord, plural, loadHint, wagonFor } from "./chains";
import type { Game } from "./game";
import { facingArrow, JOIN_REACH, storeKey, trainSpan, yardKey, type HeldCar, type Mode, type Press } from "./interaction-types";
import { createPointerMotion } from "./place-facing";
import { placeCardTitle } from "./route-stops";
import { givesBlockText, GIVES_HELP, STORE_HELP, storeStock } from "./warehouse-text";
import { SHOP_HELP } from "./workshop-text";
import { DEPOT_NAMES } from "./world";
import { say, tr, msg } from "../i18n";
import { YARD_COSTS } from "./yards";

export type DragTrainMode = Extract<Mode, { kind: "drag-train" }>;
export type DragCargoMode = Extract<Mode, { kind: "drag-cargo" }>;

export interface TrainHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly setMode: (m: Mode) => void;
  readonly changed: () => void;
  readonly clearSelection: () => void;
  readonly groundAt: (x: number, y: number) => Vector3 | null;
  readonly pick: (x: number, y: number) => Press | null;
  readonly pieceCentre: (id: number) => Vector3 | null;
  readonly keepClearOfCard: (at: () => Vector3 | null) => void;
  readonly movableIndustry: (depotId: number) => number;
  readonly hintDrag: () => void;
  readonly onPickup: () => void;
  readonly onPlaced: (snapped: boolean) => void;
  readonly onRefused: () => void;
  readonly onTrayTrainDropped: (placed: boolean) => void;
}

/** How long a metro line shows through the ground once asked (ms). */
const LINE_MS = 12000;

/**
 * Trains, cargo, and depot cards: picking up/dropping/coupling trains, dragging cargo between
 * piles and wagons, and opening/refreshing/toggling depot and warehouse cards.
 */
export class TrainHand {
  /** Economy depot whose card is open, or −1. */
  selectedDepot = -1;
  /**
   * A school's card (Game mode): `key` changes whenever what it shows does (cheap: called every frame while it's open);
   * `show` gives its rows, the research's goods (got of needed), a line about it, and `idle` (the card offers the picker).
   */
  schoolCard: { key(): number; show(): { piles: { label: string; count: number; cap: number }[]; note: string; idle?: boolean } } | null = null;
  /**
   * A town's card in Game mode: its ledger (see `town-ledger.ts`), drawn by `show` whenever `key` changes (cheap: called
   * every frame while it's open). Null (Sandbox): a town's card is its goods, as any depot's.
   */
  townCard: { key(d: DepotState): number; show(d: DepotState): void } | null = null;
  /**
   * Sandbox's chain hints (null: off, or Game mode): called with the open depot whenever its card is drawn again (it
   * opened, its piles changed, or `redrawDepotCard`), to fill its chain block and the map's hints.
   */
  depotChain: ((d: DepotState) => void) | null = null;

  /** What the open depot card last showed. */
  private readonly shownDepot = { id: -1, piles: -1, auto: false, wait: false, delivered: -1, warn: "" };
  /** When the open depot card last looked for a train standing there with the wrong wagons (`wrongWagonsAt`), ms. */
  private wagonCheckAt = -Infinity;
  private wagonWarn = "";
  private lineTimer = 0;

  constructor(private readonly host: TrainHost) {}

  // ---- depots and cargo -------------------------------------------------------------------------------------

  /**
   * A goods train standing at depot `d` that can't take what's there because none of its wagons carries it: "A train
   * here needs a hopper for stone" (the player's case: flatbeds at a quarry, nothing happening). "" for none. Asked at
   * most twice a second while the card is open (a lookup per train's bogie; nothing when no train is there).
   */
  private wrongWagonsAt(d: DepotState): string {
    const now = performance.now();
    if (now - this.wagonCheckAt < 500) return this.wagonWarn;
    this.wagonCheckAt = now;
    const { sim, economy } = this.host.game;
    let warn = "";
    for (const t of sim.trains()) {
      if (t.speed > 1 || !t.bogies.some((b) => economy.depotAtPiece(b.pieceId) === d) || !t.cars.some((c) => carCarries(c.kind))) continue;
      const h = loadHint(t, (pieceId) => economy.depotAtPiece(pieceId), null);
      if (h && h.depot === d && h.why === "wagon") {
        warn = tr("A train here needs {wagon} for {goods}", { wagon: wagonFor(h.kind), goods: goodsWord(h.kind) });
        break;
      }
    }
    this.wagonWarn = warn;
    return warn;
  }

  /** Show the metro line through a stop (its card's Show the line) for a few seconds: built once, hidden after. */
  showMetroLine(pieceId: number): void {
    const g = this.host.game;
    g.metroLine.show(g.layout, pieceId);
    g.invalidate();
    clearTimeout(this.lineTimer);
    this.lineTimer = window.setTimeout(() => {
      g.metroLine.hide();
      g.invalidate();
    }, LINE_MS);
  }

  openDepot(depotId: number): void {
    const g = this.host.game;
    this.host.clearSelection();
    this.selectedDepot = depotId;
    this.shownDepot.id = -1;
    // (Its place's name, as its stops and toasts say it, and its kind under it: `placeCardTitle`.)
    const { title, kind } = placeCardTitle(g, depotId, !!this.townCard);
    this.host.hud.showDepotCard(title, kind);
    const stop = g.economy.depot(depotId);
    this.host.hud.setDepotWiki(industryWikiUrl(stop ? (g.layout.getPiece(stop.pieceId)?.type ?? "") : ""));
    const metro = g.economy.isMetro(stop);
    this.host.hud.setDepotLine(metro);
    if (metro) this.host.hud.onShowLine = () => this.showMetroLine(stop!.pieceId);
    this.refreshDepotCard();
    this.host.keepClearOfCard(() => this.host.pieceCentre(g.economy.depot(depotId)?.pieceId ?? -1));
    // An industry the player placed moves too (select first, as anything else).
    if (this.host.movableIndustry(depotId) !== -1) this.host.hintDrag();
  }

  /** Draw the open depot card again (what's around it changed: an industry placed or taken up, hints switched). */
  redrawDepotCard(): void {
    this.shownDepot.id = -1;
    this.refreshDepotCard();
  }

  /** Keep the open depot card's pile counts current (call every frame). */
  refreshDepotCard(): void {
    const { game, hud } = this.host;
    if (this.selectedDepot === -1 || !hud.depotCardOpen) return;
    const d = game.economy.depot(this.selectedDepot);
    if (!d) return;
    // Only redraw the card when something on it changed (this runs every frame).
    // (A harbour's dock sheds change what its piles hold: they count here too.)
    // A school's card shows its research (Game mode), redrawn when that changes (its key: a counter, no allocation).
    if (d.role === "town" && this.townCard) {
      const key = this.townCard.key(d);
      const was = this.shownDepot;
      if (was.id === d.id && was.delivered === key && was.auto === d.auto) return;
      was.id = d.id;
      was.delivered = key;
      was.auto = d.auto;
      was.piles = -1;
      hud.updateDepotCard([], d.auto, null);
      this.townCard.show(d);
      return;
    }
    const delivered0 =
      d.role === "town"
        ? (game.economy.delivered.get(d.townId) ?? 0)
        : d.role === "school" && this.schoolCard
          ? this.schoolCard.key()
          : isStore(d.role) || givesChoice(d.role)
            ? storeKey(d)
            : d.role === "boatyard" || d.role === "shipyard"
              ? yardKey(game.economy.yardOrders.get(d.id))
              : d.sheds;
    const shown = this.shownDepot;
    // Every pile's count hashed into one number (a warehouse's or harbour's piles hold more than 15): no allocation on
    // this per-frame check.
    let pileKey = 0;
    for (let k = 0; k < d.piles.length; k++) pileKey = (Math.imul(pileKey, 0x01000193) ^ (d.piles[k] + 1)) | 0;
    // (A town's card is its ledger; a store's and a school's have rows of their own: only an industry's goods line says
    // what a train standing there lacks.)
    const warn = d.role === "town" || d.role === "school" || isStore(d.role) || RECIPES[d.role].gives.length === 0 ? "" : this.wrongWagonsAt(d);
    if (shown.id === d.id && shown.piles === pileKey && shown.auto === d.auto && shown.wait === d.waitFull && shown.delivered === delivered0 && shown.warn === warn) return;
    shown.warn = warn;
    shown.id = d.id;
    shown.piles = pileKey;
    shown.auto = d.auto;
    shown.wait = d.waitFull;
    shown.delivered = delivered0;
    this.depotChain?.(d);
    if (d.role === "school") {
      const r = this.schoolCard?.show() ?? { piles: [], note: "" };
      hud.updateDepotCard(r.piles, d.auto, null, r.note, !!r.idle);
      return;
    }
    const owed = RECIPES[d.role].owed;
    const economy = game.economy;
    // (A workshop's stone, taken only while a price needs it: listed while it holds some or some is owed.)
    let piles = pilesOf(d.role)
      .filter((kind) => !owed?.includes(kind) || d.piles[CARGO[kind].index] > 0 || (economy.owes?.(kind) ?? 0) > 0)
      .map((kind) => ({ label: `${GOODS_ICON[kind]} ${goodsName(kind)}`, count: d.piles[CARGO[kind].index], cap: capAt(d), wagon: wagonTag(kind) }));
    // A harbour's quay takes any good: it lists only what's there. (So does a town's card in Sandbox, which has no
    // ledger: a row for each of the nine goods a town takes was a wall of "0/12". Its chain rows say what can come.)
    if (d.role === "harbour" || d.role === "town") piles = piles.filter((p) => p.count > 0);
    // A yard building: what the hull has had against what it needs (its goods go in as they come, so its piles would
    // read 0 while the card says what's still to come).
    const building = (d.role === "boatyard" || d.role === "shipyard") && economy.yardOrders.get(d.id);
    if (building)
      piles = Object.entries(YARD_COSTS[building.build]).map(([k, n]) => ({ label: `${GOODS_ICON[k as CargoKind]} ${goodsName(k as CargoKind)}`, count: Math.min(n ?? 0, building.got[k as CargoKind] ?? 0), cap: n ?? 0, wagon: wagonTag(k as CargoKind) }));
    // A warehouse: how to use it, and a row for each good it holds or lists (its count, and what it lets trains do with
    // it), "Any other goods", and "+ Add a good" (goods the map makes, not shown yet). "Empty" while it holds nothing.
    if (isStore(d.role)) {
      hud.updateDepotCard([], d.auto, d.waitFull, piles.some((p) => p.count > 0) ? "" : storeStock(piles), false, say(STORE_HELP));
      const listed = CARGO_KINDS.filter((k) => d.piles[CARGO[k].index] > 0 || storeListed(d, k));
      const made = new Set<CargoKind>();
      for (const o of economy.allDepots()) {
        const r = RECIPES[o.role];
        if (r.routedOnly || o.role === "harbour") for (const k of CARGO_KINDS) if (o.piles[CARGO[k].index] > 0) made.add(k);
        if (!r.routedOnly && o.role !== "harbour") for (const k of r.gives) made.add(k);
      }
      hud.setStore({
        rows: listed.map((k) => ({ kind: k, count: d.piles[CARGO[k].index], cap: capAt(d), mode: storeModeOf(d, k), listed: storeListed(d, k), level: stockLevel(d, k), most: capAt(d) })),
        others: d.others,
        addable: CARGO_KINDS.filter((k) => made.has(k) && !listed.includes(k)),
      });
      return;
    }
    // An industry that gives several goods (the mine): a row each, its count and Gives / Doesn't give. Production runs
    // on whatever is set; trains load only what it gives.
    if (givesChoice(d.role)) {
      const gives = RECIPES[d.role].gives;
      const none = gives.every((k) => storeModeOf(d, k) === "off");
      hud.updateDepotCard([], d.auto, d.waitFull, none ? givesBlockText(say(DEPOT_NAMES[d.role as keyof typeof DEPOT_NAMES] ?? msg("Industry")), null) : "", false, say(GIVES_HELP));
      hud.setStore({ gives: true, others: null, addable: [], rows: gives.map((k) => ({ kind: k, count: d.piles[CARGO[k].index], cap: capAt(d), mode: storeModeOf(d, k), listed: true })) });
      return;
    }
    const delivered = d.role === "town" ? (game.economy.delivered.get(d.townId) ?? 0) : 0;
    const note = d.role === "town" ? tr("Delivered {n}", { n: delivered }) : d.role === "harbour" && piles.length === 0 ? tr("Nothing on the quay: drop goods here for the boats") : "";
    // A workshop: how its planks get there (a train on a route drops them only at its stops).
    hud.updateDepotCard(piles, d.auto, RECIPES[d.role].gives.length > 0 ? d.waitFull : null, note, false, d.role === "workshop" ? say(SHOP_HELP) : "", warn);
  }

  toggleDepotAuto(): void {
    const d = this.host.game.economy.depot(this.selectedDepot);
    if (!d) return;
    this.host.game.economy.setAuto(d.id, !d.auto);
    this.host.hud.toast(d.auto ? tr("The crane works trains by itself") : tr("Trains run straight through; move cargo by hand"));
    this.refreshDepotCard();
    this.host.changed();
  }

  /** The open warehouse's card: what it lets trains do with a good (listing it), or with `kind` null, any other good. */
  setStoreMode(kind: CargoKind | null, mode: StoreMode): void {
    const d = this.host.game.economy.depot(this.selectedDepot);
    if (!d || (!isStore(d.role) && !givesChoice(d.role))) return;
    this.host.game.economy.setStoreMode(d.id, kind, mode);
    this.refreshDepotCard();
    this.host.changed();
  }

  /** The open warehouse's card: a good's Keep stocked level a step (`STOCK_STEP`) down or up (spec 2026-11-30-stock-levels.md). */
  stepStoreStock(kind: CargoKind, step: -1 | 1): void {
    const d = this.host.game.economy.depot(this.selectedDepot);
    if (!d || !isStore(d.role)) return;
    const now = stockLevel(d, kind);
    // (To the next multiple of the step, so a level set some other way lines up again.)
    const next = step > 0 ? (Math.floor(now / STOCK_STEP) + 1) * STOCK_STEP : (Math.ceil(now / STOCK_STEP) - 1) * STOCK_STEP;
    this.host.game.economy.setStock(d.id, kind, next);
    this.refreshDepotCard();
    this.host.changed();
  }

  /** The open warehouse's card: a good taken off its list. */
  unlistStore(kind: CargoKind): void {
    const d = this.host.game.economy.depot(this.selectedDepot);
    if (!d || !isStore(d.role)) return;
    this.host.game.economy.unlistStore(d.id, kind);
    this.refreshDepotCard();
    this.host.changed();
  }

  toggleDepotWaitFull(): void {
    const d = this.host.game.economy.depot(this.selectedDepot);
    if (!d) return;
    this.host.game.economy.setWaitFull(d.id, !d.waitFull);
    this.refreshDepotCard();
    this.host.changed();
  }

  beginCargoDrag(from: CargoSlot, cargo: CargoKind, pointerId: number): void {
    const g = this.host.game;
    const pile = from.kind === "pile" ? g.economy.depot(from.depotId) : undefined;
    if (pile && !g.economy.givesByHand(pile, cargo)) {
      // Not lifted, and why: a town has bought it.
      this.host.setMode({ kind: "idle" });
      g.controls.enabled = true;
      this.host.hud.refuse(tr("Sold: what a town buys stays there"));
      return;
    }
    this.host.clearSelection();
    this.host.hud.hideCards();
    const ghost = g.depotView.makeHeld(cargo);
    g.scene.add(ghost);
    g.depotView.dragging = from;
    this.host.onPickup();
    this.host.setMode({ kind: "drag-cargo", pointerId, from, cargo, ghost, overTray: false });
  }

  dropCargo(m: DragCargoMode, x: number, y: number): void {
    const g = this.host.game;
    g.director.setEdgePointer(null);
    g.scene.remove(m.ghost);
    g.depotView.dragging = null;
    this.host.setMode({ kind: "idle" });
    const ground = m.overTray ? null : this.host.groundAt(x, y);
    const under = this.host.pick(x, y);
    const carId = under?.kind === "car" ? under.carId : under?.kind === "cargo" && under.slot.kind === "car" ? under.slot.carId : -1;
    const drop = ground && {
      kind: m.cargo,
      from: m.from,
      x: ground.x,
      z: ground.z,
      carId,
      piles: g.depotView.piles(),
      carAccepts: (id: number, kind: CargoKind) => g.economy.carAccepts(id, kind),
      pileAccepts: (id: number, kind: CargoKind) => {
        const d = g.economy.depot(id);
        return !!d && g.economy.pileAccepts(d, kind);
      },
    };
    const to = drop ? cargoDropTarget(drop) : null;
    if (to && g.economy.moveCargo(m.from, to)) {
      this.host.onPlaced(true);
      this.host.changed();
    } else if (!to && drop && putsBack(drop)) {
      // Let go back on its own pile (or wagon): put back, nothing refused.
    } else {
      this.host.onRefused();
      // (A refusal, as for a piece put down where it can't go: at once, and said once while it's up.)
      this.host.hud.refuse(
        m.cargo === "log"
          ? tr("Logs go on a flatbed wagon or the sawmill's log pile")
          : m.cargo === "planks"
            ? tr("Planks go on a flatbed wagon or a station's goods pile")
            : plural(m.cargo)
              ? tr("{goods} go on {wagon}, or a pile that takes it", { goods: goodsName(m.cargo), wagon: aWagonFor(m.cargo) || tr("a wagon that carries it") })
              : tr("{goods} goes on {wagon}, or a pile that takes it", { goods: goodsName(m.cargo), wagon: aWagonFor(m.cargo) || tr("a wagon that carries it") }),
      );
    }
  }

  // ---- dragging trains --------------------------------------------------------------------------------------

  beginTrainPickup(carId: number, pointerId: number): void {
    const g = this.host.game;
    const sim = g.sim;
    const found = sim.findCar(carId);
    if (!found || found.train.derailed) {
      // Derailed cars are tapped to re-rail, not dragged.
      this.host.setMode({ kind: "idle" });
      g.controls.enabled = true;
      return;
    }
    this.host.clearSelection();
    this.host.hud.hideCards();
    const t = found.train;
    // The load goes with the train in the hand, so it survives the cars being off the track for a moment.
    const cars: HeldCar[] = t.cars.map((c) => {
      const cargo = g.economy.cargoOf(c.id);
      return { kind: c.kind, facing: c.facing, lever: c.lever, id: c.id, look: sim.lookOf(c.id), ...(cargo.kind ? { cargo: { kind: cargo.kind, count: cargo.count } } : {}) };
    });
    const origin = t.derailed ? null : { ...t.bogies[0] };
    // (Told before it's lifted: a change prunes the economy, and a train not on the track then would lose its line and
    // route, #4. Back in the box, `dropTrain` prunes it.)
    this.host.changed();
    sim.removeTrain(t.id);
    this.host.setMode({ kind: "drag-train", pointerId, cars, origin, ghost: this.trainGhost(cars), target: null, overTray: false, motion: createPointerMotion(), facing: null });
  }

  dropTrain(m: DragTrainMode): void {
    const g = this.host.game;
    g.director.setEdgePointer(null);
    g.scene.remove(m.ghost);
    disposeObject(m.ghost);
    this.host.setMode({ kind: "idle" });
    const fresh = !m.origin;
    if (m.overTray) {
      if (m.origin) this.host.hud.toast(tr("Back in the box"));
      // (Off the map for good, as with Remove: off its line now, not at the next track edit.)
      if (m.origin) {
        g.sim.box(m.cars);
        g.economy.prune();
      }
      if (fresh) this.host.onTrayTrainDropped(false);
      this.host.changed();
      return;
    }
    // Dropped onto or by another train: couple on to its nearer end.
    if (m.target && (this.joinTrain(m.cars, m.target) || this.placeTrain(m.cars, m.target, true))) {
      if (fresh) this.host.onTrayTrainDropped(true);
      this.host.changed();
      return;
    }
    // (Back where it was picked up; taken meanwhile, another train run in there, on the nearest free stretch: never lost.)
    if (m.origin) this.placeTrain(m.cars, m.origin, false, true);
    if (fresh) this.host.onTrayTrainDropped(false);
    this.host.hud.toast(m.target ? tr("Not enough track there") : tr("Drop trains onto the track"));
    this.host.changed();
  }

  /**
   * Couple held cars on to the train nearest where they're dropped (`at`, on the track), at its nearer end, as one
   * train that keeps its place. False (nothing changed) if no train is near enough or there's no room.
   */
  private joinTrain(cars: HeldCar[], at: Cursor): boolean {
    const g = this.host.game;
    const sim = g.sim;
    const drop = cursorWorld(g.layout, at, createWorldSample());
    // How near (mm) the drop point must be to a train's end: half the held cars' length and a hand's width more.
    const heldLength = cars.reduce((n, c) => n + CAR_SPECS[c.kind].length + COUPLER_GAP, 0);
    let best: { id: number; front: boolean; d: number } | null = null;
    // Two trains each with an engine stay two trains (each keeps its own route): wagons join a train, an engine
    // joins wagons.
    const heldEngine = cars.some((c) => c.kind === "engine");
    for (const t of sim.trains()) {
      const id = t.id;
      if (t.derailed || (heldEngine && t.cars.some((c) => c.kind === "engine"))) continue;
      const ends = [t.world[0], t.world[t.world.length - 1]];
      ends.forEach((w, k) => {
        const d = Math.hypot(w.x - drop.x, w.z - drop.z);
        if (Math.abs(w.y - drop.y) < 20 && d < heldLength / 2 + JOIN_REACH && (!best || d < best.d)) best = { id, front: k === 0, d };
      });
    }
    if (!best) return false;
    const { id, front } = best;
    const t0car = sim.getTrain(id)!.cars[0].id;
    // The nearer end first; then the train's other end (QA 2026-11-03: a wagon dropped on the front of an engine standing
    // at a buffer found no room there, and was refused, though its rear was free).
    if (this.joinAt(cars, id, front)) return true;
    // (A try that lifted their train and put it back gave it a new id: found again by a car of it.)
    const again = sim.findCar(t0car)?.train.id;
    return again !== undefined && this.joinAt(cars, again, !front);
  }

  /** Couple `cars` on to train `id`'s front or rear end, if there's track for them there. */
  private joinAt(cars: HeldCar[], id: number, front: boolean): boolean {
    const g = this.host.game;
    const sim = g.sim;
    const t = sim.getTrain(id);
    if (!t) return false;
    const theirs: HeldCar[] = t.cars.map((c) => {
      const cargo = g.economy.cargoOf(c.id);
      return { kind: c.kind, facing: c.facing, lever: c.lever, id: c.id, look: sim.lookOf(c.id), ...(cargo.kind ? { cargo: { kind: cargo.kind, count: cargo.count } } : {}) };
    });
    const lead = { ...t.bogies[0] };
    const together = front ? [...cars, ...theirs] : [...theirs, ...cars];
    // In front, the new lead axle is ahead of theirs by the held cars' length along the track.
    const newLead = { ...lead };
    if (front) {
      const ahead = trainSpan(together, cars.length);
      if (advanceCursor(g.layout, newLead, ahead, null, createAdvance()).status !== ADV_OK) return false;
    }
    sim.removeTrain(id);
    if (this.placeTrain(together, newLead)) return true;
    this.placeTrain(theirs, lead, false, true);
    return false;
  }

  /**
   * Put a train down: exactly at `at`, or `around` it (a drop, centred on the point); `back` where it was picked up,
   * or the nearest free stretch if that's taken (`Sim.putBack`).
   */
  placeTrain(cars: HeldCar[], at: Cursor, around = false, back = false): boolean {
    const g = this.host.game;
    const sim = g.sim;
    const kinds = cars.map((c) => c.kind);
    const ids = cars.every((c) => c.id !== undefined) ? cars.map((c) => c.id!) : undefined;
    const r = around ? sim.addTrainAround(kinds, at, ids) : back ? sim.putBack(kinds, at, ids) : sim.addTrain(kinds, at, ids);
    if (r.kind !== "placed") return false;
    const t = sim.getTrain(r.trainId)!;
    t.cars.forEach((car, i) => {
      sim.setLook(car.id, cars[i].look ?? "classic");
      if (cars[i].facing === -1) sim.flipCar(car.id);
      if (car.kind === "engine") sim.setLever(car.id, cars[i].lever);
      const cargo = cars[i].cargo;
      if (cargo) g.economy.setCargo(car.id, cargo.kind, cargo.count);
    });
    return true;
  }

  trainGhost(cars: { kind: CarKind; facing: 1 | -1; id?: number; look?: CarLook }[]): Group {
    const g = new Group();
    let x = 0;
    cars.forEach((c, i) => {
      const spec = CAR_SPECS[c.kind];
      if (i > 0) x -= COUPLER_GAP + spec.length / 2;
      const model = buildCarModel(c.kind, this.host.game.mats, carVariant(c.kind, c.id ?? i), c.look).root;
      model.position.x = x - (i === 0 ? spec.length / 2 - spec.bogieInset : 0);
      if (c.facing === -1) model.rotation.y = Math.PI;
      g.add(model);
      x = model.position.x - spec.length / 2;
    });
    // Centred between the first and last bogies, as a dropped train is placed (see `Sim.addTrainAround`).
    const span = -(x + CAR_SPECS[cars[cars.length - 1].kind].bogieInset);
    for (const m of g.children) m.position.x += span / 2;
    // Which way it'll go, at the end its engine faces: an arrow on the track just past it (picked by the pointer's way
    // along the track, `facingSaid`).
    const engine = cars.find((c) => c.kind === "engine");
    if (engine) {
      const first = g.children[0];
      const last = g.children[g.children.length - 1];
      const end = engine.facing === 1 ? first.position.x + CAR_SPECS[cars[0].kind].length / 2 : last.position.x - CAR_SPECS[cars[cars.length - 1].kind].length / 2;
      const arrow = facingArrow();
      arrow.position.set(end + engine.facing * 14, 0.5, 0);
      if (engine.facing === -1) arrow.rotation.y = Math.PI;
      g.add(arrow);
    }
    g.visible = false;
    this.host.game.scene.add(g);
    return g;
  }
}

import { goodsName } from "../economy/cargo";
import { listed } from "../lib/words";
import { mid, msg, say, tr, trn } from "../i18n";
import type { ToyAudio } from "../audio/audio";
import { CARGO, CARGO_KINDS, type CargoKind, capAt, type DepotState, GOODS_ICON, MAX_SHEDS, SHED_CAP } from "../economy";
import { type Bag, describe as describeGoods, minus, total } from "../economy/goods";
import { LandEditor } from "../landscape/edit";
import { propsInRect } from "../props/placement";
import { type RibbonSpec, RouteView } from "../render/route-view";
import { connectorRef, getPieceDef, type Ignore, type PieceTypeId, type Pose, pathLength, pieceOfRef } from "../track";
import type { Editor } from "../editor/editor";
import { exportToggle, harbourGoods, loadPays, onQuayText, quayCounts } from "../ui/harbour-quay";
import type { Hud } from "../ui/hud";
import { GAME_INDUSTRY_TAB } from "../ui/tray-catalogue";
import { type KeepRow, type MakeRow, schoolYardHtml, type WorkshopPanel } from "../ui/workshop-panel";
import { type Airports, airportLines } from "./airports";
import { type Airships, mastLines, type tourSights } from "./airship";
import type { Need } from "./blueprints";
import { dateOf } from "./calendar";
import { type Crafting, makeNote, orderPlanks, owedText, takeFromWorkshops, workshops, workshopStock, yardKeeps } from "./crafting";
import { MAX_TRACKS, planTracks, TRACK_PRICES, TRACK_ROLES, TRACKS_TECH, tracksAfter, type TracksPlan } from "./depot-tracks";
import { fieldPrice, fieldSpot, plantField } from "./fields";
import type { Game } from "./game";
import { grandRiders } from "./grand";
import { BUY_LOT, buyPrice, goodsForSale, type HarbourTrade, importCap, lighthouseNear, SHED_PRICE, shipCalls } from "./harbours";
import { amountText, rateFor, resourceAt, SITE_RULES, yardMiddle } from "./industries";
import type { Interaction } from "./interaction";
import type { GameMode } from "./modes";
import { canPower, POWERED_RATE, powerOf } from "./power";
import type { Progress } from "./progress";
import { radioRiders, radioTowns } from "./radio";
import { placeName } from "./route-stops";
import { sparkView } from "./spark-text";
import { needMet, techOf } from "./tech";
import { portPays, priceOf, specialtyRiders } from "./specialty";
import { costText, isEngineThing, isFree, isGift, ruleOf, THING_RULES, type ThingId, thingName } from "./things";
import { depotName } from "./world";
import { depotMachineLines } from "./yard-machine-words";

/** The least time between two workings out of an open workshop card as it stands (ms: see `workshopFrame`). */
const WORKSHOP_MS = 250;

/** What a harbour card's rows show of its quay (spec 2026-11-30-seaport-control.md §1). */
interface HarbourQuay {
  on: (k: CargoKind) => number;
  kept: (k: CargoKind) => boolean;
  pays: (k: CargoKind) => number;
}

/** The workshop's shelves that aren't the tray's own. */
const TRACK_SHELF = msg("Track");
const TRAINS_SHELF = msg("Trains");

export interface DepotCardsHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly audio: ToyAudio;
  readonly interaction: Interaction;
  readonly workshopPanel: WorkshopPanel;
  readonly harbourTrade: HarbourTrade;
  readonly airports: Airports;
  readonly airships: Airships;
  readonly shelfOfThing: ReadonlyMap<ThingId, string>;
  readonly editor: () => Editor;
  readonly mode: () => GameMode;
  readonly progress: () => Progress;
  readonly crafting: () => Crafting;
  readonly yardSpare: () => { planks: number; for: ThingId | null };
  readonly sightsOf: (d: DepotState) => ReturnType<typeof tourSights>;
  readonly keepRowsOf: (yard: DepotState) => KeepRow[];
  readonly thingLabel: (id: ThingId) => string;
  readonly costTag: (goods: Bag, coins?: number) => string;
  readonly describeNeed: (n: Need) => string;
  readonly industriesChanged: () => void;
  readonly scheduleSave: () => void;
}

/**
 * Manages Game-mode depot & industry card panels (farm fields, sawmill hint, airship mast, airport,
 * depot multi-track upgrades, load-in-place warning, harbour standing orders & sheds, power/sparks/radio/yard
 * machines, school yard mode, and workshop crafting panel).
 */
export class DepotCardsController {
  private farmShown = "";
  private sawmillShown = "";
  private mastShown = "";
  private mastSightsKey = "";
  private mastSights: ReturnType<typeof tourSights> | null = null;
  private airportShown = "";

  private tracksShown = "";
  private tracksRow: HTMLElement | null = null;
  private tracksView: RouteView | null = null;
  private tracksLit = false;

  private pointsShown = -1;
  private pointsRow: HTMLElement | null = null;

  private harbourShown = "";
  private harbourLine: HTMLElement | null = null;

  private radioShown: { key: string; towns: Map<number, number> } = { key: "", towns: new Map() };
  private powerShown = "";
  private powerVersion = -1;
  private readonly sparksSeen = new WeakSet<object>();
  private machinesShownId = -1;

  private schoolYardShown = "";
  private workshopShown = -1;
  /** When `workshopFrame` last worked its card out (ms). */
  private workshopAt = -Infinity;

  private readonly tracksCheck = (t: PieceTypeId, f: boolean, pose: Pose, y: number, ignore: Ignore) => this.host.interaction.placeWhyIgnoring(t, f, pose, y, ignore);

  constructor(private readonly host: DepotCardsHost) {
    host.hud.depotYard.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-school]");
      const d = host.game.economy.depot(host.interaction.openDepotId);
      if (!b || d?.role !== "school") return;
      e.stopPropagation();
      if (b.classList.contains("active")) return;
      host.game.economy.setTakesAll(d.id, b.dataset.school === "first");
      this.showSchoolYard();
      host.scheduleSave();
    });
  }

  /** A farm yard's card (Game mode): its fields, how fast that makes it work, and a field to plant with coins. */
  showFarm(): void {
    const { game, hud, audio, interaction } = this.host;
    const progress = this.host.progress();
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.depot(id);
    const piece = d && d.role === "farm" ? game.layout.getPiece(d.pieceId) : undefined;
    if (!d || !piece) {
      this.farmShown = "";
      return;
    }
    const r = resourceAt(game.landscape, "farm", piece.pose)!;
    const price = fieldPrice(progress.fieldsPlanted);
    const key = `${id}:${r.count}:${price}:${progress.coins >= price}`;
    if (key === this.farmShown) return;
    this.farmShown = key;
    const box = hud.depotExtra;
    box.hidden = false;
    box.innerHTML = "";
    const line = document.createElement("div");
    line.className = "farm-fields";
    const speed = Math.round(rateFor(r.count, r.need) * 100);
    // (In whole fields, as the player sees them: `amountText`. Short of full speed, how to get there.)
    line.textContent = r.count < r.need
      ? tr("Farm fields nearby: {n} of {need} (works at {speed}% speed). Plant a field to work faster", { n: amountText(r.rule, r.count), need: amountText(r.rule, r.need), speed })
      : tr("Farm fields nearby: {n} of {need} (works at {speed}% speed)", { n: amountText(r.rule, r.count), need: amountText(r.rule, r.need), speed });
    const plant = document.createElement("button");
    plant.className = "chip text farm-plant";
    plant.textContent = tr("Plant a field · {cost}", { cost: this.host.costTag({}, price) });
    plant.title = tr("A field of crops on open grass near this yard (trees there are felled)");
    plant.disabled = progress.coins < price;
    plant.addEventListener("click", (e) => {
      e.stopPropagation();
      const curProgress = this.host.progress();
      const p = game.layout.getPiece(d.pieceId);
      if (!p || curProgress.coins < fieldPrice(curProgress.fieldsPlanted)) return;
      const landEd = new LandEditor(game.landscape, game.layout, { inRect: (x0, z0, x1, z1) => propsInRect(game.props, (a) => game.footprintOf(a), x0, z0, x1, z1) });
      const cells = fieldSpot(game.landscape, landEd, yardMiddle(p.pose), SITE_RULES.farm!.reach);
      if (!cells) {
        hud.toast(tr("No open grass near this farm yard for a field"));
        return;
      }
      curProgress.coins -= fieldPrice(curProgress.fieldsPlanted);
      curProgress.fieldsPlanted++;
      game.editLand(plantField(game.landscape, cells));
      this.host.industriesChanged();
      hud.setCoins(curProgress.coins);
      hud.toast(tr("A field planted: more grain for the farm yard"), true);
      audio.news("done");
      this.showFarm();
      this.host.scheduleSave();
    });
    box.append(line, plant);
  }

  /** A sawmill's card (Game mode): a hint at the faster-sawmills blueprint until it's learned. */
  showSawmill(): void {
    const { game, hud, interaction } = this.host;
    const progress = this.host.progress();
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.depot(id);
    const tech = techOf("sawmills2");
    if (!d || d.role !== "sawmill" || !tech || progress.learned.has(tech.id)) {
      if (this.sawmillShown !== "") hud.depotExtra.hidden = true;
      this.sawmillShown = "";
      return;
    }
    const unmet = tech.requires.filter((n) => !needMet(progress, n));
    const text = unmet.length > 0 ? tr("Faster sawmills: {research}, after {needs}", { research: say(tech.label), needs: listed(unmet.map(this.host.describeNeed)) }) : tr("Faster: {research} (blueprint)", { research: say(tech.label) });
    if (text === this.sawmillShown) return;
    this.sawmillShown = text;
    const box = hud.depotExtra;
    box.hidden = false;
    box.innerHTML = "";
    const line = document.createElement("div");
    line.className = "station-waiting";
    line.textContent = text;
    box.append(line);
  }

  /** A mast's card (Game mode): who's aboard, what there is to see, and the fare; or the tour in the air. */
  showMast(): void {
    const { game, hud, interaction, airships } = this.host;
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.depot(id);
    if (!d || d.role !== "mast") {
      this.mastShown = "";
      return;
    }
    // (The sights counted again only when the map or the trains change: a key, not a frame.)
    const sk = `${d.id}|${game.layout.revision}|${game.sim.trainCount}`;
    if (sk !== this.mastSightsKey) {
      this.mastSightsKey = sk;
      this.mastSights = this.host.sightsOf(d);
    }
    const lines = mastLines(d, airships.state(d.id), this.mastSights!);
    const key = lines.join("\n");
    if (key === this.mastShown && hud.depotExtra.childElementCount > 0) return;
    this.mastShown = key;
    const box = hud.depotExtra;
    box.hidden = false;
    box.innerHTML = "";
    for (const text of lines) {
      const line = document.createElement("div");
      line.className = "station-waiting";
      line.textContent = text;
      box.append(line);
    }
  }

  /** An airport's card (Game mode): its next plane, its lounge, its visitors. Drawn again only when its text changes. */
  showAirport(): void {
    const { game, hud, interaction, airports } = this.host;
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.depot(id);
    if (!d || d.role !== "airport") {
      this.airportShown = "";
      return;
    }
    const lines = airportLines(d, airports.nextIn(d.id));
    const key = lines.join("\n");
    if (key === this.airportShown && hud.depotExtra.childElementCount > 0) return;
    this.airportShown = key;
    const box = hud.depotExtra;
    box.hidden = false;
    box.innerHTML = "";
    for (const text of lines) {
      const line = document.createElement("div");
      line.className = "station-waiting";
      line.textContent = text;
      box.append(line);
    }
  }

  // ---- depot tracks: an industry upgraded to 2, then 3 tracks, from its card (Sidings learned) ---------------------
  // docs/superpowers/specs/2026-11-04-depot-tracks.md. Its row is its own element, put back if another row cleared it.

  private lightTracks(ids: readonly number[]): void {
    const { game } = this.host;
    if (ids.length === 0) {
      if (this.tracksLit) {
        this.tracksView?.clear();
        if (this.tracksView) this.tracksView.group.userData.colours = [];
        this.tracksLit = false;
        game.redraw();
      }
      return;
    }
    if (!this.tracksView || this.tracksView.layoutOf !== game.layout) {
      if (this.tracksView) {
        game.scene.remove(this.tracksView.group);
        this.tracksView.dispose();
      }
      this.tracksView = new RouteView(game.layout, game.mats);
      this.tracksView.group.name = "depot-tracks-unjoined";
      game.scene.add(this.tracksView.group);
    }
    const runs = ids.flatMap((pieceId) => {
      const p = game.layout.getPiece(pieceId);
      return p ? [{ pieceId, pathIndex: 0, s0: 0, s1: pathLength(getPieceDef(p.type, p.flipped).paths[0].geom) }] : [];
    });
    const ribbons: RibbonSpec[] = [{ runs, colour: "#c27a22" }];
    this.tracksView.show(ribbons, []);
    // (For the e2e: what's lit.)
    this.tracksView.group.userData.colours = ribbons.map((r) => r.colour);
    this.tracksLit = true;
    game.redraw();
  }

  showTracks(): void {
    const { game, hud, interaction } = this.host;
    const progress = this.host.progress();
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.liveDepot(id);
    if (!d || !TRACK_ROLES.has(d.role) || !progress.learned.has(TRACKS_TECH)) {
      this.tracksShown = "";
      this.tracksRow = null;
      this.lightTracks([]);
      return;
    }
    const n = game.economy.trackCount(d.id);
    const stock = workshopStock(game.world);
    const key = `${id}|${n}|${game.layout.revision}|${game.landscape.grid.revision}|${stock.planks ?? 0}|${stock.stone ?? 0}`;
    if (key === this.tracksShown && this.tracksRow?.isConnected) return;
    this.tracksShown = key;
    this.tracksRow?.remove();
    const box = (this.tracksRow = document.createElement("div"));
    box.className = "depot-tracks";
    const title = document.createElement("div");
    title.className = "station-waiting";
    title.textContent = n === 1 ? tr("One track: a train waits on the line while another is loaded") : tr("{n} tracks: {n} trains stand here, the crane serving each in turn", { n });
    box.append(title);
    // A track laid beside it and not joined yet: say so, and how, and light it (its pieces: the middle, and the ends
    // laid with it).
    const unjoined = game.economy.unjoinedTracks(d);
    const roads = game.economy.roadsOf(d.id).map((r) => r.pieceId);
    const ends = new Set(game.economy.tracksOf(d.id)?.ends ?? []);
    const lit = unjoined.flatMap((road) => [road, ...[0, 1].map((i) => pieceOfRef(game.layout.joinedConnector(connectorRef(road, i)))).filter((pieceId) => ends.has(pieceId))]);
    this.lightTracks(lit);
    if (unjoined.length > 0) {
      const join = document.createElement("div");
      join.className = "station-waiting depot-tracks-join";
      const second = unjoined.includes(roads[0]);
      // (An older save's second track ran on past the yard's ends: the line's Splits go a straight further out.)
      const runsOn = [...ends].length > 0;
      join.textContent = second
        ? runsOn
          ? tr("Join the second track to the line (lit on the map) with points of your own: a Split on the line at each end of it, and trains load there too")
          : tr("Join the second track to the line: drag a Split from the Switch shelf onto the line at each end of the yard (the track's lit on the map), and trains load there too. A train longer than the yard needs room: lay a straight or two on each end of the track first, and the Splits beyond them")
        : tr("Join the third track (lit on the map): a Split at each end, its legs on the second and third tracks, with the line's Splits a straight further out to meet it");
      box.append(join);
    }
    if (n < MAX_TRACKS) {
      const price = TRACK_PRICES[(n + 1) as 2 | 3];
      const plan = planTracks(game.world, d, this.tracksCheck);
      const b = document.createElement("button");
      b.className = "chip text depot-tracks-btn";
      b.dataset.tracks = String(n + 1);
      b.innerHTML = n === 1 ? tr("⬆ Second track · {cost}", { cost: this.host.costTag(price, 0) }) : tr("⬆ Third track · {cost}", { cost: this.host.costTag(price, 0) });
      b.title = tr("Lay another track beside it, for you to join to the line: its crane reaches over to load a train there too");
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this.addTrack(d);
      });
      box.append(b);
      if (typeof plan === "string") {
        b.disabled = true;
        const why = document.createElement("div");
        why.className = "station-waiting depot-tracks-why";
        why.textContent = plan;
        box.append(why);
      }
    }
    hud.depotExtra.hidden = false;
    hud.depotExtra.append(box);
  }

  // ---- load in place: a train standing on points as it loads (no spot at this depot clears them), said on the card ---
  // docs/superpowers/specs/2026-11-16-load-in-place.md. A row of its own, put back if another row cleared it; written
  // only when it changes (a look at the depot's trains each frame while its card is open).

  showOnPoints(): void {
    const { game, hud, interaction } = this.host;
    const id = interaction.openDepotId;
    const on = id !== -1 && game.economy.pointsAt(id);
    if (!on) {
      this.pointsRow?.remove();
      this.pointsRow = null;
      this.pointsShown = -1;
      return;
    }
    if (this.pointsShown === id && this.pointsRow?.isConnected) return;
    this.pointsShown = id;
    this.pointsRow?.remove();
    const row = (this.pointsRow = document.createElement("div"));
    row.className = "station-waiting depot-on-points";
    row.textContent = tr("A train too long for this yard stands on the points as it loads: lay track between the yard and the points");
    hud.depotExtra.hidden = false;
    hud.depotExtra.append(row);
  }

  /** Put goods back on the first workshop's piles (an upgrade undone). */
  private giveToWorkshops(bag: Partial<Record<CargoKind, number>>): void {
    const shop = workshops(this.host.game.world)[0];
    if (!shop) return;
    for (const k of CARGO_KINDS) if (bag[k]) shop.piles[CARGO[k].index] += bag[k]!;
  }

  /**
   * Give depot `d` one more track: laid beside its own (for the player to join to the line), its record and its price,
   * all one undo step (undone, the goods go back to the workshop; redone, they're taken again if they're there).
   */
  private addTrack(d: DepotState): void {
    const { game, hud, audio } = this.host;
    const editor = this.host.editor();
    const plan: TracksPlan | string = planTracks(game.world, d, this.tracksCheck);
    if (typeof plan === "string") {
      hud.toast(plan, false, 3600);
      audio.refuse();
      return;
    }
    const price = TRACK_PRICES[plan.tracks];
    if (workshops(game.world).length === 0) {
      hud.toast(tr("Place your workshop (Industries tab): another track's planks come from there"), false, 3600);
      audio.refuse();
      return;
    }
    if (!takeFromWorkshops(game.world, price)) {
      hud.toast(tr("Another track needs {cost} at the workshop", { cost: this.host.costTag(price, 0) }), false, 3600);
      audio.refuse();
      return;
    }
    const before = game.economy.tracksOf(d.id);
    const prev = { roads: before?.roads.map((r) => r.pieceId) ?? [], ends: [...(before?.ends ?? [])], ladder: [...(before?.ladder ?? [])] };
    let paid = true;
    const laid = editor.group(() => {
      const ids = editor.replaceRun(plan.covers, plan.pieces);
      if (ids.length !== plan.pieces.length) return;
      const after = tracksAfter(plan, ids);
      game.economy.setTracks(d, after.roads, after.ends, after.ladder);
      editor.recordRoutes({
        redo: () => {
          game.economy.setTracks(d, after.roads, after.ends, after.ladder);
          paid = takeFromWorkshops(game.world, price);
        },
        undo: () => {
          game.economy.setTracks(d, prev.roads, prev.ends, prev.ladder);
          if (paid) this.giveToWorkshops(price);
          paid = false;
        },
      });
    });
    if (!laid || game.economy.trackCount(d.id) !== plan.tracks) {
      this.giveToWorkshops(price);
      hud.toast(tr("Another track can't go there just now"), false, 3600);
      audio.refuse();
      return;
    }
    this.host.industriesChanged();
    if (game.depotView.syncTracks(game.economy, game.layout)) game.invalidate();
    // (The group's step goes on the undo stack only once it's whole: the Undo button is told after.)
    hud.setHistory(editor.canUndo, editor.canRedo);
    hud.toast(tr("{place} has {n} tracks now: join the new one to the line with points", { place: placeName(game.world, d.id), n: plan.tracks }), false, 3600);
    audio.news("done");
    this.tracksShown = "";
    this.host.scheduleSave();
  }

  /**
   * A harbour's goods, one row each (`goods`): its name, what's on the quay, the price; import − count + for goods its
   * boats sell (`forSale`); and last its Export switch (off: kept on the quay for trains and tugs).
   */
  private harbourOrder(id: number, goods: CargoKind[], forSale: CargoKind[], ordered: Bag, cap: number, last: ReturnType<HarbourTrade["lastDelivery"]>, quay: HarbourQuay): HTMLElement {
    const { game, hud, harbourTrade } = this.host;
    const buy = document.createElement("div");
    buy.className = "harbour-buy";
    const n = total(ordered);
    const cost = forSale.reduce((a, k) => a + (ordered[k] ?? 0) * buyPrice(k), 0);
    const head = document.createElement("div");
    head.className = "harbour-buy-line";
    head.textContent =
      forSale.length === 0 ? "" : n > 0 ? tr("Every boat brings {goods} ({n} of {cap}): {coins} coins, paid as it comes off", { goods: describeGoods(ordered), n, cap, coins: cost }) : tr("Order goods for every boat to bring, up to {cap} a boat:", { cap });
    if (forSale.length > 0) buy.append(head);
    // The columns' heads (Import over − count +, Export over the switches); what the switches mean goes under the rows,
    // so the rows stand where the order's always were.
    const heads = document.createElement("div");
    heads.className = "harbour-order-heads";
    heads.innerHTML = `<span></span><span class="harbour-order-head-import">${forSale.length > 0 ? tr("Import") : ""}</span><span class="harbour-order-head-export">${tr("Export")}</span>`;
    buy.append(heads);
    const redraw = () => {
      this.harbourShown = "";
      this.showHarbour();
      this.host.scheduleSave();
    };
    const toggle = (k: CargoKind, keep: boolean) => {
      game.economy.setQuayKeep(id, k, keep);
      hud.toast(keep ? tr("Boats leave {goods} on the quay, for trains and tugs", { goods: mid(goodsName(k)) }) : tr("Boats take {goods} again", { goods: mid(goodsName(k)) }), false, 2400);
      redraw();
    };
    for (const k of goods) {
      const row = document.createElement("div");
      row.className = "harbour-order-row";
      row.dataset.good = k;
      const what = document.createElement("span");
      what.className = "harbour-order-good";
      // (Its price both ways: what a unit costs to import, what the next boat pays a load of it.)
      const coin = `<i class="coin-dot" aria-label="${tr("coins")}"></i>`;
      const buys = forSale.includes(k) ? `${tr("buy {price}||a good's price at the harbour", { price: `${buyPrice(k)}${coin}` })} · ` : "";
      what.innerHTML = `${GOODS_ICON[k] ?? ""} ${mid(goodsName(k))} <span class="harbour-order-price">${buys}${tr("sells {price}||a good's price at the harbour", { price: `${quay.pays(k)}${coin}` })}</span><span class="harbour-quay-n">${onQuayText(quay.on(k))}</span>`;
      if (!forSale.includes(k)) {
        // (Not sold by the boats: no − count +, its switch still last.)
        const none = document.createElement("span");
        none.className = "harbour-order-none";
        row.append(what, none, exportToggle(k, quay.kept(k), toggle));
        buy.append(row);
        continue;
      }
      const less = document.createElement("button");
      less.className = "chip harbour-order-less";
      less.textContent = "−";
      less.setAttribute("aria-label", tr("{n} fewer {goods} every boat", { n: BUY_LOT, goods: mid(goodsName(k)) }));
      less.disabled = !ordered[k];
      less.addEventListener("click", (e) => {
        e.stopPropagation();
        harbourTrade.less(game.economy, id, k);
        redraw();
      });
      const count = document.createElement("span");
      count.className = "harbour-order-n";
      count.textContent = String(ordered[k] ?? 0);
      const more = document.createElement("button");
      more.className = "chip harbour-order-more";
      more.textContent = "+";
      more.setAttribute("aria-label", tr("{n} more {goods} every boat", { n: BUY_LOT, goods: mid(goodsName(k)) }));
      more.disabled = harbourTrade.full(game.economy, id, cap);
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!harbourTrade.order(game.economy, id, k, cap)) hud.toast(tr("A boat brings {cap} loads at most", { cap }), false);
        redraw();
      });
      row.append(what, less, count, more, exportToggle(k, quay.kept(k), toggle));
      buy.append(row);
    }
    const exportLine = document.createElement("div");
    exportLine.className = "harbour-buy-line harbour-export-line";
    exportLine.textContent = goods.some((k) => quay.kept(k)) ? tr("Boats take only goods set to Export; the rest stays on the quay for trains and tugs.") : tr("Boats take every good on the quay: switch Export off to keep one for trains and tugs.");
    buy.append(exportLine);
    if (last) {
      const why = last.short === "room" ? tr("the quay was full") : tr("too few coins");
      const got = total(last.goods);
      const said = document.createElement("div");
      said.className = "harbour-buy-line harbour-last";
      said.textContent = got === 0
          ? tr("The last boat's goods all went back: {why}.", { why })
          : last.short
            ? tr("The last boat brought {goods} for {coins} coins; the rest went back: {why}.", { goods: describeGoods(last.goods), coins: last.coins, why })
            : tr("The last boat brought {goods} for {coins} coins.", { goods: describeGoods(last.goods), coins: last.coins });
      buy.append(said);
    }
    return buy;
  }

  /** When `harbourFrame` last worked its card out (ms), and the harbour that was. */
  private harbourAt = 0;
  private harbourFor = -1;

  /**
   * Each frame: an open harbour's card kept current, worked out again at most every `WORKSHOP_MS` while it's the same
   * harbour's (its key reads the trade's words, what's for sale on the map and each good's price: all of it 30 times
   * a second, paused too, to find nothing changed). One just opened is drawn at once; a tap on the card calls
   * `showHarbour` itself.
   */
  harbourFrame(now: number): void {
    const id = this.host.mode() === "game" ? this.host.interaction.openDepotId : -1;
    if (id !== -1 && id === this.harbourFor && this.harbourLine?.isConnected && now - this.harbourAt < WORKSHOP_MS) return;
    this.harbourAt = now;
    this.harbourFor = id;
    this.showHarbour();
  }

  /** A harbour's card (Game mode): when the next boat calls, and dock sheds to build. */
  showHarbour(): void {
    const { game, hud, audio, interaction, harbourTrade } = this.host;
    const progress = this.host.progress();
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    if (id === -1 || game.economy.depot(id)?.role !== "harbour") {
      this.harbourShown = "";
      this.harbourLine = null;
      return;
    }
    const d = game.economy.depot(id)!;
    const canShed = progress.learned.has("dock-sheds") && d.sheds < MAX_SHEDS;
    const piece = game.layout.getPiece(d.pieceId);
    const lit = !!piece && progress.learned.has("lighthouse") && lighthouseNear(game.world, piece.pose);
    const text = harbourTrade.describe(id, progress.learned.has("fishing"), progress.learned.has("chocolate"), progress.learned.has("cargo-ships") && game.economy.shipsBuilt > 0, lit, progress.learned.has("cargo-ships"));
    const line = d.sheds > 0 ? `${text} ${tr("Dock sheds: {n} of {most} (each holds {cap} more of every good).", { n: d.sheds, most: MAX_SHEDS, cap: SHED_CAP })}` : text;
    // Goods the boats sell you (what you already make), on a standing order: every boat brings it, till it's changed.
    const forSale = goodsForSale(game.world);
    const ordered = harbourTrade.ordered(game.economy, id);
    const cap = importCap(shipCalls(progress, game.economy));
    const last = harbourTrade.lastDelivery(id);
    // Each good's row: what boats sell (the order's − / +), and what's on the quay or kept (its Export switch; spec
    // 2026-11-30-seaport-control.md §1). What a boat pays a load, by its market's glut now.
    const goods = harbourGoods(d, forSale);
    const ship = progress.learned.has("cargo-ships") && game.economy.shipsBuilt > 0;
    const glut = game.economy.gluts.get(id);
    const quay: HarbourQuay = { on: (k) => d.piles[CARGO[k].index], kept: (k) => game.economy.quayKeeps(d, k), pays: (k) => Math.round(loadPays(k, ship, glut) * portPays(game.world)) };
    const key = `${id}|${d.sheds}|${canShed}|${goods.join()}|${forSale.join()}|${JSON.stringify(ordered)}|${cap}|${JSON.stringify(last)}|${goods.map((k) => `${quay.kept(k) ? 1 : 0}${quay.pays(k)}`).join()}`;
    if (key === this.harbourShown && this.harbourLine?.isConnected) {
      if (this.harbourLine.textContent !== line) this.harbourLine.textContent = line;
      quayCounts(hud.depotExtra, quay.on);
      return;
    }
    this.harbourShown = key;
    const box = hud.depotExtra;
    box.hidden = false;
    box.innerHTML = "";
    this.harbourLine = document.createElement("div");
    this.harbourLine.className = "station-waiting";
    this.harbourLine.textContent = line;
    box.append(this.harbourLine);
    if (goods.length > 0) box.append(this.harbourOrder(id, goods, forSale, ordered, cap, last, quay));
    if (!canShed) return;
    const build = document.createElement("button");
    build.className = "chip text";
    // (No title: on a desktop its tooltip can linger over the tray after the click.)
    build.textContent = tr("Build a dock shed: room for {cap} more of each good ({coins} coins)", { cap: SHED_CAP, coins: SHED_PRICE });
    build.addEventListener("click", () => {
      const curProgress = this.host.progress();
      if (d.sheds >= MAX_SHEDS) return;
      if (curProgress.coins < SHED_PRICE) {
        hud.toast(tr("A dock shed costs {price} coins: you have {coins}", { price: SHED_PRICE, coins: curProgress.coins }), false, 3200);
        return;
      }
      curProgress.coins -= SHED_PRICE;
      d.sheds++;
      hud.setCoins(curProgress.coins);
      game.depotView.redrawYards((yard) => yard.id === d.id);
      game.invalidate();
      audio.news("done");
      this.harbourShown = "";
      interaction.refreshDepotCard();
      // (At once, not at the card's next look a moment later: a second quick tap on the last shed bought a fourth.)
      this.showHarbour();
      this.host.scheduleSave();
    });
    box.append(build);
  }

  radioBoost(): (townId: number) => number {
    if (this.host.mode() !== "game") return () => 1;
    const { game } = this.host;
    const grid = powerOf(game.world);
    const key = `${grid.version}|${game.world.props.version}`;
    if (key !== this.radioShown.key) this.radioShown = { key, towns: radioTowns(game.world, grid.current) };
    const towns = this.radioShown.towns;
    // (And a grand project's: the Cathedral's pilgrims, the wheel's fair week in July. Each adds to the base.)
    const month = dateOf(game.simSeconds).month;
    return (townId) => radioRiders(towns, townId) + grandRiders(game.world, townId, month) + specialtyRiders(game.world, townId);
  }

  /**
   * Game mode's sparks (src/game/power.ts), once a second and after a tap: counted again, and the yards' rates set again
   * if who has a spark changed.
   */
  syncPower(): void {
    if (this.host.mode() !== "game") return this.showSparks();
    const grid = powerOf(this.host.game.world);
    grid.refresh(this.host.game.world);
    if (grid.version !== this.powerVersion) {
      this.powerVersion = grid.version;
      this.host.industriesChanged();
    }
    this.showSparks();
  }

  /**
   * The spark balance on the top bar (Game mode), from the moment the map makes a spark: spare of made, red at a
   * shortfall (src/game/spark-text.ts). Asked once a second and after a tap; the page is touched only when it changes.
   */
  private showSparks(): void {
    const { game, hud } = this.host;
    if (this.host.mode() !== "game") return hud.setSparks(null);
    const p = powerOf(game.world).current;
    if (p.made > 0) this.sparksSeen.add(game.economy);
    if (!this.sparksSeen.has(game.economy)) return hud.setSparks(null);
    hud.setSparks(
      sparkView(p, {
        engine: (id) => game.sim.nameOf(id),
        yard: (id) => {
          const d = game.economy.depot(id);
          return d ? depotName(game.world, d) : tr("yard");
        },
      }),
    );
  }

  /** The open depot card's yard machines (Game mode): what each speeds. Worked out per layout change; the card's lines only when they change. */
  showYardMachines(): void {
    const { game, hud, interaction } = this.host;
    if (!hud.depotCardOpen) return;
    const id = interaction.openDepotId;
    const boosts = game.economy.yardBoosts();
    // (Kept while the card and the layout are as they were: `showDepotCard` forgets it.)
    if (hud.depotMachinesFor === boosts && this.machinesShownId === id) return;
    hud.setDepotMachines(id === -1 ? [] : depotMachineLines(game.world, id));
    hud.depotMachinesFor = boosts;
    this.machinesShownId = id;
  }

  /**
   * A depot card's power (Game mode, once Electricity is learned): a power station's sparks, made and used; a yard's
   * Power it, and whether it has a spark. Drawn again only when its key changes (cheap: a key a frame).
   */
  showPower(): void {
    const { game, hud, audio, interaction } = this.host;
    const progress = this.host.progress();
    const id = this.host.mode() === "game" && hud.depotCardOpen ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.depot(id);
    const learned = progress.learned.has("electricity");
    const show = !!d && learned && (d.role === "power" || canPower(d));
    const grid = show ? powerOf(game.world) : null;
    const key = show && grid ? `${id}|${grid.version}|${d!.powerAsk}|${progress.learned.has("wind")}` : "";
    const box = hud.depotPower;
    if (key === this.powerShown && (key === "" || box.childElementCount > 0)) return;
    this.powerShown = key;
    box.innerHTML = "";
    box.hidden = !show;
    if (!show || !grid || !d) return;
    const p = grid.current;
    const line = (html: string) => {
      const e = document.createElement("div");
      e.className = "power-line";
      e.innerHTML = html;
      box.append(e);
    };
    if (d.role === "power") {
      const wind = progress.learned.has("wind");
      if (p.made === 0) line(wind ? tr("⚡ No sparks: bring coal, or put wind turbines on the hilltops") : tr("⚡ No sparks: bring coal"));
      else {
        const meter = document.createElement("div");
        meter.className = "power-meter";
        meter.innerHTML = `<i class="coal" style="width:${(100 * p.fromCoal) / p.made}%"></i><i class="wind" style="width:${(100 * p.fromWind) / p.made}%"></i>`;
        box.append(meter);
        line(wind || p.fromWind > 0
            ? trn(p.made, "⚡ <b>{n}</b> spark: {coal} from coal, {wind} from the wind", "⚡ <b>{n}</b> sparks: {coal} from coal, {wind} from the wind", { coal: p.fromCoal, wind: p.fromWind })
            : trn(p.made, "⚡ <b>{n}</b> spark: {coal} from coal", "⚡ <b>{n}</b> sparks: {coal} from coal", { coal: p.fromCoal }),
        );
      }
      if (p.engines.length > 0) {
        const slow = p.engines.length - p.enginesOn.size;
        line(slow > 0 ? tr("🚂 Electric engines: <b>{n}</b>, {slow} at steam speed", { n: p.engines.length, slow }) : tr("🚂 Electric engines: <b>{n}</b>, all powered", { n: p.engines.length }));
      }
      if (p.yards.length > 0) {
        const waiting = p.yards.length - p.yardsOn.size;
        line(waiting > 0 ? tr("🏭 Powered yards: <b>{n}</b>, {waiting} waiting for a spark", { n: p.yardsOn.size, waiting }) : tr("🏭 Powered yards: <b>{n}</b>", { n: p.yardsOn.size }));
      }
      if (p.masts.length > 0) {
        const quiet = p.masts.length - p.mastsOn.size;
        line(quiet > 0 ? tr("⚡ Radio masts: <b>{n}</b>, {quiet} without a spark", { n: p.masts.length, quiet }) : tr("⚡ Radio masts: <b>{n}</b>", { n: p.masts.length }));
      }
      line(p.spare > 0 ? tr("<b>{n}</b> spare: Power a yard on its card to speed it up", { n: p.spare }) : p.made > 0 ? tr("No sparks spare") : "");
      return;
    }
    // A yard: ask for a spark, or stop asking.
    const on = grid.yardOn(d.id);
    const asked = d.powerAsk > 0;
    line(
      on
        ? tr("⚡ Powered: works {rate}× as fast", { rate: POWERED_RATE })
        : asked
          ? tr("⚡ Waiting for a spare spark of power")
          : p.spare > 0
            ? trn(p.spare, "⚡ {n} spark spare: a powered yard works {rate}× as fast", "⚡ {n} sparks spare: a powered yard works {rate}× as fast", { rate: POWERED_RATE })
            : tr("⚡ No sparks spare: a powered yard works {rate}× as fast", { rate: POWERED_RATE }),
    );
    const b = document.createElement("button");
    b.className = asked ? "chip text" : "chip text primary";
    b.dataset.power = asked ? "off" : "on";
    b.textContent = asked ? tr("Stop powering it") : tr("⚡ Power this yard");
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      grid.ask(game.world, d, !asked);
      this.syncPower();
      if (!asked && !grid.yardOn(d.id)) hud.toast(tr("No spark spare: it'll be powered when one is"), false, 3200);
      audio.news("done");
      this.host.scheduleSave();
      this.showPower();
    });
    box.append(b);
  }

  /** The school's Shares with towns / Research first (Game mode), on its card while it's open. Cheap: a key per frame. */
  showSchoolYard(): void {
    const { game, hud, interaction } = this.host;
    const d = this.host.mode() === "game" && hud.depotCardOpen ? game.economy.depot(interaction.openDepotId) : undefined;
    const key = d?.role === "school" ? `${d.id}:${d.takesAll}` : "";
    // (The yard box is the workshop's too, and emptied when a card opens: drawn again if it's been emptied.)
    if (key === this.schoolYardShown && (key === "" || hud.depotYard.querySelector("[data-school]"))) return;
    this.schoolYardShown = key;
    if (!d || key === "") return;
    hud.depotYard.innerHTML = schoolYardHtml(d.takesAll);
    hud.depotYard.hidden = false;
  }

  /**
   * Each frame: the workshop's card kept current, worked out again at most every `WORKSHOP_MS` while it's the same card
   * (its rows count what's laid of everything known, about 1.5 ms on a big map, and a paused game asked 30 times a
   * second). One just opened is drawn at once; an order, a cancel or a delivery calls `showWorkshop` itself.
   */
  workshopFrame(now: number): void {
    const id = this.host.mode() === "game" ? this.host.interaction.openDepotId : -1;
    if (id === this.workshopShown && this.host.workshopPanel.drawn && now - this.workshopAt < WORKSHOP_MS) return;
    this.workshopAt = now;
    this.showWorkshop();
  }

  /** Keep the workshop's card current while it's open (Game mode). */
  showWorkshop(force = false): void {
    const { game, interaction, workshopPanel, shelfOfThing } = this.host;
    const progress = this.host.progress();
    const crafting = this.host.crafting();
    const yardSpare = this.host.yardSpare();
    const id = this.host.mode() === "game" ? interaction.openDepotId : -1;
    const open = id !== -1 && game.economy.depot(id)?.role === "workshop";
    if (!open) {
      // (Its card was closed, or another opened in its place, which cleared the shared box and may have drawn there.)
      if (this.workshopShown !== -1) workshopPanel.forget();
      this.workshopShown = -1;
      return;
    }
    if (this.workshopShown !== id || force) workshopPanel.hide();
    this.workshopShown = id;
    const rows: MakeRow[] = [];
    // (What the workshops hold: a price's stone already there isn't said to be needed.)
    const stock = workshopStock(game.world);
    const SHELVES: string[] = [TRACK_SHELF, TRAINS_SHELF, ...GAME_INDUSTRY_TAB.map((g) => g.label)];
    for (const tid of Object.keys(THING_RULES) as ThingId[]) {
      if (!progress.knows(tid) || isFree(tid) || isGift(tid)) continue;
      const rule = ruleOf(tid)!;
      rows.push({
        id: tid,
        label: thingName(tid),
        cost: costText(priceOf(game.world, tid)),
        have: progress.available(game.world, tid),
        queued: progress.orders.filter((o) => o === tid).length,
        shelf: tid.startsWith("car:") || isEngineThing(tid) ? TRAINS_SHELF : (shelfOfThing.get(tid) ?? TRACK_SHELF),
        // A second engine before Signals: said, not barred (on a line of its own it runs fine).
        // (A harbour's stone: where it goes, "Needs 10🪨 at the workshop".)
        note: makeNote(progress, tid) ?? owedText(rule.cost, stock),
      });
    }
    rows.sort((a, b) => SHELVES.indexOf(a.shelf) - SHELVES.indexOf(b.shelf));
    const now = crafting.now;
    // What it's waiting for: goods in the workshop's yard, and coins.
    const nowRule = now ? ruleOf(now.id)! : null;
    const shortGoods = nowRule ? minus(nowRule.cost, workshopStock(game.world)) : {};
    const shortCoins = nowRule ? Math.max(0, (nowRule.coins ?? 0) - progress.coins) : 0;
    const need = now?.waiting ? [total(shortGoods) > 0 ? this.host.costTag(shortGoods) : "", shortCoins > 0 ? this.host.costTag({}, shortCoins) : ""].filter(Boolean).join(" ") || null : null;
    const yard = game.economy.depot(id)!;
    // What the planks it keeps are for: its waiting order, or the next industry (`shopSpare`); none if the yard
    // holds fewer, or it's only the spare.
    // (Or the number set on its stepper: then what they're for is said only for a waiting order needing more.)
    const set = yard.keeps[CARGO.planks.index];
    const spare = set ?? yardSpare.planks;
    const keeps = yardKeeps(progress, spare);
    const keptFor = keeps > capAt(yard) ? null : orderPlanks(progress) >= spare ? progress.orders[0] : set === null ? yardSpare.for : null;
    workshopPanel.show(now ? { label: this.host.thingLabel(now.id), fill: now.fill, waiting: need } : null, rows, {
      takesAll: yard.takesAll,
      keeps: Math.min(keeps, capAt(yard)),
      keptFor: keptFor ? this.host.thingLabel(keptFor) : undefined,
      cap: capAt(yard),
      school: game.economy.allDepots().some((d) => d.role === "school" && d.takesAll),
      keepRows: this.host.keepRowsOf(yard),
    });
  }
}

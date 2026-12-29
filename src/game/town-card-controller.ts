import type { DepotState } from "../economy";
import type { Editor } from "../editor/editor";
import type { Town } from "../landscape";
import type { CloudSync } from "../persist/cloud";
import { checkProp, TrackIndex } from "../props/placement";
import { retireStyles } from "../props/storeys";
import { costTag } from "../ui/cost-tag";
import { defaultPick, drawGrandRow } from "../ui/grand-row";
import { drawSpecialty } from "../ui/specialty-row";
import { drawPlaceRows } from "../ui/places-row";
import { drawLedger, type NextUpView, type TownTabView } from "../ui/town-ledger";
import { shelfOf } from "../ui/tray-catalogue";
import type { AppContext } from "./app-context";
import type { Buses } from "./buses";
import { craftNow, lacking } from "./crafting";
import type { DeliveryVans } from "./delivery-vans";
import { FAIR_FARE, FAIR_PROPS, fairSpots, fairTick, holdFair } from "./fairs";
import { GRAND_LEVEL, grandRow, grandRowKey, type GrandId, type GrandTile } from "./grand";
import type { GrandController, TownViewState } from "./grand-controller";
import type { JournalEntry, NoteInput } from "./journal";
import { waitingCap } from "./passengers";
import { buyTreat, placeRow, placeRowKey, startPlace, stopPlace } from "./place-row";
import { PLACES, type Place } from "./places";
import { planUpgrade, STATION_UPGRADES, UPGRADE_NAMES, UPGRADE_UNDO_REFUSED, upgradeLand, type StationUpgrade } from "./station-upgrade";
import { costText, pieceThing, ruleOf } from "./things";
import { ledgerKey, townLedger, type LedgerContext, type TownLedger } from "./town-ledger";
import { specialise, SPECIALTY_LEVEL, SPECIALTIES, specialtyOf, specialtyWhy, type SpecialtyId } from "./specialty";
import { statusOf, type TownLife } from "./town-life";
import { nextUp, type NextUp } from "./town-next";
import { mid, say, tr, trn } from "../i18n";

export interface TownCardHost extends AppContext {
  readonly deliveryVans: DeliveryVans;
  readonly buses: Buses;
  readonly townLife: TownLife;
  readonly cloud: CloudSync | null;
  /** The editor (made again by a new game or a load). */
  readonly editor: () => Editor;
  /** Grand projects (made after this). */
  readonly grand: () => GrandController;
  readonly openLines: () => void;
  readonly newRouteFrom: (depotId: number) => void;
  readonly setBoardOpen: (open: boolean, on?: string) => void;
  readonly note: (n: NoteInput, ms?: number, hold?: boolean) => JournalEntry | null;
  readonly checkGoals: (announce: boolean) => void;
  readonly industriesChanged: () => void;
  /** Something was made from the tray's toy box (the workshop's planks): its counts and the coins change. */
  readonly afterCraft: () => void;
}

/**
 * A town's card in Game mode, pulled out of `main.ts`: its ledger and tabs (Grow, Build, Projects, Station) and Next
 * up, the Places and Treats rows on its Build tab and the places that go up, its fairs, and its station's upgrade row.
 * Grand projects are `GrandController`'s, which shares the card's tab and pick (`view`).
 *
 * Made where `boot()` made the ledger's context: before the grand projects, which take `view`.
 */
export class TownCardController {
  // A town's card (Game mode): its ledger (src/game/town-ledger.ts), drawn again only when its key changes. Its station
  // row says who is waiting for a coach.
  private readonly ledgerContext: LedgerContext;

  /** What the interaction draws a town's card with (Game mode): its key, and how to draw it. */
  readonly townCard = {
    // (Its station's upgrade row follows the track, the land and what's learned: drawn again when they change.)
    key: (d: DepotState) => {
      const { game } = this.host;
      const progress = this.host.progress();
      const town = this.townOfDepot(d);
      const places = town ? Math.imul(placeRowKey(game.world, progress, town), 31) + grandRowKey(game.world, progress, town.id) : 0;
      return (Math.imul(Math.imul(ledgerKey(game.world, d, this.ledgerOf()), 31) + (this.canUpgrade(d) ? game.layout.revision * 7919 + game.landscape.grid.revision : 0), 31) + places) | 0;
    },
    show: (d: DepotState) => this.showTownCard(d),
  };

  /**
   * The open town card's tab, the project picked on its Projects pane, and whether its Start is ringed (the Journal
   * brought the player here for it): kept while the card's drawn again, set afresh when a card opens (`want`: what the
   * Journal asked for, else the tab of its Next up). See docs/agents/city-card-proposals.md, direction B.
   */
  readonly view: TownViewState = { depot: -1, tab: "grow", pick: null, ring: false, want: null };

  /** The kind of city whose ticket is open on a city's Projects pane, before it's picked. */
  private kind: SpecialtyId = SPECIALTIES[0].id;

  constructor(private readonly host: TownCardHost) {
    const { deliveryVans, buses } = host;
    this.ledgerContext = { learned: host.progress().learned, room: null, carried: 0, van: { line: (d) => deliveryVans.cardLine(d), key: (d) => deliveryVans.cardKey(d) }, bus: { line: (d) => buses.cardLine(d), key: (d) => buses.cardKey(d) } };
  }

  private ledgerOf(): LedgerContext {
    const progress = this.host.progress();
    const ledgerContext = this.ledgerContext;
    ledgerContext.learned = progress.learned;
    ledgerContext.carried = progress.riders;
    ledgerContext.room = progress.learned.has("passengers") ? waitingCap(progress) : null;
    return ledgerContext;
  }

  /** Draw a town's card: its header and tabs (Grow, Build, Projects, Station), Next up, and each tab's pane. */
  private showTownCard(d: DepotState): void {
    const { game, hud, interaction } = this.host;
    const progress = this.host.progress();
    const townView = this.view;
    const v = townLedger(game.world, d, this.ledgerOf());
    if (!v) return;
    const town = this.townOfDepot(d);
    // (A card just opened is empty: `showDepotCard` cleared it. One drawn again keeps its tab.)
    const kept = hud.depotExtra.querySelector(".town-panes")?.scrollTop ?? 0;
    const fresh = hud.depotExtra.childElementCount === 0 || townView.depot !== d.id;
    const level = town ? statusOf(game.world, town.id).level : 0;
    const game_ = this.host.mode() === "game" && !!town;
    const places = game_ ? placeRow(game.world, progress, town!, level) : null;
    const grandOn = game_ && (level >= GRAND_LEVEL - 1 || [...game.economy.grandPlans.values()].some((p) => p.townId === town!.id));
    const tiles = grandOn ? grandRow(game.world, progress, town!, level) : null;
    const known = town ? game.economy.specialties.get(town.id) : undefined;
    const canSpecialise = !!tiles && !known && level >= SPECIALTY_LEVEL;
    const hall = places?.tiles.find((t) => t.id === "town-hall");
    const n = nextUp({
      underway: !!tiles?.some((t) => t.state === "building"),
      canStartGrand: !!tiles?.some((t) => t.state === "build"),
      canSpecialise,
      routes: progress.learned.has("routes"),
      lines: v.lines.length,
      missing: v.missing ? { tech: v.missing.tech } : null,
      hallReady: hall?.state === "build",
    });
    const hasBuild = !!places && (places.tiles.length > 0 || !!places.plan || !!places.treats || !!places.fair);
    const tabs: TownTabView[] = [
      { id: "grow", label: tr("Grow"), ready: false },
      ...(hasBuild ? [{ id: "build" as const, label: tr("Build"), ready: !!places!.tiles.some((t) => t.state === "build") }] : []),
      ...(tiles ? [{ id: "projects" as const, label: tr("Projects"), ready: canSpecialise || tiles.some((t) => t.state === "build") }] : []),
      { id: "station", label: tr("Station"), ready: false },
    ];
    if (fresh) {
      const want = townView.want?.depot === d.id ? townView.want : null;
      townView.want = null;
      townView.depot = d.id;
      townView.tab = want?.tab ?? n.tab;
      townView.pick = want?.pick ?? null;
      townView.ring = !!want?.ring;
      this.kind = SPECIALTIES[0].id;
    }
    if (!tabs.some((t) => t.id === townView.tab)) townView.tab = "grow";
    hud.depotExtra.hidden = false;
    const panes = drawLedger(hud.depotExtra, v, { id: town?.id ?? d.townId, level }, tabs, townView.tab, this.nextView(n, v, d, tiles), {
      school: (id) => interaction.openDepotCard(id),
      lines: () => this.host.openLines(),
      tab: (t) => (townView.tab = t),
      findMaker: (key) => this.findOnTray(key),
      research: (tech) => this.host.setBoardOpen(true, tech),
    });
    if (places && panes.build) this.drawPlaces(panes.build, d);
    if (tiles && panes.projects) {
      if (known || canSpecialise)
        drawSpecialty(panes.projects, { town: town!.name, level, now: known, why: (id) => specialtyWhy(game.world, town!, level, id), picked: this.kind }, {
          pick: (id) => {
            this.kind = id;
            interaction.redrawDepotCard();
            // (The rows are under the ticket: the one just tapped open is brought into view.)
            requestAnimationFrame(() => hud.depotExtra.querySelector(".special-ticket")?.scrollIntoView({ block: "nearest" }));
          },
          choose: (id) => this.specialise(town!, level, id),
        });
      drawGrandRow(panes.projects, tiles, townView.pick ?? defaultPick(tiles), townView.ring, {
        build: (id) => void this.host.grand().build(town!, id as GrandId),
        show: (id) => this.host.grand().showSite(id),
        pick: (id) => {
          townView.pick = id;
          townView.ring = false;
          interaction.redrawDepotCard();
        },
      });
      if (townView.ring) requestAnimationFrame(() => panes.projects.querySelector(".ringed")?.scrollIntoView({ block: "nearest" }));
    }
    // Station: New route from here (the card's own; its routes row is hidden on a town's card), then the upgrades.
    // (Not twice: when no line calls, it's Next up's painted button already.)
    if (progress.learned.has("routes") && n.kind !== "route") {
      const add = document.createElement("button");
      add.className = "chip text route-new-here";
      add.textContent = tr("New route from here");
      add.title = tr("The nearest train with no line plans a route, starting here");
      add.addEventListener("click", (e) => {
        e.stopPropagation();
        this.host.newRouteFrom(d.id);
      });
      panes.station.append(add);
    }
    if (this.canUpgrade(d)) this.drawUpgrades(panes.station, d);
    // (Drawn again as goods come in: the pane stays where it was scrolled to.)
    const view = hud.depotExtra.querySelector(".town-panes");
    if (view && !fresh && kept > 0) view.scrollTop = kept;
  }

  /** The words and button of a town card's Next up (`nextUp`), or null when nothing is pressing. */
  private nextView(n: NextUp, v: TownLedger, d: DepotState, tiles: readonly GrandTile[] | null): NextUpView | null {
    const m = v.missing;
    const good = m ? v.goods.find((g) => g.kind === m.kind) : undefined;
    const goods = m ? `${m.icon} ${mid(m.label)}` : "";
    const maker = m ? mid(m.makerName) : "";
    const research = m?.techName ?? "";
    switch (n.kind) {
      case "underway": {
        const t = tiles?.find((x) => x.state === "building");
        if (!t?.stage) return null;
        return { leads: "projects", title: `${t.icon} ${tr("{project}: stage {n} of {of}", { project: t.name, n: t.stage.n, of: t.stage.of })}`, sub: `${t.stage.name}. ${tr("Trains bring its goods to the station")}` };
      }
      case "grand": {
        const ready = tiles?.filter((x) => x.state === "build").length ?? 0;
        return { leads: "projects", title: tr("{town} can start a grand project", { town: v.name }), sub: ready > 1 ? tr("{n} to choose from, each with a lasting reward", { n: ready }) : tr("It gives a lasting reward") };
      }
      case "specialty":
        return { leads: "projects", title: tr("Pick what {town} is known for", { town: v.name }), sub: tr("A market, a resort, a port…: each does something for your railway") };
      case "route":
        return { title: tr("No trains call at {town} yet", { town: v.name }), sub: tr("A line brings it the goods it needs to grow"), button: { label: tr("New route from here"), paint: "go", cls: "town-next-route route-new-here", act: () => this.host.newRouteFrom(d.id) } };
      case "maker":
        return m ? { title: tr("Bring {goods}: nothing makes it yet", { goods }), sub: good ? tr("A {maker} does ({have} of {need} here). Build one and join it to the line", { maker, have: good.have, need: good.need }) : tr("A {maker} does. Build one and join it to the line", { maker }), button: { label: tr("Find a {maker}\u00a0›", { maker }), paint: "blue", cls: "town-next-need town-next-find", act: () => this.findOnTray(m.maker) } } : null;
      case "research":
        return m && m.tech ? { title: tr("Bring {goods}: learn {research} first", { goods, research }), sub: m.maker === "piece:depot-harbour" ? tr("Then boats land it at a harbour. Learn it at a school") : tr("A {maker} makes it. Learn it at a school", { maker }), button: { label: tr("Learn {research}\u00a0›", { research }), paint: "blue", cls: "town-next-need town-next-learn", act: () => this.host.setBoardOpen(true, m.tech!) } } : null;
      case "hall":
        return { leads: "build", title: tr("A town hall plans this town's places"), sub: tr("Parks and more: each one helps it grow on fewer goods") };
      default:
        return null;
    }
  }

  /** Its button tapped: `town` is this kind of city for good. Its wants, the towns' prices and the making costs change. */
  private specialise(town: Town, level: number, id: SpecialtyId): void {
    const { game, hud, audio, interaction, townLife } = this.host;
    if (!specialise(game.world, town, level, id)) return audio.refuse();
    const s = specialtyOf(id)!;
    townLife.rewardsChanged();
    this.host.note({ kind: "milestone", text: `${s.icon} ${tr("{town} is {city} now!||a kind of city", { town: town.name, city: say(s.aCity) })} ${say(s.perk)}`, place: { x: town.centre.x, z: town.centre.z } }, 5000, true);
    game.flourishes.add(game.landscapeView.flash([town.id]));
    audio.news("grew");
    hud.refreshTrayBadges();
    interaction.redrawDepotCard();
    requestAnimationFrame(() => hud.depotExtra.querySelector(".special-sec")?.scrollIntoView({ block: "nearest" }));
    this.host.scheduleSave();
    game.invalidate();
  }

  /** A good nothing makes: the tray's Industries at its maker, the tile pointed at (the card put away, to drag it out). */
  private findOnTray(key: string): void {
    const { hud, interaction } = this.host;
    hud.hideCards();
    interaction.clearSelection();
    hud.openTray("industries", shelfOf(key));
    hud.pointAtTile(key);
  }

  // ---- a town's places and treats (spec 2026-11-04-civic-leisure-design.md): src/game/places.ts -----------------

  /** The town of a town card's depot. */
  private townOfDepot(d: DepotState): Town | undefined {
    return this.host.game.landscape.towns.find((t) => t.id === d.townId);
  }

  /** The Places and Treats rows on a town's card (Game mode): its Build tab's pane. */
  private drawPlaces(box: HTMLElement, d: DepotState): void {
    const { game, hud, audio, townLife } = this.host;
    // (Read when a button's pressed, as boot()'s `progress` was: a new game or a load replaces it.)
    const progress = () => this.host.progress();
    const scheduleSave = this.host.scheduleSave;
    const town = this.townOfDepot(d);
    if (!town || this.host.mode() !== "game") return;
    const level = statusOf(game.world, town.id).level;
    drawPlaceRows(box, placeRow(game.world, progress(), town, level), {
      build: (id) => {
        const r = startPlace(game.world, townLife, progress(), town, level, id);
        const place = PLACES.find((p) => p.id === id)!;
        if (r === "no-room") {
          hud.toast(tr("No room in {town} for a {place} just now", { town: town.name, place: mid(say(place.name)) }), false, 3600);
          audio.refuse();
          return;
        }
        if (r === "not-now") return audio.refuse();
        hud.setCoins(progress().coins);
        if (r === "started") hud.toast(`${place.icon} ${tr("{place} for {town}: trains bring its goods to the station", { place: say(place.name), town: town.name })}`, false, 4200);
        audio.tap();
        scheduleSave();
        scheduleSave("progress");
      },
      stop: () => {
        const place = stopPlace(game.world, progress(), town);
        if (!place) return;
        hud.setCoins(progress().coins);
        hud.toast(tr("Stopped the {place}: {coins} 🪙 back", { place: mid(say(place.name)), coins: place.coins }), false, 3200);
        scheduleSave();
        scheduleSave("progress");
      },
      fair: () => void this.holdTownFair(town),
      treat: (id) => {
        const r = buyTreat(game.world, townLife, progress(), town, level, id);
        const treat = PLACES.find((p) => p.id === id)!;
        if (r === "no-room") {
          hud.toast(tr("No room in {town} for a {place} just now", { town: town.name, place: mid(say(treat.name)) }), false, 3600);
          audio.refuse();
          return;
        }
        if (r === "not-now") return audio.refuse();
        hud.setCoins(progress().coins);
        scheduleSave("progress");
      },
    });
  }

  // ---- town fairs (spec 2026-11-28-late-game-coin-sinks.md, C): src/game/fairs.ts -----------------------------------

  /**
   * Hold a fair in `town` from its card: its props' models loaded (their footprints find them room), its coins paid,
   * bunting, a stall and a kiosk put up by its station where they fit, and the toast and News.
   */
  private async holdTownFair(town: Town): Promise<void> {
    const { game, hud, audio, interaction, townLife } = this.host;
    try {
      await Promise.all(FAIR_PROPS.map((a) => game.propLibrary.load(a)));
    } catch {
      // (Without their models the fair goes on, its props where a guess at their size fits.)
    }
    const progress = this.host.progress();
    const level = statusOf(game.world, town.id).level;
    const station = game.layout.getPiece(game.stations.get(town.id) ?? -1)?.pose ?? town.centre;
    const ctx = { land: game.landscape, track: new TrackIndex(game.layout), props: game.props, footprint: game.propLibrary.footprint };
    const held = holdFair(game.world, progress, town, level, () => {
      const ids: number[] = [];
      // (Each put up as it's found, so the next is checked against it.)
      fairSpots(station, (asset, pose) => {
        const fp = game.propLibrary.footprint(asset) ?? { cx: 0, cz: 0, hw: 24, hd: 24 };
        const c = checkProp(ctx, fp, pose, "land");
        if (c.kind !== "clear") return null;
        ids.push(game.props.add(asset, { ...pose, y: c.y }).id);
        return c.y;
      });
      if (ids.length > 0) game.propsChanged();
      return ids;
    });
    if (!held) return audio.refuse();
    hud.setCoins(progress.coins);
    // (Its smile for the year: towns' wants looked at again.)
    townLife.rewardsChanged();
    this.host.note({ kind: "milestone", text: tr("🎠 A fair in {town}! Riders there pay {times}× for a month, and it keeps a 😊 for the year", { town: town.name, times: FAIR_FARE }), place: { x: town.centre.x, z: town.centre.z } }, 4200, true);
    audio.news("goal");
    this.host.checkGoals(false);
    interaction.redrawDepotCard();
    this.host.scheduleSave();
    this.host.scheduleSave("progress");
    game.invalidate();
  }

  /** The fairs' second of game time: one over takes its stalls down, a year up takes its smile (src/game/fairs.ts). */
  tickFairs(seconds: number): void {
    const { game, hud, interaction, townLife } = this.host;
    const { closed, yearUp } = fairTick(game.world, seconds, (prop) => {
      if (!game.props.get(prop)) return;
      game.props.remove(prop);
      game.propsChanged();
    });
    for (const id of closed) {
      const t = game.landscape.towns.find((x) => x.id === id);
      if (t) hud.toast(tr("The fair in {town} is over. Its 😊 stays for the year", { town: t.name }), false, 3600);
    }
    if (yearUp.length > 0) townLife.rewardsChanged();
    if (closed.length > 0 || yearUp.length > 0) {
      interaction.redrawDepotCard();
      this.host.scheduleSave();
      game.invalidate();
    }
  }

  /** A place stands in a town now: the News, a chime, the goals, and saved. */
  placeUp(town: Town, place: Place, at: { x: number; z: number }): void {
    const { game, audio } = this.host;
    const at_ = { town: town.name, place: mid(say(place.name)) };
    const text =
      place.kind === "treat" ? tr("{town} has a new {place}!", at_)
      : place.smile ? tr("{town} has a new {place}! +1 😊: it needs fewer goods to grow", at_)
      : place.visitors ? tr("{town} has a new {place}!: visitors come by coach", at_)
      : tr("{town} has a new {place}!: {does}", { ...at_, does: say(place.blurb) });
    this.host.note({ kind: "milestone", text: `${place.icon} ${text}`, place: at }, 4200);
    game.flourishes.add(game.landscapeView.flash([town.id]));
    game.touchLevelsVersion++;
    audio.news("done");
    this.host.checkGoals(true);
    this.host.scheduleSave();
    this.host.scheduleSave("progress");
    this.host.cloud?.edited(this.host.mode(), "progress");
    game.invalidate();
  }

  /** Blueprint `id` learned: plain look-alikes of its places open, free; and growth stops building plain ones. */
  openPlaces(id: string): void {
    for (const place of PLACES) {
      if (place.tech !== id) continue;
      const towns = this.host.townLife.openFree(place);
      if (towns.length > 0) this.host.note({ kind: "milestone", text: `${place.icon} ${tr("{towns}: the {place} opens!", { towns: towns.map((t) => t.name).reduce((list, last) => tr("{list} and {last}", { list, last })), place: mid(say(place.name)) })}${place.smile ? " +1 😊" : ""}` }, 4200);
    }
    this.syncPlaceStyles();
    if (this.host.game.landscape.towns.length > 0) this.host.scheduleSave();
  }

  /** Models that are places once their blueprint is learned aren't built as plain houses any more. */
  syncPlaceStyles(): void {
    const progress = this.host.progress();
    retireStyles(this.host.mode() === "game" ? PLACES.flatMap((p) => (p.opensFree && p.tech && progress.learned.has(p.tech) ? [p.opensFree] : [])) : []);
  }

  // ---- a town's station upgraded in place (Big stations learned): src/game/station-upgrade.ts ------------------

  /** Does this town card's station offer upgrades: Game mode, Big stations learned, its station still the plain one? */
  private canUpgrade(d: DepotState): boolean {
    const { game } = this.host;
    return this.host.mode() === "game" && this.host.progress().learned.has("big-stations") && game.economy.stationPieces.has(d.pieceId) && game.layout.getPiece(d.pieceId)?.type === "station";
  }

  /** A town station's upgrade row on its card: a button per big station that fits (its price, the houses it moves), or why not. */
  private drawUpgrades(into: HTMLElement, d: DepotState): void {
    const { game, interaction } = this.host;
    const box = document.createElement("div");
    box.className = "station-upgrade";
    const title = document.createElement("div");
    title.className = "station-waiting";
    title.textContent = tr("Upgrade the station");
    box.append(title);
    for (const type of STATION_UPGRADES) {
      const plan = planUpgrade(game.world, d.townId, type, interaction.landEditor(), (t, pose, y, ignore) => interaction.placeWhy(t, pose, y, ignore));
      const name = say(UPGRADE_NAMES[type]);
      if (typeof plan === "string") {
        const why = document.createElement("div");
        why.className = "station-waiting";
        why.textContent = `${name}: ${plan}`;
        box.append(why);
        continue;
      }
      const rule = ruleOf(pieceThing(type))!;
      const moves = plan.moves.length;
      const b = document.createElement("button");
      b.className = "chip text station-upgrade-btn";
      b.dataset.upgrade = type;
      b.textContent = `⬆ ${name} · ${costText(rule)}${moves ? ` ${trn(moves, "(moves {n} house)", "(moves {n} houses)")}` : ""}`;
      b.title = tr("Upgrade to a {station} on the same spot: its trains, routes and lines stay", { station: mid(name) });
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this.upgradeStation(d, type);
      });
      box.append(b);
    }
    into.append(box);
  }

  /** Upgrade town depot `d`'s station to `type`: the kit from the toy box (or made at the workshop), houses moved, one undo step. */
  private upgradeStation(d: DepotState, type: StationUpgrade): void {
    const { game, hud, audio, interaction } = this.host;
    const progress = this.host.progress();
    const plan = planUpgrade(game.world, d.townId, type, interaction.landEditor(), (t, pose, y, ignore) => interaction.placeWhy(t, pose, y, ignore));
    const name = say(UPGRADE_NAMES[type]);
    if (typeof plan === "string") {
      hud.toast(plan, false, 3600);
      audio.refuse();
      return;
    }
    // The kit, as any piece put down: one from the toy box, or made now from the workshop's planks.
    const lack = lacking(game.world, progress, new Map([[pieceThing(type), 1]]));
    if (lack.size > 0) {
      const why = craftNow(game.world, progress, lack);
      if (why === "no-workshop") {
        hud.toast(tr("{thing}: place your workshop (Industries tab) to make one", { thing: name }), false, 3600);
        audio.refuse();
        return;
      }
      if (why) {
        hud.toast(tr("{thing}: needs {cost} more at the workshop", { thing: name, cost: costTag(why.goods, why.coins) }), false, 3600);
        audio.refuse();
        return;
      }
      this.host.afterCraft();
    }
    const land = upgradeLand(game.world, plan);
    land.do();
    if (!this.host.editor().retype(plan.stationId, type, land, say(UPGRADE_UNDO_REFUSED))) {
      land.undo();
      hud.toast(tr("The station can't be upgraded just now"), false, 3600);
      audio.refuse();
      return;
    }
    game.editLand(land.slots());
    void game.kitView.load(type).then(() => game.syncKits(true));
    this.host.industriesChanged();
    const town = game.landscape.towns.find((t) => t.id === d.townId)?.name ?? tr("The town");
    hud.toast(plan.moves.length ? trn(plan.moves.length, "{town} has a {station} now: {n} house moved along", "{town} has a {station} now: {n} houses moved along", { town, station: mid(name) }) : tr("{town} has a {station} now", { town, station: mid(name) }), false, 3600);
    audio.news("done");
    // (Opened afresh, still on Station, where the upgrade was tapped.)
    this.view.want = { depot: d.id, tab: "station" };
    interaction.openDepotCard(d.id);
    this.host.scheduleSave();
  }
}

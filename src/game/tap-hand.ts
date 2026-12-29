import { Vector3 } from "three";
import { kitOf } from "../track";
import type { Hud } from "../ui/hud";
import { deckLiesAlong, deckRoadAt } from "./deck-roads";
import type { Game } from "./game";
import type { GroupHand } from "./group-hand";
import type { Interaction } from "./interaction";
import type { Press } from "./interaction-types";
import type { PlaceRules } from "./place-rules";
import type { PropHand } from "./prop-hand";
import type { RoadHand } from "./road-hand";
import { haltOfSite, secretOfPiece } from "./secrets";
import type { SignalHand } from "./signal-hand";
import { streetTown } from "./street-moves";
import type { TrainHand } from "./train-hand";
import { tr } from "../i18n";

/** What a tap reads from the interaction that owns it: its parts, the hooks main sets on it, and what it selects. */
export interface TapHandHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly roads: RoadHand;
  readonly signals: SignalHand;
  readonly trainHand: TrainHand;
  readonly propHand: PropHand;
  readonly groupHand: GroupHand;
  readonly placeRules: PlaceRules;
  /** Picking several pieces (Select more). */
  readonly picking: () => boolean;
  /** A site still being placed (its bar says what to do), or −1. */
  readonly sitePending: () => number;
  readonly townCard: () => Interaction["townCard"];
  readonly selectedCar: () => number;
  readonly setSelectedCar: (id: number) => void;
  readonly onPickPlace: () => Interaction["onPickPlace"];
  readonly onNoStation: () => Interaction["onNoStation"];
  readonly onSecretTap: () => Interaction["onSecretTap"];
  readonly onTapStopDisc: () => Interaction["onTapStopDisc"];
  readonly onTapInsertDisc: () => Interaction["onTapInsertDisc"];
  readonly onPickVia: () => Interaction["onPickVia"];
  readonly onLeavePlanning: () => Interaction["onLeavePlanning"];
  readonly onRuinTap: () => Interaction["onRuinTap"];
  readonly onPlaced: () => Interaction["onPlaced"];
  readonly deckRoads: () => Interaction["deckRoads"];
  readonly changed: () => void;
  readonly clearSelection: () => void;
  readonly selectPiece: (id: number) => void;
  readonly hintDrag: () => void;
  readonly keepClearOfCard: (at: () => Vector3 | null) => void;
  readonly throwLever: (pieceId: number, road?: number, corner?: number, deckTo?: number) => void;
}

/**
 * What a tap does, by what's under it: a lever thrown, a deck turned (Turntable controls), a piece, prop, road or train
 * selected and its card opened, a depot's card, cargo moved, and, planning a route, the place, via point or stop it
 * picks. Split out of `Interaction` (src/game/interaction.ts), which owns it and decides when a press is a tap.
 */
export class TapHand {
  private readonly game: Game;
  private readonly hud: Hud;
  private readonly roads: RoadHand;
  private readonly signals: SignalHand;
  private readonly trainHand: TrainHand;
  private readonly propHand: PropHand;
  private readonly groupHand: GroupHand;
  private readonly placeRules: PlaceRules;

  constructor(private readonly host: TapHandHost) {
    this.game = host.game;
    this.hud = host.hud;
    this.roads = host.roads;
    this.signals = host.signals;
    this.trainHand = host.trainHand;
    this.propHand = host.propHand;
    this.groupHand = host.groupHand;
    this.placeRules = host.placeRules;
  }

  // (Read when asked: main sets and clears these hooks as modes come and go.)
  private get picking(): boolean {
    return this.host.picking();
  }
  private get sitePending(): number {
    return this.host.sitePending();
  }
  private get townCard() {
    return this.host.townCard();
  }
  private get selectedCar(): number {
    return this.host.selectedCar();
  }
  private set selectedCar(id: number) {
    this.host.setSelectedCar(id);
  }
  private get onPickPlace() {
    return this.host.onPickPlace();
  }
  private get onNoStation() {
    return this.host.onNoStation();
  }
  private get onSecretTap() {
    return this.host.onSecretTap();
  }
  private get onTapStopDisc() {
    return this.host.onTapStopDisc();
  }
  private get onTapInsertDisc() {
    return this.host.onTapInsertDisc();
  }
  private get onPickVia() {
    return this.host.onPickVia();
  }
  private get onLeavePlanning() {
    return this.host.onLeavePlanning();
  }
  private get onRuinTap() {
    return this.host.onRuinTap();
  }
  private get onPlaced() {
    return this.host.onPlaced();
  }
  private get deckRoads() {
    return this.host.deckRoads();
  }

  /**
   * Planning, a tap at a ground point that met no place itself: a yard there (its depot, a little past its edge), or a
   * town's square (its station). True if it was one of those (added, or said why not).
   */
  planAt(x: number, z: number): boolean {
    const g = this.game;
    const yard = g.depotView.depotAt(x, z, 30);
    if (yard !== -1) {
      this.onPickPlace?.(yard);
      return true;
    }
    const cell = g.landscape.grid.cellAtWorld(x, z);
    const town = cell === -1 ? undefined : g.landscape.towns.find((t) => t.cells.includes(cell));
    return town ? this.planTown(town.id) : false;
  }

  /** Planning, a town tapped (its houses, its square): its station is the stop; none, it's said. */
  private planTown(townId: number): boolean {
    const g = this.game;
    const town = g.landscape.towns.find((t) => t.id === townId);
    if (!town) return false;
    const station = g.economy.allDepots().find((d) => d.role === "town" && d.townId === townId);
    if (station) this.onPickPlace?.(station.id);
    else this.onNoStation?.(tr("{town} needs a station first", { town: town.name }));
    return true;
  }

  tap(p: Press, add = false): void {
    const g = this.game;
    // Planning a route: a found secret (its site, or its halt) is a stop like any station, its halt's: picked, not its
    // card (a user, 2026-11-30: the Summit's halt couldn't be picked). One not found yet: what to do first, said.
    if (this.onPickPlace && (p.kind === "secret" || p.kind === "piece")) {
      const site = p.kind === "secret" ? g.landscape.secrets?.find((s) => s.id === p.secretId) : secretOfPiece(g.world, p.pieceId);
      if (p.kind === "secret" && !site) {
        this.onNoStation?.(tr("Add its land and lay track up to it first: its halt is laid when the track reaches it"));
        return;
      }
      if (site) {
        const halt = haltOfSite(g.world, site);
        const depot = halt === -1 ? undefined : g.economy.depotAtPiece(halt);
        if (depot) this.onPickPlace(depot.id);
        else this.onNoStation?.(tr("Lay track up to it first: its halt is laid when the track reaches it"));
        return;
      }
    }
    if (p.kind === "secret") {
      this.host.clearSelection();
      this.onSecretTap?.(p.secretId);
      return;
    }
    // A found secret's halt (the site and its track): its card.
    if (p.kind === "piece" && !this.picking && !add && this.onSecretTap) {
      const site = secretOfPiece(g.world, p.pieceId);
      if (site) {
        this.host.clearSelection();
        this.onSecretTap(site.id);
        return;
      }
    }
    if (p.kind === "signal") {
      this.signals.tapMark(p.markId);
      return;
    }
    if (p.kind === "route-stop") {
      this.onTapStopDisc?.(p.index);
      return;
    }
    if (p.kind === "route-insert") {
      this.onTapInsertDisc?.(p.after);
      return;
    }
    if (p.kind === "route-via") {
      this.onPickVia?.(p.pieceId);
      return;
    }
    // Planning a train's route: a station or depot tapped is a stop (see `onPickPlace`).
    if (this.onPickPlace) {
      // A train tapped: the station or depot it stands at (its engine's own station, the first stop of many a route).
      const standsAt = (carId: number) => {
        const t = g.sim.findCar(carId)?.train;
        for (const b of t?.bogies ?? []) {
          const d = g.economy.depotAtPiece(b.pieceId);
          if (d) return d;
        }
        return undefined;
      };
      // (A yard's pile of goods: that yard. A full forest yard is mostly logs: a tap on them did nothing, bug 2026-11-30.)
      const depot =
        p.kind === "depot"
          ? g.economy.depot(p.depotId)
          : p.kind === "piece"
            ? g.economy.depotAtPiece(p.pieceId)
            : p.kind === "car"
              ? standsAt(p.carId)
              : p.kind === "cargo"
                ? p.slot.kind === "pile"
                  ? g.economy.depot(p.slot.depotId)
                  : standsAt(p.slot.carId)
                : undefined;
      if (depot) {
        this.onPickPlace(depot.id);
        return;
      }
      // A town's house or shop: the town's station (the user, 2026-11-06: "click on the town/mill/etc").
      if (p.kind === "prop") {
        const prop = g.props.get(p.propId);
        if (prop?.town !== undefined && this.planTown(prop.town)) return;
        if (prop && this.planAt(prop.x, prop.z)) return;
      }
      // An old industry's ruin: not a stop till it's restored.
      if (p.kind === "piece" && [...g.ruins.values()].includes(p.pieceId)) {
        this.onNoStation?.(tr("An old industry: restore it first, then it can be a stop"));
        return;
      }
      // Track that's a yard's or a town's ground under a model passed through: that place.
      if (p.kind === "piece" && p.at && !g.economy.depotAtPiece(p.pieceId) && g.depotView.depotAt(p.at.x, p.at.z, 0) !== -1) {
        this.onPickPlace(g.depotView.depotAt(p.at.x, p.at.z, 0));
        return;
      }
      // Plain track: a via point, passed on the way to the next stop (see `onPickVia`).
      if (p.kind === "piece" && this.onPickVia?.(p.pieceId)) return;
      // Another train, out on the line: planning ends and its card opens, as a tap on it does (QA: it did nothing).
      const other = p.kind === "car" && g.sim.findCar(p.carId)?.train !== g.sim.findCar(this.selectedCar)?.train;
      if (!other) return;
      // (Anything else tapped while planning does nothing: the engine's card stays open, Done ends planning.)
      this.onLeavePlanning?.();
    }
    if (p.kind === "lever") {
      this.host.throwLever(p.pieceId, p.road, p.corner);
      return;
    }
    if (p.kind === "piece" && p.deck && !this.picking && !add) {
      // (Turntable controls: a tap toward one of its roads turns it there; on its hub, or along the road it lies on,
      // it steps round as before.)
      if (this.turnDeckToRoad(p)) return;
      this.host.throwLever(p.pieceId);
      return;
    }
    // (A tap on a road leading off a turntable, or on its pit by a road, turns the deck to it: a second tap, the deck
    // now lying along it, takes the road's piece as any tap does.)
    if (p.kind === "piece" && !this.picking && !add && this.turnDeckToRoad(p)) return;
    if (p.kind === "piece") {
      const depot = g.economy.depotAtPiece(p.pieceId);
      // (A cargo kit's depot, Sandbox's loaders and unloaders, has nothing to set: its piece is picked, as any kit's.)
      // (A town's station upgraded to a big station's kit still opens its town's card.)
      // (A metro stop opens its stop's card, with Show the line: its track is two levels down, out of sight.)
      const kitDepot = !!depot && !!kitOf(g.layout.getPiece(p.pieceId)!.type) && !g.economy.stationPieces.has(p.pieceId) && !g.economy.isMetro(depot) && depot.role !== "landing" && depot.role !== "slip" && depot.role !== "boatyard" && depot.role !== "shipyard";
      const ruin = this.ruinOf(p.pieceId);
      if (depot && !kitDepot) this.trainHand.openDepot(depot.id);
      else if (ruin !== -1 && this.onRuinTap) {
        this.host.clearSelection();
        this.onRuinTap(ruin);
      } else if (this.placeRules.fixedLabel(p.pieceId)) this.hud.toast(this.placeRules.fixedLabel(p.pieceId)!);
      else if (this.picking || add) this.groupHand.togglePick(p.pieceId);
      else this.host.selectPiece(p.pieceId);
      return;
    }
    if (p.kind === "depot") {
      this.trainHand.openDepot(p.depotId);
      return;
    }
    if (p.kind === "prop") {
      // (A site still being placed: a tap on it does nothing, its bar says what to do.)
      if (p.propId === this.sitePending) return;
      // (A town's house in Game mode isn't selected: a tap there opens its town's card.)
      if (this.placeRules.townHouse(p.propId) || this.placeRules.grandSite(p.propId)) {
        const station = this.placeRules.townStation(p.propId);
        if (station !== -1 && this.townCard) this.trainHand.openDepot(station);
        else {
          this.hud.hideCards();
          this.host.clearSelection();
        }
      } else this.propHand.selectProp(p.propId);
      return;
    }
    if (p.kind === "road" && this.roads.townStreet(p.cell)) {
      // (A town's street, like its houses, isn't selected: a tap there opens its town's card.)
      const town = streetTown(this.game.landscape, p.cell);
      const piece = town ? this.game.stations.get(town.id) : undefined;
      const station = piece === undefined ? -1 : (this.game.economy.depotAtPiece(piece)?.id ?? -1);
      this.host.clearSelection();
      if (station !== -1 && this.townCard) this.trainHand.openDepot(station);
      else this.hud.hideCards();
      return;
    }
    if (p.kind === "road") {
      this.host.clearSelection();
      this.roads.select(p.cell);
      return;
    }
    if (p.kind === "cargo") {
      // A tap on cargo moves it, if it can go somewhere by itself: from a pile onto a wagon standing beside it, or
      // from a wagon onto the pile of the depot it's at. Else it opens whatever it's on: its depot, or its wagon.
      const to = g.economy.tapTarget(p.slot);
      if (to && g.economy.moveCargo(p.slot, to)) {
        this.onPlaced?.(true);
        this.host.changed();
        return;
      }
      if (p.slot.kind === "pile") this.trainHand.openDepot(p.slot.depotId);
      else this.tap({ kind: "car", carId: p.slot.carId });
      return;
    }
    const found = g.sim.findCar(p.carId);
    if (!found) return;
    if (found.train.derailed) {
      const back = g.rerail(found.train.id);
      this.hud.toast(back === -1 ? tr("No track nearby to put it back on") : tr("Back on the rails"));
      this.host.changed();
      return;
    }
    // A first tap on any car takes the whole train (its engine's card); once it's taken, a tap on one of its cars
    // opens that car's own card. A train with no engine (wagons left standing) opens the car's card at once.
    const taken = this.selectedCar !== -1 && g.sim.findCar(this.selectedCar)?.train === found.train;
    const engine = found.train.cars.find((c) => c.kind === "engine");
    const car = !taken && engine ? engine : found.train.cars[found.index];
    this.host.clearSelection();
    this.selectedCar = car.id;
    g.trainView.setSelected(car.id);
    g.invalidate();
    if (car.kind === "engine") this.hud.showEngineCard(car.id, car.lever, g.following === car.id, g.sim.nameOf(car.id));
    else this.hud.showCarCard();
    // (The car tapped, kept in view: its engine's card may be what opens.)
    const tapped = found.train.cars[found.index].id;
    this.host.keepClearOfCard(() => g.trainView.carObject(tapped)?.getWorldPosition(new Vector3()) ?? null);
    this.host.hintDrag();
  }

  /** The old industry's site whose stub piece this is, or −1. */
  private ruinOf(pieceId: number): number {
    for (const [siteId, id] of this.game.ruins) if (id === pieceId) return siteId;
    return -1;
  }

  /** Does a tap on this piece mean a road of a deck to turn it to (Turntable controls; not the road it lies along)? */
  deckRoadMeant(p: { pieceId: number; at?: { x: number; z: number } }): boolean {
    if (!p.at || !this.deckRoads?.()) return false;
    const r = deckRoadAt(this.game.layout, p.pieceId, p.at.x, p.at.z);
    return !!r && !deckLiesAlong(this.game.layout, r);
  }

  /**
   * Turntable controls: a tap at `p.at` that means a road of a deck (`deckRoadAt`) turns the deck to it, or says why
   * it can't. False (nothing done) if they aren't learned, the tap means no road, or the deck lies along it already.
   */
  private turnDeckToRoad(p: { pieceId: number; at?: { x: number; z: number } }): boolean {
    if (!p.at || !this.deckRoads?.()) return false;
    const r = deckRoadAt(this.game.layout, p.pieceId, p.at.x, p.at.z);
    if (!r || deckLiesAlong(this.game.layout, r)) return false;
    this.host.throwLever(r.deck, 0, 0, r.road);
    return true;
  }
}

import { say, tr, trn } from "../i18n";
import type { ToyAudio } from "../audio/audio";
import { wonderRows } from "./wonders";
import { total } from "../economy/goods";
import { farPlots, PLOT_DEPTH, PLOT_WIDTH, type KeepOff, type Town } from "../landscape";
import type { CloudSync } from "../persist/cloud";
import type { GoalsPanel } from "../ui/goals-panel";
import type { Hud } from "../ui/hud";
import { SiteBar } from "../ui/site-bar";
import { dateOf, MONTH_S } from "./calendar";
import type { Game } from "./game";
import {
  achievements,
  advanceGrands,
  centralPiece,
  fairTowns,
  giveExhibition,
  planIn,
  plansOf,
  stageInside,
  type GrandEvent,
  GRAND_LEVEL,
  earned as isEarned, grandOf,
  grandState,
  moveCentralKit,
  FLYER_GIFT,
  MUSEUM_COINS,
  museumVisitors,
  ROYAL_GIFT,
  siteAsset,
  siteMoveRule,
  siteSpot,
  startGrand,
  unionFootprint,
  wheelTickets,
  type GrandId,
} from "./grand";
import { BRIDGE_NO_ROOM, BRIDGE_SPAN, bridgeFootprint, bridgeParts, bridgeSpots, isBridgeProp, nearestSpot, CrossingWatch, FAR_CROSSED, openFarShore, spotOf, stageBridge, type BridgeSpot } from "./far-bridge";
import type { Interaction } from "./interaction";
import type { JournalEntry, JournalPlace, NoteInput } from "./journal";
import type { GameMode } from "./modes";
import type { Progress } from "./progress";
import { statusOf, type TownLife } from "./town-life";
import { grantRoyal } from "./royal";
import type { TownTab } from "./town-next";

export interface TownViewState {
  depot: number;
  tab: TownTab;
  pick: string | null;
  ring: boolean;
  want: { depot: number; tab: TownTab; pick?: string; ring?: boolean } | null;
}

export interface GrandHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly audio: ToyAudio;
  readonly interaction: Interaction;
  readonly goalsPanel: GoalsPanel;
  readonly cloud: CloudSync | null;
  readonly townView: TownViewState;
  readonly mode: () => GameMode;
  readonly progress: () => Progress;
  readonly townLife: () => TownLife;
  /** How many stickers are earned (the Dinosaur museum's visitors come for them). */
  readonly stickers: () => number;
  readonly flyTo: (place: JournalPlace) => void;
  readonly note: (n: NoteInput, ms?: number, hold?: boolean) => JournalEntry | null;
  readonly checkGoals: (celebrate: boolean) => void;
  readonly scheduleSave: (kind?: "progress") => void;
  readonly industriesChanged: () => void;
  /** The first train over the bridge: its scene (game/wonder-day.ts), here. */
  readonly firstCrossing: (at: { x: number; z: number }) => void;
}

/**
 * Grand projects (spec 2026-11-05-character-and-goals.md): site placement bar, stage progression,
 * Grand Central kit upgrades, wheel tickets, July fair week, and the Achievements tab.
 */
export class GrandController {
  /** A grand project's draft site being placed before Build here or Cancel. */
  private siting: { id: GrandId; town: Town; prop: number; bridge?: { spots: BridgeSpot[]; at: BridgeSpot; parts: number[] } } | null = null;
  /** Counts the Starts tapped (and a change of map): one still waiting for its models when another comes gives way. */
  private startsTapped = 0;
  private readonly siteBar: SiteBar;
  /** Projects whose stage models have been asked for (their whole footprint, for a move). */
  private readonly siteModelsAsked = new Set<GrandId>();
  /** The last game month the wheel's tickets were paid for (−1: none yet this session: the calendar is the session's). */
  private wheelPaidTo = -1;
  /** The same for the museum's visitors. */
  private museumPaidTo = -1;
  /** The fair week told for this month (−1: none). */
  private fairTold = -1;
  private readonly crossing = new CrossingWatch();

  constructor(private readonly host: GrandHost) {
    const { game, hud, audio, interaction } = host;
    this.siteBar = new SiteBar(hud.root, {
      build: () => this.siteBuild(),
      cancel: () => {
        if (!this.siting) return;
        this.endSiting(true);
        audio.tap();
      },
      turn: () => {
        const s = this.siting;
        const p = s && game.props.get(s.prop);
        if (!s || !p) return;
        const fit = interaction.siteFits(s.prop, (p.heading + Math.PI / 2) % (Math.PI * 2));
        if (typeof fit === "string") {
          hud.toast(fit);
          audio.refuse();
          return;
        }
        game.props.move(s.prop, fit);
        game.propsChanged();
        game.invalidate();
        audio.tap();
      },
    });
    interaction.onSiteMoved = () => {
      // (The Bridge to the Far Shore put down, or its drag let go: its spans where it stands.)
      const s = this.siting;
      const p = s && game.props.get(s.prop);
      const at = s?.bridge && p ? nearestSpot(s.bridge.spots, p.x, p.z) : null;
      if (at) this.layParts(at);
      game.invalidate();
    };
    interaction.sitePart = (propId) => !!this.siting?.bridge?.parts.includes(propId);

    // A grand project's site is its city's: a tap opens the city's card; a finger resting on it moves it by its city
    // (spec 2026-11-22-grand-placement.md, step 1), never into the toy box (Game mode).
    interaction.siteTown = (propId) => {
      if (host.mode() !== "game") return -1;
      if (this.siting && propId === this.siting.prop) return this.siting.town.id;
      for (const plan of game.economy.grandPlans.values())
        if (plan.prop === propId) {
          const id = plan.id as GrandId;
          // (Asked as it's touched: loaded by the time a finger has rested long enough to lift it.)
          if (!this.siteModelsAsked.has(id)) {
            this.siteModelsAsked.add(id);
            this.grandModels(id).catch(() => this.siteModelsAsked.delete(id));
          }
          return plan.townId;
        }
      // (The Bridge to the Far Shore's spans and far end: its city's too.)
      const p = game.props.get(propId);
      if (p && isBridgeProp(p.asset)) {
        if (this.siting?.bridge && p.draft) return this.siting.town.id;
        return plansOf(game.world, "far-bridge")[0]?.townId ?? -1;
      }
      return -1;
    };

    // Trees step aside from every site's plot, its whole footprint (spec 2026-11-22-grand-placement.md), as from track.
    game.siteAreas = () => {
      if (host.mode() !== "game") return [];
      const out: KeepOff[] = [];
      const add = (id: GrandId, propId: number) => {
        const p = game.props.get(propId);
        if (!p) return;
        if (id === "far-bridge") {
          const spot = this.siting?.bridge && this.siting.prop === propId ? this.siting.bridge.at : spotOf(game.landscape, p);
          if (spot) out.push({ pose: spot.pose, rects: [bridgeFootprint(spot.spans)] });
          return;
        }
        const fp = this.siteFootprint(id);
        // (Its stages' models not all loaded yet, as on a load: asked for, and the trees moved again once they are.)
        if (!this.siteModelsAsked.has(id)) {
          this.siteModelsAsked.add(id);
          this.grandModels(id).then(() => game.syncSiteTrees(), () => this.siteModelsAsked.delete(id));
        }
        if (fp) out.push({ pose: { x: p.x, z: p.z, heading: p.heading }, rects: [fp] });
      };
      for (const plan of game.economy.grandPlans.values()) if (plan.prop >= 0) add(plan.id as GrandId, plan.prop);
      if (this.siting) add(this.siting.id, this.siting.prop);
      return out;
    };
    game.syncSiteTrees();

    interaction.siteMove = (propId) => {
      if (host.mode() !== "game") return null;
      const bridge = this.siting?.bridge;
      if (bridge && propId === this.siting!.prop)
        return {
          fp: bridgeFootprint(bridge.at.spans),
          why: () => null,
          snap: (x, z) => {
            const at = nearestSpot(bridge.spots, x, z);
            if (at && at !== bridge.at) this.layParts(at);
            return at && at.pose;
          },
        };
      // (Begun, the bridge stays where it is.)
      if (isBridgeProp(game.props.get(propId)?.asset ?? "")) return null;
      if (this.siting && propId === this.siting.prop) {
        const g = grandOf(this.siting.id)!;
        const fp = this.siteFootprint(this.siting.id);
        return fp ? siteMoveRule(game.landscape, this.siting.town, g, fp) : null;
      }
      for (const plan of game.economy.grandPlans.values()) {
        if (plan.prop !== propId) continue;
        const g = grandOf(plan.id);
        const town = game.landscape.towns.find((t) => t.id === plan.townId);
        // (A stage's model not loaded yet: the union of those that are, its own stage's always among them.)
        const fp = g && unionFootprint(Array.from({ length: g.stages.length + 1 }, (_, i) => game.propLibrary.footprint(siteAsset(g, i))), g.scale);
        return g && town && fp ? siteMoveRule(game.landscape, town, g, fp) : null;
      }
      return null;
    };
  }

  /** Every stage's model of a project, loaded (their footprints find its site). */
  private grandModels(id: GrandId): Promise<unknown> {
    const g = grandOf(id)!;
    return Promise.all(Array.from({ length: g.stages.length + 1 }, (_, i) => this.host.game.propLibrary.load(siteAsset(g, i))));
  }

  /** Every stage's footprint of a project together, as its site needs room for (only the loaded models'). */
  private siteFootprint(id: GrandId) {
    const g = grandOf(id)!;
    return unionFootprint(Array.from({ length: g.stages.length + 1 }, (_, i) => this.host.game.propLibrary.footprint(siteAsset(g, i))), g.scale);
  }

  /** The camera on a site: its corners framed, room left for the bar. */
  private frameSite(propId: number, fp: { cx: number; cz: number; hw: number; hd: number }): void {
    const p = this.host.game.props.get(propId);
    if (!p) return;
    const c = Math.cos(p.heading);
    const sn = Math.sin(p.heading);
    const points = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const lx = fp.cx + a * fp.hw;
      const lz = fp.cz + b * fp.hd;
      return { x: p.x + lx * c - lz * sn, z: p.z + lx * sn + lz * c };
    });
    this.host.flyTo({ x: p.x, z: p.z, points });
  }

  /** Build on a project's tile: its site found by the city, its coins paid, its plot put up. */
  async build(town: Town, id: GrandId): Promise<void> {
    const { game, hud, audio, interaction } = this.host;
    const progress = this.host.progress();
    const g = grandOf(id)!;
    // Grand Central: a station of its own, its kit given into the toy box for the player to put on a line by the city.
    // (No site models to load: its stages are its kits. Loading its props' four stages first built models nothing
    // shows, and on a slow phone held the tap up for seconds; CI's e2e:grand ran out waiting.)
    if (g.kits) {
      const kit = g.kits[0];
      const r = startGrand(game.world, progress, town, statusOf(game.world, town.id).level, id, () => ({ ...town.station, y: 0 }), () => {
        progress.add(`piece:${kit}`, 1);
        // (A gift's tile shows once it's owned: the tray's shown items worked out again, not just their corners.)
        hud.trayLearned();
        return -1;
      });
      if (r !== "started") return audio.refuse();
      this.grandStarted(town, id);
      hud.toast(tr("🚉 Grand Central is in the tray, Industries tab, Stations: place it by {town}'s line and put it on a line. Tap to see it", { town: town.name }), true, 8000, () => hud.openTray("industries", "Stations"));
      return;
    }
    if (this.siting) this.endSiting(true);
    const tapped = ++this.startsTapped;
    if (id === "far-bridge") return this.siteBridge(town, tapped);
    try {
      await this.grandModels(id);
    } catch {
      if (tapped !== this.startsTapped) return;
      hud.toast(tr("Couldn't load the plans just now. Try again in a moment"), false, 3200);
      return;
    }
    if (tapped !== this.startsTapped) return;
    const level = statusOf(game.world, town.id).level;
    if (grandState(game.world, progress, town, level, g) !== "build") return audio.refuse();
    const fp = this.siteFootprint(id);
    const pose = fp ? siteSpot(game.world, town, fp, game.propLibrary.footprint) : null;
    if (!pose || !fp) {
      hud.toast(tr("No room by {town} for the {project}: it needs a big clear, level space near the station", { town: town.name, project: say(g.name) }), false, 4200);
      audio.refuse();
      return;
    }
    // Not paid yet: the site stands where the game suggests, a draft (never saved), for the player to drag where they
    // like it, turn, and then Build here or Cancel (spec 2026-11-22-grand-placement.md, step 2).
    const prop = game.props.add(siteAsset(g, 0), pose, undefined, { scale: g.scale });
    prop.draft = true;
    this.siting = { id, town, prop: prop.id };
    interaction.sitePending = prop.id;
    game.propsChanged();
    hud.hideCards();
    this.siteBar.show(g.icon, say(g.name), town.name, g.coins);
    this.frameSite(prop.id, fp);
    audio.tap();
  }

  /** The Bridge to the Far Shore's plans put up along the shore, to slide where the player likes (as `build` does the rest). */
  private async siteBridge(town: Town, tapped: number): Promise<void> {
    const { game, hud, audio, interaction } = this.host;
    const g = grandOf("far-bridge")!;
    try {
      await Promise.all([0, g.stages.length].flatMap((k) => [siteAsset(g, k), `${BRIDGE_SPAN}-${k}`]).map((a) => game.propLibrary.load(a)));
    } catch {
      if (tapped !== this.startsTapped) return;
      hud.toast(tr("Couldn't load the plans just now. Try again in a moment"), false, 3200);
      return;
    }
    if (tapped !== this.startsTapped) return;
    if (grandState(game.world, this.host.progress(), town, statusOf(game.world, town.id).level, g) !== "build") return audio.refuse();
    const spots = bridgeSpots(game.world, game.propLibrary.footprint);
    // (One with room for a straight off each end first, if there is one.)
    const roomy = spots.filter((s) => s.roomy);
    const at = nearestSpot(roomy.length > 0 ? roomy : spots, town.centre.x, town.centre.z);
    if (!at) {
      // (No land yet on the shore across from it: said, and shown where. Or it's all built over.)
      const c = game.landscape.coast!;
      const across = c.side === "n" || c.side === "s";
      const shore = farPlots(c).slice(0, 2).map((p) => (across ? { px: p.px, pz: c.plot } : { px: c.plot, pz: p.pz }));
      const lacking = shore.find((p) => !game.landscape.grid.hasPlot(p.px, p.pz));
      hud.toast(lacking ? tr("The bridge starts from the beach across from the far shore: add that land by the sea first") : say(BRIDGE_NO_ROOM), false, 5200);
      const look = lacking ?? shore[0];
      this.host.flyTo({ x: (look.px + 0.5) * PLOT_WIDTH, z: (look.pz + 0.5) * PLOT_DEPTH });
      audio.refuse();
      return;
    }
    // (Slid as it'll be when it's done: its first stage is pegs in the water, too small to see from so far out.)
    const prop = game.props.add(siteAsset(g, g.stages.length), { ...at.pose, y: 0 }, undefined, { scale: g.scale });
    prop.draft = true;
    this.siting = { id: "far-bridge", town, prop: prop.id, bridge: { spots, at, parts: [] } };
    interaction.sitePending = prop.id;
    this.layParts(at);
    hud.hideCards();
    this.siteBar.show(g.icon, say(g.name), town.name, g.coins, true);
    this.frameSite(prop.id, bridgeFootprint(at.spans));
    audio.tap();
  }

  /** The bridge's spans and far end, as models of the draft, where it stands now. */
  private layParts(at: BridgeSpot): void {
    const { game } = this.host;
    const b = this.siting?.bridge;
    if (!b) return;
    b.at = at;
    for (const id of b.parts) game.props.remove(id);
    b.parts = bridgeParts(at).map(({ stem, pose }) => {
      const p = game.props.add(`${stem}-${grandOf("far-bridge")!.stages.length}`, { ...pose, y: 0 });
      p.draft = true;
      return p.id;
    });
    // (Held, the near end's in the hand: still not drawn where it stood.)
    game.propsChanged();
    game.syncSiteTrees();
    game.invalidate();
  }

  /** Placing's over: the bar down; `remove`, its draft site taken away too (Cancel, or another Start). */
  endSiting(remove: boolean): void {
    const s = this.siting;
    this.siting = null;
    this.host.interaction.sitePending = -1;
    this.siteBar.hide();
    if (s && remove) {
      this.host.game.props.remove(s.prop);
      for (const id of s.bridge?.parts ?? []) this.host.game.props.remove(id);
      this.host.game.propsChanged();
    }
    this.host.game.invalidate();
  }

  /** Cancel any open draft site when switching worlds. */
  clearSiting(): void {
    this.startsTapped++;
    if (this.siting) this.endSiting(false);
  }

  /** Build here: the coins paid, the draft site made the project's, where it stands now (if it still fits there). */
  private siteBuild(): void {
    const { game, hud, audio, interaction, townView } = this.host;
    const progress = this.host.progress();
    const s = this.siting;
    const p = s && game.props.get(s.prop);
    if (!s || !p) return;
    const g = grandOf(s.id)!;
    const fit = interaction.siteFits(s.prop, p.heading);
    if (typeof fit === "string") {
      hud.toast(fit);
      audio.refuse();
      return;
    }
    const level = statusOf(game.world, s.town.id).level;
    const r = startGrand(game.world, progress, s.town, level, s.id, () => fit, (_asset, pose) => {
      game.props.move(s.prop, pose);
      delete p.draft;
      for (const id of s.bridge?.parts ?? []) delete game.props.get(id)?.draft;
      return s.prop;
    });
    if (r !== "started") {
      const coins = g.coins;
      hud.toast(progress.coins < coins ? tr("The {project} needs {coins} 🪙", { project: say(g.name), coins }) : tr("The {project} can't be started just now", { project: say(g.name) }), false, 3200);
      audio.refuse();
      return;
    }
    this.endSiting(false);
    if (s.bridge) stageBridge(game.props, 0, this.putAsset);
    game.propsChanged();
    this.grandStarted(s.town, s.id);
    // (The city's card again, on its project: stage 1 under way, the goods it needs.)
    const station = game.stations.get(s.town.id);
    const depot = station === undefined ? undefined : game.economy.depotAtPiece(station);
    if (depot) {
      townView.want = { depot: depot.id, tab: "projects", pick: s.id };
      townView.depot = -1;
      interaction.openDepotCard(depot.id);
    }
  }

  /** A grand project started in `town`: coins shown, the toast and News, saved. */
  private grandStarted(town: Town, id: GrandId): void {
    const { game, hud, audio } = this.host;
    const g = grandOf(id)!;
    hud.setCoins(this.host.progress().coins);
    hud.toast(`${g.icon} ${tr("The {project} is planned for {town}! Trains bring each stage's goods to its station", { project: say(g.name), town: town.name })}`, true, 4200, () => this.showSite(id, town.id));
    this.host.note({ kind: "milestone", text: `${g.icon} ${tr("{town} starts the {project}", { town: town.name, project: say(g.name) })}`, place: this.grandPlace(id, town.id) ?? undefined }, 4200, true);
    audio.tap();
    this.host.checkGoals(false);
    this.host.scheduleSave();
    this.host.scheduleSave("progress");
    game.invalidate();
  }

  /** Where a project's site stands in town `townId` (none given: the first started; null: not started, or its prop's gone). */
  private grandPlace(id: string, townId?: number): { x: number; z: number } | null {
    const { game } = this.host;
    const plan = townId === undefined ? plansOf(game.world, id)[0] : planIn(game.world, id, townId);
    const p = plan ? game.props.get(plan.prop) : undefined;
    if (p) return { x: p.x, z: p.z };
    // (Grand Central: its kit, once it's on a line; till then, its city.)
    const station = plan && grandOf(id)?.kits ? game.layout.getPiece(centralPiece(game.world)) : undefined;
    if (station) return { x: station.pose.x, z: station.pose.z };
    const t = plan && game.landscape.towns.find((x) => x.id === plan.townId);
    return t ? { x: t.centre.x, z: t.centre.z } : null;
  }

  /** Fly to a project's site (in `townId`, or the first started); not started, to the biggest town, whose card starts it. */
  showSite(id: string, townId?: number): void {
    const { game, hud, interaction } = this.host;
    const at = this.grandPlace(id, townId);
    if (at) {
      hud.hideCards();
      this.host.flyTo(at);
      return;
    }
    let best: Town | null = null;
    let bestLevel = -1;
    for (const t of game.landscape.towns) {
      const l = statusOf(game.world, t.id).level;
      if (l > bestLevel) [best, bestLevel] = [t, l];
    }
    if (!best) return;
    this.host.flyTo({ x: best.centre.x, z: best.centre.z });
    if (bestLevel < GRAND_LEVEL) hud.toast(tr("{town} is a {level}: grow a town into a City ★ to start a grand project", { town: best.name, level: say(statusOf(game.world, best.id).name) }), false, 4200);
    else {
      const station = game.economy.depotAtPiece(game.stations.get(best.id) ?? -1);
      if (station) interaction.openDepotCard(station.id);
    }
  }

  /**
   * An achievement's "Build it in" row: fly to that town and open its card on the project, its Start ringed till the
   * next tap (a City ★); a town not one yet opens on Grow, what it needs to become one.
   */
  showIn(id: string, townId: number): void {
    const { game, interaction, townView } = this.host;
    const town = game.landscape.towns.find((t) => t.id === townId);
    const station = town && game.economy.depotAtPiece(game.stations.get(town.id) ?? -1);
    if (!town || !station) return;
    this.host.flyTo({ x: town.centre.x, z: town.centre.z });
    const star = statusOf(game.world, town.id).level >= GRAND_LEVEL;
    townView.want = { depot: station.id, tab: star ? "projects" : "grow", pick: id, ring: star };
    townView.depot = -1;
    interaction.openDepotCard(station.id);
    // (Already open on this town: drawn again, on the project.)
    interaction.redrawDepotCard();
    if (star) {
      // (The ring is for this look only: gone at the next tap anywhere.)
      const clear = () => {
        townView.ring = false;
        document.querySelectorAll(".depot-card .ringed").forEach((e) => e.classList.remove("ringed"));
      };
      setTimeout(() => window.addEventListener("pointerdown", clear, { once: true, capture: true }), 0);
    }
  }

  /** A site's model changed where it stands. */
  private readonly putAsset = (prop: number, asset: string): void => {
    const { props } = this.host.game;
    const p = props.get(prop);
    if (!p) return;
    props.remove(prop);
    props.add(asset, { x: p.x, z: p.z, heading: p.heading, y: p.y }, prop, { scale: p.scale });
  };

  /** Goods went into a grand project: its stages done move it on (its site's model swapped), and one finished pays out. */
  advance(): void {
    const { game, hud, audio, cloud } = this.host;
    const progress = this.host.progress();
    const events = advanceGrands(game.world, (prop, asset) => {
      // (The Bridge to the Far Shore: every span with it.)
      if (isBridgeProp(asset)) stageBridge(game.props, Number(asset.slice(asset.lastIndexOf("-") + 1)), this.putAsset);
      else this.putAsset(prop, asset);
      game.propsChanged();
    });
    for (const e of events) {
      const g = grandOf(e.id)!;
      const plan = planIn(game.world, e.id, e.townId)!;
      // Grand Central's stage: its kit moves on (the placed one retyped: the same roads, its trains and routes kept).
      const kit = g.kits?.[plan.stage];
      if (kit) {
        moveCentralKit(game.world, progress, kit);
        hud.refreshTrayBadges();
        if (centralPiece(game.world) >= 0) {
          void game.kitView.load(kit).then(() => game.syncKits(true));
          this.host.industriesChanged();
          game.trackChanged();
        }
      }
      const town = game.landscape.towns.find((t) => t.id === plan.townId);
      const at = this.grandPlace(e.id, e.townId) ?? undefined;
      if (e.kind === "stage") {
        const next = g.stages[e.stage];
        this.host.note({ kind: "milestone", text: `${g.icon} ${tr("{project}: {stage} done! Next, {next}", { project: say(g.name), stage: stageInside(g.stages[e.stage - 1].name), next: stageInside(next.name) })}`, place: at }, 4200);
        game.flourishes.add(game.landscapeView.flash(town ? [town.id] : []));
        audio.news("goal");
      } else this.grandEarned(e, at);
    }
    if (events.length > 0) {
      this.host.checkGoals(true);
      this.host.scheduleSave();
      this.host.scheduleSave("progress");
      cloud?.edited(this.host.mode(), "progress");
      game.invalidate();
    }
  }

  /** A grand project finished: its reward, its day (every town flashes, the camera goes to it), and the News. */
  // (A second one and after, `local`: its reward is its city's own, spec 2026-11-28-late-game-coin-sinks.md, A.)
  private grandEarned(e: Extract<GrandEvent, { kind: "earned" }>, at: { x: number; z: number } | undefined): void {
    const { game, hud, audio, goalsPanel } = this.host;
    const progress = this.host.progress();
    const id = e.id;
    const g = grandOf(id)!;
    if (id === "exhibition") {
      // Every town grows a step (a second one: its city): what each lacks, given toward its growth; they grow on the next update.
      giveExhibition(game.world, game.landscape, (townId) => statusOf(game.world, townId), e.local ? e.townId : undefined);
      this.host.townLife().rewardsChanged();
    }
    // A tenth fewer goods for every town from now on (`growthCut`): wants are looked at again.
    if (id === "cathedral") this.host.townLife().rewardsChanged();
    // The Royal Train into the toy box: its look, its engine and two saloons (a gift, never made); the map's first comes
    // with the Royal shed to keep it in (game/royal.ts), and a second one after is another set.
    if (id === "royal-train") {
      if (e.local) for (const [thing, n] of ROYAL_GIFT) progress.add(thing, n);
      else {
        grantRoyal(game.world, progress, ROYAL_GIFT);
        hud.toast(tr("👑 The Royal shed is in the tray, Industries tab, Stations: lay it by a line and the Royal Train stands inside, coupled. Tap to see it"), true, 6000, () => hud.openTray("industries", "Stations"));
      }
      // (Gifts' tiles show once they're owned: the tray's shown items worked out again.)
      hud.trayLearned();
    }
    // The Flyer the same way: its engine and carriages into the toy box, and a tap to where they are.
    if (id === "flyer") {
      for (const [thing, n] of FLYER_GIFT) progress.add(thing, n);
      hud.toast(tr("The Flyer is in the tray, Trains tab: put it on a line and see it go. Tap to see it"), true, 6000, () => hud.openTray("trains"));
      hud.trayLearned();
    }
    // The bridge is open: the plot it lands on is the map's, its track laid over the sea.
    if (id === "far-bridge") {
      const got = openFarShore(game.world, (px, pz) => game.unlockPlot(px, pz, true));
      game.trackChanged();
      this.host.industriesChanged();
      // (One town on the plot it lands on.)
      const place = game.landscape.towns.find((x) => x.id === got?.towns[0])?.name;
      if (place) hud.toast(tr("🌉 Welcome to {place}, over the sea! Lay track from both ends of the bridge", { place }), true, 6000);
    }
    // The museum opens the sticker book (main's `checkStickers` shows its tab from now on): what it pays, and a tap to it.
    if (id === "museum") {
      this.host.checkGoals(false);
      const n = this.host.stickers();
      hud.toast(trn(n, "🦕 Your sticker brings {coins} coins a month. Tap to see your sticker book", "🦕 Your {n} stickers bring {coins} coins a month. Tap to see your sticker book", { coins: n * MUSEUM_COINS }), true, 6000, () => goalsPanel.openStickers());
    }
    const town = game.landscape.towns.find((t) => t.id === e.townId);
    const day = e.local ? `${tr("{town}'s {project} is finished!", { town: town?.name ?? tr("The city"), project: say(g.name) })} ${say(g.local)}` : say(g.day);
    this.host.note({ kind: "milestone", text: `🥇 ${day}`, place: at }, 6000, true);
    hud.toast(tr("🥇 {day}! (Achievements)||the sentence said on its day, and where it's listed", { day }), true, 6000, () => goalsPanel.openAchievements(id));
    game.flourishes.add(game.landscapeView.flash(e.local ? [e.townId] : game.landscape.towns.map((t) => t.id)));
    if (at) this.host.flyTo(at);
    audio.news("grew");
  }

  /** A second of play with grand projects on the map: the wheel's tickets and the museum's visitors as a month passes, fair week in July. */
  tick(): void {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    const months = Math.floor(game.simSeconds / MONTH_S);
    const t = wheelTickets(game.world, this.wheelPaidTo, months);
    this.wheelPaidTo = t.paidTo;
    if (t.coins > 0) {
      progress.coins += t.coins;
      hud.setCoins(progress.coins);
      this.host.note({ kind: "event", key: "wheel", qty: t.coins, text: "", place: this.grandPlace("ferris-wheel") ?? undefined, format: (n) => tr("🎡 The wheel's tickets: +{n} coins", { n }) });
      this.host.scheduleSave("progress");
    }
    const m = museumVisitors(game.world, this.host.stickers(), this.museumPaidTo, months);
    this.museumPaidTo = m.paidTo;
    if (m.coins > 0) {
      progress.coins += m.coins;
      hud.setCoins(progress.coins);
      this.host.note({ kind: "event", key: "museum", qty: m.coins, text: "", place: this.grandPlace("museum") ?? undefined, format: (n) => tr("🦕 The museum's visitors: +{n} coins", { n }) });
      this.host.scheduleSave("progress");
    }
    // The first train over the Bridge to the Far Shore: its scene, once (and the sticker, by the count).
    if (!progress.counts.get(FAR_CROSSED) && isEarned(game.world, "far-bridge")) {
      const at = this.crossing.look(game.world, game.sim.trains());
      if (at) {
        progress.counts.set(FAR_CROSSED, 1);
        this.host.note({ kind: "milestone", text: tr("🌉 The first train is over the sea! The far shore pays half as much again for goods"), place: at }, 6000, true);
        this.host.firstCrossing(at);
        this.host.checkGoals(false);
        this.host.scheduleSave();
        this.host.scheduleSave("progress");
      }
    }
    const fairs = fairTowns(game.world, dateOf(game.simSeconds).month);
    if (fairs.length > 0 && this.fairTold !== months) {
      this.fairTold = months;
      for (const fair of fairs) {
        const town = game.landscape.towns.find((x) => x.id === fair);
        if (town) this.host.note({ kind: "milestone", text: tr("🎡 Fair week in {town}! Crowds come by train all July", { town: town.name }), place: { x: town.centre.x, z: town.centre.z } }, 4200);
      }
    }
  }

  /** The Journal's Achievements tab: shown once any town is a City (or a project's begun). */
  showAchievements(): void {
    const { game, goalsPanel } = this.host;
    let top = 0;
    for (const t of game.landscape.towns) top = Math.max(top, statusOf(game.world, t.id).level);
    const open = this.host.mode() === "game" && (top >= GRAND_LEVEL - 1 || game.economy.grandPlans.size > 0);
    // (The wonders at the top of it: the Summit Railway opens with the first City, as the tab does.)
    const progress = this.host.progress();
    goalsPanel.setWonders(this.host.mode() === "game" ? wonderRows(game.world, progress.bestLevel, progress.learned) : []);
    if (!open) return goalsPanel.setAchievements(null);
    const standing = game.landscape.towns.map((town) => {
      const st = statusOf(game.world, town.id);
      return { town, level: st.level, name: st.name, have: total(st.got), need: total(st.wants) };
    });
    goalsPanel.setAchievements(achievements(game.world, this.host.progress(), standing));
  }
}

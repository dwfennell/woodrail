import { goodsName } from "../economy/cargo";
import { mid, tr } from "../i18n";
import { capAt, type DepotRole, type DepotState } from "../economy";
import { CARGO } from "../economy/cargo";
import type { MastAt } from "../render/airship-view";
import { loadGameModels } from "../render/blender-models";
import { CLOCK_ASSETS } from "../render/clock-hands";
import { CATALOGUE_DRESSING } from "../render/depot-models";
import { MAST } from "../render/depot-view";
import type { AirportAt } from "../render/planes-view";
import { drawnKey, modelKey, type PropModel } from "../render/props/library";
import { type KeepRow, WorkshopPanel } from "../ui/workshop-panel";
import { Airports, airportsOf, planePose } from "./airports";
import { Airships, mastsOf, TOUR_HEIGHT, TOUR_RADIUS, tourSights } from "./airship";
import type { AppContext } from "./app-context";
import { type Crafting, madeText } from "./crafting";
import { depotPoint as yardPoint } from "./harbours";
import { updateRates } from "./industries";
import { landmarksAt, researchSpeed, schoolGrade, schoolGradesKey } from "./landmarks";
import { POWERED_RATE, powerOf } from "./power";
import type { ThingId } from "./things";
import { setSpeed, simElapsed, type StudyClock, tick as researchTick } from "./research";
import { nextSpeed, slower, speedsOpen } from "./time-scale";
import { statusOf } from "./town-life";
import { boostOf, machinesFor, upgradeKey } from "./upgrades";
import { INDUSTRY_ROLE, syncIndustries } from "./world";

/** The workshop's clock: a few times a second, not every frame (it runs while nothing on screen moves). */
const CRAFT_STEP = 0.25;

/**
 * A school's yard wears what it has grown into with its town (spec §1): a schoolhouse; a college once College is
 * learned and its town is a town; a library (its wing) beside a city. Each the catalogue's model, built on first ask
 * and drawn at a size that fits the yard (the yards are drawn again once it's in, a stand-in till then). The yards are
 * drawn again when a school's grade changes (`schoolGradesKey`), never per frame.
 */
const SCHOOL_MODELS = { house: { asset: "bldg-school", scale: 1 }, college: { asset: "bldg-college", scale: 0.84 }, wing: { asset: "bldg-library", scale: 0.8 } };

/** A yard's catalogue model that couldn't be fetched (the connection gone) is asked for again this much later (ms). */
const YARD_MODEL_RETRY_MS = 10_000;

/** What the yards, the workshop and the clocks need of `boot()` beyond the shared context. */
export interface YardsHost extends AppContext {
  readonly crafting: Crafting;
  readonly thingLabel: (id: ThingId) => string;
  /** The research's study clock and the workshop's, on the world's game time (`boot()` sets them back on a load). */
  readonly studyClock: StudyClock;
  readonly craftClock: StudyClock;
  /** False while the title is up. */
  readonly playing: () => boolean;
  readonly showDate: () => void;
  readonly showWorkshop: (force?: boolean) => void;
  readonly checkGoals: (announce: boolean) => void;
  /**
   * The industries' tray pictures, drawn once Game mode's models are in (src/game/tray-pictures.ts); `yardModels`
   * fetches what an industry's yard is drawn with.
   */
  readonly drawIndustries: (yardModels: (role: DepotRole) => Promise<unknown>) => void;
  /** The workshop yard's spare planks, as the once-a-second tick last worked them out (src/game/second-tick.ts). */
  readonly yardSparePlanks: () => number;
  // The research (src/game/research-controller.ts), made after this.
  readonly refreshPill: () => void;
  readonly refreshBoardIfChanged: () => void;
  readonly refreshRewards: () => void;
  readonly researched: (id: string) => void;
}

/**
 * Game mode's yards, workshop and clocks, pulled out of `main.ts`: how the industries' yards look (a school's grade, the
 * catalogue's yard models, the upgrades' machines) and how fast they work (`industriesChanged`), what the map gives
 * research (`syncLandmarks`), the workshop's card and keeps, the time control (`syncSpeed`, a phone too slow), the
 * clock a few times a second that moves the study and the workshop on, Game mode's models (`ensureGameModels`), and
 * the planes over airports and the airships at masts that the views draw.
 *
 * Made where `boot()` made the workshop's card, after the tray: it sets the game's `onTooSlow`, `planeSource` and
 * `shipSource` and starts the clock, as `boot()` did a few lines later.
 */
export class YardsController {
  /** Catalogue models yards are waiting for (`fetchForYards`), and those come in since the yards were last drawn with any. */
  private readonly yardsLoading = new Set<string>();
  private readonly yardsCame = new Set<string>();
  /** Those that couldn't be fetched, each with the one timer that asks again (`YARD_MODEL_RETRY_MS`). */
  private readonly yardsRetry = new Map<string, ReturnType<typeof setTimeout>>();
  /** Industries placed or moved: give new ones their depots, and redraw the yards where they stand. */
  private industryKey = "";
  /** How the yards look (`industriesChanged`), as last drawn: null, never drawn by it. */
  private industryLook: string | null = null;
  private rateKeyShown = "";
  readonly workshopPanel: WorkshopPanel;
  // Airports' planes (late-game spec A1): their clocks are game time, moved on once a second; the view poses the
  // planes from them on frames drawn anyway.
  readonly airports = new Airports();
  /** The airports the view draws planes for, kept till the map's pieces change. */
  private airportsAt: { key: string; list: AirportAt[] } = { key: "", list: [] };
  // Airships at masts (late-game spec B1): their tours by the game's clock, moved on once a second.
  readonly airships = new Airships();
  private mastsAt: { key: string; list: MastAt[] } = { key: "", list: [] };
  /**
   * Game mode's models (its industries, upgrade machines and cargo loads: industry.glb), fetched the first time Game
   * mode starts and never in Sandbox. Once in, the depots' goods and yards are rebuilt with them and the industries'
   * tray pictures drawn; until then the depots show their stand-ins. A failed fetch is tried again on the next entry.
   */
  private gameModels: Promise<void> | null = null;

  constructor(private readonly host: YardsHost) {
    const { game, hud, interaction, crafting, showWorkshop, checkGoals, scheduleSave } = host;
    this.workshopPanel = new WorkshopPanel(hud.depotExtra, {
      // (The goals hear of it at once: "Make a switch" says its planks are on their way, with nothing else to redraw.)
      order: (id) => {
        crafting.order(id);
        showWorkshop(true);
        checkGoals(true);
        scheduleSave();
      },
      cancel: (id) => {
        crafting.cancel(id);
        showWorkshop(true);
        checkGoals(true);
        scheduleSave();
      },
      // Shares with towns / Takes all planks: only the card is drawn again (nothing on the map changes till a train comes).
      takesAll: (on) => {
        const id = interaction.openDepotId;
        if (game.economy.depot(id)?.role !== "workshop") return;
        game.economy.setTakesAll(id, on);
        showWorkshop();
        scheduleSave();
      },
      // Its keep steppers: a step from the number shown, or back to the game's own (Auto). Only the card is drawn again.
      keep: (kind, step) => {
        const d = game.economy.depot(interaction.openDepotId);
        if (d?.role !== "workshop") return;
        const row = this.keepRowsOf(d).find((r) => r.kind === kind);
        if (!row) return;
        game.economy.setKeep(d.id, kind, step === "auto" ? null : row.n + step);
        showWorkshop();
        scheduleSave();
      },
    }, hud.depotYard);
    // A phone too slow for the speed: a speed slower, said.
    game.onTooSlow = () => {
      game.timeScale = slower(game.timeScale);
      hud.toast(tr("Your phone is working hard: back to {speed}×", { speed: game.timeScale }), false, 3600);
      this.syncSpeed();
    };
    const { airports, airships } = this;
    game.planeSource = {
      airports: () => {
        if (host.mode() !== "game") return [];
        const key = `${game.layout.revision}|${game.economy.allDepots().length}`;
        if (key !== this.airportsAt.key) {
          const list: AirportAt[] = [];
          for (const d of airportsOf(game.world)) {
            const piece = game.layout.getPiece(d.pieceId)!;
            list.push({ id: d.id, pose: piece.pose, y: piece.y });
          }
          this.airportsAt = { key, list };
        }
        return this.airportsAt.list;
      },
      phase: (id) => airports.phase(id, airports.lastUpdate < 0 ? 0 : game.simSeconds - airports.lastUpdate),
      place: planePose,
    };
    game.shipSource = {
      masts: () => {
        if (host.mode() !== "game") return [];
        const key = `${game.layout.revision}|${game.economy.allDepots().length}`;
        if (key !== this.mastsAt.key) {
          const list: MastAt[] = [];
          for (const d of mastsOf(game.world)) {
            const piece = game.layout.getPiece(d.pieceId)!;
            list.push({ id: d.id, pose: piece.pose, y: piece.y });
          }
          this.mastsAt = { key, list };
        }
        return this.mastsAt.list;
      },
      phase: (id) => airships.phase(id, airships.lastUpdate < 0 ? 0 : game.simSeconds - airships.lastUpdate),
      radius: TOUR_RADIUS,
      height: TOUR_HEIGHT,
    };
    setInterval(() => this.step(), CRAFT_STEP * 1000);
  }

  /** A mast's sights (counted as its tour takes off, and for its card while it's open). */
  readonly sightsOf = (d: DepotState) => {
    const { game } = this.host;
    const piece = game.layout.getPiece(d.pieceId)!;
    return tourSights(game.world, yardPoint(piece.pose, MAST.t, MAST.l));
  };

  /** Game mode's models, fetched once (see `gameModels`). */
  ensureGameModels(): void {
    const { game } = this.host;
    this.gameModels ??= loadGameModels().then(
      () => {
        game.depotView.rebuildUnits();
        game.depotView.setWorld(game.economy, game.layout);
        // (The ruins are the industries' models too.)
        game.syncRuins(true);
        this.host.drawIndustries(this.yardModels);
        game.invalidate();
      },
      (e: unknown) => {
        console.warn("Woodrail: couldn't load Game mode's models", e);
        this.gameModels = null;
      },
    );
  }

  private readonly schoolHouse = (role: string, depot?: DepotState): { parts: PropModel["parts"]; scale: number } | null | undefined => {
    const { game } = this.host;
    const mode = this.host.mode();
    const progress = this.host.progress();
    if (role !== "school") return null;
    const grade = depot && mode === "game" ? schoolGrade(game.world, depot, progress.learned) : null;
    const { asset, scale } = grade?.wing ? SCHOOL_MODELS.wing : grade?.college ? SCHOOL_MODELS.college : SCHOOL_MODELS.house;
    // (A clock's model bare of its hands: they're drawn apart, at the real time, by `ClockView`.)
    const key = drawnKey(asset);
    const m = game.propLibrary.model(key);
    if (m === undefined) this.fetchForYards(key);
    return m && { parts: m.parts, scale, ...(CLOCK_ASSETS.has(asset) ? { clock: modelKey(asset) } : {}) };
  };

  /**
   * The catalogue models an industry's yard is drawn with (none for most), fetched for its tray picture: into the library
   * only. (Asked for by drawing the picture (`yardModel`, `schoolHouse`), each one landing drew every yard on the map
   * again, though no yard was waiting for it, and the picture had been drawn from stand-ins.)
   */
  private readonly yardModels = (role: DepotRole): Promise<unknown> => {
    const { propLibrary } = this.host.game;
    const keys = role === "school" ? [drawnKey(SCHOOL_MODELS.house.asset)] : (CATALOGUE_DRESSING[role] ?? []).map((d) => d.asset);
    return Promise.all(keys.map((key) => propLibrary.load(key)));
  };

  /**
   * A catalogue model for an industry's yard (the dairy's, the bakery's, the orchard's trees): loaded on first use, then
   * the yards that use it are drawn again once (never per frame).
   */
  private readonly yardModel = (asset: string): { parts: PropModel["parts"] } | null | undefined => {
    const m = this.host.game.propLibrary.model(asset);
    if (m === undefined) this.fetchForYards(asset);
    return m;
  };

  /**
   * Load a catalogue model a yard was drawn without. Each asset is waited for once, however many yards ask for it while
   * it loads; when the last of those loading is in, the kinds of yard that use one of them are drawn again, once, and no
   * others (every yard on the map was, half a second on a big one, even for a model none of them had).
   */
  private fetchForYards(asset: string): void {
    const { game } = this.host;
    const { yardsLoading, yardsCame, yardsRetry } = this;
    if (yardsLoading.has(asset)) return;
    yardsLoading.add(asset);
    const done = () => {
      yardsLoading.delete(asset);
      if (yardsLoading.size > 0) return;
      const came = new Set(yardsCame);
      yardsCame.clear();
      const uses = (role: DepotRole) => (role === "school" ? Object.values(SCHOOL_MODELS).some((s) => came.has(drawnKey(s.asset))) : !!CATALOGUE_DRESSING[role]?.some((d) => came.has(d.asset)));
      if (came.size > 0 && game.depotView.redrawYards((yard) => uses(yard.role))) game.invalidate();
    };
    // (One that couldn't be fetched: its yards keep their stand-ins, and it's asked for again in a while, by one timer
    // however many yards asked meanwhile.)
    void game.propLibrary.load(asset).then(
      () => {
        clearTimeout(yardsRetry.get(asset));
        yardsRetry.delete(asset);
        yardsCame.add(asset);
        done();
      },
      () => {
        done();
        if (yardsRetry.has(asset)) return;
        const again = () => (yardsRetry.delete(asset), this.fetchForYards(asset));
        yardsRetry.set(asset, setTimeout(again, YARD_MODEL_RETRY_MS));
      },
    );
  }

  /** Industries placed or moved: give new ones their depots, and redraw the yards where they stand. */
  industriesChanged(): void {
    const { game, hud, interaction } = this.host;
    const mode = this.host.mode();
    const progress = this.host.progress();
    const added = syncIndustries(game.world, mode === "game");
    let key = "";
    for (const id of game.layout.pieceIds()) {
      const p = game.layout.getPiece(id)!;
      if (INDUSTRY_ROLE[p.type]) key += `${id}:${p.pose.x},${p.pose.z},${p.pose.heading};`;
    }
    // Upgrades put a machine in their yards (Game mode): the yards are drawn again when one is learned.
    // Schools wear what they've grown into (a college, a library wing): drawn again only when that changes.
    // (How every yard looks: all drawn again when it changes; a placement alone redraws only its own.)
    const look = `#${mode === "game" ? upgradeKey(progress) : ""}#${mode === "game" ? schoolGradesKey(game.world, progress.learned) : ""}`;
    key += look;
    game.depotView.extras = mode === "game" ? (role) => machinesFor(progress, role) : null;
    // A town's touches of life grow in number with its level (Game mode's; Sandbox's towns go by their size).
    if ((game.touchLevel !== null) !== (mode === "game")) {
      game.touchLevel = mode === "game" ? (town) => statusOf(game.world, town.id).level : null;
      game.touchLevelsVersion++;
    }
    game.depotView.building = this.schoolHouse;
    game.depotView.catalogueModel = this.yardModel;
    if (added || key !== this.industryKey) {
      if (look === this.industryLook) game.depotView.syncSites(game.economy, game.layout);
      else game.depotView.setWorld(game.economy, game.layout);
      this.industryLook = look;
      // (An open card's chain names the nearest places: one placed or taken up may change them.)
      if (key !== this.industryKey) interaction.redrawDepotCard();
    }
    // A town's station upgraded in place (or back, by undo): only its goods corner drawn again.
    else if (game.depotView.syncStations(game.economy, game.layout)) game.invalidate();
    // A depot given another track (or back, by undo): only its crane drawn again, spanning them all.
    if (game.depotView.syncTracks(game.economy, game.layout)) game.invalidate();
    // Halts named as they became stops (or named afresh for another town): their boards.
    game.syncHaltBoards();
    this.industryKey = key;
    // Industries work as fast as what's around them allows: recounted when they move or the land changes.
    // (Props too: trees planted from Nature count for a harvester.)
    // (And powered yards, Game mode's sparks: a yard with one works `POWERED_RATE` times as fast.)
    const grid = mode === "game" ? powerOf(game.world) : null;
    const rateKey = `${key}#${game.landscape.grid.revision}#${game.world.props.version}#${mode === "game" ? upgradeKey(progress) : ""}#${grid ? [...grid.current.yardsOn].join(",") : ""}`;
    if (rateKey !== this.rateKeyShown) {
      this.rateKeyShown = rateKey;
      if (updateRates(game.world, grid ? (role, d) => boostOf(progress, role) * (grid.yardOn(d.id) ? POWERED_RATE : 1) : undefined)) game.invalidate();
    }
    hud.refreshTrayBadges();
    // A school placed (or taken up), or grown with its town: tier 3 may open, study may go faster, and the pill shows
    // (or says to pick research), or goes.
    if (mode === "game") this.syncLandmarks();
    this.host.refreshPill();
  }

  /**
   * The workshop's keep steppers: planks (the game's own: its spare, `yardSpare`), and iron once a foundry's known or
   * the yard holds some (the game's own: all of it).
   */
  readonly keepRowsOf = (d: DepotState): KeepRow[] => {
    const progress = this.host.progress();
    const cap = capAt(d);
    const rows: KeepRow[] = [];
    const planks = d.keeps[CARGO.planks.index];
    rows.push({ kind: "planks", label: mid(goodsName("planks")), n: Math.min(cap, planks ?? this.host.yardSparePlanks()), set: planks !== null, max: cap });
    if (progress.knows("piece:depot-foundry") || d.piles[CARGO.iron.index] > 0) {
      const iron = d.keeps[CARGO.iron.index];
      rows.push({ kind: "iron", label: mid(goodsName("iron")), n: iron ?? cap, set: iron !== null, max: cap, all: true });
    }
    return rows;
  };

  /**
   * The time control (src/game/time-scale.ts): the speeds open (Clockmaker, Clock tower), the HUD's clock showing the
   * speed. Outside Game mode, or a speed no longer open, back to 1×. Cheap: called once a second and on a tap.
   */
  syncSpeed(): void {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    const open = this.host.mode() === "game" ? speedsOpen(progress, game.landscape.towns) : [1 as const];
    if (!open.includes(game.timeScale as 1)) game.timeScale = 1;
    hud.setSpeed(game.timeScale, open.length > 1, nextSpeed(game.timeScale, open));
  }

  /**
   * What the map gives research, from the map: the towns' landmarks, a school beside a city (tier 3), and how fast the
   * schools study (a college: twice as fast). Asked when industries, towns or what's learned change, not per frame.
   */
  syncLandmarks(): void {
    const { game } = this.host;
    const progress = this.host.progress();
    progress.landmarks.clear();
    for (const id of landmarksAt(game.world, progress.learned)) progress.landmarks.add(id);
    setSpeed(progress, researchSpeed(game.world, progress.learned));
  }

  /** The clock's step, every `CRAFT_STEP` s: the speed, the research's pill, board and growth sheet, the study, the workshop. */
  private step(): void {
    const { game, hud, audio, crafting, studyClock, craftClock, scheduleSave } = this.host;
    const mode = this.host.mode();
    const progress = this.host.progress();
    const playing = this.host.playing();
    this.syncSpeed();
    if (mode === "game") this.host.refreshBoardIfChanged();
    if (mode === "game") this.host.refreshPill();
    this.host.showDate();
    // The growth sheet, while it's open: its cards say what they'd give now (the yards fill, the research moves on);
    // closed, the badge's count. (Written only when what they show changes.)
    if (mode === "game") this.host.refreshRewards();
    // Research: the study clock, and Next up starting once its coins are in (a few lookups when nothing happens). Study
    // runs on game time (the trains' clock), not this timer's; read on every step so time off the game isn't counted.
    const studied = simElapsed(studyClock, game.simSeconds);
    if (mode === "game" && playing && !game.paused) {
      const coins = progress.coins;
      const was = progress.research.current;
      const done = researchTick(progress, studied);
      if (progress.coins !== coins) hud.setCoins(progress.coins);
      if (done) this.host.researched(done);
      else if (progress.research.current !== was) {
        // Next up started (its coins came in): schools take its goods now.
        game.economy.acceptsChanged();
        scheduleSave("progress");
      }
    }
    // (Read on every step, as the study clock is, so time off the game isn't counted.)
    const crafted = simElapsed(craftClock, game.simSeconds);
    if (mode !== "game" || !playing || game.paused || progress.orders.length === 0 || crafted <= 0) return;
    const wasMaking = progress.making;
    const coinsBefore = progress.coins;
    const made = crafting.tick(game.world, crafted);
    if (progress.coins !== coinsBefore) hud.setCoins(progress.coins);
    this.host.showWorkshop();
    // Planks leave the yard when an order starts: draw the pile going down (only then, not on every step).
    if (made || progress.making !== wasMaking) game.invalidate();
    if (!made) return;
    // (A second engine before Signals: what it can't do yet, as when it's made from the tray.)
    const said = madeText(progress, made, this.host.thingLabel(made));
    hud.toast(said, true, said.length > 40 ? 3600 : 2400);
    audio.news("done");
    hud.refreshTrayBadges();
    scheduleSave("progress");
  }
}

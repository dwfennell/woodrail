import { ENGINE_SPEED } from "./sim/brakes";
import { lazy } from "./lib/lazy";
import { type Load, prefetchWhenIdle } from "./lib/prefetch";
import { blueprintMake } from "./ui/blueprint-makes";
import { loadBlueprintBoard, loadCreditsSheet, loadExplainerSheet, loadFeedbackSheet, loadPaintSheet, loadStatsCard } from "./ui/lazy-chunks";
import { Group, Mesh, Spherical, Vector3 } from "three";
import { ENGINE_SOUNDS, type EngineSound, engineSound, ToyAudio } from "./audio/audio";
import { CrossingBells } from "./audio/crossing-bell";
import { hear, type SoundKind } from "./audio/hearing";
import { Editor, pieceCentre, poseCentre, TRAIN_ON_TRACK } from "./editor/editor";
import { FAR_EDGE_SLACK, fitToRect, frameAlong, frameDistance, type ViewRoom } from "./game/camera-director";
import { viewRoom } from "./ui/view-room";
import { Game, type GameWorld } from "./game/game";
import { Interaction } from "./game/interaction";
import { buildStarterWorld, createWorld, freshGameWorld, landForSale, newMapSeed, plotsForSale, syncMapDepots } from "./game/world";
import { landFacts, ruinCard, ruinInWay, ruinNear, siteBlueprint } from "./game/map-sites";
import type { LandView } from "./ui/land-card";
import { clearPayment, clearRuinEdit, gamePayment, nearestRuin, knowsRole, restoredText, restoreRuin, RUIN_NO_WAY, ruinName, trackCanReach, type RestoreOptions } from "./game/restore";
import { connectedPairs, mapSettingsOf, PLOT_DEPTH, PLOT_WIDTH, type PlotCoord } from "./landscape";
import { mapCode } from "./landscape/water";
import { loadLastBuilt, saveLastBuilt, saveLastMode, type GameMode } from "./game/modes";
import { loadLinkedMap, mapText, readMapText } from "./persist/bug-map";
import { loadSaveSchemas } from "./persist/schemas";
import { deserializeWorld, GAME_SLOT_KEYS, hasOlderSave, hasSave, loadFromStorage, lockSaves, loadGoals, loadProgress, loadSession, loadSteps, loadStickers, loadStickersSeen, loadTips, OLDER_SAVE, SAVE_VERSION, saveGoals, saveProgress, saveSession, saveSteps, saveStickers, saveStickersSeen, saveTips, saveToStorage, serializeWorld } from "./persist/save";
import type { EditKind } from "./persist/cloud";
import { showCode } from "./persist/sync-code";
import { recentErrors, reporter, startLog, type Reporter } from "./debug/report";
import { GoalTracker, goalTickTitle, payGoal, secondEngineTip, trayRing, type GoalGuide } from "./game/goals";
import { StickerTracker } from "./game/stickers";
import { signalStylesFor } from "./game/signal-hand";
import { makesLine } from "./game/learn-text";
import { GoalTicks, goalsDoneText, GROWTH_JOIN_S, joins, TOAST_TITLES } from "./game/goal-ticks";
import { GoalsPanel } from "./ui/goals-panel";
import { dateOf, dateText } from "./game/calendar";
import { Journal, type JournalEntry, type JournalPlace, type NoteInput } from "./game/journal";
import { loadBlenderModels, loadGameModels, loadModelSet } from "./render/blender-models";
import { goalLabels, goalMarks, SQUARE_RING } from "./render/goal-marks";
import { statusOf, TownLife } from "./game/town-life";
import { DeliveryVans } from "./game/delivery-vans";
import { Buses } from "./game/buses";
import { TownCars } from "./game/town-cars";
import { plotPrice } from "./game/towns";
import { hasBank, PLACES, type Place } from "./game/places";
import type { Town } from "./landscape";
import { firstFoodNews } from "./game/food-text";
import { cardView, deliveredAll, deliveredSoFar, describeThings, firstLoadsNews, FIRST_FLOUR_BONUS, firstTimeGift, flourBefore, learnGift, offerOnGrowth, payDelivery, redrawOldOffers, takeCard } from "./game/rewards";
import { atSchool, landmarkOf, schoolTakesFor, schoolHowTo, landmarksAt, placedSchools, researchSpeed, schoolGrade, schoolGradesKey } from "./game/landmarks";
import { GrowthSheet, sheetTitle } from "./ui/growth-sheet";
import { inUse, Progress } from "./game/progress";
import { costOf, craftNow, craftShort, Crafting, keepsForOrder, lacking, madeText, makeNote, shopOwes, shopOwing, shopSpare, uncraft, workshops, workshopStock, yardKeeps } from "./game/crafting";
import { pieceStock as supplyOf, pieceUnlearned as unlearnedOf } from "./game/supply";
import { swapRefusal, SWAP_WHY } from "./game/swap-engine";
import { costText, isFree, isGift, LOOK_TECH, pieceThing, ruleOf, thingsFor, type ThingId, type ThingItem } from "./game/things";
import { HALT_KITS, HALT_REACH, haltTown, haltWhy, isSightStop, METRO_KIT, syncIndustries, INDUSTRY_ROLE } from "./game/world";
import { digWhy, metroDraw, settleDigging, squaresDugUnder } from "./game/metro";
import { HaltReachView } from "./render/halt-reach-view";
import { WhistleCalls, WhistlePosts } from "./game/lineside";
import { plantedCells, schoolOf, siteWhy, updateRates, yardMiddle } from "./game/industries";
import { WorkshopPanel, type KeepRow } from "./ui/workshop-panel";
import { lostStopName, placeName, routeStops } from "./game/route-stops";
import { TipTracker, tipFor, type TipContext, type TipGuide } from "./game/feature-tips";
import { isRingLine, trainsOn } from "./game/lines";
import { FOLLOW_TIP, fullLineToast, headOnTip, trainsForReport } from "./game/engine-status";
import { STORE_NO_ROUTE, WAGON_SAME_DONE } from "./game/warehouse-text";
import { keptText } from "./game/workshop-text";
import { LIFT_TIP, liftHeldMessage, liftTipSeen, markLiftTipSeen, TooLongNotice, TOO_LONG_MESSAGE } from "./game/lift-notice";
import { capAt, type DepotState } from "./economy";
import type { Stuck } from "./economy/stalls";
import type { BlueprintBoardHandlers, Station } from "./ui/blueprint-board";
import { needCount, needMet, seenOf, TECHS, techOf, unlocksOf } from "./game/tech";
import { attachResearch, costOf as costOfResearch, dequeue, detachResearch, wants as researchWants, queuePlace, setSpeed, startNow, toggleQueue, simElapsed, type StudyClock, tick as researchTick } from "./game/research";
import { cardState, costWords, goalPick, IdleNotice, learnedText, pickerKey, pillKey, pillResearch, pillView, removedText, researchCard, schoolCard, schoolCardKey, showMePick, pickAfterTick, unlockHow, unlocksWords } from "./game/research-text";
import { TelegraphWires } from "./render/telegraph-wires";
import { machineNote } from "./game/yard-machine-words";
import { applyCranes, boostOf, Counters, machinesFor, upgradeKey } from "./game/upgrades";
import { BIG_TOP, bigTopSpot, CIRCUS_FARE, circusTick } from "./game/circus";
import { FAIR_FARE, FAIR_PROPS, fairSpots, fairsCounting, fairTick, holdFair } from "./game/fairs";
import { bringOut, grantOld, inShed, royalAt, royalEngine, ROYAL_SHED, shedPiece, toShed, toShedWhy, visitTick } from "./game/royal";
import { anyInWorks, GRADES, gradeOf, overhaulTick, overhaulView, startOverhaul } from "./game/overhauls";
import { nextSpeed, slower, speedsOpen } from "./game/time-scale";
import { attachEngines, detachEngines, tooHeavy } from "./game/engines";
import { Airports, airportsOf, planePose } from "./game/airports";
import { Airships, mastsOf, TOUR_HEIGHT, TOUR_RADIUS, tourSights } from "./game/airship";
import type { MastAt } from "./render/airship-view";
import { MAST } from "./render/depot-view";
import { depotPoint as yardPoint } from "./game/harbours";
import type { AirportAt } from "./render/planes-view";
import { POWERED_RATE, powerOf } from "./game/power";
import { CARGO, CARRIES } from "./economy/cargo";
import { BOAT_SAIL, HarbourTrade } from "./game/harbours";
import { CRANE_TICKS, WAGON_CAPACITY } from "./economy/constants";
import { BRANCHES, COLLEGE_SCHOOL_ID, describeNeed as describeNeedWords, needTag, RENAMED, SCHOOL_NEED, UNIVERSITY_SCHOOL_ID, type Need } from "./game/blueprints";
import { attachPassengers, detachPassengers, peopleArrive, waitingCap } from "./game/passengers";
import { ledgerKey, townLedger, type LedgerContext, type TownLedger } from "./game/town-ledger";
import { drawLedger, type NextUpView, type TownTabView } from "./ui/town-ledger";
import { nextUp, type NextUp, type TownTab } from "./game/town-next";
import { attachWater, type WaterControls } from "./ui/water-controls";
import { attachSecrets, type SecretControls } from "./ui/secret-controls";
import { secretOfStop } from "./game/secrets";
import { isSecretKit } from "./track";
import { drawPlaceRows } from "./ui/places-row";
import { buyTreat, placeRow, placeRowKey, startPlace, stopPlace } from "./game/place-row";
import { centralWhy, countRider, earned, GRAND_LEVEL, grandRow, grandRowKey, type GrandId, type GrandTile } from "./game/grand";
import { WONDERS, wonderAt, wonderSite, wonderTapId, type WonderId } from "./game/wonders";
import { WonderDay } from "./game/wonder-day";
import { frameOf, frameToWorld } from "./landscape/secrets";
import { defaultPick, drawGrandRow } from "./ui/grand-row";
import { retireStyles } from "./props/storeys";
import { aOrAn, describe as describeGoods, total, type Bag } from "./economy/goods";
import { costTag, refundText, trayCostTag } from "./ui/cost-tag";
import { GOODS_ICON, type CargoKind } from "./economy/cargo";
import { noteContextLost, qualityFor, saveQualityOverride } from "./render/quality";
import { ContextLostCard } from "./ui/context-lost";
import { showNoWebgl, webglWorks } from "./ui/no-webgl";
import { onCarverFailed } from "./render/carver";
import { DepotCardsController } from "./game/depot-cards-controller";
import { RoutesController } from "./game/routes-controller";
import { crashReportsOff, setCrashReportsOff } from "./feedback/crash";
import { drawnKey, modelKey, type PropModel } from "./render/props/library";
import { CLOCK_ASSETS } from "./render/clock-hands";
import { renderThumbnails, renderThumbnailsAsync, ThumbnailStudio, type ThumbnailSubject } from "./render/thumbnails";
import { loadCached, saveCached } from "./render/piece-cache";
import { forgetTextureCache, texturesMade } from "./render/textures";
import { onPiecesBuilt, TrackView } from "./render/track-view";
import { connectorRef, createWorldConnector, getPieceDef, ignores, isLift, kitOf, PIECE_TYPES, type PieceTypeId } from "./track";
import { flipCursor, trainKey, type CarLook, type Cursor } from "./sim";
import { historyView } from "./ui/history-text";
import { Hud } from "./ui/hud";
import { installSwipeGuard } from "./ui/swipe-guard";
import { viewOf } from "./ui/controls-tutorial";
import { GAME_INDUSTRY_TAB, INDUSTRY_ITEMS, ONE_WAY_SIGNAL_ITEM, shelfOf, SIGNAL_ITEM, TRACK_ITEMS, TRAIN_ITEMS, trayKey, type LandTool, type TrayItem } from "./ui/tray-catalogue";
import { ROAD_COINS, ROAD_TECH, roadShortText, roadsOnMap, roadsPrice, roadsSpare } from "./game/road-box";
import { LAND_MESSAGES, plotSlotOf, setHeights } from "./landscape/edit";
import { LANDSCAPING, lowerPrice, lowerRefusal, raisePrice, raiseRefusal } from "./game/landscaping";
import { TURNTABLE_CONTROLS } from "./game/deck-roads";
import { planUpgrade, STATION_UPGRADES, UPGRADE_NAMES, UPGRADE_UNDO_REFUSED, upgradeLand, type StationUpgrade } from "./game/station-upgrade";
import { checkProp, TrackIndex } from "./props/placement";
import { hintSeen, loadChainHints, loadMuted, loadTipsOn, markHintSeen, saveChainHints, saveMuted, saveTipsOn } from "./ui/prefs";
import { SituationTracker, type Situation } from "./game/situation-tips";
import { PAUSED, PausedTip } from "./game/paused-tip";
import { postAt } from "./game/signal-place";
import { chainOf, chainRows, partnersOf, stateWords, type PlaceOf } from "./game/chains";
import { ChainHintsView, type HintLine, type HintRing } from "./render/chain-hints-view";
import { TITLE_ART_PIECE, TITLE_ART_TRAIN, TitleScreen } from "./ui/title";
import { DEFAULT_CHOICES, NEW_GAME_WARNING, NewGameSheet, type NewGameChoices } from "./ui/new-game";
import { nameOfLand, PICTURE_MAX_CHARS } from "./persist/slots";
import { autosaveGame } from "./persist/startup";
import { AutosaveGate, autosaveKey } from "./persist/autosave-gate";
import { GamesSheet, smallPicture } from "./ui/games-sheet";
import { installClickShield } from "./ui/click-shield";
import { startUpdateCheck } from "./ui/update-check";
import { installFocusRing } from "./ui/focus-ring";
import { CloudCard, keepCodeText } from "./ui/cloud-card";
import { titleOffers, type TitleOffer } from "./persist/cloud-known";
import { Snapshots } from "./stats/snapshots";
import { askAfterGoals, SANDBOX_ASK_MS } from "./stats/stats";
import { StepTracker, worldSteps } from "./stats/steps";
import { gpuOnlyEnabled } from "./render/gpu-only";
import "./style.css";
import { bootStarted } from "./boot-guard";
// Every script the game starts with was fetched: the boot guard's count of reloads (index.html) starts again.
bootStarted();
// The icon font (style.css) loads with the game, not on the first card that shows an icon.
void document.fonts?.load('16px "Woodrail Icons"', GOODS_ICON.planks).catch(() => undefined);

installFocusRing(window, document.documentElement);

/** A blueprint's requirement in words, a count of goods with its icon: "20🪨 stone delivered". */
function describeNeed(n: Need): string {
  return n.kind === "delivered" ? `${n.n}${GOODS_ICON[n.good as CargoKind] ?? ""} ${n.good} delivered` : describeNeedWords(n);
}

/** How far (mm) the opening view stands from where track was last built: the middle of the zoom range. */
const OPENING_DISTANCE = 1000;
/** Room round the places a view frames for a goal (mm): a station and its town around it. */
const GOAL_MARGIN = 260;
/** Room round a news place made of several spots (new houses, a connection). */
const PLACE_MARGIN = 140;

/** Tray pictures drawn together, a batch a frame, after the title's up. */
const THUMBNAIL_BATCH = 8;
/** How long (ms) a batch of tray pictures waits for the scene to be still before it's drawn anyway. */
const THUMBNAIL_STILL_WAIT_MS = 1500;
/** How long after "Place a school" ticks (its toast first) the research picker opens on the next goal's research. */
const PICK_AFTER_TICK_MS = 2200;
/**
 * How long (ms) a frame may spend drawing pictures asked for on demand (a shelf's, a blueprint ticket's) before the rest
 * wait for the next frame: a few a frame on a phone, so a ticket's fill in at once without a frame dropped for it.
 */
const PICTURE_BUDGET_MS = 7;
import {
  BACKUP_AFTER_MS,
  bootState,
  CLOUD_NOTE_KEY,
  CLOUD_NOTES,
  CLOUD_WAIT_MS,
  cloud,
  cloudStarted,
  cloudWhere,
  crashes,
  initialWorld,
  keepUnreadableGame,
  loadFlag,
  MONTHS_SHORT,
  PICTURES_A_FRAME,
  reloadInto,
  RESUME_KEY,
  saveFlag,
  saveSafety,
  setCrashDrawing,
  setSayToPlayer,
  slots,
  stats,
  takeCloudNote,
  type CloudNotes,
} from "./game/boot-env";
import { GrandController } from "./game/grand-controller";
import { MapViewController } from "./game/map-view-controller";
import { EngineCardController } from "./game/engine-card-controller";
import { LinesViewController } from "./game/lines-view-controller";
import { entryPlayed, loadBar, loading, offerRetry, sleep, texturesKept, toys } from "./game/loading-screen";

const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;

/** Why the track carver's code couldn't be fetched while loading (the game, once built, says so), or null. */
let carverFailedLoading: unknown = null;
onCarverFailed((e) => (carverFailedLoading = e));

startLog();
/** Where "Send to Claude" reports go (the dev server, or the claude.ai page), or null: no menu item. */
let reports: Reporter | null = null;

function boot(savedThumbnails: Map<string, string> | null, opening: ReturnType<typeof initialWorld>, cloudNotes: CloudNotes): void {
  const game = new Game(canvas, opening.world);

  // A train's or boat's History sheet (ui/history-sheet.ts, spec 2026-11-28-delivery-history.md): its log, by the card's
  // History. Drawn again only when its log changes or a minute turns (the "ago"s); its code loaded the first time.
  /** The log a History sheet's subject reads ("train:<engine car id>": its train's, by `trainKey`; "boat:<id>"). */
  const historyLogOf = (subject: string) => {
    const [kind, idText] = subject.split(":");
    const id = Number(idText);
    if (kind === "boat") return game.economy.boats.has(id) ? { log: game.economy.history.boats.get(id), name: game.economy.boats.get(id)!.name } : null;
    const found = game.sim.findCar(id);
    return found ? { log: game.economy.history.trains.get(trainKey(found.train)), name: game.sim.nameOf(id) || "This train" } : null;
  };
  const historySheet = lazy(async () => new (await import("./ui/history-sheet")).HistorySheet({
    keyOf: (subject) => {
      // (Its boat or engine gone: the sheet closes.)
      const boat = subject.startsWith("boat:");
      if (boat ? !game.economy.boats.has(Number(subject.slice(5))) : !game.sim.findCar(Number(subject.slice(6)))) return -1;
      return game.economy.history.version * 1000 + (Math.floor(game.simSeconds / 30) % 1000);
    },
    view: (subject) => {
      const s = historyLogOf(subject)!;
      const names = routeStops(game.world);
      const nameOf = (id: number) => names.find((st) => st.depotId === id)?.name ?? lostStopName(game.world, id);
      const what = subject.startsWith("boat:") ? "the docks it called at lately, newest first. Tap one to see it." : "the stops it called at lately, newest first. Tap one to see it.";
      return { name: s.name, what, view: historyView(s.log, game.simSeconds, nameOf) };
    },
    frame: (depotId) => showPlace(depotId),
  }), lazyFailed);

  // With drawn-only geometry freed after upload (gpu-only.ts), a lost context can't be rebuilt in place: reload instead.
  game.restoreInPlace = !gpuOnlyEnabled();
  // Dev builds (the dev server, or `?dev`): the train invariants checked as the game runs, a red badge when one breaks
  // (src/game/dev-checks.ts). In a production build without `?dev` they never run (8.9 KB of the bundle).
  // (Loaded only then, on its own: not in the bundle every start fetches.)
  let devChecks: { frame(): void } | null = null;
  let recentBreaks = (): string[] => [];
  if (import.meta.env.DEV || new URLSearchParams(location.search).has("dev"))
    void import("./game/dev-checks").then((d) => {
      devChecks = d.installDevChecks(game);
      recentBreaks = d.recentBreaks;
    });
  let mode = opening.mode;
  /** The research pill as last drawn: its key (`pillKey`) and the progress it was for (a new game starts a new one). */
  let pillKeyShown = "";
  let pillFor: unknown = null;
  /** What the open Research picker was last drawn from (`boardKey`). */
  let boardKeyShown = "";
  // Stations and depots never move (to take up joint play, or to close a near miss).
  // (And a found secret's halt: the game laid it, where the secret is. src/game/secrets.ts.)
  const isFixedPiece = (id: number): boolean => [...game.stations.values(), ...game.depots.values(), ...game.ruins.values()].includes(id) || isSecretKit(game.layout.getPiece(id)?.type ?? "straight-216");
  /** Has the train lift's first-time tip been shown (on this device)? */
  let liftTipShown = liftTipSeen();
  /** An editor for the world's track and props (props-only edits skip the track's work). */
  const makeEditor = () => {
    const ed = new Editor(game.layout, game.sim, () => onChange(), isFixedPiece);
    ed.onTrackEdit = (ids) => {
      const id = ids.find((i) => game.layout.getPiece(i));
      if (id !== undefined) saveLastBuilt(mode, pieceCentre(game.layout, id));
      // A train lift put down for the first time on this device: how to work it.
      const lift = (i: number) => {
        const p = game.layout.getPiece(i);
        return !!p && isLift(p.type);
      };
      if (!liftTipShown && ids.some(lift)) {
        liftTipShown = true;
        markLiftTipSeen();
        hud.toast(LIFT_TIP, false, 4000);
      }
    };
    // An edit, undo or redo refused: it would take up or move a train lift that's carrying a train or has one on it.
    ed.onHeld = (liftId) => {
      hud.toast(liftHeldMessage(game.sim.pieceOccupied(liftId)));
      audio.refuse();
    };
    // An undo or redo refused by the edit itself (a restore's redo, short of planks or coins now).
    ed.onRefused = (why) => {
      hud.toast(why);
      audio.refuse();
    };
    // An undo or redo refused: it would take up or move track a train is on (and derail it).
    ed.onTrainOn = () => {
      hud.toast(TRAIN_ON_TRACK);
      audio.refuse();
    };
    ed.onLandChange = (slots) => {
      game.editLand(slots);
      scheduleSave();
    };
    ed.onRoadsChange = (slots, trees) => {
      game.roadsEdited(slots, trees);
      // Game mode: road squares beyond the box are bought now they're down; the tray's road counts follow.
      if (mode === "game") settleRoads();
      hud.setHistory(ed.canUndo, ed.canRedo);
      scheduleSave();
    };
    // Every props edit, done, undone or redone (and a land edit recorded): the one place a prop coming or going is
    // heard, so Game mode's toy box counts on the tray follow it here (a made prop, once placed, isn't one left).
    // Every signal-mark edit, done, undone or redone (signals spec §4): saved; an open signal card follows it.
    ed.onSignalsChange = () => {
      hud.setHistory(ed.canUndo, ed.canRedo);
      interaction?.signalsChanged();
      game.invalidate();
      scheduleSave();
    };
    // A route edit undone or redone (audit F1): the open card, its ribbon and the Lines view follow; a stop or via
    // picked, or a Leave asking, is let go (its index may name another now).
    ed.onRoutesChange = () => {
      linesCtrl.linesChanged();
      routesCtrl.clearSelection();
      hud.setHistory(ed.canUndo, ed.canRedo);
      game.invalidate();
    };
    ed.onPropsChange = () => {
      game.propsChanged();
      // (A tree planted or taken up beside a harvester: its rate, and its card's count.)
      industriesChanged();
      interaction.redrawDepotCard();
      hud.setHistory(ed.canUndo, ed.canRedo);
      if (mode === "game") hud.refreshTrayBadges();
      scheduleSave();
    };
    return ed;
  };
  let editor = makeEditor();
  let saveTimer = 0;
  let interaction: Interaction;
  /** River barges on screen (made once the HUD and interaction are: `attachWater`). */
  let water: WaterControls | null = null;
  /** A grand project's site being placed, before it's paid for (Start, then Build here or Cancel), or null. */
  let grand: GrandController;
  let secrets: SecretControls | null = null;
  const audio = new ToyAudio();
  let muted = loadMuted();
  audio.setMuted(muted);
  // Tray pictures: saved from an earlier visit to this build, or drawn now (and saved for next time). The industries'
  // wait for Game mode's models (`ensureGameModels`), so they're never drawn from stand-ins.
  const industryItems = INDUSTRY_ITEMS;
  const thumbnails = new Map(savedThumbnails ?? []);
  /** Draw the tray pictures not drawn yet among `items`; returns the keys drawn. */
  const subjectsOf = (items: readonly TrayItem[]): ThumbnailSubject[] =>
    items
      .filter((item) => !thumbnails.has(trayKey(item)))
      .flatMap((item): ThumbnailSubject[] =>
        item.kind === "piece"
          ? [{ key: trayKey(item), kind: "piece" as const, type: item.type }]
          : item.kind === "train"
            ? [{ key: trayKey(item), kind: "train" as const, cars: item.cars, looks: item.looks }]
            : item.kind === "signal"
              ? [{ key: trayKey(item), kind: "signal" as const, oneWay: item.oneWay }]
              : [],
      );
  const withPiece = (type: PieceTypeId) => (type === "signal" ? game.trackView.signalModel() : INDUSTRY_ROLE[type] ? game.depotView.model(INDUSTRY_ROLE[type]) : kitOf(type) ? game.kitView.model(type) : null);
  const drawThumbnails = (items: readonly TrayItem[], save = true, studio?: ThumbnailStudio): string[] => {
    const subjects = subjectsOf(items);
    // (None on a lost drawing: they'd be blank, and kept. The tray shows the pieces' icons till they're drawn.)
    if (subjects.length === 0 || game.drawingLost) return [];
    const drawn = renderThumbnails(game.renderer, game.mats, subjects, withPiece, studio);
    for (const [k, v] of drawn) thumbnails.set(k, v);
    if (save) void saveCached("thumbnails", __BUILD_ID__, thumbnails);
    return [...drawn.keys()];
  };
  /** As `drawThumbnails` (unsaved), read back without holding the main thread: the keys drawn, once they're in. */
  const drawThumbnailsAsync = async (items: readonly TrayItem[], studio: ThumbnailStudio): Promise<string[]> => {
    const subjects = subjectsOf(items);
    if (subjects.length === 0 || game.drawingLost) return [];
    const drawn = await renderThumbnailsAsync(studio, game.mats, subjects, withPiece);
    for (const [k, v] of drawn) thumbnails.set(k, v);
    return [...drawn.keys()];
  };
  // Only the title's pictures now; the tray's are drawn after the title's up (see drawTrayThumbnails), the tray
  // showing each piece's drawn icon till then.
  const isTitleArt = (item: TrayItem) => (item.kind === "piece" && item.type === TITLE_ART_PIECE) || (item.kind === "train" && trayKey(item) === `train:${TITLE_ART_TRAIN}`);
  drawThumbnails([...TRACK_ITEMS, ...TRAIN_ITEMS].filter(isTitleArt));

  /** A picture asked for: by the tray, the board, or both; `ready` once its model's fetched and built. */
  type PictureJob = { item: TrayItem; tray: boolean; board: boolean; ready: boolean; model?: PropModel | null };
  const pictureJobs = new Map<string, PictureJob>();
  let pictureFrame = 0;
  let studio: ThumbnailStudio | null = null;
  let thumbSaveTimer = 0;

  // A tap that opens a card (or a tray shelf) under the finger mustn't also press what opened there.
  installClickShield(canvas);
  // A sideways swipe or wheel never goes Back a page.
  installSwipeGuard();
  const hud = new Hud(
    document.body,
    {
      cameraView: () => viewOf(game.camera.position, game.controls.target),
      cameraGliding: () => game.director.busy,
      tutorialDone: () => {
        // Into the goals: Show me lights up a moment (Game mode).
        const show = document.querySelector<HTMLElement>(".goals:not([hidden]) .goals-show-icon");
        if (!show) return;
        show.classList.add("nudge");
        window.setTimeout(() => show.classList.remove("nudge"), 4000);
      },
      trayPointerDown: (item, e) => {
        // (Game mode's Raise or Lower in use, on the Track tab: a piece taken out puts it away.)
        if (mode === "game" && landTool) hud.chooseLandTool(null);
        if (trayAllowed(item)) interaction.startTrayDrag(item, e);
      },
      trayTap: (item, pointerType) => {
        if (mode === "game" && landTool) hud.chooseLandTool(null);
        // A click (a mouse or pen) on a piece, a model or a train carries it, for clicks on the map to put down (or puts
        // it away, if it was carried). Saying why if it can't come out: the toy box is asked again as each goes down.
        if ((item.kind === "piece" || item.kind === "prop" || item.kind === "train") && pointerType !== "touch") {
          if (interaction.isCarried(item) || trayAllowed(item, false)) interaction.carryTrayItem(item);
          return;
        }
        // A tap on a piece only puts the ready one away (or says why it can't come out); on a train, only says why. It
        // never makes anything: that's for a drag out of the tray.
        if (item.kind === "piece") {
          if (!interaction.isArmed(item)) trayAllowed(item, false);
          interaction.tapTrayPiece(item);
        } else if (trayAllowed(item, item.kind !== "train")) interaction.tapTrayPiece(item);
      },
      showResearch: (id) => setBoardOpen(true, id),
      trayTabChanged: () => interaction.arm(null),
      trayDraw: (on) => interaction.setDrawing(on),
      trayErase: (on) => interaction.setErasing(on),
      trackTab: (open) => game.showAllEnds(open),
      undo: () => {
        interaction.undo();
      },
      redo: () => {
        interaction.redo();
      },
      rerailAll: () => {
        let n = 0;
        // (The ids, a copy: a train re-railed is put back under a new id, at the end of the trains.)
        for (const id of game.sim.trainIds()) if (game.sim.getTrain(id)?.derailed && game.rerail(id) !== -1) n++;
        hud.toast(n ? `Re-railed ${n} train${n > 1 ? "s" : ""}` : "Nothing to re-rail");
        scheduleSave();
      },
      togglePause: () => {
        game.paused = !game.paused;
        hud.setPaused(game.paused);
      },
      toggleSpeed: () => {
        game.timeScale = nextSpeed(game.timeScale, speedsOpen(progress, game.landscape.towns));
        syncSpeed();
      },
      lever: (v) => interaction.setLever(v),
      follow: () => interaction.toggleFollow(),
      removeTrain: () => interaction.removeSelectedTrain(),
      renameEngine: (name) => interaction.renameSelectedEngine(name),
      overhaul: () => overhaulOpen(),
      toShed: () => royalToShed(),
      paint: () => {
        if (interaction.openEngineCarId !== -1) {
          const id = interaction.openEngineCarId;
          engineCard.paintSheet.use((s) => s.show(id));
        }
      },
      showBlocker: () => engineCard.showBlocker(),
      showWaitSignal: () => {
        if (engineCard.viewWaitAt !== -1) interaction.showWaitSignal(engineCard.viewWaitAt);
      },
      sendCrane: () => engineCard.sendCrane(),
      showPlace: (id) => showPlace(id),
      toggleChainHints: () => setChainHints(!chainHintsOn),
      toggleTips: () => setTipsOn(!tipsOn),
      toggleDispatcher: () => setDispatcherOn(!game.economy.dispatcher),
      tabOpened: (id) => {
        // Sandbox's Industries tab: the industries' models (Game mode's set) come in the first time it opens.
        if (id !== "industries" || mode !== "sandbox") return;
        ensureGameModels();
        chainTip("chains-tab", "Industries make goods, some from other goods. Pick one up: gold rings show where its goods come from, green rings where they go");
      },
      turnCar: () => interaction.turnSelectedCar(),
      swapEnds: () => engineCard.swapEnds(),
      swapEngine: () => {
        const id = interaction.openEngineCarId;
        if (id === -1) return;
        const why = swapRefusal(game.world, id, null, engineCard.swapRules());
        if (why) return hud.toast(SWAP_WHY[why] || "Can't swap this engine now", false, 2500);
        engineCard.engineSheet.use((s) => s.show(id));
      },
      history: () => {
        const id = interaction.openEngineCarId;
        if (id !== -1) historySheet.use((s) => s.show(`train:${id}`));
      },
      continueOn: () => engineCard.continueTrain(),
      leaveNow: () => engineCard.leaveNow(),
      decouple: () => engineCard.decouple(),
      emptyCar: () => engineCard.emptyCars(false),
      emptyTrain: () => engineCard.emptyCars(true),
      rotate: (fine) => interaction.rotateSelected(fine),
      flip: () => interaction.flipSelected(),
      deletePiece: () => interaction.deleteSelected(),
      selectMore: () => interaction.selectMore(),
      selectJoined: () => interaction.selectJoined(),
      doneSelecting: () => interaction.doneSelecting(),
      newLayout: () =>
        askNewMap(mode, "This map is put away for a new one.", (c, seed) => {
          saveLastBuilt(mode, null);
          setWorld(createWorld(seed, false, true, mode === "game", c));
          cloud?.edited(mode);
          game.frameLayout();
        }),
      resetStarter: () => {
        saveLastBuilt(mode, null);
        setWorld(buildStarterWorld(mode === "game"));
        cloud?.edited(mode);
        game.frameLayout();
        openingView();
      },
      toggleExpand: () => setExpanding(!expanding),
      toggleMap: () => mapCtrl.toggle(),
      // The pill opens the picker on the research it shows (QA P5: "Routes 10/40🪙", up next, opened on another).
      toggleBoard: (pill) => setBoardOpen(!board.open, (pill && pillResearch(progress)) || undefined),
      buyLand: () => buyLand(),
      shapeLand: () => shapeChosen(),
      clearRuin: () => clearShownRuin(),
      restoreRuin: () => restoreShownRuin(),
      // (What `newGame` really resets, `resetGoals` and a fresh map: the map, its track and trains, and the progress
      // (coins, research, things owned), goals, stickers, tips and the Journal. Nothing of the game is kept.)
      newGame: () => askNewMap("game", NEW_GAME_WARNING, (c, seed) => void newGameBeside(c, seed)),
      yourGames: () => openGames(),
      openLines: () => linesCtrl.openLines(),
      titleScreen: () => showTitle(),
      copyMap: () => void copyMap(),
      mapCode: () => mapCode(mapSettingsOf(game.landscape)),
      copyMapCode: () => {
        const code = mapCode(mapSettingsOf(game.landscape));
        void navigator.clipboard.writeText(code).then(
          () => hud.toast(`Copied the map seed ${code}: type it into a new game's seed to play this map`),
          () => hud.toast(`The map seed is ${code}`),
        );
      },
      home: () => backToRailway(),
      toggleQuality: () => {
        saveQualityOverride(game.quality.tier === "high" ? "mobile" : "high");
        // Back into the game after the reload, not the title (saved on the way out).
        if (playing) {
          saveOnLeaving();
          reloadInto(mode);
        } else location.reload();
      },
      closeCards: () => {
        hud.hideCards();
        interaction.clearSelection();
      },
      toggleSound: () => {
        muted = !muted;
        audio.setMuted(muted);
        saveMuted(muted);
        hud.setMuted(muted);
      },
      buttonTap: () => audio.tap(),
      depotAuto: () => interaction.toggleDepotAuto(),
      trayTurn: (fine) => {
        interaction.turnTrayPiece(hud.propsTab, fine);
        hud.setTrayOrientation(interaction.trayFlipped);
      },
      trayFlip: () => {
        interaction.flipTrayPiece();
        hud.setTrayOrientation(interaction.trayFlipped);
      },
      depotWaitFull: () => interaction.toggleDepotWaitFull(),
      storeMode: (kind, mode) => interaction.setStoreMode(kind, mode),
      storeUnlist: (kind) => interaction.unlistStore(kind),
      storeStock: (kind, step) => interaction.stepStoreStock(kind, step),
      carGoods: (kind, on) => {
        game.economy.setCarTakes(interaction.openCarCardId, kind, on);
        engineCard.showSummary();
        scheduleSave();
      },
      carGoodsSame: () => {
        // Every wagon of this kind on its train set as this one (one tap).
        const found = game.sim.findCar(interaction.openCarCardId);
        if (!found) return;
        const me = found.train.cars[found.index];
        for (const c of found.train.cars) if (c.kind === me.kind && c.id !== me.id) for (const k of CARRIES[me.kind] ?? []) game.economy.setCarTakes(c.id, k, game.economy.carTakes(me.id, k));
        hud.toast(WAGON_SAME_DONE);
        engineCard.showSummary();
        scheduleSave();
      },
      needThumbnails: (items) => wantPictures(items, "tray"),
      flipSignal: () => interaction.flipSignalTool(),
      kitsShown: (items) => interaction.warmKits(items),
      landTool: (tool) => setLandTool(tool),
      sendReport: async (text) => {
        if (!reports) throw new Error("reports aren't available here");
        const picture = await game.capture();
        const c = game.camera.position;
        const t = game.controls.target;
        const state = {
          mode,
          seed: game.landscape.seed,
          view: { camera: [c.x, c.y, c.z].map(Math.round), target: [t.x, t.y, t.z].map(Math.round) },
          screen: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, pixelRatio: game.renderer.getPixelRatio(), touch: matchMedia("(pointer: coarse)").matches },
          quality: game.quality.tier,
          counts: { pieces: game.layout.pieceCount, trains: game.sim.trainCount, props: game.props.size },
          hand: interaction.debugState(),
          trains: trainsForReport(game.sim, game.economy, game.layout, engineCard.whyCantMove()),
          userAgent: navigator.userAgent,
        };
        await reports.send(text, state, serializeWorld(game.world), picture);
      },
    },
    () => (game.quality.tier === "high" ? "High" : "Battery saver"),
    { thumbnails, muted },
  );
  // "Send to Claude", where reports can go (resolved after start-up: on claude.ai the page's capabilities answer later).
  void reporter().then((r) => {
    reports = r;
    if (r) hud.enableReports();
  });

  /**
   * The track and train trays' pictures not saved from an earlier visit: drawn once the title's up, one a frame (each
   * piece once it's carved), and saved together at the end.
   */
  async function drawTrayThumbnails(): Promise<void> {
    const items = [...TRACK_ITEMS, SIGNAL_ITEM, ONE_WAY_SIGNAL_ITEM, ...TRAIN_ITEMS].filter((item) => !thumbnails.has(trayKey(item)));
    if (items.length === 0) return;
    // A few at a time in one studio, each batch once its pieces are carved: each picture is read back from the
    // graphics card, which waits for what it's drawing, so pictures go in batches (one wait each). Preferably while
    // nothing's moving on screen, but not waiting long for that (a train going round would hold them up for good).
    // (Read back at once, not with shootAsync: here, between frames, that only made the batches finish later.)
    const studio = new ThumbnailStudio(game.renderer);
    for (let i = 0; i < items.length; i += THUMBNAIL_BATCH) {
      const batch = items.slice(i, i + THUMBNAIL_BATCH);
      await Promise.all(batch.map((item) => (item.kind === "piece" ? TrackView.whenBuilt(item.type) : null)));
      await Promise.race([game.settled(10), sleep(THUMBNAIL_STILL_WAIT_MS)]);
      for (const key of drawThumbnails(batch, false, studio)) pictureDrawn(key);
      // Kept as they come (a visit cut short keeps what it drew).
      saveThumbnailsSoon();
    }
    studio.dispose();
    // All drawn: saved now rather than once the pause is up.
    clearTimeout(thumbSaveTimer);
    thumbSaveTimer = 0;
    await saveCached("thumbnails", __BUILD_ID__, thumbnails);
  }
  /** Start-up's tray pictures, all drawn and saved (the e2e tests wait on it before reloading). */
  let trayThumbnailsSaved: Promise<void> = Promise.resolve();

  // Pictures drawn on demand: catalogue models' (a kit's, a prop's) when their shelf is first shown, and those the
  // blueprint board's open ticket shows; then kept with the start-up pictures for the next visit. Every one's model is
  // fetched as soon as it's asked for (all at once), and those ready are drawn a few a frame (PICTURES_A_FRAME, within
  // PICTURE_BUDGET_MS), the open ticket's first, each read back without waiting for the graphics card and shown when
  // its pixels are in. Nothing runs once none are waiting.
  /**
   * Save the tray pictures drawn so far, 2 s after the first not yet saved (not put off by more coming: a batch every
   * second or so would put it off till the last, and a visit cut short would keep none).
   */
  function saveThumbnailsSoon(): void {
    if (thumbSaveTimer) return;
    thumbSaveTimer = window.setTimeout(() => {
      thumbSaveTimer = 0;
      void saveCached("thumbnails", __BUILD_ID__, thumbnails);
    }, 2000);
  }
  /** A tray picture was drawn (and kept in `thumbnails`): the tray swaps it in, and the blueprint board if it waits for it. */
  function pictureDrawn(key: string): void {
    hud.setThumbnail(key, thumbnails.get(key)!);
    board.pictureCame(key);
  }
  /**
   * Pictures wanted by the tray (`from` "tray": added to what it asked for before) or by the board's open ticket
   * ("board": replaces what it asked for before, so a ticket closed or left stops waiting for its own).
   */
  function wantPictures(items: readonly TrayItem[], from: "tray" | "board"): void {
    if (from === "board") {
      const keep = new Set(items.map(trayKey));
      for (const [key, job] of pictureJobs) {
        if (!job.board || keep.has(key)) continue;
        job.board = false;
        if (!job.tray) pictureJobs.delete(key);
      }
    }
    for (const item of items) {
      // A prop, a kit piece (its track and model), a signal or a train; other pieces are drawn at start-up.
      if (!(item.kind === "prop" || item.kind === "train" || item.kind === "signal" || (item.kind === "piece" && kitOf(item.type)))) continue;
      const key = trayKey(item);
      const url = thumbnails.get(key);
      if (url) {
        if (from === "tray") hud.setThumbnail(key, url);
        continue;
      }
      const had = pictureJobs.get(key);
      if (had) {
        had[from] = true;
        continue;
      }
      const job: PictureJob = { item, tray: from === "tray", board: from === "board", ready: false };
      pictureJobs.set(key, job);
      // Its model fetched and built now, alongside the others'.
      const loaded: Promise<unknown> =
        item.kind === "prop" ? game.propLibrary.load(item.asset).then((m) => (job.model = m)) : item.kind === "piece" ? Promise.all([game.kitView.load(item.type), TrackView.whenBuilt(item.type)]) : Promise.resolve();
      loaded.then(
        () => {
          job.ready = true;
          if (pictureJobs.get(key) === job) schedulePictures();
        },
        // Not fetched: forgotten, so asking again (the shelf or ticket shown again) retries.
        () => {
          if (pictureJobs.get(key) === job) pictureJobs.delete(key);
        },
      );
    }
  }
  function schedulePictures(): void {
    if (!pictureFrame) pictureFrame = requestAnimationFrame(drawWantedPictures);
  }
  /** Draw the pictures ready, the board's first, as many as fit in this frame's budget (one at least). */
  function drawWantedPictures(): void {
    pictureFrame = 0;
    const start = performance.now();
    const ready = [...pictureJobs].filter(([, j]) => j.ready).sort(([, a], [, b]) => Number(b.board) - Number(a.board));
    let drawn = 0;
    for (const [key, job] of ready) {
      // (Read back without waiting for the graphics card: a picture's main-thread cost is drawing it. A few a frame,
      // so the card isn't handed a pile at once.)
      if (drawn > 0 && (drawn >= PICTURES_A_FRAME || performance.now() - start > PICTURE_BUDGET_MS)) break;
      pictureJobs.delete(key);
      drawn++;
      const shots = (studio ??= new ThumbnailStudio(game.renderer));
      const { item } = job;
      const came = (keys: string[]) => {
        for (const k of keys) pictureDrawn(k);
        if (keys.length > 0) saveThumbnailsSoon();
      };
      if (item.kind !== "prop") {
        void drawThumbnailsAsync([item], shots).then(came);
        continue;
      }
      // (A prop whose asset doesn't exist has no picture: its blank stays.)
      if (!job.model) continue;
      const subject = new Group();
      for (const part of job.model.parts) subject.add(new Mesh(part.geometry, part.material));
      subject.rotation.y = -0.6;
      void shots.shootAsync(subject).then((url) => {
        thumbnails.set(key, url);
        came([key]);
      });
    }
    // More ready than fitted: the rest next frame. (Those still loading schedule a frame when they're in.)
    if (drawn < ready.length) schedulePictures();
  }

  interaction = new Interaction(game, hud, () => editor, () => onChange());
  // (An open signal card says what the signal shows now, as its aspect changes.)
  game.onMarksChanged = () => interaction?.marksChanged();
  game.keysTaken = () => interaction.piecesTakeKeys;
  interaction.onArmed = (item, carried) => hud.setArmed(item ? trayKey(item) : null, carried);
  interaction.onPlaced = (snapped) => {
    hud.trayPlaced();
    audio.putdown(snapped);
    if (snapped) hud.haptic("snap");
  };
  interaction.onPickup = () => audio.pickup();
  interaction.onDrawGrow = () => audio.drawTick();
  interaction.onDrawLaid = (i) => {
    audio.lay(i);
    if (i === 0) hud.haptic("snap");
  };
  interaction.onDrawing = (on) => hud.setDrawing(on);
  interaction.onErasing = (on) => hud.setErasing(on);
  interaction.onRefused = () => {
    audio.refuse();
    hud.haptic("refuse");
  };
  interaction.onTurned = () => {
    audio.rotate();
    // (F or Ctrl, as well as the tray's Flip: its button lit as pieces will come out.)
    hud.setTrayOrientation(interaction.trayFlipped);
  };
  interaction.onDepart = () => audio.bell();
  interaction.onSwitched = () => scheduleSave();
  interaction.onCalledHome = () => scheduleSave();
  interaction.onLeverThrown = () => audio.switchClunk(0.7, 0);
  // Telegraph poles carry a signal box's reach (the Telegraph; Sandbox has every toy).
  interaction.telegraph = () => mode !== "game" || progress.learned.has("telegraph");
  interaction.signalStyles = () => signalStylesFor(mode === "game", progress.learned);
  // A routed train's throw in view: a soft clunk (rate-limited), and, once, how to pin a switch.
  game.onThrownInView = (pieceId) => {
    const p = game.layout.getPiece(pieceId);
    const at = p ? new Vector3(p.pose.x, p.y, p.pose.z).project(game.camera) : null;
    audio.softSwitchClunk(at ? Math.max(-1, Math.min(1, at.x)) * 0.6 : 0);
    interaction.hintPinHow();
  };
  // A halt held (Game mode): each town's reach shows as a ring on the ground, built once, shown and hidden after.
  const haltReach = new HaltReachView(game.scene, HALT_REACH);
  interaction.onHeld = (type) => {
    heldChains(type);
    const show = mode === "game" && type !== null && HALT_KITS.has(type) && !isSightStop(type) && type !== METRO_KIT;
    if (show === haltReach.showing) return;
    if (show) haltReach.show(game.landscape);
    else haltReach.hide();
    game.invalidate();
  };

  // ---- Sandbox's chain hints -------------------------------------------------------------------------------
  // What an industry makes and from what, where its goods come from and go (its card, with Show buttons, and chevrons
  // on the map while the card is open), rings round its suppliers (gold) and customers (green) while one is held, and a
  // train's card saying why it won't load somewhere. Sandbox only, switched off in ☰. Worked out when a card opens or
  // its piles change, or a piece is picked up or put down: never per frame or per pointer move.
  let chainHintsOn = loadChainHints();
  const chainHints = new ChainHintsView(game.scene);
  // A wonder's day: its opening scene, played once as its last stage is done (game/wonder-day.ts).
  const wonderDay = new WonderDay(game);
  const chainsShown = () => mode === "sandbox" && chainHintsOn;
  const placeOfDepot: PlaceOf = (d) => {
    const p = game.layout.getPiece(d.pieceId);
    if (!p) return null;
    // (The middle of its track: a yard's 216 mm straight, a station's.)
    return { x: p.pose.x + Math.cos(p.pose.heading) * 108, z: p.pose.z + Math.sin(p.pose.heading) * 108 };
  };
  const groundAt = (x: number, z: number): number => {
    const g = game.landscape.grid;
    const i = g.cellAtWorld(x, z);
    return i === -1 ? 0 : g.groundY(i);
  };
  const showChainHints = (lines: HintLine[], rings: HintRing[]) => {
    if (chainHints.show(lines, rings, groundAt)) game.invalidate();
  };
  const hideChainHints = () => {
    if (chainHints.hide()) game.invalidate();
  };
  /** The open card's chain (its block, and chevrons from its suppliers and to its customers on the map). */
  function showDepotChain(d: DepotState): void {
    const view = chainOf(d, game.economy.allDepots(), placeOfDepot);
    // (One placed short of what it works from, trees for a harvester or a farm field for a farm yard, works slowly or
    // not at all, as in Game mode, which won't let it be placed so: the card says so in Game mode's words.)
    const piece = game.layout.getPiece(d.pieceId);
    const site = piece && view.state !== null && ![...game.world.depots.values()].includes(d.pieceId) ? siteWhy(game.landscape, piece.type, piece.pose, undefined, plantedCells(game.landscape, game.world.props)) : null;
    hud.setDepotChain({ status: site ?? stateWords(view), tone: site ? "waiting" : view.state, rows: chainRows(view, (o) => placeName(game.world, o.id), (k) => GOODS_ICON[k]) });
    const at = placeOfDepot(d);
    const lines: HintLine[] = [];
    const rings: HintRing[] = [];
    if (at) {
      for (const [list, tone] of [[view.inputs, "in"], [view.outputs, "out"]] as const)
        for (const l of list) {
          const p = l.place && placeOfDepot(l.place);
          if (!p) continue;
          lines.push(tone === "in" ? { from: p, to: at, tone } : { from: at, to: p, tone });
          rings.push({ ...p, tone });
        }
    }
    showChainHints(lines, rings);
  }
  hud.onDepotCardClosed = () => hideChainHints();
  hud.onExplainerShown = (id) => step(`explainer:${id}`);
  /** An industry picked up (from the tray, or moved): rings round where its goods would come from and go. */
  let heldIndustry: { depots: number } | null = null;
  function heldChains(type: PieceTypeId | null): void {
    const role = type ? INDUSTRY_ROLE[type] : undefined;
    if (!chainsShown() || !role) {
      if (!type && heldIndustry && chainsShown()) {
        // Put down: once, the first time one is placed, say what to do next.
        const before = heldIndustry.depots;
        window.setTimeout(() => {
          if (game.economy.allDepots().length > before) chainTip("chains-placed", "Tap it to see what it needs and where that comes from. Join them by track, then run a train with the right wagons");
        }, 300);
      }
      heldIndustry = null;
      if (!hud.depotCardOpen) hideChainHints();
      return;
    }
    heldIndustry = { depots: game.economy.allDepots().length };
    const moving = interaction.openDepotId;
    const { from, to } = partnersOf(role, game.economy.allDepots(), (d) => game.economy.onMap(d), moving);
    const ring = (d: DepotState, tone: "in" | "out"): HintRing[] => {
      const p = placeOfDepot(d);
      return p ? [{ ...p, tone }] : [];
    };
    showChainHints([], [...from.flatMap((d) => ring(d, "in")), ...to.flatMap((d) => ring(d, "out"))]);
  }
  /** A first-time Sandbox tip (at most a few, each once on this device, none with the hints off). */
  function chainTip(id: string, text: string): void {
    if (!chainsShown() || hintSeen(id)) return;
    markHintSeen(id);
    hud.toast(text, false, 6500);
  }
  /** Frame a place named on the open card (its Show button); the card stays open. */
  function showPlace(depotId: number): void {
    const d = game.economy.depot(depotId);
    const p = d && placeOfDepot(d);
    const piece = d && game.layout.getPiece(d.pieceId);
    if (!p || !piece) return;
    if (game.following !== -1) interaction.toggleFollow();
    const distance = Math.min(frameDistance(260, game.camera.fov, game.camera.aspect), game.controls.maxDistance);
    game.director.glideTo(new Vector3(p.x, piece.y, p.z), distance, { duration: 0.7, inRoom: true });
  }
  function setChainHints(on: boolean): void {
    chainHintsOn = on;
    saveChainHints(on);
    hud.setChainHints(on);
    interaction.depotChain = chainsShown() ? showDepotChain : null;
    if (!chainsShown()) {
      hud.setDepotChain(null);
      hideChainHints();
    }
    interaction.redrawDepotCard();
    hud.toast(on ? "Chain hints on: cards and the map show where goods come from and go" : "Chain hints off");
  }

  // ---- adding land -----------------------------------------------------------------------------------------

  /** Choosing a plot to add, and the one chosen. */
  let expanding = false;
  let chosen: PlotCoord | null = null;

  function setExpanding(on: boolean): void {
    expanding = on;
    game.choosingLand = on;
    if (on) hud.chooseLandTool(null);
    chosen = null;
    landNote = null;
    if (!on) {
      game.landscapeView.showForSale([]);
      hud.setLandCard(null);
      game.invalidate();
      return;
    }
    hud.hideCards();
    interaction.clearSelection();
    game.landscapeView.showForSale(plotsForSale(game.landscape));
    addLandCard();
    // None of the plots for sale (their + badges) in the map's room, between the top bar and the card, once the card's
    // laid out: frame those nearest the view there (the furthest left out where they'd need the camera further than
    // it can see past the land's edge). Any already in the room: the view stays. (A phone upright once had every
    // badge under the top bar or the card.)
    const t = game.controls.target;
    const badges = plotsForSale(game.landscape)
      .map((q) => new Vector3((q.px + 0.5) * PLOT_WIDTH, 320, (q.pz + 0.5) * PLOT_DEPTH))
      .sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) - Math.hypot(b.x - t.x, b.z - t.z));
    if (badges.length > 0)
      requestAnimationFrame(() => {
        if (!expanding || badges.some((b) => inRoom([b], 36))) return;
        // (No further out than the look-at point may still reach the land's edge: further, it's held in from the edge
        // by about half the view (`farInset`), and a phone's narrow view kept every plot past the edge off screen.)
        const reach = (PLOT_DEPTH / 2 + FAR_EDGE_SLACK) / Math.tan((game.camera.fov * Math.PI) / 360);
        const now = game.camera.position.distanceTo(game.controls.target);
        // (Zoomed in close: pulled back to see the plots round about.)
        const far = Math.min(reach, game.controls.maxDistance);
        frameInRoom(badges, Math.min(Math.max(now, 0.8 * far), far), far, 0, undefined, 1);
      });
    game.invalidate();
  }

  /** The land card's line under the rest: what to tap, or why not (null: its own hint). */
  let landNote: string | null = null;
  const ADD_LAND_TEXT = "Tap a plot marked + to see what's on it.";

  /** The Add land card as things stand: the plot chosen, its price and the coins (src/ui/land-card.ts). */
  function landView(): LandView {
    const game_ = mode === "game";
    const view: LandView = { job: "add", coins: game_ ? progress.coins : null, note: landNote, plot: null, price: game_ ? plotPrice(game.landscape.grid.plots.length, hasBank(game.landscape)) : null, square: null, steps: [] };
    if (chosen) view.plot = landFacts(landForSale(game.landscape, chosen.px, chosen.pz));
    else view.note ??= ADD_LAND_TEXT;
    return view;
  }
  /** Show the Add land card afresh (a new note, or null for its own hint). */
  function addLandCard(note: string | null = null): void {
    landNote = note;
    hud.setLandCard(landView());
  }

  // ---- Landscaping (Game mode): the tray's Raise and Lower tools (Track tab), a step at a time, for coins ----------

  const canLandscape = () => mode === "game" && progress.learned.has(LANDSCAPING);
  /** The square chosen to raise or lower (−1: none yet). */
  let shapeAt = -1;
  /** Game mode's Raise or Lower in use (Sandbox's tools are free and act at once: `editSquare`). */
  const shaping = () => mode === "game" && (landTool === "raise" || landTool === "lower");

  /** The tool's card: a step's price from each level, or the square chosen (its level, price, steps to flat). */
  function shapeCard(note: string | null = null): void {
    const up = landTool === "raise";
    const bank = hasBank(game.landscape);
    const view: LandView = { job: up ? "raise" : "lower", coins: progress.coins, note, plot: null, price: null, square: null, steps: [1, 2, 3].map((h) => (up ? raisePrice(h, bank) : lowerPrice(h, bank))) };
    if (shapeAt !== -1) {
      const h = game.landscape.grid.height[shapeAt];
      let total = 0;
      for (let k = 1; k <= h; k++) total += lowerPrice(k, bank);
      view.square = { height: h, price: up ? raisePrice(h + 1, bank) : lowerPrice(h, bank), total };
    } else view.note ??= up ? "Tap a square on your land to raise it a step." : "Tap a hill square on your land to lower it a step.";
    hud.setLandCard(view);
  }

  /** Why square `i` can't go a step now, coins aside (null: it can). */
  const shapeRefusal = (i: number) =>
    landTool === "raise" ? raiseRefusal(game.landscape, interaction.landEditor(), i, Number.POSITIVE_INFINITY, hasBank(game.landscape)) : lowerRefusal(game.landscape, interaction.landEditor(), i, Number.POSITIVE_INFINITY, hasBank(game.landscape));

  /**
   * A tap with Raise or Lower: choose the square (its level and price on the card), or say why not. A second tap on the
   * square chosen pays, as the card's button does.
   */
  function chooseShape(x: number, y: number): void {
    const i = interaction.squareAt(x, y);
    if (i !== -1 && i === shapeAt) {
      shapeChosen();
      return;
    }
    shapeAt = -1;
    if (i === -1) {
      interaction.showSquare(-1);
      shapeCard("That's not your land. Tap a square on it.");
      return;
    }
    interaction.showSquare(i);
    // (Coins short: still chosen, its price shown against the coins, the button greyed.)
    const why = shapeRefusal(i);
    if (why) {
      shapeCard(why);
      audio.refuse();
      hud.haptic("refuse");
    } else {
      shapeAt = i;
      shapeCard();
      audio.tap();
    }
    game.invalidate();
  }

  /** Raise it / Lower it: pay, the square a step up or down, its plot redrawn (not undoable: the coins are spent). */
  function shapeChosen(): void {
    const i = shapeAt;
    if (i === -1 || !shaping()) return;
    const up = landTool === "raise";
    const editor = interaction.landEditor();
    const bank = hasBank(game.landscape);
    const why = up ? raiseRefusal(game.landscape, editor, i, progress.coins, bank) : lowerRefusal(game.landscape, editor, i, progress.coins, bank);
    if (why) {
      shapeCard(why);
      audio.refuse();
      return;
    }
    const h0 = game.landscape.grid.height[i];
    const price = up ? raisePrice(h0 + 1, bank) : lowerPrice(h0, bank);
    if (editor.apply(i, up ? 1 : -1)) return;
    progress.coins -= price;
    hud.setCoins(progress.coins);
    const t0 = performance.now();
    game.editLand([plotSlotOf(i)]);
    console.info(`Woodrail: land ${up ? "raised" : "lowered"}, redrawn in ${Math.round(performance.now() - t0)} ms`);
    audio.putdown(true);
    // (Still able to go another step: kept chosen, for the next; else why not, as a tap there would say.)
    const next = shapeRefusal(i);
    shapeAt = next === null ? i : -1;
    const h = game.landscape.grid.height[i];
    const done = up ? `Raised a step, for ${price} coins.` : h > 0 ? `Lowered a step, for ${price} coins.` : "Lowered: it's flat now.";
    shapeCard(next === null ? done : `${done} ${h === 0 && !up ? "Tap another hill square." : `${next}.`}`);
    interaction.showSquare(i);
    scheduleSave();
  }

  /** The plot whose + badge is drawn at this screen point (they float above the ground), if any. */
  function badgeAt(x: number, y: number, plots: readonly PlotCoord[]): PlotCoord | null {
    const r = game.canvas.getBoundingClientRect();
    const v = new Vector3();
    let best: PlotCoord | null = null;
    let bestD = 36;
    for (const p of plots) {
      v.set((p.px + 0.5) * PLOT_WIDTH, 320, (p.pz + 0.5) * PLOT_DEPTH).project(game.camera);
      if (v.z > 1) continue;
      const d = Math.hypot(r.left + ((v.x + 1) / 2) * r.width - x, r.top + ((1 - v.y) / 2) * r.height - y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // Land editing (the Land tab): a tool chosen, and taps on the land use it.
  let landTool: LandTool | null = null;
  function setLandTool(tool: LandTool | null): void {
    const was = shaping();
    landTool = tool;
    if (tool && expanding) setExpanding(false);
    shapeAt = -1;
    interaction.landCursor = tool === "raise" ? "#7ddc58" : tool === "lower" ? "#ffd27a" : null;
    interaction.landMove = tool === "move";
    if (tool !== "raise" && tool !== "lower") interaction.showSquare(-1);
    if (tool !== "move") {
      interaction.clearSelection();
      hud.hideCards();
    }
    // Game mode's Raise and Lower: their card, with the prices (put away: the card goes with them).
    if (shaping()) shapeCard();
    else if (was && !expanding) hud.setLandCard(null);
  }

  /** Raise or lower the square at a screen point a block (one undo step), or say why not. */
  function editSquare(x: number, y: number): void {
    const i = interaction.squareAt(x, y);
    if (i === -1 || (landTool !== "raise" && landTool !== "lower")) return;
    const step = landTool === "raise" ? 1 : -1;
    const g = game.landscape.grid;
    const before = g.height[i];
    const why = interaction.landEditor().apply(i, step);
    if (why) {
      hud.toast(LAND_MESSAGES[why]);
      audio.refuse();
      hud.haptic("refuse");
      return;
    }
    const slots = [plotSlotOf(i)];
    const t0 = performance.now();
    game.editLand(slots);
    console.info(`Woodrail: land edit redrawn in ${Math.round(performance.now() - t0)} ms`);
    editor.recordLand({ do: () => setHeights(game.landscape, new Map([[i, before + step]])), undo: () => setHeights(game.landscape, new Map([[i, before]])), slots: () => slots });
    audio.putdown(true);
    interaction.showSquare(i);
  }

  interaction.onFloorTap = (ground, x, y) => {
    if (landTool === "move") {
      interaction.selectSceneryAt(x, y);
      return true;
    }
    if (shaping()) {
      chooseShape(x, y);
      return true;
    }
    if (landTool) {
      editSquare(x, y);
      return true;
    }
    if (!expanding) {
      // An old industry's ruin (seen from too far to take hold of its stub): its card.
      const ruin = interaction.ruinAtScreen(x, y);
      if (ruin === -1) return false;
      openRuin(ruin);
      return true;
    }
    const forSale = plotsForSale(game.landscape);
    const p = badgeAt(x, y, forSale) ?? { px: Math.floor(ground.x / PLOT_WIDTH), pz: Math.floor(ground.z / PLOT_DEPTH) };
    if (!forSale.some((q) => q.px === p.px && q.pz === p.pz)) {
      chosen = null;
      game.landscapeView.showForSale(forSale);
      addLandCard(game.landscape.grid.hasPlot(p.px, p.pz) ? "That's your land already. Tap a plot marked +." : "Only plots beside your land can be added.");
      game.invalidate();
      return true;
    }
    chosen = p;
    // (Not drawn yet, so soon after a load: it's made next, ahead of the rest of the land around.)
    game.wantAround(p);
    game.landscapeView.showForSale(forSale, chosen);
    // The whole plot framed above the card (once it has grown with what's on the plot), its edges and its badge in the
    // room, as near as shows it all: what you're buying. (QA: framing the badge alone left a phone looking at empty sea,
    // the plot's harbour and river off screen.)
    requestAnimationFrame(() => {
      if (chosen !== p) return;
      const pts = plotFrame(p);
      // Turned to the nearest quarter (at most 45°), looking along the plot's edges: it reads as the plot it is, and
      // fits nearer (QA: seen across its corner on a phone it took 11 m out, where the land around is drawn bare).
      const theta = new Spherical().setFromVector3(game.camera.position.clone().sub(game.controls.target)).theta;
      frameInRoom(pts, 0, game.controls.maxDistance, pts.length, Math.round(theta / (Math.PI / 2)) * (Math.PI / 2));
    });
    addLandCard();
    game.invalidate();
    return true;
  };

  // ---- old industries' ruins (map sites) -------------------------------------------------------------------------

  /** The ruin whose card is open (site id), or −1. */
  let ruinShown = -1;

  /** Open an old industry's card: what's around it, what opens it, and Clear the ruin. */
  function openRuin(siteId: number): void {
    const site = game.landscape.sites?.[siteId];
    // (Sandbox has no ruins: none is ever made there.)
    if (!site || site.cleared || mode !== "game") return;
    interaction.clearSelection();
    ruinShown = siteId;
    hud.showRuinCard({ ...ruinCard(game.landscape, site, mode, (id) => progress.learned.has(id), workshopStock(game.world)), reach: canReach(siteId) ? null : RUIN_NO_WAY });
    audio.tap();
  }
  interaction.onRuinTap = openRuin;
  // A halt's town chosen on its card: it's named afresh, so its board is painted again (lines, markers and toasts read
  // the name as they're drawn: `placeName`).
  interaction.onHaltRenamed = () => game.syncHaltBoards();
  // Game mode's yard machines: a placed machine's card says the yard and goods it speeds, or why none.
  interaction.pieceNote = (id) => (mode === "game" ? machineNote(game.world, id) : null);

  /**
   * Can track be laid to this ruin from the line (`trackCanReach`: a flood fill of the land)? Worked out as its card
   * opens, and again only when the land or the pieces have changed since.
   */
  let reachShown = { key: "", yes: true };
  function canReach(siteId: number): boolean {
    const key = `${siteId}:${game.landscape.grid.revision}:${game.layout.piecesVersion}`;
    if (key !== reachShown.key) reachShown = { key, yes: trackCanReach(game.world, siteId) };
    return reachShown.yes;
  }

  /** Can this ruin (a site of the map shown) be restored now (its card offers Restore)? Kept till a blueprint is learned. */
  const restorable = new WeakMap<object, { learned: number; yes: boolean }>();
  // Track held over a ruin: which, and what a tap on it offers ("An old farm is in the way: tap it to restore or
  // clear it"). Only while a piece is refused for a ruin; a few dozen squares looked at.
  interaction.ruinMessage = (type, flipped, pose) => {
    const c = poseCentre(type, flipped, pose);
    const site = game.landscape.sites?.[ruinNear(game.landscape, c.x, c.z)];
    if (!site || site.cleared) return null;
    let r = restorable.get(site);
    if (r?.learned !== progress.learned.size) {
      r = { learned: progress.learned.size, yes: mode === "game" && ruinCard(game.landscape, site, mode, (id) => progress.learned.has(id)).restore !== null };
      restorable.set(site, r);
    }
    return ruinInWay(site, r.yes);
  };

  /** "Clear the ruin": a few coins (Game mode) take it and its stub away, for track or an industry of your own. */
  function clearShownRuin(): void {
    if (ruinShown === -1) return;
    const t0 = performance.now();
    // (One undo step, as Restore is: undone, the ruin and its stub come back and the coins are given back.)
    const done = clearRuinEdit(game.world, editor, ruinShown, {
      pay: mode === "game" ? clearPayment(progress) : undefined,
      changed: () => {
        game.syncRuins();
        if (mode === "game") hud.setCoins(progress.coins);
      },
    });
    if ("why" in done) {
      hud.toast(done.why);
      audio.refuse();
      return;
    }
    ruinShown = -1;
    hud.hideCards();
    console.info(`Woodrail: ruin cleared in ${Math.round(performance.now() - t0)} ms`);
    hud.toast("Cleared");
    audio.putdown(true);
  }

  /**
   * How a restore is paid for and redrawn: Game mode's price (planks from the workshop's yard, coins from hand, as a new
   * industry's are), nothing in Sandbox; the ruins redrawn, and the coins, as it's done, undone or redone.
   */
  function restoreOptions(role: Parameters<typeof gamePayment>[2]): RestoreOptions {
    return {
      pay: mode === "game" ? gamePayment(game.world, progress, role) : undefined,
      footprint: game.propLibrary.footprint,
      changed: () => {
        game.syncRuins();
        if (mode !== "game") return;
        hud.setCoins(progress.coins);
        showWorkshop(true);
      },
    };
  }

  /** "Restore": the ruin's stub becomes its industry, in place (one undoable edit), for about half a new one's price. */
  function restoreShownRuin(): void {
    const site = ruinShown === -1 ? undefined : game.landscape.sites?.[ruinShown];
    if (!site) return;
    const t0 = performance.now();
    const done = restoreRuin(game.world, editor, site.id, restoreOptions(site.role));
    if ("why" in done) {
      hud.toast(done.why, false, 3200);
      audio.refuse();
      return;
    }
    const ms = performance.now() - t0;
    ruinShown = -1;
    hud.hideCards();
    console.info(`Woodrail: ruin restored in ${ms.toFixed(1)} ms (ruins tile rebuilt in ${game.ruinsView.lastBuildMs.toFixed(1)} ms)`);
    // What it makes, what to do next and where its goods go (from the recipes), once; a tap frames it.
    const at = game.layout.getPiece(done.pieceId)?.pose;
    // (Naming only the industries the player knows: learned, or one on the map.)
    const said = restoredText(site.role, (r) => knowsRole(r, progress.learned, (role) => game.economy.allDepots().some((d) => d.role === role)));
    hud.toast(said, true, 6000, at ? () => showSpot(yardMiddle(at)) : undefined);
    audio.putdown(true);
    if (mode === "game") {
      hud.refreshTrayBadges();
      scheduleSave();
    }
  }

  /**
   * A blueprint just learned opens old industries' ruins (Farming, an old farm): the one nearest the player's line is
   * named, in a toast that frames it when tapped ("Old farm by Larkfield can be restored").
   */
  function ruinOpened(tech: string): void {
    const sites = (game.landscape.sites ?? []).filter((s) => !s.cleared && siteBlueprint(s.role)?.id === tech);
    if (sites.length === 0) return;
    const fixed = new Set([...game.stations.values(), ...game.depots.values(), ...game.ruins.values()]);
    const line = [...game.layout.pieceIds()].filter((id) => !fixed.has(id)).map((id) => game.layout.getPiece(id)!.pose);
    const site = nearestRuin(game.landscape, sites[0].role, line.length > 0 ? line : game.landscape.towns.map((t) => t.station));
    if (!site) return;
    const place = { x: site.centre.x, z: site.centre.z };
    const text = `${ruinName(game.landscape, site)} can be restored`;
    journal.add({ kind: "event", text, place });
    goalsPanel.newsChanged();
    hud.toast(text, true, 4200, () => showRuin(site.id));
  }

  /** Frame a spot and ring it (a tapped toast: an old industry just restored). */
  function showSpot(at: { x: number; z: number }): void {
    flyTo({ x: at.x, z: at.z });
    const i = game.landscape.grid.cellAtWorld(at.x, at.z);
    const marks = goalMarks(game.scene, [{ x: at.x, y: i < 0 ? 0 : game.landscape.grid.groundY(i), z: at.z }]);
    if (marks) game.flourishes.add(marks);
    game.invalidate();
  }

  /** Frame a ruin and ring it (a tapped toast: "Old farm by Larkfield can be restored"). */
  function showRuin(siteId: number): void {
    const site = game.landscape.sites?.[siteId];
    if (!site || site.cleared) return;
    flyTo({ x: site.centre.x, z: site.centre.z });
    const i = game.landscape.grid.cellAtWorld(site.centre.x, site.centre.z);
    const marks = goalMarks(game.scene, [{ x: site.centre.x, y: i < 0 ? 0 : game.landscape.grid.groundY(i), z: site.centre.z }]);
    if (marks) game.flourishes.add(marks);
    game.invalidate();
  }

  function buyLand(): void {
    if (!chosen) return;
    // Game mode: land costs coins.
    const price = plotPrice(game.landscape.grid.plots.length, hasBank(game.landscape));
    if (mode === "game") {
      if (progress.coins < price) {
        hud.toast(`That land costs ${price} coins: you have ${progress.coins}. Towns pay for deliveries`, false, 3600);
        return;
      }
      progress.coins -= price;
      hud.setCoins(progress.coins);
    }
    const bought = game.unlockPlot(chosen.px, chosen.pz);
    if (!bought) return;
    const names = bought.towns.map((id) => game.landscape.towns[id].name);
    if (names.length > 0) {
      const stations = bought.towns.map((id) => game.landscape.towns[id].station);
      milestone({ kind: "milestone", text: `Welcome to ${names.join(" and ")}!`, place: placeOf(stations) });
    } else hud.toast("New land added");
    audio.chime();
    chosen = null;
    game.landscapeView.showForSale(plotsForSale(game.landscape));
    addLandCard();
    updateConnections(false);
    scheduleSave();
  }

  function setWorld(world: GameWorld): void {
    // (A drawn line lifted just before, waiting a frame to go down: down on the map it was drawn on.)
    interaction?.flushDraw();
    setExpanding(false);
    // (A grand site still being placed was the old map's: gone with it, never paid for.)
    grand?.clearSiting();
    game.setWorld(world);
    water?.reset();
    // (A History sheet was the old map's train's or boat's.)
    historySheet.now?.close();
    shownDelivered = new Map();
    announced = new Set();
    updateConnections(false);
    game.follow(-1);
    editor = makeEditor();
    interaction.clearSelection();
    interaction.guideHeld(null);
    hud.hideCards();
    onChange();
  }

  /** Pairs already celebrated on this map: lifting and replacing a piece mustn't re-announce them. */
  let announced = new Set<string>();
  let timberHinted = false;
  function updateConnections(announce: boolean): void {
    const pairs = connectedPairs(game.layout, game.stations);
    game.landscapeView.setConnected(new Set<number>(pairs.flat()));
    const name = (id: number) => game.landscape.towns.find((t) => t.id === id)?.name ?? "?";
    const fresh = pairs.filter(([a, b]) => !announced.has(`${a}-${b}`));
    for (const [a, b] of fresh) announced.add(`${a}-${b}`);
    if (!announce || fresh.length === 0) return;
    const station = (id: number) => game.landscape.towns.find((t) => t.id === id)?.station;
    const ends = fresh[0].map(station).filter((p) => !!p);
    milestone({ kind: "milestone", text: fresh.map(([a, b]) => `${name(a)} ↔ ${name(b)}`).join(", ") + " connected!", place: ends.length > 0 ? placeOf(ends) : undefined });
    audio.chime();
    // After the first connection, point at the next thing to try (once, and only if there's no timber train yet). Game
    // mode's goals do this there.
    if (!timberHinted && mode === "sandbox" && game.landscape.depots.length > 0) {
      timberHinted = true;
      window.setTimeout(() => {
        let hasTimber = false;
        for (const t of game.sim.trains()) if (t.cars.some((c) => c.kind === "timber")) hasTimber = true;
        if (!hasTimber) hud.toast("Try a flatbed train: forest logs → sawmill → planks for the towns", false, 6000);
      }, 3500);
    }
    game.flourishes.add(game.landscapeView.flash(fresh.flat()));
  }

  function onChange(): void {
    // (The starter map's lumber yard or sawmill, moved: its record follows it, for roads, markers and goals.)
    syncMapDepots(game.world);
    // Track laid to a secret finds it: its halt is laid, a stop from now on (src/game/secrets.ts).
    secrets?.trackChanged();
    game.trackChanged();
    industriesChanged();
    // Game mode: squares of town newly dug under (a metro's tunnels) are paid for now they're down (checked first:
    // `digWhy`, in the site rule).
    if (mode === "game") {
      const paid = settleDigging(progress, squaresDugUnder(game.world));
      if (paid > 0) {
        hud.setCoins(progress.coins);
        hud.toast(`Dug under the town: ${paid}🪙`, false, 2200);
      }
    }
    updateConnections(true);
    checkGoals(true);
    hud.setHistory(editor.canUndo, editor.canRedo);
    scheduleSave();
  }

  /** Railway snapshots for a player who shares them (stats/snapshots.ts): Game mode, once they're two goals in. */
  const snapshots = new Snapshots({
    stats,
    storage: (() => {
      try {
        return localStorage;
      } catch {
        return null;
      }
    })(),
    mapText: async () => {
      if (mode !== "game" || !playing) return null;
      save();
      return mapText("game");
    },
    // (Not keepalive: a map can be past its 64 KB. text/plain keeps it a simple request, no preflight. Counted only
    // when the Worker took it: one its per-IP limit turned away doesn't use up the day.)
    send: (to, body) =>
      fetch(to, { method: "POST", body, headers: { "Content-Type": "text/plain" } }).then(
        (r) => r.ok,
        () => false,
      ),
    now: () => Date.now(),
    later: (fn, ms) => setTimeout(fn, ms),
  });
  const goalDone = (id: string) => goals.isDone(id);
  /** Game mode's progress as last saved (null: not yet, in this mode's railway), to tell when it's changed. */
  let progressSig: string | null = null;

  /**
   * Save soon after a change. `kind`: the player's edit (`layout`), or the game's progress (deliveries, research,
   * boats, growth): what the cloud sends, and which wins a conflict (`CloudSync`). The 5 s save of the clock and the
   * trains rolling on isn't an edit.
   */
  function scheduleSave(kind: EditKind = "layout"): void {
    // (The first time the player builds, cloud saves come on by themselves, unless they turned them off: an edit of
    // theirs, one they could undo. A new map, the game's own deliveries and growth, aren't.)
    // Said once, with the code: it's the way back to the railway, and where the browser may forget it, the only way.
    if (kind === "layout" && editor.canUndo && cloud?.autoOn() && cloud.code) {
      const said = `Your railway now saves online. Your code: ${showCode(cloud.code)}. ${cloudWhere.mayForget ? keepCodeText(cloudWhere) : "It's in ☰ Cloud save."}`;
      hud.toast(said, false, cloudWhere.mayForget ? 15000 : 8000, () => openCloudCard?.());
    }
    cloud?.edited(mode, kind);
    autosaveGate.touch();
    if (kind === "layout" && mode === "game") {
      snapshots.edited(goalDone, () => goals.doneCount);
      if (performance.now() - pictureAt > PICTURE_EVERY_MS) void takePicture(false);
    }
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(save, 600);
  }

  /** Another game is being opened or made (Your games): nothing's saved meanwhile, its keys are being written. */
  let switching = false;
  /** Whether the 5 s autosave has anything to write (paused or idle: nothing, `AutosaveGate`). */
  const autosaveGate = new AutosaveGate();
  const autosaveNow = (progressText = mode === "game" ? JSON.stringify(progress.toJSON()) : "") =>
    autosaveKey({ mode, slot: slots.openId, ticks: game.sim.ticks, clock: game.simSeconds, paused: game.paused, revision: game.layout.revision, progress: progressText });
  /** When Your games' goals and coins for the open game were last noted (`save`). */
  let factsAt = -Infinity;
  const FACTS_EVERY_MS = 30_000;
  /** When the open game's picture was last asked for (after a layout edit: at most this often). */
  let pictureAt = -Infinity;
  const PICTURE_EVERY_MS = 120_000;
  /** A game just made (`newGameBeside`), named after its map once that's made. */
  let namePending: string | null = null;

  /**
   * Your games' picture of the open game: a small copy of the next frame drawn (`draw`: one drawn for it now; else the
   * next one drawn anyway, which costs nothing while nothing moves). At most a moment's wait.
   */
  async function takePicture(draw: boolean): Promise<void> {
    const id = slots.openId;
    if (!id || mode !== "game") return;
    pictureAt = performance.now();
    const shot = game.grabSmall(192, 108, draw);
    const c = draw ? await Promise.race([shot, sleep(500).then(() => null)]) : await shot;
    const url = c ? smallPicture(c, PICTURE_MAX_CHARS) : null;
    if (url && slots.openId === id) slots.setPicture(id, url);
  }

  /** The name a new game takes: its map's ("Starter map", or its code). */
  function nameNewGame(): void {
    if (namePending === null || namePending !== slots.openId) return;
    slots.rename(namePending, nameOfLand(game.landscape));
    namePending = null;
    // (Its own picture with its first edit.)
    pictureAt = -Infinity;
  }

  /** The menu's "Copy map for a bug report": saved first, then the mode's save as text on the clipboard. */
  async function copyMap(): Promise<void> {
    save();
    try {
      await navigator.clipboard.writeText(await mapText(mode));
      hud.toast("Copied — paste it to us");
    } catch {
      hud.toast("Couldn't copy the map here");
    }
  }

  /** Save the railway under its mode (not while the title screen shows it turning behind: nothing is being played). */
  function save(): void {
    // (Not while another game is being opened or made: its keys are being written.)
    if (!playing || switching) return;
    // (A drawn line lifted just before, waiting a frame to go down: down first, and saved with the rest.)
    interaction.flushDraw();
    const session = { clock: game.simSeconds, paused: game.paused, journal: journal.toJSON() };
    let progressText = "";
    if (mode !== "game") {
      saveToStorage(game.world, mode);
      saveSession(mode, session);
    } else {
      // (The railway, its session tagged with the open game, and its progress: `autosaveGame`.)
      const data = progress.toJSON();
      autosaveGame(game.world, slots, { ...session, situations: situations.toJSON() }, data, saveSafety);
      // (Your games' goals and coins for it: now and then.)
      if (performance.now() - factsAt > FACTS_EVERY_MS) {
        factsAt = performance.now();
        slots.noteOpen();
      }
      // Progress the game made on its own (a delivery's coins, research studied, the first flour): an edit, of the
      // progress kind, though nothing called for a save (QA: delivery coins never went up).
      const sig = JSON.stringify(data);
      if (progressSig !== null && sig !== progressSig) cloud?.edited("game", "progress");
      progressSig = sig;
      progressText = sig;
    }
    // (Written, unless a kept copy is being made first: then the next autosave writes.)
    if (!saveSafety.pending) autosaveGate.saved(autosaveNow(progressText), game.sim);
  }

  /** The railway's date in the top bar (Game mode), from the game's clock: shown as it turns (asked about once a second). */
  function showDate(): void {
    hud.setDate(mode === "game" ? dateText(game.simSeconds) : null);
  }

  /**
   * The world just loaded is the mode's saved one (`fromSave`): its clock, pause and Journal back as they were saved
   * with it; else (a fresh map) they start afresh, the pause as it was.
   */
  function restoreSession(m: GameMode, fromSave: boolean): void {
    const s = fromSave ? loadSession(m) : null;
    game.simSeconds = s?.clock ?? 0;
    // A loaded clock is another session's time, not study done here (nor making, nor sailing).
    studyClock.at = null;
    craftClock.at = null;
    harbourClock.at = null;
    showDate();
    if (s) journal.restore(s.journal);
    else journal.clear();
    // This game's situation tips; an older session without them carries the device's "told once" for the follow tip.
    situations = new SituationTracker(s?.situations ?? null);
    if (s && !s.situations && oldFollowTold()) situations.markDone("jam-follow");
    if (s && !s.situations && oldToldOnce("woodrail.loopTip")) situations.markDone("jam-loop");
    // A v12 Game save's offers: drawn again as cards on its own map.
    if (m === "game" && fromSave && redrawOldOffers(progress, game.world, Math.random)) saveProgress(progress.toJSON());
    if (s) {
      game.paused = s.paused;
      pausedBeforeTitle = s.paused;
      hud.setPaused(s.paused);
    }
    goalsPanel.newsChanged();
  }
  /** The device-wide "told once" of the follow toast before situation tips (`woodrail.followTip`). */
  /** A device-wide "told once" flag from before situation tips. */
  function oldToldOnce(key: string): boolean {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  }
  function oldFollowTold(): boolean {
    try {
      return localStorage.getItem("woodrail.followTip") === "1";
    } catch {
      return false;
    }
  }
  /** False while the title is up. */
  let playing = false;
  /** When this stretch of play began (in view, a mode open), for the stats' "end" (ms), or null: not playing. */
  let stretchFrom: number | null = null;
  /** A stretch of play over (left for the title, or the page hidden): how long it was, in the stats. */
  function endStretch(): void {
    if (stretchFrom === null) return;
    const ms = performance.now() - stretchFrom;
    const minutes = Math.round(ms / 6000) / 10;
    stretchFrom = null;
    // (Your games: the time played, and when.)
    if (mode === "game") slots.noteOpen({ addMs: ms, played: Date.now() });
    if (minutes > 0) stats.record(mode === "game" ? { e: "end", mode, minutes, goals: goals.doneCount } : { e: "end", mode, minutes });
  }
  /** Asked once (see `askStats`): in Game mode once the first goods are delivered; in Sandbox after a while of play. */
  let statsAskTimer = 0;

  // Save train positions periodically and when the page is hidden; paused or idle, only when something changed
  // (`AutosaveGate`: the sim ran, the track or the pause changed, a save was asked for, or the player clicked or typed).
  setInterval(() => {
    // (Only while playing, as `save` itself: the key reads Game mode's progress, set up after this.)
    if (playing && !switching && autosaveGate.due(autosaveNow(), game.sim)) save();
  }, 5000);
  for (const type of ["click", "keydown", "change"]) window.addEventListener(type, () => autosaveGate.touch(), { capture: true, passive: true });
  // Hidden, or leaving the page (closed, reloaded: some browsers report only one of the two, Chrome both): saved
  // once on the way out, and again only after the page has been back in view.
  let savedOnLeaving = false;
  const saveOnLeaving = () => {
    if (savedOnLeaving) return;
    savedOnLeaving = true;
    save();
    void cloud?.flush(true);
    endStretch();
    stats.flush(true);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveOnLeaving();
    else {
      savedOnLeaving = false;
      if (playing) stretchFrom = performance.now();
    }
  });
  addEventListener("pagehide", saveOnLeaving);
  // Back (a page kept by the browser, shown again: pagehide ended its stretch of play): a new stretch, as when it's
  // shown again after hiding. (Only on visibilitychange before: play after a pagehide and pageshow wasn't counted, and
  // e2e:stats' last plain count hung on whether the browser also sent a visibilitychange, 2026-11-27 CI.)
  addEventListener("pageshow", () => {
    savedOnLeaving = false;
    if (playing && stretchFrom === null) stretchFrom = performance.now();
  });
  // Back online: what's waiting goes up.
  addEventListener("online", () => void cloud?.flush());

  // The drawing lost (WebGL context: on a phone, most often short of memory): saved at once, lean from the next load
  // (render/quality.ts), and if it isn't back in a moment, a card to reload (the railway kept).
  const lostCard = new ContextLostCard(() => {
    if (playing) {
      saveOnLeaving();
      reloadInto(mode);
    } else location.reload();
  });
  setCrashDrawing(() => ({ pixelRatio: game.renderer.getPixelRatio(), quality: `${game.quality.tier}${game.quality.leanest ? "-leanest" : game.quality.lean ? "-lean" : ""}` }));
  game.onContextLost = () => {
    crashes?.report("context-lost", { message: "WebGL context lost" });
    noteContextLost(game.quality.lean);
    save();
    lostCard.lost(game.restoreInPlace);
  };
  // (A scene that can't be uploaded again keeps the card: only a reload brings it back.)
  game.onContextRestored = () => {
    if (game.restoreInPlace) lostCard.restored();
  };

  /**
   * The title's "Load with a code" (a build with a cloud): the cloud card's code entry over the title, Cancel back to
   * it. Loaded, the game starts on that railway (Game's, else Sandbox's).
   */
  let titleCloud: CloudCard | null = null;
  /** Open the ☰ Cloud save card (once it's made, in play). */
  let openCloudCard: (() => void) | null = null;
  const loadCloud = cloud
    ? (() => {
        const cloudSync = cloud;
        return () => {
          titleCloud ??= new CloudCard(title.root, cloudSync, {
            mode: () => "game",
            reload: () => reloadInto(hasSave("game") ? "game" : "sandbox"),
            toast: (m) => hud.toast(m),
            where: cloudWhere,
          });
          title.root.classList.add("cloud-open");
          titleCloud.showEntry(() => title.root.classList.remove("cloud-open"));
        };
      })()
    : undefined;
  const newGameSheet = new NewGameSheet(document.body);
  /**
   * The new-game screen for a new map in `next` mode: its seed (`newMapSeed`: the starter map's for a first game), the
   * dice's fresh ones, and what Start does with the choices and the seed.
   */
  function askNewMap(next: GameMode, warn: string | undefined, start: (c: NewGameChoices, seed: number) => void): void {
    newGameSheet.open({ mode: next, seed: newMapSeed(next === "game"), roll: () => newMapSeed(false), warn, start });
  }
  // The title's New game and New map ask what the map's to be like first (the new-game screen), then make it.
  // (Game's New game makes a game beside the others, Continue opens the one last played: Your games.)
  const title = new TitleScreen(
    document.body,
    {
      play: (next, fresh) => (fresh ? askNewMap(next, undefined, (c, seed) => (next === "game" ? void newGameBeside(c, seed) : play(next, true, c, seed))) : next === "game" ? continueGame() : play(next, false)),
      loadCloud,
      continueCloud: cloud ? continueCloud : undefined,
      games: () => openGames(),
    },
    { thumbnails, cloudNote: cloud && cloudWhere.mayForget ? "Been here before? On iPhone and iPad, itch.io forgets your railway when you leave: load it again with your code." : undefined },
  );
  /** The title's cards as storage has them now (Continue for a mode with a save, Your games while there's a game). */
  function showTitleCards(): void {
    const games = slots.list().length;
    title.show({ sandbox: hasSave("sandbox"), game: hasSave("game") || games > 0 }, { sandbox: hasOlderSave("sandbox"), game: hasOlderSave("game") }, games);
  }

  // Save safety's say goes to the toasts now; the game loaded cleanly at start: its backup, off the start-up path.
  setSayToPlayer((text) => hud.toast(text, false, 12000));
  if (bootState.backupAtLoad) {
    const take = bootState.backupAtLoad;
    bootState.backupAtLoad = null;
    setTimeout(() => void take().catch((e: unknown) => console.warn("Woodrail: the game's backup wasn't taken", e)), BACKUP_AFTER_MS);
  }

  /** Your games: every Game-mode game kept on the device. */
  const gamesSheet = new GamesSheet(document.body, {
    list: () => slots.list(),
    picture: (id) => slots.picture(id),
    playing: () => (playing && mode === "game" ? slots.openId : null),
    open: (id) => openGame(id),
    rename: (id, name) => slots.rename(id, name),
    copy: async (id) => {
      // (The open game as it is now.)
      if (playing && mode === "game" && id === slots.openId) save();
      const r = await slots.copy(id);
      return r.ok ? undefined : r.error;
    },
    remove: (id) => {
      slots.remove(id);
      saveSafety.backups.removeGame(id);
      if (title.shown) showTitleCards();
    },
    addFromText: async (text) => {
      const copy = await readMapText(text);
      if (!copy) return { ok: false, say: "That isn't a copied map: paste the whole text, from woodrail-map:1: to its end." };
      if (copy.mode !== "game") return { ok: false, say: "That's a Sandbox map: only Game maps can be added to Your games." };
      const raw = copy.keys[GAME_SLOT_KEYS.save];
      let loads: string | null = "it has no railway";
      if (raw !== undefined)
        try {
          const r = deserializeWorld(JSON.parse(raw), { sandbox: false });
          loads = r.ok ? null : r.error;
        } catch {
          loads = "it isn't valid";
        }
      if (loads !== null) return { ok: false, say: `This version of the game can't open that map (${loads}).` };
      const r = await slots.add(copy.keys);
      if (!r.ok) return { ok: false, say: r.error };
      if (title.shown) showTitleCards();
      return { ok: true, say: `Added “${r.value.name}”. Open it to play.` };
    },
    closed: () => {
      if (playing) game.paused = gamesPaused;
      hud.setPaused(game.paused);
    },
    earlier: (id) => saveSafety.backups.list(id),
    restoreAsGame: async (id, n) => {
      const keys = await saveSafety.backups.read(id, n);
      if (!keys) return { ok: false, say: "That copy couldn't be read back." };
      const at = saveSafety.backups.list(id).find((b) => b.n === n)?.at ?? Date.now();
      const d = new Date(at);
      const r = await slots.add(keys, `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
      if (!r.ok) return { ok: false, say: r.error };
      if (title.shown) showTitleCards();
      return { ok: true, say: `Added “${r.value.name}”. Open it to play.` };
    },
    restoreOver: (id, n) => restoreOver(id, n),
  });

  /**
   * Your games' Replace on an earlier version: the game as it is now kept as a `replaced` copy first (read back: with
   * no room for it, nothing's replaced), then its keys written (the open game's page starting again on them).
   */
  async function restoreOver(id: string, n: number): Promise<{ ok: boolean; say: string }> {
    const keys = await saveSafety.backups.read(id, n);
    if (!keys) return { ok: false, say: "That copy couldn't be read back." };
    const isOpen = id === slots.openId;
    if (isOpen && playing && mode === "game") save();
    const now = await slots.keysOf(id);
    if (now && !(await saveSafety.backups.take(id, now, "replaced"))) return { ok: false, say: "No room to keep the game as it is now, so nothing was replaced: delete a game first." };
    if (isOpen) {
      await flushCloud();
      switching = true;
    }
    const r = await slots.replace(id, keys);
    if (!r.ok) {
      switching = false;
      return { ok: false, say: r.error };
    }
    if (!isOpen) return { ok: true, say: "Replaced. What it was is kept as an earlier version." };
    cloud?.edited("game");
    playing = false;
    clearTimeout(saveTimer);
    saveLastMode("game");
    reloadInto("game");
    return { ok: true, say: "" };
  }
  /** Paused or not when Your games was opened in play (it pauses the game: nothing's drawn behind it). */
  let gamesPaused = false;
  function openGames(note?: string): void {
    if (playing) {
      gamesPaused = game.paused;
      game.paused = true;
    }
    gamesSheet.open();
    if (note) gamesSheet.say(note);
  }

  /** Before another game takes the game's keys: the open one's edits not yet sent go up (a moment's wait at most). */
  async function flushCloud(): Promise<void> {
    if (cloud?.code) await Promise.race([cloud.flush().catch(() => {}), sleep(3000)]);
  }

  /** Game's Continue: the game played last (opened first if it isn't the one in the game's keys). */
  function continueGame(): void {
    const last = slots.list()[0];
    if (!last || last.id === slots.openId) play("game", false);
    else void openGame(last.id).then((said) => said && openGames(said));
  }

  /**
   * Open a game from Your games: the one in play, saved, parked (its picture taken), the other's keys written in, and
   * the page started again on it, straight into Game mode. A message back: it couldn't (nothing changed).
   */
  async function openGame(id: string): Promise<string | void> {
    const inPlay = playing && mode === "game";
    if (id === slots.openId) {
      gamesSheet.close();
      if (!inPlay) play("game", false);
      return;
    }
    if (inPlay) {
      save();
      await takePicture(true);
      endStretch();
    }
    await flushCloud();
    switching = true;
    const r = await slots.open(id);
    if (!r.ok) {
      switching = false;
      if (inPlay) stretchFrom = performance.now();
      return r.error;
    }
    // (The game opened goes up to the cloud: it carries the game played last.)
    cloud?.edited("game");
    playing = false;
    clearTimeout(saveTimer);
    saveLastMode("game");
    reloadInto("game");
  }

  /**
   * New game (the title's, ☰'s): a new game beside the others, the one in play kept in Your games (parked, its picture
   * taken). No room for it: nothing changes, and Your games says so (a game can be deleted there).
   */
  async function newGameBeside(c: NewGameChoices, seed: number): Promise<void> {
    const inPlay = playing && mode === "game";
    if (inPlay) {
      save();
      await takePicture(true);
    }
    await flushCloud();
    switching = true;
    const r = await slots.beginNew("New game");
    switching = false;
    if (!r.ok) {
      openGames(r.error);
      return;
    }
    namePending = r.value;
    if (inPlay) {
      endStretch();
      stretchFrom = performance.now();
      newGame(c, seed);
    } else play("game", true, c, seed);
  }

  /** The cloud railways the title offers (cloud-known.ts), from what's remembered: no waiting on the cloud. */
  function showCloudOffers(): void {
    if (cloud) title.setCloudOffers(titleOffers(cloud.known.list(), cloud.currentCode(), SAVE_VERSION));
  }
  /** The remembered codes asked of the cloud again, once a page, in the background: the offers redrawn if they changed. */
  let knownRefreshed = false;
  function refreshCloudOffers(): void {
    showCloudOffers();
    if (!cloud || knownRefreshed) return;
    knownRefreshed = true;
    void cloud.refreshKnown().then((changed) => changed && title.shown && showCloudOffers(), () => {});
  }

  /**
   * The title's "Continue from cloud": under the code in use, the mode's copy checked again with the start-up check's
   * rules (newer wins, the other kept as the backup); under a code used before, that code taken up again (this device's
   * railways kept as backups), as the cloud card's Load does. Either way the game starts again on what storage holds.
   */
  async function continueCloud(offer: TitleOffer): Promise<string | void> {
    if (!cloud) return;
    const offline = "Can't reach the cloud right now. Try again soon.";
    if (offer.current) {
      const res = await cloud.takeNewer(offer.mode);
      if (!res.ok) return res.error === "offline" ? offline : res.error === "newer" ? "Saved by a newer Woodrail: reload the page to update, then try again" : "Still saving: try again in a moment";
      if (res.changed) {
        try {
          if (res.note) sessionStorage.setItem(CLOUD_NOTE_KEY, JSON.stringify({ mode: offer.mode, note: res.note }));
        } catch {
          // (Not said.)
        }
        reloadInto(offer.mode);
        return;
      }
      // (This device's own was the later: nothing taken, nothing lost.)
      if (res.note) cloudNotes[offer.mode] = res.note;
      play(offer.mode, false);
      return;
    }
    const res = await cloud.useCode(offer.code);
    if (res.ok) {
      reloadInto(res.took.includes(offer.mode) ? offer.mode : (res.took[0] ?? offer.mode));
      return;
    }
    if (res.error === "nothing") {
      cloud.known.forget(offer.code);
      // (Redrawn a moment later: the message is read first.)
      setTimeout(showCloudOffers, 4000);
      return "That railway isn't saved online any more";
    }
    return res.error === "newer" ? "Saved by a newer Woodrail: reload the page to update, then try again" : res.error === "tries" ? "Too many tries from here: wait a minute, then try again" : offline;
  }

  /** Paused or not when the title came up (the game pauses behind the title, so the still backdrop costs nothing). */
  let pausedBeforeTitle = false;

  /** The title is up over the opening screen (at start-up), not over the map: the map shows once a mode is chosen. */
  let overOpening = false;
  /** A mode was chosen on the opening screen, and the map is about to be built. */
  let leaving = false;

  /** At start-up: the title over the opening screen (its toys behind the cards), the map built and waiting unseen. */
  function showTitleOverOpening(): void {
    overOpening = true;
    playing = false;
    hud.setVisible(false);
    pausedBeforeTitle = game.paused;
    game.paused = true;
    loading?.classList.add("behind-title");
    title.root.classList.add("over-opening");
    // (Its cards wait unseen, and can't be pressed, till they're placed: moved under a finger, a tap on Continue
    // ended on the card round it and did nothing (QA).)
    title.root.classList.add("placing");
    showTitleCards();
    refreshCloudOffers();
    // Of the loading screen's toys, just the train stays, right where it is, under the name: the cards come in below it.
    toys?.showTrainOnly();
    settleHop();
    placeCards();
    addEventListener("resize", refreshToys);
  }
  /** Loaded: the name's letters stop hopping (each finishes the hop it's in), so the title screen sits still. */
  function settleHop(): void {
    for (const block of loading?.querySelectorAll<HTMLElement>(".wb") ?? []) {
      for (const a of block.getAnimations()) {
        const done = a.effect?.getComputedTiming().currentIteration;
        if (typeof done === "number") a.effect?.updateTiming({ iterations: done + 1 });
      }
    }
  }
  /**
   * The title over the opening screen, laid out once the train's drawn (the next frame): the name, the train and the
   * cards as one group in the middle of the screen. The name and the train glide there (moved whole: the train is
   * never drawn afresh); the cards fade in below.
   */
  const glide: { name: number; train: number } = { name: 0, train: 0 };
  function placeCards(): void {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!overOpening) return;
        const name = loading?.querySelector<HTMLElement>("h1");
        const canvas = loading?.querySelector<HTMLElement>(".loading-toys");
        const span = toys?.trainSpan;
        const cards = title.root.querySelector<HTMLElement>(".title-cards");
        if (!name || !canvas || !span || !cards) {
          title.root.style.paddingTop = `${Math.round(innerHeight * 0.4)}px`;
          title.root.classList.remove("placing");
          return;
        }
        // Where they'd be unmoved.
        const n = name.getBoundingClientRect();
        const nameTop = n.top - glide.name;
        const trainTop = span.top - glide.train;
        const trainH = span.bottom - span.top;
        const gap = Math.min(28, innerHeight * 0.03);
        // On a short screen (a phone on its side) the train gives up its place, so the cards' buttons stay on screen.
        const withTrain = n.height + gap + trainH + gap + cards.offsetHeight <= innerHeight - 12;
        const trainSlot = withTrain ? trainH + gap : 0;
        const total = n.height + gap + trainSlot + cards.offsetHeight;
        const top = Math.max(12, (innerHeight - total) / 2);
        glide.name = top - nameTop;
        glide.train = top + n.height + gap - trainTop;
        for (const [el, dy] of [
          [name, glide.name],
          [canvas, glide.train],
        ] as const) {
          el.style.transition = "transform 0.7s cubic-bezier(0.3, 0.7, 0.2, 1), opacity 0.4s";
          el.style.transform = `translateY(${Math.round(dy)}px)`;
        }
        canvas.style.opacity = withTrain ? "" : "0";
        title.root.style.paddingTop = `${Math.round(top + n.height + gap + trainSlot)}px`;
        title.root.classList.remove("placing");
      }),
    );
  }
  const refreshToys = () => {
    toys?.refresh();
    placeCards();
  };

  /**
   * The loading screen fades out (0.6 s) and is then taken out of the page, its toys and its letters' hop with it
   * (left in, merely transparent, the hop would keep the page restyling every frame).
   */
  function dismissLoading(): void {
    loading?.classList.add("done");
    setTimeout(() => {
      toys?.stop();
      if (loading) loading.style.display = "none";
    }, 700);
  }

  /** The opening screen goes (fading over the map) once a mode is chosen. */
  function leaveOpening(): void {
    if (!overOpening) return;
    overOpening = false;
    title.root.classList.remove("over-opening", "placing");
    title.root.style.paddingTop = "";
    dismissLoading();
    removeEventListener("resize", refreshToys);
  }

  /** Save, then show the title over a still, wide view of the map. */
  function showTitle(): void {
    endStretch();
    clearTimeout(statsAskTimer);
    mapCtrl.close(false);
    setBoardOpen(false);
    sheet.show(null);
    sheet.setWaiting(0);
    save();
    playing = false;
    clearTimeout(saveTimer);
    interaction.clearSelection();
    hud.hideCards();
    hud.setVisible(false);
    game.follow(-1);
    // The land as it is now (it may have grown), within the camera's reach.
    const e = game.landscape.grid.extent();
    const radius = Math.hypot(e.x1 - e.x0, e.z1 - e.z0) / 2;
    const distance = Math.min(frameDistance(radius * 0.8, game.camera.fov, game.camera.aspect), game.controls.maxDistance);
    game.director.glideTo(new Vector3((e.x0 + e.x1) / 2, 0, (e.z0 + e.z1) / 2), distance, { phi: 0.9, duration: 1.4 });
    pausedBeforeTitle = game.paused;
    game.paused = true;
    // (Your games' picture of it: the wide view the glide out ends on, one frame drawn for it once it's still.)
    if (mode === "game") {
      const shoot = () => {
        if (!title.shown || mode !== "game") return;
        if (game.director.busy) setTimeout(shoot, 250);
        else void takePicture(true);
      };
      setTimeout(shoot, 250);
    }
    showTitleCards();
    refreshCloudOffers();
  }

  // Game mode's goals: checked about once a second and after every change to the track.
  let goals = new GoalTracker(loadGoals());
  // Steps: moments between goals the player doesn't see, each sent once a railway (src/stats/steps.ts).
  let steps = new StepTracker(loadSteps());
  /** A step reached: marked, and sent when `send` (a railway loaded with it already there marks it quietly). */
  function step(id: string, send = true): void {
    if (mode !== "game" || !steps.mark(id)) return;
    if (send) stats.record({ e: "step", id });
    saveSteps(steps.ids());
  }
  // Stickers: earned with the goals' check, from the start (quietly till the core goals are done).
  let stickers = new StickerTracker(loadStickers());
  /** The stickers seen in their tab (the chip's dot is for the rest), and whether the tab is out yet (core goals done). */
  let stickersSeen = new Set(loadStickersSeen());
  let stickersOpen = false;
  /** Feature tips (src/game/feature-tips.ts): a 💡 row under the goals for a system just learned, till it's used. */
  let tips = ((t) => new TipTracker(t.done, t.shown))(loadTips());
  /** Situation tips (src/game/situation-tips.ts): a 💡 row for a jam on the map now. This game's: saved in its session. */
  let situations = new SituationTracker();
  /** ☰ Tips: on unless switched off (this device). Off, no 💡 row at all. */
  let tipsOn = loadTipsOn();
  /** Till when (performance.now) the chip says the situation tip, its toast up. */
  let situationLoudUntil = 0;
  /**
   * The situation tip's toast, while the chip says it: also as long as that toast waits or shows (a toast queued
   * behind a goal's on a slow page came up after the 8 s had gone, beside the goal's title: e2e:situation-help).
   */
  let situationToast: string | null = null;
  /** "The game is paused" (on the wall clock: the tracker's stands still while paused), once a session. */
  const pausedTip = new PausedTip();
  // The Journal: what happened (events: quiet, with an unread bell) and what was achieved (milestones: also toasted).
  // Refusals aren't logged: they stay plain `hud.toast`s.
  // On game time: "2 min ago" means two minutes of play (it stands still while paused).
  const journal = new Journal(() => game.simSeconds * 1000);
  const goalsPanel = new GoalsPanel(
    hud.root,
    {
      showMe: () => showGoal(),
      fly: (place) => flyTo(place),
      stickersSeen: () => {
        stickersSeen = new Set(stickers.ids());
        saveStickersSeen([...stickersSeen]);
        showStickers();
      },
      showTip: () => showTip(),
      learnMore: (id) => {
        situations.looked(game.simSeconds);
        hud.showExplainer(id);
      },
      showGrand: (id) => grand.showSite(id),
      // A wonder's row: the camera to its site and its card (on land for sale, where its plot is).
      showWonder: (id) => {
        const site = wonderSite(game.world, id as WonderId);
        const plan = game.landscape.secretPlan?.find((p) => p.kind === id && !p.alt);
        const at = site ? frameToWorld(frameOf(site.piece), 0, 0) : plan ? { x: (plan.px + 0.5) * PLOT_WIDTH, z: (plan.pz + 0.5) * PLOT_DEPTH } : null;
        if (at) flyTo(at);
        secrets?.open(site ? site.id : wonderTapId(WONDERS.findIndex((w) => w.id === id)));
      },
      showGrandIn: (id, townId) => grand.showIn(id, townId),
      tipDone: (id) => {
        if (pausedTip.current()?.id === id) pausedTip.dismiss();
        else if (situations.current()?.id === id) {
          // (Kept with the game's session, saved with the next save or on leaving.)
          situations.dismiss(id, game.simSeconds);
        } else {
          tips.finish(id);
          saveTips(tips.toJSON());
        }
        checkGoals(false);
      },
    },
    journal,
  );
  /** Glide to a place (a News entry's, a toast's). Several spots (new houses, two stations) are framed together, closer than a lone spot. */
  function flyTo(place: JournalPlace): void {
    const spots = place.points ?? [place];
    const f = frameAlong(spots, game.camera.fov, game.camera.aspect, place.points ? PLACE_MARGIN : GOAL_MARGIN);
    const pts = spots.map((q) => new Vector3(q.x, 0, q.z));
    frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length);
  }
  /** Report something in Game mode: logged in the Journal (not in Sandbox); a milestone is also toasted. */
  function note(n: NoteInput, ms?: number, hold = false): JournalEntry | null {
    if (mode !== "game") return null;
    const r = journal.add(n);
    goalsPanel.newsChanged();
    // (`hold`: the caller toasts it itself, after folding something else into it.)
    if (r.toast && !hold) hud.toast(n.text, true, ms);
    return r.entry;
  }
  /** A milestone that is toasted in both modes (land, connections) and logged in Game mode. */
  function milestone(n: NoteInput, ms?: number): void {
    if (mode === "game") note(n, ms);
    else hud.toast(n.text, true, ms);
  }
  /** A place made of these spots: their centre, to be framed together. */
  function placeOf(points: readonly { x: number; z: number }[]): JournalPlace {
    const xs = points.map((p) => p.x);
    const zs = points.map((p) => p.z);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2, points: points.map((p) => ({ x: p.x, z: p.z })) };
  }
  /** The latest growth milestone (game s, clock ms): a goal ticked within a moment of it joins its entry. */
  let growth: { entry: JournalEntry; at: number; wallAt: number } | null = null;
  const depotPlace = (depotId: number) => {
    const d = game.economy.depot(depotId);
    const p = d && game.layout.getPiece(d.pieceId)?.pose;
    return p ? { x: p.x, z: p.z } : undefined;
  };

  // Delivery vans (roads spec D5): a station on the line serves a town off it by road (src/game/delivery-vans.ts).
  const deliveryVans = new DeliveryVans({ world: game, vans: game.vans, knows: () => mode === "game" && progress.learned.has("vans"), lacks: (t, k) => townLife.lacks(t, k) });
  // Buses (roads spec D6): a bus stop beside a station brings people from a town off the line (src/game/buses.ts).
  const buses = new Buses({ world: game, vans: game.vans, knows: () => mode === "game" && progress.learned.has("buses"), room: () => waitingCap(progress) });
  // A town's own cars (tech tree 3): the cars brought to it by car carrier drive about its streets (src/game/town-cars.ts).
  const townCars = new TownCars({ world: game, vans: game.vans, knows: () => mode === "game" });
  // Game mode's towns: they want things, and grow when they get them.
  const townLife = new TownLife(game, {
    knows: (tech) => progress.learned.has(tech),
    // A school takes only what the research still lacks (a lookup: the crane asks for every unit).
    // (A research that must be studied at a College or a University: only such a school takes its goods.)
    // (With Reading room, the research up next's goods too: `wants`.)
    school: (kind, d) => researchWants(progress, kind, (id) => schoolTakesFor(game.world, d, progress.learned, id)) > 0,
    // A station's delivery van takes what the town off the line it serves wants (roads spec D5).
    vanTakes: (d, kind) => deliveryVans.takes(d, kind),
    vanYard: (d) => deliveryVans.yardFilled(d),
    vanShare: (d) => deliveryVans.share(d),
    // A place's last goods are in (or a treat bought): it stands in the town now (game/places.ts).
    placeBuilt: (town, place, at) => placeUp(town, place, at),
    placeStuck: (town, place) => hud.toast(`${place.name}: no room in ${town.name} yet. It goes up as soon as there is.`, false, 4200),
    // A city's grand project had goods: a stage may be done (src/game/grand.ts).
    grandGoods: () => grand.advance(),
    received: (town, kind, n, before) => {
      const firstFlour = !progress.firstFlour;
      // (Its coins shared out among the trains' drops there they're for: their history, src/economy/history.ts.)
      game.economy.history.paid(town.id, kind, n, payDelivery(progress, kind, n, before, deliveredSoFar(game, kind) - n, town));
      hud.setCoins(progress.coins);
      // The game's very first goods: the first loads of each pay double, said once (game/rewards.ts).
      const loads = firstLoadsNews(deliveredAll(game) - n, town.name);
      if (loads) note({ kind: "milestone", text: loads, place: { x: town.station.x, z: town.station.z } }, 3600);
      if (firstFlour && progress.firstFlour) note({ kind: "milestone", text: `First flour! ${town.name} pays a ${FIRST_FLOUR_BONUS}🪙 bonus`, place: { x: town.station.x, z: town.station.z } }, 3600);
      // The first milk, bread or fruit any town has had (the dairy chain, the orchard): a milestone, once a game.
      let total = 0;
      for (const bag of game.economy.deliveredGoods.values()) total += bag[kind] ?? 0;
      const food = firstFoodNews(kind, n, total, town.name);
      if (food) note({ kind: "milestone", text: food, place: { x: town.station.x, z: town.station.z } }, 3600);
      // (A routine delivery isn't news: the coins and the town's card show it. The News keeps what changes things.)
    },
    grew: (town, status, built) => {
      const here = { x: town.station.x, z: town.station.z };
      // More touches of life in it.
      game.touchLevelsVersion++;
      // Its new houses may have felled trees a harvester counted.
      industriesChanged();
      // A landmark may have gone up (a school, a market, a library): what it opens comes with it.
      const before = new Set(progress.landmarks);
      syncLandmarks();
      // Folded into the growth's own line, after it: one new landmark with what it does, several by name.
      const raised = [...progress.landmarks].filter((id) => !before.has(id)).flatMap((id) => landmarkOf(id) ?? []);
      const landmarks =
        raised.length === 1 ? `New ${raised[0].name.toLowerCase()}: ${raised[0].blurb}` : raised.length > 1 ? `New ${raised.map((m) => m.name.toLowerCase()).join(", ")}` : "";
      // Its school grows with it: a college (twice as fast), a library wing (tier-3 research).
      const school = placedSchools(game.world).find((d) => d.townId === town.id);
      const grade = school && schoolGrade(game.world, school, progress.learned);
      const schoolNews = !grade ? "" : grade.wing && status.level === 3 ? "Its school has a library wing: advanced research opens" : grade.college && status.level === 2 ? "Its school is now a college: research 2× as fast" : "";
      const level = aOrAn(status.name.toLowerCase());
      // The first village, town and city each bring a present; a town that grows offers three cards to pick one from
      // (planks, coins, a crate, a wagon, a research boost, rare cargo: never a blueprint).
      progress.reached(town.id, status.level);
      const gift = firstTimeGift(progress, status.level);
      if (gift.length > 0) hud.refreshTrayBadges();
      const offer = offerOnGrowth(progress, game.world, town.name, status.level, Math.random);
      const extras = [landmarks, schoolNews, gift.length > 0 ? `Present: ${describeThings(gift)}` : "", offer ? "Pick a reward" : ""].filter(Boolean);
      const grew = built.length > 0 ? `${town.name} grew into ${level}!` : `${town.name} is now ${level}, but has no room to build`;
      const where = built.length > 0 ? placeOf(built) : here;
      if (extras.length > 0) {
        // A first, a present or a landmark: a moment. A one-line toast; the News entry has the rest, and the goal it
        // ticks joins that entry.
        const entry = note({ kind: "milestone", text: `${grew} ${extras.join(" · ")}`, place: where }, 5200, true);
        growth = entry ? { entry, at: game.simSeconds, wallAt: performance.now() } : null;
        // ("Larkfield is a town! Pick a reward": a tap on it opens the sheet.)
        if (entry) hud.toast(`${built.length > 0 ? `${town.name} is ${level}!` : grew}${offer ? " Pick a reward" : ""}`, true, 3200, offer ? () => openRewards() : undefined);
        checkGoals(true);
        growth = entry ? { entry, at: game.simSeconds, wallAt: performance.now() } : null;
      } else {
        note({ kind: "event", text: grew, place: where });
        checkGoals(true); // (its tick is logged after the growth)
      }
      audio.chime();
      // (A town grown is the game's progress, gift or not.)
      cloud?.edited(mode, "progress");
      if (gift.length > 0 || offer) {
        refreshBoard();
        scheduleSave("progress");
      }
      // The sheet comes up for it, unless a finger's on the map (a drag isn't cut short) or a panel's open: then the
      // toast and the badge wait for a tap.
      if (offer && !interaction.busy && !board.open && !mapCtrl.open && !sheet.open) openRewards();
      else refreshRewards();
      game.flourishes.add(game.landscapeView.flash([town.id]));
      const grid = game.landscape.grid;
      const marks = goalMarks(
        game.scene,
        built.map((p) => {
          const i = grid.cellAtWorld(p.x, p.z);
          return { ...p, y: i < 0 ? 0 : grid.groundY(i) };
        }),
        SQUARE_RING,
      );
      if (marks) game.flourishes.add(marks);
      game.invalidate();
    },
  });
  /** When goals were last checked (wall-clock ms: frame times are capped, so slow frames would stretch a dt sum). */
  let goalsCheckedAt = 0;
  /** The latest goals ticked, a moment apart at most: their News entry and toast take the next one in (see `GoalTicks`). */
  let ticks = new GoalTicks();
  let ticksToasted = false;
  /** Stickers earned now (in `checkGoals`, so about once a second; each is checked only when what it reads changed). */
  function checkStickers(announce: boolean, ticked: boolean): void {
    // Shown once the core goals are all done: till then earned quietly (a dot on the chip), then one toast a check.
    const open = goals.current() === null && goals.lockedCount === 0;
    const loud = announce && open && stickersOpen;
    const fresh = stickers.update(game.world, { coins: progress.coins, counts: progress.counts, learned: progress.learned, goalsDone: (id) => goals.isDone(id) }, goals.doneCount, loud ? 1 : Infinity);
    if (fresh.length > 0) {
      saveStickers(stickers.ids());
      cloud?.edited(mode, "progress");
    }
    if (open && !stickersOpen) {
      stickersOpen = true;
      // Said only as the last goal is ticked (after its own toast: the toasts queue), not on a load of a finished game.
      if (announce && ticked) {
        const n = stickers.count;
        const text = n > 0 ? `🌟 Stickers! You've earned ${n} already. Tap to see them` : "🌟 Stickers! Collect them as you play. Tap to see them";
        if (note({ kind: "milestone", text: n > 0 ? `Stickers open: you've earned ${n}` : "Stickers open" }, 5200, true)) hud.toast(text, true, 5200, () => goalsPanel.openStickers());
      }
    } else if (loud) {
      for (const s of fresh) if (note({ kind: "milestone", text: `🌟 Sticker: ${s.title}` }, 3600, true)) hud.toast(`🌟 Sticker: ${s.title}!`, true, 3600, () => goalsPanel.openStickers(s.id));
    }
    showStickers();
  }
  function showStickers(): void {
    const earned = stickers.ids();
    goalsPanel.setStickers({ earned, unseen: earned.filter((id) => !stickersSeen.has(id)), open: stickersOpen });
  }
  function checkGoals(announce: boolean): void {
    if (mode !== "game" || !playing) return;
    const ctx = { learned: progress.learned, owned: progress.owned, orders: progress.orders };
    const fresh = goals.update(game.world, ctx);
    for (const id of worldSteps(game.world, (s) => steps.has(s))) step(id, announce);
    if (fresh.length > 0) {
      // (A goal that pays coins pays them as it's ticked: "Buy some land".)
      if (fresh.reduce((n, g) => n + payGoal(progress, g), 0) > 0) {
        hud.setCoins(progress.coins);
        scheduleSave("progress");
      }
      // (A goal done: its guide's markers no longer hold a piece, and the tray rings what the next one asks for.)
      interaction.guideSpots = [];
      hud.refreshTrayBadges();
      saveGoals(goals.ids());
      cloud?.edited(mode, "progress");
      if (announce) {
        for (const g of fresh) {
          stats.record({ e: "goal", id: g.id, n: goals.doneCount });
          snapshots.goal(g.id, goalDone, () => goals.doneCount);
        }
        // The first goods delivered: a moment later (after its toast), the one-time "Help improve" question.
        if (stats.shouldAsk && askAfterGoals((id) => goals.isDone(id))) statsAskTimer = window.setTimeout(askStats, 3600);
        // The first school placed: a moment later (after its toast), the picker open on the research the next goal asks
        // for, so its pick is found.
        const firstPick = pickAfterTick(fresh.map((g) => g.id), goals.current()?.blueprint, progress, hasSchool());
        if (firstPick) window.setTimeout(() => !progress.research.current && setBoardOpen(true, firstPick), PICK_AFTER_TICK_MS);
        const titles = fresh.map(goalTickTitle);
        const tick = goalsDoneText(titles, TOAST_TITLES);
        if (growth && joins(growth, game.simSeconds, performance.now(), GROWTH_JOIN_S)) {
          // Right after a growth milestone: a toast of its own after the growth's. (Goals done aren't News: the Goals
          // tab ticks them.)
          hud.toast(tick, true, 3200);
        } else {
          // Goals ticked together (one a check, a moment apart): one line in the News and one toast.
          const say = ticks.tick(titles, game.simSeconds, performance.now(), (t) => hud.hasToast(t));
          // (Only toasted: the Goals tab ticks them, so the News doesn't say them again.)
          if (say.kind === "merge" && ticksToasted) hud.retoast(say.oldToast, say.toast, true, 3200);
          else if (mode === "game") {
            ticksToasted = true;
            hud.toast(say.toast, true, 3200);
          } else ticks.drop();
        }
        audio.chime();
        goalsPanel.celebrate();
      }
    }
    checkStickers(announce, fresh.length > 0);
    checkTips(announce);
    grand.showAchievements();
    const current = goals.current();
    goalsPanel.show(goals.doneCount, current, current ? current.check(game.world, ctx) : null, goals.next(), goals.total, goals.lockedHint(), goals.lockedCount);
  }

  /** A ring line with a train on it (for its tip), by the lines' stops and the track: kept while they're the same. */
  let ringSeen: { key: string; id: number | null } = { key: "", id: null };
  function ringLineNow(): number | null {
    const e = game.economy;
    let key = `${game.layout.piecesVersion}`;
    for (const [id, line] of e.lines) key += `|${id}:${line.stops.map((st) => st.depotId).join(",")}`;
    if (key !== ringSeen.key) {
      let id: number | null = null;
      for (const [lineId, line] of e.lines) if (trainsOn(e, lineId).length > 0 && isRingLine(e, line.stops)) id = lineId;
      ringSeen = { key, id };
    }
    // (A line's trains come and go without its stops changing: asked each time, cheap.)
    return ringSeen.id !== null && trainsOn(e, ringSeen.id).length > 0 ? ringSeen.id : null;
  }
  /** A train waiting under a crane for a full load (its engine's car id), or null: Leave now's tip. */
  function waitingEngineNow(): number | null {
    for (const t of game.sim.trains()) {
      const engine = t.cars.find((c) => c.kind === "engine");
      if (engine && game.economy.waitingToFill(t.id)) return engine.id;
    }
    return null;
  }
  function tipContext(): TipContext {
    return {
      learned: progress.learned,
      goalDone: (id) => goals.isDone(id),
      queued: progress.research.next === null ? 0 : 1 + progress.research.later.length,
      // (Only looked for while their tips may show.)
      waitingEngine: tips.isDone("leave-now") ? null : waitingEngineNow(),
      ringLine: tips.isDone("ring-reverse") ? null : ringLineNow(),
    };
  }
  /**
   * The tips, with the goals (never per frame): one used goes; the first left that's useful shows under the goals. A
   * tip with no blueprint (Leave now, a ring line's Reverse) is toasted the first time it shows.
   */
  /** When (game s) each engine's card was last open: a card already says what a tip would. */
  const cardSeenAt = new Map<number, number>();
  function checkTips(announce: boolean): void {
    if (interaction.openEngineCarId !== -1) cardSeenAt.set(interaction.openEngineCarId, game.simSeconds);
    // (The card of the train a situation tip is about, or of one of its cars, open: the player is looking at it.)
    const about = situations.current()?.engine;
    if (about !== undefined) {
      const open = interaction.openEngineCarId !== -1 ? interaction.openEngineCarId : interaction.openCarCardId;
      const t = open !== -1 ? game.sim.findCar(open)?.train : undefined;
      if (t && t === game.sim.findCar(about)?.train) situations.looked(game.simSeconds);
    }
    const { first, changed } = tips.update(game.world, tipContext());
    if (changed) saveTips(tips.toJSON());
    // Situation tips (a jam on the map now): never in the tutorial, nor with ☰ Tips off; one at a time, before a
    // feature tip. Looked for on the game's clock (nothing while paused), from the goals' check, never per frame.
    const sit = mode === "game" ? situations.update(game.world, { learned: progress.learned, nameOf: (id) => routeStops(game.world).find((st) => st.depotId === id)?.name ?? lostStopName(game.world, id), now: game.simSeconds, cardAt: (e) => cardSeenAt.get(e) }, { now: game.simSeconds, quiet: !tipsOn || goals.inTutorial() }) : null;
    if (sit) for (const id of situations.lasting(game.simSeconds)) step(`jam:${id}`, announce);
    if (sit?.fixed && announce) hud.toast(sit.fixed.fixed, true, 3200);
    if (sit?.first && announce) {
      situationLoudUntil = performance.now() + 8000;
      situationToast = `💡 ${sit.first.toast} · Show where ›`;
      hud.toast(situationToast, false, 8000, () => showSituation());
    }
    // Paused and wondering why nothing moves: on the wall clock (paused, the game's stands still), before the rest.
    const paused =
      mode === "game"
        ? pausedTip.update({ now: performance.now() / 1000, paused: game.paused, card: interaction.openEngineCarId, track: game.layout.piecesVersion, quiet: !tipsOn || goals.inTutorial() })
        : null;
    if (paused?.first) {
      situationLoudUntil = performance.now() + 8000;
      situationToast = `💡 ${PAUSED.toast} · Show where ›`;
      hud.toast(situationToast, false, 8000, () => showSituation());
    }
    if (first && announce && tipsOn) hud.toast(`💡 ${first.text}`, false, 6000, () => showTip());
    const s = pausedTip.current() ?? situations.current();
    const t = tips.current();
    if (!tipsOn) goalsPanel.setTip(null);
    else if (s) goalsPanel.setTip({ id: s.id, title: s.title, text: s.text, situation: { short: s.short, more: s.more } }, performance.now() < situationLoudUntil || (situationToast !== null && hud.hasToast(situationToast)));
    else goalsPanel.setTip(t ? { id: t.id, title: t.title, text: t.text } : null);
  }

  /**
   * ☰ Train dispatcher (beta) on or off, for this game (saved with it). Safe mid-game: on, its holds start where each
   * train stands (a running train asks at once); off, sections take each train on from where it stands.
   */
  function setDispatcherOn(on: boolean): void {
    game.economy.useDispatcher(on);
    hud.setDispatcher(on);
    hud.toast(on ? "Train dispatcher on: it plans who goes first" : "Train dispatcher off", false, 3000);
    scheduleSave();
  }

  /** ☰ Tips on or off (this device). Back on, the kinds hidden with Got it in this game may show again. */
  function setTipsOn(on: boolean): void {
    tipsOn = on;
    saveTipsOn(on);
    hud.setTips(on);
    if (on) situations.showAgain();
    else situations.hide();
    checkGoals(false);
  }

  /**
   * A situation tip's Show where: for a queue a signal would split, the waiting train and the spot framed together,
   * the ghost signal and its block's tint there, "Put a signal here" over it, and the Signal ringed on its shelf.
   */
  function showSituation(): void {
    // Paused: the ▶ on the bar pulsed (the camera stays where it is).
    if (pausedTip.current()) {
      situationLoudUntil = 0;
      situationToast = null;
      hud.pulsePause();
      return;
    }
    const s: Situation | null = situations.current();
    if (!s) return;
    situations.looked(game.simSeconds);
    situationLoudUntil = 0;
    situationToast = null;
    const trainAt = () => {
      const b = s.engine === undefined ? undefined : game.sim.findCar(s.engine)?.train.bogies[0];
      return b ? game.layout.getPiece(b.pieceId)?.pose : undefined;
    };
    // A block or loop too short for the line's trains: framed with the train waiting, and the signal's card open (its
    // block tinted, "Too short for a train to wait here").
    if (s.pieces && s.pieces.length > 0) {
      const pts: Vector3[] = [];
      for (const id of s.pieces) {
        const q = game.layout.getPiece(id)?.pose;
        if (q) pts.push(new Vector3(q.x, 0, q.z));
      }
      const t = trainAt();
      if (t) pts.push(new Vector3(t.x, 0, t.z));
      if (pts.length > 0) {
        const f = frameAlong(pts.map((p) => ({ x: p.x, z: p.z })), game.camera.fov, game.camera.aspect, GOAL_MARGIN);
        frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length, f.theta ?? undefined);
      }
      if (s.markId !== undefined) interaction.selectMark(s.markId);
      game.invalidate();
      return;
    }
    if (s.signalAt === undefined) return;
    const post = postAt(game.layout, s.signalAt);
    if (!post) return;
    interaction.showSignalSpot(s.signalAt);
    const pts = [new Vector3(post.x, 0, post.z)];
    const b = s.engine === undefined ? undefined : game.sim.findCar(s.engine)?.train.bogies[0];
    const at = b ? game.layout.getPiece(b.pieceId)?.pose : undefined;
    if (at) pts.push(new Vector3(at.x, 0, at.z));
    const f = frameAlong(pts.map((p) => ({ x: p.x, z: p.z })), game.camera.fov, game.camera.aspect, GOAL_MARGIN);
    frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length, f.theta ?? undefined);
    hud.openTray("track", "Signals");
    hud.pointAtTile("signal");
    // (Up longer than a goal's names: a moment to find the Signal on its shelf.)
    const labels = goalLabels(game.camera, game.canvas, [{ x: post.x, y: post.y + 90, z: post.z, text: "Put a signal here" }], 10);
    if (labels) game.flourishes.add(labels);
    game.invalidate();
  }

  // Game mode's toy box and workshop: what you own (worked out against what's on the map), and what's being made.
  // (A Game-mode map from an older version is turned away: its progress goes with it.)
  let progress = loadProgress() === undefined || hasOlderSave("game") ? Progress.fresh() : Progress.fromJSON(loadProgress());
  const crafting = new Crafting(progress);
  crafting.setProgress(progress);
  const thingLabel = (id: ThingId) => ruleOf(id)?.label ?? id;
  /** The workshop's card lists what it makes under the tray's names: Track, Trains, then the Industries tab's shelves. */
  const shelfOfThing = new Map(GAME_INDUSTRY_TAB.flatMap((g) => g.items.flatMap((i) => (i.kind === "piece" || i.kind === "prop" ? [...thingsFor(i).keys()].map((id) => [id, g.label] as const) : []))));

  /**
   * Game mode: can this tray item come out (known, and enough of it in the toy box)? Says why not if not. What's
   * missing is made on the spot, unless `make` is false (only asking).
   */
  interaction.trayAllowed = (item) => trayAllowed(item);
  interaction.trayCanCarry = (item) => trayAllowed(item, false);
  // After the last of something in the toy box goes down, no next one waits at its end.
  interaction.trayHas = (item) => mode !== "game" || item.kind !== "piece" || progress.hasAnother(game.world, item);
  function trayAllowed(item: ThingItem | { kind: string }, make = true): boolean {
    // Not learned yet: how to unlock it, in plain words ("Switch: Research Switches to unlock"); a tap on the toast
    // opens Research there. (A tap on a locked tile shows its note instead: Hud.lockedTap. This is a drag out of it.)
    // A signal mark too, till Signals is learned (then it's free: no piece from the toy box, signals spec §4).
    const lock = lockOf(item);
    if (lock) {
      const how = unlockHow(progress, lock.tech);
      const jump = how.jump;
      hud.toast(`${lock.label}: ${how.text}`, false, 3600, jump ? () => setBoardOpen(true, jump) : undefined);
      return false;
    }
    if (mode !== "game" || (item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop")) return true;
    // (A new take: whatever an earlier one made is settled, or never was.)
    if (make) trainMade = pieceMade = null;
    const needs = thingsFor(item as ThingItem);
    // None left of something it takes: all of what's missing is made on the spot from the workshop's yard, or none.
    const lack = lacking(game.world, progress, needs);
    if (lack.size === 0) return true;
    // One thing short: by its own name; more (a train's wagons): by the tray item's.
    const one = lack.size === 1 ? [...lack.values()][0] : 0;
    const label = one === 1 ? ruleOf([...lack.keys()][0])!.label : "label" in item && typeof item.label === "string" ? item.label : "That";
    // (A second engine before Signals: what it can't do yet, said as it's made. Asked before it's owned.)
    const engineNote = lack.has("car:engine") ? makeNote(progress, "car:engine") : null;
    const why = make ? craftNow(game.world, progress, lack) : craftShort(game.world, progress, lack);
    if (why === "no-workshop") {
      hud.toast(`No ${label.toLowerCase()} left. Place your workshop (Industries tab) to make more`, false, 3600);
      return false;
    }
    if (why) {
      const short = [total(why.goods) > 0 ? `${costTag(why.goods)} more at the workshop` : "", why.coins > 0 ? `${costTag({}, why.coins)} more` : ""].filter(Boolean).join(" and ");
      hud.toast(`${label}: needs ${short}`, false, 3600);
      return false;
    }
    if (!make) return true;
    // A train's cars are made as it's taken out: kept to be given back if it's dropped off the track.
    trainMade = item.kind === "train" ? lack : null;
    // A piece's is given back if it isn't put down (a first switch dragged out and let go where it can't go).
    pieceMade = item.kind === "piece" ? lack : null;
    const cost = costOf(lack);
    pieceRefund = pieceMade ? refundText(one === 1 ? label : describeThings([...lack]), cost.goods, cost.coins) : "";
    // "a switch", "3 flatbed wagons", or a whole train by its name.
    const made = one === 1 ? aOrAn(label.toLowerCase()) : one > 1 ? describeThings([...lack]).toLowerCase() : label.toLowerCase();
    const said = `Made ${made}: ${[total(cost.goods) > 0 ? `${costTag(cost.goods)} from the workshop` : "", cost.coins > 0 ? costTag({}, cost.coins) : ""].filter(Boolean).join(" and ")}${engineNote ? `. ${engineNote}` : ""}`;
    // A train's is said once it's on the track (dropped off it, nothing's made after all).
    if (trainMade) trainSaid = said;
    else if (pieceMade) pieceSaid = said;
    else hud.toast(said, false, 2600);
    afterCraft();
    return true;
  }

  /** What was made for the piece in hand (taken from the tray), until it's put down. */
  let pieceMade: Map<ThingId, number> | null = null;
  let pieceSaid = "";
  /** ...and what's said if it's given back ("Switch back in the box, 3\uE000 returned"). */
  let pieceRefund = "";
  interaction.onTrayPieceDropped = (placed) => {
    const made = pieceMade;
    const said = pieceSaid;
    const refund = pieceRefund;
    pieceMade = null;
    pieceSaid = pieceRefund = "";
    if (!made || mode !== "game") return;
    if (placed) {
      hud.toast(said, false, 2600);
      return;
    }
    uncraft(game.world, progress, made);
    afterCraft();
    hud.toast(refund, false, 2600);
  };
  /** The cars made for the train in hand (taken from the tray), until it's put down. */
  let trainMade: Map<ThingId, number> | null = null;
  let trainSaid = "";
  interaction.onTrayTrainDropped = (placed) => {
    if (placed) hud.trayPlaced();
    const made = trainMade;
    const said = trainSaid;
    trainMade = null;
    trainSaid = "";
    if (!made || mode !== "game") return;
    if (placed) {
      hud.toast(said, false, 2600);
      return;
    }
    // Missed the track (or back over the tray): nothing was used, so nothing's spent.
    uncraft(game.world, progress, made);
    afterCraft();
  };

  /** Something was made from the tray: the toy box's counts and the coins change. */
  function afterCraft(): void {
    hud.setCoins(progress.coins);
    hud.refreshTrayBadges();
    showWorkshop(true);
    scheduleSave();
  }

  /**
   * What keeps a tray item locked (Game mode): the blueprint to learn, and the name to say it by (the train's look, or
   * the thing not known yet: "Switch"), or null if it isn't locked.
   */
  function lockOf(item: ThingItem | TrayItem | { kind: string }): { tech: string; label: string } | null {
    // (A signal mark: locked till Signals is learned, as its tray badge says; its note and toast open Research there.)
    if (mode === "game" && item.kind === "signal") return progress.knows("piece:signal") ? null : { tech: ruleOf("piece:signal")!.tech!, label: ruleOf("piece:signal")!.label };
    // (Raise and Lower, the Track tab's Landscaping shelf: locked till Landscaping is learned.)
    if (mode === "game" && item.kind === "tool") return canLandscape() ? null : { tech: LANDSCAPING, label: techOf(LANDSCAPING)!.label };
    if (mode !== "game" || (item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop")) return null;
    const look = lockedLook(item);
    if (look) return { tech: look, label: "label" in item && typeof item.label === "string" ? item.label : techOf(look)!.label };
    for (const id of thingsFor(item as ThingItem).keys()) {
      const tech = ruleOf(id)?.tech;
      if (tech && !progress.knows(id)) return { tech, label: ruleOf(id)!.label };
    }
    return null;
  }

  /** A train item in a look whose blueprint isn't learned yet (a dining car, an express engine): that blueprint. */
  function lockedLook(item: { kind: string; looks?: readonly CarLook[] }): string | null {
    if (item.kind !== "train") return null;
    for (const look of item.looks ?? []) {
      const tech = LOOK_TECH[look];
      if (tech && !progress.learned.has(tech)) return tech;
    }
    return null;
  }

  /** Game mode: how many of a track piece the player could put down now (0 if not learned); see `pieceStock`. */
  const pieceStock = (type: PieceTypeId): number => supplyOf(progress, game.world, type);
  /** Game mode: a track piece not learned yet, as the tray says it, or null. */
  const pieceUnlearned = (type: PieceTypeId): string | null => unlearnedOf(progress, type);

  /** Why `added` more road squares can't go down now (coins short for those beyond the box), or null. */
  function roadRefusal(added: number): string | null {
    const price = roadsPrice(progress.roads, roadsOnMap(game.landscape.grid), added);
    return price > progress.coins ? roadShortText(price, progress.coins) : null;
  }

  /**
   * Road squares on the map beyond those owned are bought (`ROAD_COINS` each), after a road edit, its undo or redo
   * (each checked first: `roadRefusal`). Taken up, they go back in the box, free to lay again, as track does.
   */
  function settleRoads(): void {
    const buy = roadsOnMap(game.landscape.grid) - progress.roads;
    if (buy > 0) {
      progress.roads += buy;
      progress.coins = Math.max(0, progress.coins - buy * ROAD_COINS);
      hud.setCoins(progress.coins);
      hud.toast(`Laid ${buy === 1 ? "a square of road" : `${buy} squares of road`}: ${buy * ROAD_COINS}🪙`, false, 2200);
    }
    hud.refreshTrayBadges();
  }

  /** The toy box on the tray (Game mode): how many of each are left. */
  function trayBadge(item: ThingItem | TrayItem | { kind: string }): { text: string; empty: boolean; attention?: boolean; craft?: boolean; locked?: boolean } | null {
    // A road piece: the squares in the box, or (none left) what the next one costs.
    if (item.kind === "road") {
      const spare = roadsSpare(progress.roads, roadsOnMap(game.landscape.grid));
      return spare > 0 ? { text: String(spare), empty: false } : { text: `${ROAD_COINS}🪙`, empty: false, craft: true };
    }
    // (A signal mark: free once Signals is learned, signals spec §4.)
    if (item.kind === "signal") return progress.knows("piece:signal") ? null : { text: "Locked", empty: true, locked: true };
    if (item.kind === "tool") return lockOf(item) ? { text: "Locked", empty: true, locked: true } : null;
    if (item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop") return null;
    const needs = thingsFor(item as ThingItem);
    if ([...needs.keys()].some((id) => !progress.knows(id)) || lockedLook(item)) return { text: "Locked", empty: true, locked: true };
    // (Free things, a crossing style among them once it's learned: no count.)
    if ([...needs.keys()].every(isFree)) return null;
    let n = Infinity;
    for (const [id, k] of needs) n = Math.min(n, Math.floor(progress.available(game.world, id) / k));
    // What the current goal asks to place, while none is on the map (the school for "Place a school by a town").
    // And a gift kit given and not on the map yet (Grand Central's, the Royal shed: a user couldn't find Grand Central's,
    // 2026-11-30): ringed till it's placed.
    const attention = n > 0 && "type" in item && (item.type === trayRing(goals.current(), game.world) || [...needs.keys()].some((id) => isGift(id) && inUse(game.world, id) === 0));
    // None left, but a workshop to make more: what one costs (taken from its yard on the spot).
    if (n === 0 && workshops(game.world).length > 0) {
      const lack = lacking(game.world, progress, needs);
      if (lack.size > 0) {
        const cost = costOf(lack);
        return { text: trayCostTag(cost.goods, cost.coins), empty: false, craft: true };
      }
    }
    return { text: String(n), empty: n === 0, ...(attention ? { attention } : {}) };
  }

  /**
   * A school's yard wears what it has grown into with its town (spec §1): a schoolhouse; a college once College is
   * learned and its town is a town; a library (its wing) beside a city. Each the catalogue's model, built on first ask
   * and drawn at a size that fits the yard (the yards are drawn again once it's in, a stand-in till then). The yards are
   * drawn again when a school's grade changes (`schoolGradesKey`), never per frame.
   */
  const SCHOOL_MODELS = { house: { asset: "bldg-school", scale: 1 }, college: { asset: "bldg-college", scale: 0.84 }, wing: { asset: "bldg-library", scale: 0.8 } };
  function schoolHouse(role: string, depot?: DepotState): { parts: PropModel["parts"]; scale: number } | null | undefined {
    if (role !== "school") return null;
    const grade = depot && mode === "game" ? schoolGrade(game.world, depot, progress.learned) : null;
    const { asset, scale } = grade?.wing ? SCHOOL_MODELS.wing : grade?.college ? SCHOOL_MODELS.college : SCHOOL_MODELS.house;
    // (A clock's model bare of its hands: they're drawn apart, at the real time, by `ClockView`.)
    const key = drawnKey(asset);
    const m = game.propLibrary.model(key);
    if (m === undefined)
      void game.propLibrary.load(key).then(
        () => {
          game.depotView.setWorld(game.economy, game.layout);
          game.invalidate();
        },
        () => {},
      );
    return m && { parts: m.parts, scale, ...(CLOCK_ASSETS.has(asset) ? { clock: modelKey(asset) } : {}) };
  }

  /**
   * A catalogue model for an industry's yard (the dairy's, the bakery's, the orchard's trees): loaded on first use, then
   * the yards are drawn again once (never per frame).
   */
  function yardModel(asset: string): { parts: PropModel["parts"] } | null | undefined {
    const m = game.propLibrary.model(asset);
    // (Each asset waited for once, however many yards ask for it while it loads; the yards drawn again once when the
    // last of those loading is in, not once an asset and a yard: each `setWorld` builds every yard on the map.)
    if (m === undefined && !yardsLoading.has(asset)) {
      yardsLoading.add(asset);
      const done = () => {
        yardsLoading.delete(asset);
        if (yardsLoading.size > 0) return;
        game.depotView.setWorld(game.economy, game.layout);
        game.invalidate();
      };
      void game.propLibrary.load(asset).then(done, done);
    }
    return m;
  }
  /** Catalogue models yards are waiting for (`yardModel`). */
  const yardsLoading = new Set<string>();

  /** Industries placed or moved: give new ones their depots, and redraw the yards where they stand. */
  let industryKey = "";
  /** How the yards look (`industriesChanged`), as last drawn: null, never drawn by it. */
  let industryLook: string | null = null;
  /** Each metro train's seconds since it last drew a coal (metro.ts). */
  const metroClock = new Map<number, number>();
  function industriesChanged(): void {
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
    game.depotView.building = schoolHouse;
    game.depotView.catalogueModel = yardModel;
    if (added || key !== industryKey) {
      if (look === industryLook) game.depotView.syncSites(game.economy, game.layout);
      else game.depotView.setWorld(game.economy, game.layout);
      industryLook = look;
      // (An open card's chain names the nearest places: one placed or taken up may change them.)
      if (key !== industryKey) interaction.redrawDepotCard();
    }
    // A town's station upgraded in place (or back, by undo): only its goods corner drawn again.
    else if (game.depotView.syncStations(game.economy, game.layout)) game.invalidate();
    // A depot given another track (or back, by undo): only its crane drawn again, spanning them all.
    if (game.depotView.syncTracks(game.economy, game.layout)) game.invalidate();
    // Halts named as they became stops (or named afresh for another town): their boards.
    game.syncHaltBoards();
    industryKey = key;
    // Industries work as fast as what's around them allows: recounted when they move or the land changes.
    // (Props too: trees planted from Nature count for a harvester.)
    // (And powered yards, Game mode's sparks: a yard with one works `POWERED_RATE` times as fast.)
    const grid = mode === "game" ? powerOf(game.world) : null;
    const rateKey = `${key}#${game.landscape.grid.revision}#${game.world.props.version}#${mode === "game" ? upgradeKey(progress) : ""}#${grid ? [...grid.current.yardsOn].join(",") : ""}`;
    if (rateKey !== rateKeyShown) {
      rateKeyShown = rateKey;
      if (updateRates(game.world, grid ? (role, d) => boostOf(progress, role) * (grid.yardOn(d.id) ? POWERED_RATE : 1) : undefined)) game.invalidate();
    }
    hud.refreshTrayBadges();
    // A school placed (or taken up), or grown with its town: tier 3 may open, study may go faster, and the pill shows
    // (or says to pick research), or goes.
    if (mode === "game") syncLandmarks();
    refreshPill();
  }
  let rateKeyShown = "";

  const workshopPanel = new WorkshopPanel(hud.depotExtra, {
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
      const row = keepRowsOf(d).find((r) => r.kind === kind);
      if (!row) return;
      game.economy.setKeep(d.id, kind, step === "auto" ? null : row.n + step);
      showWorkshop();
      scheduleSave();
    },
  }, hud.depotYard);
  /**
   * The workshop's keep steppers: planks (the game's own: its spare, `yardSpare`), and iron once a foundry's known or
   * the yard holds some (the game's own: all of it).
   */
  function keepRowsOf(d: DepotState): KeepRow[] {
    const cap = capAt(d);
    const rows: KeepRow[] = [];
    const planks = d.keeps[CARGO.planks.index];
    rows.push({ kind: "planks", label: "planks", n: Math.min(cap, planks ?? yardSpare.planks), set: planks !== null, max: cap, auto: "Auto" });
    if (progress.knows("piece:depot-foundry") || d.piles[CARGO.iron.index] > 0) {
      const iron = d.keeps[CARGO.iron.index];
      rows.push({ kind: "iron", label: "iron", n: iron ?? cap, set: iron !== null, max: cap, auto: "All" });
    }
    return rows;
  }
  // The Research picker: the whole tree, each blueprint researched at a school. Its code is loaded the first time it's
  // opened (`setBoardOpen`); till then `board` stands in, shut. (By `lazy`: a fetch that fails, offline or a tab older
  // than the build served, says so and the next tap tries again. A flag of its own once stayed "loading" after a failed
  // fetch, and Research never opened again till a reload.)
  const boardLazy = lazy(async () => new (await loadBlueprintBoard()).BlueprintBoard(document.body, boardHandlers), (e) => lazyFailed(e));
  const board = {
    get open(): boolean {
      return boardLazy.now?.open ?? false;
    },
    pictureCame: (key: string) => boardLazy.now?.pictureCame(key),
  };
  const boardHandlers: BlueprintBoardHandlers = {
    pick: (id) => picked(id, toggleQueue),
    now: (id) => picked(id, startNow),
    close: () => setBoardOpen(false),
    picture: (key) => thumbnails.get(key),
    // A kit's, a prop's or a car's picture is drawn on demand if it isn't yet, as for the tray (the cars' and the other
    // pieces' are drawn at start-up, or with Game mode's models), before the tray's; none once the board's shut ([]).
    needPictures: (keys) =>
      wantPictures(
        keys.flatMap((k): TrayItem[] => {
          if (k.startsWith("prop:")) return [{ kind: "prop", asset: k.slice(5), label: "" }];
          if (k.startsWith("train:")) return TRAIN_ITEMS.filter((t) => trayKey(t) === k);
          const type = k.slice(6) as PieceTypeId;
          return k.startsWith("piece:") && kitOf(type) ? [{ kind: "piece", type, label: "" }] : [];
        }),
        "board",
      ),
  };

  /**
   * The growth menu: a bottom sheet with the first town's offer waiting ("Larkfield grew! Pick one", three cards), one
   * tap to take a card. Closed, the offer keeps (the badge and the growth toast open it again).
   */
  const sheet = new GrowthSheet(document.body, {
    take: (i) => {
      const o = progress.offers[0];
      const card = o?.cards[i];
      if (!card) return;
      const took = takeCard(progress, game.world, 0, i);
      if (!took) return;
      if (card.kind === "boost" || card.kind === "rare") {
        // Goods into the research: schools take less now (routed trains plan again), and the pill moves.
        game.economy.acceptsChanged();
        refreshPill();
      }
      if (card.kind === "planks") game.invalidate(); // (the yard's pile grows)
      if (card.kind === "crate" || card.kind === "wagon") hud.refreshTrayBadges();
      hud.setCoins(progress.coins);
      note({ kind: "milestone", text: `${o.from}'s reward: ${took.taken ?? took.amount}${card.kind === "crate" ? ` (${took.line})` : ""}` }, 3200);
      audio.chime();
      if (board.open) refreshBoard();
      save();
      cloud?.edited(mode);
      // The next offer waiting, if any; else the sheet closes.
      if (progress.offers.length > 0) refreshRewards();
      else closeRewards();
    },
    close: () => closeRewards(),
    reopen: () => openRewards(),
  });
  /** Open the growth sheet on the first offer waiting (none: nothing). */
  function openRewards(): void {
    if (mode !== "game" || progress.offers.length === 0) return;
    if (board.open) setBoardOpen(false);
    if (mapCtrl.open) mapCtrl.close(false);
    interaction.clearSelection();
    hud.hideCards();
    sheetView();
  }
  function closeRewards(): void {
    sheet.show(null);
    sheet.setWaiting(mode === "game" ? progress.offers.length : 0);
  }
  /** The sheet (if open) and the badge, as the offers stand now. */
  function refreshRewards(): void {
    if (sheet.open) sheetView();
    else sheet.setWaiting(mode === "game" ? progress.offers.length : 0);
  }
  function sheetView(): void {
    if (progress.offers.length === 0) return closeRewards();
    const o = progress.offers[0];
    sheet.show({ title: sheetTitle(progress.offers), cards: o.cards.map((c) => cardView(progress, game.world, c)), more: progress.offers.length - 1 });
    sheet.setWaiting(progress.offers.length);
  }

  /** A blueprint learned. `next`: the research the queue moved on to (`researched`), named in the same toast. */
  function learned(id: string, next?: string): void {
    // Delivery vans: each station serving a town off the line by road gets its van now.
    if (id === "vans") deliveryVans.sync();
    if (id === "buses") buses.sync();
    if (id === "tunnels") game.setTunnels(true);
    const makes = unlocksOf(id).filter((t) => !isGift(t) && !isFree(t)).map((t) => ruleOf(t)!.label);
    const t = techOf(id)!;
    // Signals bring a second engine (into the toy box): a passing loop with signals lets two trains share the line.
    const gift = learnGift(progress, id);
    // (The HUD's clock, if this opens a speed (Clockmaker): shown now, not at the once-a-second sync, which a slow page's
    // frames starve: on CI it came more than 5 s after.)
    syncSpeed();
    // A College or a University (tech tree 3): a school may have just become one (`schoolLandmarks`).
    if (mode === "game" && (id === "college" || id === "university")) syncLandmarks();
    const present = gift.length > 0 ? ` · Present: ${describeThings(gift)}` : "";
    // A goal it opens is named ("Run two trains at once" opened unseen behind the current goal), with where the
    // second engine is, or that one's to be made.
    const opened = goals.openedBy(id, progress.learned);
    const tip = opened.some((g) => g.id === "two-trains") ? secondEngineTip(progress.available(game.world, "car:engine"), progress.owned.get("car:engine") ?? 0) : "";
    // (A feature says how to start using it: audit F4, "Tap a train, then Plan a route".)
    const goalLine = opened.length > 0 ? `New goal: ${opened.map((g) => g.title).join(", ")}${tip ? `. ${tip}` : ""}` : "";
    // A system with a tip (feature-tips.ts) says how to start using it, once, on its toast (the tip then waits under the goals).
    const tipText = tipFor(id)?.text;
    const said = learnedText({ label: t.label, makes: makes.length > 0 ? makesLine(makes) : "", how: t.how, blurb: t.blurb, present, goal: goalLine, tip: tipText, next: next && techOf(next)?.label });
    // Two News lines (what was learned, then the goal it opens), one toast saying both (and what's studied next).
    note({ kind: "milestone", text: said.line }, 3800, true);
    if (goalLine) note({ kind: "milestone", text: goalLine }, 0, true);
    if (mode === "game") hud.toast(said.toast, true, goalLine || next || said.tipped ? 5200 : 3800);
    // A place's blueprint: plain buildings already standing in its model become it, free (game/places.ts).
    if (mode === "game") openPlaces(id);
    // An upgrade takes effect at once: industries' rates and the cranes.
    applyCranes(game.economy, progress);
    industriesChanged();
    audio.chime();
    hud.refreshTrayBadges();
    hud.trayLearned();
    game.invalidate();
    refreshBoard();
    // The goals card at once: a goal it opened counts (and "Research Signals to unlock a goal" goes).
    if (opened.length > 0) checkGoals(true);
    // Old industries' ruins it opens: the nearest is named, to restore.
    ruinOpened(id);
    save();
    cloud?.edited(mode, "progress");
  }

  /** The school research goods go to: one beside a town, by name ("Larkfield school"), or null if none is placed. */
  function schoolName(): string | null {
    // (The research under way must be studied at a College or a University: the school that is one.)
    const schools = game.economy.allDepots().filter((x) => x.role === "school");
    const d = schools.find((x) => atSchool(game.world, x, progress)) ?? schools[0];
    return d ? placeName(game.world, d.id) : null;
  }
  /** Is a school placed (a lookup over the depots, which are kept in a list till the track changes)? */
  function hasSchool(): boolean {
    return game.economy.allDepots().some((x) => x.role === "school");
  }

  /**
   * A research's button in the picker (#14): `toggleQueue` (it starts, joins the queue, or is taken out of it) or
   * `startNow` (one in the queue swaps in for the one under way). The card and the pill show it; a toast only when
   * taking one out took others that need it too ("Removed Mills and Bakery too").
   */
  function picked(id: string, how: (p: Progress, id: string) => unknown): void {
    if (!hasSchool()) return;
    if (how === toggleQueue && queuePlace(progress.research, id) > 0) {
      // Taken out of the queue, with every queued one that needs it: say which went too.
      const also = dequeue(progress, id);
      if (also.length > 0) hud.toast(removedText(also), false, 3500);
    } else if (!how(progress, id)) return;
    // What schools take has changed: routed trains plan again.
    game.economy.acceptsChanged();
    hud.setCoins(progress.coins);
    refreshBoard();
    refreshPill();
    scheduleSave();
  }

  /**
   * The HUD's research pill, redrawn only when what it shows may have changed (a pick, a delivery, a second of study,
   * a school placed, coins while one waits for them): asked on the workshop's clock and on those events, never per frame.
   */
  function refreshPill(): void {
    if (mode !== "game") {
      pillKeyShown = "";
      pillFor = null;
      hud.setResearchPill(null);
      return;
    }
    const school = hasSchool();
    const key = pillKey(progress, school);
    if (key === pillKeyShown && pillFor === progress) return;
    pillKeyShown = key;
    pillFor = progress;
    hud.setResearchPill(pillView(progress, school));
  }

  /** A research finished: learned, with what it brings, and the next one started if it could be. */
  function researched(id: string): void {
    game.economy.acceptsChanged();
    hud.setCoins(progress.coins);
    // (What's studied next is said in the learned one's toast: one toast, not two.)
    learned(id, progress.research.current ?? undefined);
    step(`learn:${id}`);
    // Nothing under way or up next: the school's idle, said once (a tap opens the picker). The pill and the school's
    // card show it from then on.
    const idle = idleNotice.finished(progress, id, schoolName());
    if (idle) hud.toast(idle, false, 6000, () => board.open || setBoardOpen(true));
  }
  const idleNotice = new IdleNotice();

  /** The school's card: the research's goods (got of needed), and what it's at. Its key changes with the research. */
  interaction.schoolCard = { key: () => schoolCardKey(progress), show: () => schoolCard(progress) };

  /** Open or close the Research picker; `on`: open on that card ("Show me" for a goal's research). */
  function setBoardOpen(open: boolean, on?: string): void {
    const boardImpl = boardLazy.now;
    if (open && !boardImpl) {
      // (Its code fetched the first time, then opened as asked: asks while it loads wait on it.)
      boardLazy.use(() => setBoardOpen(true, on));
      return;
    }
    if (!boardImpl) return refreshBoard();
    if (open && mapCtrl.open) mapCtrl.close(false);
    boardImpl.setOpen(open);
    if (open && on) boardImpl.focus(on);
    hud.root.classList.toggle("board-open", open);
    if (open) {
      interaction.clearSelection();
      hud.hideCards();
    }
    refreshBoard();
  }

  /**
   * What a blueprint makes, as the picker's ticket shows it: worked out once per blueprint (it never changes, and its
   * drawings are the bulk of the picker's view). Pieces (kits and industries among them) and props as their tray
   * pictures, as the tray shows them (a thing's id is its tray key); their drawings stand in till those are drawn. A car
   * as its tray card's picture (the car on its own, in its own look), its drawing standing in.
   */
  const makesCache = new Map<string, Station["makes"]>();
  function makesOf(t: (typeof TECHS)[number]): Station["makes"] {
    let makes = makesCache.get(t.id);
    if (makes) return makes;
    makes = unlocksOf(t.id).map(blueprintMake);
    if (t.feature) makes.push({ label: t.feature.label, icon: `<span class="bp-feature">${t.feature.icon}</span>` });
    if (makes.length === 0) makes.push({ label: t.brings, icon: `<span class="bp-feature">✨</span>` });
    makesCache.set(t.id, makes);
    return makes;
  }

  /**
   * A station's `makes`, worked out when the board first reads it (only the selected ticket shows them, and the
   * pictures for every blueprint were 40 ms of the first tap at 4× CPU): a getter, left out of the board's keys and of
   * spreads (not enumerable).
   */
  function withMakes(station: Station, t: (typeof TECHS)[number]): Station {
    Object.defineProperty(station, "makes", { get: () => makesOf(t), enumerable: false, configurable: true });
    return station;
  }

  function refreshBoard(): void {
    hud.setBoardButton(board.open);
    if (!board.open) return;
    boardKeyShown = boardKey();
    const school = schoolName();
    // The goal's research: the picker opens on it while nothing is under way, its button ringed (never picked for you).
    const goalTech = goals.current()?.blueprint;
    const seen = seenOf(progress);
    /** A need, and for a College or a University what to do for one: "a College: grow Larkfield into a town". */
    const needHow = (n: Need): string => {
      const level = n.kind === "landmark" ? (n.id === COLLEGE_SCHOOL_ID ? "college" : n.id === UNIVERSITY_SCHOOL_ID ? "university" : null) : null;
      return level ? `${describeNeed(n)}: ${schoolHowTo(game.world, progress.learned, level)}` : describeNeed(n) + needCount(progress, n);
    };
    const stations: Station[] = TECHS.map((t) => withMakes(stationOf(t), t));
    function stationOf(t: (typeof TECHS)[number]): Station {
      // (Its `makes` put on after, when it's asked for: see `withMakes`.)
      const makes: Station["makes"] = [];
      const requires = t.requires.map((n) => ({ text: describeNeed(n) + (n.kind === "count" && n.stat === "riders" ? ` (${progress.riders} so far)` : needCount(progress, n)), met: needMet(progress, n) }));
      // Its price is its research: every good brought to a school, and from tier 2 coins (left out once paid: one
      // started and set aside keeps them).
      const cost = costOfResearch(t.id, progress.learned);
      const price = costTag(cost.goods as Bag, progress.research.held.has(t.id) ? 0 : cost.coins) || "free";
      const base = { id: t.id, label: t.label, blurb: t.blurb, branch: t.branch, makes, needs: [...t.needs], seen: seen.get(t.id)!, price, cost: costWords(progress, t.id), unlocks: unlocksWords(t.id), requires };
      const state = cardState(progress, t.id);
      if (state === "learned") return { ...base, state };
      const research = researchCard(progress, t.id, school);
      if (research) return { ...base, state, research, ...(state === "next" ? { queued: queuePlace(progress.research, t.id) } : {}), ...(t.id === goalTech && state !== "researching" ? { goal: true } : {}) };
      const missing = t.needs.filter((n) => !progress.learned.has(n));
      const unmet = t.requires.filter((n) => !needMet(progress, n));
      const waits =
        missing.length > 0
          ? `Research ${missing.map((n) => techOf(n)!.label.toLowerCase()).join(" and ")} first`
          : unmet.length > 0
            ? `Needs ${unmet.map(needHow).join(" and ")}`
            : "Later";
      // Locked till you have the school it's studied at (tech tree 3): its tag says which.
      const gate = t.school && unmet.includes(SCHOOL_NEED[t.school]) ? (t.school === "university" ? "University" : "College") : undefined;
      // Else, with what it needs learned, the first thing it waits for (a city, goods delivered), not a price it can't
      // be bought for yet (QA 2026-11-05 #5).
      const other = !gate && missing.length === 0 ? unmet[0] : undefined;
      return { ...base, state: "locked" as const, waits, ...(gate ? { school: gate } : other ? { gate: other.kind === "delivered" && GOODS_ICON[other.good as CargoKind] ? `${GOODS_ICON[other.good as CargoKind]} ${other.n} ${other.good}` : needTag(other) + needCount(progress, other) } : {}) };
    }
    const focus = goalPick(progress, goalTech, school !== null);
    boardLazy.now?.show({
      stations,
      branches: BRANCHES.map((b) => ({ id: b.id, label: b.label, color: b.color })),
      ...(focus ? { focus } : {}),
    });
  }
  /**
   * What the open picker shows depends on (beyond a tray picture coming): see `pickerKey`. The workshop's clock rebuilds
   * it only when this changes.
   */
  function boardKey(): string {
    return pickerKey(progress, schoolName(), goals.current()?.id ?? "");
  }

  /** People coming to stations, on game time (see `simElapsed`). */
  const peopleSeconds: StudyClock = { at: null };
  /**
   * The time control (src/game/time-scale.ts): the speeds open (Clockmaker, Clock tower), the HUD's clock showing the
   * speed. Outside Game mode, or a speed no longer open, back to 1×. Cheap: called once a second and on a tap.
   */
  function syncSpeed(): void {
    const open = mode === "game" ? speedsOpen(progress, game.landscape.towns) : [1 as const];
    if (!open.includes(game.timeScale as 1)) game.timeScale = 1;
    hud.setSpeed(game.timeScale, open.length > 1, nextSpeed(game.timeScale, open));
  }
  // A phone too slow for the speed: a speed slower, said.
  game.onTooSlow = () => {
    game.timeScale = slower(game.timeScale);
    hud.toast(`Your phone is working hard: back to ${game.timeScale}×`, false, 3600);
    syncSpeed();
  };

  // The workshop's clock: a few times a second, not every frame (it runs while nothing on screen moves).
  const CRAFT_STEP = 0.25;
  /** The research's study clock, on the world's game time (see `simElapsed`). */
  const studyClock: StudyClock = { at: null };
  /**
   * The workshop's and the harbour boats' clocks, on game time too: a hidden tab (no frames, so no game time) or a
   * paused game makes nothing and trades nothing, as its trains deliver nothing (cloud saves: two devices both earning
   * only when both are in view).
   */
  const craftClock: StudyClock = { at: null };
  const harbourClock: StudyClock = { at: null };
  /**
   * What the map gives research, from the map: the towns' landmarks, a school beside a city (tier 3), and how fast the
   * schools study (a college: twice as fast). Asked when industries, towns or what's learned change, not per frame.
   */
  function syncLandmarks(): void {
    progress.landmarks.clear();
    for (const id of landmarksAt(game.world, progress.learned)) progress.landmarks.add(id);
    setSpeed(progress, researchSpeed(game.world, progress.learned));
  }
  setInterval(() => {
    syncSpeed();
    if (mode === "game" && board.open && boardKey() !== boardKeyShown) refreshBoard();
    if (mode === "game") refreshPill();
    showDate();
    // The growth sheet, while it's open: its cards say what they'd give now (the yards fill, the research moves on);
    // closed, the badge's count. (Written only when what they show changes.)
    if (mode === "game") refreshRewards();
    // Research: the study clock, and Next up starting once its coins are in (a few lookups when nothing happens). Study
    // runs on game time (the trains' clock), not this timer's; read on every step so time off the game isn't counted.
    const studied = simElapsed(studyClock, game.simSeconds);
    if (mode === "game" && playing && !game.paused) {
      const coins = progress.coins;
      const was = progress.research.current;
      const done = researchTick(progress, studied);
      if (progress.coins !== coins) hud.setCoins(progress.coins);
      if (done) researched(done);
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
    showWorkshop();
    // Planks leave the yard when an order starts: draw the pile going down (only then, not on every step).
    if (made || progress.making !== wasMaking) game.invalidate();
    if (!made) return;
    // (A second engine before Signals: what it can't do yet, as when it's made from the tray.)
    const said = madeText(progress, made, thingLabel(made));
    hud.toast(said, true, said.length > 40 ? 3600 : 2400);
    audio.chime();
    hud.refreshTrayBadges();
    scheduleSave("progress");
  }, CRAFT_STEP * 1000);
  // Passengers (Game mode): people turn up at stations, coaches carry them, fares are paid, and the passenger line of
  // blueprints is learned as you carry more.
  const peopleClock = new Map<number, number>();
  const counters = new Counters();
  const warnedHeavy = new Set<number>();
  // Harbours (Game mode): boats call by themselves and buy what's on the quay.
  const harbourTrade = new HarbourTrade();
  // Airports' planes (late-game spec A1): their clocks are game time, moved on once a second; the view poses the
  // planes from them on frames drawn anyway.
  const airports = new Airports();
  /** The airports the view draws planes for, kept till the map's pieces change. */
  let airportsAt: { key: string; list: AirportAt[] } = { key: "", list: [] };
  game.planeSource = {
    airports: () => {
      if (mode !== "game") return [];
      const key = `${game.layout.revision}|${game.economy.allDepots().length}`;
      if (key !== airportsAt.key) {
        const list: AirportAt[] = [];
        for (const d of airportsOf(game.world)) {
          const piece = game.layout.getPiece(d.pieceId)!;
          list.push({ id: d.id, pose: piece.pose, y: piece.y });
        }
        airportsAt = { key, list };
      }
      return airportsAt.list;
    },
    phase: (id) => airports.phase(id, airports.lastUpdate < 0 ? 0 : game.simSeconds - airports.lastUpdate),
    place: planePose,
  };
  // Airships at masts (late-game spec B1): their tours by the game's clock, moved on once a second.
  const airships = new Airships();
  let mastsAt: { key: string; list: MastAt[] } = { key: "", list: [] };
  /** A mast's sights (counted as its tour takes off, and for its card while it's open). */
  const sightsOf = (d: DepotState) => {
    const piece = game.layout.getPiece(d.pieceId)!;
    return tourSights(game.world, yardPoint(piece.pose, MAST.t, MAST.l));
  };
  game.shipSource = {
    masts: () => {
      if (mode !== "game") return [];
      const key = `${game.layout.revision}|${game.economy.allDepots().length}`;
      if (key !== mastsAt.key) {
        const list: MastAt[] = [];
        for (const d of mastsOf(game.world)) {
          const piece = game.layout.getPiece(d.pieceId)!;
          list.push({ id: d.id, pose: piece.pose, y: piece.y });
        }
        mastsAt = { key, list };
      }
      return mastsAt.list;
    },
    phase: (id) => airships.phase(id, airships.lastUpdate < 0 ? 0 : game.simSeconds - airships.lastUpdate),
    radius: TOUR_RADIUS,
    height: TOUR_HEIGHT,
  };
  // River barges (Game mode): the player's boats, their cards and planning (src/ui/water-controls.ts).
  water = attachWater({
    game,
    hud,
    interaction,
    progress: () => progress,
    isGame: () => mode === "game",
    saved: () => scheduleSave(),
    paid: () => scheduleSave("progress"),
    shipLaunched: (from, after, heading) => {
      if (mode !== "game") return -1;
      const e = harbourTrade.welcome(game.world, progress, from, after);
      if (!e || e.kind !== "arrive") return -1;
      game.boats.arrive(e.depotId, e.way, e.seconds ?? BOAT_SAIL, true, e.after ?? 0, heading);
      return e.depotId;
    },
    history: (boatId) => historySheet.use((s) => s.show(`boat:${boatId}`)),
  });
  // Secrets on the map (Game mode): found by laying track to them, their cards, midsummer (src/ui/secret-controls.ts).
  secrets = attachSecrets({
    game,
    hud,
    interaction,
    progress: () => progress,
    found: () => {
      audio.chime();
      scheduleSave();
    },
    layoutChanged: () => onChange(),
    // A wonder's stage started (coins paid) or done: the News, the chime; its day (the last) flies there (game/wonders.ts).
    // A built wonder's treats in for the month: its bonus paid (game/wonders.ts `payOrder`).
    treatsPaid: (_site, coins) => {
      progress.coins += coins;
      hud.setCoins(progress.coins);
      audio.chime();
      scheduleSave();
      scheduleSave("progress");
      cloud?.edited(mode, "progress");
    },
    wonderChanged: (site, done) => {
      const w = wonderAt(site);
      if (done && w) {
        const at = frameToWorld(frameOf(site.piece), 0, 0);
        if (done.last) {
          note({ kind: "milestone", text: `${w.icon} ${w.day}`, place: at }, 6000, true);
          // Its day: the scene, once (game/wonder-day.ts); played before (an old save's), just the camera there.
          if (!wonderDay.play(site)) flyTo(at);
        } else note({ kind: "milestone", text: `${w.icon} The ${w.name}: ${w.stages[done.stage].name.replace(/^The /, "the ")} built`, place: at }, 4200);
        audio.chime();
        checkGoals(true);
      }
      scheduleSave();
      scheduleSave("progress");
      cloud?.edited(mode, "progress");
      game.invalidate();
    },
  });
  function passengersOn(): void {
    peopleClock.clear();
    harbourTrade.reset();
    counters.reset(game.economy);
    applyCranes(game.economy, progress);
    attachEngines(game.world, () => progress.learned.has("boilers"));
    // Goods brought to a school go into the research (saved soon after: a train brings them in a burst).
    attachResearch(
      game.economy,
      () => progress,
      () => {
        refreshPill();
        scheduleSave("progress");
      },
      (d, id) => schoolTakesFor(game.world, d, progress.learned, id),
    );
    attachPassengers(
      game.world,
      () => progress,
      (_fare, from, to) => {
        hud.setCoins(progress.coins);
        scheduleSave("progress");
        // (A rider through a city building Grand Central counts toward its last stage: src/game/grand.ts.)
        if (game.economy.grandPlans.size > 0 && countRider(game.world, from.townId, to.townId)) grand.advance();
        // (A tourist trip to a secret is counted on its site, in the land: saved with the world.)
        if (secretOfStop(game.world, to)) scheduleSave();
      },
      // (Visitors' seasons go by the railway's calendar.)
      () => dateOf(game.simSeconds).month,
      () => dateOf(game.simSeconds).year,
    );
  }
  /** Planks kept for the workshop: it holds fewer than its waiting tray order needs (`orderPlanks`; worked out once a second). */
  let planksKept = false;
  const keepPlanks = (kind: string) => kind === "planks" && planksKept;
  /** Planks the yard keeps with no order: enough for the next industry (`shopSpare`; worked out once a second). */
  let yardSpare = shopSpare(progress);
  /** What the workshop's yard takes while a town on the line wants planks: its order's, or the spare (`yardKeeps`). */
  /**
   * The yard's own keep amount (its card's stepper, `DepotState.keeps`) or, not set, the game's: planks, the spare; other
   * goods, none (it takes them all). A waiting order's planks still come first (`yardKeeps`).
   */
  const shopKeeps = (kind: CargoKind, d: DepotState) => {
    const set = d.keeps[CARGO[kind].index];
    return kind === "planks" ? yardKeeps(progress, set ?? yardSpare.planks) : set;
  };
  /** Stone the workshop takes from trains: only as much as a harbour's price still needs there (`shopOwes`). */
  const owes = (kind: CargoKind) => shopOwes(game.world, progress, kind);
  /** Was some owed at the last look (routed lines plan again when that changes: a blueprint learned, a price paid, a harbour built or restored). */
  let owing = false;
  function updatePlanksKept(): void {
    game.economy.reserved = mode === "game" ? keepPlanks : null;
    game.economy.shopKeeps = mode === "game" ? shopKeeps : null;
    game.economy.owes = mode === "game" ? owes : null;
    const owingNow = mode === "game" && shopOwing(game.world, progress);
    if (owingNow !== owing) {
      owing = owingNow;
      game.economy.acceptsChanged();
    }
    if (mode !== "game" || workshops(game.world).length === 0) {
      planksKept = false;
      return;
    }
    planksKept = keepsForOrder(progress, workshopStock(game.world).planks ?? 0);
    // (Cached by its inputs: blueprints learned, the map's pieces, the goal, the research.)
    yardSpare = shopSpare(progress, game.world, goals.current()?.id ?? null);
  }

  setInterval(() => {
    updatePlanksKept();
    if (playing && !game.paused) storeToasts();
    // Delivery vans' runs: worked out again only after the land, the track or what's learned changed.
    deliveryVans.sync();
    const sailed = simElapsed(harbourClock, game.simSeconds);
    if (mode !== "game" || !playing || game.paused || sailed <= 0) return;
    for (const e of harbourTrade.update(game.world, progress, sailed)) {
      if (e.kind === "arrive") game.boats.arrive(e.depotId, e.way, e.seconds ?? BOAT_SAIL, e.ship, e.after ?? 0);
      else if (e.kind === "leave") game.boats.leave(e.depotId, e.way, BOAT_SAIL);
      else if (e.kind === "gone") game.boats.remove(e.depotId);
      else if (e.kind === "bought") {
        hud.setCoins(progress.coins);
        const why = e.short === "room" ? "the quay was full" : "too few coins";
        const got = `A boat brought ${describeGoods(e.goods)}: −${e.coins} coins`;
        // An order that all went back is a refusal (a plain toast); a delivery is logged quietly.
        // (A standing order that went back again for the same reason isn't said again: the card says it.)
        if (total(e.goods) === 0) {
          if (!e.quiet) hud.toast(`Your order went back: ${why}`, false, 3200);
        }
        // (A full order is routine, not news: only one cut short is, as a problem to see to.)
        else if (e.short) note({ kind: "event", key: `bought:${e.depotId}`, qty: e.coins, text: "", place: depotPlace(e.depotId), format: () => `${got} (the rest went back: ${why})` });
        scheduleSave("progress");
      } else if (e.kind === "caught") {
        // (A catch is routine, as a delivery is: the fish on the quay show it.)
        scheduleSave("progress");
      } else if (e.kind === "sold") {
        hud.setCoins(progress.coins);
        // (Goods sold to a boat are routine, as deliveries are: the coins show it, the News doesn't.)
        scheduleSave("progress");
      }
    }
    // Airships take off with their riders, and land: each rider pays the tour's fare.
    for (const t of airships.update(game.world, progress, game.simSeconds, sightsOf)) {
      hud.setCoins(progress.coins);
      note({ kind: "event", key: `tour:${t.depotId}`, qty: t.paid, text: "", place: depotPlace(t.depotId), format: () => `An airship tour landed: ${t.riders} rider${t.riders === 1 ? "" : "s"}, +${t.paid} coins` });
      scheduleSave("progress");
    }
    // Planes land at airports: the lounge flies off (paying), visitors get off for the trains.
    for (const v of airports.update(game.world, progress, game.simSeconds)) {
      if (v.paid > 0) {
        hud.setCoins(progress.coins);
        note({ kind: "event", key: `flew:${v.depotId}`, qty: v.paid, text: "", place: depotPlace(v.depotId), format: () => `A plane took ${v.flew} rider${v.flew === 1 ? "" : "s"}: +${v.paid} coins` });
      }
      if (v.paid > 0 || v.visitors > 0) scheduleSave("progress");
    }
    // The player's boats move on, drop and pick up.
    water?.tick(sailed);
    // What's been done (logs cut, loads moved, goods delivered) toward the blueprints that ask for it.
    // (The picker shows the counts only as requirements met, or riders: the workshop's clock sees those in its key.)
    counters.collect(game.economy, progress);
    // A train set going that's too heavy for its engines says so, once.
    for (const t of game.sim.trains()) {
      const id = t.id;
      const why = t.cars.some((c) => c.kind === "engine" && c.lever !== 0) ? tooHeavy(game.world, t) : null;
      if (why && !warnedHeavy.has(id)) hud.toast(why, false, 4200);
      if (why) warnedHeavy.add(id);
      else warnedHeavy.delete(id);
    }
    // (On game time: at 2× people come twice as fast, as everything else does.)
    const gameSeconds = simElapsed(peopleSeconds, game.simSeconds);
    // (A town with a powered radio mast sends more: src/game/radio.ts. The towns counted again only when the power or
    // the props change.)
    peopleArrive(game.world, progress, gameSeconds, peopleClock, radioBoost());
    // Secrets: midsummer at the stones, an open card's trips.
    secrets?.tick();
    // The circus (late-game spec K1): a show opens where its train stands at a town, and closes after three months.
    if (mode === "game" && progress.learned.has("circus")) tickCircus();
    // Town fairs: a month of stalls, a year of its smile, counted on game time (src/game/fairs.ts).
    if (mode === "game" && fairsCounting(game.world)) tickFairs(sailed);
    // Engines in the works for an overhaul, counted on game time (src/game/overhauls.ts).
    if (mode === "game" && anyInWorks(game.world)) tickOverhauls(sailed);
    // The Royal Train: its shed, and its visits to Cities, on game time (src/game/royal.ts).
    // (Only once a grand project's on the map: the Royal Train is one's reward. A few pieces and trains looked at.)
    if (mode === "game" && (game.economy.royalShed || game.economy.grandPlans.size > 0 || game.economy.royalVisits.size > 0)) tickRoyal(sailed);
    // The World's Fair wheel's tickets, each month, and its fair week (src/game/grand.ts).
    if (mode === "game" && game.economy.grandPlans.size > 0) grand.tick();
    // Sparks: a power station's coal may have run out (or come), a train put on or away (src/game/power.ts).
    syncPower();
    // Metro trains draw power: a coal from a power station now and then, as they run (not while paused: they stand,
    // though they keep their speed for after). On game time too.
    if (!game.paused) metroDraw(game.world, gameSeconds, metroClock);
    // (A town grown out over a line two levels down: those squares weren't dug for it, so nothing's paid.)
    if (mode === "game") settleDigging(progress, squaresDugUnder(game.world), false);
    // A bus at a station's stop goes for the people waiting in its town off the line.
    if (mode === "game" && !game.paused) buses.update();
    // (Placed again only when what the towns have had or the land changed: a key compared, else nothing.)
    townCars.sync();
    // (Nothing else may be drawing: new arrivals redraw their platform themselves.)
    showWaiting();
  }, 1000);

  /** Warehouses a hand-run train has been told about (this session): each says why it trades nothing, once. */
  const storesTold = new Set<number>();
  /** Workshops a routed train passing with planks (no stop there) has been told about (this session), once each. */
  const shopsTold = new Set<number>();
  /**
   * A hand-run train with wagons beside a warehouse: it trades nothing there (only routed trains do), so a toast says
   * why and what to do, once per warehouse; and a routed train passing a workshop that isn't one of its stops, with
   * planks the workshop would take, once per workshop. Once a second: a lookup per bogie of each train.
   */
  function storeToasts(): void {
    for (const t of game.sim.trains()) {
      const d = game.economy.storeItSkips(t.id);
      if (!d || storesTold.has(d.id) || game.economy.routeOfTrain(t)) continue;
      storesTold.add(d.id);
      hud.toast(STORE_NO_ROUTE, false, 4200);
    }
    // A routed train passing the workshop with planks, no stop there: it keeps them (once per workshop).
    for (const { id } of game.sim.trains()) {
      const kept = game.economy.keptAt(id);
      if (!kept || kept.why !== "not-stop" || kept.depot.role !== "workshop" || shopsTold.has(kept.depot.id)) continue;
      shopsTold.add(kept.depot.id);
      hud.toast(keptText(kept.why, kept.kind, "workshop", "the workshop"), false, 4200);
    }
  }

  /** The peg dolls on each platform are the people waiting (Game mode, once coaches are known; else the usual few). */
  function showWaiting(): void {
    const live = mode === "game" && progress.learned.has("passengers");
    // (At its station: a halt's people aren't drawn.)
    for (const d of game.economy.allDepots()) if (d.role === "town" && game.world.stations.get(d.townId) === d.pieceId) game.setWaiting(d.townId, live ? d.waiting : null);
  }

  // A town's card (Game mode): its ledger (src/game/town-ledger.ts), drawn again only when its key changes. Its station
  // row says who is waiting for a coach.
  const ledgerContext: LedgerContext = { learned: progress.learned, room: null, carried: 0, van: { line: (d) => deliveryVans.cardLine(d), key: (d) => deliveryVans.cardKey(d) }, bus: { line: (d) => buses.cardLine(d), key: (d) => buses.cardKey(d) } };
  const ledgerOf = (): LedgerContext => {
    ledgerContext.learned = progress.learned;
    ledgerContext.carried = progress.riders;
    ledgerContext.room = progress.learned.has("passengers") ? waitingCap(progress) : null;
    return ledgerContext;
  };
  const townCard = {
    // (Its station's upgrade row follows the track, the land and what's learned: drawn again when they change.)
    key: (d: DepotState) => {
      const town = townOfDepot(d);
      const places = town ? Math.imul(placeRowKey(game.world, progress, town), 31) + grandRowKey(game.world, progress, town.id) : 0;
      return (Math.imul(Math.imul(ledgerKey(game.world, d, ledgerOf()), 31) + (canUpgrade(d) ? game.layout.revision * 7919 + game.landscape.grid.revision : 0), 31) + places) | 0;
    },
    show: (d: DepotState) => showTownCard(d),
  };

  /**
   * The open town card's tab, the project picked on its Projects pane, and whether its Start is ringed (the Journal
   * brought the player here for it): kept while the card's drawn again, set afresh when a card opens (`want`: what the
   * Journal asked for, else the tab of its Next up). See docs/agents/city-card-proposals.md, direction B.
   */
  const townView = { depot: -1, tab: "grow" as TownTab, pick: null as string | null, ring: false, want: null as { depot: number; tab: TownTab; pick?: string; ring?: boolean } | null };

  /** Draw a town's card: its header and tabs (Grow, Build, Projects, Station), Next up, and each tab's pane. */
  function showTownCard(d: DepotState): void {
    const v = townLedger(game.world, d, ledgerOf());
    if (!v) return;
    const town = townOfDepot(d);
    // (A card just opened is empty: `showDepotCard` cleared it. One drawn again keeps its tab.)
    const fresh = hud.depotExtra.childElementCount === 0 || townView.depot !== d.id;
    const level = town ? statusOf(game.world, town.id).level : 0;
    const game_ = mode === "game" && !!town;
    const places = game_ ? placeRow(game.world, progress, town!, level) : null;
    const grandOn = game_ && (level >= GRAND_LEVEL - 1 || [...game.economy.grandPlans.values()].some((p) => p.townId === town!.id));
    const tiles = grandOn ? grandRow(game.world, progress, town!, level) : null;
    const hall = places?.tiles.find((t) => t.id === "town-hall");
    const n = nextUp({
      underway: !!tiles?.some((t) => t.state === "building"),
      canStartGrand: !!tiles?.some((t) => t.state === "build"),
      routes: progress.learned.has("routes"),
      lines: v.lines.length,
      missing: v.missing ? { tech: v.missing.tech } : null,
      hallReady: hall?.state === "build",
    });
    const hasBuild = !!places && (places.tiles.length > 0 || !!places.plan || !!places.treats || !!places.fair);
    const tabs: TownTabView[] = [
      { id: "grow", label: "Grow", ready: false },
      ...(hasBuild ? [{ id: "build" as const, label: "Build", ready: !!places!.tiles.some((t) => t.state === "build") }] : []),
      ...(tiles ? [{ id: "projects" as const, label: "Projects", ready: tiles.some((t) => t.state === "build") }] : []),
      { id: "station", label: "Station", ready: false },
    ];
    if (fresh) {
      const want = townView.want?.depot === d.id ? townView.want : null;
      townView.want = null;
      townView.depot = d.id;
      townView.tab = want?.tab ?? n.tab;
      townView.pick = want?.pick ?? null;
      townView.ring = !!want?.ring;
    }
    if (!tabs.some((t) => t.id === townView.tab)) townView.tab = "grow";
    hud.depotExtra.hidden = false;
    const panes = drawLedger(hud.depotExtra, v, tabs, townView.tab, nextView(n, v, d, tiles), {
      school: (id) => interaction.openDepotCard(id),
      lines: () => linesCtrl.openLines(),
      tab: (t) => (townView.tab = t),
      findMaker: (key) => findOnTray(key),
      research: (tech) => setBoardOpen(true, tech),
    });
    if (places && panes.build) drawPlaces(panes.build, d);
    if (tiles && panes.projects) {
      drawGrandRow(panes.projects, tiles, townView.pick ?? defaultPick(tiles), townView.ring, {
        build: (id) => void grand.build(town!, id as GrandId),
        show: (id) => grand.showSite(id),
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
      add.textContent = "New route from here";
      add.title = "The nearest train with no line plans a route, starting here";
      add.addEventListener("click", (e) => {
        e.stopPropagation();
        linesCtrl.newRouteFrom(d.id);
      });
      panes.station.append(add);
    }
    if (canUpgrade(d)) drawUpgrades(panes.station, d);
  }

  /** The words and button of a town card's Next up (`nextUp`), or null when its tab says it already. */
  function nextView(n: NextUp, v: TownLedger, d: DepotState, tiles: readonly GrandTile[] | null): NextUpView | null {
    const m = v.missing;
    const good = m ? v.goods.find((g) => g.kind === m.kind) : undefined;
    switch (n.kind) {
      case "underway": {
        const t = tiles?.find((x) => x.state === "building");
        if (!t?.stage) return null;
        return { tab: "projects", title: `${t.icon} ${t.name}: stage ${t.stage.n} of ${t.stage.of}`, sub: `${t.stage.name}. Trains bring its goods to the station` };
      }
      case "route":
        return { tab: "station", title: `No trains call at ${v.name} yet`, sub: "A line brings it the goods it needs to grow", button: { label: "New route from here", paint: "go", cls: "town-next-route route-new-here", act: () => linesCtrl.newRouteFrom(d.id) } };
      case "maker":
        return m ? { tab: "grow", title: `Bring ${m.icon} ${m.label.toLowerCase()}: nothing makes it yet`, sub: `A ${m.makerName.toLowerCase()} does${good ? ` (${good.have} of ${good.need} here)` : ""}. Build one and join it to the line`, button: { label: `Find a ${m.makerName.toLowerCase()} on the tray\u00a0›`, paint: "blue", cls: "town-next-find", act: () => findOnTray(m.maker) } } : null;
      case "research":
        return m && m.tech ? { tab: "grow", title: `Bring ${m.icon} ${m.label.toLowerCase()}: learn ${m.techName} first`, sub: `A ${m.makerName.toLowerCase()} makes it. Learn it at a school`, button: { label: `${m.techName} in Research\u00a0›`, paint: "blue", cls: "town-next-learn", act: () => setBoardOpen(true, m.tech!) } } : null;
      case "hall":
        return { tab: "build", title: "A town hall plans this town's places", sub: "Parks and more: each one helps it grow on fewer goods" };
      default:
        return null;
    }
  }

  /** A good nothing makes: the tray's Industries at its maker, the tile pointed at (the card put away, to drag it out). */
  function findOnTray(key: string): void {
    hud.hideCards();
    interaction.clearSelection();
    hud.openTray("industries", shelfOf(key));
    hud.pointAtTile(key);
  }

  // ---- a town's places and treats (spec 2026-11-04-civic-leisure-design.md): src/game/places.ts -----------------

  /** The town of a town card's depot. */
  const townOfDepot = (d: DepotState) => game.landscape.towns.find((t) => t.id === d.townId);

  /** The Places and Treats rows on a town's card (Game mode): its Build tab's pane. */
  function drawPlaces(box: HTMLElement, d: DepotState): void {
    const town = townOfDepot(d);
    if (!town || mode !== "game") return;
    const level = statusOf(game.world, town.id).level;
    drawPlaceRows(box, placeRow(game.world, progress, town, level), {
      build: (id) => {
        const r = startPlace(game.world, townLife, progress, town, level, id);
        const place = PLACES.find((p) => p.id === id)!;
        if (r === "no-room") {
          hud.toast(`No room in ${town.name} for a ${place.name.toLowerCase()} just now`, false, 3600);
          audio.refuse();
          return;
        }
        if (r === "not-now") return audio.refuse();
        hud.setCoins(progress.coins);
        if (r === "started") hud.toast(`${place.icon} ${place.name} for ${town.name}: trains bring its goods to the station`, false, 4200);
        audio.tap();
        scheduleSave();
        scheduleSave("progress");
      },
      stop: () => {
        const place = stopPlace(game.world, progress, town);
        if (!place) return;
        hud.setCoins(progress.coins);
        hud.toast(`Stopped the ${place.name.toLowerCase()}: ${place.coins} 🪙 back`, false, 3200);
        scheduleSave();
        scheduleSave("progress");
      },
      fair: () => void holdTownFair(town),
      treat: (id) => {
        const r = buyTreat(game.world, townLife, progress, town, level, id);
        const treat = PLACES.find((p) => p.id === id)!;
        if (r === "no-room") {
          hud.toast(`No room in ${town.name} for a ${treat.name.toLowerCase()} just now`, false, 3600);
          audio.refuse();
          return;
        }
        if (r === "not-now") return audio.refuse();
        hud.setCoins(progress.coins);
        scheduleSave("progress");
      },
    });
  }

  // ---- town fairs (spec 2026-11-28-late-game-coin-sinks.md, C): src/game/fairs.ts -----------------------------------

  /**
   * Hold a fair in `town` from its card: its props' models loaded (their footprints find them room), its coins paid,
   * bunting, a stall and a kiosk put up by its station where they fit, and the toast and News.
   */
  async function holdTownFair(town: Town): Promise<void> {
    try {
      await Promise.all(FAIR_PROPS.map((a) => game.propLibrary.load(a)));
    } catch {
      // (Without their models the fair goes on, its props where a guess at their size fits.)
    }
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
    note({ kind: "milestone", text: `🎠 A fair in ${town.name}! Riders there pay ${FAIR_FARE}× for a month, and it keeps a 😊 for the year`, place: { x: town.centre.x, z: town.centre.z } }, 4200, true);
    audio.chime();
    checkGoals(false);
    interaction.redrawDepotCard();
    scheduleSave();
    scheduleSave("progress");
    game.invalidate();
  }

  /** The fairs' second of game time: one over takes its stalls down, a year up takes its smile (src/game/fairs.ts). */
  function tickFairs(seconds: number): void {
    const { closed, yearUp } = fairTick(game.world, seconds, (prop) => {
      if (!game.props.get(prop)) return;
      game.props.remove(prop);
      game.propsChanged();
    });
    for (const id of closed) {
      const t = game.landscape.towns.find((x) => x.id === id);
      if (t) hud.toast(`The fair in ${t.name} is over. Its 😊 stays for the year`, false, 3600);
    }
    if (yearUp.length > 0) townLife.rewardsChanged();
    if (closed.length > 0 || yearUp.length > 0) {
      interaction.redrawDepotCard();
      scheduleSave();
      game.invalidate();
    }
  }

  // ---- grand projects (spec 2026-11-05-character-and-goals.md): src/game/grand-controller.ts ------------------

  grand = new GrandController({
    game,
    hud,
    audio,
    interaction,
    goalsPanel,
    cloud,
    townView,
    mode: () => mode,
    progress: () => progress,
    townLife: () => townLife,
    flyTo,
    note,
    checkGoals,
    scheduleSave,
    industriesChanged,
  });

  /** A place stands in a town now: the News, a chime, the goals, and saved. */
  function placeUp(town: Town, place: Place, at: { x: number; z: number }): void {
    const what = place.kind === "treat" ? "" : place.smile ? " +1 😊: it needs fewer goods to grow" : place.visitors ? ": visitors come by coach" : `: ${place.blurb}`;
    note({ kind: "milestone", text: `${place.icon} ${town.name} has a new ${place.name.toLowerCase()}!${what}`, place: at }, 4200);
    game.flourishes.add(game.landscapeView.flash([town.id]));
    game.touchLevelsVersion++;
    audio.chime();
    checkGoals(true);
    scheduleSave();
    scheduleSave("progress");
    cloud?.edited(mode, "progress");
    game.invalidate();
  }

  /** Blueprint `id` learned: plain look-alikes of its places open, free; and growth stops building plain ones. */
  function openPlaces(id: string): void {
    for (const place of PLACES) {
      if (place.tech !== id) continue;
      const towns = townLife.openFree(place);
      if (towns.length > 0) note({ kind: "milestone", text: `${place.icon} ${towns.map((t) => t.name).join(" and ")}: the ${place.name.toLowerCase()} opens!${place.smile ? " +1 😊" : ""}` }, 4200);
    }
    syncPlaceStyles();
    if (game.landscape.towns.length > 0) scheduleSave();
  }

  /** Models that are places once their blueprint is learned aren't built as plain houses any more. */
  function syncPlaceStyles(): void {
    retireStyles(mode === "game" ? PLACES.flatMap((p) => (p.opensFree && p.tech && progress.learned.has(p.tech) ? [p.opensFree] : [])) : []);
  }

  // ---- a town's station upgraded in place (Big stations learned): src/game/station-upgrade.ts ------------------

  /** Does this town card's station offer upgrades: Game mode, Big stations learned, its station still the plain one? */
  function canUpgrade(d: DepotState): boolean {
    return mode === "game" && progress.learned.has("big-stations") && game.economy.stationPieces.has(d.pieceId) && game.layout.getPiece(d.pieceId)?.type === "station";
  }

  /** A town station's upgrade row on its card: a button per big station that fits (its price, the houses it moves), or why not. */
  function drawUpgrades(into: HTMLElement, d: DepotState): void {
    const box = document.createElement("div");
    box.className = "station-upgrade";
    const title = document.createElement("div");
    title.className = "station-waiting";
    title.textContent = "Upgrade the station";
    box.append(title);
    for (const type of STATION_UPGRADES) {
      const plan = planUpgrade(game.world, d.townId, type, interaction.landEditor(), (t, pose, y, ignore) => interaction.placeWhy(t, pose, y, ignore));
      const name = UPGRADE_NAMES[type];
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
      b.textContent = `⬆ ${name} · ${costText(rule)}${moves ? ` (moves ${moves} house${moves === 1 ? "" : "s"})` : ""}`;
      b.title = `Upgrade to a ${name.toLowerCase()} on the same spot: its trains, routes and lines stay`;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        upgradeStation(d, type);
      });
      box.append(b);
    }
    into.append(box);
  }

  /** Upgrade town depot `d`'s station to `type`: the kit from the toy box (or made at the workshop), houses moved, one undo step. */
  function upgradeStation(d: DepotState, type: StationUpgrade): void {
    const plan = planUpgrade(game.world, d.townId, type, interaction.landEditor(), (t, pose, y, ignore) => interaction.placeWhy(t, pose, y, ignore));
    const name = UPGRADE_NAMES[type];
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
        hud.toast(`${name}: place your workshop (Industries tab) to make one`, false, 3600);
        audio.refuse();
        return;
      }
      if (why) {
        hud.toast(`${name}: needs ${costTag(why.goods, why.coins)} more at the workshop`, false, 3600);
        audio.refuse();
        return;
      }
      afterCraft();
    }
    const land = upgradeLand(game.world, plan);
    land.do();
    if (!editor.retype(plan.stationId, type, land, UPGRADE_UNDO_REFUSED)) {
      land.undo();
      hud.toast("The station can't be upgraded just now", false, 3600);
      audio.refuse();
      return;
    }
    game.editLand(land.slots());
    void game.kitView.load(type).then(() => game.syncKits(true));
    industriesChanged();
    const town = game.landscape.towns.find((t) => t.id === d.townId)?.name ?? "The town";
    hud.toast(`${town} has a ${name.toLowerCase()} now${plan.moves.length ? `: ${plan.moves.length} house${plan.moves.length === 1 ? "" : "s"} moved along` : ""}`, false, 3600);
    audio.chime();
    interaction.openDepotCard(d.id);
    scheduleSave();
  }

  /** The circus's second of play: its big top put up or taken down, and what's said (src/game/circus.ts). */
  function tickCircus(): void {
    // (The big top's model, fetched ahead of its first show: its footprint finds it room.)
    if (!game.propLibrary.footprint(BIG_TOP)) void game.propLibrary.load(BIG_TOP).catch(() => {});
    const town = (id: number) => game.landscape.towns.find((t) => t.id === id);
    const events = circusTick(
      game.world,
      progress,
      1,
      (townId) => {
        const piece = game.layout.getPiece(game.stations.get(townId) ?? -1);
        if (!piece) return -1;
        // (Before its model is in, a big top's own size: about 160 mm across.)
        const fp = game.propLibrary.footprint(BIG_TOP) ?? { cx: 0, cz: 0, hw: 80, hd: 80 };
        const spot = bigTopSpot(game.world, piece.pose, fp, game.propLibrary.footprint);
        if (!spot) return -1;
        const id = game.props.add(BIG_TOP, spot).id;
        game.propsChanged();
        return id;
      },
      (prop) => {
        if (!game.props.get(prop)) return;
        game.props.remove(prop);
        game.propsChanged();
      },
    );
    for (const e of events) {
      const t = town(e.town);
      const name = t?.name ?? "The town";
      if (e.kind === "opened") {
        note({ kind: "milestone", text: `The circus is in ${name}! Riders to ${name} pay ${CIRCUS_FARE}× for 3 months`, place: t ? { x: t.centre.x, z: t.centre.z } : undefined }, 4200, true);
        hud.toast(`✨ The circus is in ${name}! Riders there pay ${CIRCUS_FARE}×`, true, 3600);
      } else {
        const level = Math.max(1, statusOf(game.world, e.town).level);
        const offer = offerOnGrowth(progress, game.world, name, level, Math.random);
        hud.toast(`The circus leaves ${name}.${offer ? ` ${name} thanks you: pick a reward` : ""}`, true, 3600, offer ? () => openRewards() : undefined);
        if (offer) refreshBoard();
      }
      audio.chime();
      scheduleSave();
      scheduleSave("progress");
    }
  }

  // ---- depot & industry cards (delegated to DepotCardsController) ------------------------------------------------
  const depotCards = new DepotCardsController({
    game,
    hud,
    audio,
    interaction,
    workshopPanel,
    harbourTrade,
    airports,
    airships,
    shelfOfThing,
    editor: () => editor,
    mode: () => mode,
    progress: () => progress,
    crafting: () => crafting,
    yardSpare: () => yardSpare,
    sightsOf,
    keepRowsOf,
    thingLabel,
    costTag,
    describeNeed,
    industriesChanged,
    scheduleSave,
  });
  function showFarm(): void {
    depotCards.showFarm();
  }
  function showSawmill(): void {
    depotCards.showSawmill();
  }
  function showMast(): void {
    depotCards.showMast();
  }
  function showAirport(): void {
    depotCards.showAirport();
  }
  function showTracks(): void {
    depotCards.showTracks();
  }
  function showOnPoints(): void {
    depotCards.showOnPoints();
  }
  function showHarbour(): void {
    depotCards.showHarbour();
  }
  function radioBoost(): (townId: number) => number {
    return depotCards.radioBoost();
  }
  function syncPower(): void {
    depotCards.syncPower();
  }
  function showYardMachines(): void {
    depotCards.showYardMachines();
  }
  function showPower(): void {
    depotCards.showPower();
  }
  function showSchoolYard(): void {
    depotCards.showSchoolYard();
  }
  function showWorkshop(force = false): void {
    depotCards.showWorkshop(force);
  }

  // The open engine's line (both modes; Game mode once Train routes is learned): a colour and a name, its stops in
  // order (the one it's heading for marked), and, a stop tapped, what to do with it. Planning, a tap on a station or
  // depot on the map adds it (see `interaction.onPickPlace`). The economy works out what's loaded and dropped where
  // ("auto"); Drop and Pick up are kept as overrides.
  // ---- routes & line sheet (delegated to RoutesController) ------------------------------------------------------
  const routesCtrl = new RoutesController({
    game,
    hud,
    interaction,
    editor: () => editor,
    mode: () => mode,
    progress: () => progress,
    engineCard: () => engineCard,
    linesCtrl: () => linesCtrl,
    pieceSpot: (id) => pieceSpot(id),
    trainFront,
    trainSpot,
    frameInRoom,
    inRoom,
    showWithEngine,
    onRingReversed: () => {
      if (!tips.isDone("ring-reverse")) {
        tips.finish("ring-reverse");
        saveTips(tips.toJSON());
      }
    },
    scheduleSave,
    loadFlag,
    saveFlag,
  });
  const openLineSheet = (id: number, opts?: { tab?: "stops" | "trains"; fromLines?: boolean; open?: number; menu?: boolean }) => routesCtrl.openLineSheet(id, opts);
  const setPlanning = (on: boolean, frame = true) => routesCtrl.setPlanning(on, frame);
  const showRoute = () => routesCtrl.showRoute();
  const routeChanged = () => routesCtrl.routeChanged();
  const healthOf = (id: number) => routesCtrl.healthOf(id);
  const showRibbon = () => routesCtrl.showRibbon();
  const animateDiscs = () => routesCtrl.animateDiscs();
  /**
   * A sheet or card whose code couldn't be fetched when first opened (offline, or a tab older than the build now
   * served: the old files are gone): say so, with a tap to reload, and report it. The next tap tries again (and in
   * Chromium, which keeps a failed import failed till a reload, says so again: never nothing at all).
   */
  function lazyFailed(e: unknown): void {
    console.error("Woodrail: couldn't fetch part of the game", e);
    crashes?.report("rejection", e);
    hud.toast("Couldn't fetch that part of the game. Tap here to reload.", false, 6000, () => location.reload());
  }
  // The track carver's code too (pieces show as stand-ins without it), from now on, and if it failed while loading.
  onCarverFailed(lazyFailed);
  if (carverFailedLoading !== null) lazyFailed(carverFailedLoading);

  // Engine & wagon card controller: src/game/engine-card-controller.ts
  const engineCard = new EngineCardController({
    game,
    hud,
    audio,
    interaction,
    editor: () => editor,
    mode: () => mode,
    progress: () => progress,
    tips: () => tips,
    chainsShown: () => chainsShown(),
    showRoute: () => showRoute(),
    onChange: () => onChange(),
    scheduleSave: (kind) => scheduleSave(kind),
    lazyFailed,
  });

  /** The open engine card's Overhaul, as it stands (game/overhauls.ts): hidden in Sandbox and before Engine shed. */
  function showOverhaul(): void {
    const id = interaction.openEngineCarId;
    if (mode !== "game" || id === -1) return hud.setOverhaul("", false);
    const v = overhaulView(game.world, progress, id, (game.sim.findCar(id)?.train.cars.some((c) => c.kind === "engine" && c.lever !== 0)) ?? false);
    if (v.state === "closed" || v.state === "special") return hud.setOverhaul("", false);
    const why = v.state === "moving" ? "Stop the train first: it goes into the works standing" : v.state === "saving" ? "Research is waiting for coins: it comes first" : v.state === "works" ? `In the works: back ${GRADES[v.grade]?.name ?? "better"} soon` : "";
    hud.setOverhaul(v.label, v.state === "ready", why);
  }

  /** Overhaul the open engine: its coins paid, into the works (it stands), the toast. */
  function overhaulOpen(): void {
    const id = interaction.openEngineCarId;
    if (id === -1) return;
    const moving = game.sim.findCar(id)?.train.cars.some((c) => c.kind === "engine" && c.lever !== 0) ?? false;
    const v = overhaulView(game.world, progress, id, moving);
    if (!startOverhaul(game.world, progress, id, moving)) {
      audio.refuse();
      return showOverhaul();
    }
    hud.setCoins(progress.coins);
    const next = GRADES[v.grade];
    hud.toast(`🔧 ${game.sim.nameOf(id) ?? "The engine"} is in the works: back ${next.name} (${next.gives}) in a moment`, true, 4200);
    audio.tap();
    showOverhaul();
    scheduleSave();
    scheduleSave("progress");
  }

  // ---- the Royal Train's shed and visits (src/game/royal.ts) ----------------------------------------------------

  /** The open engine card's To the shed: the Royal Train's only, once its shed's given. */
  function showRoyalShed(): void {
    const id = interaction.openEngineCarId;
    if (mode !== "game" || id === -1 || game.sim.lookOf(id) !== "royal" || !game.economy.royalShed) return hud.setRoyalShed("", false);
    const why = toShedWhy(game.world, id);
    hud.setRoyalShed("👑 To the shed", why === "", why);
  }

  /** To the shed: the Royal Train parked off the track and its line, its cards closed, the toast. */
  function royalToShed(): void {
    const id = interaction.openEngineCarId;
    if (id === -1) return;
    const why = toShedWhy(game.world, id);
    if (why) {
      hud.toast(why, false, 3000);
      return audio.refuse();
    }
    const name = game.sim.nameOf(id);
    toShed(game.world, id);
    hud.hideCards();
    interaction.clearSelection();
    hud.refreshTrayBadges();
    hud.toast(`👑 ${name || "The Royal Train"} is in the Royal shed. Tap the shed to bring it out`, false, 3600);
    audio.tap();
    game.trackChanged();
    scheduleSave();
  }

  /** Bring the Royal Train out of its shed: on the shed's road, coupled, on its line again; its card opened. */
  function royalBringOut(): void {
    const engine = bringOut(game.world, progress);
    if (engine === -1) {
      hud.toast("No room on the shed's road: clear it first", false, 3000);
      return audio.refuse();
    }
    hud.refreshTrayBadges();
    game.trackChanged();
    interaction.openEngineCard(engine);
    hud.toast(`👑 ${game.sim.nameOf(engine) || "The Royal Train"} is out of its shed`, false, 3200);
    audio.chime();
    scheduleSave();
  }

  /** The Royal shed's card: Bring out while the train's inside. */
  interaction.onPieceCard = (pieceId) => {
    if (mode !== "game" || game.layout.getPiece(pieceId)?.type !== ROYAL_SHED) return;
    const inside = inShed(game.world, progress);
    hud.showShedRow(inside ? "👑 Bring out the Royal Train" : royalEngine(game.world) !== -1 ? "The Royal Train is out" : "", inside, () => royalBringOut());
  };

  /** The Royal shed's piece last seen (−2: not looked yet): a shed newly laid with the train in it brings it out. */
  let shedSeen = -2;
  /** The Royal Train's second of game time: an old save's shed given, a new shed's train out, a City's visit. */
  function tickRoyal(seconds: number): void {
    if (!game.economy.royalShed && earned(game.world, "royal-train") && grantOld(game.world, progress, true)) {
      hud.refreshTrayBadges();
      hud.toast("👑 The Royal Train has a shed now: it's in the tray, Industries tab, Stations. Tap to see it", true, 6000, () => hud.openTray("industries", "Stations"));
      hud.trayLearned();
      scheduleSave();
      scheduleSave("progress");
    }
    const shed = shedPiece(game.world);
    if (shed !== shedSeen) {
      const laid = shedSeen !== -2 && shed !== -1;
      shedSeen = shed;
      if (laid && inShed(game.world, progress)) royalBringOut();
    }
    const began = visitTick(game.world, seconds, royalAt(game.world), (townId) => statusOf(game.world, townId).level);
    for (const id of began) {
      const t = game.landscape.towns.find((x) => x.id === id);
      if (t) note({ kind: "milestone", text: `👑 A royal visit to ${t.name}! The town keeps a 😊 for a month`, place: { x: t.centre.x, z: t.centre.z } }, 4200);
    }
    if (began.length > 0) {
      townLife.rewardsChanged();
      scheduleSave();
    }
  }

  /** The works' second of game time: an engine out of its overhaul says so (src/game/overhauls.ts). */
  function tickOverhauls(seconds: number): void {
    const out = overhaulTick(game.world, seconds);
    for (const id of out) {
      const grade = gradeOf(game.world, id);
      hud.toast(`✨ ${game.sim.nameOf(id) ?? "The engine"} is out of the works: ${GRADES[grade - 1].name}, ${GRADES[grade - 1].gives}`, true, 4200);
    }
    if (out.length > 0) {
      showOverhaul();
      scheduleSave();
    }
  }

  // The engine card's own (src/game/engine-card-controller.ts), and its Overhaul and To the shed.
  const cardShown = hud.onEngineCardShown;
  hud.onEngineCardShown = () => {
    cardShown?.();
    showOverhaul();
    showRoyalShed();
  };

  function measureRoom(): (ViewRoom & { width: number; height: number }) | null {
    const r = game.canvas.getBoundingClientRect();
    const rel = (e: Element) => {
      const b = e.getBoundingClientRect();
      return { left: b.left - r.left, top: b.top - r.top, right: b.right - r.left, bottom: b.bottom - r.top };
    };
    const room = viewRoom(r.width, r.height, [...document.querySelectorAll(".hud .brand, .hud .actions, .hud .goals")].map(rel), [...document.querySelectorAll(".hud .tray, .hud .tray-draw, .hud .tray-orient, .hud .card, .hud .coach")].map(rel));
    return room && { ...room, width: r.width, height: r.height };
  }
  function mapRoom(): ViewRoom & { width: number; height: number } {
    const room = measureRoom();
    if (room) return room;
    const r = game.canvas.getBoundingClientRect();
    return { left: 0, top: 0, right: r.width, bottom: r.height, width: r.width, height: r.height };
  }

  /** A piece's middle, on the ground. */
  const pieceSpot = (pieceId: number): Vector3 | null => {
    const p = game.layout.getPiece(pieceId);
    return p ? new Vector3(p.pose.x, p.y, p.pose.z) : null;
  };

  /**
   * Glide the view to show `points` in the map's room (above the card), at the camera's angle, `minDistance` to
   * `maxDistance` mm away (the furthest of `points`, last, are left out where they'd need it further, down to `fewest`).
   */
  function frameInRoom(points: Vector3[], minDistance: number, maxDistance = game.controls.maxDistance, mustShow = 0, theta?: number, fewest = 2): void {
    const room = mapRoom();
    const now = new Spherical().setFromVector3(game.camera.position.clone().sub(game.controls.target));
    // (Facing as asked: along a goal's places, as Show me does.)
    if (theta !== undefined) now.theta = theta;
    const fitOf = (ps: Vector3[], min = minDistance, max = game.controls.maxDistance) => fitToRect(ps, game.camera, now.phi, now.theta, room, room.width, room.height, 32, min, max);
    // Too far out to show them all: the last (furthest) points go, down to the first two, so what's shown is near. The
    // first `mustShow` never go: they're shown however far out that takes (a line's stops: QA, planning zoomed in on
    // the train and left them off screen).
    let shown = points;
    let fit = fitOf(shown);
    while (fit.distance > maxDistance && shown.length > Math.max(fewest, mustShow)) fit = fitOf((shown = shown.slice(0, -1)));
    const cap = mustShow > 0 && shown.length <= mustShow ? Math.max(maxDistance, fit.distance) : maxDistance;
    const distance = Math.min(Math.max(fit.distance, minDistance), cap, game.controls.maxDistance);
    // (Held back from the fit's distance: where to look worked out again at the distance it's glided to.)
    if (Math.abs(distance - fit.distance) > 1) fit = fitOf(shown, distance, distance);
    game.follow(-1);
    game.director.glideTo(fit.target, distance, { theta: now.theta, duration: 0.7 });
  }

  /** A plot's corners on the ground and its badge (`showForSale`'s, 320 mm up): what framing a plot shows. */
  function plotFrame(p: { px: number; pz: number }): Vector3[] {
    const x0 = p.px * PLOT_WIDTH;
    const z0 = p.pz * PLOT_DEPTH;
    return [
      new Vector3(x0, 0, z0),
      new Vector3(x0 + PLOT_WIDTH, 0, z0),
      new Vector3(x0, 0, z0 + PLOT_DEPTH),
      new Vector3(x0 + PLOT_WIDTH, 0, z0 + PLOT_DEPTH),
      new Vector3(x0 + PLOT_WIDTH / 2, 320, z0 + PLOT_DEPTH / 2),
    ];
  }

  /** Are these points on screen in the map's room (with a margin), as the camera is now? */
  function inRoom(points: readonly Vector3[], margin = 24): boolean {
    const room = mapRoom();
    const v = new Vector3();
    return points.every((p) => {
      v.copy(p).project(game.camera);
      const x = ((v.x + 1) / 2) * room.width;
      const y = ((1 - v.y) / 2) * room.height;
      return v.z < 1 && x >= room.left + margin && x <= room.right - margin && y >= room.top + margin && y <= room.bottom - margin;
    });
  }

  /** The open engine's card shows something on the map: the engine (both ends, and its top) and those points framed in the
   * map's room (between the bar at the top and the card), if they aren't all there now. Not zoomed in. */
  function showWithEngine(carId: number, points: Vector3[]): void {
    const found = carId !== -1 ? game.sim.findCar(carId) : undefined;
    const ends = found ? [found.train.world[2 * found.index], found.train.world[2 * found.index + 1]].filter((w) => w) : [];
    const engine = ends.flatMap((w) => [new Vector3(w.x, 0, w.z), new Vector3(w.x, ENGINE_TOP, w.z)]);
    const all = [...engine, ...points];
    // (Followed, the camera keeps it in the room and goes on following: the way ahead isn't worth stopping that for.
    // QA: opening its card in landscape stopped following it, the Follow button still lit.)
    if (game.following === carId) return;
    if (all.length === 0 || inRoom(all)) return;
    frameInRoom(all, Math.min(game.camera.position.distanceTo(game.controls.target), 900));
  }
  /**
   * The open card's subject kept clear of the card (docs/agents/card-system.md): a place's, a signal's or a boat's card
   * (and each stop a boat's route gains while it's planned), an engine's card (its train), or a line's sheet (its stops,
   * and a stop opened on it), frames what it's about in the map's room above or beside the
   * card, at the camera's distance or further, if it isn't there already. Once each time the subject changes (a number
   * compared each frame, nothing built), never followed.
   */
  let cardSubjectKey = -1;
  function keepCardSubjectInView(): void {
    const depot = mode === "game" && hud.depotCardOpen ? interaction.openDepotId : -1;
    const mark = depot === -1 ? interaction.selectedMark : -1;
    const boat = depot === -1 && mark === -1 ? (water?.subjectKey() ?? -1) : -1;
    // (A line's sheet: its stops, and a stop opened on it: the sheet grows over the map, the stop kept above it.)
    const sheet = routesCtrl.sheetOpen && routesCtrl.sheetLine !== -1 ? routesCtrl.sheetLine : -1;
    const stop = sheet !== -1 && routesCtrl.stopPicked !== -1 ? (game.economy.lines.get(sheet)?.stops[routesCtrl.stopPicked]?.depotId ?? -1) : -1;
    // (An engine's card: its train, whatever it's doing; `showWithEngine` adds the way ahead when there is one.)
    const engine = depot === -1 && mark === -1 && boat === -1 && sheet === -1 && hud.engineCardOpen ? interaction.openEngineCarId : -1;
    const key =
      depot !== -1 ? 1 + depot
      : mark !== -1 ? 1e7 + mark
      : boat !== -1 ? 2e7 + boat
      : engine !== -1 ? 3e7 + engine
      : sheet !== -1 ? 4e7 + sheet * 1000 + routesCtrl.stopPicked + 1
      : -1;
    if (key === cardSubjectKey) return;
    cardSubjectKey = key;
    if (key === -1) return;
    // (After the card's laid out: the room is measured from it.)
    requestAnimationFrame(() => {
      if (key !== cardSubjectKey) return;
      let points: Vector3[] = [];
      if (depot !== -1 || stop !== -1) {
        const spot = pieceSpot(game.economy.depot(depot !== -1 ? depot : stop)?.pieceId ?? -1);
        if (spot) points = [spot, spot.clone().setY(spot.y + 60)];
      } else if (mark !== -1) {
        const top = game.marksView.topOf(mark);
        if (top) points = [new Vector3(top.x, top.y, top.z), new Vector3(top.x, top.y - 40, top.z)];
      } else if (engine !== -1) {
        showWithEngine(engine, []);
        return;
      } else if (sheet !== -1) {
        // (Its train too, when it's an engine's line being edited.)
        const train = routesCtrl.sheetEngine !== -1 ? trainSpot(routesCtrl.sheetEngine) : null;
        if (train) points.push(train);
        for (const st of game.economy.lines.get(sheet)?.stops ?? []) {
          const spot = pieceSpot(game.economy.depot(st.depotId)?.pieceId ?? -1);
          if (spot) points.push(spot);
        }
      } else points = (water?.subjectPoints() ?? []).map((p) => new Vector3(p.x, 0, p.z));
      if (points.length === 0 || inRoom(points)) return;
      frameInRoom(points, game.camera.position.distanceTo(game.controls.target), game.controls.maxDistance, points.length);
    });
  }
  /** About how tall an engine stands (mm), to keep its top in view as well as its wheels. */
  const ENGINE_TOP = 70;

  /** The front of an engine's train, the way it's going (or, standing, the way its front faces), as a cursor. */
  function trainFront(carId: number): Cursor | null {
    const found = carId !== -1 ? game.sim.findCar(carId) : undefined;
    if (!found) return null;
    const t = found.train;
    const engine = t.cars[found.index];
    const way = (engine.lever || 1) * engine.facing;
    const front: Cursor = { ...(way > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]) };
    if (way < 0) flipCursor(game.layout, front);
    return front;
  }

  /** The open engine's train's middle, on the ground. */
  function trainSpot(carId: number): Vector3 | null {
    const found = carId !== -1 ? game.sim.findCar(carId) : undefined;
    const w = found?.train.world[2 * found.index];
    return w ? new Vector3(w.x, 0, w.z) : null;
  }

  /**
   * Planning starts framing the train with its nearest places: those within `NEAR_PLACES` mm (up to `NEAR_COUNT`), and
   * at least the nearest `NEAR_MIN` however far, the view no further out than `FRAME_MAX` mm.
   */

  // What the map shows (between the top bar and the tray, beside or above an open card or sheet): the game's glides
  // and a followed train centre their target there, not behind a card (QA: an engine glided to sat under the card
  // that was open). Measured when any of these changes size, never per frame.
  game.director.roomOf = () => measureRoom();
  {
    const changed = new ResizeObserver(() => game.director.roomChanged());
    for (const e of document.querySelectorAll(".hud .tray, .hud .card, .hud .goals, .topbar")) changed.observe(e);
  }
  // The Lines view (☰ Lines), all-lines ribbons, and place route chips: src/game/lines-view-controller.ts
  const linesCtrl = new LinesViewController({
    game,
    hud,
    interaction,
    mode: () => mode,
    progress: () => progress,
    openLineSheet: (lineId, opts) => openLineSheet(lineId, opts),
    setPlanning: (on, frame) => setPlanning(on, frame),
    closeMap: () => { if (mapCtrl.open) mapCtrl.close(false); },
    routeChanged: () => routeChanged(),
    clearRouteShown: () => routesCtrl.clearRouteShown(),
    scheduleSave: () => scheduleSave(),
    pieceSpot: (pieceId) => pieceSpot(pieceId),
    trainSpot: (carId) => trainSpot(carId),
    trainFront: (carId) => trainFront(carId),
    frameInRoom: (points, minDistance) => frameInRoom(points, minDistance),
    healthOf: (id) => healthOf(id),
  });

  // The map view (Game mode): src/game/map-view-controller.ts
  const mapCtrl = new MapViewController({
    game,
    hud,
    progress: () => progress,
    townLife: () => townLife,
    isPlanning: () => routesCtrl.planning,
    planningState: () => ({ engine: routesCtrl.sheetEngine, line: routesCtrl.sheetLine, fromLines: routesCtrl.sheetFromLines }),
    setPlanning: (on, frame) => setPlanning(on, frame),
    openLineSheet: (lineId, opts) => openLineSheet(lineId, opts),
    resumeEnginePlanning: (engine) => {
      interaction.openEngineCard(engine);
      if (interaction.openEngineCarId === engine) {
        showRoute();
        setPlanning(true, false);
      }
    },
    closeLines: () => linesCtrl.close(),
    closeExpanding: () => { if (expanding) setExpanding(false); },
    closeBoard: () => { if (board.open) setBoardOpen(false); },
    clearSelection: () => interaction.clearSelection(),
    openRuin: (ruin) => openRuin(ruin),
  });

  /** "Show me": glide to where the current goal is done, flash the towns and mark the places, open the tray tab. */
  function showGoal(): void {
    const goal = goals.current();
    if (!goal) return;
    step("show-me");
    // A goal after a blueprint, with a school placed: the picker, open on it (where to place the school, or the school
    // its goods go to, otherwise).
    const pick = showMePick(progress, goal.blueprint, hasSchool());
    if (pick) {
      setBoardOpen(true, pick);
      return;
    }
    showGuide(goal.guide(game.world));
  }

  /** The tip's Show me: where to use it (an industry's card, a hill by the line, the tray's shelf, the research board). */
  function showTip(): void {
    if (pausedTip.current() || situations.current()) {
      showSituation();
      return;
    }
    const tip = tips.current();
    if (!tip) return;
    const guide: TipGuide = tip.guide(game.world, tipContext());
    if (guide.board !== undefined) {
      setBoardOpen(true, guide.board === true ? undefined : guide.board);
      return;
    }
    if (guide.line !== undefined) {
      if (game.economy.lines.has(guide.line)) openLineSheet(guide.line, { menu: true });
      else linesCtrl.openLines();
      return;
    }
    if (guide.engine !== undefined) interaction.openEngineCard(guide.engine);
    showGuide(guide);
  }

  /** Glide to where a guide points, flash its towns, mark its places, open its tray tab and card. */
  function showGuide(guide: GoalGuide): void {
    interaction.guideSpots = guide.marks.map((p) => ({ x: p.x, z: p.z }));
    if (guide.tab) hud.openTray(guide.tab, guide.shelf);
    if (guide.draw) hud.nudgeDraw();
    // The card to choose from ("Make a switch": the workshop's, its Switch row there to tap).
    if (guide.card !== undefined) interaction.openDepotCard(guide.card);
    // An old industry's ruin to restore ("Open a farm"): its card, with Restore on it.
    if (guide.ruin !== undefined) openRuin(guide.ruin);
    // The piece it asks for comes out of the tray the way it fits at the spot shown.
    interaction.guideHeld(guide.held ?? null);
    if (guide.points.length > 0) {
      // The places along the screen's long side, with room round them for their surroundings (and for the goals card
      // and the tray, which cover the top and the bottom of the screen).
      // Fitted in the room the map has (QA: in landscape a marker sat behind the card, and a bridge's line under the
      // goals); facing along the places, and no closer than their surroundings want (a lone spot).
      const f = frameAlong(guide.points, game.camera.fov, game.camera.aspect, GOAL_MARGIN);
      const pts = guide.points.map((q) => new Vector3(q.x, 0, q.z));
      frameInRoom(pts, Math.min(f.distance, game.controls.maxDistance), game.controls.maxDistance, pts.length, f.theta ?? undefined);
    }
    if (guide.towns.length > 0) game.flourishes.add(game.landscapeView.flash(guide.towns));
    const grid = game.landscape.grid;
    const ground = (x: number, z: number) => {
      const i = grid.cellAtWorld(x, z);
      return i < 0 ? 0 : grid.groundY(i);
    };
    // The goal's towns get rings at their stations, and their names over them (they're small from far off).
    const towns = guide.towns.map((id) => game.landscape.towns.find((t) => t.id === id)).filter((t) => !!t);
    const marks = goalMarks(game.scene, [...guide.marks, ...towns.map((t) => t.station)].map((p) => ({ x: p.x, y: ground(p.x, p.z), z: p.z })));
    if (marks) game.flourishes.add(marks);
    const labels = goalLabels(game.camera, game.canvas, towns.map((t) => ({ x: t.station.x, y: ground(t.station.x, t.station.z) + 90, z: t.station.z, text: t.name })));
    if (labels) game.flourishes.add(labels);
    game.invalidate();
  }

  function resetGoals(): void {
    interaction.guideSpots = [];
    progress = Progress.fresh();
    hud.setCoins(progress.coins);
    crafting.setProgress(progress);
    saveProgress(progress.toJSON());
    refreshBoard();
    refreshPill();
    closeRewards();
    goals = new GoalTracker();
    saveGoals([]);
    steps = new StepTracker();
    saveSteps([]);
    stickers = new StickerTracker();
    saveStickers([]);
    stickersSeen = new Set();
    saveStickersSeen([]);
    stickersOpen = false;
    tips = new TipTracker();
    situations = new SituationTracker();
    saveTips(tips.toJSON());
    journal.clear();
    growth = null;
    ticks = new GoalTicks();
    ticksToasted = false;
    goalsPanel.reset();
  }

  /** Game mode, in play: start again on the starter map with no goals done, with these hills (the new-game sheet's). */
  function newGame(choices: NewGameChoices, seed: number): void {
    resetGoals();
    saveLastBuilt("game", null);
    setWorld(freshGameWorld(Math.random, choices, seed));
    nameNewGame();
    syncPlaceStyles();
    townLife.reset();
    passengersOn();
    save();
    cloud?.edited("game");
    openingView();
  }

  /** Leave the title for a mode: carry on with its railway, or start it afresh. */
  function play(next: GameMode, fresh: boolean, choices: NewGameChoices = DEFAULT_CHOICES, seed?: number): void {
    // From the opening screen: its toys go first, and the screen paints without them before a map is built (building
    // holds the page for a moment, and a toy canvas left showing through it can flash white).
    if (overOpening) {
      if (leaving) return;
      leaving = true;
      toys?.stop();
      requestAnimationFrame(() => setTimeout(() => begin(next, fresh, choices, seed), 0));
      return;
    }
    begin(next, fresh, choices, seed);
  }

  /** Load or make the mode's world, and play. */
  function begin(next: GameMode, fresh: boolean, choices: NewGameChoices = DEFAULT_CHOICES, seed?: number): void {
    interaction.guideSpots = [];
    leaving = false;
    if (fresh && next === "game") resetGoals();
    if (fresh) saveLastBuilt(next, null);
    if (fresh) {
      // An older save (the title offers only a fresh start for it): loading it keeps it aside before the new map's autosave.
      if (hasOlderSave(next)) loadFromStorage(next);
      setWorld(next === "game" ? freshGameWorld(Math.random, choices, seed ?? newMapSeed(true)) : createWorld(seed ?? newMapSeed(false), false, true, false, choices));
      if (next === "game") nameNewGame();
      restoreSession(next, false);
      cloud?.edited(next);
    } else if (next !== mode) {
      const saved = loadFromStorage(next);
      if (saved && !saved.ok) console.warn(`Woodrail: ignoring ${next} autosave (${saved.error})`);
      // (A Game save that won't load is never saved over: start-up parks one, so this is only a save that came since.)
      if (saved && !saved.ok && next === "game") {
        lockSaves("game");
        hud.toast("That game couldn't be opened by this version of the game. It's kept as it was, and this map won't be saved over it.", false, 10000);
      } else if (saved && !saved.ok && saved.error === OLDER_SAVE) hud.toast("That map was saved by an older version of the game (it's kept aside): here's a fresh one", false, 6000);
      setWorld(saved?.ok ? saved.value : buildStarterWorld(next === "game"));
      restoreSession(next, !!saved?.ok);
    }
    enter(next, fresh);
    openingView();
  }

  /**
   * Game mode's models (its industries, upgrade machines and cargo loads: industry.glb), fetched the first time Game
   * mode starts and never in Sandbox. Once in, the depots' goods and yards are rebuilt with them and the industries'
   * tray pictures drawn; until then the depots show their stand-ins. A failed fetch is tried again on the next entry.
   */
  // biome-ignore lint/correctness/noUnusedVariables: read by `??=` below (Biome counts it as a write only)
  let gameModels: Promise<void> | null = null;
  function ensureGameModels(): void {
    gameModels ??= loadGameModels().then(
      () => {
        game.depotView.rebuildUnits();
        game.depotView.setWorld(game.economy, game.layout);
        // (The ruins are the industries' models too.)
        game.syncRuins(true);
        for (const key of drawThumbnails(industryItems)) pictureDrawn(key);
        game.invalidate();
      },
      (e: unknown) => {
        console.warn("Woodrail: couldn't load Game mode's models", e);
        gameModels = null;
      },
    );
  }

  /** Start playing a mode on the world now loaded. */
  let heldWarmed = false;
  function enter(next: GameMode, fresh = false): void {
    linesCtrl.close();
    mode = next;
    progressSig = null;
    saveLastMode(mode);
    title.hide();
    // What the start-up cloud check did to this mode's railway.
    const note = cloudNotes[next];
    if (note) {
      delete cloudNotes[next];
      hud.toast(CLOUD_NOTES[note], false, 7000);
    }
    if (bootState.unreadableNote !== null) {
      hud.toast(bootState.unreadableNote, false, 12000);
      bootState.unreadableNote = null;
    }
    // (The game loaded, but not all of it: said, and sent as a crash report's counts and names, never the map.)
    if (bootState.lossyLoad !== null && next === "game") {
      hud.toast(bootState.lossyLoad.say, false, 12000);
      crashes?.report("save-mended", { message: `save loaded lossily: ${bootState.lossyLoad.line}` });
      bootState.lossyLoad = null;
    }
    if (bootState.olderSave) {
      bootState.olderSave = false;
      hud.toast("Your last map was saved by an older version of the game (it's kept aside): here's a fresh one", false, 6000);
    }
    leaveOpening();
    // The first frames after the map appears (or changes) are slow while it settles: not a reason to draw coarser.
    game.settleResolution();
    game.director.cancel();
    game.paused = pausedBeforeTitle;
    hud.setPaused(game.paused);
    hud.setMode(mode);
    showDate();
    refreshPill();
    // Town houses and placed models can be moved in Sandbox only.
    interaction.propsEditable = mode === "sandbox";
    // Sandbox's chain hints (see `showDepotChain`); its own industries' models, if the map has any of Game mode's kinds.
    interaction.depotChain = chainsShown() ? showDepotChain : null;
    hud.setChainHints(chainHintsOn);
    hud.setTips(tipsOn);
    hud.setDispatcher(!!game.economy.dispatcher);
    hideChainHints();
    if (mode === "sandbox" && game.economy.allDepots().some((d) => INDUSTRY_ROLE[game.layout.getPiece(d.pieceId)?.type ?? "straight-216"] && d.role !== "forest" && d.role !== "sawmill")) ensureGameModels();
    // (A town's card: its ledger in Game mode, its goods in Sandbox.)
    interaction.townCard = mode === "game" ? townCard : null;
    interaction.extraStops = mode === "game";
    hud.setVisible(true);
    playing = true;
    // The tray's held piece's shaders, compiled ahead of the first drag (once, a moment after play starts).
    if (!heldWarmed) {
      heldWarmed = true;
      setTimeout(() => void interaction.warmHeld(), 1500);
    }
    stats.record({ e: "start", mode, fresh });
    stretchFrom = performance.now();
    clearTimeout(statsAskTimer);
    if (mode === "sandbox" && stats.shouldAsk) statsAskTimer = window.setTimeout(askStats, SANDBOX_ASK_MS);
    save();
    goalsPanel.setVisible(mode === "game");
    // An industry you place must stand near what it works with (trees, fields): Game mode's rule.
    // (A school stands beside a town, one a town: the one being moved doesn't count against itself.)
    interaction.siteRule =
      mode === "game"
        ? (type, pose, ignoreId, y) =>
            siteWhy(game.landscape, type, pose, (town) => schoolOf(game.world, town, (id) => ignores(ignoreId, id)), plantedCells(game.landscape, game.world.props)) ??
            haltWhy(game.landscape, type, pose) ??
            // (Grand Central stands by the city that's building it: src/game/grand.ts.)
            centralWhy(game.world, type, haltTown(game.landscape, pose)) ??
            // (Two levels under a town: the digging's paid for as it goes down, and refused if the coins are short.)
            (y !== undefined ? digWhy(game.world, progress, type, pose, y) : null)
        : null;
    // Tunnels: learned in Game mode, always in Sandbox.
    game.setTunnels(mode === "sandbox" || progress.learned.has("tunnels"));
    // A drawn line uses only the pieces in the toy box (Game mode).
    interaction.draw.stock = mode === "game" ? pieceStock : null;
    interaction.tunnelStock = mode === "game" ? () => pieceStock("tunnel-mouth-short") : null;
    interaction.draw.unlearned = mode === "game" ? pieceUnlearned : null;
    // A tap on a road turns a turntable to it (Game mode: once Turntable and roundhouse is learned; Sandbox, always).
    interaction.deckRoads = () => mode !== "game" || progress.learned.has(TURNTABLE_CONTROLS);
    // Road squares cost coins (Game mode's Roads blueprint): a square beyond those in the box is bought as it goes down.
    interaction.roadTill = mode === "game" ? { refuse: (added) => roadRefusal(added) } : null;
    if (mode === "game") {
      ensureGameModels();
      syncPlaceStyles();
      townLife.reset();
      passengersOn();
      progress.coverMap(game.world);
      // (The lanes the map came with are yours: a new game's, or a save's from before roads were bought.)
      progress.coverRoads(roadsOnMap(game.landscape.grid));
      // (Squares dug under towns before digging was paid for (an older save's tunnels): counted as paid.)
      progress.dug = Math.max(progress.dug, squaresDugUnder(game.world));
      // (A save from before first-time gifts, or from before each place's growth was kept: its towns' levels were
      // reached already.)
      progress.coverTowns(game.landscape.towns.map((t) => [t.id, townLife.status(t.id).level] as const));
      // (A save from before the first-flour bonus whose towns have had flour: it's had its first.)
      flourBefore(progress, game.world);
      syncLandmarks();
      hud.trayBadge = trayBadge;
      hud.trayLock = (item) => {
        const lock = lockOf(item);
        return lock && unlockHow(progress, lock.tech);
      };
      hud.trayKnown = (item) => (item.kind === "road" ? progress.learned.has(ROAD_TECH[item.piece]) : item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop" ? true : [...thingsFor(item).keys()].every((id) => progress.knows(id) && (!isGift(id) || (progress.owned.get(id) ?? 0) > 0)));
      // A tab that needs a blueprint (Roads) shows once it's learned.
      hud.tabKnown = (tech) => progress.learned.has(tech);
      hud.refreshTabs();
      hud.setCoins(progress.coins);
      refreshBoard();
    } else {
      townLife.clear();
      retireStyles([]);
      detachResearch(game.economy);
      detachPassengers(game.world);
      detachEngines(game.world);
      game.economy.craneTicks = CRANE_TICKS;
      game.economy.craneLoads = 1;
      game.economy.wagonCapacity = WAGON_CAPACITY;
      game.economy.yardMachines = false;
      showWaiting();
      shownDelivered = new Map();
      hud.trayBadge = null;
      hud.trayLock = null;
      hud.hideLockNote();
      hud.trayKnown = null;
      hud.tabKnown = null;
      hud.refreshTabs();
      hud.setCoins(null);
    }
    industriesChanged();
    // Rewards waiting from before (Game mode): the badge, the sheet shut.
    closeRewards();
    checkGoals(false);
    hud.firstVisitHelp();
  }

  const listen = (kind: SoundKind, x: number, z: number): [number, number] => {
    // Volume follows what's seen (0 off screen or too small to see: `hear`); pan follows screen position.
    const t = game.controls.target;
    const volume = hear(game.eye, kind, x, 0, z);
    const right = { x: Math.cos(game.camera.rotation.y), z: -Math.sin(game.camera.rotation.y) };
    const pan = ((x - t.x) * right.x + (z - t.z) * right.z) / 900;
    return [volume, pan];
  };
  // A big station's guard raises his flag as a train sets off: a soft whistle, heard from the camera as its trains are.
  game.onGuardFlag = (x, z) => audio.guardWhistle(...listen("station", x, z));

  const carPoint = (trainId: number, bogie = 0) => game.sim.getTrain(trainId)?.world[bogie];
  const whistles = new WhistlePosts();
  // The Telegraph's wires from each signal box along its poles (built again only when the props change).
  const telegraphWires = new TelegraphWires(game.mats.lacquer("#3a3a3a"));
  game.scene.add(telegraphWires.mesh);
  const crossingBells = new CrossingBells();
  /**
   * Which engine by a whistle post whistles in a frame, and how loud: heard from the camera as `listen` hears its
   * clacks (louder the bigger it is on screen), the most audible train's whistle winning over a fainter one's (audibility saturates when close, and ties go to the first).
   */
  const whistleCalls = new WhistleCalls();
  const playWhistle = (v: number, pan: number) => audio.whistle(v, pan);
  const trainAlive = (id: number) => !!game.sim.getTrain(id);
  const whistleFor = (trainId: number, v: number, pan: number) => {
    const t = game.sim.getTrain(trainId);
    if (!t || !whistles.has(t.bogies[0].pieceId) || !t.cars.some((c) => c.kind === "engine")) return;
    whistleCalls.offer(trainId, v, pan, performance.now());
  };
  /** Where a depot's crane works (world plan point). */
  const depotPoint = (depotId: number) => {
    const d = game.economy.depot(depotId);
    const p = d && game.layout.getPiece(d.pieceId);
    if (!d || !p) return null;
    return { x: p.pose.x + Math.cos(p.pose.heading) * d.craneAt, z: p.pose.z + Math.sin(p.pose.heading) * d.craneAt };
  };
  /** Each kind of engine sound's level and pace this frame (made once: filled every frame). */
  const hums: Record<EngineSound, { level: number; pace: number }> = { steam: { level: 0, pace: 0 }, diesel: { level: 0, pace: 0 }, electric: { level: 0, pace: 0 } };
  let shownDelivered = new Map<number, number>();
  /** Update a town's sign when its delivery count changes (made once: called every frame). */
  const showDelivered = (n: number, townId: number) => {
    if (shownDelivered.get(townId) === n) return;
    shownDelivered.set(townId, n);
    game.landscapeView.setDelivered(townId, n);
  };

  // Performance overlay (backtick).
  let fps = 60;
  window.addEventListener("keydown", (e) => {
    // Typing (a debug report's note): the keys are the text's.
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "TEXTAREA" || tag === "INPUT") return;
    if (e.key === "`") hud.perf.hidden = !hud.perf.hidden;
    // Esc puts away the topmost thing: the ☰ menu first (it sits over the map and the board), then the map or board.
    if (e.key === "Escape" && hud.menuOpen) {
      hud.closeMenu();
      return;
    }
    if (e.key === "Escape" && mapCtrl.open) mapCtrl.close(true, true);
    if (e.key === "Escape" && board.open) setBoardOpen(false);
    if (e.key === "Escape" && engineCard.engineSheet.now?.open) engineCard.engineSheet.now.close();
    if (e.key === "Escape" && historySheet.now?.open) historySheet.now.close();
    // (A line sheet with no train's card under it: Esc closes it, as it closes a card. A train's planning ends as its
    // card closes.)
    if (e.key === "Escape" && routesCtrl.planning && routesCtrl.sheetEngine === -1) setPlanning(false);
    if (e.key === "Escape" && linesCtrl.open) linesCtrl.close();
    if (e.key === " " && !title.shown && tag !== "BUTTON") {
      e.preventDefault();
      game.paused = !game.paused;
      hud.setPaused(game.paused);
    }
  });
  /**
   * The opening view: a medium view of where track was last put down (else of the track built so far) or, on a bare
   * map, the first two towns (in Game mode, with a hint to join them: Sandbox has no goals).
   */
  /**
   * Back to the player's railway (the brand tapped): all the track they've laid, framed (or, before any, the first two
   * towns), keeping the way the view faces.
   */
  function backToRailway(): void {
    // The track, end to end (its pieces' ends and middles), or the first towns' stations if there's none yet.
    const points: Vector3[] = [];
    const end = createWorldConnector();
    for (const id of game.layout.pieceIds()) {
      const piece = game.layout.getPiece(id)!;
      if (isFixedPiece(id) || piece.type === "riser") continue;
      const c = pieceCentre(game.layout, id);
      points.push(new Vector3(c.x, piece.y, c.z));
      const n = getPieceDef(piece.type, piece.flipped).connectors.length;
      for (let i = 0; i < n; i++) {
        game.layout.worldConnector(connectorRef(id, i), end);
        points.push(new Vector3(end.x, end.y, end.z));
      }
    }
    if (points.length === 0) for (const t of game.landscape.towns.slice(0, 2)) points.push(new Vector3(t.station.x, 0, t.station.z));
    if (points.length === 0) return;
    // Facing along it (up a phone held upright), turned the shorter way round from where the view faces now.
    const f = frameAlong(points, game.camera.fov, game.camera.aspect, GOAL_MARGIN);
    const now = new Spherical().setFromVector3(game.camera.position.clone().sub(game.controls.target));
    let theta = f.theta ?? now.theta;
    if (Math.abs(Math.atan2(Math.sin(theta - now.theta), Math.cos(theta - now.theta))) > Math.PI / 2) theta += Math.PI;
    // In the room the HUD leaves: below the top bar (and the goals), above the tray.
    const r = game.canvas.getBoundingClientRect();
    let top = 0;
    for (const e of document.querySelectorAll(".hud .brand, .hud .actions, .hud .goals")) {
      const b = e.getBoundingClientRect();
      if (b.height > 0 && b.top < r.height / 3) top = Math.max(top, b.bottom - r.top);
    }
    // (Above the tools floating over the tray too, Draw and Turn, where they float: not on a phone, where they're in its row.)
    let bottom = r.height;
    for (const e of [hud.tray, ...document.querySelectorAll(".tray-draw, .tray-orient")]) {
      const b = e.getBoundingClientRect();
      if (b.height > 0) bottom = Math.min(bottom, b.top - r.top);
    }
    const fit = fitToRect(points, game.camera, now.phi, theta, { left: 0, top, right: r.width, bottom }, r.width, r.height, 24);
    game.follow(-1);
    game.director.glideTo(fit.target, Math.min(fit.distance, game.controls.maxDistance), { theta, duration: 0.9 });
  }

  function openingView(): void {
    let at = loadLastBuilt(mode);
    if (!at) {
      // No note of it (an older save): the middle of the track built so far.
      let n = 0;
      let x = 0;
      let z = 0;
      for (const id of game.layout.pieceIds()) {
        if (isFixedPiece(id) || game.layout.getPiece(id)!.type === "riser") continue;
        const c = pieceCentre(game.layout, id);
        x += c.x;
        z += c.z;
        n++;
      }
      if (n > 0) at = { x: x / n, z: z / n };
    }
    if (at) {
      game.lookAt(new Vector3(at.x, 0, at.z), OPENING_DISTANCE, 1.0);
      return;
    }
    const [a, b] = game.landscape.towns;
    if (!a || !b) return;
    // The two stations to join, along the screen's long side (up a phone held upright), close enough to see them.
    const f = frameAlong([a.station, b.station], game.camera.fov, game.camera.aspect, GOAL_MARGIN);
    game.lookAt(new Vector3(f.x, 0, f.z), f.distance, 0.95, f.theta);
    // The hint toast shows across the top of the screen: the view leans toward the upper town (and stands back a
    // little), so neither town is under it.
    const up = [a.station, b.station].map((s) => new Vector3(s.x, 0, s.z).project(game.camera).y);
    const top = up[0] > up[1] ? a.station : b.station;
    const lean = 0.15;
    game.lookAt(new Vector3(f.x + (top.x - f.x) * lean * 2, 0, f.z + (top.z - f.z) * lean * 2), f.distance * 1.3, 0.95, f.theta);
    if (mode !== "game") return;
    keepStartRuinsInView([a.station, b.station]);
    // Their names over them for a while (as "Show me" does): the chip only says "Join two towns".
    if (game.layout.pieceCount === game.stations.size + game.depots.size) {
      const grid = game.landscape.grid;
      const y = (p: { x: number; z: number }) => grid.groundY(Math.max(0, grid.cellAtWorld(p.x, p.z))) + 90;
      const labels = goalLabels(game.camera, game.canvas, [a, b].map((t) => ({ x: t.station.x, y: y(t.station), z: t.station.z, text: t.name })), 9);
      if (labels) game.flourishes.add(labels);
    }
    // A bare map: suggest the first job.
    if (game.layout.pieceCount === game.stations.size + game.depots.size) {
      window.setTimeout(() => {
        if (game.layout.pieceCount === game.stations.size + game.depots.size) hud.toast(`Join ${a.name} and ${b.name} with track`, false, 6000);
      }, 1200);
    }
  }
  /**
   * The opening view slid sideways (not drawn back) just enough that the old industries' ruins by the first towns are
   * on the screen whole, their yards and buildings, if the towns' stations (`keep`) stay on it too. QA, 390 × 844: the
   * starter's old farm stood at the screen's left edge, half off it. A few points projected, once, at the start.
   */
  function keepStartRuinsInView(keep: readonly { x: number; z: number }[]): void {
    const mid = { x: keep.reduce((s, p) => s + p.x, 0) / keep.length, z: keep.reduce((s, p) => s + p.z, 0) / keep.length };
    const span = Math.max(...keep.map((p) => Math.hypot(p.x - mid.x, p.z - mid.z)));
    const ruins = (game.landscape.sites ?? []).filter((s) => !s.cleared && Math.hypot(s.centre.x - mid.x, s.centre.z - mid.z) < span * 1.5);
    if (ruins.length === 0) return;
    const margin = 12;
    const width = game.canvas.getBoundingClientRect().width;
    const sx = (x: number, y: number, z: number) => {
      game.camera.updateMatrixWorld();
      return ((new Vector3(x, y, z).project(game.camera).x + 1) / 2) * width;
    };
    // (A ruin's yard, buildings and stub: the box a tap on it finds it in, `ruinAt`'s.)
    const corners = ruins.flatMap((s) => {
      const c = Math.cos(s.piece.heading);
      const n = Math.sin(s.piece.heading);
      return [[-12, -30], [228, -30], [228, 130], [-12, 130]].map(([t, l]) => ({ x: s.piece.x + c * t - n * l, z: s.piece.z + n * t + c * l }));
    });
    for (let k = 0; k < 2; k++) {
      const xs = corners.map((p) => sx(p.x, 30, p.z));
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      const dx = lo < margin ? margin - lo : hi > width - margin ? width - margin - hi : 0;
      if (Math.abs(dx) < 1 || hi - lo > width - 2 * margin) return;
      // The view's right, along the ground, and how many pixels a step of it moves the ground at the view's middle.
      const target = game.controls.target.clone();
      const right = new Vector3().setFromMatrixColumn(game.camera.matrixWorld, 0).setY(0).normalize();
      const perMm = (sx(target.x + right.x * 100, 0, target.z + right.z * 100) - sx(target.x, 0, target.z)) / 100;
      if (!(perMm > 0)) return;
      const back = { target, distance: game.camera.position.distanceTo(target) };
      const spherical = new Spherical().setFromVector3(game.camera.position.clone().sub(target));
      game.lookAt(target.clone().addScaledVector(right, -dx / perMm), back.distance, spherical.phi, spherical.theta);
      // (The first towns stay in view, or the view stays as it was.)
      if (keep.some((p) => sx(p.x, 20, p.z) < margin || sx(p.x, 20, p.z) > width - margin)) {
        game.lookAt(back.target, back.distance, spherical.phi, spherical.theta);
        return;
      }
    }
  }


  const skipGlide = () => {
    if (game.director.busy) game.director.cancel();
  };
  window.addEventListener("pointerdown", skipGlide, { capture: true });
  window.addEventListener("keydown", skipGlide, { capture: true });

  /** Trains first stuck in each other's way (nose to nose on a single line, say): once, say how they could pass. */
  let loopTipShown = (() => {
    try {
      return localStorage.getItem("woodrail.loopTip") === "1";
    } catch {
      return false;
    }
  })();
  /**
   * A line's trains waiting for each other on a long stretch (signals spec §7): once ever, after Signals is learned,
   * say a signal would let them follow, and show where. Looked for once a game second till said.
   */
  let followTold = (() => {
    try {
      return localStorage.getItem("woodrail.followTip") === "1";
    } catch {
      return false;
    }
  })();
  let followLooked = 0;
  function lookForFollowers(): void {
    // (Game mode: the situation tip says it, src/game/situation-tips.ts. Sandbox: this toast, once a device.)
    if (mode === "game" || followTold || Math.abs(game.simSeconds - followLooked) < 1) return;
    followLooked = game.simSeconds;
    const at = game.economy.sections.followSpot();
    if (at === -1) return;
    followTold = true;
    try {
      localStorage.setItem("woodrail.followTip", "1");
    } catch {
      // storage unavailable: it may show again next visit
    }
    hud.toast(FOLLOW_TIP, false, 8000, () => interaction.showSignalSpot(at));
  }

  /** A train too long for a lift is told so once (for a few minutes), not on every approach. */
  const tooLong = new TooLongNotice();
  /** The lifts heard riding (for the clunk as each gets there), and where. */
  const liftsHeard = new Map<number, { x: number; z: number }>();
  const fullToast = (_lineId: number, room: number, trains: number, more: number) => hud.toast(fullLineToast(room, trains, more), false, 6000);
  const stuckTip = (_engines: readonly number[], why: Stuck) => {
    // (Game mode: the situation tip says it, with a passing loops sheet and Show where. Sandbox: this toast, once.)
    if (why.kind === "in-way" && !loopTipShown && mode !== "game") showLoopTip();
  };
  function showLoopTip(): void {
    loopTipShown = true;
    try {
      localStorage.setItem("woodrail.loopTip", "1");
    } catch {
      // storage unavailable: it may show again next visit
    }
    hud.toast(headOnTip(mode !== "game" ? null : progress.learned), false, 6000);
  }

  // (The camera tutorial counts the player's own camera moves: told only on frames the camera moved.)
  game.onCameraMoved = () => hud.coach.cameraMoved();
  game.onFrame = (dt) => {
    devChecks?.frame();
    // (An open History sheet: drawn again only when its key changes.)
    historySheet.now?.refresh();
    interaction.refreshDepotCard();
    showSchoolYard();
    // The Turn arrow shows the next piece's or model's way as seen now, so it turns with the camera.
    hud.setTrayArrow(interaction.trayArrow(hud.propsTab && !interaction.holdingKit));
    hud.setHoldingKit(interaction.holdingKit);
    interaction.tick(dt);
    const now = performance.now();
    mapCtrl.tick(now);
    for (const kind of ENGINE_SOUNDS) hums[kind].level = hums[kind].pace = 0; // pace: the heard engines' speed, of top speed, weighted by how audible each is
    // Whistle posts' near track: worked out again only when the props or the track change.
    whistles.sync(game.layout, game.props, game.trackVersion);
    if (telegraphWires.sync(game.props, interaction.telegraph?.() ?? false)) game.invalidate();
    for (const e of game.events) {
      // A train too long for a lift's platform: it turns back at the end, and the player is told why (once).
      // (Once a train, not on each approach: by its cars, as it comes back from turning round a new train.)
      if (e.kind === "lift-refused") {
        if (tooLong.shouldTell(e.carIds, now, e.trainId)) hud.toast(TOO_LONG_MESSAGE);
      }
      const p = carPoint(e.kind === "turned" ? e.newTrainId : e.trainId, e.kind === "joint" ? e.bogie : 0);
      if (!p) continue;
      if (e.kind === "turned") {
        audio.rotate();
        continue;
      }
      const [v, pan] = listen("car", p.x, p.z);
      if (v === 0) continue; // not seen, so not heard: no sound to make
      // (Wheels over joints make no sound of their own: cut by ear, 2026-11-27.)
      if (e.kind === "joint") {
        // An engine coming onto track near a whistle post whistles (once as it passes).
        if (e.bogie === 0 && whistles.size > 0) whistleFor(e.trainId, v, pan);
      } else if (e.kind === "coupled") audio.magnet(v, pan);
      else if (e.kind === "derailed") audio.crash(v, pan);
      else if (e.kind === "buffer") audio.magnet(v * 0.6, pan);
    }
    whistleCalls.flush(now, playWhistle, trainAlive);
    // Level crossings: a soft "ding ding" as barriers come down, for one on the screen and big enough to see.
    const rung = crossingBells.ring(game.crossingsView.closing, now, (x, z) => listen("crossing", x, z));
    if (rung) audio.crossingBell(rung[0], rung[1]);
    // Engines: each kind's sound (steam, diesel, electric) at its running, heard engines' summed level, by the look of
    // the first engine pulling (a train's other engines sound the same).
    for (const t of game.sim.trains()) {
      if (t.derailed || t.speed < 5) continue;
      let pulling = -1;
      for (const c of t.cars) {
        if (c.kind === "engine" && c.lever !== 0) {
          pulling = c.id;
          break;
        }
      }
      if (pulling < 0) continue;
      const heard = hear(game.eye, "car", t.world[0].x, 0, t.world[0].z);
      if (heard === 0) continue;
      const h = hums[engineSound(game.sim.lookOf(pulling))];
      h.level += heard;
      h.pace += heard * Math.min(1, t.speed / (game.sim.topSpeed ? game.sim.topSpeed(t) : ENGINE_SPEED));
    }
    for (const kind of ENGINE_SOUNDS) {
      const h = hums[kind];
      audio.setHum(game.paused ? 0 : h.level, h.level > 0 ? h.pace / h.level : 0, kind);
    }
    // Train lifts: a clunk as one sets off and as it gets there (its winding makes no sound: cut by ear, 2026-11-27).
    // Nothing riding and none heard riding: one comparison.
    const riding = game.sim.ridingLifts();
    if (riding.length > 0 || liftsHeard.size > 0) {
      for (const id of riding) {
        const at = game.layout.getPiece(id) ? pieceCentre(game.layout, id) : null;
        if (!at) continue;
        const [v, pan] = listen("lift", at.x, at.z);
        // Booked whether or not it's audible: a silent clunk (v = 0) is a no-op in `knock`, so no stale entry arises.
        if (!liftsHeard.has(id)) {
          liftsHeard.set(id, at);
          audio.liftClunk(v, pan);
        }
      }
      for (const [id, at] of liftsHeard) {
        if (riding.includes(id)) continue;
        liftsHeard.delete(id);
        audio.liftClunk(...listen("lift", at.x, at.z));
      }
    }

    // Cranes: a clunk per unit, and a chime when planks reach a town. (Sawmills make no sound: cut by ear, 2026-11-27.)
    for (const e of game.economy.drainEvents()) {
      const at = depotPoint(e.depotId);
      if (!at) continue;
      const [v, pan] = listen("crane", at.x, at.z);
      if (v > 0) audio.clunk(v, pan); // the chime below isn't positional: it plays wherever the town is
      if (e.kind === "unloaded" && game.economy.depot(e.depotId)?.role === "town") audio.chime();
    }
    // Town signs: in Game mode what each town wants (and it grows when it gets it); in Sandbox, delivery counts.
    if (mode === "game") {
      if (playing) townLife.update();
      showWorkshop();
      showFarm();
      showSawmill();
      showHarbour();
      showAirport();
      showMast();
      water?.frame();
      showPower();
      showYardMachines();
      showTracks();
      showWaiting();
    } else game.economy.delivered.forEach(showDelivered);
    showOnPoints();
    // Goals after the towns: a delivery that grows a town is announced (with its tick folded in) before the poll could
    // see the new size and tick it on its own.
    if (now - goalsCheckedAt > 1000) {
      goalsCheckedAt = now;
      checkGoals(true);
    }
    showRibbon();
    animateDiscs();
    showRoute();
    linesCtrl.show();
    linesCtrl.showPlaceRoutes();
    keepCardSubjectInView();
    // (A train put on a line with no room for it: said once a line. Set on whichever economy the world has now.)
    if (game.economy.sections.onFull !== fullToast) game.economy.sections.onFull = fullToast;
    if (game.economy.stalls.onStuck !== stuckTip) game.economy.stalls.onStuck = stuckTip;
    lookForFollowers();
    engineCard.showEngineView();
    engineCard.showSummary();
    engineCard.showRefusals();
    // (The card's Overhaul as the train stops or starts, coins come and the works finish: a map lookup, the DOM only on change.)
    showOverhaul();
    showRoyalShed();
    engineCard.showEmpty();
    let derailed = false;
    for (const t of game.sim.trains()) if (t.derailed) derailed = true;
    hud.setRerailVisible(derailed);
    engineCard.showCraneNews();
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
    if (!hud.perf.hidden) {
      const info = game.renderer.info.render;
      hud.perf.textContent = `${fps.toFixed(0)} fps · sim ${game.simMs.toFixed(2)} ms · ${info.calls} draws · ${(info.triangles / 1000).toFixed(0)}k tris · ${game.layout.pieceCount} pieces · ${qualityFor(game.quality.tier).tier}`;
    }
  };

  // A bridge held still while its taller arches were being made: they come in without waiting for the finger to move.
  onPiecesBuilt(() => interaction.refreshHeld());
  hud.setHistory(false, false);
  updateConnections(false);

  (window as unknown as { woodrail: unknown }).woodrail = Object.assign(game, { airports, airships, harbours: harbourTrade, editor: () => editor, hud, interaction, title, mode: () => mode, progress: () => progress, journal, note, audio, learn: (id: string) => ((id = RENAMED[id] ?? id), progress.learned.add(id), learned(id)), showMe: () => showGoal(), goals: () => goals, stickers: () => stickers, tips: () => tips, situations: () => situations, trayThumbnailsSaved: () => trayThumbnailsSaved, routeShown: () => routesCtrl.routeViewShown, routeLanes: () => routesCtrl.routeViewLaneLength, linesShared: () => linesCtrl.sharedLength, lines: { sheetLine: () => routesCtrl.sheetLine, sheetEngine: () => routesCtrl.sheetEngine, open: (id: number) => openLineSheet(id) }, chainHints, mapSettled: () => mapCtrl.settled, slots });
  // (Its code is loaded the first time it's shown.)
  const statsCard = stats.available ? lazy(async () => new (await loadStatsCard()).StatsCard(hud.root, stats, (m) => hud.toast(m)), lazyFailed) : null;
  if (statsCard) hud.addStatsItem(() => statsCard.use((c) => c.show()));
  // "Report a bug or give feedback" (src/ui/feedback-sheet.ts), in a build with the cloud Worker to send it to.
  const feedbackUrl = ((import.meta.env.VITE_FEEDBACK_URL || import.meta.env.VITE_STATS_URL || import.meta.env.VITE_CLOUD_URL || "") as string).trim();
  if (crashes) hud.addCrashItem(() => !crashReportsOff(), () => setCrashReportsOff(!crashReportsOff()));
  if (feedbackUrl) {
    // (Its code is loaded the first time it opens.)
    const url = feedbackUrl;
    const sheet = lazy(async () => new (await loadFeedbackSheet()).FeedbackSheet(hud.root, url, {
      map: async () => {
        save();
        return { map: await mapText(mode), mode };
      },
      capture: () => game.capture(),
      info: () => ({ build: __BUILD_ID__ || "dev", badges: [...recentBreaks(), ...recentErrors()] }),
      toast: (m) => hud.toast(m),
    }), lazyFailed);
    hud.addFeedbackItem(() => {
      hud.hideCards();
      sheet.use((f) => f.show());
    });
  }
  // The sheets most often opened, fetched once the game has gone quiet (src/lib/prefetch.ts): they then open at once,
  // and still open in a tab older than the deploy now served (whose files may be gone by then). About 38 kB, 15 kB gzipped.
  // `woodrail.prefetched` is for the e2e (`npm run e2e:prefetch`). Built games only: the dev server has no old deploys to
  // lose, and its unbundled imports landing mid-test upset the click suite's wheel and tray drag.
  {
    const loads: Load[] = [loadBlueprintBoard, loadExplainerSheet, loadPaintSheet, loadCreditsSheet];
    if (statsCard) loads.push(loadStatsCard);
    if (feedbackUrl) loads.push(loadFeedbackSheet);
    const w = (window as unknown as { woodrail: { prefetched?: boolean } }).woodrail;
    if (!import.meta.env.DEV) void prefetchWhenIdle(loads).then(() => (w.prefetched = true));
  }
  /** The one-time "Help improve Woodrail?" question: put off while something else is being done. */
  function askStats(): void {
    if (!statsCard || !stats.shouldAsk || !playing) return;
    if (interaction.busy || document.querySelector(".card:not([hidden])")) {
      statsAskTimer = window.setTimeout(askStats, 5000);
      return;
    }
    statsCard.use((c) => c.ask());
  }
  if (cloud) {
    const card = new CloudCard(hud.root, cloud, {
      mode: () => mode,
      // Other railways are in storage now: the game starts again on them, without saving this one over them.
      reload: () => {
        playing = false;
        clearTimeout(saveTimer);
        reloadInto(mode);
      },
      toast: (m) => hud.toast(m),
      where: cloudWhere,
    });
    hud.addCloudItem(() => card.show());
    openCloudCard = () => card.show();
    cloud.onNote = (_m, note) => note && hud.toast(CLOUD_NOTES[note], false, 7000);
    // A newer copy from another device, taken while playing: the game starts again on it (without saving this one over
    // it), and says so then.
    cloud.mayTake = () => !interaction.busy;
    // Game progress merged with another device's (the railway as it is here): taken up now, before the next save.
    cloud.onMerged = (m) => {
      if (m !== "game" || mode !== "game") return;
      progress = Progress.fromJSON(loadProgress());
      progress.coverMap(game.world);
      progressSig = JSON.stringify(progress.toJSON());
      crafting.setProgress(progress);
      goals = new GoalTracker(loadGoals());
      steps = new StepTracker(loadSteps());
      stickers = new StickerTracker(loadStickers());
      stickersOpen = false;
      syncLandmarks();
      hud.setCoins(progress.coins);
      hud.refreshTrayBadges();
      refreshBoard();
      refreshPill();
      checkGoals(false);
    };
    cloud.onTaken = (m, note) => {
      try {
        if (note) sessionStorage.setItem(CLOUD_NOTE_KEY, JSON.stringify({ mode: m, note }));
      } catch {
        // (Not said.)
      }
      playing = false;
      clearTimeout(saveTimer);
      reloadInto(mode);
    };
  }
  game.start();
  // Opening in Game mode: start fetching its models now, ahead of play.
  if (mode === "game") ensureGameModels();
  loadBar.finish();
  // A newer deploy: offer a chip. Tapping it saves, then reloads past any cached page (the hash, a map link, stays).
  if (__UPDATE_CHECK__) {
    startUpdateCheck({
      currentBuild: __BUILD_ID__,
      onNewVersion: (build) =>
        hud.showUpdate(() => {
          saveOnLeaving();
          const url = `${location.pathname}?v=${encodeURIComponent(build)}${location.hash}`;
          if (playing) reloadInto(mode, url);
          else location.replace(url);
        }),
    });
  }
  restoreSession(mode, opening.fromSave);
  // The loading screen's toys play their entry in full before it moves on (it's short, and capped).
  void entryPlayed().then(() => {
    trayThumbnailsSaved = drawTrayThumbnails();
    if (opening.linked) {
      enter(mode);
      openingView();
    } else showTitleOverOpening();
    if (!overOpening) dismissLoading();
    // The game's save couldn't be opened (kept in Your games): said there, over the title, with the game in view.
    if (!opening.linked && bootState.unreadableNote !== null) {
      openGames(bootState.unreadableNote);
      bootState.unreadableNote = null;
    }
  });
}

// Let the loading screen paint, carve the track pieces in background workers (several at once), then build the rest.
requestAnimationFrame(() =>
  setTimeout(() => {
    // No 3D drawing in this browser: nothing could be drawn, so say so and what to try, and load nothing more.
    if (!webglWorks()) {
      showNoWebgl();
      return;
    }
    const t0 = performance.now();
    // The trains and the map's building parts are needed before anything is built: the loading screen stays until
    // they're in (each fetch retries), and offers to try again if they can't be had.
    const models = (): Promise<void> =>
      loadBlenderModels().catch((e: unknown) => {
        console.error("Woodrail: couldn't load the models", e);
        return new Promise<void>((resolve) => offerRetry(() => resolve(models())));
      });
    // (Zod and the save's schemas, not in the first download: wanted before the save is read, below. Each fetch
    // retries; if they still can't be had, the same offer to try again.)
    const schemas = (): Promise<void> =>
      loadSaveSchemas().catch((e: unknown) => {
        console.error("Woodrail: couldn't load the save's schemas", e);
        return new Promise<void>((resolve) => offerRetry(() => resolve(schemas())));
      });
    void loadModelSet("trains").then(() => loadBar.set("trains", 1), () => {});
    void loadModelSet("dressing", true).then(() => loadBar.set("dressing", 1), () => {});
    void Promise.all([
      TrackView.carveInBackground(PIECE_TYPES),
      loadCached<Map<string, string>>("thumbnails", __BUILD_ID__).then((t) => (loadBar.set("thumbnails", 1), t)),
      models(),
      texturesKept,
      schemas(),
    ]).then(async ([, thumbs]) => {
      // (What's left is mostly building the map, in long tasks the bar can't be redrawn in: it creeps on by itself.)
      loadBar.creep(0.96);
      // The cloud check, under way all this while: waited for only a little longer than the rest took.
      const cloudNotes = { ...takeCloudNote(), ...((await Promise.race([cloudStarted, sleep(CLOUD_WAIT_MS).then(() => ({}))])) as CloudNotes) };
      cloud?.cutoff();
      // Only the pieces the opening railway has (and the title's picture) are waited for: the rest carry on carving
      // in the background, and any wanted before its turn shows as a stand-in for a moment.
      // (A map pasted into the link for a bug report, dev only: put in storage, then opened as the autosave is.)
      const linkedMap = await loadLinkedMap();
      if (linkedMap) {
        saveLastMode(linkedMap);
        try {
          sessionStorage.setItem(RESUME_KEY, linkedMap);
        } catch {
          // No session storage: the title, with the map behind it.
        }
      }
      // (The cloud's check and a pasted map may have written the game's keys: Your games mended to match.)
      slots.startUp();
      const opening = initialWorld(await keepUnreadableGame());
      const wanted = [...new Set([TITLE_ART_PIECE, ...[...opening.world.layout.pieceIds()].map((id) => opening.world.layout.getPiece(id)!.type)])];
      let ready = 0;
      await Promise.all(wanted.map((t) => TrackView.whenBuilt(t).then(() => loadBar.set("pieces", ++ready / wanted.length))));
      console.info(`Woodrail: track pieces ready in ${Math.round(performance.now() - t0)} ms (${wanted.length} kinds; the rest in the background)`);
      boot(thumbs, opening, cloudNotes);
      const madeTextures = texturesMade();
      if (madeTextures) void saveCached("textures", __BUILD_ID__, madeTextures);
      // (The game's materials are made: the pixels kept for them can go.)
      forgetTextureCache();
    });
  }, 30),
);

import { lazy, type Lazy } from "./lib/lazy";
import { type Load, prefetchWhenIdle } from "./lib/prefetch";
import { loadBlueprintBoard, loadCloudCard, loadCreditsSheet, loadExplainerSheet, loadFeedbackSheet, loadPaintSheet, loadStatsCard } from "./ui/lazy-chunks";
import type { CloudCard } from "./ui/cloud-card";
import { Spherical, Vector3 } from "three";
import { ToyAudio } from "./audio/audio";
import { Editor, pieceCentre, TRAIN_ON_TRACK } from "./editor/editor";
import { FAR_EDGE_SLACK, frameAlong, frameDistance } from "./game/camera-director";
import { Game, type GameWorld } from "./game/game";
import { Interaction } from "./game/interaction";
import { buildStarterWorld, createWorld, freshGameWorld, landForSale, newMapSeed, plotsForSale, syncMapDepots } from "./game/world";
import { landFacts } from "./game/map-sites";
import type { LandView } from "./ui/land-card";
import { connectedPairs, mapSettingsOf, PLOT_DEPTH, PLOT_WIDTH, townOnTrack, type PlotCoord } from "./landscape";
import { TOWN_MOVED_ON } from "./game/town-moves";
import { mapCode } from "./landscape/water";
import { saveLastBuilt, saveLastMode, type GameMode } from "./game/modes";
import { loadLinkedMap, mapText } from "./persist/bug-map";
import { loadSaveSchemas } from "./persist/schemas";
import { hasOlderSave, hasSave, loadFromStorage, lockSaves, loadGoals, loadProgress, loadSession, loadSteps, loadStickers, loadStickersSeen, OLDER_SAVE, saveGoals, saveProgress, saveSteps, saveStickers, saveStickersSeen, serializeWorld } from "./persist/save";
import type { EditKind } from "./persist/cloud";
import { recentErrors, reporter, startLog, type Reporter } from "./debug/report";
import { GoalTracker, goalTickTitle, payGoal } from "./game/goals";
import { StickerTracker } from "./game/stickers";
import { signalStylesFor } from "./game/signal-hand";
import { GoalTicks, goalsDoneText, GROWTH_JOIN_S, joins, TOAST_TITLES } from "./game/goal-ticks";
import { GoalsPanel } from "./ui/goals-panel";
import { dateOf, dateText } from "./game/calendar";
import { Journal, type JournalEntry, type JournalPlace, type NoteInput } from "./game/journal";
import { loadBlenderModels, loadModelSet } from "./render/blender-models";
import { goalMarks, SQUARE_RING } from "./render/goal-marks";
import { statusOf, TownLife } from "./game/town-life";
import { DeliveryVans } from "./game/delivery-vans";
import { Buses } from "./game/buses";
import { TownCars } from "./game/town-cars";
import { bridgeInWay, pieceSpots } from "./game/far-bridge";
import { landPrice } from "./game/land-price";
import { firstFoodNews } from "./game/food-text";
import { deliveredAll, deliveredSoFar, describeThings, firstLoadsNews, FIRST_FLOUR_BONUS, firstTimeGift, flourBefore, offerOnGrowth, payDelivery, redrawOldOffers } from "./game/rewards";
import { landmarkOf, schoolTakesFor, placedSchools, schoolGrade } from "./game/landmarks";
import { Progress } from "./game/progress";
import { Crafting } from "./game/crafting";
import { swapRefusal, SWAP_WHY } from "./game/swap-engine";
import { isGift, thingName, thingsFor, type ThingId } from "./game/things";
import { HALT_KITS, HALT_REACH, haltTown, haltWhy, isSightStop, METRO_KIT, INDUSTRY_ROLE } from "./game/world";
import { digWhy, settleDigging, squaresDugUnder } from "./game/metro";
import { HaltReachView } from "./render/halt-reach-view";
import { plantedCells, schoolOf, siteWhy } from "./game/industries";
import { lostStopName, routeStops } from "./game/route-stops";
import { trainsForReport } from "./game/engine-status";
import { WAGON_SAME_DONE } from "./game/warehouse-text";
import { LIFT_TIP, liftHeldMessage, liftTipSeen, markLiftTipSeen } from "./game/lift-notice";
import { attachResearch, detachResearch, wants as researchWants, type StudyClock } from "./game/research";
import { pillResearch, schoolCard, schoolCardKey, showMePick, pickAfterTick, unlockHow } from "./game/research-text";
import { TelegraphWires } from "./render/telegraph-wires";
import { machineNote } from "./game/yard-machine-words";
import { applyCranes, Counters } from "./game/upgrades";
import { BIG_TOP, bigTopSpot, CIRCUS_FARE, circusTick } from "./game/circus";
import { nextSpeed, speedsOpen } from "./game/time-scale";
import { attachEngines, detachEngines } from "./game/engines";
import { CARRIES } from "./economy/cargo";
import { BOAT_SAIL, HarbourTrade } from "./game/harbours";
import { CRANE_TICKS, WAGON_CAPACITY } from "./economy/constants";
import { RENAMED } from "./game/blueprints";
import { attachPassengers, detachPassengers, waitingCap } from "./game/passengers";
import { attachWater, type WaterControls } from "./ui/water-controls";
import { attachSecrets, type SecretControls } from "./ui/secret-controls";
import { secretOfStop } from "./game/secrets";
import { isFarBridge, isSecretKit } from "./track";
import { centralWhy, countRider, earned as grandEarned, MUSEUM_COINS } from "./game/grand";
import { WONDERS, wonderAt, wonderSite, wonderTapId, type WonderId } from "./game/wonders";
import { WonderDay } from "./game/wonder-day";
import { ChainHintsController } from "./game/chain-hints-controller";
import { GOAL_MARGIN, TipsController } from "./game/tips-controller";
import { EngineWorksController } from "./game/engine-works-controller";
import { describeNeed, ResearchController } from "./game/research-controller";
import { frameOf, frameToWorld } from "./landscape/secrets";
import { retireStyles } from "./props/storeys";
import { aOrAn } from "./economy/goods";
import { costTag } from "./ui/cost-tag";
import { GOODS_ICON } from "./economy/cargo";
import { noteContextLost, qualityFor, saveQualityOverride, tellSteppedDown } from "./render/quality";
import { ContextLostCard } from "./ui/context-lost";
import { showNoWebgl, webglWorks } from "./ui/no-webgl";
import { onCarverFailed } from "./render/carver";
import { DepotCardsController } from "./game/depot-cards-controller";
import { RoutesController } from "./game/routes-controller";
import { crashReportsOff, setCrashReportsOff } from "./feedback/crash";
import { loadCached, saveCached } from "./render/piece-cache";
import { forgetTextureCache, texturesMade } from "./render/textures";
import { onPiecesBuilt, TrackView } from "./render/track-view";
import { ignores, isLift, PIECE_TYPES } from "./track";
import { trainKey } from "./sim";
import { historyView } from "./ui/history-text";
import { Hud } from "./ui/hud";
import { closeNotice, closeTopSheet } from "./ui/esc-sheets";
import { installSwipeGuard } from "./ui/swipe-guard";
import { viewOf } from "./ui/controls-tutorial";
import { GAME_INDUSTRY_TAB, trayKey, type TrayItem } from "./ui/tray-catalogue";
import { ROAD_TECH, roadsOnMap } from "./game/road-box";
import { TURNTABLE_CONTROLS } from "./game/deck-roads";
import { loadMuted, saveMuted } from "./ui/prefs";
import { languageCode, mid, msg, say, tr, trn, type Msg } from "./i18n";
import { addressFor, byMachine, currentLanguage, languageChoices, saveLanguage, startLanguage } from "./i18n/choose";
import { TITLE_ART_PIECE, TitleScreen } from "./ui/title";
import { DEFAULT_CHOICES, NEW_GAME_WARNING, NewGameSheet, type NewGameChoices } from "./ui/new-game";
import { installClickShield } from "./ui/click-shield";
import { openElsewhere } from "./persist/page-claim";
import { startUpdateCheck, updateQuietly } from "./ui/update-check";
import { installFocusRing, spacePauses } from "./ui/focus-ring";
import { showElsewhereCard } from "./ui/elsewhere-card";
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

/** Room round a news place made of several spots (new houses, a connection). */
const PLACE_MARGIN = 140;

/** How long after "Place a school" ticks (its toast first) the research picker opens on the next goal's research. */
const PICK_AFTER_TICK_MS = 2200;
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
  reloadInto,
  RESUME_KEY,
  saveFlag,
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
import type { AppContext } from "./game/app-context";
import { TrayGate } from "./game/tray-gate";
import { RoomFraming } from "./game/room-framing";
import { TownCardController } from "./game/town-card-controller";
import { RuinsController } from "./game/ruins-controller";
import { LandscapingController } from "./game/landscaping-controller";
import { SecondTick } from "./game/second-tick";
import { installDebugHandle } from "./debug/debug-handle";
import { SaveController } from "./game/save-controller";
import { GamesController } from "./game/games-controller";
import { TitleController } from "./game/title-controller";
import { entryPlayed, loadBar, offerRetry, sleep, texturesKept, toys } from "./game/loading-screen";
import { TrayPictures } from "./game/tray-pictures";
import { HomeViews } from "./game/home-views";
import { TrainCalls } from "./game/train-calls";
import { YardsController } from "./game/yards-controller";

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
    return found ? { log: game.economy.history.trains.get(trainKey(found.train)), name: game.sim.nameOf(id) || tr("This train") } : null;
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
      const what = subject.startsWith("boat:") ? tr("the docks it called at lately, newest first. Tap one to see it.") : tr("the stops it called at lately, newest first. Tap one to see it.");
      return { name: s.name, what, view: historyView(s.log, game.simSeconds, nameOf) };
    },
    frame: (depotId) => chainCtl.showPlace(depotId),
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
  // Stations and depots never move (to take up joint play, or to close a near miss).
  // (And a found secret's halt: the game laid it, where the secret is. src/game/secrets.ts.)
  const isFixedPiece = (id: number): boolean => {
    const type = game.layout.getPiece(id)?.type ?? "straight-216";
    return [...game.stations.values(), ...game.depots.values(), ...game.ruins.values()].includes(id) || isSecretKit(type) || isFarBridge(type);
  };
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
        hud.toast(say(LIFT_TIP), false, 4000);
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
    // (Nor does an undo or redo put track back through what a town has built since.)
    ed.refusePiece = (p) => (townOnTrack(game.landscape, p.type, p.flipped, p.pose, p.y) ? say(TOWN_MOVED_ON) : null);
    // An undo or redo refused: it would take up or move track a train is on (and derail it).
    ed.onTrainOn = () => {
      hud.toast(say(TRAIN_ON_TRACK));
      audio.refuse();
    };
    ed.onLandChange = (slots) => {
      game.editLand(slots);
      scheduleSave();
    };
    ed.onRoadsChange = (slots, trees) => {
      game.roadsEdited(slots, trees);
      // Game mode: road squares beyond the box are bought now they're down; the tray's road counts follow.
      if (mode === "game") tray.settleRoads();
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
  let interaction: Interaction;
  /** River barges on screen (made once the HUD and interaction are: `attachWater`). */
  let water: WaterControls | null = null;
  /** A grand project's site being placed, before it's paid for (Start, then Build here or Cancel), or null. */
  let grand: GrandController;
  let secrets: SecretControls | null = null;
  const audio = new ToyAudio();
  let muted = loadMuted();
  audio.setMuted(muted);
  // Tray pictures: saved from an earlier visit to this build, or drawn now (and saved for next time), the title's now:
  // src/game/tray-pictures.ts.
  const pictures = new TrayPictures({ game, hud: () => hud, pictureCame: (key) => board.pictureCame(key) }, savedThumbnails);
  const thumbnails = pictures.thumbnails;
  const wantPictures = (items: readonly TrayItem[], from: "tray" | "board") => pictures.want(items, from);
  pictures.drawTitleArt();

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
        if (mode === "game" && landscaping.tool) hud.chooseLandTool(null);
        if (tray.allowed(item)) interaction.startTrayDrag(item, e);
      },
      trayTap: (item, pointerType) => {
        if (mode === "game" && landscaping.tool) hud.chooseLandTool(null);
        // A click (a mouse or pen) on a piece, a model or a train carries it, for clicks on the map to put down (or puts
        // it away, if it was carried). Saying why if it can't come out: the toy box is asked again as each goes down.
        if ((item.kind === "piece" || item.kind === "prop" || item.kind === "train") && pointerType !== "touch") {
          if (interaction.isCarried(item) || tray.allowed(item, false)) interaction.carryTrayItem(item);
          return;
        }
        // A tap on a piece puts the ready one away, or has this one wait at the end of the line (or says why it can't
        // come out); on a train, only says why. It never makes anything: that's for a drag out of the tray, or the
        // tap that puts the waiting piece down.
        if (item.kind === "piece") {
          if (interaction.isArmed(item) || tray.allowed(item, false)) interaction.tapTrayPiece(item);
        } else if (tray.allowed(item, item.kind !== "train")) interaction.tapTrayPiece(item);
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
        hud.toast(n ? trn(n, "Re-railed {n} train", "Re-railed {n} trains") : tr("Nothing to re-rail"));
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
      renameEngine: (id, name) => interaction.renameEngine(id, name),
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
      showPlace: (id) => chainCtl.showPlace(id),
      toggleChainHints: () => chainCtl.set(!chainCtl.on),
      toggleTips: () => tipsCtl.setOn(!tipsCtl.on),
      toggleDispatcher: () => setDispatcherOn(!game.economy.dispatcherChoice),
      tabOpened: (id) => {
        // Sandbox's Industries tab: the industries' models (Game mode's set) come in the first time it opens.
        if (id !== "industries" || mode !== "sandbox") return;
        ensureGameModels();
        chainCtl.chainTip("chains-tab", tr("Industries make goods, some from other goods. Pick one up: gold rings show where its goods come from, green rings where they go"));
      },
      turnCar: () => interaction.turnSelectedCar(),
      swapEnds: () => engineCard.swapEnds(),
      swapEngine: () => {
        const id = interaction.openEngineCarId;
        if (id === -1) return;
        const why = swapRefusal(game.world, id, null, engineCard.swapRules());
        if (why) return hud.toast(SWAP_WHY[why] ? say(SWAP_WHY[why]) : tr("Can't swap this engine now"), false, 2500);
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
        askNewMap(mode, tr("This map is put away for a new one."), (c, seed) => {
          saveLastBuilt(mode, null);
          setWorld(createWorld(seed, false, true, mode === "game", c));
          scheduleSave();
          game.frameLayout();
        }),
      resetStarter: () => {
        saveLastBuilt(mode, null);
        setWorld(buildStarterWorld(mode === "game"));
        scheduleSave();
        game.frameLayout();
        openingView();
      },
      toggleExpand: () => setExpanding(!expanding),
      toggleMap: () => mapCtrl.toggle(),
      // The pill opens the picker on the research it shows (QA P5: "Routes 10/40🪙", up next, opened on another).
      toggleBoard: (pill) => setBoardOpen(!board.open, (pill && pillResearch(progress)) || undefined),
      buyLand: () => buyLand(),
      shapeLand: () => landscaping.shapeChosen(),
      clearRuin: () => ruins.clearShownRuin(),
      restoreRuin: () => ruins.restoreShownRuin(),
      // (What `newGame` really resets, `resetGoals` and a fresh map: the map, its track and trains, and the progress
      // (coins, research, things owned), goals, stickers, tips and the Journal. Nothing of the game is kept.)
      newGame: () => askNewMap("game", say(NEW_GAME_WARNING), (c, seed) => void newGameBeside(c, seed)),
      yourGames: () => openGames(),
      openLines: () => linesCtrl.openLines(),
      titleScreen: () => showTitle(),
      copyMap: () => void saving.copyMap(),
      mapCode: () => mapCode(mapSettingsOf(game.landscape)),
      copyMapCode: () => {
        const code = mapCode(mapSettingsOf(game.landscape));
        void navigator.clipboard.writeText(code).then(
          () => hud.toast(tr("Copied the map seed {code}: type it into a new game's seed to play this map", { code })),
          () => hud.toast(tr("The map seed is {code}", { code })),
        );
      },
      home: () => backToRailway(),
      toggleQuality: () => {
        saveQualityOverride(game.quality.tier === "high" ? "mobile" : "high");
        // Back into the game after the reload, not the title (saved on the way out).
        if (playing) {
          saving.saveOnLeaving();
          reloadInto(mode);
        } else location.reload();
      },
      chooseLanguage: (code) => {
        saveLanguage(code);
        // (As Graphics does. `?lang=` in the link would win over the choice: taken off.)
        const url = addressFor(code, location.href);
        const to = url === location.href ? undefined : url;
        if (playing) {
          saving.saveOnLeaving();
          reloadInto(mode, to);
        } else if (to) location.replace(to);
        else location.reload();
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
        hud.toast(say(WAGON_SAME_DONE));
        engineCard.showSummary();
        scheduleSave();
      },
      needThumbnails: (items) => wantPictures(items, "tray"),
      flipSignal: () => interaction.flipSignalTool(),
      kitsShown: (items) => interaction.warmKits(items),
      landTool: (tool) => landscaping.setLandTool(tool),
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
    () => (game.quality.tier === "high" ? tr("High||graphics quality") : tr("Battery saver")),
    { thumbnails, muted, languages: { now: currentLanguage().code, choices: languageChoices() } },
  );
  // "Send to Claude", where reports can go (resolved after start-up: on claude.ai the page's capabilities answer later).
  void reporter().then((r) => {
    reports = r;
    if (r) hud.enableReports();
  });


  interaction = new Interaction(game, hud, () => editor, () => onChange());
  /** What the slices pulled out of boot() share (src/game/app-context.ts). */
  const ctx: AppContext = {
    game,
    hud,
    interaction,
    audio,
    progress: () => progress,
    mode: () => mode,
    scheduleSave: (kind) => scheduleSave(kind),
  };
  // The map's room (beside or above an open card) and framing things in it: src/game/room-framing.ts.
  const framing = new RoomFraming(ctx);
  const { pieceSpot, frameInRoom, plotFrame, inRoom, showWithEngine, trainFront, trainSpot } = framing;
  const homeViews = new HomeViews({ ...ctx, isFixedPiece });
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
  interaction.onDepart = () => audio.depart();
  interaction.onSwitched = () => scheduleSave();
  interaction.onCalledHome = () => scheduleSave();
  interaction.onLeverThrown = () => audio.switchThrow();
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
    chainCtl.heldChains(type);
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
  // (src/game/chain-hints-controller.ts.)
  const chainCtl = new ChainHintsController(ctx);
  const chainsShown = chainCtl.shown;
  const hideChainHints = chainCtl.hide;
  // A wonder's day: its opening scene, played once as its last stage is done (game/wonder-day.ts).
  const wonderDay = new WonderDay(game);
  hud.onDepotCardClosed = () => hideChainHints();
  hud.onExplainerShown = (id) => step(`explainer:${id}`);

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
  const ADD_LAND_TEXT = msg("Tap a plot marked + to see what's on it.");

  /** The Add land card as things stand: the plot chosen, its price and the coins (src/ui/land-card.ts). */
  function landView(): LandView {
    const game_ = mode === "game";
    const view: LandView = { job: "add", coins: game_ ? progress.coins : null, note: landNote, plot: null, price: game_ ? landPrice(game.landscape, chosen) : null, square: null, steps: [] };
    if (chosen) view.plot = landFacts(landForSale(game.landscape, chosen.px, chosen.pz));
    else view.note ??= say(ADD_LAND_TEXT);
    return view;
  }
  /** Show the Add land card afresh (a new note, or null for its own hint). */
  function addLandCard(note: string | null = null): void {
    landNote = note;
    hud.setLandCard(landView());
  }

  // ---- Landscaping (Game mode): the tray's Raise and Lower tools (Track tab), a step at a time, for coins ----------

  // The land tools (the Land tab's, and Game mode's Raise and Lower for coins): src/game/landscaping-controller.ts.
  const landscaping = new LandscapingController({
    ...ctx,
    editor: () => editor,
    expanding: () => expanding,
    setExpanding: (on) => setExpanding(on),
  });
  const canLandscape = landscaping.canLandscape;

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

  interaction.onFloorTap = (ground, x, y) => {
    if (landscaping.tool === "move") {
      interaction.selectSceneryAt(x, y);
      return true;
    }
    if (landscaping.shaping()) {
      landscaping.chooseShape(x, y);
      return true;
    }
    if (landscaping.tool) {
      landscaping.editSquare(x, y);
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
      addLandCard(game.landscape.grid.hasPlot(p.px, p.pz) ? tr("That's your land already. Tap a plot marked +.") : tr("Only plots beside your land can be added."));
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

  // Old industries' ruins: their cards, Clear and Restore, and what's said of them: src/game/ruins-controller.ts. It
  // sets the interaction's ruin hooks here, as boot() did.
  const ruins = new RuinsController({
    ...ctx,
    editor: () => editor,
    showWorkshop: (force) => showWorkshop(force),
    flyTo: (place) => flyTo(place),
    newsEvent: (text, place) => {
      journal.add({ kind: "event", text, place });
      goalsPanel.newsChanged();
    },
  });
  const openRuin = ruins.openRuin;
  // A halt's town chosen on its card: it's named afresh, so its board is painted again (lines, markers and toasts read
  // the name as they're drawn: `placeName`).
  interaction.onHaltRenamed = () => game.syncHaltBoards();
  // Game mode's yard machines: a placed machine's card says the yard and goods it speeds, or why none.
  interaction.pieceNote = (id) => (mode === "game" ? machineNote(game.world, id) : null);

  function buyLand(): void {
    if (!chosen) return;
    // Game mode: land costs coins.
    const price = landPrice(game.landscape, chosen);
    if (mode === "game") {
      if (progress.coins < price) {
        hud.toast(tr("That land costs {price} coins: you have {coins}. Towns pay for deliveries", { price, coins: progress.coins }), false, 3600);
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
      milestone({ kind: "milestone", text: tr("Welcome to {places}!", { places: names.reduce((list, last) => tr("{list} and {last}", { list, last })) }), place: placeOf(stations) });
    } else hud.toast(tr("New land added"));
    audio.news("land");
    chosen = null;
    game.landscapeView.showForSale(plotsForSale(game.landscape));
    addLandCard();
    updateConnections(false);
    scheduleSave();
  }

  /**
   * Show another railway: a new map, or a saved one. `mode` is its mode already (its pieces go by that mode's rules).
   * Showing it isn't an edit: nothing's paid for, nor noted as changed; whoever made a new map saves it.
   */
  function setWorld(world: GameWorld): void {
    // (A drawn line lifted just before, waiting a frame to go down: down on the map it was drawn on.)
    interaction?.flushDraw();
    setExpanding(false);
    // (A grand site still being placed was the old map's: gone with it, never paid for.)
    grand?.clearSiting();
    game.setWorld(world);
    water?.reset();
    secondTick.reset();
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
    syncTrack();
    showChange();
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
    milestone({ kind: "milestone", text: tr("{towns} connected!", { towns: fresh.map(([a, b]) => `${name(a)} ↔ ${name(b)}`).join(", ") }), place: ends.length > 0 ? placeOf(ends) : undefined });
    audio.news("goal");
    // After the first connection, point at the next thing to try (once, and only if there's no timber train yet). Game
    // mode's goals do this there.
    if (!timberHinted && mode === "sandbox" && game.landscape.depots.length > 0) {
      timberHinted = true;
      window.setTimeout(() => {
        let hasTimber = false;
        for (const t of game.sim.trains()) if (t.cars.some((c) => c.kind === "timber")) hasTimber = true;
        if (!hasTimber) hud.toast(tr("Try a flatbed train: forest logs → sawmill → planks for the towns"), false, 6000);
      }, 3500);
    }
    game.flourishes.add(game.landscapeView.flash(fresh.flat()));
  }

  /** What stands on the track, brought in line with it: secrets it reaches, the industries' and halts' depots. */
  function syncTrack(): void {
    // (The starter map's lumber yard or sawmill, moved: its record follows it, for roads, markers and goals.)
    syncMapDepots(game.world);
    // Track laid to a secret finds it: its halt is laid, a stop from now on (src/game/secrets.ts).
    secrets?.trackChanged();
    game.trackChanged();
    industriesChanged();
  }

  /** What's told of the track as it stands: towns joined, goals, what can be undone. */
  function showChange(): void {
    updateConnections(true);
    checkGoals(true);
    hud.setHistory(editor.canUndo, editor.canRedo);
  }

  /** The track edited: by the player, or by an undo. */
  function onChange(): void {
    syncTrack();
    // Game mode: squares of town newly dug under (a metro's tunnels) are paid for now they're down (checked first:
    // `digWhy`, in the site rule).
    if (mode === "game") {
      const paid = settleDigging(progress, squaresDugUnder(game.world));
      if (paid > 0) {
        hud.setCoins(progress.coins);
        hud.toast(tr("Dug under the town: {cost}🪙", { cost: paid }), false, 2200);
      }
    }
    showChange();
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
  // Saving (a save soon after a change, the save itself, the 5 s autosave, on the way out of the page, the stretch of
  // play the stats count): src/game/save-controller.ts.
  const saving = new SaveController({
    ...ctx,
    playing: () => playing,
    switching: () => switching,
    editor: () => editor,
    journal: () => journal,
    situations: () => tipsCtl.situations,
    openCloudCard: () => openCloudCard?.(),
    openElsewhere: () => showElsewhereCard(() => (playing ? reloadInto(mode) : location.reload())),
    snapshotEdited: () => snapshots.edited(goalDone, () => goals.doneCount),
    goalsDone: () => goals.doneCount,
  });
  /** Save soon after a change (`SaveController.scheduleSave`). */
  function scheduleSave(kind: EditKind = "layout"): void {
    saving.scheduleSave(kind);
  }
  /** Save the railway under its mode now (`SaveController.save`). */
  function save(): void {
    saving.save();
  }
  /** Another game is being opened or made (Your games): nothing's saved meanwhile, its keys are being written. */
  let switching = false;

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
    const situations = tipsCtl.newSituations(s?.situations ?? null);
    if (s && !s.situations && oldToldOnce("woodrail.followTip")) situations.markDone("jam-follow");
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
  /** A device-wide "told once" flag from before situation tips. */
  function oldToldOnce(key: string): boolean {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  }
  /** False while the title is up. */
  let playing = false;
  /** Asked once (see `askStats`): in Game mode once the first goods are delivered; in Sandbox after a while of play. */
  let statsAskTimer = 0;

  // The 5 s autosave, and saved on the way out of the page (src/game/save-controller.ts).
  saving.listen();

  // The drawing lost (WebGL context: on a phone, most often short of memory): saved at once, lean from the next load
  // (render/quality.ts), and if it isn't back in a moment, a card to reload (the railway kept).
  const lostCard = new ContextLostCard(() => {
    if (playing) {
      saving.saveOnLeaving();
      reloadInto(mode);
    } else location.reload();
  });
  setCrashDrawing(() => ({ pixelRatio: game.renderer.getPixelRatio(), quality: `${game.quality.tier}${game.quality.leanest ? "-leanest" : game.quality.lean ? "-lean" : ""}` }));
  game.onContextLost = () => {
    // not shown: for the crash report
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
  let titleCloud: Lazy<CloudCard> | null = null;
  /** Open the ☰ Cloud save card (once it's made, in play). */
  let openCloudCard: (() => void) | null = null;
  const loadCloud = cloud
    ? (() => {
        const cloudSync = cloud;
        return () => {
          // (The card's code is fetched the first time it's opened: ui/lazy-chunks.ts.)
          titleCloud ??= lazy(
            async () =>
              new (await loadCloudCard()).CloudCard(title.root, cloudSync, {
                mode: () => "game",
                reload: () => reloadInto(hasSave("game") ? "game" : "sandbox"),
                toast: (m) => hud.toast(m),
                elsewhere: () => saving.elsewhere(true),
                where: cloudWhere,
              }),
            (e) => {
              lazyFailed(e);
              // (The toast isn't seen over the title: said there, or the button did nothing at all.)
              title.loadCloudFailed(() => location.reload());
            },
          );
          titleCloud.use((card) => {
            title.root.classList.add("cloud-open");
            title.root.querySelector(".title-cloud-failed")?.remove();
            card.showEntry(() => title.root.classList.remove("cloud-open"));
          });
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
      continueCloud: cloud ? (offer) => titleCtl.continueCloud(offer) : undefined,
      games: () => openGames(),
    },
    { thumbnails, cloudNote: cloud && cloudWhere.mayForget ? tr("Been here before? On iPhone and iPad, itch.io forgets your railway when you leave: load it again with your code.") : undefined },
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

  // Your games (its sheet, a game opened or made beside the others, Continue, an earlier version restored):
  // src/game/games-controller.ts. Made here: its sheet's place in the page.
  const games = new GamesController({
    ...ctx,
    title,
    saving,
    playing: () => playing,
    setPlaying: (on) => (playing = on),
    setSwitching: (on) => (switching = on),
    showTitleCards: () => showTitleCards(),
    play: (next, fresh, choices, seed) => play(next, fresh, choices, seed),
    newGame: (choices, seed) => newGame(choices, seed),
  });
  const openGames = (note?: string) => games.openGames(note);
  const continueGame = () => games.continueGame();
  const newGameBeside = (c: NewGameChoices, seed: number) => games.newGameBeside(c, seed);

  // The title's cloud offers and its Continue from cloud, and the opening screen at start-up (the title over the loading
  // screen, laid out, and the loading screen let go): src/game/title-controller.ts.
  const titleCtl = new TitleController({
    title,
    cloudNotes,
    showTitleCards: () => showTitleCards(),
    play: (next, fresh) => play(next, fresh),
    openElsewhere: () => void saving.elsewhere(true),
  });

  /** Paused or not when the title came up (the game pauses behind the title, so the still backdrop costs nothing). */
  let pausedBeforeTitle = false;

  /** At start-up: the title over the opening screen (its toys behind the cards), the map built and waiting unseen. */
  function showTitleOverOpening(): void {
    titleCtl.overOpening = true;
    playing = false;
    hud.setVisible(false);
    pausedBeforeTitle = game.paused;
    game.paused = true;
    titleCtl.showOverOpening();
  }

  /** Save, then show the title over a still, wide view of the map. */
  function showTitle(): void {
    saving.endStretch();
    clearTimeout(statsAskTimer);
    mapCtrl.close(false);
    setBoardOpen(false);
    sheet.show(null);
    sheet.setWaiting(0);
    save();
    playing = false;
    saving.cancelPending();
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
        else void saving.takePicture(true);
      };
      setTimeout(shoot, 250);
    }
    showTitleCards();
    titleCtl.refreshCloudOffers();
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
      showTip: () => tipsCtl.showTip(),
      learnMore: (id) => tipsCtl.learnMore(id),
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
      tipDone: (id) => tipsCtl.done(id),
    },
    journal,
  );
  // Feature tips, situation tips and the paused tip, ☰ Tips, and a guide's Show me: src/game/tips-controller.ts.
  const tipsCtl = new TipsController({
    ...ctx,
    goals: () => goals,
    goalsPanel,
    step: (id, send) => step(id, send),
    checkGoals: (announce) => checkGoals(announce),
    setBoardOpen: (open, on) => setBoardOpen(open, on),
    openLineSheet: (id, opts) => openLineSheet(id, opts),
    openLines: () => linesCtrl.openLines(),
    openRuin: (pieceId) => openRuin(pieceId),
    frameInRoom,
  });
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
    placeBuilt: (town, place, at) => townCards.placeUp(town, place, at),
    placeStuck: (town, place) => hud.toast(tr("{place}: no room in {town} yet. It goes up as soon as there is.", { place: say(place.name as Msg), town: town.name }), false, 4200),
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
      if (firstFlour && progress.firstFlour) note({ kind: "milestone", text: tr("First flour! {town} pays a {coins}🪙 bonus", { town: town.name, coins: FIRST_FLOUR_BONUS }), place: { x: town.station.x, z: town.station.z } }, 3600);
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
        raised.length === 1 ? tr("New {landmark}: {what}", { landmark: mid(say(raised[0].name as Msg)), what: say(raised[0].blurb as Msg) }) : raised.length > 1 ? tr("New {landmarks}", { landmarks: raised.map((m) => mid(say(m.name as Msg))).join(", ") }) : "";
      // Its school grows with it: a college (twice as fast), a library wing (tier-3 research).
      const school = placedSchools(game.world).find((d) => d.townId === town.id);
      const grade = school && schoolGrade(game.world, school, progress.learned);
      const schoolNews = !grade ? "" : grade.wing && status.level === 3 ? tr("Its school has a library wing: advanced research opens") : grade.college && status.level === 2 ? tr("Its school is now a college: research 2× as fast") : "";
      const level = languageCode() === "en" ? aOrAn(status.name.toLowerCase()) : mid(say(status.name as Msg));
      // The first village, town and city each bring a present; a town that grows offers three cards to pick one from
      // (planks, coins, a crate, a wagon, a research boost, rare cargo: never a blueprint).
      progress.reached(town.id, status.level);
      const gift = firstTimeGift(progress, status.level);
      if (gift.length > 0) hud.refreshTrayBadges();
      const offer = offerOnGrowth(progress, game.world, town.name, status.level, Math.random);
      const extras = [landmarks, schoolNews, gift.length > 0 ? tr("Present: {things}", { things: describeThings(gift) }) : "", offer ? tr("Pick a reward") : ""].filter(Boolean);
      const grew = built.length > 0 ? tr("{town} grew into {level}!", { town: town.name, level }) : tr("{town} is now {level}, but has no room to build", { town: town.name, level });
      const where = built.length > 0 ? placeOf(built) : here;
      if (extras.length > 0) {
        // A first, a present or a landmark: a moment. A one-line toast; the News entry has the rest, and the goal it
        // ticks joins that entry.
        const entry = note({ kind: "milestone", text: `${grew} ${extras.join(" · ")}`, place: where }, 5200, true);
        growth = entry ? { entry, at: game.simSeconds, wallAt: performance.now() } : null;
        // ("Larkfield is a town! Pick a reward": a tap on it opens the sheet.)
        if (entry) hud.toast(`${built.length > 0 ? tr("{town} is {level}!", { town: town.name, level }) : grew}${offer ? ` ${tr("Pick a reward")}` : ""}`, true, 3200, offer ? () => openRewards() : undefined);
        checkGoals(true);
        growth = entry ? { entry, at: game.simSeconds, wallAt: performance.now() } : null;
      } else {
        note({ kind: "event", text: grew, place: where });
        checkGoals(true); // (its tick is logged after the growth)
      }
      audio.news("grew");
      // (A town grown is the game's progress, gift or not.)
      cloud?.edited(mode, "progress");
      if (gift.length > 0 || offer) {
        refreshBoard();
        scheduleSave("progress");
      }
      // The sheet comes up for it, unless a finger's on the map (a drag isn't cut short), a panel's open, or a card is
      // (a train's, a place's: what the player is reading isn't snatched away): then the toast and the badge wait for a
      // tap (a toast with no room above the card comes on as the card closes).
      if (offer && !interaction.busy && !board.open && !mapCtrl.open && !sheet.open && !hud.cardOpen) openRewards();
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
    // Shown once the core goals are all done, or the Dinosaur museum is (it pays for them): till then earned quietly (a dot on the chip), then one toast a check.
    const open = (goals.current() === null && goals.lockedCount === 0) || grandEarned(game.world, "museum");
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
        const text = n > 0 ? tr("🌟 Stickers! You've earned {n} already. Tap to see them", { n }) : tr("🌟 Stickers! Collect them as you play. Tap to see them");
        if (note({ kind: "milestone", text: n > 0 ? tr("Stickers open: you've earned {n}", { n }) : tr("Stickers open") }, 5200, true)) hud.toast(text, true, 5200, () => goalsPanel.openStickers());
      }
    } else if (loud) {
      for (const s of fresh) if (note({ kind: "milestone", text: tr("🌟 Sticker: {title}", { title: say(s.title as Msg) }) }, 3600, true)) hud.toast(tr("🌟 Sticker: {title}!", { title: say(s.title as Msg) }), true, 3600, () => goalsPanel.openStickers(s.id));
    }
    showStickers();
  }
  function showStickers(): void {
    const earned = stickers.ids();
    goalsPanel.setStickers({ earned, unseen: earned.filter((id) => !stickersSeen.has(id)), open: stickersOpen, pays: grandEarned(game.world, "museum") ? MUSEUM_COINS : 0 });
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
        audio.news("goal");
        goalsPanel.celebrate();
      }
    }
    checkStickers(announce, fresh.length > 0);
    tipsCtl.check(announce);
    grand.showAchievements();
    const current = goals.current();
    goalsPanel.show(goals.doneCount, current, current ? current.check(game.world, ctx) : null, goals.next(), goals.total, goals.lockedHint(), goals.lockedCount);
  }

  /**
   * ☰ Train dispatcher (beta) on or off, for this game (saved with it). Safe mid-game: on, it steps in where a train is
   * stuck, its holds starting where each train stands; off, sections take each train on from where it stands.
   */
  function setDispatcherOn(on: boolean): void {
    game.economy.chooseDispatcher(on);
    hud.setDispatcher(on);
    hud.toast(on ? tr("Train dispatcher on: it steps in when a train gets stuck") : tr("Train dispatcher off"), false, 3000);
    scheduleSave();
  }

  // Game mode's toy box and workshop: what you own (worked out against what's on the map), and what's being made.
  // (A Game-mode map from an older version is turned away: its progress goes with it.)
  let progress = loadProgress() === undefined || hasOlderSave("game") ? Progress.fresh() : Progress.fromJSON(loadProgress());
  const crafting = new Crafting(progress);
  crafting.setProgress(progress);
  const thingLabel = (id: ThingId) => thingName(id);
  /** The workshop's card lists what it makes under the tray's names: Track, Trains, then the Industries tab's shelves. */
  const shelfOfThing = new Map(GAME_INDUSTRY_TAB.flatMap((g) => g.items.flatMap((i) => (i.kind === "piece" || i.kind === "prop" ? [...thingsFor(i).keys()].map((id) => [id, g.label] as const) : []))));

  // Game mode's tray gating (what comes out of the tray, what's made for it, its badges and locks, road squares
  // bought): src/game/tray-gate.ts. It sets the interaction's tray hooks here, as boot() did.
  const tray = new TrayGate({
    ...ctx,
    currentGoal: () => goals.current(),
    canLandscape: () => canLandscape(),
    setBoardOpen: (open, on) => setBoardOpen(open, on),
    showWorkshop: (force) => showWorkshop(force),
  });
  const pieceStock = tray.pieceStock;
  const pieceUnlearned = tray.pieceUnlearned;

  /** Each metro train's seconds since it last drew a coal (metro.ts). */
  const metroClock = new Map<number, number>();
  /** The research's study clock, on the world's game time (see `simElapsed`). */
  const studyClock: StudyClock = { at: null };
  /**
   * The workshop's and the harbour boats' clocks, on game time too: a hidden tab (no frames, so no game time) or a
   * paused game makes nothing and trades nothing, as its trains deliver nothing (cloud saves: two devices both earning
   * only when both are in view).
   */
  const craftClock: StudyClock = { at: null };
  const harbourClock: StudyClock = { at: null };
  // Game mode's yards (how they look, how fast they work), the workshop's card and keeps, the time control and the
  // clock that moves the study and the workshop on: src/game/yards-controller.ts.
  const yards = new YardsController({
    ...ctx,
    crafting,
    thingLabel,
    studyClock,
    craftClock,
    playing: () => playing,
    showDate: () => showDate(),
    showWorkshop: (force) => showWorkshop(force),
    checkGoals: (announce) => checkGoals(announce),
    drawIndustries: (yardModels) => pictures.drawIndustries(yardModels),
    yardSparePlanks: () => secondTick.yardSpare.planks,
    refreshPill: () => refreshPill(),
    refreshBoardIfChanged: () => research.refreshBoardIfChanged(),
    refreshRewards: () => refreshRewards(),
    researched: (id) => researched(id),
  });
  const workshopPanel = yards.workshopPanel;
  const keepRowsOf = yards.keepRowsOf;
  function industriesChanged(): void {
    yards.industriesChanged();
  }
  function syncSpeed(): void {
    yards.syncSpeed();
  }
  function syncLandmarks(): void {
    yards.syncLandmarks();
  }
  // The Research picker, the research pill, a blueprint learned, and the growth sheet (a town's reward offers):
  // src/game/research-controller.ts.
  const research = new ResearchController({
    ...ctx,
    thumbnails,
    wantPictures,
    lazyFailed: (e) => lazyFailed(e),
    goals: () => goals,
    mapCtrl: () => mapCtrl,
    townCards: () => townCards,
    ruins,
    note,
    step: (id) => step(id),
    save: () => save(),
    syncVans: () => deliveryVans.sync(),
    syncBuses: () => buses.sync(),
    syncSpeed: () => syncSpeed(),
    syncLandmarks: () => syncLandmarks(),
    industriesChanged: () => industriesChanged(),
    checkGoals: (announce) => checkGoals(announce),
  });
  const board = {
    get open(): boolean {
      return research.boardOpen;
    },
    pictureCame: (key: string) => research.pictureCame(key),
  };
  const sheet = research.sheet;
  const openRewards = () => research.openRewards();
  const closeRewards = () => research.closeRewards();
  const refreshRewards = () => research.refreshRewards();
  const learned = (id: string, next?: string) => research.learned(id, next);
  const hasSchool = () => research.hasSchool();
  const refreshPill = () => research.refreshPill();
  const researched = (id: string) => research.researched(id);
  const setBoardOpen = (open: boolean, on?: string) => research.setBoardOpen(open, on);
  const refreshBoard = () => research.refreshBoard();
  /** The school's card: the research's goods (got of needed), and what it's at. Its key changes with the research. */
  interaction.schoolCard = { key: () => schoolCardKey(progress), show: () => schoolCard(progress) };

  /** People coming to stations, on game time (see `simElapsed`). */
  const peopleSeconds: StudyClock = { at: null };
  // Passengers (Game mode): people turn up at stations, coaches carry them, fares are paid, and the passenger line of
  // blueprints is learned as you carry more.
  const peopleClock = new Map<number, number>();
  const counters = new Counters();
  // Harbours (Game mode): boats call by themselves and buy what's on the quay.
  const harbourTrade = new HarbourTrade();
  // Airports' planes and airships at masts (their views' sources): src/game/yards-controller.ts.
  const { airports, airships, sightsOf } = yards;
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
      audio.news("learned");
      scheduleSave();
    },
    layoutChanged: () => onChange(),
    // A wonder's stage started (coins paid) or done: the News, the chime; its day (the last) flies there (game/wonders.ts).
    // A built wonder's treats in for the month: its bonus paid (game/wonders.ts `payOrder`).
    treatsPaid: (_site, coins) => {
      progress.coins += coins;
      hud.setCoins(progress.coins);
      audio.news("done");
      scheduleSave();
      scheduleSave("progress");
      cloud?.edited(mode, "progress");
    },
    wonderChanged: (site, done) => {
      const w = wonderAt(site);
      if (done && w) {
        const at = frameToWorld(frameOf(site.piece), 0, 0);
        if (done.last) {
          note({ kind: "milestone", text: `${w.icon} ${say(w.day as Msg)}`, place: at }, 6000, true);
          // Its day: the scene, once (game/wonder-day.ts); played before (an old save's), just the camera there.
          if (!wonderDay.play(site)) flyTo(at);
        } else note({ kind: "milestone", text: `${w.icon} ${tr("The {wonder}: {stage} built", { wonder: say(w.name as Msg), stage: say(w.stages[done.stage].name as Msg).replace(/^The /, "the ") })}`, place: at }, 4200);
        audio.news("goal");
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
  // The once-a-second tick (the workshop's yard keeps, harbours, airships, planes, barges, people, the circus, fairs,
  // overhauls, the Royal Train, power, buses, the platforms' people): src/game/second-tick.ts.
  const secondTick = new SecondTick({
    ...ctx,
    playing: () => playing,
    movingGroup: () => interaction.movingGroup,
    goal: () => goals.current(),
    deliveryVans,
    buses,
    townCars,
    harbourTrade,
    airships,
    airports,
    counters,
    peopleClock,
    metroClock,
    harbourClock,
    peopleSeconds,
    water: () => water,
    secrets: () => secrets,
    grand: () => grand,
    sightsOf,
    depotPlace,
    note: (n, ms, hold) => note(n, ms, hold),
    radioBoost: () => radioBoost(),
    syncPower: () => syncPower(),
    tickCircus: () => tickCircus(),
    tickFairs: (seconds) => townCards.tickFairs(seconds),
    tickOverhauls: (seconds) => tickOverhauls(seconds),
    tickRoyal: (seconds) => tickRoyal(seconds),
  });
  setInterval(secondTick.second, 1000);

  // A town's card (Game mode): its ledger and tabs, Next up, its places and treats, its fairs, its station's upgrades:
  // src/game/town-card-controller.ts. Made here, before the grand projects, which share its tab and pick.
  const townCards = new TownCardController({
    ...ctx,
    deliveryVans,
    buses,
    townLife,
    cloud,
    editor: () => editor,
    grand: () => grand,
    openLines: () => linesCtrl.openLines(),
    newRouteFrom: (depotId) => linesCtrl.newRouteFrom(depotId),
    setBoardOpen: (open, on) => setBoardOpen(open, on),
    note: (n, ms, hold) => note(n, ms, hold),
    checkGoals: (announce) => checkGoals(announce),
    industriesChanged: () => industriesChanged(),
    afterCraft: () => tray.afterCraft(),
  });

  // ---- grand projects (spec 2026-11-05-character-and-goals.md): src/game/grand-controller.ts ------------------

  grand = new GrandController({
    game,
    hud,
    audio,
    interaction,
    goalsPanel,
    cloud,
    townView: townCards.view,
    mode: () => mode,
    progress: () => progress,
    townLife: () => townLife,
    stickers: () => stickers.count,
    flyTo,
    note,
    checkGoals,
    scheduleSave,
    // Fireworks over the far end, and the boats' horns, two from one side and one from the other.
    firstCrossing: (at) => {
      for (const [ms, pan] of [[300, -0.6], [1100, -0.6], [2600, 0.7]] as const) setTimeout(() => audio.whistle(0.8, pan), ms);
      wonderDay.show(new Vector3(at.x, 90, at.z), 41, undefined, 1.3);
    },
    industriesChanged,
  });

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
      const name = t?.name ?? tr("The town");
      if (e.kind === "opened") {
        note({ kind: "milestone", text: tr("The circus is in {town}! Riders to {town} pay {times}× for 3 months", { town: name, times: CIRCUS_FARE }), place: t ? { x: t.centre.x, z: t.centre.z } : undefined }, 4200, true);
        hud.toast(tr("✨ The circus is in {town}! Riders there pay {times}×", { town: name, times: CIRCUS_FARE }), true, 3600);
      } else {
        const level = Math.max(1, statusOf(game.world, e.town).level);
        const offer = offerOnGrowth(progress, game.world, name, level, Math.random);
        hud.toast(offer ? tr("The circus leaves {town}. {town} thanks you: pick a reward", { town: name }) : tr("The circus leaves {town}.", { town: name }), true, 3600, offer ? () => openRewards() : undefined);
        if (offer) refreshBoard();
      }
      audio.news("goal");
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
    yardSpare: () => secondTick.yardSpare,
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
    onRingReversed: () => tipsCtl.ringReversed(),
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
    hud.toast(tr("Couldn't fetch that part of the game. Tap here to reload."), false, 6000, () => location.reload());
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
    tips: () => tipsCtl.tips,
    chainsShown: () => chainsShown(),
    showRoute: () => showRoute(),
    onChange: () => onChange(),
    scheduleSave: (kind) => scheduleSave(kind),
    lazyFailed,
  });

  // The engine card's Overhaul and To the shed, the Royal shed's card, and their seconds of game time:
  // src/game/engine-works-controller.ts (it sets the interaction's onPieceCard and wraps onEngineCardShown).
  const works = new EngineWorksController({
    ...ctx,
    note: (n, ms, hold) => note(n, ms, hold),
    rewardsChanged: () => townLife.rewardsChanged(),
  });
  const { showOverhaul, overhaulOpen, showRoyalShed, royalToShed, tickRoyal, tickOverhauls } = works;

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

  /**
   * Planning starts framing the train with its nearest places: those within `NEAR_PLACES` mm (up to `NEAR_COUNT`), and
   * at least the nearest `NEAR_MIN` however far, the view no further out than `FRAME_MAX` mm.
   */

  // What the map shows (between the top bar and the tray, beside or above an open card or sheet): the game's glides
  // and a followed train centre their target there, not behind a card. Measured when any of these changes size, never
  // per frame: src/game/room-framing.ts.
  framing.attach();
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
    tipsCtl.showGuide(goal.guide(game.world));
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
    tipsCtl.reset();
    journal.clear();
    growth = null;
    ticks = new GoalTicks();
    ticksToasted = false;
    goalsPanel.reset();
  }

  /**
   * Game mode, in play: the progress was replaced whole (☰ New game, another device's merged in). What `enter` sets
   * from it for a railway opened from the title, set again: tunnels as learned, the tray's tabs, counts and locks.
   * (Without it the last game's Tunnels and Roads tab stayed till a reload.)
   */
  function progressReplaced(): void {
    game.setTunnels(progress.learned.has("tunnels"));
    hud.refreshTabs();
    hud.refreshTrayBadges();
  }

  /** Game mode, in play: start again on the starter map with no goals done, with these hills (the new-game sheet's). */
  function newGame(choices: NewGameChoices, seed: number): void {
    resetGoals();
    saveLastBuilt("game", null);
    setWorld(freshGameWorld(Math.random, choices, seed));
    // (The lanes the new map came with are yours, as `enter` says of a game opened from the title.)
    progress.coverRoads(roadsOnMap(game.landscape.grid));
    progressReplaced();
    // (Its calendar starts afresh, as from the title.)
    restoreSession("game", false);
    saving.nameNewGame();
    townCards.syncPlaceStyles();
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
    if (titleCtl.overOpening) {
      if (titleCtl.leaving) return;
      titleCtl.leaving = true;
      toys?.stop();
      requestAnimationFrame(() => setTimeout(() => begin(next, fresh, choices, seed), 0));
      return;
    }
    begin(next, fresh, choices, seed);
  }

  /** Load or make the mode's world, and play. */
  function begin(next: GameMode, fresh: boolean, choices: NewGameChoices = DEFAULT_CHOICES, seed?: number): void {
    interaction.guideSpots = [];
    titleCtl.leaving = false;
    if (fresh && next === "game") resetGoals();
    if (fresh) saveLastBuilt(next, null);
    if (fresh) {
      // An older save (the title offers only a fresh start for it): loading it keeps it aside before the new map's autosave.
      if (hasOlderSave(next)) loadFromStorage(next);
      mode = next;
      setWorld(next === "game" ? freshGameWorld(Math.random, choices, seed ?? newMapSeed(true)) : createWorld(seed ?? newMapSeed(false), false, true, false, choices));
      if (next === "game") saving.nameNewGame();
      restoreSession(next, false);
      cloud?.edited(next);
    } else if (next !== mode) {
      const saved = loadFromStorage(next);
      if (saved && !saved.ok) console.warn(`Woodrail: ignoring ${next} autosave (${saved.error})`);
      // (A Game save that won't load is never saved over: start-up parks one, so this is only a save that came since.)
      if (saved && !saved.ok && next === "game") {
        lockSaves("game");
        hud.toast(tr("That game couldn't be opened by this version of the game. It's kept as it was, and this map won't be saved over it."), false, 10000);
      } else if (saved && !saved.ok && saved.error === OLDER_SAVE) hud.toast(tr("That map was saved by an older version of the game (it's kept aside): here's a fresh one"), false, 6000);
      // (Before its map: put up under the mode being left, a Game railway's cranes became Sandbox's endless depots, and
      // Game mode's coins paid for a Sandbox map's metro.)
      mode = next;
      setWorld(saved?.ok ? saved.value : buildStarterWorld(next === "game"));
      restoreSession(next, !!saved?.ok);
    }
    enter(next, fresh);
    openingView();
  }

  // Game mode's models (industry.glb), fetched the first time Game mode starts: src/game/yards-controller.ts.
  function ensureGameModels(): void {
    yards.ensureGameModels();
  }

  /** Start playing a mode on the world now loaded. */
  let heldWarmed = false;
  function enter(next: GameMode, fresh = false): void {
    linesCtrl.close();
    mode = next;
    saving.progressSig = null;
    saveLastMode(mode);
    title.hide();
    // What the start-up cloud check did to this mode's railway.
    const note = cloudNotes[next];
    if (note) {
      delete cloudNotes[next];
      hud.toast(say(CLOUD_NOTES[note]), false, 7000);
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
      hud.toast(tr("Your last map was saved by an older version of the game (it's kept aside): here's a fresh one"), false, 6000);
    }
    // (Graphics were on High, and this phone lost its picture: lighter for a while, said once.)
    if (tellSteppedDown(game.quality)) hud.toast(tr("The picture stopped on High graphics, so it's Battery saver for a few days. You can change it back in ☰."), false, 9000);
    titleCtl.leaveOpening();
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
    interaction.depotChain = chainsShown() ? chainCtl.showDepotChain : null;
    hud.setChainHints(chainCtl.on);
    hud.setTips(tipsCtl.on);
    hud.setDispatcher(!!game.economy.dispatcherChoice);
    hideChainHints();
    if (mode === "sandbox" && game.economy.allDepots().some((d) => INDUSTRY_ROLE[game.layout.getPiece(d.pieceId)?.type ?? "straight-216"] && d.role !== "forest" && d.role !== "sawmill")) ensureGameModels();
    // (A town's card: its ledger in Game mode, its goods in Sandbox.)
    interaction.townCard = mode === "game" ? townCards.townCard : null;
    interaction.extraStops = mode === "game";
    hud.setVisible(true);
    playing = true;
    // The tray's held piece's shaders, compiled ahead of the first drag (once, a moment after play starts).
    if (!heldWarmed) {
      heldWarmed = true;
      setTimeout(() => void interaction.warmHeld(), 1500);
    }
    stats.record({ e: "start", mode, fresh });
    saving.stretchFrom = performance.now();
    clearTimeout(statsAskTimer);
    if (mode === "sandbox" && stats.shouldAsk) statsAskTimer = window.setTimeout(askStats, SANDBOX_ASK_MS);
    save();
    goalsPanel.setVisible(mode === "game");
    // An industry you place must stand near what it works with (trees, fields): Game mode's rule.
    // (A school stands beside a town, one a town: the one being moved doesn't count against itself.)
    interaction.siteRule =
      mode === "game"
        ? (type, pose, ignoreId, y) =>
            // (Where the Bridge to the Far Shore is going up, its track to come: src/game/far-bridge.ts.)
            bridgeInWay(game.world, pieceSpots(type, pose)) ??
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
    interaction.roadTill = mode === "game" ? { refuse: (added) => tray.roadRefusal(added) } : null;
    if (mode === "game") {
      ensureGameModels();
      townCards.syncPlaceStyles();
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
      hud.trayBadge = tray.badge;
      hud.trayLock = (item) => {
        const lock = tray.lockOf(item);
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
      secondTick.showWaiting();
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

  // What the trains make heard (each frame's sounds, the guard's whistle) and the toasts told once of them: src/game/train-calls.ts.
  const trainCalls = new TrainCalls(ctx);
  // The Telegraph's wires from each signal box along its poles (built again only when the props change).
  const telegraphWires = new TelegraphWires(game.mats.lacquer("#3a3a3a"));
  game.scene.add(telegraphWires.mesh);
  let shownDelivered = new Map<number, number>();
  /** Update a town's sign when its delivery count changes (made once: called every frame). */
  const showDelivered = (n: number, townId: number) => {
    if (shownDelivered.get(townId) === n) return;
    shownDelivered.set(townId, n);
    game.landscapeView.setDelivered(townId, n);
  };

  // Esc (and Android's Back) with a sheet up that takes no keys itself: it closes, alone. Heard before the handler below
  // and the map's own (`Interaction.onKey`), which put away the card behind it.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape") return;
      // (A card over everything first, the ☰ menu too: "The picture stopped", or open in another tab.)
      if (closeNotice(lostCard)) return e.stopImmediatePropagation();
      if (hud.menuOpen) return;
      const stats = statsCard?.now;
      const sheets = [
        engineCard.paintSheet.now,
        { root: research.sheet.root, close: closeRewards },
        hud.helpSheet,
        // (The one-time question put away isn't answered: not now, ask again another time.)
        stats && { root: stats.root, close: () => stats.hide() },
      ];
      if (closeTopSheet(sheets, e.target)) e.stopImmediatePropagation();
    },
    { capture: true },
  );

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
    if (e.key === " " && !title.shown && spacePauses(e)) {
      e.preventDefault();
      game.paused = !game.paused;
      hud.setPaused(game.paused);
    }
  });
  // The opening view and the brand's Back to the railway: src/game/home-views.ts.
  function backToRailway(): void {
    homeViews.home();
  }
  function openingView(): void {
    homeViews.opening();
  }


  const skipGlide = () => {
    if (game.director.busy) game.director.cancel();
  };
  window.addEventListener("pointerdown", skipGlide, { capture: true });
  window.addEventListener("keydown", skipGlide, { capture: true });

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
    if (telegraphWires.sync(game.props, interaction.telegraph?.() ?? false)) game.invalidate();
    trainCalls.frame(now);
    // Town signs: in Game mode what each town wants (and it grows when it gets it); in Sandbox, delivery counts.
    if (mode === "game") {
      if (playing) townLife.update();
      depotCards.workshopFrame(now);
      showFarm();
      showSawmill();
      depotCards.harbourFrame(now);
      showAirport();
      showMast();
      water?.frame();
      showPower();
      showYardMachines();
      showTracks();
      secondTick.showWaiting();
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
    trainCalls.tell();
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
      // not shown: the performance readout, for us
      hud.perf.textContent = `${fps.toFixed(0)} fps · sim ${game.simMs.toFixed(2)} ms · ${info.calls} draws · ${(info.triangles / 1000).toFixed(0)}k tris · ${game.layout.pieceCount} pieces · ${qualityFor(game.quality.tier).tier}`;
    }
  };

  // A bridge held still while its taller arches were being made: they come in without waiting for the finger to move.
  onPiecesBuilt(() => interaction.refreshHeld());
  hud.setHistory(false, false);
  updateConnections(false);

  // The debug handle the e2e suites drive the game by (src/debug/debug-handle.ts: every member they use is typed there).
  const debugHandle = installDebugHandle(game, { airports, airships, harbours: harbourTrade, editor: () => editor, hud, interaction, title, mode: () => mode, progress: () => progress, journal, note, audio, learn: (id: string) => ((id = RENAMED[id] ?? id), progress.learned.add(id), learned(id)), showMe: () => showGoal(), goals: () => goals, stickers: () => stickers, tips: () => tipsCtl.tips, situations: () => tipsCtl.situations, trayThumbnailsSaved: () => pictures.traySaved, routeShown: () => routesCtrl.routeViewShown, routeLanes: () => routesCtrl.routeViewLaneLength, linesShared: () => linesCtrl.sharedLength, lines: { sheetLine: () => routesCtrl.sheetLine, sheetEngine: () => routesCtrl.sheetEngine, open: (id: number) => openLineSheet(id) }, chainHints: chainCtl.view, mapSettled: () => mapCtrl.settled, slots });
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
    }, byMachine());
  }
  // The sheets most often opened, fetched once the game has gone quiet (src/lib/prefetch.ts): they then open at once,
  // and still open in a tab older than the deploy now served (whose files may be gone by then). About 38 kB, 15 kB gzipped.
  // `woodrail.prefetched` is for the e2e (`npm run e2e:prefetch`). Built games only: the dev server has no old deploys to
  // lose, and its unbundled imports landing mid-test upset the click suite's wheel and tray drag.
  {
    const loads: Load[] = [loadBlueprintBoard, loadExplainerSheet, loadPaintSheet, loadCreditsSheet];
    if (statsCard) loads.push(loadStatsCard);
    if (feedbackUrl) loads.push(loadFeedbackSheet);
    if (cloud) loads.push(loadCloudCard);
    if (!import.meta.env.DEV) void prefetchWhenIdle(loads).then(() => (debugHandle.prefetched = true));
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
    const cloudSync = cloud;
    // (Its code is fetched the first time it's opened: ui/lazy-chunks.ts.)
    const card = lazy(
      async () =>
        new (await loadCloudCard()).CloudCard(hud.root, cloudSync, {
          mode: () => mode,
          // Other railways are in storage now: the game starts again on them, without saving this one over them.
          reload: () => {
            playing = false;
            saving.cancelPending();
            reloadInto(mode);
          },
          toast: (m) => hud.toast(m),
          elsewhere: () => saving.elsewhere(true),
          where: cloudWhere,
        }),
      lazyFailed,
    );
    hud.addCloudItem(() => card.use((c) => c.show()));
    openCloudCard = () => card.use((c) => c.show());
    cloud.onNote = (_m, note) => note && hud.toast(say(CLOUD_NOTES[note]), false, 7000);
    // A newer copy from another device, taken while playing: the game starts again on it (without saving this one over
    // it), and says so then.
    cloud.mayTake = () => !interaction.busy;
    // Game progress merged with another device's (the railway as it is here): taken up now, before the next save.
    cloud.onMerged = (m) => {
      if (m !== "game" || mode !== "game") return;
      progress = Progress.fromJSON(loadProgress());
      progress.coverMap(game.world);
      saving.progressSig = JSON.stringify(progress.toJSON());
      crafting.setProgress(progress);
      goals = new GoalTracker(loadGoals());
      steps = new StepTracker(loadSteps());
      stickers = new StickerTracker(loadStickers());
      stickersOpen = false;
      syncLandmarks();
      hud.setCoins(progress.coins);
      progressReplaced();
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
      saving.cancelPending();
      reloadInto(mode);
    };
  }
  game.start();
  // Opening in Game mode: start fetching its models now, ahead of play.
  if (mode === "game") ensureGameModels();
  loadBar.finish();
  // A newer deploy: on the bare title screen, taken at once (nothing to save, nothing left half done, no newer tab with the railway); else Update is
  // offered, and tapping it saves, then reloads. Either reloads past any cached page (the hash, a map link, stays).
  if (__UPDATE_CHECK__) {
    startUpdateCheck({
      currentBuild: __BUILD_ID__,
      onNewVersion: (build) => {
        const url = `${location.pathname}?v=${encodeURIComponent(build)}${location.hash}`;
        if (updateQuietly({ playing, titleShown: title.shown, sheetOpen: games.open || newGameSheet.shown, elsewhere: openElsewhere() })) return location.replace(url);
        hud.showUpdate(() => {
          saving.saveOnLeaving();
          if (playing) reloadInto(mode, url);
          else location.replace(url);
        });
      },
    });
  }
  restoreSession(mode, opening.fromSave);
  // The loading screen's toys play their entry in full before it moves on (it's short, and capped).
  void entryPlayed().then(() => {
    pictures.startTray();
    if (opening.linked) {
      enter(mode);
      openingView();
    } else showTitleOverOpening();
    if (!titleCtl.overOpening) titleCtl.dismissLoading();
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
      startLanguage(),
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

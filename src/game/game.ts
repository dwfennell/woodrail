import { poseCrane } from "../catalogue/assets/breakdown-crane";
import { ROPE_REST } from "../economy/breakdown";
import { kitOnWater } from "./depot-footprint";
import type { Footprint } from "../props/placement";
import type { SignBadge } from "../render/landscape-view";
import type { PropStore } from "../props/store";
import { PropLibrary } from "../render/props/library";
import { BoatsView } from "../render/boats-view";
import { RiverBoatsView } from "../render/river-boats-view";
import { FerriesView } from "../render/ferries-view";
import { YardsView } from "../render/yards-view";
import { Ferries } from "./ferry";
import { Fleet, type Waters } from "./boats";
import { AMBIENT_FRAME_MS, AMBIENT_MIN_PX, AmbientEye } from "../render/ambient";
import { RoadVehiclesView } from "../render/road-vehicles-view";
import { Vans } from "./vans";
import { PropsView } from "../render/props/props-view";
import { HaltBoards } from "../render/halt-boards";
import { KitView } from "../render/kit-view";
import { LoopShowView } from "../render/loop-show";
import { ClockView, type ClockAt } from "../render/clock-view";
import { PlanesView, type AirportAt, type PlacePlane } from "../render/planes-view";
import { AirshipView, type MastAt } from "../render/airship-view";
import type { ShipPhase } from "./airship";
import type { PlanePhase } from "./airports";
import { SlowWatch } from "./time-scale";
import { TurbinesView } from "../render/turbines-view";
import type { ClockHands } from "../render/clock-hands";
import { flatClockHands } from "../render/blender-models";
import { STATION_CLOCK_PART } from "../render/dressing/buildings";

import {
  ACESFilmicToneMapping,
  Clock,
  Frustum,
  Matrix4,
  type Fog,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Sphere,
  Spherical,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LandscapeView, type AroundPlot } from "../render/landscape-view";
import { updateFarDetail } from "../render/far-detail";
import { BIG_STATIONS, StationTouchesView } from "../render/station-touches";
import { departures } from "./departures";
import { routeStops } from "./route-stops";
import { pulseBeacons } from "../render/dressing/roads";
import { createMaterials, type Materials } from "../render/materials";
import { Flourishes } from "../render/flourishes";
import { createPost, type Post } from "../render/post";
import { ResolutionGovernor } from "../render/resolution";
import { detectQuality, type QualitySettings } from "../render/quality";
import { createStage, type Stage } from "../render/stage";
import { skyIntruders, type SkyIntruder } from "../render/sky-check";
import { MetroLineView } from "../render/metro-line-view";
import { shadowRadiusForView } from "../render/shadow-fit";
import { arrowScaleFor, onPiecesBuilt, piecesWanted, TrackView } from "../render/track-view";
import { TrainView } from "../render/train-view";
import type { Economy } from "../economy";
import { CrossingsView } from "../render/crossings-view";
import { DepotView, inStationFootprint } from "../render/depot-view";
import { RuinsView, type ShownRuin } from "../render/ruins-view";
import { SecretsView, type ShownSecret } from "../render/secrets-view";
import type { RuinOnMap } from "./map-markers";
import { createSnapshot, SIM_DT, type Sim, type SimEvent, type SimSnapshot } from "../sim";
import { inTunnel, setTunnels, tunnelsOn, archOpenings, bridgeLevels, plinthLevels, findCrossings, styleCrossings, FEAT_NONE, SURF_GRASS, SURF_LANE, syncCuttings, type HeldPiece, type KeepOff, type LevelCrossing, PLOT_DEPTH, PLOT_WIDTH, type Landscape, type SecretSite, type Town } from "../landscape";
import { secretAt } from "./secrets";
import type { Prop, PropPose } from "../props/store";
import type { PropSource } from "../render/props/props-view";
import { setHazeLand, setHazeReach } from "../render/haze";
import { cullTiles, detailReach, viewReach } from "../render/dressing/tiles";
import { TunnelsView } from "../render/tunnels-view";
import { connectorRef, getPieceDef, openEnds, overUnderpass, pathLength, underpassHoles, type KitDef, type Layout, type PlacedPiece } from "../track";
import { roadUnder } from "../roads/under";
import { GIRDER_FLOORS } from "../render/track-geometry";
import { CameraDirector, NEAR_MAX_POLAR as NEAR_MAX_POLAR_ANGLE, farInset, heldBounds, landMaxDistance, maxPolarFor, nearPlaneFor, type ViewBounds } from "./camera-director";
import { BlockTint, SignalMarksView } from "../render/signal-marks-view";
import { groundForPost, setPostGround, type PostGround } from "./signal-place";
import { TouchesView } from "../render/touches-view";
import { firstTrainMark, TOUCH_TRACK_CLEARANCE } from "./touches";
import { nearTrack } from "../landscape/trees-aside";
import { hillsOf } from "../landscape/hill-shape";
import { TouchCamera } from "./touch-camera";
import { setGpuOnlyEnabled } from "../render/gpu-only";
import { liveryOf } from "./paint-shop";
import { hasLandForSale, keepLandForSale, landForSale, plotsAround, plotsForSale, prepareLandForSale, summitPoint, unlockPlot, type World } from "./world";
import { plotKey, type PlotCoord } from "../landscape/grid";
import { TrafficLog } from "./traffic";
import { BOARD_PEGS, callsAt, pegRow } from "./line-pegs";

/** The station house clock's hands' key in `ClockView` (a map part's, not a prop's). */
const STATION_CLOCK_HANDS = "map:station-clock";

const MAX_STEPS_PER_FRAME = 8;
/** The longest step of the world a frame takes (s): a slow frame doesn't make the world jump. */
const MAX_FRAME_DT = 0.1;

/**
 * The end-to-end tests' clock (`window.__e2eClock`, set before the game loads; never in play): a frame's step may be
 * up to `maxDt` s (in place of `MAX_FRAME_DT`), so under a software renderer drawing about a frame a second the sim and
 * the animations keep up with real time instead of running at a tenth of it. Ticks are the same fixed `SIM_DT` ones,
 * just more of them a frame. See docs/agents/e2e.md, "The test clock".
 */
function e2eMaxDt(): number {
  const c = (globalThis as { __e2eClock?: { maxDt?: number } }).__e2eClock;
  return typeof c?.maxDt === "number" && c.maxDt > MAX_FRAME_DT ? Math.min(c.maxDt, 2) : MAX_FRAME_DT;
}

/**
 * The e2e clock's `speed` (1 to 8; 1 without it): game time this many times real time, for a test that waits on game
 * time (a lesson's study, a train's run) where nothing is being drawn and frames come quickly. A frame's step is still
 * at most `e2eMaxDt`, so a slow frame doesn't jump the world further.
 */
function e2eSpeed(): number {
  const c = (globalThis as { __e2eClock?: { speed?: number } }).__e2eClock;
  return typeof c?.speed === "number" && c.speed > 1 ? Math.min(c.speed, 8) : 1;
}
/**
 * How far the camera may pull back: the same however big the land grows, so (with the view's reach: see `viewReach`)
 * only so much of the world is ever drawn.
 */
export const MAX_DISTANCE = 14000;

export type GameWorld = World;

/** Owns the renderer, scene, camera and frame loop. Input and UI attach to it. */
/** Seconds to keep drawing after the last change on screen, for anything easing to rest. */
const IDLE_TAIL = 1;
/** How long Show's flash of a train in the way lasts (s), and how many times it pulses. */
const FLASH_S = 2.4;
const FLASH_PULSES = 3;
/** A still tick this long (ms) after the last frame drawn counts as settled (see `Game.settled`). */
const SETTLE_QUIET_MS = 300;
/**
 * Frame-rate cap (ms between frames). A high-refresh display would otherwise draw every vsync (120 Hz on ProMotion),
 * which keeps the GPU flat out and the fans spinning.
 */
const FRAME_MS = 1000 / 30;
/** Vsync timestamps jitter: a frame due within this much of its slot still runs. */
const FRAME_SLACK_MS = 2;

/** Keys that pan the view, and which way. */
type PanKey = "f" | "b" | "l" | "r" | "ccw" | "cw" | "up" | "down" | "fast";

const PAN_KEYS: Record<string, PanKey> = {
  w: "f",
  s: "b",
  a: "l",
  d: "r",
  arrowup: "f",
  arrowdown: "b",
  arrowleft: "l",
  arrowright: "r",
  // Q and E turn the view round the point it looks at.
  q: "ccw",
  e: "cw",
  // R and F tilt it (when they aren't turning or flipping a selected piece: see `keysTaken`).
  r: "up",
  f: "down",
  shift: "fast",
};
/** Camera distance (mm) beyond which wood and paint drop the grain, bumps and clear coat too small to see. */
const FAR_DETAIL = 1800;
/**
 * Camera distance (mm) beyond which the land's stitched hem isn't drawn: a 9 mm strip of darker felt is a few pixels
 * there, and reads as a stray dark seam across the grass. (The haze marks the land's edge from that far out.)
 */
const HEM_FAR = 5000;

/** Key panning covers this many camera-distances a second (so it feels the same at any zoom), easing in this long (s). */
const KEY_PAN_SPEED = 0.9;
const KEY_PAN_EASE = 0.12;
/** Q / E turning speed (radians per second; Shift for faster). */
const KEY_TURN_SPEED = 1.6;
/** R / F tilting speed (radians per second), and the most top-down it goes (as a finger tilt). */
const KEY_TILT_SPEED = 0.8;
const KEY_TILT_MIN = 0.12;
/**
 * The steepest a player may tilt the view (polar angle from straight down). Nearer top-down, trees and buildings at the
 * screen's top edge drew 1.5-2x their length in the middle and those at the bottom 0.15-0.33x, leaning and squashed
 * (QA, a phone held upright); at this, 1.33x and 0.53x. The map view and the director's glides may go steeper.
 */
export const MIN_PITCH = 0.45;

/** Is the user typing into a text field (where keys aren't for the game)? */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Cheap pieces of making the land around (a plot's land, its scenery) share a slice up to this long (ms). */
const AROUND_SLICE_MS = 8;
/**
 * A plot chosen in Add land, not all drawn yet: its pieces (its land, scenery, felt, the draw, its ruins) run on in one
 * frame up to this long (ms), dear or not, rather than a dear one a frame.
 */
const AROUND_CHOSEN_MS = 500;
/** Plots of the land around are drawn at most this many at a time (batches grow to it: see `prepareAround`). */
const AROUND_BATCH = 8;

export class Game {
  readonly renderer: WebGLRenderer;
  /** A metro stop's line shown through the ground (its card's Show the line). */
  readonly metroLine = new MetroLineView();
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly director: CameraDirector;
  readonly touchCamera: TouchCamera;
  /** Short cosmetic animations (pieces settling, wobbling back, shrinking away, dust). */
  readonly flourishes = new Flourishes();
  readonly quality: QualitySettings;
  readonly mats: Materials;
  readonly stage: Stage;
  readonly trackView: TrackView;
  /** Signal marks on joints (signals spec §4, §5), and the tint over a held or opened signal's blocks. */
  readonly marksView: SignalMarksView;
  readonly blockTint = new BlockTint();
  landscapeView: LandscapeView;
  readonly trainView: TrainView;
  /** Tunnels' portals and the dashes over them (see `TunnelsView`). */
  readonly tunnelsView: TunnelsView;
  readonly crossingsView: CrossingsView;
  readonly depotView: DepotView;
  /** Old industries' ruins, on the land and the land around (see `syncRuins`). */
  readonly ruinsView: RuinsView;
  /** Small touches of life: the towns' cats, washing and benches, the waving children, the first train's marker. */
  readonly touches: TouchesView;
  /** A town's level for its touches (Game mode's; null: by its size, as in Sandbox). */
  touchLevel: ((town: Town) => number) | null = null;
  /** Bump when a town's level may have changed (its touches are placed again). */
  touchLevelsVersion = 0;
  /** What the touches were last placed from (see `syncTouches`). */
  private touchesKey: number[] = [-1, -1, -1, -1, -1, -1, -1];
  /** Bumped with each world, so the touches are placed afresh for it. */
  private worldsSeen = 0;
  readonly post: Post;
  readonly snapshot: SimSnapshot = createSnapshot();
  /** Simulation events from the latest frame (derailments, couplings, …). */
  events: SimEvent[] = [];
  layout: Layout;
  sim: Sim;
  landscape: Landscape;
  /**
   * What the player has put where a signal's post would stand (a yard pad, a prop: a phrase), set by the interaction,
   * which knows the yards and the props' footprints: the second half of `postGround`.
   */
  postObstacle: ((x: number, z: number) => string | null) | null = null;
  /**
   * Where a signal's post may stand by this map's track (`PostGround`): the landscape (`groundForPost`: a hill's side,
   * a house, the river, no ground beside raised track), then the player's yards and props. Read when asked, so a new
   * map's landscape is the one asked.
   */
  private readonly postGround: PostGround = (x, z, y) => groundForPost(this.landscape, x, z, y) ?? this.postObstacle?.(x, z) ?? null;
  stations: Map<number, number>;
  depots: Map<number, number>;
  /** Old industries' ruins standing on the land: site id → stub piece id (see `World.ruins`). */
  ruins: Map<number, number>;
  economy: Economy;
  props: PropStore;
  /** Builds catalogue models on first use (see `PropLibrary`). */
  readonly propLibrary: PropLibrary;
  /** Boats calling at harbours (Game mode). */
  readonly boats: BoatsView;
  /** The player's boats (Game mode's River barges): what they do, and how they're drawn. */
  readonly fleet = new Fleet(() => this as unknown as Waters);
  readonly riverBoats: RiverBoatsView;
  /** The train ferries (Game mode's Train ferry): their trips, and how they're drawn. */
  readonly ferries = new Ferries();
  readonly ferriesView: FerriesView;
  /** The yards' hulls on their ways, and launches. */
  readonly yardsView: YardsView;
  /** Road vehicles drawn (vans and buses: roads spec §3); they move in the economy's tick (`Economy.roadVehicles`). */
  readonly roadVehiclesView: RoadVehiclesView;
  /** Road vehicles' trips: their ways out and back, cached, and checked again after a road or track edit. */
  readonly vans: Vans;
  readonly propsView: PropsView;
  /** Secret sites not yet found, in their mist (src/game/secrets.ts); a found one is its halt's kit piece. */
  readonly secretsView: SecretsView;
  /** The kit pieces' models, drawn where their pieces stand (see `KitView`). */
  readonly kitView: KitView;
  readonly haltBoards: HaltBoards;
  /** The loop-the-loops' shows: a toy copy of an engine crossing one runs its loop (see `LoopShowView`). */
  readonly loopShow = new LoopShowView();
  /** Station clocks' hands, showing the player's real time (see `ClockView`: a timer a minute, nothing per frame). */
  readonly clockView: ClockView;
  /** Planes calling at airports (Game mode: see `PlanesView`, ambient motion). */
  readonly planesView: PlanesView;
  /** Where airports' planes are (Game mode's `Airports`, set by main): null, no planes. */
  planeSource: { airports(): readonly AirportAt[]; phase(id: number): PlanePhase; place: PlacePlane } | null = null;
  /** Airships at masts (Game mode: see `AirshipView`, ambient motion). */
  readonly airshipView: AirshipView;
  /** Where masts' airships are (Game mode's `Airships`, set by main): null, none. */
  shipSource: { masts(): readonly MastAt[]; phase(id: number): ShipPhase; radius: number; height: number } | null = null;
  /** Wind turbines' rotors (see `TurbinesView`: ambient motion). */
  readonly turbinesView: TurbinesView;
  /** The station house clock's hands (once the map's parts are loaded). */
  private stationHands: ClockHands | undefined;
  /** A prop being moved by hand: not drawn where it stood. */
  private hiddenProp = -1;
  /** The lines (`Economy.linesVersion`) and the signs (their view) the line pegs were last painted from. */
  private pegsFrom: { version: number; economy: Economy | null; view: LandscapeView | null; stations: number } = { version: -1, economy: null, view: null, stations: -1 };
  paused = false;
  /** Which way trains run over each joint (`TrafficLog`): a one-way signal put down faces that way. */
  readonly traffic = new TrafficLog();
  /**
   * How fast the railway runs (Game mode's time control: src/game/time-scale.ts): the sim takes this many times the
   * steps a frame. `onTooSlow`: the sim fell behind at more than 1× (a slow phone): main goes a speed slower.
   */
  timeScale = 1;
  onTooSlow: (() => void) | null = null;
  private readonly slowWatch = new SlowWatch();
  /** Seconds the world has run (it stops while paused): game time: the date (calendar.ts) and the Journal's times. */
  simSeconds = 0;
  /** Called once per frame after the simulation steps, before rendering. */
  onFrame: ((dt: number) => void) | null = null;
  /** A big station's guard raised his flag as a train set off, here (the host's soft whistle). */
  onGuardFlag: ((x: number, z: number) => void) | null = null;
  /** The stations' little touches: people turning to a train and getting on and off, guards' flags, departure boards. */
  readonly stationTouches: StationTouchesView;
  /** The layout and routes the big stations' guards and boards were last set from (`syncStationTouches`). */
  private touchesPieces = -1;
  private touchesNext = -1;
  /** The camera moved since the last frame (called on such frames only: see `cameraMoved`). */
  onCameraMoved: (() => void) | null = null;
  /** Milliseconds spent simulating in the last frame (for the perf overlay). */
  simMs = 0;
  private readonly clock = new Clock();
  /** Drawing materials without their fine detail (zoomed far out). */
  private farDetail = false;
  private hemHidden = false;
  private accumulator = 0;
  /** A frame's longest step (s), and the sim ticks it may take: `MAX_FRAME_DT`, or the e2e tests' clock (`e2eMaxDt`). */
  readonly maxFrameDt = e2eMaxDt();
  /** The e2e tests' clock's game time to real time (`e2eSpeed`): 1 in play. Not the player's speed (`timeScale`). */
  private readonly e2eSpeed = e2eSpeed();
  private readonly maxSteps = this.maxFrameDt > MAX_FRAME_DT ? Math.ceil(this.maxFrameDt / SIM_DT) + 2 : MAX_STEPS_PER_FRAME;
  private followCarId = -1;

  constructor(
    readonly canvas: HTMLCanvasElement,
    world: GameWorld,
  ) {
    this.layout = world.layout;
    this.sim = world.sim;
    this.landscape = world.landscape;
    setPostGround(this.layout, this.postGround);
    this.stations = world.stations;
    this.depots = world.depots;
    this.ruins = world.ruins;
    this.economy = world.economy;
    // (Its trains' and boats' history is on the session clock, as the Journal is.)
    this.economy.history.clock = () => this.simSeconds;
    this.watchSwitches();
    this.watchRoadVehicles();
    this.props = world.props;
    this.quality = detectQuality();
    // Drawn-only geometry and generated canvases freed once uploaded (gpu-only.ts) on the mobile tier only: a phone is
    // short of memory, and its lost context reloads anyway. A desktop keeps them, so a brief loss comes back in place.
    // (Before any scene is built: marking happens as geometry is.)
    setGpuOnlyEnabled(this.quality.tier === "mobile");

    // No MSAA on the canvas: the scene is drawn into the composer's (non-multisampled) targets, so it would only
    // multisample the final full-screen copy. No depth buffer either: all that reaches the canvas is that full-screen
    // pass (the lens: post.ts), never depth-tested, so its depth was only memory (4 bytes a pixel: 6 MB on a
    // 1080×2424 phone at a pixel ratio of 2).
    this.renderer = new WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    this.resolution = new ResolutionGovernor(window.devicePixelRatio, this.quality.maxPixelRatio, this.quality.minPixelRatio);
    this.renderer.setPixelRatio(this.resolution.current);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    // Redrawn only when something casting a shadow moves (see frame): not for a camera move alone.
    this.renderer.shadowMap.autoUpdate = false;
    // The browser can take the drawing away (the WebGL context lost: on a phone, most often when it's short of
    // memory, or the GPU process restarted). three asks for it back (its own listener, added first, calls
    // preventDefault); nothing is drawn meanwhile. When it comes back, three uploads geometry and textures again by
    // itself; what was only ever drawn on the GPU (the environment map, the shadow map) is made again here, and the
    // stage's hook on three's shadow renderer (made anew) put back.
    canvas.addEventListener("webglcontextlost", () => {
      this.contextLost = true;
      this.onContextLost?.();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      // (Not when the geometry can't be uploaded again: nothing drawn till the reload.)
      if (!this.restoreInPlace) return;
      this.contextLost = false;
      this.stage.restored();
      this.resize();
      this.invalidate();
      this.onContextRestored?.();
    });

    this.camera = new PerspectiveCamera(30, 1, 5, 40000);
    this.camera.position.set(700, 620, 1050);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    // Right-drag turns settle quickly after release (panning, by touch or the left button, has its own glide: see
    // TouchCamera).
    this.controls.dampingFactor = 0.2;
    this.controls.minDistance = 120;
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.maxPolarAngle = NEAR_MAX_POLAR_ANGLE;
    this.controls.screenSpacePanning = false;
    this.director = new CameraDirector(this.camera, this.controls);
    this.director.boundsFor = (d) => this.boundsAt(d);
    this.touchCamera = new TouchCamera(canvas, this.camera, this.controls.target, this.controls, () => this.controls.enabled, () => {
      // Same as the controls starting a drag: any glide or eased zoom gives way to the fingers.
      this.controls.dispatchEvent({ type: "start" });
    });

    this.mats = createMaterials(this.renderer.capabilities.getMaxAnisotropy(), this.quality.tier === "mobile");
    this.stage = createStage(this.scene, this.renderer, this.quality);
    // The kinds of piece this railway has (carved while loading; any other kind is carved in the background, and shown
    // as a stand-in for a moment if it's wanted before its turn).
    TrackView.prebuild([...new Set([...this.layout.pieceIds()].map((id) => this.layout.getPiece(id)!.type))]);
    // Pieces carved in the background swap in for their stand-ins.
    // (A frame only for those in view: the rest's shadows are drawn with the next frame drawn, `carvedUnseen`.)
    onPiecesBuilt(() => {
      const c = this.camera;
      c.updateMatrixWorld();
      this.viewFrustum.setFromProjectionMatrix(this.viewMatrix.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
      const { seen, unseen } = this.trackView.piecesBuilt(this.viewFrustum);
      if (seen) this.invalidate();
      if (unseen) this.carvedUnseen = true;
    });
    this.landscapeView = new LandscapeView(this.landscape, this.mats, !this.quality.ambientOcclusion);
    this.scene.add(this.landscapeView.group);
    this.stationTouches = new StationTouchesView(this.mats, {
      townAt: (pieceId) => {
        for (const [townId, id] of this.stations) if (id === pieceId) return this.landscape.towns.find((t) => t.id === townId);
        return undefined;
      },
      carPoint: (carId) => {
        const found = this.sim.findCar(carId);
        return found ? midpoint(found.train.world[2 * found.index], found.train.world[2 * found.index + 1]) : null;
      },
      trainPoint: (trainId) => {
        const t = this.sim.getTrain(trainId);
        return t && t.world.length > 1 ? midpoint(t.world[0], t.world[1]) : null;
      },
      waitingShown: (townId) => this.landscapeView.waitingShown(townId),
      holdWaiting: (townId, from) => {
        if (this.landscapeView.holdWaiting(townId, from)) this.invalidate();
      },
    });
    this.scene.add(this.stationTouches.group);
    this.syncGroundCuts();
    this.landscapeView.syncTrees(this.layout);
    this.trackView = new TrackView(this.layout, this.mats, this.bridgeLevelsOf, this.archFloorsOf, this.openEndsOf);
    this.trackView.onRoad = this.onRoad;
    this.trackView.signalClear = (id) => this.sim.signalClear(id);
    this.scene.add(this.trackView.group);
    this.trackView.sync();
    this.trainView = new TrainView(this.mats);
    this.trainView.lookOf = (id) => this.sim.lookOf(id);
    this.trainView.hoistOf = (id) => this.economy.breakdown.hoistOf(id);
    this.trainView.nameOf = (id) => this.sim.nameOf(id);
    this.trainView.liveryOf = (id) => liveryOf(this.sim.liveryOf(id));
    this.trainView.underground = (x, y, z) => inTunnel(this.landscape, x, z, y);
    this.scene.add(this.trainView.group);
    this.tunnelsView = new TunnelsView(this.mats.bridgePaint);
    this.scene.add(this.tunnelsView.group);
    this.scene.add(this.metroLine.group);
    this.depotView = new DepotView(this.mats);
    // (What moves with the trains, for the sun's shadow map: drawn over the still casters' depth, kept between passes.)
    const movers: Object3D[] = [];
    this.stage.shadowSplit.movers = () => {
      movers.length = 0;
      movers.push(this.trainView.group, ...this.depotView.shadowMovers, this.riverBoats.group, this.turbinesView.group, this.stationTouches.group, this.touches.group);
      return movers;
    };
    this.scene.add(this.depotView.group);
    this.depotView.setWorld(this.economy, this.layout);
    this.ruinsView = new RuinsView(this.mats, this.depotView);
    this.scene.add(this.ruinsView.group);
    this.touches = new TouchesView(this.mats);
    this.scene.add(this.touches.group);
    this.syncRuins();
    this.crossingsView = new CrossingsView(this.mats);
    this.scene.add(this.crossingsView.group);
    this.crossingsChanged();
    this.propLibrary = new PropLibrary(this.mats);
    // (Signal marks draw their styles from the kits' models: signals spec §5.)
    this.marksView = new SignalMarksView(this.layout, this.markAspects(), this.mats, this.propLibrary);
    this.marksView.onLoaded = () => this.invalidate();
    this.marksView.groundKey = () => `${this.landscape.grid.revision}:${this.props.version}`;
    this.scene.add(this.marksView.group, this.blockTint.mesh);
    this.propsView = new PropsView(this.propLibrary);
    this.scene.add(this.propsView.group);
    this.secretsView = new SecretsView(this.propLibrary);
    this.scene.add(this.secretsView.group);
    this.kitView = new KitView(this.propLibrary);
    // Signal skins show their signals' aspects (a bit for each road at red).
    this.kitView.signalState = (id) => this.sim.redSignals(id);
    this.kitView.ridePosition = (id) => this.sim.liftPosition(id);
    this.kitView.onWater = (id) => {
      const p = this.layout.getPiece(id);
      return !!p && kitOnWater(this.landscape, p.type, p.pose);
    };
    this.scene.add(this.kitView.group);
    // Halts' name boards (Game mode's names: only a halt's depot has one), on the engines' plate atlas.
    this.haltBoards = new HaltBoards(this.trainView.plates);
    this.haltBoards.nameOf = (id) => this.economy.depotAtPiece(id)?.name ?? null;
    this.scene.add(this.haltBoards.group);
    this.scene.add(this.loopShow.group);
    this.clockView = new ClockView((key) => this.clockHands(key));
    this.scene.add(this.clockView.group);
    this.turbinesView = new TurbinesView(this.propLibrary);
    this.scene.add(this.turbinesView.group);
    this.wireClocks();
    // A model arriving (its code fetched and built) draws the props (and kits) that were waiting for it.
    this.propLibrary.onLoaded = (key) => {
      if (key.startsWith("kit:")) this.syncKits(true);
      else if (SecretsView.draws(key)) this.syncSecrets(true);
      else {
        this.propsView.sync(this.shownProps(), this.hiddenProp, true);
        this.clockView.sync(this.props, this.hiddenProp, true);
        this.turbinesView.sync(this.props, this.hiddenProp, true);
      }
      this.invalidate();
    };
    this.propsView.sync(this.shownProps());
    this.clockView.sync(this.props);
    this.turbinesView.sync(this.props);
    this.watchHidden();
    this.syncKits();
    this.boats = new BoatsView(this.propLibrary, () => this.invalidate(), () => this.simSeconds);
    // (A harbour's derrick swings to the boat tied up there.)
    this.depotView.harbourBoat = (id) => this.boats.dockedAt(id);
    this.planesView = new PlanesView(this.propLibrary, () => this.invalidate());
    this.scene.add(this.planesView.group);
    this.airshipView = new AirshipView(this.mats, () => this.invalidate());
    this.scene.add(this.airshipView.group);
    this.scene.add(this.boats.group);
    this.riverBoats = new RiverBoatsView(this.propLibrary, () => this.invalidate());
    this.scene.add(this.riverBoats.group);
    // (Made goods on barges' decks are drawn with the wagons' loads: instanced, no draw call of their own.)
    this.depotView.boatLoads = this.riverBoats;
    this.ferriesView = new FerriesView(this.propLibrary, this.mats, () => this.invalidate(), (id) => this.trainView.carObject(id));
    this.scene.add(this.ferriesView.group);
    this.yardsView = new YardsView(this.propLibrary, () => this.invalidate());
    this.scene.add(this.yardsView.group);
    this.roadVehiclesView = new RoadVehiclesView(this.propLibrary, () => this.invalidate());
    this.scene.add(this.roadVehiclesView.group);
    this.vans = new Vans(
      () => this,
      () => this.crossingSquares,
    );
    this.watchRoadVehicles();
    this.post = createPost(this.renderer, this.scene, this.camera, this.quality, () => this.invalidate());

    this.landChanged();

    window.addEventListener("resize", () => this.resize());
    // The canvas's box can change size with no resize event, or one only at the end: iOS Safari's toolbars showing or
    // going change the viewport it fills. Its drawing then stayed the old size, stretched to the new box: the whole
    // scene squashed or stretched (QA: "things are taller somehow"). Sized afresh to its real box when that changes.
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (this.canvas.clientWidth !== this.sizedW || this.canvas.clientHeight !== this.sizedH) this.resize();
      }).observe(this.canvas);
    }
    // Any input may change what's drawn, and set things easing (a held piece after the finger, a selection).
    for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "keydown"]) window.addEventListener(type, () => (this.woken = true), { passive: true });
    // WASD / arrow keys pan the view (desktop).
    window.addEventListener("keydown", (e) => {
      const key = PAN_KEYS[e.key.toLowerCase()];
      if (!key || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if ((key === "up" || key === "down") && this.keysTaken()) return;
      e.preventDefault(); // arrows would scroll the page
      this.panKeys.add(key);
      // Panning leaves a followed train; turning keeps following it.
      if (this.followCarId !== -1 && (key === "f" || key === "b" || key === "l" || key === "r")) this.follow(-1);
    });
    window.addEventListener("keyup", (e) => {
      const key = PAN_KEYS[e.key.toLowerCase()];
      if (key) this.panKeys.delete(key);
    });
    window.addEventListener("blur", () => this.panKeys.clear());
    this.resize();
    this.frameLayout();
  }

  /** Swap in a different layout and simulation (new game, load). */
  setWorld(world: GameWorld): void {
    const was = this.landscape;
    this.invalidate();
    this.flourishes.clear();
    this.stationTouches.clear();
    this.touchesPieces = this.touchesNext = -1;
    this.boats.clear();
    this.planesView.clear();
    this.airshipView.clear();
    this.riverBoats.clear();
    this.ferriesView.clear();
    this.yardsView.clear();
    this.layout = world.layout;
    this.sim = world.sim;
    this.landscape = world.landscape;
    setPostGround(this.layout, this.postGround);
    this.stations = world.stations;
    this.depots = world.depots;
    this.ruins = world.ruins;
    this.economy = world.economy;
    // (Its trains' and boats' history is on the session clock, as the Journal is.)
    this.economy.history.clock = () => this.simSeconds;
    this.watchSwitches();
    this.props = world.props;
    this.hiddenProp = -1;
    this.trackVersion++;
    this.worldsSeen++;
    this.propsView.sync(this.shownProps(), -1, true);
    this.clockView.sync(this.props, -1, true);
    this.turbinesView.sync(this.props, -1, true);
    // The same map set again (start-up's world loaded again for play, say): its land around, made already, is kept,
    // not made again (`keepLandForSale`, `LandscapeView.adoptAround`).
    const old = this.landscapeView;
    this.scene.remove(old.group);
    this.landscapeView = new LandscapeView(this.landscape, this.mats, !this.quality.ambientOcclusion);
    if (keepLandForSale(was, this.landscape)) this.landscapeView.adoptAround(old);
    old.dispose();
    this.scene.add(this.landscapeView.group);
    this.wireClocks();
    // (A fresh landscape view: its felt has no trenches until told, so a saved underpass would be felted over.)
    this.syncGroundCuts();
    this.landscapeView.syncTrees(this.layout);
    this.syncSiteTrees();
    this.scene.remove(this.trackView.group);
    this.trackView.dispose();
    // (Between games: what the last one's pieces alone needed goes, before the next is drawn.)
    TrackView.trimCaches();
    (this as { trackView: TrackView }).trackView = new TrackView(this.layout, this.mats, this.bridgeLevelsOf, this.archFloorsOf, this.openEndsOf);
    this.trackView.onRoad = this.onRoad;
    this.trackView.signalClear = (id) => this.sim.signalClear(id);
    this.trackView.showAllEnds(this.allEnds);
    this.scene.add(this.trackView.group);
    this.tunnelsView.sync(this.layout, this.landscape);
    this.trackView.setTunnelPieces(this.tunnelsView.found.pieces);
    this.trackView.sync();
    this.marksView.setLayout(this.layout);
    this.blockTint.hide();
    this.blockTint.reset();
    this.watchHidden();
    this.syncKits(true);
    this.crossingsChanged();
    this.depotView.setWorld(this.economy, this.layout);
    this.around = [];
    this.syncRuins();
    this.landChanged();
  }

  /** The land around now shown (its ruins are drawn too). */
  private around: readonly { land: Landscape }[] = [];

  /** A secret site standing at a point of the land around (land for sale), in its mist, or undefined. */
  aroundSecretAt(x: number, z: number): SecretSite | undefined {
    for (const a of this.around) {
      const s = secretAt(a.land, x, z);
      if (s) return s;
    }
    return undefined;
  }

  /**
   * Draw the old industries' ruins standing on the land (their stubs are track pieces) and on the land around now shown
   * (stubs and all). Only tiles whose ruins changed are built again; with `force` (the industries' models have
   * arrived), all of them. Call when the land or the land around changes, or a ruin is cleared: never per frame.
   */
  syncRuins(force = false): void {
    const shown: ShownRuin[] = [];
    for (const site of this.landscape.sites ?? []) if (!site.cleared) shown.push({ site, stub: false });
    for (const a of this.around) for (const site of a.land.sites ?? []) if (!site.cleared) shown.push({ site, stub: true });
    if (this.ruinsView.sync(shown, force)) {
      this.invalidate();
      if (this.ruinsView.lastBuilt > 0) console.info(`Woodrail: ruins built (${this.ruinsView.lastBuilt} tile(s), last ${this.ruinsView.lastBuildMs.toFixed(1)} ms)`);
    }
    this.syncSecrets();
    // (The map view's ruin markers are made again only when the ruins shown change: `ruinsVersion`.)
    // (The markers copy what they show of a site, so the same ruins in a new world, the same places, are the same.)
    this.ruinsShown = shown.map((r) => ({ site: r.site, around: r.stub }));
    const sig = shown.map((r) => `${r.site.id}${r.site.role}@${r.site.centre.x},${r.site.centre.z}${r.stub ? "+" : ""}`).join(";");
    if (sig !== this.ruinsSig) {
      this.ruinsSig = sig;
      this.ruinsVersion++;
    }
  }

  /** Midsummer (June, by the railway's calendar): found standing stones wear their garlands. Set by the game's clock. */
  midsummer = false;

  /**
   * Draw the secret sites not yet found, on the land and on the land around now shown, and found stones' midsummer
   * dressing. Built again only when what's shown changes (`SecretsView.sync`), or with `force` (a model arrived). Call
   * when the land or the land around changes, a secret is found, or midsummer comes or goes: never per frame.
   */
  syncSecrets(force = false): void {
    // (Not yet made: the ruins are first drawn as the game is put together.)
    if (!this.secretsView) return;
    const shown: ShownSecret[] = [];
    for (const site of this.landscape.secrets ?? []) shown.push({ site, midsummer: this.midsummer });
    for (const a of this.around) for (const site of a.land.secrets ?? []) shown.push({ site });
    if (this.secretsView.sync(shown, force)) this.invalidate();
  }

  private ruinsSig = "";
  /** The standing ruins drawn now (on the land and the land around), for the map view's markers. */
  ruinsShown: readonly RuinOnMap[] = [];
  /** Goes up whenever `ruinsShown` changes (a ruin cleared, restored or back, land bought, the land around shown). */
  ruinsVersion = 0;

  /**
   * Buy a plot beside the land (see `unlockPlot`): it joins the world and is drawn, with its towns' stations and its
   * depots. Returns what it brought, or null if it can't be bought.
   */
  unlockPlot(px: number, pz: number): ReturnType<typeof unlockPlot> {
    const bought = unlockPlot(this.world, px, pz);
    if (!bought) return null;
    this.invalidate();
    const t0 = performance.now();
    this.landscapeView.addPlots(bought.slots, this.aroundReady());
    this.trackChanged();
    this.depotView.setWorld(this.economy, this.layout);
    // (The plot bought is no longer around: its ruins are the land's now.)
    this.around = this.around.filter((a) => !a.land.grid.plots.some((p) => p.px === px && p.pz === pz));
    this.syncRuins();
    this.landChanged();
    // The new towns' buildings are catalogue models (props).
    this.propsChanged();
    this.lastUnlockMs = performance.now() - t0;
    return bought;
  }

  /** Room round the summit's site the camera may look to (mm): the site and its peak's slopes. */
  static readonly SUMMIT_ROOM_MM = 400;

  /** How long the last plot took to add (ms), for the perf readout. */
  lastUnlockMs = 0;

  /**
   * The land grew (or a new world): the camera may look a little past its edge (half a plot, so the land around can
   * be seen and bought), the haze sits round it, and the land around it is made ready.
   */
  /** The land's bounds for the look-at point (half a plot past its edge), before the far view holds them in. */
  private landBounds: ViewBounds = { x0: -Infinity, z0: -Infinity, x1: Infinity, z1: Infinity };
  /** The zoom limit for this land (`landMaxDistance`); the map view may go out to `MAX_DISTANCE`. */
  private landMax = MAX_DISTANCE;
  /** The inset the bounds were last held in by (`farInset`, rounded): set again only when it changes. */
  private heldInset = -1;

  /**
   * Far out, the view is held to the table (see `heldBounds` in camera-director.ts): the zoom limit, the tilt limit and
   * the look-at point's bounds, for the view's distance now. Not for the map view (it looks straight down, as far out
   * as it needs). A few multiplications a frame, no allocation.
   */
  /** The bounds a view `distance` mm out is held to (`CameraDirector.boundsFor`: a glide's goal), reused. */
  private readonly glideBounds: ViewBounds = { x0: 0, z0: 0, x1: 0, z1: 0 };
  private boundsAt(distance: number): ViewBounds {
    if (this.choosingLand) return Object.assign(this.glideBounds, this.wideBounds());
    const inset = this.steepAllowed ? 0 : Math.round(farInset(distance, this.camera.fov) / 10) * 10;
    return heldBounds(this.landBounds, inset, this.glideBounds);
  }

  private choosingLandOn = false;
  /**
   * Add land is open: the look-at point may go a plot and a half past the land, not held in far out, so a plot for
   * sale (beyond the land's edge) can be framed whole above the card. (QA: held in, a phone choosing a plot on the
   * camera's side was left with it off the screen's edge.) Back as it was when Add land closes.
   */
  get choosingLand(): boolean {
    return this.choosingLandOn;
  }
  set choosingLand(on: boolean) {
    if (on === this.choosingLandOn) return;
    this.choosingLandOn = on;
    this.heldInset = -1;
    this.holdFarView();
  }

  /** The land with a plot and a half round it (where the look-at point may go while choosing land). */
  private wideBounds(): ViewBounds {
    const e = this.landscape.grid.extent();
    const m = 1.5 * PLOT_WIDTH;
    return { x0: Math.min(this.landBounds.x0, e.x0 - m), z0: Math.min(this.landBounds.z0, e.z0 - m), x1: Math.max(this.landBounds.x1, e.x1 + m), z1: Math.max(this.landBounds.z1, e.z1 + m) };
  }

  private holdFarView(): void {
    const map = this.steepAllowed;
    this.controls.maxDistance = map ? MAX_DISTANCE : this.landMax;
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.controls.maxPolarAngle = map ? NEAR_MAX_POLAR_ANGLE : maxPolarFor(dist);
    if (this.choosingLandOn) {
      // (−2: held wide while choosing land, set once.)
      if (this.heldInset === -2) return;
      this.heldInset = -2;
      Object.assign(this.director.bounds, this.wideBounds());
      return;
    }
    const inset = map ? 0 : Math.round(farInset(dist, this.camera.fov) / 10) * 10;
    if (inset === this.heldInset) return;
    this.heldInset = inset;
    heldBounds(this.landBounds, inset, this.director.bounds);
  }

  private landChanged(): void {
    this.fitBounds();
    setHazeLand(this.scene.fog as Fog, this.landscape.grid.extent());
    this.prepareAround();
  }

  /** Where the camera may look: half a plot past the land, and as far as the summit's site (`summitPoint`). */
  private fitBounds(): void {
    const e = this.landscape.grid.extent();
    const m = PLOT_DEPTH / 2;
    const b = { x0: e.x0 - m, z0: e.z0 - m, x1: e.x1 + m, z1: e.z1 + m };
    // (And as far as the summit's site, on land for sale beside it: the game arc's first wonder, in view from the start.)
    const top = summitPoint(this.landscape);
    if (top) {
      const r = Game.SUMMIT_ROOM_MM;
      b.x0 = Math.min(b.x0, top.x - r);
      b.z0 = Math.min(b.z0, top.z - r);
      b.x1 = Math.max(b.x1, top.x + r);
      b.z1 = Math.max(b.z1, top.z + r);
    }
    this.landBounds = b;
    this.director.bounds = { ...b };
    this.landMax = landMaxDistance(this.landBounds, this.camera.fov, MAX_DISTANCE);
    this.heldInset = -1;
  }

  private aroundToken = 0;
  /** The land around is being made ready, a slice at a time (`prepareAround`): its frames still to come, for `settled`. */
  private aroundPreparing = false;
  /** A plot of the land around wanted first (the one chosen in Add land: `wantAround`), or null. */
  private aroundFirst: PlotCoord | null = null;

  /** The land around that has been generated already, to show around the world. */
  private aroundReady(): AroundPlot[] {
    const land = this.landscape;
    return plotsAround(land)
      .filter((p) => hasLandForSale(land, p.px, p.pz))
      .map((p) => ({ ...p, land: landForSale(land, p.px, p.pz) }));
  }

  /**
   * A plot of the land around is wanted now (chosen in Add land before it's drawn): it's made and drawn next, ahead of
   * the rest. Nothing to do if it's drawn already.
   */
  wantAround(p: PlotCoord): void {
    const drawn = this.landscapeView.aroundShown(p.px, p.pz);
    this.aroundFirst = this.aroundPreparing && !drawn ? p : null;
    // (Drawn already in a batch, its ruins waiting for the end with the rest's: they're built next.)
    this.aroundRuinsNow = this.aroundPreparing && drawn;
  }
  /** The ruins of the land around drawn so far are wanted in the next slice (a plot chosen: `wantAround`). */
  private aroundRuinsNow = false;

  /**
   * The land around in the order it's made: a plot wanted first (`wantAround`), then the plots for sale (beside the
   * land: what Add land offers), then the rest, each nearest the point the camera looks at first.
   */
  private aroundOrder(all: readonly PlotCoord[]): PlotCoord[] {
    const t = this.controls.target;
    const far = (p: PlotCoord) => Math.hypot((p.px + 0.5) * PLOT_WIDTH - t.x, (p.pz + 0.5) * PLOT_DEPTH - t.z);
    return [...all].sort((a, b) => this.aroundOrderRank(a) - this.aroundOrderRank(b) || far(a) - far(b));
  }

  /** A plot of the land around's place in `aroundOrder`: 0 wanted first, 1 for sale, 2 the rest. */
  private aroundOrderRank(p: PlotCoord): number {
    const first = this.aroundFirst;
    if (first && p.px === first.px && p.pz === first.pz) return 0;
    const g = this.landscape.grid;
    if (this.saleKeys?.of !== g || this.saleKeys.plots !== g.plots.length) this.saleKeys = { of: g, plots: g.plots.length, keys: new Set(plotsForSale(this.landscape).map((q) => plotKey(q.px, q.pz))) };
    return this.saleKeys.keys.has(plotKey(p.px, p.pz)) ? 1 : 2;
  }
  /** The plots for sale (`plotsForSale`), for `aroundOrderRank`: worked out again when the land's plots change. */
  private saleKeys: { of: unknown; plots: number; keys: Set<number> } | null = null;

  /**
   * Make the land around the world and draw it, a piece of work a slice between frames (so nothing stalls), each plot
   * drawn as soon as it's ready: the countryside beyond first (round all the land around there will be), then plot by
   * plot (`aroundOrder`: one chosen in Add land first, then those for sale, nearest the view first), its land generated,
   * its scenery made, then it and any others ready drawn together (`LandscapeView.showAround`: only their tiles built
   * again). Does nothing more once it's all there; the same map set again finds it all made (`Game.setWorld`).
   */
  private prepareAround(): void {
    const land = this.landscape;
    const token = ++this.aroundToken;
    this.aroundPreparing = true;
    const all = plotsAround(land);
    const view = () => this.landscapeView;
    const key = (p: PlotCoord) => plotKey(p.px, p.pz);
    const ready = (p: PlotCoord) => hasLandForSale(land, p.px, p.pz) && view().aroundReady(p.px, p.pz);
    const shown = new Set<number>();
    let backdrop = false;
    /** The plots whose felt was extruded last (`warmAround`): drawn in the slice after. */
    let warmed = "";
    let ruins = false;
    /** Draws of the land around so far (`showAround`): batches grow with them. */
    let draws = 0;
    /** One piece of work: "dear" ends the slice, "cheap" leaves room for more in it, "done" when there's no more. */
    const work = (): "dear" | "cheap" | "done" => {
      // The countryside beyond, round all of it (kept for the same land around).
      if (!backdrop) {
        backdrop = true;
        view().prepareBackdrop(all);
        return "dear";
      }
      // The ruins and secrets on plots just drawn (their models, by tile), a slice after them.
      if (ruins || this.aroundRuinsNow) {
        ruins = this.aroundRuinsNow = false;
        this.syncRuins();
        return "dear";
      }
      const next = this.aroundOrder(all).find((p) => !shown.has(key(p)) && !ready(p));
      // Draw what's ready and not drawn, a few plots at a time (each plot drawn on its own builds its neighbours' felt
      // again: a few at once build it once), its felt extruded in one slice, then drawn in the next.
      const waiting = all.filter((p) => !shown.has(key(p)) && ready(p));
      // When: the plot chosen in Add land at once; otherwise a batch at a time, the first one plot and each after twice
      // the last (up to `AROUND_BATCH`): a plot soon, and few draws in all.
      const chosen = waiting.some((p) => this.aroundOrderRank(p) === 0);
      const flush = !next || chosen || waiting.length >= Math.min(AROUND_BATCH, 2 ** draws);
      if (waiting.length > 0 && flush) {
        const around = all.filter((p) => shown.has(key(p)) || ready(p)).map((p) => ({ ...p, land: landForSale(land, p.px, p.pz) }));
        const now = around.map(key).join(",");
        if (warmed !== now) {
          warmed = now;
          view().warmAround(around, all);
          return "dear";
        }
        for (const p of waiting) shown.add(key(p));
        draws++;
        view().showAround(around, all);
        this.around = around;
        if (this.aroundFirst && shown.has(key(this.aroundFirst))) this.aroundFirst = null;
        // (The chosen plot's ruins and secrets drawn a slice after, if it has any; the rest's all at once at the end.)
        ruins =
          chosen &&
          waiting.some((p) => {
            const l = landForSale(land, p.px, p.pz);
            return (l.sites ?? []).length > 0 || (l.secrets ?? []).length > 0;
          });
        this.invalidate();
        return "dear";
      }
      if (!next) return "done";
      // The next plot's land (the plot, then its extras), then its scenery.
      if (!hasLandForSale(land, next.px, next.pz)) {
        prepareLandForSale(land, next.px, next.pz);
        return "cheap";
      }
      view().prepareAround({ ...next, land: landForSale(land, next.px, next.pz) });
      return "cheap";
    };
    // A slice each frame (`frame`), not on a timer: a timer starves on a slow machine, where each frame is long and
    // the browser, a frame always wanted (`setAnimationLoop`), runs the next frame first (on CI a chosen plot, drawn in
    // 3 s here, took 10 to 26 s, a slice every few seconds).
    const step = () => {
      if (token !== this.aroundToken) return void (this.aroundSlice = null);
      if (land !== this.landscape) {
        this.aroundSlice = null;
        this.aroundPreparing = false;
        return;
      }
      const t0 = performance.now();
      for (;;) {
        const r = work();
        if (r === "done") {
          this.aroundSlice = null;
          this.aroundPreparing = false;
          // (The summit's site, on the land around now made: the camera may look that far.)
          this.fitBounds();
          this.syncRuins();
          this.invalidate();
          return;
        }
        // A plot chosen in Add land and not all drawn yet (it, then its ruins): its pieces go on in this frame, dear or
        // not, up to `AROUND_CHOSEN_MS` (it's what the player is looking at). Otherwise a dear piece ends the slice.
        const chosen = this.aroundFirst !== null || this.aroundRuinsNow || ruins;
        const spent = performance.now() - t0;
        if (chosen ? spent >= AROUND_CHOSEN_MS : r === "dear" || spent >= AROUND_SLICE_MS) break;
      }
    };
    this.aroundSlice = step;
  }
  /** The land around's next slice of work (`prepareAround`), run once a frame while it's being made; null when not. */
  private aroundSlice: (() => void) | null = null;

  /** How many riser heights a placed bridge's arches reach down to the ground (0 for other pieces). */
  readonly bridgeLevelsOf = (p: PlacedPiece): number =>
    // (An underpass off a hill's edge: how many levels its block's plinth reaches down, drawn as its own variant.)
    p.type === "underpass" ? plinthLevels(this.landscape, p.type, p.flipped, p.pose, p.y) : bridgeLevels(this.landscape, p.type, p.flipped, p.pose, p.y);
  /** How far down a placed bridge's arch openings reach, and where they're clipped at a hill's face (`archOpenings`; null: all its levels). */
  readonly archFloorsOf = (p: PlacedPiece, levels = this.bridgeLevelsOf(p)): number[] | null =>
    // (One level over an underpass: on a hilltop the ground under it is cut lower, so its levels can read more.)
    levels >= 1 && overUnderpass(this.layout, p) ? [...GIRDER_FLOORS] : archOpenings(this.landscape, p.type, p.flipped, p.pose, p.y, levels);

  /** Placed raised pieces' end piers left out (`openEnds`), worked out once per change of the layout or the land. */
  private readonly openCache = { of: null as Layout | null, on: null as Landscape | null, layout: -1, land: -1, ends: new Map<number, number>() };
  /**
   * Which of a placed bridge's (or ramp's) end piers are left out, standing over lower track, a station or a road
   * (`openEnds`: `OPEN_START | OPEN_END`). Kept per piece till the layout's or the land's revision changes.
   */
  readonly openEndsOf = (p: PlacedPiece, id: number, levels = this.bridgeLevelsOf(p)): number => {
    const c = this.openCache;
    if (c.of !== this.layout || c.on !== this.landscape || c.layout !== this.layout.revision || c.land !== this.landscape.grid.revision) {
      c.of = this.layout;
      c.on = this.landscape;
      c.layout = this.layout.revision;
      c.land = this.landscape.grid.revision;
      c.ends.clear();
    }
    let open = c.ends.get(id);
    if (open === undefined) c.ends.set(id, (open = openEnds(this.layout, p, levels, id, (x, z, below) => roadUnder(this.landscape, x, z, below))));
    return open;
  };

  get world(): World {
    return { layout: this.layout, sim: this.sim, landscape: this.landscape, stations: this.stations, depots: this.depots, economy: this.economy, props: this.props, ruins: this.ruins };
  }

  private allEnds = false;
  /** Building (the Track tab open): every free end of track shows its end board, not just those trains turn back at. */
  showAllEnds(on: boolean): void {
    this.allEnds = on;
    this.trackView.showAllEnds(on);
    this.invalidate();
  }

  /** The free end of track a train's front stands at, marked as one trains turn back at. True if newly marked. */
  private markOpenEnd(trainId: number): boolean {
    const front = this.sim.getTrain(trainId)?.bogies[0];
    const piece = front && this.layout.getPiece(front.pieceId);
    if (!front || !piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    const end = front.reversed ? path?.from : path?.to;
    // A buffer's end, or a train met head on in the middle of a piece: not open track.
    if (end === null || end === undefined) return false;
    const toEnd = front.reversed ? front.s : pathLength(path.geom) - front.s;
    if (toEnd > 60) return false;
    return this.trackView.markTurnedBack(connectorRef(front.pieceId, end));
  }

  /** Goes up whenever the track changes (or a new world is shown), for caches keyed by it (the whistle posts' near track). */
  trackVersion = 0;

  /**
   * Place the small touches again if anything they're placed from changed: the world, the track, the land (a town
   * grew), the towns' levels, the props. Cheap when nothing did (a key of counters).
   */
  private syncTouches(): void {
    const land = this.landscape;
    let built = 0;
    for (const t of land.towns) built += t.buildings.length + (t.upgraded ? 1 << 20 : 0);
    const k = this.touchesKey;
    let same = true;
    const see = (i: number, v: number) => {
      if (k[i] !== v) (k[i] = v), (same = false);
    };
    see(0, this.worldsSeen);
    see(1, this.trackVersion);
    see(2, land.grid.revision);
    see(3, land.towns.length);
    see(4, built);
    see(5, this.touchLevelsVersion);
    see(6, this.props.version);
    if (same) return;
    const key = k.join("|");
    const track = this.landscapeView.trackBuckets;
    const props = [...this.props.all()].map((p) => [p.x, p.z]);
    const blocked = (x: number, z: number) => nearTrack(track, x, z, TOUCH_TRACK_CLEARANCE) || props.some(([px, pz]) => Math.abs(px - x) < 40 && Math.abs(pz - z) < 40);
    if (this.touches.sync(land, key, this.touchLevel, blocked)) this.invalidate();
    this.touches.setMark(land.firstTrain, (x, z) => hillsOf(land.grid).groundAt(x, z));
  }

  /**
   * The first train's marker: the first time an engine runs on this map (a frame where trains moved and one has its
   * lever on), where it is. A map with trains running before markers were made gets none (null).
   */
  private noteFirstTrain(): void {
    const land = this.landscape;
    if (land.firstTrain !== undefined) return;
    const snap = this.snapshot;
    for (let i = 0; i < snap.count; i++) {
      if (snap.levers[i] === 0 || snap.derailed[i]) continue;
      const o = i * 6;
      const g = land.grid;
      const track = this.landscapeView.trackBuckets;
      // (On plain ground if a side has it, else anywhere but on a platform; never on other track.)
      const open = (x: number, z: number) => {
        if (nearTrack(track, x, z, 16) || land.towns.some((t) => inStationFootprint(t.station, x, z, 2))) return 0;
        const i = g.cellAtWorld(x, z);
        return i >= 0 && g.surface[i] === SURF_GRASS && g.feature[i] === FEAT_NONE ? 2 : 1;
      };
      land.firstTrain = firstTrainMark(snap.transforms[o], snap.transforms[o + 2], snap.transforms[o + 3], open);
      this.touches.setMark(land.firstTrain, (x, z) => hillsOf(land.grid).groundAt(x, z));
      this.invalidate();
      return;
    }
  }

  /** Tunnels on or off (learned in Game mode, always in Sandbox): their rules, and the tunnels drawn again. */
  setTunnels(on: boolean): void {
    if (tunnelsOn() === on) return;
    setTunnels(on);
    this.tunnelsView.sync(this.layout, this.landscape);
    this.trackView.setTunnelPieces(this.tunnelsView.found.pieces);
    this.invalidate();
  }

  /**
   * The track's cuts in the ground: ramps and hilltop underpasses cut into the hills (`syncCuttings`), and the felt's
   * holes for the trenches of underpasses and tunnel mouths on the felt (`underpassHoles`). On every layout edit, and
   * whenever a world is put in (a new landscape view starts with no holes: QA 2026-11-22, an underpass felted over
   * after a reload; a tunnel mouth's cutting the same). The felt sheet is cut again only when the holes change.
   */
  private syncGroundCuts(): void {
    syncCuttings(this.landscape, this.layout);
    this.landscapeView.setFeltHoles(underpassHoles(this.layout));
  }

  /** Call after any layout edit. */
  trackChanged(): void {
    this.trackVersion++;
    this.invalidate();
    // Ramps cut into the hills, before anything asks the ground: the track's arches (how far down a bridge reaches),
    // trees.
    this.syncGroundCuts();
    this.tunnelsView.sync(this.layout, this.landscape);
    this.trackView.setTunnelPieces(this.tunnelsView.found.pieces);
    this.trackView.sync();
    this.syncKits();
    const hop = this.landscapeView.syncTrees(this.layout, true);
    if (hop) this.flourishes.add(hop);
    this.economy.prune();
    this.crossingsChanged();
  }

  /** The level crossings as derived from the track and roads (`findCrossings`), before their styles. */
  private crossings: LevelCrossing[] = [];
  /** What the crossings' styles were last worked out from (the props' version, the prop in the hand). */
  private stylesFor = "";
  /** The crossing props drawn as their crossings' styles (not as props: see `styleCrossings`). */
  private linkedProps: ReadonlySet<number> = new Set();
  private linkedVersion = 0;
  /** The props drawn by `propsView`: all but the linked crossing props. Its version: see `shownProps`. */
  private readonly drawnProps = {
    version: 0,
    get: (id: number): Prop | undefined => (this.linkedProps.has(id) ? undefined : this.previewed(this.props.get(id))),
    all: (): Iterable<Prop> => this.unlinkedProps(),
  };
  private drawnFor = "";

  private *unlinkedProps(): Iterable<Prop> {
    for (const p of this.props.all()) if (!this.linkedProps.has(p.id)) yield this.previewed(p)!;
  }

  /**
   * Props drawn somewhere other than where they stand, for a moment (a town's house about to swap places with the one
   * in the hand shows at its new lot: see `previewProp`). Only drawn so: the store, and so saves, keep where it stands.
   */
  private readonly previews = new Map<number, PropPose>();
  private previewVersion = 0;

  private previewed(p: Prop | undefined): Prop | undefined {
    const at = p && this.previews.get(p.id);
    return at ? { ...p, ...at } : p;
  }

  /** Draw prop `id` at `pose` for now (null: where it stands again). */
  previewProp(id: number, pose: PropPose | null): void {
    if (pose) this.previews.set(id, pose);
    else if (!this.previews.delete(id)) return;
    this.previewVersion++;
    this.propsChanged();
  }

  /** The props to draw (see `drawnProps`), its version brought up to date with the store's, the links' and previews'. */
  private shownProps(): PropSource {
    const key = `${this.props.version}|${this.linkedVersion}|${this.previewVersion}`;
    if (key !== this.drawnFor) {
      this.drawnFor = key;
      this.drawnProps.version++;
    }
    return this.drawnProps;
  }

  /** The crossings' road squares, and a version that goes up as they're found again (road vehicles' paths key on it). */
  private readonly crossingSquares = { version: 0, squares: new Set<number>(), has(i: number): boolean { return this.squares.has(i); } };

  /** Road vehicles wait at a crossing while its barriers say it's shut (the same answer they show). */
  private watchRoadVehicles(): void {
    this.economy.roadVehicles.shut = (i) => this.crossingsView.shutAt(i);
    void this.vans?.vehicles;
  }

  /** Track or roads changed (or a new world): the crossings are found again, and styled. */
  private crossingsChanged(): void {
    this.crossings = findCrossings(this.landscape, this.layout);
    const squares = new Set<number>();
    for (const c of this.crossings) for (const i of c.squares) squares.add(i);
    const old = this.crossingSquares.squares;
    if (squares.size !== old.size || [...squares].some((i) => !old.has(i))) {
      this.crossingSquares.squares = squares;
      this.crossingSquares.version++;
    }
    this.styleCrossings(true);
  }

  /**
   * Each crossing's style, from the crossing props on it (`styleCrossings`): worked out again only when the props
   * changed (or `force`: the crossings did). A prop that becomes linked, or stops being, is drawn again (or not).
   */
  private styleCrossings(force = false): void {
    const key = `${this.props.version}|${this.hiddenProp}`;
    if (!force && key === this.stylesFor) return;
    this.stylesFor = key;
    const { crossings, linked } = styleCrossings(this.crossings, this.props.all(), this.hiddenProp);
    this.crossingsView.setCrossings(crossings);
    this.invalidate();
    const same = linked.size === this.linkedProps.size && [...linked].every((id) => this.linkedProps.has(id));
    if (same) return;
    this.linkedProps = linked;
    this.linkedVersion++;
    // (In the constructor, before the props are drawn at all.)
    if (this.propsView) this.propsView.sync(this.shownProps(), this.hiddenProp);
  }

  /**
   * Trees hop aside for a piece held over the mat (null: nothing held, they go back). Without `retarget` this only
   * forgets the held piece, for the layout change that follows a drop to settle the trees.
   */
  previewTrees(held: HeldPiece | null, retarget = true): void {
    if (!retarget) {
      this.landscapeView.forgetHeld();
      return;
    }
    const hop = this.landscapeView.previewTrees(held);
    if (hop) this.flourishes.add(hop);
  }

  /**
   * A clock model's hands, by key (see `ClockView`): the station house's (a map part), or a prop's or kit's (asked for
   * if not loaded yet: its view sets its clocks again once it's in).
   */
  private clockHands(key: string): ClockHands | null | undefined {
    if (key === STATION_CLOCK_HANDS) {
      this.stationHands ??= flatClockHands(this.mats, STATION_CLOCK_PART) ?? undefined;
      return this.stationHands ?? null;
    }
    const hands = this.propLibrary.clockHands(key);
    if (hands === undefined) this.propLibrary.load(key).catch(() => {});
    return hands;
  }

  /** The views with clocks hand them to `clockView` as they change (each a diff: only what changed is touched). */
  private wireClocks(): void {
    const set = (source: string, clocks: Iterable<readonly [number, ClockAt]>) => {
      if (this.clockView.setClocks(source, clocks)) this.invalidate();
    };
    const stations = () => set("stations", [...this.landscapeView.stationClocks].map(([id, matrix]) => [id, { key: STATION_CLOCK_HANDS, matrix }] as const));
    const yards = () => set("yards", this.depotView.yardClocks);
    this.landscapeView.onClocks = stations;
    this.landscapeView.onSigns = () => this.redraw();
    this.depotView.onClocks = yards;
    this.kitView.onClocks = (clocks) => set("kits", clocks);
    stations();
    yards();
  }

  /** The kits' models follow the layout (a diff: only kits added, moved, taken up or put down are touched). */
  syncKits(force = false): void {
    if (this.kitView.sync(this.layout, (id) => this.trackView.isHidden(id), force)) this.invalidate();
    this.syncHaltBoards();
    this.loopShow.sync(this.layout, (id) => this.trackView.isHidden(id));
  }

  /** Halts' name boards follow the layout and their names (a key compared: rebuilt only when one changed). */
  syncHaltBoards(): void {
    // (They cast no shadow: a frame, not the shadows drawn again.)
    if (this.haltBoards.sync(this.layout, (id) => this.trackView.isHidden(id))) this.redraw();
  }

  /** A piece hidden while its stand-in settles hides its kit model too. */
  private watchHidden(): void {
    this.trackView.onHidden = () => this.syncKits();
  }

  /** Re-rail a derailed train near where its lead car came to rest. Returns the new train id or -1. */
  rerail(trainId: number): number {
    const t = this.sim.getTrain(trainId);
    if (!t) return -1;
    return this.sim.rerail(trainId, 150);
  }

  /** Point the camera at the layout from the current viewing direction, fitting it on screen. */
  frameLayout(): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const id of this.layout.pieceIds()) {
      const p = this.layout.getPiece(id)!;
      minX = Math.min(minX, p.pose.x);
      maxX = Math.max(maxX, p.pose.x);
      minZ = Math.min(minZ, p.pose.z);
      maxZ = Math.max(maxZ, p.pose.z);
    }
    // Always include the land.
    const e = this.landscape.grid.extent();
    minX = Math.min(minX, e.x0);
    maxX = Math.max(maxX, e.x1);
    minZ = Math.min(minZ, e.z0);
    maxZ = Math.max(maxZ, e.z1);
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const radius = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    const fov = (this.camera.fov * Math.PI) / 180;
    const fit = radius / Math.tan(fov / 2) / Math.min(1, this.camera.aspect);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.set(cx, 0, cz);
    this.camera.position.set(cx, 0, cz).addScaledVector(dir, Math.min(fit * 0.62, this.controls.maxDistance));
    this.controls.update();
  }

  /**
   * Put the camera straight onto a view (no glide): looking at `target` from `distance`, tilted `phi` from straight
   * down, from the side it's on now.
   */
  lookAt(target: Vector3, distance: number, phi: number, theta: number | null = null): void {
    const dir = this.camera.position.clone().sub(this.controls.target);
    dir.y = 0;
    if (theta !== null) dir.set(Math.sin(theta), 0, Math.cos(theta));
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    this.controls.target.copy(target);
    this.camera.position.set(target.x + dir.x * Math.sin(phi) * distance, target.y + Math.cos(phi) * distance, target.z + dir.z * Math.sin(phi) * distance);
    this.controls.update();
    this.director.constrain();
    this.invalidate();
  }

  /** Follow a car with the camera (or stop following with −1). */
  follow(carId: number): void {
    this.followCarId = carId;
    const at = new Vector3();
    this.director.follow(
      carId === -1
        ? null
        : () => {
            if (this.followCarId !== carId) return null;
            const obj = this.trainView.carObject(carId);
            if (!obj) {
              this.followCarId = -1;
              return null;
            }
            return at.set(obj.position.x, obj.position.y + 20, obj.position.z);
          },
    );
  }

  get following(): number {
    return this.followCarId;
  }

  /** The view may look steeper than `MIN_PITCH` (the map view, which looks nearly straight down). */
  steepAllowed = false;

  /**
   * The canvas box's size the drawing was last sized to (`resize`, on a resize event or a change its ResizeObserver
   * sees): what a frame reads for its size. (Read from the box, `clientWidth` and `clientHeight`, each tick: a forced
   * layout whenever the HUD had written anything since, 30 times a second, paused too.)
   */
  private sizedW = 0;
  private sizedH = 0;

  resize(): void {
    this.invalidate();
    this.sizedW = this.canvas.clientWidth;
    this.sizedH = this.canvas.clientHeight;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.post.setSize(Math.floor(w * pr), Math.floor(h * pr));
  }

  /** The WebGL context is lost (see the constructor): nothing is drawn till it's back. */
  contextLost = false;
  /**
   * Is the drawing gone, even before the browser's `webglcontextlost` event says so? That event comes a moment after
   * the loss, and a frame drawn between compiles shaders on a dead context: Safari then throws ("shaderSource must be
   * an instance of WebGLShader"), and that error, sent as the session's one crash report, hid the loss itself.
   */
  get drawingLost(): boolean {
    return this.contextLost || this.renderer.getContext().isContextLost();
  }
  /**
   * Can the scene come back by itself after a lost context? three uploads geometry and textures again from their
   * arrays: true while those are kept. Set false once the CPU copies are freed after upload (they can't be uploaded
   * again): then a loss goes straight to the card to reload (the railway saved), and a context given back changes that.
   */
  restoreInPlace = true;
  /** Told when the WebGL context is lost, and when it's back. */
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;

  /** Frames drawn since start (for tests and measuring: an idle game should add none). */
  framesDrawn = 0;
  /**
   * Why frames were drawn, and the game's ticks, since start (for measuring: `tools/perf`). Counts only: `ticks` (calls
   * of the loop's frame), and each drawn frame under the first of `invalidate` (a change), `redraw` (one that casts no
   * shadow), `active` (trains, the camera, a flourish, something easing), `ambient` (ambient motion alone) or `tail`
   * (the moment after something stopped); `trains` (frames with trains in view, of any cause), `shadows` (frames that
   * drew the shadow pass: `shadowsMovers` of them only the trains').
   */
  readonly frameWhy = { ticks: 0, invalidate: 0, redraw: 0, active: 0, ambient: 0, tail: 0, trains: 0, shadows: 0, shadowsMovers: 0, shadowsShift: 0, shadowsAdded: 0 };

  /** What's drawn up in the sky, or deep under the ground, over a sliver of the screen (for checks: `skyIntruders`). */
  skyIntruders(): SkyIntruder[] {
    return skyIntruders(this.scene, this.camera);
  }
  /** Those waiting for the scene to be still: how many ticks in a row each still wants, and how many it's seen. */
  private settling: { ticks: number; still: number; done: () => void }[] = [];

  /**
   * Resolves once the scene has been still (nothing drawn) for `ticks` ticks in a row, counted from now: for tests,
   * in place of waiting a fixed time for animations and camera moves to end. (Not while track pieces are still being
   * carved, the land around is still being made ready, or models are still being fetched: each lands with a frame. A
   * slow load's carving outlasted five still ticks, and an idle check after it saw the frames; so did a new game's land
   * around and its props' models on a slow machine: e2e:saves' idle check saw 1 or 2.)
   */
  settled(ticks = 5): Promise<void> {
    // (Counted from the next animation frame: a camera move already asked for on one, as a line's sheet framing its
    // stops after a tap, starts first. Counted at once, a loaded machine's late frame started that glide after the wait
    // was over, and it took the view back from where a test had just moved it: e2e:wonders and e2e:grand on CI.)
    return new Promise((done) => requestAnimationFrame(() => this.settling.push({ ticks, still: 0, done })));
  }

  /** When a frame was last drawn (`performance.now()`), for `settled`. */
  private lastDrewAt = 0;

  /**
   * (Or still for a tick that came `SETTLE_QUIET_MS` or more after the last frame drawn: where frames come slowly (a
   * loaded machine's software rendering, at well under one a second), five still ticks took many seconds after the
   * scene had come to rest, and a test's wait for it ran out.)
   */
  private settleWaiters(drew: boolean): void {
    const now = performance.now();
    if (drew) this.lastDrewAt = now;
    // (Work still to land (carving, the land around, models): looked at only while someone waits: idle, nothing.)
    // (A camera glide still running is motion to come too: a slow machine's frames can be farther apart than the quiet.)
    // (And trains moving out of sight, or by less than a pixel, that draw nothing yet: `trainsShown`. Still means the
    // whole map still, as when any moving car drew.)
    const coming = this.settling.length > 0 && (piecesWanted() || this.aroundPreparing || this.propLibrary.loading > 0 || this.director.busy || this.trainsUnseen || this.trainsOwed);
    const quiet = !drew && !coming && now - this.lastDrewAt >= SETTLE_QUIET_MS;
    this.settling = this.settling.filter((w) => {
      w.still = drew || coming ? 0 : w.still + 1;
      if (w.still < w.ticks && !(quiet && w.still >= 1)) return true;
      w.done();
      return false;
    });
  }

  /**
   * Compile the shaders of things not on the map yet (a held piece's ghost) as the map's lights and surroundings will
   * draw them, without blocking: three's `compileAsync` against this scene. Drawn first otherwise, each new program
   * waits for its compile on the main thread (the first tray drag: 3.6 s at 4× CPU in the perf harness).
   */
  warmShaders(objects: readonly Object3D[]): Promise<void> {
    // (Nothing to compile on a lost context: they're compiled when first drawn, once it's back.)
    if (this.drawingLost) return Promise.resolve();
    const side = new Scene();
    for (const o of objects) side.add(o);
    // Compiled for a render target, as the scene is drawn (into the post-processing's target: linear, no tone
    // mapping); compiled for the screen, they'd be other programs (sRGB, ACES) the frames never use.
    const target = new WebGLRenderTarget(1, 1);
    const was = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    const compiling = this.renderer.compileAsync(side, this.camera, this.scene);
    this.renderer.setRenderTarget(was);
    return compiling.then(
      () => target.dispose(),
      () => target.dispose(),
    );
  }

  /**
   * Crane cars posed for a job, and the pose they were given last (slew, rope, and how far the train they lift is up):
   * a crane's last pose is set back to rest when its job is over.
   */
  private readonly cranesPosed = new Map<number, { slew: number; rope: number; hoist: number; seen: number }>();
  /** This frame's mark for `cranesPosed` (a crane not marked has no job now). */
  private craneMark = 0;

  /**
   * Pose each working crane's turret and rope (`Breakdown.poseOf`). True when one moved where it can be seen: a frame.
   * Nothing while paused (the job holds still), and a crane whose pose didn't change (it's driving out: its train
   * moving draws) or that's out of view or too small to see asks for none.
   */
  private poseCranes(): boolean {
    if (this.paused) return false;
    const b = this.economy.breakdown;
    const mark = ++this.craneMark;
    let moved = false;
    for (const job of b.all()) {
      const o = this.trainView.carObject(job.crane);
      if (!o) continue;
      const p = b.poseOf(job);
      let was = this.cranesPosed.get(job.crane);
      if (!was) this.cranesPosed.set(job.crane, (was = { slew: 0, rope: ROPE_REST, hoist: 0, seen: mark }));
      was.seen = mark;
      if (was.slew === p.slew && was.rope === p.rope && was.hoist === job.hoist) continue;
      was.slew = p.slew;
      was.rope = p.rope;
      was.hoist = job.hoist;
      poseCrane(o, p.slew, p.rope);
      const m = o.matrixWorld.elements;
      // (The crane and the train it lifts, beside it: within its reach, 160 mm.)
      if (this.ambientEye.sees(m[12], m[13], m[14], 120, AMBIENT_MIN_PX.mote, 300)) moved = true;
    }
    for (const [id, was] of this.cranesPosed) {
      if (was.seen === mark) continue;
      const o = this.trainView.carObject(id);
      if (o) poseCrane(o, 0, ROPE_REST);
      this.cranesPosed.delete(id);
      this.invalidate();
    }
    return moved;
  }

  start(): void {
    // Station clocks show the real time: their own timer sets the hands at each minute, a frame drawn if one's in view.
    this.clockView.start(this.camera, () => this.canvas.height, () => this.invalidate());
    this.renderer.setAnimationLoop((time) => {
      if (time - this.lastFrameAt < FRAME_MS - FRAME_SLACK_MS) return;
      this.lastFrameAt = time;
      this.frame();
    });
  }

  /** Signal marks or their aspects changed (the marks' view drew them again): an open signal card follows. */
  onMarksChanged: (() => void) | null = null;

  private frame(): void {
    this.frameWhy.ticks++;
    const elapsed = this.clock.getDelta();
    const dt = Math.min(elapsed * this.e2eSpeed, this.maxFrameDt);
    const t0 = performance.now();
    if (!this.paused) {
      this.accumulator += dt * this.timeScale;
      // (Faster, more steps a frame: the cap grows with the speed.)
      const cap = this.maxSteps * this.timeScale;
      let steps = 0;
      while (this.accumulator >= SIM_DT && steps < cap) {
        this.sim.tick();
        this.economy.tick();
        this.simSeconds += SIM_DT;
        this.accumulator -= SIM_DT;
        steps++;
      }
      if (steps === cap) this.accumulator = 0;
      // (Which way trains cross each joint, for a one-way signal's first facing: a look at each train's axles.)
      if (steps > 0) this.traffic.observe(this.sim, this.layout);
      // At more than 1×, a phone whose sim keeps falling behind goes slower (said by main).
      if (this.timeScale > 1 && this.slowWatch.record(steps === cap, performance.now() - t0)) this.onTooSlow?.();
      else if (this.timeScale === 1) this.slowWatch.reset();
    }
    // A signal changed aspect: its arm moves (nothing else is redrawn).
    // Signal marks: worked out again only when a mark, the track or an aspect changed.
    if (this.marksView.sync()) {
      // (The marks themselves changed (where they stand, their look): drawn, shadows too. Only aspects: their arms and
      // lamps cast no shadow, and are drawn only if one that changed is in view (last frame's camera: a camera move
      // draws anyway).)
      if (this.marksView.changedLayout) this.invalidate();
      else if (this.marksView.changedTops.some(this.markSeen)) this.redraw();
      // (An open signal card says what it shows now: told only on a change.)
      this.onMarksChanged?.();
    }
    if (this.sim.signalsVersion !== this.signalsShown) {
      this.signalsShown = this.sim.signalsVersion;
      // (An aspect changed: only the signal pieces' arms are posed again (the levers and posts stand as the track's last
      // sync put them: every piece was looked at again, a late map's 696 several times a second). A frame, with its
      // shadows (an arm casts one), only for an arm that moved in view or in the sun's shadow box.)
      const moved = this.trackView.syncSignalArms(this.armsMoved);
      if (moved.some(this.armSeen)) this.invalidate();
    }
    // The stations' touches: stepped only on a frame with station events (a halt, someone on or off, a train off) or
    // while something of theirs moves; the big stations' guards and boards set again only when pieces or routes change.
    this.syncStationTouches();
    // (Paused, they wait: a stop begun by sim steps taken while paused, as tests and the e2e take them, is seen after.)
    const stationEvents = this.paused ? NO_EVENTS : this.economy.drainStationEvents();
    if (!this.paused && (stationEvents.length > 0 || this.stationTouches.busy)) {
      for (const e of stationEvents) this.stationTouches.event(e.kind, e.pieceId, e.trainId, e.carId);
      const touched = this.stationTouches.update(dt);
      if (touched === "moving") this.touchesMoving = true;
      else if (touched === "changed") this.invalidate();
      for (const w of this.stationTouches.drainWhistles()) this.onGuardFlag?.(w.x, w.z);
    }
    this.events = this.sim.drainEvents();
    // A train turned back where the track just stops: that end's board shows (a gap is plain to see).
    for (const e of this.events) if (e.kind === "buffer" && this.markOpenEnd(e.trainId)) this.invalidate();
    this.sim.writeSnapshot(this.snapshot);
    this.simMs = performance.now() - t0;
    const tipping = this.trainView.update(this.snapshot, dt);
    // An engine painted (or a save's liveries put back): its model built again, once (drawn from the next frame).
    // (And an engine swapped for another (game/swap-engine.ts): its look's model, the same way.)
    if (this.sim.liveriesVersion !== this.liveriesShown || this.sim.looksVersion !== this.looksShown) {
      this.liveriesShown = this.sim.liveriesVersion;
      this.looksShown = this.sim.looksVersion;
      this.trainView.syncModels();
      this.invalidate();
    }
    // An engine renamed (or a save's names put back): its plates painted again, once.
    if (this.sim.namesVersion !== this.namesShown) {
      this.namesShown = this.sim.namesVersion;
      this.trainView.syncNames();
      this.invalidate();
    }
    let active = this.crossingsView.update(this.snapshot, dt);
    // Ambient motion (an industry's saw and motes, boats, road vehicles) asks for frames only on screen and big enough
    // to see (`AmbientEye`), and alone is drawn at the ambient rate (`AMBIENT_FRAME_MS`). Its view: last frame's camera
    // (a camera move draws anyway, and the next frame looks again).
    this.ambientEye.set(this.camera, this.sizedH);
    let ambient = false;
    // (Of those, what moves with the trains' kind of thing, drawn over the still casters' shadows kept (`ShadowSplit`,
    // `movers`): the trains and their loads, the boats on the rivers, the turbines' rotors, the people at the stations
    // and beside the track.)
    let moversActive = false;
    let moversAmbient = false;
    // Signal arms gliding to a new aspect (about 0.3 s): frames only while they do.
    // (Arms cast no shadow: drawn, the shadow map kept; and only while one gliding is in view.)
    if (this.marksView.animate(dt, this.markSeen)) this.redraw();
    // The player's boats: placed by game time since the fleet's last tick (still while paused). Before the depots: the
    // made goods on their decks are drawn with the depots' loads, where the barges are this frame.
    if (this.riverBoats.update(this.fleet, this.economy.boats, Math.min(2, Math.max(0, this.simSeconds - this.fleet.tickedAt)), this.camera, this.ambientEye, this.layout.piecesVersion, this.landscape.grid.revision)) moversAmbient = true;
    // Depots' cranes and saws move by the game's time (paused, they hold still), and ask for frames only in view.
    const trainsMoved = this.trainsChanged();
    const depots = this.depotView.update(this.economy, this.snapshot.ids, this.snapshot.count, (id) => this.trainView.carObject(id), this.simSeconds, this.paused, trainsMoved || tipping || this.trainView.hoisted, this.ambientEye);
    if (depots === "moving") {
      if (this.depotView.ambientOnly) ambient = true;
      else active = true;
    }
    else if (depots === "changed") this.invalidate();
    // Breakdown cranes at work: their turrets slew and ropes pay out (frames while one works; a crane's last pose set
    // back to rest once it's done).
    if (this.economy.breakdown.busy || this.cranesPosed.size > 0) {
      if (this.poseCranes()) active = true;
    }
    // (Trains moving only out of sight and out of the sun's shadow box, or by less than a drawn pixel, draw nothing
    // yet: `trainsShown`.)
    // (Trains alone moving: their shadows are drawn over the still casters' kept (`ShadowSplit`), not the whole map's.)
    const trainsShown = this.trainsShown;
    if (tipping || this.flourishes.casting > 0) active = true;
    if (this.touchesMoving) moversActive = true;
    // Flourishes that move nothing casting a shadow (draw's ghosts catching up with the line): drawn every frame, as
    // the rest, but the shadow map isn't drawn again for them.
    const shownOnly = this.flourishes.count > 0;
    this.touchesMoving = false;
    // Small touches: placed again only when what they stand beside changed (a few comparisons a frame); the children
    // look for trains only on frames where trains moved, or while one waves.
    this.syncTouches();
    if (trainsMoved) this.noteFirstTrain();
    if ((trainsMoved || this.touches.waving) && this.touches.update(this.snapshot, dt, this.camera)) moversActive = true;
    // Kits' moving parts (doors, cranes, spouts, a turntable's deck, a signal's arm or lamps): looked at only on frames
    // where trains moved, one halted, a switch was thrown (a deck turns), a signal changed aspect or a ride moved on
    // (a lift's platform: only as the sim ticks, so never while paused), or while one is
    // still moving. Idle, this is a few comparisons.
    if (
      this.kitView.hasMovers &&
      (trainsMoved || this.kitView.animating || this.economy.halts !== this.haltsSeen || this.layout.switchesVersion !== this.switchesSeen || this.sim.signalsVersion !== this.kitSignalsSeen || this.sim.ridesVersion !== this.kitRidesSeen)
    ) {
      this.haltsSeen = this.economy.halts;
      this.switchesSeen = this.layout.switchesVersion;
      this.kitSignalsSeen = this.sim.signalsVersion;
      this.kitRidesSeen = this.sim.ridesVersion;
      const kits = this.kitView.update(this.kitTriggered, dt, this.paused, this.camera);
      if (kits === "moving") active = true;
      else if (kits === "changed") this.invalidate();
    }
    // A loop-the-loop's show follows its engine across: looked at only on frames where trains moved, or while it's
    // busy (a show on: still while its train stands or the game is paused, out of view unseen and undrawn; or one
    // called off, easing its engine back for a moment).
    if ((this.loopShow.count > 0 && trainsMoved) || this.loopShow.busy) {
      const show = this.loopShow.update(this.snapshot, this.trainView, this.camera, dt);
      if (show === "moving") active = true;
      else if (show === "changed") this.invalidate();
    }
    // Boats sailing in view (one out of view moves on unseen, drawing nothing).
    if (this.boats.update(this.camera, this.ambientEye)) ambient = true;
    // Planes flying in view (by their airports' clocks; still while paused).
    const planes = this.planeSource;
    if (planes && this.planesView.update(planes.airports(), planes.phase, planes.place, this.ambientEye, this.paused)) ambient = true;
    // Airships touring in view (by their masts' clocks; still while paused).
    const ships = this.shipSource;
    if (ships && this.airshipView.update(ships.masts(), ships.phase, ships.radius, ships.height, this.ambientEye, this.paused)) ambient = true;
    const sinceTick = Math.min(2, Math.max(0, this.simSeconds - this.fleet.tickedAt));
    // The train ferries, at their slips or out at sea (nothing to do with no slip on the map: a look at the depots).
    if (this.ferriesView.update(this.ferries, this.economy, this.layout, this.sim, sinceTick, this.camera, this.ambientEye)) ambient = true;
    // The yards: a hull on the ways (placed when its stage changes), a launch sliding into the water (a short flourish),
    // and a launched cargo ship sailing off out to sea (ambient: in view and big enough to see).
    const yards = this.yardsView.update(this as unknown as Waters, this.layout.piecesVersion, this.ambientEye, this.simSeconds);
    if (yards === "sliding") active = true;
    else if (yards === "sailing") ambient = true;
    // Wind turbines' rotors: turning only in view and near enough to see, never while paused.
    if (this.turbinesView.update(dt, this.paused, this.ambientEye)) moversAmbient = true;
    // Things casting shadows have moved (the camera alone doesn't change the shadow map): still ones (anything but the
    // trains and the goods they carry), or the trains.
    const stillsMoved = active || ambient || this.shadowsMoving;
    const shadowsMoved = stillsMoved || trainsShown || moversActive || moversAmbient || this.moversMoving;
    // (What was skipped for an ambient frame (below) and owed now: a still caster's, or only a mover's.)
    const stillAmbient = ambient;
    if (trainsShown || moversActive) active = true;
    if (moversAmbient) ambient = true;
    this.shadowsMoving = false;
    this.moversMoving = false;
    // Road vehicles moving in view: drawn, but they cast no shadows (their blob is baked), so no shadow pass for them.
    if (this.roadVehiclesView.update(this.economy.roadVehicles, this.camera, this.ambientEye)) ambient = true;
    // The land around being made (`prepareAround`): a slice of it, before this frame is drawn.
    this.aroundSlice?.();
    this.paintLinePegs();
    this.onFrame?.(dt);
    this.flourishes.update(dt);
    // A finger fling glides on between touches (a director glide or zoom takes over from it).
    if (this.director.busy) this.touchCamera.gestures.stop();
    else if (!this.touchCamera.touching) this.touchCamera.gestures.glide(dt);
    this.keyPan(dt);
    this.director.update(dt, this.sizedW, this.sizedH, elapsed);
    // The pitch cap, but not for the map view or a glide (to the map's view, or back from it): the controls would clamp
    // them every update.
    this.controls.minPolarAngle = this.steepAllowed || this.director.busy ? 0 : MIN_PITCH;
    this.holdFarView();
    this.controls.update(dt);
    // After the controls' own pan, so the view never renders past the mat's edge.
    this.director.constrain();
    const t = this.controls.target;
    const dist = this.camera.position.distanceTo(t);
    // Far out, materials drop detail too small to see (with a margin, so hovering at the edge doesn't flip-flop).
    const far = dist > (this.farDetail ? FAR_DETAIL - 200 : FAR_DETAIL);
    if (far !== this.farDetail) {
      this.farDetail = far;
      this.mats.setFar(far);
      this.dirty = true;
    }
    const hemHidden = dist > (this.hemHidden ? HEM_FAR - 300 : HEM_FAR);
    if (hemHidden !== this.hemHidden) {
      this.hemHidden = hemHidden;
      this.mats.hemFelt.visible = this.mats.stitch.visible = !hemHidden;
      this.dirty = true;
    }
    // The switches' chevrons are drawn bigger further out (a step in the zoom places them afresh, nothing else).
    if (this.trackView.setArrowScale(arrowScaleFor(dist, this.trackView.arrowScaleNow))) this.dirty = true;
    const near = nearPlaneFor(dist);
    if (Math.abs(near - this.camera.near) > 0.5) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    const moved = this.cameraMoved();
    if (moved) this.onCameraMoved?.();
    if (moved || this.woken) {
      active = true;
      // A boat moved unseen: its shadow may still be drawn where it was, now coming into view.
      if (this.boats.shadowsStale || this.riverBoats.shadowsStale || this.ferriesView.shadowsStale || this.yardsView.shadowsStale) {
        this.boats.shadowsStale = false;
        this.riverBoats.shadowsStale = false;
        this.ferriesView.shadowsStale = false;
        this.yardsView.shadowsStale = false;
        this.shadowsMoving = true;
        this.invalidate();
      }
    }
    this.woken = false;
    // Draw only while something on screen is changing (and a moment after, for anything easing to rest): a still
    // scene stays on screen without being drawn again, so an idle game costs next to nothing.
    const now = this.clock.elapsedTime;
    // Something easing or moving keeps drawing for a moment after; a one-off change (invalidate) draws one frame.
    if (active || ambient || shownOnly) this.lastActive = now;
    // Only ambient motion moving (no train, camera move or change): every other tick (`AMBIENT_FRAME_MS`). What it
    // moves is posed by the clock, so the next frame drawn shows it where it is then.
    if (ambient && !active && !shownOnly && !this.dirty && !this.redrawn && (now - this.lastDrawnAt) * 1000 < AMBIENT_FRAME_MS - FRAME_SLACK_MS) {
      this.drewLastTick = false;
      // (Its shadows are drawn on the next frame drawn: the still casters' again, or only the movers'.)
      if (stillAmbient) this.shadowsMoving = true;
      if (moversAmbient) this.moversMoving = true;
      return;
    }
    // (No drawing while the context is lost: the frame stays wanted, for when it's back.)
    if (this.drawingLost) return;
    const once = this.dirty;
    // (A change that casts no shadow, `redraw`: drawn, the shadow map kept.)
    const shown = this.redrawn;
    this.dirty = false;
    this.redrawn = false;
    if (!once && !shown && now - this.lastActive > IDLE_TAIL) {
      this.drewLastTick = false;
      if (this.settling.length > 0) this.settleWaiters(false);
      return;
    }
    this.lastDrawnAt = now;
    if (this.settling.length > 0) this.settleWaiters(true);
    // The shadow camera follows the view: fitted afresh on a zoom (`refit`: every caster drawn again), moved across the
    // light by whole texels on a pan (`shifted`: the still casters' depth kept moves with it, and only the strips it
    // uncovers are drawn: `ShadowPass`).
    const follow = this.stage.followShadow(t.x, t.z, shadowRadiusForView(this.camera, t));
    const refit = follow === "refit";
    // Only the parts of the world in view are drawn; parts coming into view bring their shadows (drawn over the still
    // casters' depth kept: `ShadowSplit.added`). Parts leaving it take nothing: their shadows, out of view, stay.
    this.camera.updateMatrixWorld();
    const reach = viewReach(dist);
    setHazeReach(this.scene.fog as Fog, reach);
    const detail = detailReach(dist);
    const added = this.stage.shadowSplit.added;
    const addedBefore = added.length;
    this.landscapeView.cull(this.camera, reach, detail, added);
    cullTiles([this.depotView.group, this.ruinsView.group, this.touches.group], this.camera, reach, detail, false, added);
    const culled = added.length > addedBefore;
    // Track too small to see its carving is drawn in its far version (a tenth of the triangles). (Not the shadows':
    // they're cast by plain blocks either way.)
    const pixelsHigh = this.sizedH * Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.trackView.setDetail(this.camera.position, pixelsHigh / (2 * Math.tan((this.camera.fov * Math.PI) / 360)));
    // (Far tiles' track still to be merged, a frame's share at a time: another frame, till they are.)
    if (this.trackView.detailPending) this.redraw();
    if (shadowsMoved || once || follow !== "kept" || culled || this.carvedUnseen) this.renderer.shadowMap.needsUpdate = true;
    // (Only the trains moved, the view panned, or parts came into view: the still casters' depth kept from the last
    // pass, moved with the shadow camera and with what's new drawn over it, the trains over that.)
    this.stage.shadowSplit.mode = stillsMoved || once || refit || this.carvedUnseen ? "all" : "movers";
    this.carvedUnseen = false;
    // The very first frame draws no shadows (it's behind the loading screen), and the next one does: three draws the
    // shadow pass before it sets the frame's lights up, so on a scene's first frame its depth shaders were compiled for
    // no lights, and on the second all compiled again for the sun (7 programs twice, on the Sandbox perf map).
    if (this.framesDrawn === 0) {
      this.renderer.shadowMap.needsUpdate = false;
      this.dirty = true;
    }
    // Far off, static meshes and props are drawn in their far versions (the same within half a millimetre, in a
    // fraction of the triangles), where a millimetre is under half a pixel: made once the camera's moved out there. Their shadows are drawn from whichever is
    // drawn when they're next drawn (a camera move alone doesn't redraw them).
    const pxScale = (this.sizedH * Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio)) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    updateFarDetail(this.camera.position, pxScale, moved);
    this.propsView.setDetail(this.camera.position, pxScale, moved);
    this.secretsView.setDetail(this.camera.position, pxScale, moved);
    this.kitView.setDetail(this.camera.position, pxScale, moved);
    // Yards' goods: only those in view, and those the sun's shadow camera sees when its shadow map is drawn this frame
    // (else the map drawn before stands, drawn from what its camera saw then).
    let shadowCamera = null;
    const shadowPlan = this.stage.shadowSplit.plan();
    if (this.renderer.shadowMap.needsUpdate) {
      const sun = this.stage.sun;
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      sun.shadow.updateMatrices(sun);
      shadowCamera = sun.shadow.camera;
    }
    this.depotView.cullUnits(this.camera, shadowCamera, pxScale);
    this.stage.update(this.camera);
    pulseBeacons(this.mats, now);
    this.post.setFocus(dist);
    this.post.render(now);
    this.framesDrawn++;
    {
      const why = this.frameWhy;
      if (once) why.invalidate++;
      else if (shown) why.redraw++;
      else if (active) why.active++;
      else if (ambient) why.ambient++;
      else why.tail++;
      if (trainsShown) why.trains++;
      if (shadowCamera) {
        why.shadows++;
        // (Those that didn't draw every caster: `ShadowPass`. As planned when the frame began: the perf tools' no-draw
        // runs skip the pass itself.)
        const pass = shadowPlan;
        if (pass !== "all") why.shadowsMovers++;
        if (pass === "shift") why.shadowsShift++;
        else if (pass === "added") why.shadowsAdded++;
      }
    }
    this.trainsDrawn();
    // A picture of this frame wanted (a debug report): taken now, while the drawing buffer still holds it.
    if (this.grabs.length > 0) {
      const takes = this.grabs.splice(0);
      for (const take of takes) take(this.canvas);
    }
    // Too slow at this resolution: step down (the next frame draws at the new size).
    const ratio = this.resolution.frameDrawn(this.lastFrameAt, this.drewLastTick);
    this.drewLastTick = true;
    if (ratio !== null) {
      this.renderer.setPixelRatio(ratio);
      this.resize();
    }
  }

  /** Give the drawing resolution a rest from judging frame times for a while (see `ResolutionGovernor.rest`). */
  settleResolution(ms = 3000): void {
    this.resolution.rest(performance.now() + ms);
  }

  /** Pictures of the next frame drawn, wanted (each copies it out as it's drawn). */
  private readonly grabs: ((canvas: HTMLCanvasElement) => void)[] = [];

  /**
   * A small copy of the next frame drawn, fitted in `w`×`h` (a game's picture in Your games), copied as it's drawn.
   * `draw`: draw one now for it; else it waits for the next frame drawn anyway (none while nothing moves: it costs
   * nothing till then). One waiting at a time: a second ask while one waits gets null.
   */
  grabSmall(w: number, h: number, draw: boolean): Promise<HTMLCanvasElement | null> {
    if (this.smallWaiting) return Promise.resolve(null);
    this.smallWaiting = true;
    return new Promise((resolve) => {
      this.grabs.push((canvas) => {
        this.smallWaiting = false;
        const k = Math.min(w / canvas.width, h / canvas.height, 1);
        const copy = document.createElement("canvas");
        copy.width = Math.max(1, Math.round(canvas.width * k));
        copy.height = Math.max(1, Math.round(canvas.height * k));
        const g = copy.getContext("2d");
        if (!g) return resolve(null);
        g.drawImage(canvas, 0, 0, copy.width, copy.height);
        resolve(copy);
      });
      if (draw) this.redraw();
    });
  }
  private smallWaiting = false;

  /** A picture of the next frame drawn (it's drawn at once), as a WebP or PNG. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => {
      this.grabs.push((canvas) => {
        // Copied out synchronously: the drawing buffer is cleared once this task ends.
        const copy = document.createElement("canvas");
        copy.width = canvas.width;
        copy.height = canvas.height;
        copy.getContext("2d")?.drawImage(canvas, 0, 0);
        copy.toBlob((b) => resolve(b), "image/webp", 0.85);
      });
      this.invalidate();
    });
  }

  /** Pan keys held now (forward, back, left, right), and the pan's current velocity (world mm/s). */
  private readonly panKeys = new Set<PanKey>();
  private turnVelocity = 0;
  private tiltVelocity = 0;
  /** Are R and F wanted for something else just now (a selected or held piece)? Set by the app. */
  keysTaken: () => boolean = () => false;
  private readonly panVelocity = new Vector3();
  private readonly panDir = new Vector3();
  private readonly panSide = new Vector3();

  /** Move the view along the ground with the pan keys: easing up to speed and back to rest, faster zoomed out. */
  private keyPan(dt: number): void {
    this.keyTurn(dt);
    this.keyTilt(dt);
    const k = this.panKeys;
    const forward = (k.has("f") ? 1 : 0) - (k.has("b") ? 1 : 0);
    const side = (k.has("r") ? 1 : 0) - (k.has("l") ? 1 : 0);
    if (forward === 0 && side === 0 && this.panVelocity.lengthSq() < 1) {
      this.panVelocity.set(0, 0, 0);
      return;
    }
    if (forward !== 0 || side !== 0) this.director.cancel();
    // Forward is the way the camera looks, flattened onto the ground.
    this.camera.getWorldDirection(this.panDir);
    this.panDir.y = 0;
    if (this.panDir.lengthSq() < 1e-6) this.panDir.set(0, 0, -1);
    this.panDir.normalize();
    this.panSide.set(-this.panDir.z, 0, this.panDir.x);
    const speed = KEY_PAN_SPEED * this.camera.position.distanceTo(this.controls.target) * (k.has("fast") ? 2.5 : 1);
    const goalX = (this.panDir.x * forward + this.panSide.x * side) * speed;
    const goalZ = (this.panDir.z * forward + this.panSide.z * side) * speed;
    const ease = 1 - Math.exp(-dt / KEY_PAN_EASE);
    this.panVelocity.x += (goalX - this.panVelocity.x) * ease;
    this.panVelocity.z += (goalZ - this.panVelocity.z) * ease;
    const dx = this.panVelocity.x * dt;
    const dz = this.panVelocity.z * dt;
    this.controls.target.x += dx;
    this.controls.target.z += dz;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
  }

  /** Turn the view round the point it looks at with Q and E, easing up to speed and back to rest. */
  private keyTurn(dt: number): void {
    const k = this.panKeys;
    const turn = (k.has("cw") ? 1 : 0) - (k.has("ccw") ? 1 : 0);
    if (turn === 0 && Math.abs(this.turnVelocity) < 1e-3) {
      this.turnVelocity = 0;
      return;
    }
    if (turn !== 0) this.director.cancel();
    const goal = turn * KEY_TURN_SPEED * (k.has("fast") ? 2 : 1);
    this.turnVelocity += (goal - this.turnVelocity) * (1 - Math.exp(-dt / KEY_PAN_EASE));
    const a = this.turnVelocity * dt;
    const t = this.controls.target;
    const dx = this.camera.position.x - t.x;
    const dz = this.camera.position.z - t.z;
    const c = Math.cos(a);
    const s = Math.sin(a);
    this.camera.position.x = t.x + dx * c + dz * s;
    this.camera.position.z = t.z - dx * s + dz * c;
    this.camera.lookAt(t);
  }

  /** Tilt the view with R (toward looking straight down) and F (toward the horizon), within the camera's limits. */
  private keyTilt(dt: number): void {
    const k = this.panKeys;
    const tilt = (k.has("down") ? 1 : 0) - (k.has("up") ? 1 : 0);
    if (tilt === 0 && Math.abs(this.tiltVelocity) < 1e-3) {
      this.tiltVelocity = 0;
      return;
    }
    if (tilt !== 0) this.director.cancel();
    const goal = tilt * KEY_TILT_SPEED * (k.has("fast") ? 2 : 1);
    this.tiltVelocity += (goal - this.tiltVelocity) * (1 - Math.exp(-dt / KEY_PAN_EASE));
    const t = this.controls.target;
    this.tiltOffset.subVectors(this.camera.position, t);
    this.tiltSph.setFromVector3(this.tiltOffset);
    this.tiltSph.phi = Math.min(this.controls.maxPolarAngle, Math.max(KEY_TILT_MIN, this.controls.minPolarAngle, this.tiltSph.phi + this.tiltVelocity * dt));
    this.tiltOffset.setFromSpherical(this.tiltSph);
    this.camera.position.copy(t).add(this.tiltOffset);
    this.camera.lookAt(t);
  }
  private readonly tiltOffset = new Vector3();
  private readonly tiltSph = new Spherical();

  /** Something changed that the frame loop can't see (track, scenery, a selection, a resize): draw it (once). */
  /**
   * Squares' heights changed in these plots (land editing): redraw them, and re-fit cuttings and trees. With `roads`,
   * road pieces changed too (a growing town's new streets): their tiles are drawn again as well.
   */
  editLand(slots: readonly number[], roads = false): void {
    for (const s of slots) this.landscape.grid.touch(s);
    this.landscapeView.landEdited(slots);
    if (roads) {
      this.landscapeView.roadsEdited(false);
      this.crossingsChanged();
      this.trackView.syncSwitches();
    }
    this.trackChanged();
    this.invalidate();
  }

  /** A catalogue model's footprint, once its model has loaded (for keeping things clear of placed models). */
  footprintOf(asset: string): Footprint | undefined {
    return this.propLibrary.footprint(asset);
  }

  /** The pieces outlined now (read afresh: a flash may outlive a pick). */
  private litPieces(): readonly number[] {
    return this.trackView.highlightedIds;
  }

  /** The blocker flash running now (see `flashBlocker`), to end it early when another starts. */
  private blockerFlash: { end(): void } | null = null;

  /**
   * Show who's in a train's way: its train (a car of it; −1 for none) pulses in a coral rim, and the points it's waited
   * for at (−1: none) are outlined, for `FLASH_S`. A flourish: frames come only while it runs, and it ends by itself
   * (then one frame takes it off: 0 idle frames after).
   */
  flashBlocker(carId: number, pointsId: number): void {
    this.blockerFlash?.end();
    let t = 0;
    let over = false;
    const points = pointsId >= 0 ? [pointsId] : [];
    // (The points outlined only if nothing else is: a piece the player has picked keeps its look.)
    const outline = points.length > 0 && this.trackView.highlightedIds.length === 0;
    if (outline) this.trackView.setHighlights(points, "blocked", false);
    const end = () => {
      if (over) return;
      over = true;
      this.trainView.setFlash(-1, 0);
      const lit = this.litPieces();
      if (outline && lit.length === 1 && lit[0] === pointsId) this.trackView.setHighlights([]);
      if (this.blockerFlash === f) this.blockerFlash = null;
      this.invalidate();
    };
    const f = { end };
    this.blockerFlash = f;
    this.trainView.setFlash(carId, 1);
    this.flourishes.add({
      update: (dt) => {
        if (over) return false;
        t += dt;
        // (Three soft pulses, easing out at the end.)
        const k = Math.min(1, t / FLASH_S);
        this.trainView.setFlash(carId, (0.55 + 0.45 * Math.cos(t * Math.PI * 2 * FLASH_PULSES / FLASH_S)) * (1 - k * k * k));
        return t < FLASH_S;
      },
      dispose: end,
    });
    this.invalidate();
  }

  private touchesMoving = false;

  /**
   * The big stations' guards and departure boards: put on (or taken off) as those pieces come, go or move, and their
   * boards' rows worked out again when a routed train's next stop changes. Idle, two comparisons.
   */
  private syncStationTouches(): void {
    const pieces = this.layout.revision;
    const next = this.economy.nextVersion;
    if (pieces === this.touchesPieces && next === this.touchesNext) return;
    if (pieces !== this.touchesPieces) {
      const bigs = [];
      for (const id of this.layout.pieceIds()) {
        const p = this.layout.getPiece(id)!;
        if (BIG_STATIONS.has(p.type)) bigs.push({ id, type: p.type, flipped: p.flipped, pose: p.pose, y: p.y });
      }
      if (this.stationTouches.syncBigs(bigs)) this.invalidate();
    }
    this.touchesPieces = pieces;
    this.touchesNext = next;
    const ids = this.stationTouches.bigPieces();
    if (ids.length === 0) return;
    let names: Map<number, string> | null = null;
    for (const id of ids) {
      const d = this.economy.depotAtPiece(id);
      if (d) names ??= new Map(routeStops(this.world).map((s) => [s.depotId, s.name]));
      const rows = d ? departures(this.economy, d.id, (to) => names!.get(to) ?? "?") : [];
      if (this.stationTouches.setBoard(id, rows)) this.invalidate();
    }
  }

  /** How many people wait on a town's platform (Game mode's passengers; null: its usual few). Cheap when unchanged. */
  setWaiting(townId: number, count: number | null): void {
    if (this.landscapeView.setWaiting(townId, count)) this.invalidate();
  }

  /**
   * The line pegs on the towns' name boards (spec 2026-12-10-station-line-pegs.md), painted again only when the lines
   * changed (`Economy.linesVersion`), a town's station did, or the signs were made again (a new map or a load): a few
   * numbers compared a frame, nothing else. A new picture casts no new shadow: `redraw()`, not `invalidate()`.
   */
  private paintLinePegs(): void {
    const f = this.pegsFrom;
    const version = this.economy.linesVersion;
    if (f.version === version && f.economy === this.economy && f.view === this.landscapeView && f.stations === this.stations.size) return;
    this.pegsFrom = { version, economy: this.economy, view: this.landscapeView, stations: this.stations.size };
    const calls = callsAt(this.economy);
    let painted = false;
    for (const t of this.landscape.towns) {
      const piece = this.stations.get(t.id);
      const depot = piece === undefined ? undefined : this.economy.depotAtPiece(piece);
      const colours = depot ? calls.get(depot.id) : undefined;
      if (this.landscapeView.setSignPegs(t.id, colours ? pegRow(colours.map((l) => l.colour), BOARD_PEGS) : null)) painted = true;
    }
    if (painted) this.redraw();
  }

  /** What a town's sign shows beside its name (Game mode: what it wants; see `SignBadge`). */
  setSignBadge(townId: number, badge: SignBadge | null): void {
    // (A new picture on the board: it casts no new shadow.)
    if (this.landscapeView.setSignBadge(townId, badge)) this.redraw();
  }

  /**
   * Road pieces changed in these plots: redraw the roads (only the tiles whose squares changed rebuild), the trees if
   * any were cleared or brought back, and the level crossings.
   */
  roadsEdited(slots: readonly number[], trees: boolean): void {
    for (const s of slots) this.landscape.grid.touch(s);
    this.landscapeView.roadsEdited(trees);
    this.crossingsChanged();
    // Switch levers stand clear of the roads.
    this.trackView.syncSwitches();
    this.invalidate();
  }

  /**
   * The ground trees keep off beside the track: grand projects' plots (Game mode, set by main: spec
   * 2026-11-22-grand-placement.md). Read with every props change; the trees move only when a plot did.
   */
  siteAreas: (() => readonly KeepOff[]) | null = null;

  /** Trees step aside from the plots (`siteAreas`) as they stand now, hopping there. */
  syncSiteTrees(): void {
    const hop = this.landscapeView.setTreeAreas(this.siteAreas?.() ?? []);
    if (hop) this.flourishes.add(hop);
  }

  /** Props were added, moved or removed (or one is being held: `hidden`, −1 for none): redraw them. */
  propsChanged(hidden = this.hiddenProp): void {
    this.hiddenProp = hidden;
    this.syncSiteTrees();
    this.clockView.sync(this.props, hidden);
    this.turbinesView.sync(this.props, hidden);
    // Crossing props style the crossings they're on (one in the hand doesn't, for now).
    this.styleCrossings();
    if (this.propsView.sync(this.shownProps(), hidden)) this.invalidate();
  }

  /** This frame's view, for what's seen (and so heard: `hear`). */
  get eye(): AmbientEye {
    return this.ambientEye;
  }

  /** The level crossings on the map now, as found from track and roads (for placing a crossing prop on one). */
  get levelCrossings(): readonly LevelCrossing[] {
    return this.crossings;
  }

  /** The sim's signal aspects last drawn (see `Sim.signalsVersion`). */
  private signalsShown = -1;
  private namesShown = -1;
  private liveriesShown = 0;
  private looksShown = 0;

  /** The sim's mark aspects, for the marks' view (the sim is replaced on a new world: read through `this`). */
  private markAspects(): { markClear(id: number): boolean; readonly signalsVersion: number } {
    const game = this;
    return {
      // (Each shows the answer for the train coming to it: red for one held there, routing redesign §4.4.)
      markClear: (id) => game.sim.markClear(id),
      get signalsVersion() {
        return game.sim.signalsVersion;
      },
    };
  }

  /** Is this spot on a road or lane (switch levers stand clear of them)? */
  private readonly onRoad = (x: number, z: number): boolean => {
    const g = this.landscape.grid;
    const i = g.cellAtWorld(x, z);
    return i !== -1 && (g.surface[i] === SURF_LANE || g.road[i] !== 0);
  };

  /**
   * A train's route sets switches as it goes: show their levers where they now point. One in view swings over (with its
   * chevrons sliding across), as if thrown by hand, so a switch never changes with nothing showing it; one out of view
   * is just set.
   */
  private watchSwitches(): void {
    this.economy.router.onSwitch = (pieceId) => {
      const seen = this.inView(pieceId);
      this.switchesChanged((id) => id === pieceId && seen);
      if (seen) this.onThrownInView?.(pieceId);
    };
  }

  /** A routed train threw a switch in view (its lever swung over): for its soft clunk, and the hint how to pin one. */
  onThrownInView: ((pieceId: number) => void) | null = null;

  /**
   * Switches were thrown or pinned: their levers, chevrons and pegs are redrawn (nothing else is rebuilt). Those `swing`
   * says swing over, a flourish (drawn till it settles, then the frames stop).
   */
  switchesChanged(swing?: (pieceId: number) => boolean): void {
    const f = this.trackView.syncSwitches(swing);
    if (f) this.flourishes.add(f);
    this.invalidate();
  }

  private readonly viewFrustum = new Frustum();
  private readonly viewMatrix = new Matrix4();
  private readonly viewSphere = new Sphere();

  /** Is this piece in the camera's view (as last drawn)? */
  private inView(pieceId: number): boolean {
    const p = this.layout.getPiece(pieceId);
    if (!p) return false;
    const c = this.camera;
    this.viewFrustum.setFromProjectionMatrix(this.viewMatrix.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
    this.viewSphere.center.set(p.pose.x, p.y, p.pose.z);
    this.viewSphere.radius = 120;
    return this.viewFrustum.intersectsSphere(this.viewSphere);
  }

    invalidate(): void {
    this.dirty = true;
  }

  /**
   * Draw a frame for a change that casts no shadow and moves nothing that does (draw's ghosts, a highlight, a trail):
   * as `invalidate`, but the shadow map isn't drawn again for it. (On a phone the shadow pass is a second draw of
   * everything in the sun's view: for a ghost that moves on every drag frame, that's most of the frame.)
   */
  redraw(): void {
    this.redrawn = true;
  }

  /** Something casting a shadow moved this frame that the frame loop can't see (a held piece): redraw shadows. */
  moveShadows(): void {
    this.shadowsMoving = true;
  }

  private dirty = true;
  /** A frame wanted for a change that casts no shadow (see `redraw`). */
  private redrawn = false;
  /** Input arrived: keep drawing for a moment, for whatever it set easing (a held piece, a selection). */
  private woken = false;
  private lastActive = 0;
  /** When the last frame was drawn (the game clock, s), for the ambient rate. */
  private lastDrawnAt = -1;
  /** This frame's view, for ambient motion (see `AmbientEye`). */
  private readonly ambientEye = new AmbientEye();
  private lastFrameAt = -Infinity;
  /** Was a frame drawn on the last tick of the loop (so the time since is a frame's)? */
  private drewLastTick = false;
  /** Picks the drawing resolution (see `resolution.ts`). */
  private readonly resolution: ResolutionGovernor;
  private shadowsMoving = false;
  /** Only movers (`ShadowSplit.movers`) moved for an ambient frame skipped: their shadows drawn on the next one drawn. */
  private moversMoving = false;
  /** Pieces out of view took their carved geometry: the shadow map is drawn again with the next frame drawn. */
  private carvedUnseen = false;
  private readonly lastCamera = new Float64Array(12);

  /**
   * Has the camera moved, turned or zoomed since the last frame? Compares the camera's own settings, not its matrices
   * (rendering may adjust those for a frame). Damped controls creep ever closer to rest without arriving: changes too
   * small to see don't count, and the reference only moves on when a change counts, so a slow creep still adds up.
   */
  private cameraMoved(): boolean {
    const c = this.camera;
    const now = [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w, c.fov, c.aspect, c.near, c.far, c.zoom];
    const last = this.lastCamera;
    let moved = false;
    for (let i = 0; i < now.length; i++) if (Math.abs(last[i] - now[i]) > (i < 3 ? 0.01 : 1e-6 * Math.max(1, Math.abs(now[i])))) moved = true;
    if (moved) for (let i = 0; i < now.length; i++) last[i] = now[i];
    return moved;
  }

  private lastTrains = new Float32Array(0);
  private lastTrainCount = -1;

  /** Has any car moved, a lever changed or a train come off since the last frame? */
  /** `Economy.halts` as last seen (a train halting at a kit starts its moving parts). */
  private haltsSeen = 0;
  /** `Layout.switchesVersion` as last seen (a switch thrown turns a turntable's deck: `moves: "state"`). */
  private switchesSeen = 0;
  /** `Sim.signalsVersion` as last seen by the kits (a signal skin's parts show its aspect: `KitStateMotion.source`). */
  private kitSignalsSeen = -1;
  /** `Sim.ridesVersion` as last seen by the kits (a lift's platform moves only as the sim ticks its ride). */
  private kitRidesSeen = -1;

  /**
   * Does a kit's trigger for its moving parts hold (`KitDef.moves`): a train on it, or one standing at it? (A kit that
   * moves with its state, a turntable, follows its piece's switch state instead: `KitView` reads it from the layout.)
   */
  private readonly kitTriggered = (pieceId: number, kit: KitDef): boolean =>
    kit.moves === "occupied" ? this.sim.pieceOccupied(pieceId) : kit.moves === "stopped" ? this.economy.standingAt(pieceId) : false;

  private trainsChanged(): boolean {
    const snap = this.snapshot;
    const n = snap.count * 6;
    if (this.lastTrains.length < n + snap.count) this.lastTrains = new Float32Array((n + snap.count) * 2);
    const last = this.lastTrains;
    let changed = snap.count !== this.lastTrainCount;
    // (Any car added, taken off or changed other than by moving: shown, whatever's in view.)
    let shown = changed;
    this.lastTrainCount = snap.count;
    const fit = this.stage.shadowFit;
    // (Beyond this from the shadow camera's middle, a car is outside its box, whichever way the sun looks: no shadow
    // of it is drawn into the map.)
    const shadowReach = fit.radius * Math.SQRT2 + CAR_REACH;
    // (A drawn pixel, in the eye's CSS pixels.)
    const pixel = 1 / Math.max(0.25, this.renderer.getPixelRatio());
    const drawn = this.drawnTrains;
    const drawnSame = this.drawnTrainCount === snap.count;
    const t = snap.transforms;
    let seen = false;
    for (let o = 0; o < n; o += 6) {
      if (last[o] === t[o] && last[o + 1] === t[o + 1] && last[o + 2] === t[o + 2] && last[o + 3] === t[o + 3] && last[o + 4] === t[o + 4] && last[o + 5] === t[o + 5]) continue;
      changed = true;
      // A car moved: it shows if where it was or where it is now is in view, or in the sun's shadow box (its shadow),
      // and it's moved a drawn pixel or more since the last frame drawn (far out, a train creeps a fraction of one a
      // tick: drawn as it moves on by a pixel, not every tick).
      if (!shown && (this.carSeen(last[o], last[o + 1], last[o + 2], fit, shadowReach) || this.carSeen(t[o], t[o + 1], t[o + 2], fit, shadowReach))) {
        seen = true;
        if (!drawnSame || this.carMovedPixels(t, drawn, o) >= pixel) shown = true;
      }
      for (let k = 0; k < 6; k++) last[o + k] = t[o + k];
    }
    for (let i = 0; i < snap.count; i++) {
      const v = snap.levers[i] * 2 + snap.derailed[i] + snap.ids[i] * 4;
      if (last[n + i] !== v) changed = shown = true;
      last[n + i] = v;
    }
    if (shown) this.trainsOwed = false;
    // Moved in sight by less than a pixel: owed a frame, drawn once none in sight moves (or as soon as one's gone a
    // pixel).
    else if (seen) this.trainsOwed = true;
    else if (this.trainsOwed) {
      shown = true;
      this.trainsOwed = false;
    }
    this.trainsShown = shown;
    this.trainsUnseen = changed && !shown;
    return changed;
  }

  /**
   * Did the last `trainsChanged` see a change that shows: a car moving in view (by last frame's camera: a camera move
   * draws anyway) or in the sun's shadow box by a drawn pixel or more since the last frame, or cars put on, taken off
   * or changed. Trains moving only out of sight, or by less than a pixel, ask for no frame and no shadow pass (what
   * follows them, loads and touches, is still placed each tick).
   */
  private trainsShown = false;
  /** Cars moved this tick without a frame for it (out of sight, or by less than a pixel): `settled` waits for them. */
  private trainsUnseen = false;
  /** Cars moved in sight by less than a pixel since the last frame drawn: a frame is drawn once they stop. */
  private trainsOwed = false;
  /** The cars where the last frame drew them (`snapshot.transforms`), and how many. */
  private drawnTrains = new Float32Array(0);
  private drawnTrainCount = -1;

  /** A frame was drawn: the cars are where it drew them. */
  private trainsDrawn(): void {
    const snap = this.snapshot;
    const n = snap.count * 6;
    if (this.drawnTrains.length < n) this.drawnTrains = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) this.drawnTrains[i] = snap.transforms[i];
    this.drawnTrainCount = snap.count;
    this.trainsOwed = false;
  }

  /** How far (CSS pixels, at its distance from the eye) the car at `o` has moved since `drawn`: its middle, and its ends turning. */
  private carMovedPixels(t: Float32Array, drawn: Float32Array, o: number): number {
    let turn = Math.abs(t[o + 3] - drawn[o + 3]) % (2 * Math.PI);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    const mm = Math.hypot(t[o] - drawn[o], t[o + 1] - drawn[o + 1], t[o + 2] - drawn[o + 2]) + (turn + Math.abs(t[o + 4] - drawn[o + 4]) + Math.abs(t[o + 5] - drawn[o + 5])) * CAR_REACH;
    return this.ambientEye.pixels(t[o], t[o + 1], t[o + 2], mm);
  }

  /** Signal pieces whose arm the last aspect change moved (`TrackView.syncSignalArms`'s scratch). */
  private readonly armsMoved: number[] = [];

  /** Is a mark's post top in view (last frame's camera)? Its arm and lamps cast no shadow: only the view counts. */
  private readonly markSeen = (top: Vector3): boolean => this.ambientEye.sees(top.x, top.y, top.z, MARK_REACH, 0);

  /**
   * Is a signal piece's arm (it casts a shadow) in view, or in the sun's shadow box (as `carSeen`)? Out of both, its
   * aspect changing draws nothing: neither the picture nor the shadow map shows it.
   */
  private readonly armSeen = (pieceId: number): boolean => {
    const p = this.layout.getPiece(pieceId);
    if (!p) return true;
    const fit = this.stage.shadowFit;
    return this.carSeen(p.pose.x, p.y, p.pose.z, fit, fit.radius * Math.SQRT2 + CAR_REACH);
  };

  private carSeen(x: number, y: number, z: number, fit: { x: number; z: number }, shadowReach: number): boolean {
    if (this.ambientEye.sees(x, y, z, CAR_REACH, 0)) return true;
    const dx = x - fit.x;
    const dz = z - fit.z;
    return dx * dx + y * y + dz * dz <= shadowReach * shadowReach;
  }
}

const NO_EVENTS: readonly never[] = [];

/** How far from a car's middle it, what rides on it, and what's drawn with it reach (mm): a long coach is ~150. */
const CAR_REACH = 160;
/** How far from a signal mark's post top it reaches (mm): a gantry's head, or a post with its arm. */
const MARK_REACH = 120;

/** Halfway between two points (a car's bogies). */
function midpoint(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
}


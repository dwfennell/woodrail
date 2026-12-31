export type { SignBadge } from "./town-sign";
import { yardParts } from "../game/depot-footprint";
import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Path,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  type Camera,
  type InstancedMesh,
  type Material,
  type Object3D,
} from "three";
import {
  CELL,
  FEAT_TREE,
  forEachInPlot,
  generateSurroundings,
  hashInts,
  plotKey,
  shoreDistance,
  shoreLine,
  heldCut,
  hillsOf,
  PLOT_COLS,
  PLOT_DEPTH,
  PLOT_ROWS,
  PLOT_WIDTH,
  plotSlabs,
  SURF_RIVER,
  SURF_SAND,
  SURF_SEA,
  SURF_ROAD,
  TreeClearance,
  extentOf,
  type HeldPiece,
  type KeepOff,
  type Landscape,
  type OuterBlock,
  type OuterHouse,
  type OuterTree,
  type PlotCoord,
  type Rect,
  type Surroundings,
  type Town,
  type TreeSpot,
} from "../landscape";
import { RISER_HEIGHT } from "../track";
import type { Layout } from "../track";
import { drawSign, iconFontReady, loadIconFont, sameBadge, type SignBadge } from "./town-sign";
import { pegKey, type PegRow } from "../game/line-pegs";
import { setFarGold } from "./far-gold";
import { farShoreLoops } from "../landscape/outline";
import { SIGN_HEIGHT, SIGN_THICKNESS, SIGN_WIDTH, SIGN_Y, signPose, STATION_ROOF_TOP } from "../landscape/sign";
import { Batcher } from "./dressing/batcher";
import { buildBlocks, type BlockInstanceRef } from "./dressing/blocks";
import { HillCutsView } from "./dressing/hill-cuts";
import { gpuOnly } from "./gpu-only";
import { stillRoot } from "./still";
import { buildShed, buildSquare, buildStation, buildTown, buildWaiting, MAX_WAITING_DOLLS, stationClockAt } from "./dressing/buildings";
import { buildContactShadows, type Footprint } from "./dressing/contact";
import { buildFeltGround, buildFeltTiles, buildMeadowPatchTiles, freeRetired, type FeltTiles, type MeadowPatchTiles } from "./dressing/felt";
import { buildHillGrounding } from "./dressing/grounding";
import { buildRoadTiles, roadMaterials, type RoadTiles } from "./dressing/roads";
import { buildScenery, disposeSceneryPart, sceneryPart, splitSurroundings, type SceneryPart } from "./dressing/surroundings";
import { byTile, cullTiles, plotRect, setCullRects, TILE_DEPTH, TILE_WIDTH, tileAt, townTilesOf } from "./dressing/tiles";
import { buildTiledTrees, treePlacements, type PlaceTrees, type TreeAt, type TreePlacement, type TreeTile } from "./dressing/trees";
import { easeInOutCubic, easeOutBack } from "../lib/tween";
import { buildField } from "./dressing/fields";
import type { Flourish } from "./flourishes";
import type { Materials } from "./materials";

/** A tree stepping aside takes this long (s) to hop, this high (mm); each sets off a little after the last. */
const TREE_HOP_TIME = 0.42;
const TREE_HOP_HEIGHT = 26;
const TREE_HOP_STAGGER = 0.05;
const TREE_HOP_SPREAD = 0.3;

/** How brightly an unconnected name board lights itself (connected ones glow warm). */
const SIGN_SELF_LIGHT = 0.3;

/** Height of the open sea's sheet: under the felt sea of the land (1.6 thick), over the sand under it (0.8). */
const SEA_SHEET_Y = 1.2;

/** How far (mm) the land shown around the world reaches past its last plot, before the far scenery takes over. */
const AROUND_MARGIN = 0;

/** Land shown around the world: a plot not (yet) in it, and what it would bring. */
export interface AroundPlot {
  px: number;
  pz: number;
  land: Landscape;
}

/**
 * Draws the land and everything on it (block hills, rivers, roads, trees, towns, stations, name signs), plot by plot,
 * and the scenery around it: the land of the plots around (as it would be if bought), then toy countryside into the
 * haze. When plots are added (`addPlots`), only they, and the plots beside them whose blocks change, are built; the
 * felt, the trees and the scenery around (cheap, and laid across plots) are built again.
 */
const POST_RADIUS = 2.4;
const RAIL_H = 3;

/** A platform's peg dolls (see `LandscapeView.buildWaitingDolls`): vertices per mesh material after each doll. */
interface WaitingDolls {
  readonly group: Group;
  readonly marks: Map<Material, number>[];
  /** How many stand there when it's not counting riders (Sandbox). */
  readonly usual: number;
}

/** Draw only the first `count` dolls (null: the usual few), and none from `held` on (their stand-ins move). */
function showDolls(dolls: WaitingDolls, count: number | null, held = Infinity): void {
  const mark = dolls.marks[Math.min(count ?? dolls.usual, held, dolls.marks.length - 1)];
  for (const o of dolls.group.children) {
    if (!(o instanceof Mesh)) continue;
    o.geometry.setDrawRange(0, mark.get(o.material as Material) ?? 0);
    o.visible = (mark.get(o.material as Material) ?? 0) > 0;
  }
}

export class LandscapeView {
  readonly group = new Group();
  /**
   * The land in tiles of 2 × 2 plots (see `tiles.ts`): each with its blocks, towns, signs, fields and shed. Each plot
   * has a group of its own too (by slot in `plotGroups`) for what's built per plot.
   */
  private readonly landTiles = new Map<number, LandTile>();
  private readonly plotGroups = new Map<number, Group>();
  /** Per plot: the corners of the blocks round its edge, which change when a plot beside it is added. */
  private readonly edgeCorners = new Map<number, string>();
  /** The felt ground, its hem and the felt rivers, roads and lanes (laid across plots). */
  private feltGroup = new Group();
  private treeGroup = new Group();
  /** The trees' tiles as built, kept to reuse (see `buildTiledTrees`). */
  private readonly treeTiles = new Map<number, TreeTile>();
  /** The land around (as it would be), and the scenery beyond. */
  private aroundGroup = new Group();
  /** The land around shown now (each plot as soon as it's ready: `showAround`). */
  private around: AroundPlot[] = [];
  /** All the land around there will be (shown or not yet): the felt ground and the countryside beyond are round it. */
  private aroundAll: PlotCoord[] = [];
  /** The land around, made ready to draw, by plot (see `prepareAround`). */
  private aroundParts = new Map<number, SceneryPart>();
  /** The land around drawn, a group per tile, and the plots each was drawn with: a tile is built again only when they change. */
  private readonly aroundTiles = new Map<number, { key: string; group: Group }>();
  /** The countryside beyond, made ready to draw, and the rectangle it's around. */
  private backdrop: { key: string; parts: SceneryPart[] } | null = null;
  /** The countryside beyond drawn, and its key (`backdrop.key`): built again only when that changes. */
  private backdropDrawn: { key: string; groups: Group[] } | null = null;
  /** Felt already extruded, by tile (see `buildFeltTiles`). */
  private readonly feltTiles: Record<"river" | "sand" | "roads", FeltTiles> = { river: new Map(), sand: new Map(), roads: new Map() };
  /** Stitched meadow felt appliqué patches, by tile (see `buildMeadowPatchTiles`). */
  private readonly meadowPatchTiles: MeadowPatchTiles = new Map();
  /** Road pieces already built, by tile (see `buildRoadTiles`). */
  private readonly roadTiles: RoadTiles = new Map();
  /** The markers on plots for sale, while choosing one. */
  private saleGroup = new Group();
  private readonly blockIndex = new Map<string, BlockInstanceRef[]>();
  private signs = new Map<number, MeshStandardMaterial>();
  private readonly signNames = new Map<number, string>();
  /** What each town's sign shows beside its name (see `SignBadge`). */
  private readonly badges = new Map<number, SignBadge>();
  /** The line pegs under each town's name (spec 2026-12-10-station-line-pegs.md). */
  private readonly pegs = new Map<number, PegRow>();
  private connected = new Set<number>();
  /** People waiting on each town's platform (null: the town's usual few), and the peg dolls drawn for them. */
  private readonly waiting = new Map<number, number | null>();
  private readonly waitingGroups = new Map<number, WaitingDolls>();
  /** Platforms whose dolls from this one on are held back (drawn apart, moving: `StationTouchesView`), by town id. */
  private readonly heldFrom = new Map<number, number>();
  private placeTrees: PlaceTrees = () => {};
  private clearance!: TreeClearance;
  /** Hill blocks cut by ramps' cuttings. */
  private cuts!: HillCutsView;
  /** A piece held over the mat, that trees are keeping clear of. */
  private held: HeldPiece | null = null;
  /** Each tree as drawn, where its hop started and where it's going, and how far along it is (≥ 1: there). */
  private treeAnim = { shown: [] as Required<TreeAt>[], from: [] as Required<TreeAt>[], to: [] as Required<TreeAt>[], progress: new Float32Array(0) };
  /** The animation moving trees, while any are on the move. */
  private treeHop: Flourish | null = null;
  /**
   * The station houses' clocks drawn (bare of their hands, which `ClockView` draws), by town id: each one's frame
   * (`stationClockAt`). Kept as tiles are built again; `onClocks` is told when they change.
   */
  readonly stationClocks = new Map<number, Matrix4>();
  /** The towns whose station clocks each tile drew, by tile key. */
  private readonly clockTowns = new Map<number, number[]>();
  /** Called when signs were painted again outside a change of their own (the icon font loaded): draw a frame. */
  onSigns: (() => void) | null = null;
  private fontWait = false;
  private disposed = false;

  /** Called when `stationClocks` changes (a tile built again: a station moved, upgraded or put back). */
  onClocks: (() => void) | null = null;

  constructor(
    private readonly land: Landscape,
    private readonly mats: Materials,
    /** Draw soft blob shadows under scenery (for devices without ambient occlusion). */
    private readonly contactShadows = false,
  ) {
    this.build();
  }

  /** The rectangle of the land (its plots' bounding box, world mm). */
  get landRect(): Rect {
    return this.land.grid.extent();
  }

  dispose(): void {
    this.disposed = true;
    disposeTree(this.group);
    for (const p of this.aroundParts.values()) disposeSceneryPart(p);
    if (this.backdrop) for (const p of this.backdrop.parts) disposeSceneryPart(p);
    this.sea?.geometry.dispose();
    for (const cache of Object.values(this.feltTiles)) {
      for (const t of cache.values()) {
        t.geometry?.dispose();
      }
      freeRetired(cache);
    }
    for (const t of this.meadowPatchTiles.values()) {
      t.felt?.dispose();
      t.stitch?.dispose();
    }
    for (const t of this.roadTiles.values()) for (const g of t.geometries) g?.dispose();
    for (const m of this.signs.values()) {
      m.map?.dispose();
      m.dispose();
    }
  }

  private build(): void {
    // (The land doesn't move, nor anything in it by its own transform but the trees, by their instances: its matrices
    // are composed once, see `cull` and `still.ts`.)
    stillRoot(this.group);
    setFarGold(this.land.coast ?? null);
    const g = this.land.grid;
    this.group.add(this.feltGroup, this.treeGroup, this.aroundGroup, this.saleGroup);
    g.plots.forEach((_, slot) => this.buildPlot(slot));
    for (const key of new Set(g.plots.map((_, slot) => this.tileOfSlot(slot)))) this.buildTile(key);
    this.cuts = new HillCutsView(g, { wood: this.mats.blockWood, top: this.mats.blockTop }, (key) => this.blockIndex.get(key) ?? []);
    this.group.add(this.cuts.group);
    this.buildFelt();
    this.buildTrees();
    this.buildAround(true);
  }

  /**
   * Plots have been added to the land (by slot): build them, and again the plots beside them whose edge blocks
   * changed (their corners, which round off against open land, now meet the new plot).
   */
  addPlots(slots: readonly number[], around: readonly AroundPlot[]): void {
    const g = this.land.grid;
    const rebuilt = new Set(slots);
    for (const slot of slots) {
      const { px, pz } = g.plots[slot];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = g.slotOf(px + dx, pz + dz);
        if (n !== -1 && !rebuilt.has(n) && this.edgeCorners.get(n) !== edgeCornerKey(this.land, n)) rebuilt.add(n);
      }
    }
    for (const slot of rebuilt) this.buildPlot(slot);
    // Their tiles' far-off blocks and towns too; every plot of those tiles has new far-off blocks for cuttings to hide.
    const tiles = new Set([...rebuilt].map((slot) => this.tileOfSlot(slot)));
    for (const key of tiles) this.buildTile(key);
    this.cuts.plotsRebuilt(g.plots.map((_, slot) => slot).filter((slot) => tiles.has(this.tileOfSlot(slot))));
    this.around = around.filter((a) => !g.hasPlot(a.px, a.pz));
    this.aroundAll = this.aroundAll.filter((a) => !g.hasPlot(a.px, a.pz));
    this.buildFelt();
    this.buildTrees();
    // The countryside beyond stays as it is for now: the land around isn't all ready yet (see `showAround`).
    this.buildAround(false);
    this.syncTrees(this.layout ?? null);
  }

  /**
   * Squares' heights changed in these plots (land editing): rebuild their blocks, and their neighbours' where the edge
   * changed, with their tiles' far-off blocks and towns, cuttings and trees. Like `addPlots`, without the felt (heights
   * don't change it) or the land around.
   */
  landEdited(slots: readonly number[]): void {
    const g = this.land.grid;
    const rebuilt = new Set(slots);
    for (const slot of slots) {
      const { px, pz } = g.plots[slot];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = g.slotOf(px + dx, pz + dz);
        if (n !== -1 && !rebuilt.has(n) && this.edgeCorners.get(n) !== edgeCornerKey(this.land, n)) rebuilt.add(n);
      }
    }
    for (const slot of rebuilt) this.buildPlot(slot);
    // (And the tile each town touched is drawn in: a town's greens go with the town, in its centre's tile.)
    const tiles = new Set([...rebuilt].map((slot) => this.tileOfSlot(slot)));
    for (const key of townTilesOf(this.land.towns, slots)) tiles.add(key);
    for (const key of tiles) this.buildTile(key);
    this.cuts.plotsRebuilt(g.plots.map((_, slot) => slot).filter((slot) => tiles.has(this.tileOfSlot(slot))));
    this.buildTrees();
    this.syncTrees(this.layout ?? null);
  }

  /**
   * Show this much of the land around the world (`shown`: plots not in it, each made ready with `prepareAround`), of
   * all there will be (`all`: the felt ground and the countryside beyond are laid round all of it from the first, so
   * neither changes as plots come). Only the tiles whose plots changed are built again: call it as each plot is ready,
   * a plot (or a few) a slice.
   */
  showAround(shown: readonly AroundPlot[], all: readonly PlotCoord[]): void {
    const g = this.land.grid;
    this.aroundAll = all.filter((a) => !g.hasPlot(a.px, a.pz));
    this.around = shown.filter((a) => !g.hasPlot(a.px, a.pz));
    this.swapFelt(this.makeFelt());
    this.swapAround(this.makeAround(false));
  }

  /**
   * Ahead of `showAround(shown, all)`, in a slice of its own: extrude the felt that changes (the rivers', sea's and
   * sand's tiles the new plots touch: the slow part) into the caches, so showing them is quick.
   */
  warmAround(shown: readonly AroundPlot[], all: readonly PlotCoord[]): void {
    const was = { around: this.around, all: this.aroundAll };
    const g = this.land.grid;
    this.aroundAll = all.filter((a) => !g.hasPlot(a.px, a.pz));
    this.around = shown.filter((a) => !g.hasPlot(a.px, a.pz));
    this.feltOf("river");
    this.around = was.around;
    this.aroundAll = was.all;
  }

  /** Is this plot of the land around drawn now? */
  aroundShown(px: number, pz: number): boolean {
    return this.around.some((a) => a.px === px && a.pz === pz);
  }

  /** How many plots of the land around are drawn now. */
  aroundShownCount(): number {
    return this.around.length;
  }

  /**
   * The same map set again (`Game.setWorld`, the land for sale the same: `keepLandForSale`): the land around made
   * ready for `old` (its plots' scenery, the countryside beyond, the felt and roads extruded), taken over rather than
   * made again. `old` is disposed after, without them.
   */
  adoptAround(old: LandscapeView): void {
    for (const p of this.aroundParts.values()) disposeSceneryPart(p);
    this.aroundParts = old.aroundParts;
    old.aroundParts = new Map();
    if (old.backdrop) {
      if (this.backdrop) for (const p of this.backdrop.parts) disposeSceneryPart(p);
      this.backdrop = old.backdrop;
      old.backdrop = null;
    }
    // Its tiles as drawn (the same plots, the same land: the same draws), taken out of its group before it's freed.
    for (const [id, tile] of old.aroundTiles) {
      old.aroundGroup.remove(tile.group);
      this.aroundTiles.set(id, tile);
    }
    old.aroundTiles.clear();
    if (old.backdropDrawn) {
      old.aroundGroup.remove(...old.backdropDrawn.groups);
      this.backdropDrawn = old.backdropDrawn;
      old.backdropDrawn = null;
    }
    // (The felt's and roads' caches check each tile's squares before using it: what's kept is what's the same.)
    for (const which of ["river", "sand", "roads"] as const) moveCache(old.feltTiles[which], this.feltTiles[which], (t) => t.geometry?.dispose());
    moveCache(old.meadowPatchTiles, this.meadowPatchTiles, (t) => (t.felt?.dispose(), t.stitch?.dispose()));
    moveCache(old.roadTiles, this.roadTiles, (t) => {
      for (const geometry of t.geometries) geometry?.dispose();
    });
  }

  /**
   * Make a plot of land around ready to draw (the slow part: its houses), ahead of `showAround`, so that's quick. Call
   * between frames, a plot at a time.
   */
  prepareAround(a: AroundPlot): void {
    const key = plotKey(a.px, a.pz);
    if (!this.aroundParts.has(key)) this.aroundParts.set(key, sceneryPart(aroundScenery([a], this.land.seed), this.mats, key, true));
  }

  /** Is this plot of land around ready to draw (see `prepareAround`)? */
  aroundReady(px: number, pz: number): boolean {
    return this.aroundParts.has(plotKey(px, pz));
  }

  /** Make the countryside beyond this land around ready to draw, ahead of `showAround`. */
  prepareBackdrop(around: readonly PlotCoord[]): void {
    const shown = extentOf([...this.land.grid.plots, ...around]);
    const margin = around.length > 0 ? AROUND_MARGIN : undefined;
    const key = `${shown.x0},${shown.z0},${shown.x1},${shown.z1},${margin}`;
    if (this.backdrop?.key === key) return;
    if (this.backdrop) for (const p of this.backdrop.parts) disposeSceneryPart(p);
    // Nothing out on the sea, past the shore.
    const coast = this.land.coast ?? null;
    const wet = coast ? (x: number, z: number) => shoreDistance(coast, Math.floor(x / CELL), Math.floor(z / CELL)) <= 0 : undefined;
    // In big chunks (two tiles each way): enough that a close view skips most of it, few enough to stay cheap to draw.
    const chunks = splitSurroundings(generateSurroundings(this.land.seed, shown, margin, wet), 2 * TILE_WIDTH, 2 * TILE_DEPTH);
    this.backdrop = { key, parts: chunks.map((c, k) => sceneryPart(c, this.mats, k * 101)) };
  }

  /**
   * Show only the plots and tiles of trees, felt and scenery the camera sees within `reach`, in the detail their
   * distance calls for (see `cullTiles`). Call before drawing a frame; true if any changed (their shadows need drawing
   * again). `shown`: as `cullTiles`'.
   */
  cull(camera: Camera, reach: number, detail: number, shown?: Object3D[]): boolean {
    // (Still: the land's tiles move nothing by their objects' transforms; trees step aside by their instances.)
    return cullTiles([this.group, this.treeGroup, this.aroundGroup, this.cuts.group, ...this.feltGroup.children], camera, reach, detail, true, shown);
  }

  /** Is this the land shown around the world now? */
  showsAround(around: readonly AroundPlot[]): boolean {
    const key = (list: readonly AroundPlot[]) => list.map((a) => `${a.px},${a.pz}`).sort().join(";");
    return key(around) === key(this.around);
  }

  /** Mark plots for sale (while choosing one to buy), and the one chosen (brighter, without its badge); or none. */
  showForSale(plots: readonly PlotCoord[], chosen: PlotCoord | null = null): void {
    disposeTree(this.saleGroup);
    this.saleGroup.clear();
    if (plots.length === 0) return;
    const tint = new MeshBasicMaterial({ color: "#fff6dc", transparent: true, opacity: 0.32, depthWrite: false, fog: false });
    // (The chosen plot: framed, not washed over, so what's on it shows as it is. QA: a pale sheet over it hid its
    // harbour and its town.)
    const frame = new MeshBasicMaterial({ color: "#ffd24a", transparent: true, opacity: 0.95, depthWrite: false, fog: false });
    const badge = new SpriteMaterial({ map: plusTexture(), transparent: true, fog: false, depthTest: false });
    for (const p of plots) {
      const picked = chosen !== null && chosen.px === p.px && chosen.pz === p.pz;
      const plane = new Mesh(picked ? plotFrame(PLOT_WIDTH - 40, PLOT_DEPTH - 40, 70) : new PlaneGeometry(PLOT_WIDTH - 40, PLOT_DEPTH - 40), picked ? frame : tint);
      plane.rotateX(-Math.PI / 2);
      plane.position.set((p.px + 0.5) * PLOT_WIDTH, RISER_HEIGHT * 3 + 4, (p.pz + 0.5) * PLOT_DEPTH);
      plane.renderOrder = 2;
      plane.userData.ownsMaterial = true;
      this.saleGroup.add(plane);
      if (picked) continue;
      const plus = new Sprite(badge);
      plus.position.set((p.px + 0.5) * PLOT_WIDTH, 320, (p.pz + 0.5) * PLOT_DEPTH);
      plus.scale.set(300, 300, 1);
      plus.renderOrder = 3;
      this.saleGroup.add(plus);
    }
  }

  /** The tile a plot is in (by its middle). */
  private tileOfSlot(slot: number): number {
    const { px, pz } = this.land.grid.plots[slot];
    return tileAt((px + 0.5) * PLOT_WIDTH, (pz + 0.5) * PLOT_DEPTH);
  }

  /** A tile of the land, made (empty) on first use. */
  private landTile(key: number): LandTile {
    let tile = this.landTiles.get(key);
    if (!tile) {
      const group = new Group();
      tile = { group, blocks: null, things: null };
      this.landTiles.set(key, tile);
      this.group.add(group);
    }
    return tile;
  }

  /**
   * One plot's own part of its tile (built again if it was already): the soft shadows round its hills' feet, if any.
   * (Its blocks are built with its tile's, see `buildTile`: one set of draws for the tile rather than per plot.)
   */
  private buildPlot(slot: number): void {
    const old = this.plotGroups.get(slot);
    if (old) {
      old.removeFromParent();
      disposeTree(old);
    }
    const land = this.land;
    const grid = land.grid;
    const { px, pz } = grid.plots[slot];
    const group = new Group();
    this.edgeCorners.set(slot, edgeCornerKey(land, slot));
    setCullRects(group, [plotRect({ px, pz })], 4 * RISER_HEIGHT);
    // (Only drawn: its vertex data is freed once on the GPU. So are the tiles', felt's and scenery's below.)
    gpuOnly(group);
    this.plotGroups.set(slot, group);
    this.landTile(this.tileOfSlot(slot)).group.add(group);
  }

  /**
   * A tile's blocks (one set for its plots), towns, fields, shed and signs (built again if they were already), all in
   * full at any distance: far out, the materials drop their fine texture instead (see `Materials.setFar`).
   */
  private buildTile(key: number): void {
    const land = this.land;
    const grid = land.grid;
    const tile = this.landTile(key);
    for (const o of [tile.blocks, tile.things]) {
      if (!o) continue;
      o.removeFromParent();
      disposeTree(o);
    }
    const slots = grid.plots.map((_, slot) => slot).filter((slot) => this.tileOfSlot(slot) === key);
    // Hills: stacks of individual wooden blocks, painted green on top, with a tight grounding rim round their base.
    tile.blocks = buildBlocks(grid, land.seed, this.mats, this.blockIndex, false, slots);
    const hillGrounding = buildHillGrounding(grid, slots, this.mats.grounding);
    if (hillGrounding) tile.blocks.add(hillGrounding);
    gpuOnly(tile.blocks);
    tile.group.add(tile.blocks);

    // Towns with their stations and signs, fenced paddocks of toy animals, and the shed.
    const things = new Group();
    // Towns, stations, fields and the shed cast with stand-ins (a box a part): their full detail was a busy map's
    // biggest shadow cost.
    const b = new Batcher(this.mats.paint, true);
    const here = (x: number, z: number) => tileAt(x, z) === key;
    const prints: Footprint[] = [];
    for (const id of this.clockTowns.get(key) ?? []) this.stationClocks.delete(id);
    const clocks: number[] = [];
    for (const town of land.towns) {
      if (!here(town.centre.x, town.centre.z)) continue;
      for (const h of buildTown(land, town, this.mats, b)) prints.push({ x: h.cx, z: h.cz, y: 0, rx: h.w / 2 + 12, rz: h.d / 2 + 12, heading: 0, strength: 1 });
      buildSquare(land, town, this.mats, b);
      // (A station upgraded to a big station's kit: the kit's model is its house, sign and all.)
      if (!town.upgraded) {
        buildStation(town, this.mats, b);
        this.stationClocks.set(town.id, stationClockAt(town));
        clocks.push(town.id);
      }
      this.buildWaitingDolls(town);
      if (!town.upgraded) this.buildSign(town, b, things);
    }
    for (const field of land.fields) {
      const first = field.cells[0];
      if (first === undefined) continue; // removed
      if (here(grid.centreX(grid.colOf(first)), grid.centreZ(grid.rowOf(first)))) buildField(land, field, this.mats, b);
    }
    if (land.shed && here(land.shed.x, land.shed.z)) buildShed(land, land.shed, this.mats, b);
    b.build(things);
    if (this.contactShadows && prints.length > 0) things.add(buildContactShadows(prints));
    gpuOnly(things);
    tile.things = things;
    tile.group.add(things);
    this.clockTowns.set(key, clocks);
    this.onClocks?.();
    // Its blocks, towns and signs stand within its plots (station roofs and signs are the tallest things).
    setCullRects(tile.group, slots.map((slot) => plotRect(grid.plots[slot])), 500);
  }

  /** The felt ground and its hem round the land, and the felt rivers, roads and lanes (on the land and around it). */
  private buildFelt(): void {
    this.swapFelt(this.makeFelt());
  }

  private swapFelt(group: Group): void {
    this.group.remove(this.feltGroup);
    disposeTree(this.feltGroup);
    this.feltGroup = group;
    this.group.add(group);
    // (What the caches let go while the old felt still drew it: freed now it's gone. See `freeRetired`.)
    for (const cache of Object.values(this.feltTiles)) freeRetired(cache);
  }

  /**
   * The water felt (rivers and the sea, one piece where they meet) with the beach's sand, or the road and lane felt,
   * a mesh per tile (their geometry belongs to the cache).
   */
  private feltOf(which: "river" | "roads"): Group {
    const grids = [this.land.grid, ...this.around.map((a) => a.land.grid)];
    if (which === "river") {
      const g = new Group();
      g.add(buildFeltTiles(grids, [[SURF_RIVER, SURF_SEA]], this.mats.riverFelt, () => 1.6, this.feltTiles.river));
      // The sand runs on under the water (sea and rivers), so no grass shows between the beach's rounded edge and the
      // water's. A narrow lip shows the cut edge of its backing along the bank.
      g.add(buildFeltTiles(grids, [[SURF_SAND, SURF_SEA, SURF_RIVER]], this.mats.sandFelt, () => 0.8, this.feltTiles.sand));
      return g;
    }
    // Town streets laid as road pieces are drawn with the roads; older towns' streets stay felt.
    return buildFeltTiles(grids, [SURF_ROAD], this.mats.roadFelt, () => 1.1, this.feltTiles.roads, (g, i) => g.road[i] !== 0);
  }

  /** The road pieces on the land and the land around now, a mesh per material per tile (geometry owned by the cache). */
  private roadsGroup(): Group {
    const grids = [this.land.grid, ...this.around.map((a) => a.land.grid)];
    const group = buildRoadTiles(grids, roadMaterials(this.mats), this.roadTiles);
    group.name = "roads";
    gpuOnly(group);
    return group;
  }

  /**
   * Road pieces were placed or taken away (the player's roads): swap in the roads again (only changed tiles rebuild),
   * and the trees if any were cleared or came back.
   */
  roadsEdited(trees: boolean): void {
    const old = this.feltGroup.getObjectByName("roads") as Group | undefined;
    if (old) {
      this.feltGroup.remove(old);
      disposeTree(old);
    }
    this.feltGroup.add(this.roadsGroup());
    if (trees) {
      this.buildTrees();
      this.syncTrees(this.layout ?? null);
    }
  }

  private makeFelt(): Group {
    const group = new Group();
    const grid = this.land.grid;
    const grids = [grid, ...this.around.map((a) => a.land.grid)];
    // (Round all the land around there will be: the ground's the same as plots come, so it's laid once.)
    const shown = extentOf([...grid.plots, ...this.around, ...this.aroundAll]);
    group.add(buildFeltGround(this.mats, shown, grid.plots, this.feltHoles));
    // Stitched felt meadow appliqués, rivers, roads and lanes in tiles, so the camera skips those out of view.
    group.add(buildMeadowPatchTiles(grids, this.land.seed, this.mats, this.meadowPatchTiles), this.feltOf("river"), this.feltOf("roads"), this.roadsGroup());
    // (Not the felt's and roads' tiles: their cache's, and a build made ahead frees ones still drawn, so they're kept.)
    gpuOnly(group);
    return group;
  }

  /** Holes in the felt ground for the underpasses' trenches (world x/z outlines), and their key. */
  private feltHoles: readonly { x: number; z: number }[][] = [];
  private feltHolesKey = "";

  /** Cut the underpasses' trenches into the felt: rebuilds only the ground sheet, and only when they've changed. */
  setFeltHoles(holes: readonly { x: number; z: number }[][]): void {
    const key = holes.map((h) => h.map((q) => `${q.x.toFixed(1)},${q.z.toFixed(1)}`).join(" ")).join("|");
    if (key === this.feltHolesKey) return;
    this.feltHolesKey = key;
    this.feltHoles = holes;
    const old = this.feltGroup.children[0];
    if (!old) return;
    const grid = this.land.grid;
    const ground = buildFeltGround(this.mats, extentOf([...grid.plots, ...this.around, ...this.aroundAll]), grid.plots, holes);
    gpuOnly(ground);
    this.feltGroup.remove(old);
    disposeTree(old as Group);
    this.feltGroup.add(ground);
    // The new sheet first, where the old one was (the felt's tiles come after it).
    this.feltGroup.children.unshift(this.feltGroup.children.pop()!);
  }

  /** Turned-wood toy trees, standing on whatever block they grew on (all the land's, as one instanced draw each). */
  private buildTrees(): void {
    this.treeHop?.dispose();
    const trees = treePlacements(this.land);
    this.clearance = new TreeClearance(this.land.grid, trees, yardParts);
    this.clearance.setAreas(this.treeAreas);
    const spot = (t: TreePlacement): Required<TreeAt> => ({ x: t.x, z: t.z, y: t.y, s: 1 });
    this.treeAnim = { shown: trees.map(spot), from: trees.map(spot), to: trees.map(spot), progress: new Float32Array(trees.length).fill(1) };
    // Tiles whose trees haven't changed (all but those of new plots) are kept, moved over from the old group.
    const shadows = this.contactShadows
      ? (list: readonly TreePlacement[]) => buildContactShadows(list.map((t) => ({ x: t.x, z: t.z, y: t.y, rx: 24 * t.scale, rz: 24 * t.scale, heading: 0, strength: 1 })))
      : undefined;
    const group = buildTiledTrees(trees, this.mats, false, this.treeTiles, shadows);
    this.placeTrees = group.userData.place as PlaceTrees;
    this.group.remove(this.treeGroup);
    disposeTree(this.treeGroup);
    this.treeGroup = group;
    this.group.add(group);
  }

  /**
   * The land around (as it would be if bought), and the toy countryside beyond it, fading into the haze: each made
   * ready once (see `prepareAround`, `prepareBackdrop`), then drawn together. Without `newBackdrop` the countryside
   * stays as it was (if there is one).
   */
  private buildAround(newBackdrop: boolean): void {
    this.swapAround(this.makeAround(newBackdrop));
  }

  private swapAround(group: Group): void {
    this.group.remove(this.aroundGroup);
    disposeTree(this.aroundGroup);
    this.aroundGroup = group;
    this.group.add(group);
  }

  private makeAround(newBackdrop: boolean): Group {
    // Plots no longer around (bought) are done with; those made ready but not shown yet are kept.
    const keep = new Set([...this.around, ...this.aroundAll].map((a) => plotKey(a.px, a.pz)));
    for (const [key, part] of this.aroundParts) {
      if (keep.has(key)) continue;
      disposeSceneryPart(part);
      this.aroundParts.delete(key);
    }
    for (const a of this.around) this.prepareAround(a);
    if (newBackdrop || !this.backdrop) this.prepareBackdrop(this.aroundAll.length > 0 ? this.aroundAll : this.around);
    // A group of draws per tile of the land around, and per chunk of the countryside: those out of view are skipped.
    // A tile drawn with the same plots as before is the same group, moved over (the old group frees only what's gone).
    const group = new Group();
    const tiles = byTile(this.around, (a) => ({ x: (a.px + 0.5) * PLOT_WIDTH, z: (a.pz + 0.5) * PLOT_DEPTH }));
    const used = new Set<number>();
    for (const [id, list] of tiles) {
      const key = list.map((a) => plotKey(a.px, a.pz)).sort((x, y) => x - y).join(",");
      let tile = this.aroundTiles.get(id);
      if (tile?.key !== key) this.aroundTiles.set(id, (tile = { key, group: buildScenery(list.map((a) => this.aroundParts.get(plotKey(a.px, a.pz))!), this.mats, this.landRect) }));
      used.add(id);
      group.add(tile.group);
    }
    for (const id of [...this.aroundTiles.keys()]) if (!used.has(id)) this.aroundTiles.delete(id);
    const backdrop = this.backdrop!;
    if (this.backdropDrawn?.key !== backdrop.key) this.backdropDrawn = { key: backdrop.key, groups: backdrop.parts.map((part) => buildScenery([part], this.mats, this.landRect)) };
    group.add(...this.backdropDrawn.groups);
    const sea = this.seaPlane();
    if (sea) group.add(sea);
    gpuOnly(group);
    return group;
  }

  /** The open sea out to the horizon (the same for the whole game: built once). */
  private sea: { geometry: ShapeGeometry } | null = null;

  /**
   * The open sea, past the shore out to the horizon: one flat sheet of the rivers' felt, just under the felt sea of
   * the land and the land around (which covers it there).
   */
  private seaPlane(): Mesh | null {
    const c = this.land.coast;
    if (!c) return null;
    if (!this.sea) {
      const across = c.side === "n" || c.side === "s";
      const reach = 60000;
      const out = c.side === "s" || c.side === "e" ? 1 : -1;
      // The shore, square by square along the coast (the middle of each), then out to the horizon.
      const centre = 0;
      const n = Math.ceil(reach / CELL);
      const pts: { a: number; b: number }[] = [];
      for (let k = -n; k <= n; k++) pts.push({ a: (centre + k + 0.5) * CELL, b: shoreLine(c, centre + k) * CELL });
      const far = pts[0].b + out * reach;
      const shape = new Shape();
      // In the shape's own plane: x is along the coast, y the way out (flipped to z below).
      shape.moveTo(pts[0].a, pts[0].b);
      for (const p of pts) shape.lineTo(p.a, p.b);
      shape.lineTo(pts[pts.length - 1].a, far);
      shape.lineTo(pts[0].a, far);
      // The far shore's land isn't under it: a hole its shape, so it's seen over the water before its plots are drawn.
      for (const loop of farShoreLoops(c)) shape.holes.push(new Path(loop.map((q) => (across ? new Vector2(q.x, q.z) : new Vector2(q.z, q.x)))));
      const g = new ShapeGeometry(shape);
      // Shape (x, y) to the ground: along the coast and out to sea, lying flat.
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const a = pos.getX(i);
        const b = pos.getY(i);
        if (across) pos.setXYZ(i, a, SEA_SHEET_Y, b);
        else pos.setXYZ(i, b, SEA_SHEET_Y, a);
      }
      g.computeVertexNormals();
      // Facing up whichever way the shape wound.
      if (g.attributes.normal.getY(0) < 0) {
        const idx = g.index!;
        for (let i = 0; i < idx.count; i += 3) {
          const t = idx.getX(i + 1);
          idx.setX(i + 1, idx.getX(i + 2));
          idx.setX(i + 2, t);
        }
        g.computeVertexNormals();
      }
      g.computeBoundingSphere();
      this.sea = { geometry: g };
    }
    const mesh = new Mesh(this.sea.geometry, this.mats.riverFelt);
    mesh.receiveShadow = true;
    mesh.userData.sharedGeometry = true;
    mesh.name = "open-sea";
    return mesh;
  }

  /** The layout the trees were last kept clear of. */
  private layout: Layout | null = null;

  /** A bright pulse on these towns' signs (a celebration when they're connected). */
  flash(towns: readonly number[]): Flourish {
    const ids = towns.filter((id) => this.signs.has(id));
    // Timed by the clock, not the (capped) frame step, so a slow page doesn't hold it up.
    const start = performance.now();
    return {
      // (A sign's glow: nothing that casts a shadow moves.)
      shadows: false,
      update: () => {
        const t = Math.min(1.2, (performance.now() - start) / 1000);
        const k = Math.max(0, Math.sin((t / 1.2) * Math.PI * 3)) * (1 - t / 1.2);
        for (const id of ids) {
          const m = this.signs.get(id)!;
          m.emissive.set("#ffcf6b");
          m.emissiveIntensity = (this.connected.has(id) ? 0.55 : SIGN_SELF_LIGHT) + k * 1.4;
        }
        return t < 1.2;
      },
      // Settle on whatever the sign should show now: the connection may have been undone mid-flash.
      dispose: () => this.setConnected(this.connected),
    };
  }

  /**
   * Trees step aside from track (see `treesAside`); call after the layout changes. With `animate`, the trees that
   * move hop there: returns the animation to run, if one has to start.
   */
  syncTrees(layout: Layout | null, animate = false): Flourish | null {
    if (!layout) return null;
    this.layout = layout;
    this.clearance.setLayout(layout);
    this.cuts.sync(heldCut(this.land, this.held));
    return this.retarget(this.clearance.spots(this.held ?? undefined), animate);
  }

  /** Ground the trees keep off beside the track (`setTreeAreas`). */
  private treeAreas: readonly KeepOff[] = [];
  private treeAreasKey = "";

  /**
   * Trees step aside from these plots (grand projects' sites) as they do from track, hopping there; call when they
   * change. Returns the hop to run, if one has to start.
   */
  setTreeAreas(areas: readonly KeepOff[]): Flourish | null {
    // (Called with every props change: nothing done unless a plot moved.)
    const key = areas.map((a) => `${a.pose.x},${a.pose.z},${a.pose.heading};${a.rects.map((r) => `${r.cx},${r.cz},${r.hw},${r.hd}`).join(";")}`).join("|");
    if (key === this.treeAreasKey) return null;
    this.treeAreasKey = key;
    this.treeAreas = areas;
    this.clearance.setAreas(areas);
    return this.retarget(this.clearance.spots(this.held ?? undefined), true);
  }

  /** Points along the track as last synced (`syncTrees`), bucketed (see `trackPoints`). */
  get trackBuckets(): ReadonlyMap<number, number[]> {
    return this.clearance.trackBuckets;
  }

  /** Trees hop aside for a piece held over the mat, and back when it moves on (null: nothing held). */
  previewTrees(held: HeldPiece | null): Flourish | null {
    this.held = held;
    this.cuts.sync(heldCut(this.land, held));
    return this.retarget(this.clearance.spots(held ?? undefined), true);
  }

  /** Stop keeping clear of a held piece, without moving any trees yet (the next sync does). */
  forgetHeld(): void {
    this.held = null;
  }

  /** Send each tree whose spot changed toward it (hopping, shrinking away or springing up). */
  private retarget(spots: readonly (TreeSpot | null)[], animate: boolean): Flourish | null {
    const a = this.treeAnim;
    let started = 0;
    spots.forEach((spot, i) => {
      const shown = a.shown[i];
      const goal = spot ? { x: spot.x, z: spot.z, y: spot.y, s: 1 } : { x: a.to[i].x, z: a.to[i].z, y: a.to[i].y, s: 0 };
      const to = a.to[i];
      if (to.x === goal.x && to.z === goal.z && to.s === goal.s) return;
      if (!animate) {
        Object.assign(shown, goal);
        Object.assign(to, goal);
        a.progress[i] = 1;
        return;
      }
      Object.assign(a.from[i], shown);
      Object.assign(to, goal);
      // Each tree sets off a moment after the last, so they scatter rather than move as one.
      a.progress[i] = -Math.min(TREE_HOP_STAGGER * started++, TREE_HOP_SPREAD) / TREE_HOP_TIME;
    });
    if (!animate || started === 0) {
      if (!this.treeHop) this.placeTrees(a.shown);
      return null;
    }
    if (this.treeHop) return null;
    const hop: Flourish = {
      update: (dt) => {
        // The trees were built again (the land grew): this hop is over.
        if (this.treeAnim !== a) return false;
        let running = false;
        for (let i = 0; i < a.shown.length; i++) {
          if (a.progress[i] >= 1) continue;
          a.progress[i] = Math.min(1, a.progress[i] + dt / TREE_HOP_TIME);
          const p = Math.max(0, a.progress[i]);
          if (p < 1) running = true;
          const from = a.from[i];
          const to = a.to[i];
          const shown = a.shown[i];
          const e = easeInOutCubic(p);
          const moving = Math.hypot(to.x - from.x, to.z - from.z) > 1;
          // A hop: across in an arc, with a little squash on landing; or shrinking away, or springing up.
          shown.x = from.x + (to.x - from.x) * e;
          shown.z = from.z + (to.z - from.z) * e;
          shown.y = from.y + (to.y - from.y) * e + (moving ? 4 * TREE_HOP_HEIGHT * p * (1 - p) : 0);
          const grow = to.s > from.s ? easeOutBack(p) : e;
          shown.s = (from.s + (to.s - from.s) * grow) * (moving ? 1 - 0.12 * Math.sin(Math.PI * p) : 1);
        }
        this.placeTrees(a.shown);
        return running;
      },
      dispose: () => {
        if (this.treeHop === hop) this.treeHop = null;
        if (this.treeAnim !== a) return;
        // Finished, or cut short: every tree where it's going.
        for (let i = 0; i < a.shown.length; i++) {
          Object.assign(a.shown[i], a.to[i]);
          a.progress[i] = 1;
        }
        this.placeTrees(a.shown);
      },
    };
    this.treeHop = hop;
    return hop;
  }

  /** Light the signs of connected towns. */
  setConnected(towns: ReadonlySet<number>): void {
    this.connected = new Set(towns);
    for (const [id, m] of this.signs) {
      const on = towns.has(id);
      // Unconnected boards still carry a little light of their own, so the name reads on the shady side.
      m.emissive.set(on ? "#ffcf6b" : "#ffffff");
      m.emissiveIntensity = on ? 0.55 : SIGN_SELF_LIGHT;
    }
  }

  /** Name board on two posts on the station house roof; glows when the town is connected. */
  private buildSign(town: Town, b: Batcher, group: Group): void {
    const pose = signPose(town);
    this.signs.get(town.id)?.map?.dispose();
    this.signs.get(town.id)?.dispose();
    // (Built again when its plot is: it keeps the count it showed.)
    const sign = this.makeSign(town.name, this.badges.get(town.id) ?? null, this.pegs.get(town.id) ?? null);
    this.signNames.set(town.id, town.name);
    // Wood round the edges, the name on both faces: two draws (a box's own six groups would be six).
    const boardGeometry = new BoxGeometry(SIGN_WIDTH, SIGN_HEIGHT, SIGN_THICKNESS);
    boardGeometry.clearGroups();
    boardGeometry.addGroup(0, 24, 0);
    boardGeometry.addGroup(24, 12, 1);
    const board = new Mesh(boardGeometry, [this.mats.blockWood, sign]);
    board.rotation.y = -pose.heading;
    board.position.set(pose.x, SIGN_Y, pose.z);
    board.castShadow = true;
    group.add(board);
    const dx = Math.cos(pose.heading);
    const dz = Math.sin(pose.heading);
    // The board sits on a rail carried by two short posts, so nothing crosses the lettering on either face.
    const bottom = SIGN_Y - SIGN_HEIGHT / 2;
    const postH = bottom - RAIL_H - STATION_ROOF_TOP;
    for (const off of [-28, 28]) {
      const post = new CylinderGeometry(POST_RADIUS, POST_RADIUS, postH, 10);
      post.translate(pose.x + dx * off, STATION_ROOF_TOP + postH / 2, pose.z + dz * off);
      b.add(this.mats.naturalWood, post);
    }
    const rail = new BoxGeometry(SIGN_WIDTH * 0.75, RAIL_H, SIGN_THICKNESS + 3);
    rail.rotateY(-pose.heading);
    rail.translate(pose.x, bottom - RAIL_H / 2, pose.z);
    b.add(this.mats.naturalWood, rail);
    this.signs.set(town.id, sign);
    if (this.connected.has(town.id)) this.setConnected(this.connected);
  }

  /** Show how many plank bundles have reached a town, on its sign (from the first one on). */
  setDelivered(townId: number, count: number): void {
    this.setSignBadge(townId, count > 0 ? { count } : null);
  }

  /**
   * How many people wait on a town's platform (null: its usual few, as in Sandbox). Rebuilds only that platform's peg
   * dolls, and only when the number changed. True if it did (draw a frame).
   */
  setWaiting(townId: number, count: number | null): boolean {
    if ((this.waiting.get(townId) ?? null) === count) return false;
    this.waiting.set(townId, count);
    const dolls = this.waitingGroups.get(townId);
    if (dolls) showDolls(dolls, count, this.heldFrom.get(townId));
    return true;
  }

  /** How many peg dolls a town's platform shows (as people waiting, or its usual few). */
  waitingShown(townId: number): number {
    const dolls = this.waitingGroups.get(townId);
    return dolls ? Math.min(this.waiting.get(townId) ?? dolls.usual, MAX_WAITING_DOLLS) : 0;
  }

  /**
   * Hold back a platform's dolls from the `from`th on (null: none): their stand-ins are moving (turning to a train,
   * getting on: `StationTouchesView`). A draw range, so nothing is rebuilt. True if it changed (draw a frame).
   */
  holdWaiting(townId: number, from: number | null): boolean {
    if ((this.heldFrom.get(townId) ?? null) === from) return false;
    if (from === null) this.heldFrom.delete(townId);
    else this.heldFrom.set(townId, from);
    const dolls = this.waitingGroups.get(townId);
    if (dolls) showDolls(dolls, this.waiting.get(townId) ?? null, from ?? Infinity);
    return true;
  }

  /**
   * A platform's peg dolls: all it has room for, built once with the town, each mesh drawn only as far as the number
   * waiting (a draw range), so a rider getting on costs nothing to redraw.
   */
  private buildWaitingDolls(town: Town): void {
    const old = this.waitingGroups.get(town.id);
    if (old) {
      old.group.removeFromParent();
      disposeTree(old.group);
    }
    const group = new Group();
    const b = new Batcher(this.mats.paint);
    const marks: Map<Material, number>[] = [];
    const usual = buildWaiting(town, MAX_WAITING_DOLLS, this.mats, b, () => marks.push(b.vertexCounts()));
    b.build(group);
    // (Shown by draw range: the vertex data itself never changes.)
    gpuOnly(group);
    const dolls: WaitingDolls = { group, marks, usual };
    showDolls(dolls, this.waiting.get(town.id) ?? null, this.heldFrom.get(town.id));
    this.waitingGroups.set(town.id, dolls);
    this.group.add(group);
  }

  /**
   * What a town's sign shows beside its name (null: just the name). Repaints only the sign's own picture, and only when
   * what it shows changed. True if it was painted (draw a frame).
   */
  setSignBadge(townId: number, badge: SignBadge | null): boolean {
    if (sameBadge(this.badges.get(townId) ?? null, badge)) return false;
    if (badge) this.badges.set(townId, badge);
    else this.badges.delete(townId);
    return this.paintSign(townId);
  }

  /**
   * The line pegs under a town's name (null or none: no pegs). Repaints only that sign's picture, and only when its
   * pegs changed. True if it was painted (draw a frame: a new picture casts no new shadow).
   */
  setSignPegs(townId: number, pegs: PegRow | null): boolean {
    if (pegKey(this.pegs.get(townId) ?? null) === pegKey(pegs)) return false;
    if (pegs && pegKey(pegs)) this.pegs.set(townId, pegs);
    else this.pegs.delete(townId);
    return this.paintSign(townId);
  }

  /** The pegs a town's sign shows now (for tests and the e2e's read-back). */
  signPegs(townId: number): PegRow | null {
    return this.pegs.get(townId) ?? null;
  }

  /** A town's sign's picture (its canvas), or null: for the e2e's read-back of what's painted. */
  signCanvas(townId: number): HTMLCanvasElement | null {
    const m = this.signs.get(townId);
    return m?.map instanceof CanvasTexture ? (m.map.image as HTMLCanvasElement) : null;
  }

  /** Paint a sign's picture again (its name and badge); false if it has none. */
  private paintSign(townId: number): boolean {
    const m = this.signs.get(townId);
    const name = this.signNames.get(townId);
    if (!m || !name || !(m.map instanceof CanvasTexture)) return false;
    const badge = this.badges.get(townId) ?? null;
    drawSign(m.map.image as HTMLCanvasElement, name, badge, this.pegs.get(townId) ?? null);
    m.map.needsUpdate = true;
    if (badge) this.repaintWithFont();
    return true;
  }

  /**
   * A badge's good is drawn in the icon font: painted before it has loaded, it would be a box. Paint the badged signs
   * again once it has (once: the font loads for the page), and say so (`onSigns`: draw a frame).
   */
  private repaintWithFont(): void {
    if (this.fontWait || iconFontReady()) return;
    this.fontWait = true;
    void loadIconFont().then(() => {
      if (this.disposed) return;
      let painted = false;
      for (const id of this.badges.keys()) painted = this.paintSign(id) || painted;
      if (painted) this.onSigns?.();
    });
  }

  private makeSign(name: string, badge: SignBadge | null, pegs: PegRow | null): MeshStandardMaterial {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    drawSign(canvas, name, badge, pegs);
    if (badge) this.repaintWithFont();
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    return new MeshStandardMaterial({ map: tex, roughness: 0.6, emissiveMap: tex, emissive: new Color("#ffffff"), emissiveIntensity: SIGN_SELF_LIGHT });
  }


}


/** Free a group's geometries, instance buffers and own materials (shared ones from Materials are kept). */
function disposeTree(root: Group): void {
  root.traverse((o) => {
    // Sprites share their geometry and the badge texture: only their material is theirs.
    if ((o as Sprite).isSprite) {
      (o as Sprite).material.dispose();
      return;
    }
    const m = o as Mesh;
    if (!m.isMesh) return;
    // (Unless it belongs to a cache, such as tiles of felt.)
    if (!m.userData.sharedGeometry) m.geometry.dispose();
    // Instanced meshes hold per-instance buffers that only their own dispose() frees.
    if ((m as InstancedMesh).isInstancedMesh) (m as InstancedMesh).dispose();
    if (m.userData.ownsMaterial) {
      const mat = m.material as MeshBasicMaterial;
      mat.alphaMap?.dispose();
      mat.dispose();
    }
  });
}

/** The corners of the blocks round a plot's edge (which depend on the plots beside it). */
function edgeCornerKey(land: Landscape, slot: number): string {
  const g = land.grid;
  const hills = hillsOf(g);
  const out: number[] = [];
  forEachInPlot(slot, g.plots[slot], (i, col, row) => {
    const c = col - g.plots[slot].px * PLOT_COLS;
    const r = row - g.plots[slot].pz * PLOT_ROWS;
    if (c !== 0 && r !== 0 && c !== PLOT_COLS - 1 && r !== PLOT_ROWS - 1) return;
    for (let level = 0; level < g.height[i]; level++) out.push(hills.blockCorners(col, row, level));
  });
  return out.join(",");
}

/**
 * The land around the world as scenery: its blocks (only those that show), trees and town houses, drawn like the
 * countryside beyond (cheaply, a few draws for all of it).
 */
function aroundScenery(around: readonly AroundPlot[], seed: number): Surroundings {
  const blocks: OuterBlock[] = [];
  const trees: OuterTree[] = [];
  const houses: OuterHouse[] = [];
  const slabs: Surroundings["slabs"] = [];
  for (const a of around) {
    const g = a.land.grid;
    const height = (c: number, r: number) => {
      const i = g.index(c, r);
      return i === -1 ? 0 : g.height[i];
    };
    g.forEachCell((i, col, row) => {
      const h = g.height[i];
      const x = g.centreX(col);
      const z = g.centreZ(row);
      const lowest = Math.min(height(col + 1, row), height(col - 1, row), height(col, row + 1), height(col, row - 1));
      for (let level = 0; level < h; level++) {
        if (level < h - 1 && lowest > level) continue;
        blocks.push({ x, z, y: level * RISER_HEIGHT, size: CELL, height: RISER_HEIGHT, top: level === h - 1, tone: hashInts(seed, col, row, level) & 1023 });
      }
      if (g.feature[i] === FEAT_TREE) {
        const v = hashInts(seed, col, row, 77) / 4294967296;
        trees.push({ x: x + (v - 0.5) * 20, z: z + (((v * 7) % 1) - 0.5) * 20, y: h * RISER_HEIGHT, scale: 0.8 + ((v * 13) % 1) * 0.4, variant: v });
      }
    });
    for (const town of a.land.towns) {
      for (const bld of town.buildings) {
        const xs = bld.cells.map((c) => g.centreX(g.colOf(c)));
        const zs = bld.cells.map((c) => g.centreZ(g.rowOf(c)));
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
        const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
        const tx = town.centre.x - cx;
        const tz = town.centre.z - cz;
        const front = Math.abs(tx) > Math.abs(tz) ? { x: Math.sign(tx) || 1, z: 0 } : { x: 0, z: Math.sign(tz) || 1 };
        houses.push({ cx, cz, w: Math.max(...xs) - Math.min(...xs) + CELL - 12, d: Math.max(...zs) - Math.min(...zs) + CELL - 12, floors: bld.floors, roof: bld.roof, front });
      }
    }
    slabs.push(...plotSlabs({ px: a.px, pz: a.pz }, (c, r, level) => height(c, r) >= level));
  }
  return { blocks, trees, houses, hamlets: 0, slabs };
}

let plusTex: CanvasTexture | null = null;
/** A round badge with a plus: "buy this plot". */
function plusTexture(): CanvasTexture {
  if (plusTex) return plusTex;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#2f5d3a";
  ctx.beginPath();
  ctx.arc(64, 64, 58, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#f3e3c3";
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.fillStyle = "#f8efdc";
  ctx.fillRect(56, 30, 16, 68);
  ctx.fillRect(30, 56, 68, 16);
  plusTex = new CanvasTexture(canvas);
  plusTex.colorSpace = SRGBColorSpace;
  return plusTex;
}

/** A tile of the land (see `LandscapeView.landTiles`). */
interface LandTile {
  group: Group;
  /** Its plots' blocks. */
  blocks: Group | null;
  /** Its towns, signs, fields and shed. */
  things: Group | null;
}

/** A rectangle's frame, `w` by `h` with a border `band` wide, flat in its own XY plane (centred), as one geometry. */
function plotFrame(w: number, h: number, band: number): ShapeGeometry {
  const outer = new Shape();
  outer.moveTo(-w / 2, -h / 2).lineTo(w / 2, -h / 2).lineTo(w / 2, h / 2).lineTo(-w / 2, h / 2).lineTo(-w / 2, -h / 2);
  const iw = w / 2 - band;
  const ih = h / 2 - band;
  const hole = new Path();
  hole.moveTo(-iw, -ih).lineTo(-iw, ih).lineTo(iw, ih).lineTo(iw, -ih).lineTo(-iw, -ih);
  outer.holes.push(hole);
  return new ShapeGeometry(outer);
}

/**
 * Move a cache's entries to another, but for keys it has already: its own entry is kept and the one moved is freed.
 * (Its own was made for the land as it is, and may be drawn already: freed under its meshes, the felt's tiles were
 * uploaded again on the next frame, then let go without being freed when they were built again, and three kept them
 * on the GPU and in its binding states for good: 3.5 MB and 14 geometries every game switched.)
 */
function moveCache<T>(from: Map<number, T>, to: Map<number, T>, free: (entry: T) => void): void {
  for (const [key, entry] of from) {
    const had = to.get(key);
    if (had === undefined) to.set(key, entry);
    else if (had !== entry) free(entry);
  }
  from.clear();
}

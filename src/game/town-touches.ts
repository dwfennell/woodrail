import type { Economy } from "../economy";
import { FEAT_NONE, SURF_GRASS } from "../landscape";
import { hillsOf } from "../landscape/hill-shape";
import { nearTrack } from "../landscape/trees-aside";
import { inStationFootprint } from "../render/depot-view";
import type { LandscapeView } from "../render/landscape-view";
import { BIG_STATIONS } from "../render/station-touches";
import { departures } from "./departures";
import { BOARD_PEGS, callsAt, pegRow } from "./line-pegs";
import { routeStops } from "./route-stops";
import { firstTrainMark, TOUCH_TRACK_CLEARANCE } from "./touches";
import type { Game } from "./game";

/** What placing the towns' and stations' touches needs of the game. */
type TouchesHost = Pick<
  Game,
  | "landscape"
  | "landscapeView"
  | "layout"
  | "economy"
  | "stations"
  | "props"
  | "snapshot"
  | "touches"
  | "stationTouches"
  | "trackVersion"
  | "touchLevel"
  | "touchLevelsVersion"
  | "world"
  | "invalidate"
  | "redraw"
>;

/**
 * The towns' small touches (cats, washing, benches, the first train's marker), the big stations' guards and departure
 * boards, and the line pegs on the towns' name boards: each placed or painted again only when what it's placed from
 * changed (a few counters compared a frame). Owned by `Game`, called from its frame.
 */
export class TownTouches {
  /** What the touches were last placed from (see `sync`). */
  private key: number[] = [-1, -1, -1, -1, -1, -1, -1];
  /** Bumped with each world, so the touches are placed afresh for it. */
  private worldsSeen = 0;
  /** The layout and routes the big stations' guards and boards were last set from (`syncStations`). */
  private piecesFrom = -1;
  private nextFrom = -1;
  /** The lines (`Economy.linesVersion`) and the signs (their view) the line pegs were last painted from. */
  private pegsFrom: { version: number; economy: Economy | null; view: LandscapeView | null; stations: number } = { version: -1, economy: null, view: null, stations: -1 };

  constructor(private readonly game: TouchesHost) {}

  /** A new world is shown: the touches are placed afresh for it, and the big stations' guards and boards set again. */
  newWorld(): void {
    this.piecesFrom = this.nextFrom = -1;
    this.worldsSeen++;
  }

  /**
   * Place the small touches again if anything they're placed from changed: the world, the track, the land (a town
   * grew), the towns' levels, the props. Cheap when nothing did (a key of counters).
   */
  sync(): void {
    const land = this.game.landscape;
    let built = 0;
    for (const t of land.towns) built += t.buildings.length + (t.upgraded ? 1 << 20 : 0);
    const k = this.key;
    let same = true;
    const see = (i: number, v: number) => {
      if (k[i] !== v) (k[i] = v), (same = false);
    };
    see(0, this.worldsSeen);
    see(1, this.game.trackVersion);
    see(2, land.grid.revision);
    see(3, land.towns.length);
    see(4, built);
    see(5, this.game.touchLevelsVersion);
    see(6, this.game.props.version);
    if (same) return;
    const key = k.join("|");
    const track = this.game.landscapeView.trackBuckets;
    const props = [...this.game.props.all()].map((p) => [p.x, p.z]);
    const blocked = (x: number, z: number) => nearTrack(track, x, z, TOUCH_TRACK_CLEARANCE) || props.some(([px, pz]) => Math.abs(px - x) < 40 && Math.abs(pz - z) < 40);
    if (this.game.touches.sync(land, key, this.game.touchLevel, blocked)) this.game.invalidate();
    this.game.touches.setMark(land.firstTrain, (x, z) => hillsOf(land.grid).groundAt(x, z));
  }

  /**
   * The first train's marker: the first time an engine runs on this map (a frame where trains moved and one has its
   * lever on), where it is. A map with trains running before markers were made gets none (null).
   */
  noteFirstTrain(): void {
    const land = this.game.landscape;
    if (land.firstTrain !== undefined) return;
    const snap = this.game.snapshot;
    for (let i = 0; i < snap.count; i++) {
      if (snap.levers[i] === 0 || snap.derailed[i]) continue;
      const o = i * 6;
      const g = land.grid;
      const track = this.game.landscapeView.trackBuckets;
      // (On plain ground if a side has it, else anywhere but on a platform; never on other track.)
      const open = (x: number, z: number) => {
        if (nearTrack(track, x, z, 16) || land.towns.some((t) => inStationFootprint(t.station, x, z, 2))) return 0;
        const i = g.cellAtWorld(x, z);
        return i >= 0 && g.surface[i] === SURF_GRASS && g.feature[i] === FEAT_NONE ? 2 : 1;
      };
      land.firstTrain = firstTrainMark(snap.transforms[o], snap.transforms[o + 2], snap.transforms[o + 3], open);
      this.game.touches.setMark(land.firstTrain, (x, z) => hillsOf(land.grid).groundAt(x, z));
      this.game.invalidate();
      return;
    }
  }

  /**
   * The big stations' guards and departure boards: put on (or taken off) as those pieces come, go or move, and their
   * boards' rows worked out again when a routed train's next stop changes. Idle, two comparisons.
   */
  syncStations(): void {
    const pieces = this.game.layout.revision;
    const next = this.game.economy.nextVersion;
    if (pieces === this.piecesFrom && next === this.nextFrom) return;
    if (pieces !== this.piecesFrom) {
      const bigs = [];
      for (const id of this.game.layout.pieceIds()) {
        const p = this.game.layout.getPiece(id)!;
        if (BIG_STATIONS.has(p.type)) bigs.push({ id, type: p.type, flipped: p.flipped, pose: p.pose, y: p.y });
      }
      if (this.game.stationTouches.syncBigs(bigs)) this.game.invalidate();
    }
    this.piecesFrom = pieces;
    this.nextFrom = next;
    const ids = this.game.stationTouches.bigPieces();
    if (ids.length === 0) return;
    let names: Map<number, string> | null = null;
    for (const id of ids) {
      const d = this.game.economy.depotAtPiece(id);
      if (d) names ??= new Map(routeStops(this.game.world).map((s) => [s.depotId, s.name]));
      const rows = d ? departures(this.game.economy, d.id, (to) => names!.get(to) ?? "?") : [];
      if (this.game.stationTouches.setBoard(id, rows)) this.game.invalidate();
    }
  }

  /**
   * The line pegs on the towns' name boards (spec 2026-12-10-station-line-pegs.md), painted again only when the lines
   * changed (`Economy.linesVersion`), a town's station did, or the signs were made again (a new map or a load): a few
   * numbers compared a frame, nothing else. A new picture casts no new shadow: `redraw()`, not `invalidate()`.
   */
  paintLinePegs(): void {
    const f = this.pegsFrom;
    const version = this.game.economy.linesVersion;
    if (f.version === version && f.economy === this.game.economy && f.view === this.game.landscapeView && f.stations === this.game.stations.size) return;
    this.pegsFrom = { version, economy: this.game.economy, view: this.game.landscapeView, stations: this.game.stations.size };
    const calls = callsAt(this.game.economy);
    let painted = false;
    for (const t of this.game.landscape.towns) {
      const piece = this.game.stations.get(t.id);
      const depot = piece === undefined ? undefined : this.game.economy.depotAtPiece(piece);
      const colours = depot ? calls.get(depot.id) : undefined;
      if (this.game.landscapeView.setSignPegs(t.id, colours ? pegRow(colours.map((l) => l.colour), BOARD_PEGS) : null)) painted = true;
    }
    if (painted) this.game.redraw();
  }
}

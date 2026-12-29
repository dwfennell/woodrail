import { Spherical, Vector3 } from "three";
import { goalMarks } from "../render/goal-marks";
import type { Hud } from "../ui/hud";
import { MapView } from "../ui/map-view";
import { fitToRect } from "./camera-director";
import { MAX_DISTANCE, MIN_PITCH, type Game } from "./game";
import { mapFramePoints, mapMarkers, ruinMarkers, ruinMarkersKey, type MapMarker } from "./map-markers";
import { harbourStranded } from "./map-sites";
import { callsAt, type LineCall } from "./line-pegs";
import type { Economy } from "../economy";
import type { Progress } from "./progress";
import type { TownLife } from "./town-life";
import { tr } from "../i18n";

/** How long the map's view stays still before a toast refits to it (QA: not mid-gesture, a finger resting a moment). */
const MAP_STILL_MS = 100;
/**
 * And for this many ticks: on a slow device a frame alone can outlast `MAP_STILL_MS`, so one tick between a gesture's
 * moves read as still (QA, SwiftShader: 3-10 refits a gesture).
 */
const MAP_STILL_TICKS = 3;
/** The map view's tilt: near straight down. */
const MAP_PHI = 0.22;

export interface MapViewHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly progress: () => Progress;
  readonly townLife: () => TownLife;
  readonly isPlanning: () => boolean;
  readonly planningState: () => { engine: number; line: number; fromLines: boolean };
  readonly setPlanning: (on: boolean, frame?: boolean) => void;
  readonly openLineSheet: (lineId: number, opts?: { fromLines?: boolean }) => void;
  readonly resumeEnginePlanning: (engine: number) => void;
  readonly closeLines: () => void;
  readonly closeExpanding: () => void;
  readonly closeBoard: () => void;
  readonly clearSelection: () => void;
  readonly openRuin: (ruin: number) => void;
}

/**
 * The map view (Game mode): the whole land from above, with what each town wants and each depot holds,
 * camera glide & return, ruin markers caching, and settle detection for toasts.
 */
export class MapViewController {
  private readonly view: MapView;
  /** Where the camera was before the map opened, to go back to. */
  private mapReturn: { target: Vector3; distance: number; phi: number; theta: number } | null = null;
  private refreshedAt = 0;
  /** The map's view as last seen (camera, target), and whether it has moved since a toast was last fitted to it. */
  private readonly viewSeen = [NaN, NaN, NaN, NaN, NaN];
  private moving = false;
  private movedAt = 0;
  private stillTicks = 0;
  /** Planning a route when the map opened: the engine/line, so planning goes on when it closes. */
  private planAfterMap: { engine: number; line: number; fromLines: boolean } | null = null;
  private ruinMarks: { key: string; markers: MapMarker[] } = { key: "", markers: [] };
  /** The lines calling at each stop (the labels' pegs), worked out again only when the lines change. */
  private calls: { economy: Economy | null; version: number; at: Map<number, LineCall[]> } = { economy: null, version: -1, at: new Map() };
  private readonly mapPoint = new Vector3();

  constructor(private readonly host: MapViewHost) {
    this.view = new MapView(host.hud.root, {
      go: (m) => this.goToMarker(m),
      close: () => this.close(true, true),
      handoff: (down) => host.game.canvas.dispatchEvent(down),
    });
  }

  get open(): boolean {
    return this.view.open;
  }

  get settled(): boolean {
    return this.view.open && !this.moving;
  }

  toggle(): void {
    if (this.view.open) this.close(true, true);
    else this.openMap();
  }

  openMap(): void {
    const { game, hud } = this.host;
    // The map is how to find a far place while planning (the hint says to tap places on the map): planning waits.
    this.planAfterMap = this.host.isPlanning() ? this.host.planningState() : null;
    if (this.host.isPlanning()) this.host.setPlanning(false);
    // (Planning, a place picked here is gone to; it's added with a tap there, as any stop.)
    this.view.setHint(this.planAfterMap ? tr("Tap a place to go there, then tap it to add it") : null);
    this.host.closeLines();
    this.host.closeExpanding();
    this.host.closeBoard();
    this.host.clearSelection();
    hud.hideCards();
    game.follow(-1);
    const c = game.controls;
    const sph = new Spherical().setFromVector3(game.camera.position.clone().sub(c.target));
    this.mapReturn = { target: c.target.clone(), distance: sph.radius, phi: sph.phi, theta: sph.theta };
    this.view.setOpen(true);
    hud.setMapOpen(true);
    // (Moving till the glide lands and the view stays still a moment: `settled` false from the start.)
    this.moving = true;
    game.steepAllowed = true;
    // Every place marked on the player's land (its ruins too), fitted between the map's bars (where the labels and badges
    // go), as far out as the camera may go: on a big map they can't all be, and a drag pans to the rest (QA: on 22 plots
    // the view sat on the land's middle, the bars not allowed for, and no harbour on the coast was in view).
    const r = game.canvas.getBoundingClientRect();
    const band = this.view.band();
    const room = { left: 0, right: r.width, top: band.top - r.top, bottom: band.bottom - r.top };
    const pts = mapFramePoints(this.currentMarkers(), game.landscape.grid.extent()).map((q) => new Vector3(q.x, 0, q.z));
    const fit = fitToRect(pts, game.camera, MAP_PHI, sph.theta, room, r.width, r.height, 24, 0, MAX_DISTANCE);
    game.director.glideTo(fit.target, fit.distance, { phi: MAP_PHI, duration: 0.9 });
    this.refresh();
    game.invalidate();
  }

  /** Close the map; `back` glides to where the camera was. */
  close(back: boolean, resume = false): void {
    if (!this.view.open) return;
    const { game, hud } = this.host;
    this.view.setOpen(false);
    hud.setMapOpen(false);
    game.steepAllowed = false;
    if (back && this.mapReturn) {
      const r = this.mapReturn;
      game.director.glideTo(r.target, r.distance, { phi: r.phi, theta: r.theta, duration: 0.9 });
    } else if (!game.director.busy) {
      // Left where the map looked (nearly straight down): eased up to the pitch cap, not snapped there by the controls.
      const sph = new Spherical().setFromVector3(game.camera.position.clone().sub(game.controls.target));
      if (sph.phi < MIN_PITCH) game.director.glideTo(game.controls.target.clone(), sph.radius, { phi: MIN_PITCH, duration: 0.5 });
    }
    this.mapReturn = null;
    game.invalidate();
    // Back to planning, the engine's card (its bar) as it was; the view where the map left it (a town picked there).
    // (Only when it's the player closing it, or picking a place on it: not the title, the board or the lines opening.)
    const was = this.planAfterMap;
    this.planAfterMap = null;
    if (was && resume) {
      if (was.engine === -1) {
        this.host.openLineSheet(was.line, { fromLines: was.fromLines });
        return;
      }
      this.host.resumeEnginePlanning(was.engine);
    }
  }

  private goToMarker(m: MapMarker): void {
    const { game } = this.host;
    this.close(false, true);
    game.director.glideTo(new Vector3(m.x, 0, m.z), 1000, { phi: 0.95, duration: 1, inRoom: true });
    if (m.kind === "town") game.flourishes.add(game.landscapeView.flash([Number(m.key.split(":")[1])]));
    else {
      const i = game.landscape.grid.cellAtWorld(m.x, m.z);
      const marks = goalMarks(game.scene, [{ x: m.x, y: i < 0 ? 0 : game.landscape.grid.groundY(i), z: m.z }]);
      if (marks) game.flourishes.add(marks);
    }
    // An old industry's ruin on the player's land: its card, as a tap on the ruin opens it (on the land around, a ruin
    // isn't tappable: it's only gone to).
    if (m.ruin !== undefined) this.host.openRuin(m.ruin);
  }

  /**
   * The ruins' markers, made again only when the ruins shown, the land's squares (a stranded harbour's water) or which
   * of their blueprints are learned change.
   */
  private mapRuinMarkers(): MapMarker[] {
    const progress = this.host.progress();
    const learned = (id: string) => progress.learned.has(id);
    const land = this.host.game.landscape;
    const key = ruinMarkersKey(this.host.game.ruinsVersion, learned, land.grid.revision);
    if (key !== this.ruinMarks.key) this.ruinMarks = { key, markers: ruinMarkers(this.host.game.ruinsShown, learned, (s) => harbourStranded(land, s)) };
    return this.ruinMarks.markers;
  }

  private currentMarkers(): MapMarker[] {
    const townLife = this.host.townLife();
    const economy = this.host.game.economy;
    if (this.calls.economy !== economy || this.calls.version !== economy.linesVersion) this.calls = { economy, version: economy.linesVersion, at: callsAt(economy) };
    return [...mapMarkers(this.host.game.world, (id) => townLife.status(id), this.calls.at), ...this.mapRuinMarkers()];
  }

  refresh(): void {
    this.refreshedAt = performance.now();
    this.view.show(this.currentMarkers());
    this.place();
  }

  private place(): void {
    const { game } = this.host;
    const rect = game.canvas.getBoundingClientRect();
    this.view.place((x, z) => {
      this.mapPoint.set(x, 0, z).project(game.camera);
      if (this.mapPoint.z > 1 || Math.abs(this.mapPoint.x) > 1.1 || Math.abs(this.mapPoint.y) > 1.1) return null;
      return { x: rect.left + ((this.mapPoint.x + 1) / 2) * rect.width, y: rect.top + ((1 - this.mapPoint.y) / 2) * rect.height };
    });
  }

  /** Per-frame update while the map view is open (or reset when shut). */
  tick(now: number): void {
    const { game, hud } = this.host;
    if (this.view.open) {
      if (now - this.refreshedAt > 1000) this.refresh();
      else this.place();
      // The view has stopped moving, and stayed still a moment (the glide to the whole map landed, however long it
      // took; a pan, pinch or fling done): the labels are where they'll stay, laid out afresh, and a toast up keeps clear of them there. (Five
      // numbers compared a tick, only while the map's open.)
      const cam = game.camera.position;
      const tgt = game.controls.target;
      const v = this.viewSeen;
      if (v[0] !== cam.x || v[1] !== cam.y || v[2] !== cam.z || v[3] !== tgt.x || v[4] !== tgt.z) {
        v[0] = cam.x;
        v[1] = cam.y;
        v[2] = cam.z;
        v[3] = tgt.x;
        v[4] = tgt.z;
        this.moving = true;
        this.movedAt = now;
        this.stillTicks = 0;
      } else if (this.moving && !game.director.busy && ++this.stillTicks >= MAP_STILL_TICKS && now - this.movedAt >= MAP_STILL_MS) {
        this.moving = false;
        this.refresh();
        hud.mapSettled();
      }
    } else {
      // (Forgotten while it's shut: opened again, the view counts as moved, and settles once.)
      this.moving = false;
      this.viewSeen[0] = NaN;
    }
  }
}

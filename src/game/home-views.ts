import { Spherical, Vector3 } from "three";
import { pieceCentre } from "../editor/editor";
import { tr } from "../i18n";
import { goalLabels } from "../render/goal-marks";
import { connectorRef, createWorldConnector, getPieceDef } from "../track";
import type { AppContext } from "./app-context";
import { fitToRect, frameAlong } from "./camera-director";
import { loadLastBuilt } from "./modes";
import { GOAL_MARGIN } from "./tips-controller";

/** How far (mm) the opening view stands from where track was last built: the middle of the zoom range. */
const OPENING_DISTANCE = 1000;

/** What the views need of `boot()` beyond the shared context: which pieces are the map's own (stations, depots, ruins). */
export interface HomeViewsHost extends AppContext {
  readonly isFixedPiece: (id: number) => boolean;
}

/**
 * The two views that take the player to their railway, pulled out of `main.ts`: the opening view (as a game opens, a
 * map is made or the starter put back), slid sideways to keep the first towns' old ruins on screen, and the brand's
 * Back to the railway (all the track laid, framed in the room the HUD leaves). Each worked out once, when asked.
 */
export class HomeViews {
  constructor(private readonly host: HomeViewsHost) {}

  /**
   * Back to the player's railway (the brand tapped): all the track they've laid, framed (or, before any, the first two
   * towns), keeping the way the view faces.
   */
  home(): void {
    const { game, hud, isFixedPiece } = this.host;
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

  /**
   * The opening view: a medium view of where track was last put down (else of the track built so far) or, on a bare
   * map, the first two towns (in Game mode, with a hint to join them: Sandbox has no goals).
   */
  opening(): void {
    const { game, hud, isFixedPiece } = this.host;
    const mode = this.host.mode();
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
    this.keepStartRuinsInView([a.station, b.station]);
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
        if (game.layout.pieceCount === game.stations.size + game.depots.size) hud.toast(tr("Join {a} and {b} with track||two towns", { a: a.name, b: b.name }), false, 6000);
      }, 1200);
    }
  }
  /**
   * The opening view slid sideways (not drawn back) just enough that the old industries' ruins by the first towns are
   * on the screen whole, their yards and buildings, if the towns' stations (`keep`) stay on it too. QA, 390 × 844: the
   * starter's old farm stood at the screen's left edge, half off it. A few points projected, once, at the start.
   */
  private keepStartRuinsInView(keep: readonly { x: number; z: number }[]): void {
    const { game } = this.host;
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
}

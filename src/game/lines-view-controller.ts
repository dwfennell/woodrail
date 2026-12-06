import type { Vector3 } from "three";
import { GOODS_ICON } from "../economy/cargo";
import { ribbonScale, RouteView, type DiscSpec, type RibbonSpec } from "../render/route-view";
import type { Cursor } from "../sim";
import type { Layout } from "../track";
import type { Hud } from "../ui/hud";
import { LinesView } from "../ui/lines-view";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import { HEALTH_WORDS, type LineHealth } from "./line-health";
import { loadsWords } from "./line-sheet-text";
import { legStop, trainsOn, turnTrains, type NotTurned } from "./lines";
import type { GameMode } from "./modes";
import type { Progress } from "./progress";
import { legFromCursor, viaLegs } from "./route-path";
import { lostStopName, routeStops } from "./route-stops";

export interface LinesViewHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly interaction: Interaction;
  readonly mode: () => GameMode;
  readonly progress: () => Progress;
  readonly openLineSheet: (lineId: number, opts?: { fromLines?: boolean; tab?: "stops" | "trains" }) => void;
  readonly setPlanning: (on: boolean, frame?: boolean) => void;
  readonly closeMap: () => void;
  readonly routeChanged: () => void;
  readonly clearRouteShown: () => void;
  readonly scheduleSave: () => void;
  readonly pieceSpot: (pieceId: number) => Vector3 | null;
  readonly trainSpot: (carId: number) => Vector3 | null;
  readonly trainFront: (carId: number) => Cursor | null;
  readonly frameInRoom: (points: Vector3[], minDistance: number) => void;
  readonly healthOf: (id: number) => LineHealth;
}

/**
 * The Lines list view (`☰ Lines`), all-lines ribbon overlay on the map, depot-card route chips
 * ("Lines here" + "New route from here"), and ring-reversal turn-round notes.
 */
export class LinesViewController {
  private readonly view: LinesView;
  private allLines: RouteView | null = null;
  private allLinesLayout: Layout | null = null;
  private allLinesKey = "";
  private placeRoutesKey = "";
  private linesAt = 0;
  private linesKey = "";

  /**
   * Lines reversed on a ring whose trains couldn't all be turned round (they keep their way, the long way round to each
   * stop): which, and why, said under the line in the Lines view until they're turned or its stops change.
   */
  readonly lineNotes = new Map<number, { order: string; engines: number[]; text: string }>();

  constructor(private readonly host: LinesViewHost) {
    this.view = new LinesView(host.hud.root, {
      open: (id) => host.openLineSheet(id, { fromLines: true, tab: trainsOn(host.game.economy, id).length === 0 ? "trains" : "stops" }),
      turnRound: (id) => {
        const note = this.lineNotes.get(id);
        if (!note) return;
        const r = turnTrains(host.game.economy, id, note.engines);
        if (r.stuck.length === 0) {
          this.lineNotes.delete(id);
          host.hud.toast(r.turned.length === 1 ? "Turned round: it runs the line's way now" : "Turned round: they run the line's way now", false, 2500);
        } else {
          this.lineNotes.set(id, { ...note, engines: r.stuck.map((s) => s.engine), text: this.notTurnedText(r.stuck) });
          host.hud.toast("Still no way to turn it round: see why under the line", false, 2500);
        }
        this.linesChanged();
      },
      // (A line needs no train: it's made at its first place tapped, and trains are put on it from its Trains tab.)
      newLine: () => host.openLineSheet(-1, { fromLines: true }),
      learnMore: () => host.hud.showExplainer("routes"),
      close: () => this.close(),
    });
  }

  get open(): boolean {
    return this.view.open;
  }

  get sharedLength(): number {
    return this.allLines?.sharedLength ?? 0;
  }

  linesChanged(): void {
    this.host.routeChanged();
    this.host.clearRouteShown();
    this.allLinesKey = "";
    this.host.scheduleSave();
  }

  /** A line's places (its stops' pieces), on the ground. */
  linePlaces(id: number): Vector3[] {
    const { game } = this.host;
    return (game.economy.lines.get(id)?.stops ?? []).flatMap((st) => {
      const p = this.host.pieceSpot(game.economy.depot(st.depotId)?.pieceId ?? -1);
      return p ? [p] : [];
    });
  }

  /**
   * The engines on the track that run no line (one a train), nearest `near` first (each its nearest point), those
   * `ok` allows.
   */
  freeTrains(ok: (engine: number) => boolean, near: readonly Vector3[]): number[] {
    const { game } = this.host;
    const out: { e: number; d: number }[] = [];
    for (const t of game.sim.trains()) {
      const engine = t.cars.find((c) => c.kind === "engine");
      if (t.derailed || !engine || game.economy.lineIdOf.has(engine.id) || !ok(engine.id)) continue;
      const at = this.host.trainSpot(engine.id);
      out.push({ e: engine.id, d: at && near.length > 0 ? Math.min(...near.map((p) => p.distanceTo(at))) : 0 });
    }
    return out.sort((a, b) => a.d - b.d).map((x) => x.e);
  }

  /** This engine's card, planning its line (with `first` as its first stop, if given): from a place or Lines. */
  planFor(engine: number, first = -1): void {
    this.close();
    this.host.interaction.openEngineCard(engine);
    requestAnimationFrame(() => {
      if (this.host.interaction.openEngineCarId !== engine) return;
      this.host.setPlanning(true);
      if (first !== -1) this.host.interaction.onPickPlace?.(first);
    });
  }

  /**
   * The open place's card (a station's or depot's): the lines calling there, a tap opening one's train, and "New route
   * from here", the nearest free train track leads from planning a route with this place first (audit F12: a route
   * could only be started from a train). Drawn when what it shows changes; a key a frame.
   */
  showPlaceRoutes(): void {
    const { game, hud, interaction } = this.host;
    const id = interaction.openDepotId;
    const box = hud.depotRoutes;
    const allowed = this.host.mode() === "sandbox" || this.host.progress().learned.has("routes");
    const d = id === -1 ? undefined : game.economy.depot(id);
    if (!d || !allowed) {
      if (this.placeRoutesKey !== "") box.hidden = true;
      this.placeRoutesKey = "";
      return;
    }
    // (A town's card has New route on its Station tab, and its lines there: no row of its own.)
    if (d.role === "town" && interaction.townCard) {
      if (this.placeRoutesKey !== "") box.hidden = true;
      this.placeRoutesKey = "";
      return;
    }
    const calling = [...game.economy.lines.values()].filter((l) => l.stops.some((st) => st.depotId === id));
    const key = `${id}:${calling.map((l) => `${l.id}${l.colour}${l.name}`).join(",")}`;
    if (key === this.placeRoutesKey && !box.hidden) return;
    this.placeRoutesKey = key;
    box.innerHTML = "";
    box.hidden = false;
    // (A town's ledger lists its lines already: there, only New route.)
    if (calling.length > 0 && !(d.role === "town" && interaction.townCard)) {
      box.append(Object.assign(document.createElement("span"), { className: "route-hint", textContent: "Lines here:" }));
      for (const l of calling) {
        const b = document.createElement("button");
        b.className = "chip text route-join-line";
        b.textContent = l.name;
        b.title = `Open a ${l.name} train's card`;
        b.style.setProperty("--line", l.colour);
        b.addEventListener("click", () => {
          const engine = trainsOn(game.economy, l.id).find((e) => game.sim.findCar(e));
          if (engine !== undefined) interaction.openEngineCard(engine);
        });
        box.append(b);
      }
    }
    const add = document.createElement("button");
    add.className = "chip text route-new-here";
    add.textContent = "New route from here";
    add.title = "The nearest train with no line plans a route, starting here";
    add.addEventListener("click", () => this.newRouteFrom(id));
    box.append(add);
  }

  /** New route from place `id`: the nearest free train that can reach it plans a route with it first; else a line of its own. */
  newRouteFrom(id: number): void {
    const { game, interaction } = this.host;
    const d = game.economy.depot(id);
    if (!d) return;
    const piece = d.pieceId;
    const spot = this.host.pieceSpot(piece);
    const tracks = game.economy.reachableTracks(d);
    const engine = this.freeTrains(
      (e) => {
        const front = this.host.trainFront(e);
        return !!front && tracks.some((p) => legFromCursor(game.layout, front, p) !== null);
      },
      spot ? [spot] : [],
    )[0];
    // (No free train can reach it: a line of its own, starting here, to put a train on later.)
    if (engine === undefined) {
      this.host.openLineSheet(-1);
      interaction.onPickPlace?.(id);
      return;
    }
    this.planFor(engine, id);
  }

  openLines(): void {
    const { game, hud, interaction } = this.host;
    this.host.closeMap();
    this.host.setPlanning(false);
    interaction.clearSelection();
    hud.hideCards();
    this.view.setOpen(true);
    hud.setLinesOpen(true);
    this.show();
    // Every line's places in view.
    const places = [...game.economy.lines.keys()].flatMap((id) => this.linePlaces(id));
    if (places.length > 1) requestAnimationFrame(() => this.host.frameInRoom(places, 600));
    game.invalidate();
  }

  close(): void {
    if (!this.view.open) return;
    this.view.setOpen(false);
    this.host.hud.setLinesOpen(false);
    this.allLines?.clear();
    this.allLinesKey = "";
    this.host.game.invalidate();
  }

  /** A line's stops, as a key (a note stands while it's the same). */
  stopOrder(id: number): string {
    return this.host.game.economy.lines.get(id)?.stops.map((s) => s.depotId).join(",") ?? "";
  }

  /** Why trains on a ring weren't turned round, in a sentence (`turnTrains`). */
  notTurnedText(stuck: readonly { engine: number; why: NotTurned; by: number | null }[]): string {
    const { game } = this.host;
    const who = (e: number) => game.sim.nameOf(e);
    const one = stuck[0];
    const why = (s: (typeof stuck)[number]): string => {
      if (s.why === "derailed") return "is off the track";
      if (s.why === "riding") return "is on a lift or turntable";
      const by = s.by === null ? undefined : game.sim.getTrain(s.by)?.cars.find((c) => c.kind === "engine");
      return by ? `has ${who(by.id)} too close behind to turn round` : "has no room to turn round";
    };
    if (stuck.length === 1) return `${who(one.engine)} ${why(one)}: on this ring it goes the long way round to each stop until it's turned.`;
    return `${stuck.map((s) => who(s.engine)).join(" and ")} couldn't be turned round (${who(one.engine)} ${why(one)}): on this ring they go the long way round to each stop until they're turned.`;
  }

  /** Each frame: the menu's Lines item, and the open view's list and ribbons (redrawn only when they change). */
  show(): void {
    const { game, hud, interaction } = this.host;
    const allowed = this.host.mode() === "sandbox" || this.host.progress().learned.has("routes");
    // (With no lines yet too: + New line is there, and a line needs no train.)
    hud.setLinesAvailable(allowed);
    if (!this.view.open) return;
    // A train's card opened (a tap on the map): the view gives way to it.
    if (interaction.openEngineCarId !== -1 || !allowed) {
      this.close();
      return;
    }
    const lines = [...game.economy.lines.values()];
    // (A note stands while the line's stops are as Reverse left them and a train it names is still on it.)
    if (this.lineNotes.size > 0)
      for (const [id, n] of this.lineNotes) if (n.order !== this.stopOrder(id) || !n.engines.some((e) => game.economy.lineIdOf.get(e) === id)) this.lineNotes.delete(id);
    // (Health and goods at most twice a second: a train's state changes as it runs, the list needn't keep up per frame.)
    const now = performance.now();
    if (now - this.linesAt > 500 || this.linesKey !== `${lines.length}|${game.economy.plansVersion}|${game.economy.lineIdOf.size}`) {
      this.linesAt = now;
      this.linesKey = `${lines.length}|${game.economy.plansVersion}|${game.economy.lineIdOf.size}`;
      const names = routeStops(game.world);
      const nameOf = (id: number) => names.find((st) => st.depotId === id)?.name ?? lostStopName(game.world, id);
      this.view.show(
        lines.map((l) => {
          const health = this.host.healthOf(l.id);
          const goods = [...new Set(game.economy.routePlan(l.stops).flatMap((p) => p.picks))];
          return {
            id: l.id,
            name: l.name,
            colour: l.colour,
            stops: l.stops.map((st) => nameOf(st.depotId)),
            trains: trainsOn(game.economy, l.id).length,
            carries: goods
              .slice(0, 4)
              .map((k) => GOODS_ICON[k])
              .join(""),
            health,
            healthWords: HEALTH_WORDS[health],
            loads: loadsWords(game.economy.lineLoadsLately(l.id)),
            ...(this.lineNotes.has(l.id) ? { note: this.lineNotes.get(l.id)!.text } : {}),
          };
        }),
      );
    }
    // (Ribbons at least 4 px wide however far out the view is: audit F9, at the Lines view's framing a 14 mm ribbon was
    // under a pixel. In steps, so a zoom rebuilds them only when it crosses one.)
    const scale = ribbonScale(game.camera.position.distanceTo(game.controls.target), game.canvas.clientHeight || 1, game.camera.fov);
    // (Discs that would overlap fan out as the view moves: cheap, and only when it has.)
    if (this.allLines && this.allLinesKey !== "" && this.allLines.fan(game.camera, game.canvas.clientHeight)) game.invalidate();
    const key = `${scale}|${game.trackVersion}|${game.layout.switchesVersion}.${game.layout.signalsVersion}|${lines.map((l) => `${l.id}${l.colour}:${l.stops.map((st) => `${st.depotId}${st.via ? `.${st.via.join(".")}` : ""}`).join(",")}`).join("|")}`;
    if (key === this.allLinesKey) return;
    this.allLinesKey = key;
    if (!this.allLines || this.allLinesLayout !== game.layout) {
      if (this.allLines) {
        game.scene.remove(this.allLines.group);
        this.allLines.dispose();
      }
      this.allLines = new RouteView(game.layout, game.mats);
      this.allLinesLayout = game.layout;
      this.allLines.group.name = "all-lines";
      game.scene.add(this.allLines.group);
    }
    const ribbons: RibbonSpec[] = [];
    // Each line's stops, numbered in its colour (one disc a place: a place two lines call at shows both, fanned out).
    const discs: DiscSpec[] = [];
    for (const l of lines)
      l.stops.forEach((st, k) => {
        const piece = game.economy.depot(st.depotId)?.pieceId ?? -1;
        if (piece !== -1 && game.layout.getPiece(piece) && !discs.some((d) => d.pieceId === piece && d.colour === l.colour)) discs.push({ pieceId: piece, label: `${k + 1}`, colour: l.colour, state: "stop" });
      });
    for (const l of lines) {
      // (By its via points, and the ways its trains keep.)
      const stops = l.stops.flatMap((st) => {
        const d = game.economy.depot(st.depotId);
        return d ? [legStop(game.economy, d, st.via)] : [];
      });
      for (const leg of viaLegs(game.layout, stops, undefined, game.economy.router.ways.of(l.id))) if (leg) ribbons.push({ runs: leg, colour: l.colour });
    }
    this.allLines.show(ribbons, discs, [], scale);
    game.invalidate();
  }
}

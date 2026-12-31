import { lineLabel } from "./line-name";
import type { Vector3 } from "three";
import { CARRIES, GOODS_ICON } from "../economy/cargo";
import { ribbonScale, RouteView, type DiscSpec, type RibbonSpec } from "../render/route-view";
import type { Cursor, Train } from "../sim";
import type { Layout } from "../track";
import type { Hud } from "../ui/hud";
import { LinesView } from "../ui/lines-view";
import { carStrip, fillStrip } from "../ui/train-strip";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import { carDetails, linesHere, STRIP_CARS, type HereLineIn, type HereRow, type HereTrainIn } from "./lines-here";
import { HEALTH_WORDS, type LineHealth } from "./line-health";
import { loadsWords } from "./line-sheet-text";
import { legStop, trainsOn, turnTrains, type NotTurned } from "./lines";
import type { GameMode } from "./modes";
import type { Progress } from "./progress";
import { legFromCursor, viaLegs } from "./route-path";
import { stripCars } from "./train-strip";
import { lostStopName, routeStops } from "./route-stops";
import { tr, say } from "../i18n";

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
 * ("Lines here", a row a line with its trains, + "New route from here"), and ring-reversal turn-round notes.
 */
export class LinesViewController {
  private readonly view: LinesView;
  private allLines: RouteView | null = null;
  private allLinesLayout: Layout | null = null;
  private allLinesKey = "";
  /** The ribbons and discs as last drawn, "" for none: worked out again and come out the same, they aren't built again. */
  private allLinesDrawn = "";
  private placeRoutesKey = "";
  /** "Lines here": the place it's drawn for, the train whose cars are open under its row (-1: none), and its loads' stamp. */
  private hereDepot = -1;
  private hereTrain = -1;
  private hereLoads = -1;
  /** The lines calling at the open place, found again each frame for its key (one set, kept). */
  private readonly hereCalling = new Set<number>();
  /** Each train's strip in the drawn rows, by engine: loads are written into them in place. */
  private readonly hereStrips = new Map<number, HTMLElement>();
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
          host.hud.toast(r.turned.length === 1 ? tr("Turned round: it runs the line's way now") : tr("Turned round: they run the line's way now"), false, 2500);
        } else {
          this.lineNotes.set(id, { ...note, engines: r.stuck.map((s) => s.engine), text: this.notTurnedText(r.stuck) });
          host.hud.toast(tr("Still no way to turn it round: see why under the line"), false, 2500);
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
   * The open place's card (a station's or depot's): "Lines here", one row per line calling there (`linesHere`): its
   * name (a tap opens the line), its stops, its trains as chips with their cars as a strip of icons, a chip's tap
   * opening what each car holds under the row; lines with no train after, quieter, with + Train. Then "New route from
   * here", the nearest free train track leads from planning a route with this place first (audit F12). Drawn when
   * what it shows changes (`placeRoutesHash`); loads changing (`loadsVersion`), only the strips' badges written in
   * place and an open train's detail.
   */
  showPlaceRoutes(): void {
    const { game, hud, interaction } = this.host;
    const id = interaction.openDepotId;
    const box = hud.depotRoutes;
    const allowed = this.host.mode() === "sandbox" || this.host.progress().learned.has("routes");
    const d = id === -1 ? undefined : game.economy.depot(id);
    // (A town's card has New route on its Station tab, and its lines there: no row of its own.)
    if (!d || !allowed || (d.role === "town" && interaction.townCard)) {
      if (this.placeRoutesKey !== "") box.hidden = true;
      this.placeRoutesKey = "";
      this.hereTrain = -1;
      return;
    }
    if (this.hereDepot !== id) {
      this.hereDepot = id;
      this.hereTrain = -1;
    }
    const key = `${id}:${this.placeRoutesHash(id)}:${this.hereTrain}`;
    if (key === this.placeRoutesKey && !box.hidden) {
      // (Only loads changed: the strips' badges written in place, and an open train's detail said again.)
      if (this.hereLoads !== game.economy.loadsVersion) this.showHereLoads();
      return;
    }
    this.placeRoutesKey = key;
    box.innerHTML = "";
    box.hidden = false;
    this.hereStrips.clear();
    this.hereLoads = game.economy.loadsVersion;
    const rows = linesHere(id, this.hereLines(id));
    if (this.hereTrain !== -1 && !rows.some((r) => r.trains.some((t) => t.engine === this.hereTrain))) this.hereTrain = -1;
    if (rows.length > 0) {
      box.append(Object.assign(document.createElement("div"), { className: "route-hint here-title", textContent: tr("Lines here") }));
      const list = document.createElement("div");
      list.className = "here-rows";
      for (const r of rows) list.append(this.hereRow(r));
      box.append(list);
    }
    const add = document.createElement("button");
    add.className = "chip text route-new-here";
    add.textContent = tr("New route from here");
    add.title = tr("The nearest train with no line plans a route, starting here");
    add.addEventListener("click", () => this.newRouteFrom(id));
    box.append(add);
    if (this.hereTrain !== -1) this.showHereDetail();
  }

  /**
   * What "Lines here" shows at place `id`, as a number: the lines calling there (name, colour, stops), their trains on
   * the track and each one's cars, what the cars are set to carry, the engines' names. No allocation.
   */
  private placeRoutesHash(id: number): number {
    const { game } = this.host;
    let h = Math.imul(0x811c9dc5 ^ id, 0x01000193);
    const mix = (n: number) => (h = Math.imul(h ^ n, 0x01000193));
    const calling = this.hereCalling;
    calling.clear();
    for (const l of game.economy.lines.values()) {
      let here = false;
      for (const st of l.stops) if (st.depotId === id) here = true;
      if (!here) continue;
      calling.add(l.id);
      mix(l.id);
      mix(l.stops.length);
      for (let i = 0; i < l.name.length; i++) mix(l.name.charCodeAt(i));
      for (let i = 0; i < l.colour.length; i++) mix(l.colour.charCodeAt(i));
    }
    if (calling.size === 0) return h;
    for (const t of game.sim.trains()) {
      let on = -1;
      for (const c of t.cars) {
        const line = c.kind === "engine" ? game.economy.lineIdOf.get(c.id) : undefined;
        if (line !== undefined && calling.has(line)) on = line;
      }
      if (on === -1) continue;
      mix(on);
      // (Its cars; their loads are written in place: `showHereLoads`.)
      for (const c of t.cars) mix(c.id);
    }
    mix(game.economy.carGoodsVersion);
    mix(game.sim.namesVersion);
    return h >>> 0;
  }

  /** The lines calling at place `id`, with their trains on the track (each found once, by its first engine on the line). */
  private hereLines(id: number): HereLineIn[] {
    const { game } = this.host;
    const e = game.economy;
    const out: HereLineIn[] = [];
    for (const l of e.lines.values()) {
      if (!l.stops.some((st) => st.depotId === id)) continue;
      const trains: HereTrainIn[] = [];
      const seen = new Set<Train>();
      for (const engine of trainsOn(e, l.id)) {
        const found = game.sim.findCar(engine);
        if (!found || seen.has(found.train)) continue;
        seen.add(found.train);
        trains.push({ engine, name: game.sim.nameOf(engine) || tr("Train"), cars: stripCars(found.train.cars, e) });
      }
      out.push({ id: l.id, name: l.name, colour: l.colour, stops: l.stops, trains });
    }
    return out;
  }

  /** A line's row: its name and stops, then its trains' chips; no train, "No trains" stamped and + Train. */
  private hereRow(r: HereRow): HTMLElement {
    const row = document.createElement("div");
    row.className = r.trains.length > 0 ? "here-row" : "here-row empty";
    row.dataset.line = String(r.id);
    row.style.setProperty("--line", r.colour);
    const top = document.createElement("div");
    top.className = "here-top";
    const name = document.createElement("button");
    name.className = "here-line";
    name.title = tr("Open {name}", { name: r.name });
    name.append(Object.assign(document.createElement("span"), { className: "here-name", textContent: r.name }), Object.assign(document.createElement("span"), { className: "here-stops", textContent: r.stops }));
    name.addEventListener("click", () => this.host.openLineSheet(r.id, { tab: r.trains.length === 0 ? "trains" : "stops" }));
    top.append(name);
    if (r.trains.length === 0) {
      top.append(Object.assign(document.createElement("span"), { className: "here-none", textContent: tr("No trains") }));
      const add = document.createElement("button");
      add.className = "chip text here-add";
      add.textContent = tr("+ Train");
      add.title = tr("Put a train on {line}", { line: r.name });
      add.addEventListener("click", () => this.host.openLineSheet(r.id, { tab: "trains" }));
      top.append(add);
      row.append(top);
      return row;
    }
    row.append(top);
    const trains = document.createElement("div");
    trains.className = "here-trains";
    for (const t of r.trains) {
      const b = document.createElement("button");
      b.className = "here-train";
      b.dataset.engine = String(t.engine);
      b.title = tr("{train}: what each car holds", { train: t.label });
      b.setAttribute("aria-expanded", String(t.engine === this.hereTrain));
      if (t.engine === this.hereTrain) b.classList.add("open");
      const strip = carStrip(t.cars, { max: STRIP_CARS });
      this.hereStrips.set(t.engine, strip);
      b.append(Object.assign(document.createElement("span"), { className: "here-engine", textContent: t.name }), strip);
      b.addEventListener("click", () => {
        this.hereTrain = this.hereTrain === t.engine ? -1 : t.engine;
        this.placeRoutesKey = "";
        this.showPlaceRoutes();
      });
      trains.append(b);
    }
    row.append(trains);
    if (r.trains.some((t) => t.engine === this.hereTrain)) row.append(Object.assign(document.createElement("div"), { className: "here-detail" }));
    return row;
  }

  /** Loads changed (`loadsVersion`): each train's strip, its badges written in place, and the open train's detail. */
  private showHereLoads(): void {
    const { game } = this.host;
    this.hereLoads = game.economy.loadsVersion;
    for (const [engine, strip] of this.hereStrips) {
      const found = game.sim.findCar(engine);
      if (found) fillStrip(strip, stripCars(found.train.cars, game.economy), { max: STRIP_CARS });
    }
    if (this.hereTrain !== -1) this.showHereDetail();
  }

  /** The open train's cars and what each holds, under its row (`carDetails`), and a way to its own card. */
  private showHereDetail(): void {
    const { game, hud, interaction } = this.host;
    const box = hud.depotRoutes.querySelector<HTMLElement>(".here-detail");
    const engine = this.hereTrain;
    const found = engine === -1 ? undefined : game.sim.findCar(engine);
    if (!box || !found) return;
    const e = game.economy;
    const details = carDetails(stripCars(found.train.cars, e), (c) => CARRIES[c.kind]?.filter((k) => e.carTakes(c.id, k)) ?? []);
    box.innerHTML = "";
    const name = game.sim.nameOf(engine) || tr("Train");
    if (details.length === 0) box.append(Object.assign(document.createElement("div"), { className: "here-car", textContent: tr("No cars: an engine on its own") }));
    for (const c of details) {
      const line = document.createElement("div");
      line.className = c.full ? "here-car full" : "here-car";
      line.append(Object.assign(document.createElement("span"), { className: "here-car-name", textContent: c.name }), Object.assign(document.createElement("span"), { className: "here-car-load", textContent: c.load }));
      box.append(line);
    }
    const open = document.createElement("button");
    open.className = "chip text here-open";
    open.textContent = tr("Open {name}", { name });
    open.title = tr("{name}'s card", { name });
    open.addEventListener("click", () => {
      if (game.sim.findCar(engine)) interaction.openEngineCard(engine);
    });
    box.append(open);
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
    this.allLinesDrawn = "";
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
    const engine = who(one.engine);
    const by = one.by === null ? undefined : game.sim.getTrain(one.by)?.cars.find((c) => c.kind === "engine");
    const why =
      one.why === "derailed"
        ? tr("{engine} is off the track", { engine })
        : one.why === "riding"
          ? tr("{engine} is on a lift or turntable", { engine })
          : by
            ? tr("{engine} has {other} too close behind to turn round", { engine, other: who(by.id) })
            : tr("{engine} has no room to turn round", { engine });
    if (stuck.length === 1) return tr("{why}: on this ring it goes the long way round to each stop until it's turned.", { why });
    // (Joined "a and b and c", as it always was.)
    const engines = stuck.map((s) => who(s.engine)).reduce((a, b) => tr("{list} and {last}", { list: a, last: b }));
    return tr("{engines} couldn't be turned round ({why}): on this ring they go the long way round to each stop until they're turned.", { engines, why });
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
            name: lineLabel(l.name),
            colour: l.colour,
            stops: l.stops.map((st) => nameOf(st.depotId)),
            trains: trainsOn(game.economy, l.id).length,
            carries: goods
              .slice(0, 4)
              .map((k) => GOODS_ICON[k])
              .join(""),
            health,
            healthWords: say(HEALTH_WORDS[health]),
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
      this.allLinesDrawn = "";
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
    // (Trains throw points all the time, and a line's way hardly ever follows them: on a map of 46 lines, 16 of 17
    // rebuilds, about 200 ms each, drew the same again. Where the runs lie changes with the track, and with a deck.)
    const drawn = JSON.stringify([scale, game.trackVersion, game.layout.decksVersion, ribbons, discs]);
    if (drawn === this.allLinesDrawn) return;
    this.allLinesDrawn = drawn;
    this.allLines.show(ribbons, discs, [], scale);
    game.invalidate();
  }
}

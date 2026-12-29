import { townMoveGuard } from "./town-moves";
import type { Group } from "three";
import type { Editor } from "../editor/editor";
import { CELL, FEAT_TREE, SURF_LANE, SURF_RIVER, type LandscapeGrid, type Town } from "../landscape";
import { LandEditor, plotSlotOf } from "../landscape/edit";
import { buildingPose, looksOf } from "../props/towns";
import { moveStreet, streetFor, streetMoveMessage, streetTown, type StreetLot, type StreetMoveBlock } from "./street-moves";
import { propsInRect } from "../props/placement";
import { roadPieceGroup, roadMaterials } from "../render/dressing/roads";
import { FootprintOutline } from "../render/props/outline";
import { autoReshapes, autoShape, distinctTurns, encodeRoad, groundUnder, isAutoRoad, pieceOf, ROAD_MESSAGES, RoadPlacer, setRoadSquare, turnOf, type RoadBlock, type RoadPieceId } from "../roads";
import type { Hud } from "../ui/hud";
import type { Game } from "./game";
import { roadsAdded } from "./road-box";
import { say, tr } from "../i18n";

/** A road piece in the hand: new from the tray, or picked up off its square (`from`). */
export interface RoadDrag {
  piece: RoadPieceId;
  /** An auto road: it takes its shape from the roads around it (see `roads/auto.ts`). */
  auto: boolean;
  /** Quarter turns as held (snapping may turn it to join the roads beside it). */
  held: number;
  from: { cell: number; road: number } | null;
  /** The square it would go on (−1: none), and as what. */
  cell: number;
  road: number;
  blocked: RoadBlock | null;
  ghost: Group | null;
  ghostRoad: number;
  placer: RoadPlacer;
  overTray: boolean;
  /**
   * Game mode, a town's street being moved about its town (see street-moves.ts): its town, a checker for its new
   * square, and where it would go (worked out again only when the square under the hand changes). Reasons it can't go
   * are each told once a carry.
   */
  street?: { town: Town; editor: LandEditor; lot: StreetLot | StreetMoveBlock | null; told: Set<string> };
}

/**
 * Game mode: road squares are bought with coins (see road-box.ts). Asked before an edit (and its undo or redo) that
 * leaves more of your road squares on the map; what's bought is paid once it's down (`settle`, in main).
 */
export interface RoadTill {
  /** Why `added` more of your road squares can't go down now ("Road: needs 2🪙 more"), or null if they can. */
  refuse(added: number): string | null;
}

const OK = "#7ddc58";
const NO = "#ff4a3a";
/** How high a held piece floats above its square (mm). */
const LIFT = 6;

/**
 * Laying road pieces: a piece in the hand snaps to the square under the pointer and turns to join the roads beside
 * it; a placed piece can be selected, turned, picked up and moved, or put back in the tray. Every change is one undo
 * step (`Editor.editRoads`). Town streets are read-only: never picked, never replaced.
 */
export class RoadHand {
  readonly outline = new FootprintOutline();
  /** The selected road square, or −1. */
  selected = -1;
  /** Game mode: road squares cost coins (null: free, as in Sandbox). */
  till: RoadTill | null = null;

  constructor(
    private readonly game: Game,
    private readonly hud: Hud,
    private readonly editor: () => Editor,
    private readonly onRefused: () => void,
    private readonly onPlaced: () => void,
    /** Game mode: a town's streets can be moved about their town. */
    private readonly streetsMovable: () => boolean = () => false,
  ) {
    game.scene.add(this.outline.line);
  }

  private get grid(): LandscapeGrid {
    return this.game.landscape.grid;
  }

  /** Is there a road piece the player may pick up on square `i`? (Not a town street.) */
  pickable(i: number): boolean {
    // The player's roads are lanes; a road bridge stands over a river square.
    return (i !== -1 && this.grid.road[i] !== 0 && (this.grid.surface[i] === SURF_LANE || this.grid.surface[i] === SURF_RIVER)) || this.townStreet(i);
  }

  /** Is square `i` a town's street the player may move about its town (Game mode)? */
  townStreet(i: number): boolean {
    return i !== -1 && this.streetsMovable() && this.grid.road[i] !== 0 && streetTown(this.game.landscape, i) !== null;
  }

  private placer(): RoadPlacer {
    const g = this.game;
    return new RoadPlacer(g.landscape, g.layout, { inRect: (x0, z0, x1, z1) => propsInRect(g.props, g.propLibrary.footprint, x0, z0, x1, z1) });
  }

  /** Take a new piece (or an auto road) from the tray, held at quarter turn `held`. */
  begin(piece: RoadPieceId, held: number, auto = false): RoadDrag {
    this.clear();
    return { piece, auto, held: held & 3, from: null, cell: -1, road: 0, blocked: null, ghost: null, ghostRoad: 0, placer: this.placer(), overTray: true };
  }

  /** Pick up the piece on square `cell` (selected first): it leaves its square (for now) and goes in the hand. */
  pickUp(cell: number): RoadDrag | null {
    if (!this.pickable(cell)) return null;
    const road = this.grid.road[cell];
    const def = pieceOf(road)!;
    this.clear();
    this.hud.hideCards();
    if (this.townStreet(cell)) {
      // A town's street: it stays drawn on its square until it's put down (its houses still face it meanwhile).
      const g = this.game;
      const town = streetTown(g.landscape, cell)!;
      const editor = new LandEditor(g.landscape, g.layout, { inRect: (x0, z0, x1, z1) => propsInRect(g.props, g.propLibrary.footprint, x0, z0, x1, z1) });
      return { piece: def.id, auto: false, held: turnOf(road), from: { cell, road }, cell: -1, road, blocked: null, ghost: null, ghostRoad: 0, placer: this.placer(), overTray: false, street: { town, editor, lot: null, told: new Set() } };
    }
    this.lift(cell, 0);
    return { piece: def.id, auto: isAutoRoad(road), held: turnOf(road), from: { cell, road }, cell: -1, road, blocked: null, ghost: null, ghostRoad: 0, placer: this.placer(), overTray: false };
  }

  /** Set a square's piece outside the undo history (a piece held in the hand), and redraw it. */
  private lift(cell: number, road: number): void {
    this.grid.setRoad(cell, road, groundUnder(this.game.landscape, cell));
    this.game.roadsEdited([plotSlotOf(cell)], false);
  }

  /** A moved piece back on its square as it was, before the edit that moves it is recorded. */
  private putBack(d: RoadDrag): void {
    if (d.from && !d.street) this.lift(d.from.cell, d.from.road);
  }

  /** The hand is over square `cell` (−1: off the land), or over the tray. Cheap: a few square lookups. */
  update(d: RoadDrag, cell: number, overTray: boolean): void {
    d.overTray = overTray;
    if (overTray || cell === -1) {
      d.cell = -1;
      this.showGhost(d);
      this.outline.hide();
      this.game.invalidate();
      return;
    }
    const moved = cell !== d.cell;
    d.cell = cell;
    if (d.street) {
      const s = d.street;
      if (moved || !s.lot) s.lot = streetFor(this.game.landscape, s.town, d.from!.cell, cell, s.editor);
      const lot = s.lot;
      if (typeof lot === "string") {
        const said = streetMoveMessage(lot);
        if (!s.told.has(said)) {
          s.told.add(said);
          this.hud.toast(said);
        }
        d.road = d.from!.road;
      } else d.road = lot.roads.find(([i]) => i === cell)?.[1] ?? d.from!.road;
      this.showGhost(d);
      this.showSquare(cell, typeof lot === "string" ? NO : OK);
      this.game.invalidate();
      return;
    }
    d.road = d.auto ? autoShape(this.grid, cell, d.held) : d.placer.fit(d.piece, cell, d.held);
    let blocked = d.placer.check(cell, d.road);
    // A straight road on a station's way in turns to cross the line, if it can.
    if (blocked === "station-way" && pieceOf(d.road)?.id === "straight") {
      const across = encodeRoad("straight", turnOf(d.road) + 1, isAutoRoad(d.road));
      if (d.placer.check(cell, across) === null) {
        d.road = across;
        blocked = null;
      }
    }
    if (blocked && blocked !== d.blocked && moved) this.hud.toast(say(ROAD_MESSAGES[blocked]));
    d.blocked = blocked;
    this.showGhost(d);
    this.showSquare(cell, blocked ? NO : OK);
    this.game.invalidate();
  }

  /** Turn the piece in the hand a quarter (to the next turn that looks different). */
  turnHeld(d: RoadDrag): void {
    // (A town's street takes its shape from the streets around it.)
    if (d.street) return;
    if (d.auto) {
      // An auto road takes its shape from the roads around it: turning only matters while it stands alone.
      d.held = (d.held + 1) & 3;
      if (d.cell !== -1) this.update(d, d.cell, d.overTray);
      return;
    }
    const turns = distinctTurns(d.piece);
    const k = turns.indexOf(turnOf(d.road || encodeRoad(d.piece, d.held)));
    d.held = turns[(k + 1) % turns.length];
    // Held as turned, not re-fitted: the player chose it.
    if (d.cell !== -1) {
      d.road = encodeRoad(d.piece, d.held);
      d.blocked = d.placer.check(d.cell, d.road);
      this.showSquare(d.cell, d.blocked ? NO : OK);
      this.showGhost(d);
      this.game.invalidate();
    }
  }

  /**
   * Let go: put the piece down, or back in the tray, or refuse. A piece put down stays selected (shown by its outline,
   * to drag on or tap for its card), or with `select` false (laying one after another) doesn't.
   */
  drop(d: RoadDrag, select = true): void {
    this.removeGhost(d);
    this.outline.hide();
    this.putBack(d);
    if (d.street) {
      const lot = d.street.lot;
      if (d.overTray || d.cell === -1 || typeof lot === "string" || !lot) {
        // (A town's street can't go in the box: it's the town's.)
        if (d.cell !== -1 || d.overTray) this.onRefused();
      } else if (lot.cell !== lot.from) {
        this.moveTownStreet(d.street.town, lot);
        this.onPlaced();
      }
      this.game.invalidate();
      return;
    }
    if (d.overTray || d.cell === -1) {
      // Back in the box: a moved piece is taken away (undoably), a new one never was.
      if (d.from) this.edit([[d.from.cell, 0]]);
      this.game.invalidate();
      return;
    }
    if (d.blocked) {
      this.onRefused();
      if (d.from) this.select(d.from.cell, false);
      this.game.invalidate();
      return;
    }
    const changes: [number, number][] = [];
    if (d.from && d.from.cell !== d.cell) changes.push([d.from.cell, 0]);
    changes.push([d.cell, d.road]);
    if (!this.edit(changes)) {
      this.game.invalidate();
      return;
    }
    this.onPlaced();
    // Its card would cover where the next one goes: it's opened by a tap.
    if (select) this.select(d.cell, false);
  }

  cancel(d: RoadDrag): void {
    this.putBack(d);
    this.removeGhost(d);
    this.outline.hide();
    this.game.invalidate();
  }

  /**
   * Game mode: a town's street put down on `lot` (from `streetFor`): the streets and the town's squares change (see
   * `moveStreet`), and a house that faced its old square turns to face its new street. One undo step.
   */
  private moveTownStreet(town: Town, lot: StreetLot): void {
    const g = this.game;
    const land = g.landscape;
    const turned = lot.turns.map((t) => {
      const b = town.buildings.find((x) => x.id === t.id)!;
      const prop = [...g.props.all()].find((p) => p.building === t.id);
      return { b, front: t.front, prop, from: prop && { x: prop.x, z: prop.z, heading: prop.heading, y: prop.y } };
    });
    const looks = turned.length > 0 ? looksOf(land, town) : null;
    const slots = [...new Set([lot.from, lot.cell, ...lot.roads.map(([i]) => i)].map(plotSlotOf))];
    // (Undone or redone only while its squares are as it left them: the town may have grown onto them since.)
    const guard = townMoveGuard(land, [lot.from, lot.cell, ...lot.roads.map(([i]) => i), ...lot.turns.flatMap((t) => town.buildings.find((x) => x.id === t.id)?.cells ?? [])]);
    let putBack = () => {};
    const doIt = () => {
      putBack = moveStreet(land, town, lot);
      for (const t of turned) {
        if (!t.prop) continue;
        const at = buildingPose(land, town, t.b, looks!.get(t.b.id) ?? "house", t.prop.asset, t.prop.scale ?? 1);
        g.props.move(t.prop.id, { ...at, y: land.grid.groundY(t.b.cells[0]) });
      }
      g.roadsEdited(slots, false);
      if (turned.length > 0) g.propsChanged();
      guard.done();
    };
    doIt();
    g.editLand(slots);
    this.editor().recordLand({
      refuse: guard.refuse,
      do: doIt,
      undo: () => {
        putBack();
        for (const t of turned) if (t.prop && t.from) g.props.move(t.prop.id, t.from);
        g.roadsEdited(slots, false);
        if (turned.length > 0) g.propsChanged();
      },
      slots: () => slots,
    });
  }

  /** Select the road on square `cell`: its outline, and (unless `card` is false) its card. */
  select(cell: number, card = true): void {
    // (A town's street is only dragged about its town: it has no card to turn or remove it.)
    if (!this.pickable(cell) || this.townStreet(cell)) return;
    this.selected = cell;
    this.showSquare(cell, "#fff2d8");
    const road = this.grid.road[cell];
    if (card) this.hud.showPieceCard(false, isAutoRoad(road) ? tr("Road (auto)") : say(pieceOf(road)!.name), false);
    else this.hud.hideCards();
    this.game.invalidate();
  }

  clear(): void {
    if (this.selected === -1) return;
    this.selected = -1;
    this.outline.hide();
    this.game.invalidate();
  }

  /** Turn the selected piece a quarter (to its next distinct turn). An auto road turned by hand keeps that turn: it stops being auto. */
  turnSelected(): void {
    const i = this.selected;
    if (!this.pickable(i)) return;
    const road = this.grid.road[i];
    const def = pieceOf(road)!;
    const turns = distinctTurns(def.id);
    const next = encodeRoad(def.id, turns[(turns.indexOf(turnOf(road)) + 1) % turns.length]);
    // Turned, it must still let any track over it cross straight over.
    const why = this.placer().check(i, next);
    if (why) {
      this.hud.toast(say(ROAD_MESSAGES[why]));
      this.onRefused();
      return;
    }
    this.edit([[i, next]]);
    this.select(i);
  }

  removeSelected(): void {
    const i = this.selected;
    if (!this.pickable(i)) return;
    this.clear();
    this.hud.hideCards();
    this.edit([[i, 0]]);
  }

  /**
   * Set squares' road pieces as one undo step, with the auto roads beside them reshaped to meet them (an auto road
   * over track, or on a station's way in, keeps a shape the track can cross).
   */
  private edit(direct: readonly [number, number][]): boolean {
    const g = this.grid;
    const placer = this.placer();
    const reshaped = autoReshapes(g, new Map(direct), (i, road) => {
      const why = placer.check(i, road);
      return why === "track" || why === "station-way";
    });
    const changes: [number, number][] = [...direct, ...[...reshaped].filter(([i]) => !direct.some(([j]) => j === i))];
    // A square both changed and reshaped (an auto road just laid) takes its reshaped form.
    for (const c of changes) if (reshaped.has(c[0])) c[1] = reshaped.get(c[0])!;
    const slots = [...new Set(changes.map(([i]) => plotSlotOf(i)))];
    const trees = changes.some(([i]) => g.feature[i] === FEAT_TREE);
    // Game mode: more road squares than are in the box are bought, and refused if the coins are short (the undo of a
    // road taken up, or the redo of one laid, too).
    const till = this.till;
    const added = till ? roadsAdded(g, changes) : 0;
    const why = till && added > 0 ? till.refuse(added) : null;
    if (why) {
      this.hud.toast(why);
      this.onRefused();
      return false;
    }
    let restore: (() => void)[] = [];
    // (Undone or redone only while its squares are as it left them: the town may have grown onto them since.)
    const guard = townMoveGuard(this.game.landscape, changes.map(([i]) => i));
    this.editor().editRoads({
      refuse: (way) => {
        const more = way === "redo" ? added : -added;
        return guard.refuse(way) ?? (till && more > 0 ? till.refuse(more) : null);
      },
      do: () => {
        restore = changes.map(([i, road]) => setRoadSquare(g, i, road, groundUnder(this.game.landscape, i)));
        guard.done();
      },
      undo: () => {
        for (let k = restore.length - 1; k >= 0; k--) restore[k]();
      },
      slots,
      trees,
    });
    return true;
  }

  private showSquare(cell: number, color: string): void {
    const g = this.grid;
    const x = g.centreX(g.colOf(cell));
    const z = g.centreZ(g.rowOf(cell));
    this.outline.show({ cx: 0, cz: 0, hw: CELL / 2 - 2, hd: CELL / 2 - 2 }, x, g.groundY(cell) + 5, z, 0, color);
  }

  private showGhost(d: RoadDrag): void {
    if (d.cell === -1) {
      if (d.ghost) d.ghost.visible = false;
      return;
    }
    if (!d.ghost || d.ghostRoad !== d.road) {
      this.removeGhost(d);
      d.ghost = roadPieceGroup(d.road, roadMaterials(this.game.mats));
      d.ghostRoad = d.road;
      this.game.scene.add(d.ghost);
    }
    const g = this.grid;
    d.ghost.visible = true;
    d.ghost.position.set(g.centreX(g.colOf(d.cell)), g.groundY(d.cell) + LIFT, g.centreZ(g.rowOf(d.cell)));
    this.game.moveShadows();
  }

  private removeGhost(d: RoadDrag): void {
    if (!d.ghost) return;
    this.game.scene.remove(d.ghost);
    d.ghost.traverse((o) => (o as { geometry?: { dispose(): void } }).geometry?.dispose());
    d.ghost = null;
  }
}

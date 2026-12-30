import { say, tr } from "../i18n";
import { Group, Mesh, type Vector3 } from "three";
import type { Editor } from "../editor/editor";
import { CELL, hillsOf, MAX_HEIGHT, nearestCrossing } from "../landscape";
import { LAND_MESSAGES, LandEditor, moveScenery, plotSlotOf, removeScenery, restore, sceneryAt, sceneryCells, snapshot, type Scenery } from "../landscape/edit";
import { placeOn } from "../props/kinds";
import { checkProp, propsInRect, scaleFootprint, standsAside, TrackIndex, type Footprint, type PropBlock } from "../props/placement";
import type { PropPose } from "../props/store";
import { buildingCells, buildingPose, findBuilding, looksOf, releaseBuilding } from "../props/towns";
import { drawnKey, modelKey } from "../render/props/library";
import { FootprintOutline } from "../render/props/outline";
import { RISER_HEIGHT } from "../track";
import type { Hud } from "../ui/hud";
import type { Game } from "./game";
import { GRAND_STAYS, type SiteMove } from "./grand";
import { nextCoarse, nextFine } from "./headings";
import { CROSSING_DROP_REACH, GRAB_MIN_PX, GRAB_PIECE_MM, objectMiddle, TOUCH_LIFT_PX, townSlots, turned, type Mode } from "./interaction-types";
import { LEVER_PROPS, leversWorked, pointsWay } from "./lineside";
import { LIGHTHOUSE_ASSET, lighthouseWords } from "./harbours";
import { placeName } from "./route-stops";
import { powerOf, RADIO_MAST, WIND_TURBINE } from "./power";
import { RADIO_RIDERS, townOfMast } from "./radio";
import { callHome, calledLine, trainsInReach } from "./telegraph";
import { lotFor, moveBuilding, townMoveGuard, townMoveMessage, type TownLot } from "./town-moves";

export type DragPropMode = Extract<Mode, { kind: "drag-prop" }>;
export type DragSceneryMode = Extract<Mode, { kind: "drag-scenery" }>;

export interface PropHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly editor: () => Editor;
  readonly getMode: () => Mode;
  readonly setMode: (m: Mode) => void;
  readonly isTouch: () => boolean;
  readonly lastPointer: () => { x: number; y: number };
  readonly planeAt: (x: number, y: number, height: number) => Vector3 | null;
  readonly updateDrag: (x: number, y: number) => void;
  readonly clearSelection: () => void;
  readonly hintDrag: () => void;
  readonly townHouse: (id: number) => boolean;
  readonly grandSite: (id: number) => boolean;
  readonly siteMove: (propId: number) => SiteMove | null | undefined;
  readonly sitePending: () => number;
  readonly propsEditable: () => boolean;
  readonly landCursor: () => string | null;
  readonly telegraph: () => boolean;
  readonly propInYard: (fp: Footprint, pose: { x: number; z: number; heading: number }) => PropBlock | null;
  readonly propMessage: (reason: PropBlock) => string;
  readonly setSiteWhyText: (why: string) => void;
  readonly setPropHeading: (h: number) => void;
  readonly throwLever: (pieceId: number, road?: number, corner?: number, deckTo?: number) => void;
  readonly onPickup: () => void;
  readonly onPlaced: (snapped: boolean) => void;
  readonly onRefused: () => void;
  readonly onTurned: () => void;
  readonly onSiteMoved: () => void;
  readonly onCalledHome: () => void;
}

/**
 * Land/scenery editing and prop placement/movement: selecting, dragging, turning, and removing props,
 * moving town houses between lots, moving scenery squares, and signal-box / lever-frame cards.
 */
export class PropHand {
  selectedProp = -1;
  selectedScenery: Scenery | null = null;
  readonly propOutline = new FootprintOutline();
  readonly squareOutline = new FootprintOutline();
  readonly sceneryOutline = new FootprintOutline();

  constructor(private readonly host: PropHost) {
    host.game.scene.add(this.propOutline.line, this.squareOutline.line, this.sceneryOutline.line);
  }

  // ---- land ------------------------------------------------------------------------------------------------

  /** The square under a screen point, seen on the land's surface (a hill's top, not the floor under it); −1 off the land. */
  squareAt(x: number, y: number): number {
    const g = this.host.game.landscape.grid;
    // The first block top the ray meets, looking down from the highest the land goes: a ray through a hill's top
    // meets the ground plane beyond the hill, so going up from there would find the square behind it.
    for (let h = MAX_HEIGHT; h > 0; h--) {
      const q = this.host.planeAt(x, y, h * RISER_HEIGHT);
      if (!q) continue;
      const i = g.cellAtWorld(q.x, q.z);
      if (i !== -1 && g.height[i] >= h) return i;
    }
    const p = this.host.planeAt(x, y, 0);
    if (!p) return -1;
    return g.cellAtWorld(p.x, p.z);
  }

  /** Outline square `i` (land editing), in the land cursor's colour; −1 hides it. */
  showSquare(i: number): void {
    const g = this.host.game.landscape.grid;
    const cursor = this.host.landCursor();
    if (i === -1 || !cursor) {
      if (this.squareOutline.line.visible) this.host.game.invalidate();
      this.squareOutline.hide();
      return;
    }
    const x = g.centreX(g.colOf(i));
    const z = g.centreZ(g.rowOf(i));
    this.squareOutline.show({ cx: 0, cz: 0, hw: CELL / 2 - 4, hd: CELL / 2 - 4 }, x, hillsOf(g).groundAt(x, z), z, 0, cursor);
    this.host.game.invalidate();
  }

  /** A checker for land edits, knowing the track and the props. */
  landEditor(): LandEditor {
    const g = this.host.game;
    return new LandEditor(g.landscape, g.layout, { inRect: (x0, z0, x1, z1) => propsInRect(g.props, g.propLibrary.footprint, x0, z0, x1, z1) });
  }

  /** Move tool: select the scenery on the square at a screen point (or clear the selection if there's none). */
  selectSceneryAt(x: number, y: number): void {
    const i = this.squareAt(x, y);
    const s = i === -1 ? null : sceneryAt(this.host.game.landscape, i);
    this.host.clearSelection();
    this.host.hud.hideCards();
    if (!s) return;
    this.selectedScenery = s;
    this.outlineScenery(s, 0, 0);
    this.host.hud.showPieceCard(false, s.kind === "tree" ? tr("Tree") : s.kind === "field" ? tr("Field") : tr("Engine shed"), false, false);
  }

  /** Outline scenery's squares, moved by (dc, dr), in a colour (white: selected). */
  outlineScenery(s: Scenery, dc: number, dr: number, color = "#fff2d8"): void {
    const g = this.host.game.landscape.grid;
    const cells = sceneryCells(this.host.game.landscape, s);
    if (cells.length === 0) {
      this.sceneryOutline.hide();
      return;
    }
    const cols = cells.map((i) => g.colOf(i) + dc);
    const rows = cells.map((i) => g.rowOf(i) + dr);
    const c0 = Math.min(...cols);
    const c1 = Math.max(...cols);
    const r0 = Math.min(...rows);
    const r1 = Math.max(...rows);
    const x = (g.centreX(c0) + g.centreX(c1)) / 2;
    const z = (g.centreZ(r0) + g.centreZ(r1)) / 2;
    const fp = { cx: 0, cz: 0, hw: ((c1 - c0 + 1) * CELL) / 2 - 4, hd: ((r1 - r0 + 1) * CELL) / 2 - 4 };
    this.sceneryOutline.show(fp, x, hillsOf(g).groundAt(x, z), z, 0, color);
    this.host.game.invalidate();
  }

  updateSceneryDrag(m: DragSceneryMode, x: number, y: number): void {
    const g = this.host.game.landscape.grid;
    const sy = this.host.isTouch() ? y - TOUCH_LIFT_PX : y;
    const i = this.squareAt(x, sy);
    if (i === -1) return;
    const dc = g.colOf(i) - m.grab.col;
    const dr = g.rowOf(i) - m.grab.row;
    if (dc === m.dc && dr === m.dr) return;
    m.dc = dc;
    m.dr = dr;
    m.blocked = dc === 0 && dr === 0 ? null : m.editor.checkMove(m.scenery, dc, dr);
    if (m.blocked) this.host.hud.toast(say(LAND_MESSAGES[m.blocked]));
    this.outlineScenery(m.scenery, dc, dr, m.blocked ? "#ff4a3a" : dc === 0 && dr === 0 ? "#fff2d8" : "#7ddc58");
  }

  dropScenery(m: DragSceneryMode): void {
    this.host.setMode({ kind: "idle" });
    const land = this.host.game.landscape;
    if ((m.dc === 0 && m.dr === 0) || m.blocked) {
      if (m.blocked) this.host.onRefused();
      this.outlineScenery(m.scenery, 0, 0);
      return;
    }
    const g = land.grid;
    const from = sceneryCells(land, m.scenery);
    const to = from.map((i) => g.index(g.colOf(i) + m.dc, g.rowOf(i) + m.dr));
    const before = snapshot(land, [...from, ...to], m.scenery);
    const slots = moveScenery(land, m.scenery, m.dc, m.dr);
    const after = snapshot(land, [...from, ...to], m.scenery);
    this.host.game.editLand(slots);
    this.host.editor().recordLand({ do: () => restore(land, after), undo: () => restore(land, before), slots: () => slots });
    this.host.onPlaced(true);
    // Still selected where it now stands.
    const moved: Scenery = m.scenery.kind === "tree" ? { kind: "tree", cell: to[0] } : m.scenery;
    this.selectedScenery = moved;
    this.outlineScenery(moved, 0, 0);
  }

  removeSelectedScenery(s: Scenery): void {
    const land = this.host.game.landscape;
    const cells = sceneryCells(land, s);
    const before = snapshot(land, cells, s);
    const slots = removeScenery(land, s);
    const after = snapshot(land, cells, s);
    this.host.game.editLand(slots);
    this.host.editor().recordLand({ do: () => restore(land, after), undo: () => restore(land, before), slots: () => slots });
  }

  // ---- props -----------------------------------------------------------------------------------------------

  /** A prop in the hand: its model (built when it arrives, if it isn't yet) and the drag state. */
  propDrag(asset: string, propId: number, pointerId: number, heading: number, from: PropPose | null, offset: { x: number; z: number }, variant?: number): DragPropMode {
    const g = this.host.game;
    const key = modelKey(asset, variant, g.props.get(propId)?.storeys);
    const ghost = new Group();
    ghost.visible = false;
    // (A town's landmark drawn smaller than its model is carried at its own size.)
    ghost.scale.setScalar(g.props.get(propId)?.scale ?? 1);
    const dress = () => {
      const model = g.propLibrary.model(key);
      if (!model) return;
      for (const part of model.parts) {
        const mesh = new Mesh(part.geometry, part.material);
        mesh.castShadow = true;
        ghost.add(mesh);
      }
    };
    if (g.propLibrary.model(key) !== undefined) dress();
    else
      g.propLibrary.load(key).then(
        () => {
          dress();
          const mode = this.host.getMode();
          if (mode.kind === "drag-prop" && mode.ghost === ghost) {
            const p = this.host.lastPointer();
            this.host.updateDrag(p.x, p.y);
          }
        },
        (e: unknown) => console.warn(`Woodrail: couldn't load the model ${key}`, e),
      );
    g.scene.add(ghost);
    return { kind: "drag-prop", pointerId, asset, propId, from, heading, offset, ghost, pose: { x: 0, z: 0, heading, y: 0 }, blocked: null, overTray: true, track: new TrackIndex(g.layout) };
  }

  beginPropMove(propId: number, pointerId: number, ground: Vector3): void {
    const g = this.host.game;
    const p = g.props.get(propId);
    if (!p) return;
    // (The Bridge to the Far Shore, once it's begun, stays where it is.)
    if (this.host.grandSite(propId) && !this.host.siteMove(propId)) {
      this.host.setMode({ kind: "idle" });
      return;
    }
    this.host.clearSelection();
    this.host.hud.hideCards();
    const from: PropPose = { x: p.x, z: p.z, heading: p.heading, y: p.y };
    const m = this.propDrag(p.asset, propId, pointerId, p.heading, from, { x: p.x - ground.x, z: p.z - ground.z }, p.variant);
    m.overTray = false;
    const found = this.host.townHouse(propId) && p.building !== undefined ? findBuilding(g.landscape, p.building) : null;
    if (found) m.town = { building: p.building!, look: looksOf(g.landscape, found.town).get(p.building!) ?? "house", editor: this.landEditor(), cell: -2, start: -2, lot: null, preview: -1, told: new Set() };
    const site = this.host.grandSite(propId) ? this.host.siteMove(propId) : undefined;
    if (site) m.site = site;
    this.host.setMode(m);
    // Drawn by the hand while it moves, not where it stood.
    g.propsChanged(propId);
    this.host.onPickup();
  }

  updatePropDrag(m: DragPropMode, x: number, y: number): void {
    const g = this.host.game;
    const touch = this.host.isTouch();
    // (A town's house, snapped to its lot as it is, is lifted less: it starts nearer its own lot.)
    const sy = touch ? y - (m.town ? TOUCH_LIFT_PX / 2 : TOUCH_LIFT_PX) : y;
    const hills = hillsOf(g.landscape.grid);
    // On touch, by its middle as drawn (a barn stands tall), as a held piece is; a mouse keeps the grab point.
    const mid = objectMiddle(m.ghost);
    const t = turned(mid.x, mid.z, m.heading);
    const offset = touch ? { x: -t.x, z: -t.z } : m.offset;
    const rise = touch ? 6 + mid.y : 0;
    // Held over the ground under the finger: on a hill, where the finger points at the hill's height.
    let at = this.host.planeAt(x, sy, rise);
    if (!at) {
      m.ghost.visible = false;
      this.propOutline.hide();
      return;
    }
    const h = hills.groundAt(at.x + offset.x, at.z + offset.z);
    if (h > 0) at = this.host.planeAt(x, sy, h + rise) ?? at;
    const pose = { x: Math.round((at.x + offset.x) / 2) * 2, z: Math.round((at.z + offset.z) / 2) * 2, heading: m.heading };
    // (A grand project's site: its whole footprint, every stage's, so where it fits now its finished building fits too.)
    const fp = m.site?.fp ?? scaleFootprint(g.propLibrary.footprint(m.asset), g.props.get(m.propId)?.scale);
    let ground = hills.groundAt(pose.x, pose.z);
    let blocked: PropBlock | null = null;
    if (m.site?.snap) {
      // (The Bridge to the Far Shore: slid along the shore, from one place it fits to the next.)
      const s = m.site.snap(pose.x, pose.z);
      if (s) [pose.x, pose.z, pose.heading, ground] = [s.x, s.z, s.heading, 0];
      else blocked = "site";
    } else if (standsAside(m.asset)) {
      // A crossing prop goes onto a level crossing, as its style: it snaps to the nearest one in reach (`styleCrossings`
      // links it by where it stands), and goes nowhere else.
      const crossings = g.levelCrossings;
      const i = nearestCrossing(crossings, pose.x, pose.z, CROSSING_DROP_REACH);
      const c = i === -1 ? undefined : crossings[i];
      if (!c || c.gates.length === 0) blocked = "no-crossing";
      else {
        pose.x = Math.round(c.x / 2) * 2;
        pose.z = Math.round(c.z / 2) * 2;
        ground = c.y;
        // One style to a crossing.
        for (const other of g.props.all())
          if (other.id !== m.propId && standsAside(other.asset) && nearestCrossing(crossings, other.x, other.z) === i) blocked = "prop";
      }
    } else if (m.town) {
      // A town's house: onto the lot under it, as its town would stand it there (or, red, where it's held).
      const tw = m.town;
      const cell = g.landscape.grid.cellAtWorld(pose.x, pose.z);
      if (cell !== tw.cell) {
        tw.cell = cell;
        // Until the hand leaves the square it was lifted over, the house stays on its own lot (lifted above the finger,
        // it starts over its street, say: not a refusal the moment it's picked up).
        if (tw.start === -2) tw.start = cell;
        const own = cell === tw.start ? findBuilding(g.landscape, tw.building)?.building : undefined;
        tw.lot = own ? { cells: [...own.cells], front: own.front, corner: !!own.corner } : lotFor(g.landscape, tw.building, cell, tw.editor);
        // Swapping: the other house shows where it would go (the held one's lot), so it reads as a swap, not a stack.
        const swap = typeof tw.lot === "object" && tw.lot?.swap !== undefined ? this.swapPartner(tw.building, tw.lot) : null;
        if (tw.preview !== -1 && tw.preview !== swap?.id) g.previewProp(tw.preview, null);
        tw.preview = swap?.id ?? -1;
        if (swap) g.previewProp(swap.id, swap.to);
      }
      const found = findBuilding(g.landscape, tw.building);
      if (typeof tw.lot === "string" || !tw.lot || !found) blocked = "town";
      else {
        const bp = buildingPose(g.landscape, found.town, { ...found.building, cells: tw.lot.cells, front: tw.lot.front }, tw.look, m.asset, g.props.get(m.propId)?.scale ?? 1);
        pose.x = bp.x;
        pose.z = bp.z;
        pose.heading = bp.heading;
        ground = g.landscape.grid.groundY(tw.lot.cells[0]);
      }
    } else if (fp) {
      const own = new Set(buildingCells(g.landscape, m.propId === -1 ? undefined : g.props.get(m.propId)?.building));
      const c = checkProp({ land: g.landscape, track: m.track, props: g.props, footprint: g.propLibrary.footprint }, fp, pose, placeOn(m.asset), m.propId, own);
      if (c.kind === "clear") ground = c.y;
      else blocked = c.reason;
      blocked ??= this.host.propInYard(fp, pose);
      if (!blocked && m.site) {
        const why = m.site.why(pose);
        if (why) {
          this.host.setSiteWhyText(why);
          blocked = "site";
        }
      }
    }
    if (m.town) {
      // (Each reason told once a carry, not on every square it crosses.)
      // (By what's said: several reasons share a line.)
      const said = typeof m.town.lot === "string" ? townMoveMessage(m.town.lot) : null;
      if (said && !m.town.told.has(said)) {
        m.town.told.add(said);
        this.host.hud.toast(said);
      }
    } else if (blocked && blocked !== m.blocked && !m.overTray && !m.quiet) this.host.hud.toast(this.host.propMessage(blocked));
    m.blocked = blocked;
    m.pose = { ...pose, y: ground };
    m.ghost.visible = !m.overTray;
    m.ghost.position.set(pose.x, ground + 6, pose.z);
    m.ghost.rotation.set(0, -pose.heading, 0);
    if (m.overTray || !fp) this.propOutline.hide();
    else this.propOutline.show(fp, pose.x, ground, pose.z, pose.heading, blocked ? "#ff4a3a" : "#7ddc58");
  }

  dropProp(m: DragPropMode): void {
    const g = this.host.game;
    if (m.town && m.town.preview !== -1) g.previewProp(m.town.preview, null);
    g.director.setEdgePointer(null);
    this.host.setMode({ kind: "idle" });
    g.scene.remove(m.ghost);
    this.propOutline.hide();
    if (m.propId !== -1 && m.propId === this.host.sitePending() && !m.overTray) {
      // A site still being placed: moved where it fits (no undo step: Cancel takes it all back), or told why not.
      if (m.blocked) {
        this.host.hud.toast(this.host.propMessage(m.blocked));
        this.host.onRefused();
      } else g.props.move(m.propId, { ...m.pose });
      g.propsChanged(-1);
      this.host.onSiteMoved();
      return;
    }
    if (m.overTray && m.site) {
      // A grand project's site is its city's, not the toy box's: back where it stood.
      g.propsChanged(-1);
      this.host.hud.toast(say(GRAND_STAYS));
      this.host.onRefused();
      this.host.onSiteMoved();
      return;
    }
    if (m.overTray) {
      // Back in the box: a moved prop is removed (undoably), a new one never was.
      g.propsChanged(-1);
      if (m.propId !== -1) this.removeProp(m.propId);
      return;
    }
    const fp = m.site?.fp ?? scaleFootprint(g.propLibrary.footprint(m.asset), g.props.get(m.propId)?.scale);
    if (m.blocked || !fp) {
      this.host.onRefused();
      // (A tray's prop is carried quietly, its outline red where it can't go. A wind turbine's hilltop rule isn't one
      // a player would guess: said when it's let go off one.)
      if (m.blocked === "low") this.host.hud.toast(this.host.propMessage(m.blocked));
      g.propsChanged(-1);
      // A moved prop stays where it was, still selected (a town's house or a grand site in Game mode is never selected).
      if (m.propId !== -1 && !m.town && !m.site) this.selectProp(m.propId);
      return;
    }
    const store = g.props;
    const pose = { ...m.pose };
    this.host.setPropHeading(pose.heading);
    let placed = m.propId;
    if (m.propId === -1) {
      let id = -1;
      this.host.editor().editProps({
        do: () => {
          id = store.add(m.asset, pose, id === -1 ? undefined : id).id;
        },
        undo: () => {
          store.remove(id);
        },
      });
      placed = id;
    } else {
      const id = m.propId;
      const from = m.from!;
      const building = store.get(id)?.building;
      if (m.town && typeof m.town.lot === "object" && m.town.lot) this.moveTownHouse(id, m.town.building, m.town.lot, pose, from);
      else if (building === undefined) this.host.editor().editProps({ do: () => store.move(id, pose), undo: () => store.move(id, from) });
      else this.moveTownProp(id, building, pose, from);
    }
    g.propsChanged(-1);
    this.host.onPlaced(false);
    // It stays selected, to nudge or turn again straight away (a town's house or a grand site in Game mode is never selected).
    if (!m.town && !m.site) this.selectProp(placed);
  }

  selectProp(id: number): void {
    const g = this.host.game;
    const p = g.props.get(id);
    if (!p) return;
    this.host.clearSelection();
    this.selectedProp = id;
    this.propOutline.show(scaleFootprint(g.propLibrary.footprint(p.asset), p.scale) ?? null, p.x, p.y, p.z, p.heading);
    // (A wind turbine says what it makes, and the power in all: Game mode's sparks.)
    const power = p.asset === WIND_TURBINE && !this.host.propsEditable() ? powerOf(g.world).refresh(g.world) : null;
    let detail = power ? tr("⚡ A spark of power. {made} in all, {spare} spare", { made: power.made, spare: power.spare }) : "";
    // (A radio mast says whose it is, and whether it has a spark to send with.)
    if (p.asset === RADIO_MAST && !this.host.propsEditable()) {
      const town = g.landscape.towns.find((t) => t.id === townOfMast(g.world, p.x, p.z));
      const on = powerOf(g.world).refresh(g.world).mastsOn.has(p.id);
      detail = !town ? tr("Not in a town: stand it nearer one") : on ? tr("⚡ {town} hears about the trains: {times}× the riders", { town: town.name, times: RADIO_RIDERS }) : tr("No spark of power: {town} doesn't hear it", { town: town.name });
    }
    // (A lighthouse says which harbour's boats it brings twice as often, or that it's near none.)
    if (p.asset === LIGHTHOUSE_ASSET && !this.host.propsEditable()) detail = lighthouseWords(g.world, p.x, p.z, (id) => placeName(g.world, id));
    this.host.hud.showPieceCard(false, g.propLibrary.model(drawnKey(p.asset, p.variant, p.storeys))?.name ?? tr("Model"), false, true, false, detail);
    if (LEVER_PROPS.has(p.asset)) this.showLevers(id);
    this.host.hintDrag();
  }

  /**
   * A signal box's or lever frame's card lists the points and signals near it (worked out on the tap), each a chip
   * saying how it's set: a tap throws it, and the list says so.
   */
  showLevers(propId: number): void {
    const g = this.host.game;
    const p = g.props.get(propId);
    if (!p) return;
    // (With the Telegraph, the points and signals by every pole wired to it too, marked "by wire", after the near ones.)
    const telegraph = this.host.telegraph();
    const levers = leversWorked(g.layout, g.props, p.x, p.z, telegraph);
    const counts = { points: 0, signal: 0 };
    const items = levers.map((l) => {
      const n = ++counts[l.kind];
      const way = l.kind === "points" ? pointsWay(g.layout, l.pieceId, l.corner) : g.sim.signalHeld(l.pieceId, l.road) ? tr("held at red") : tr("free||a signal, not held at red");
      return l.kind === "points"
        ? { label: l.wired ? tr("Points {n} (by wire): {way}", { n, way }) : tr("Points {n}: {way}", { n, way }), title: tr("Throw these points") }
        : { label: l.wired ? tr("Signal {n} (by wire): {way}", { n, way }) : tr("Signal {n}: {way}", { n, way }), title: tr("Hold this signal at red, or let it go") };
    });
    this.host.hud.showLevers(items, (i) => {
      const l = levers[i];
      if (!g.layout.getPiece(l.pieceId) || this.selectedProp !== propId) return;
      this.host.throwLever(l.pieceId, l.road, l.corner);
      this.showLevers(propId);
    });
    // The Telegraph: the trains in its reach (by the box and every wired pole), each with Call home.
    if (!telegraph) return;
    const trains = trainsInReach(g, p.x, p.z, true);
    this.host.hud.showReachTrains(
      trains.map((t) => ({ name: t.name, called: g.economy.homeCalls.has(t.engine) })),
      (i) => {
        const t = trains[i];
        if (this.selectedProp !== propId) return;
        const r = callHome(g, t.engine);
        this.host.hud.toast(r.ok ? calledLine(t.name, r.home) : r.why === "no-home" ? tr("{name} has no station to go home to", { name: t.name }) : tr("{name} can't be called now", { name: t.name }));
        if (r.ok) this.host.onCalledHome();
        this.showLevers(propId);
      },
    );
  }

  /** Turn a placed prop an eighth (or `fine`, 15°), if it still fits. */
  turnProp(id: number, fine = false): void {
    const g = this.host.game;
    const p = g.props.get(id);
    const fp = p && scaleFootprint(g.propLibrary.footprint(p.asset), p.scale);
    if (!p || !fp) return;
    const from: PropPose = { x: p.x, z: p.z, heading: p.heading, y: p.y };
    const to = { x: p.x, z: p.z, heading: fine ? nextFine(p.heading) : nextCoarse(p.heading) };
    // (A crossing prop turns where it stands, on its crossing.)
    const aside = standsAside(p.asset);
    const c: ReturnType<typeof checkProp> = aside ? { kind: "clear", y: p.y } : checkProp({ land: g.landscape, track: new TrackIndex(g.layout), props: g.props, footprint: g.propLibrary.footprint }, fp, to, placeOn(p.asset), id);
    const why = c.kind === "blocked" ? c.reason : aside ? null : this.host.propInYard(fp, to);
    if (c.kind === "blocked" || why) {
      this.host.hud.toast(this.host.propMessage(why!));
      this.host.onRefused();
      return;
    }
    const after = { ...to, y: c.y };
    this.host.setPropHeading(after.heading);
    this.host.editor().editProps({ do: () => g.props.move(id, after), undo: () => g.props.move(id, from) });
    g.propsChanged();
    this.propOutline.show(fp, after.x, after.y, after.z, after.heading);
    this.host.onTurned();
  }

  /** Take a prop away (undoably). A town building's squares become street. */
  removeProp(id: number): void {
    const g = this.host.game;
    const p = g.props.get(id);
    if (!p) return;
    const pose: PropPose = { x: p.x, z: p.z, heading: p.heading, y: p.y };
    const links = { building: p.building, town: p.town, variant: p.variant, scale: p.scale };
    if (p.building === undefined) {
      this.host.editor().editProps({ do: () => g.props.remove(id), undo: () => g.props.add(p.asset, pose, id, links) });
      g.propsChanged();
      return;
    }
    const building = p.building;
    const land = g.landscape;
    const slots = townSlots(land, building);
    let putBack = () => {};
    const doIt = () => {
      putBack = releaseBuilding(land, building);
      g.props.remove(id);
    };
    doIt();
    g.editLand(slots);
    g.propsChanged();
    this.host.editor().recordLand({
      do: doIt,
      undo: () => {
        putBack();
        g.props.add(p.asset, pose, id, links);
      },
      slots: () => slots,
    });
  }

  /**
   * Take several props away (a clearing sweep's): the ordinary ones as one props edit, the town buildings as one land
   * edit with one redraw of the squares they leave (a redraw each, two buildings took nearly 2 s on lift).
   */
  removeProps(ids: readonly number[]): void {
    const g = this.host.game;
    const all = ids.map((id) => g.props.get(id)).filter((p): p is NonNullable<typeof p> => p !== undefined);
    const keep = (p: (typeof all)[number]) => ({ pose: { x: p.x, z: p.z, heading: p.heading, y: p.y }, links: { building: p.building, town: p.town, variant: p.variant, scale: p.scale } });
    const plain = all.filter((p) => p.building === undefined).map((p) => ({ p, ...keep(p) }));
    if (plain.length > 0) {
      this.host.editor().editProps({
        do: () => {
          for (const { p } of plain) g.props.remove(p.id);
        },
        undo: () => {
          for (const { p, pose, links } of plain) g.props.add(p.asset, pose, p.id, links);
        },
      });
      g.propsChanged();
    }
    const houses = all.filter((p) => p.building !== undefined).map((p) => ({ p, ...keep(p), putBack: () => {} }));
    if (houses.length === 0) return;
    const land = g.landscape;
    const slots = [...new Set(houses.flatMap(({ p }) => townSlots(land, p.building!)))];
    const doIt = () => {
      for (const h of houses) {
        h.putBack = releaseBuilding(land, h.p.building!);
        g.props.remove(h.p.id);
      }
    };
    doIt();
    g.editLand(slots);
    g.propsChanged();
    this.host.editor().recordLand({
      do: doIt,
      undo: () => {
        for (let i = houses.length - 1; i >= 0; i--) {
          const h = houses[i];
          h.putBack();
          g.props.add(h.p.asset, h.pose, h.p.id, h.links);
        }
      },
      slots: () => slots,
    });
  }

  /**
   * Game mode: a town's house put down on a lot of its town (`lot`, from `lotFor`), at `pose`: its record and squares
   * move with it (see `moveBuilding`), and, swapping, the other building's prop goes to the lot it left. One undo step.
   */
  private moveTownHouse(id: number, building: number, lot: TownLot, pose: PropPose, from: PropPose): void {
    const g = this.host.game;
    const land = g.landscape;
    const found = findBuilding(land, building);
    if (!found) return;
    // The other building's prop, swapping: where it stands now, and where it goes (onto this house's lot).
    const swap = lot.swap === undefined ? null : this.swapPartner(building, lot);
    const partner = swap ? g.props.get(swap.id) : undefined;
    const partnerFrom = partner && { x: partner.x, z: partner.z, heading: partner.heading, y: partner.y };
    const partnerTo = swap?.to;
    const changed = [...new Set([...found.building.cells, ...lot.cells].map(plotSlotOf))];
    // (Undone or redone only while its squares are as it left them: the town may have grown onto them since.)
    const guard = townMoveGuard(land, [...found.building.cells, ...lot.cells]);
    let putBack = () => {};
    const doIt = () => {
      putBack = moveBuilding(land, building, lot);
      g.props.move(id, pose);
      if (partner && partnerTo) g.props.move(partner.id, partnerTo);
      guard.done();
    };
    doIt();
    g.editLand(changed);
    this.host.editor().recordLand({
      refuse: guard.refuse,
      do: doIt,
      undo: () => {
        putBack();
        g.props.move(id, from);
        if (partner && partnerFrom) g.props.move(partner.id, partnerFrom);
      },
      slots: () => changed,
    });
  }

  /** Swapping town building `building` onto `lot`: the other building's prop, and where it goes (the first's lot). */
  private swapPartner(building: number, lot: TownLot): { id: number; to: PropPose } | null {
    const g = this.host.game;
    const land = g.landscape;
    const found = findBuilding(land, building);
    const other = lot.swap === undefined ? undefined : findBuilding(land, lot.swap);
    const prop = other && [...g.props.all()].find((p) => p.building === lot.swap);
    if (!found || !other || !prop) return null;
    const at = buildingPose(land, other.town, { ...other.building, cells: found.building.cells, front: found.building.front }, looksOf(land, other.town).get(other.building.id) ?? "house", prop.asset, prop.scale ?? 1);
    return { id: prop.id, to: { ...at, y: land.grid.groundY(found.building.cells[0]) } };
  }

  /** Move a town building's prop: it leaves its squares (they become street) and is an ordinary prop from now on. */
  private moveTownProp(id: number, building: number, pose: PropPose, from: PropPose): void {
    const g = this.host.game;
    const land = g.landscape;
    const p = g.props.get(id)!;
    const links = { building: p.building, town: p.town, variant: p.variant, scale: p.scale };
    const changed = townSlots(land, building);
    let putBack = () => {};
    const doIt = () => {
      putBack = releaseBuilding(land, building);
      g.props.setLinks(id, { variant: p.variant });
      g.props.move(id, pose);
    };
    doIt();
    g.editLand(changed);
    this.host.editor().recordLand({
      do: doIt,
      undo: () => {
        putBack();
        g.props.setLinks(id, links);
        g.props.move(id, from);
      },
      slots: () => changed,
    });
  }

  /** Is a road piece close enough to pick up? (As for props: big enough on screen to take hold of.) */
  roadWithinReach(cell: number): boolean {
    const g = this.host.game;
    const grid = g.landscape.grid;
    const distance = Math.hypot(grid.centreX(grid.colOf(cell)) - g.camera.position.x, g.camera.position.y, grid.centreZ(grid.rowOf(cell)) - g.camera.position.z);
    const pxPerMm = g.canvas.clientHeight / (2 * distance * Math.tan((g.camera.fov * Math.PI) / 360));
    return GRAB_PIECE_MM * pxPerMm >= GRAB_MIN_PX;
  }

  /** Is a prop close enough to pick up? (As for track: big enough on screen to take hold of.) */
  propWithinReach(propId: number): boolean {
    const g = this.host.game;
    const p = g.props.get(propId);
    if (!p) return false;
    const distance = Math.hypot(p.x - g.camera.position.x, p.y - g.camera.position.y, p.z - g.camera.position.z);
    const pxPerMm = g.canvas.clientHeight / (2 * distance * Math.tan((g.camera.fov * Math.PI) / 360));
    return GRAB_PIECE_MM * pxPerMm >= GRAB_MIN_PX;
  }
}

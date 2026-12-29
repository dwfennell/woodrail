import { TRAIN_ON_TRACK, type Editor } from "../editor/editor";
import { CELL, hillsOf } from "../landscape";
import { sceneryAt } from "../landscape/edit";
import { scaleFootprint } from "../props/placement";
import { shrinkAway } from "../render/flourishes";
import { FootprintOutline } from "../render/props/outline";
import { ghostMesh } from "../render/track-view";
import { connectorRef, getPieceDef, type WorldConnector } from "../track";
import type { Hud } from "../ui/hud";
import { eraseRefusal, sweepLooks, type EraseRefusal } from "./erase";
import type { Game } from "./game";
import { coalesced, ERASE_LOOKS, ERASE_STAY_MARKS, ERASE_STEP_PX, type Mode, type Press } from "./interaction-types";
import type { RoadHand } from "./road-hand";
import { say, tr } from "../i18n";

export type EraseMode = Extract<Mode, { kind: "erase" }>;

export interface EraseHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly roads: RoadHand;
  readonly editor: () => Editor;
  readonly isTouch: () => boolean;
  readonly isDraggingSignal: () => boolean;
  readonly markAt: (x: number, y: number, touch: boolean) => number;
  readonly pickExact: (x: number, y: number) => Press | null;
  readonly squareAt: (x: number, y: number) => number;
  readonly fixedLabel: (id: number) => string | null;
  readonly townHouse: (id: number) => boolean;
  readonly grandSite: (id: number) => boolean;
  readonly withRisers: (ids: readonly number[]) => number[];
  readonly liftHeld: (id: number) => boolean;
  readonly removeProps: (ids: number[]) => void;
}

/**
 * Clearing (the eraser): a tap or a sweep marks track, props and signals it passes over, outlines what stays, and
 * removes the marked items in one undo step on lift.
 */
export class EraseHand {
  private readonly outlines: FootprintOutline[] = [];
  private readonly stayOutlines: FootprintOutline[] = [];
  private staysShown = 0;

  constructor(private readonly host: EraseHost) {}

  /**
   * The pointer moved while clearing: mark what's under it at every few pixels along the way (a fast sweep mustn't
   * skip a piece), and show the marks if any were added.
   */
  sweep(m: EraseMode, e: PointerEvent): void {
    const before = m.pieces.size + m.props.size + m.stays.size;
    // Along the whole way the pointer came (every point a slow frame gathered), evenly: one look every ERASE_STEP_PX,
    // but at most ERASE_LOOKS a move, spread further apart over a long one so its far end is looked at too.
    const way = [{ x: m.x, y: m.y }, ...coalesced(e).map((c) => ({ x: c.clientX, y: c.clientY }))];
    for (const p of sweepLooks(way, ERASE_STEP_PX, ERASE_LOOKS)) this.at(m, p.x, p.y);
    m.x = e.clientX;
    m.y = e.clientY;
    // Marked track a train has rolled onto since stays, and loses its mark now (not when the finger's lifted).
    let rolledOnto = false;
    for (const id of m.pieces) {
      if (!this.host.game.sim.pieceOccupied(id)) continue;
      m.pieces.delete(id);
      rolledOnto = true;
    }
    if (rolledOnto && !m.told.has("train")) m.told.set("train", say(TRAIN_ON_TRACK));
    if (rolledOnto || m.pieces.size + m.props.size + m.stays.size !== before) this.show(m);
  }

  /** Mark what's under (x, y) to be cleared, if it may be; note why something may not (said on lift: `eraseRefusal`). */
  at(m: EraseMode, x: number, y: number): void {
    const g = this.host.game;
    // A signal's post: the signal goes, with its set partner (placed together, cleared together). Shown gone at once.
    const mark = g.layout.signalCount > 0 ? this.host.markAt(x, y, this.host.isTouch()) : -1;
    if (mark !== -1) {
      if (m.signals.has(mark)) return;
      const partner = g.layout.signalPartner(mark);
      m.signals.add(mark);
      if (partner) m.signals.add(partner.id);
      g.marksView.hidden = [...m.signals];
      g.invalidate();
      return;
    }
    const hit = this.host.pickExact(x, y);
    // (The first reason of each kind is kept: a depot's track and its building are one thing that stays.)
    const note = (kind: EraseRefusal, why: string) => {
      if (!m.told.has(kind)) m.told.set(kind, why);
    };
    // A road, or a tree of the map's (nothing else there): it stays, its square marked faintly so the sweep shows it
    // passed over it.
    if (!hit || hit.kind === "road") {
      const i = hit?.kind === "road" ? hit.cell : this.host.squareAt(x, y);
      if (i === -1 || m.stays.has(i)) return;
      if (hit && this.host.roads.townStreet(i)) note("road", tr("The town's streets stay"));
      else if (hit) note("road", tr("Roads stay: tap one with Clear off to take it up"));
      else if (sceneryAt(g.landscape, i)?.kind === "tree") note("tree", tr("Trees stay: the Land tab moves them"));
      else return;
      m.stays.add(i);
      return;
    }
    if (hit.kind === "piece") {
      const id = hit.pieceId;
      if (m.pieces.has(id)) return;
      const fixed = this.host.fixedLabel(id);
      if (fixed) note("station", tr("{place} stays", { place: fixed }));
      else if (g.sim.pieceOccupied(id)) note("train", say(TRAIN_ON_TRACK));
      else m.pieces.add(id);
    } else if (hit.kind === "prop") {
      if (m.props.has(hit.propId)) return;
      if (this.host.townHouse(hit.propId)) note("house", tr("The town's houses stay"));
      else if (this.host.grandSite(hit.propId)) note("house", tr("Grand projects stay"));
      else m.props.add(hit.propId);
    } else if (hit.kind === "depot") note("station", tr("Stations and depots stay"));
    else if (hit.kind === "car") note("train", tr("Trains stay: take one off from its card"));
  }

  /**
   * These pieces less any stand among them that holds up track staying behind (a stand swept on its own, under track the
   * sweep missed, would leave that track floating).
   */
  private keepCarryingStands(ids: number[]): number[] {
    const layout = this.host.game.layout;
    const going = new Set(ids);
    const stands = ids.filter((id) => layout.getPiece(id)?.type === "riser");
    if (stands.length === 0) return ids;
    const w: WorldConnector = { x: 0, z: 0, heading: 0, y: 0, kind: "socket" };
    const held = new Set<number>();
    for (const id of layout.pieceIds()) {
      const p = layout.getPiece(id)!;
      if (going.has(id) || p.type === "riser") continue;
      const count = getPieceDef(p.type, p.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        layout.worldConnector(connectorRef(id, i), w);
        for (const s of stands) {
          const r = layout.getPiece(s)!;
          if (Math.hypot(w.x - r.pose.x, w.z - r.pose.z) < 6 && w.y > r.y) held.add(s);
        }
      }
    }
    return held.size === 0 ? ids : ids.filter((id) => !held.has(id));
  }

  /** Show what a sweep has marked (red), or nothing (null). */
  show(m: EraseMode | null): void {
    const g = this.host.game;
    g.trackView.setHighlights(m ? m.pieces : [], "blocked");
    // (Signals swept are hidden while the sweep goes on: drawn again if it's let go of, or gone with it.)
    if (!m && g.marksView.hidden.length > 0 && !this.host.isDraggingSignal()) g.marksView.hidden = [];
    let k = 0;
    for (const id of m?.props ?? []) {
      const p = g.props.get(id);
      if (!p) continue;
      let o = this.outlines[k];
      if (!o) {
        o = this.outlines[k] = new FootprintOutline(true);
        g.scene.add(o.line);
      }
      o.show(scaleFootprint(g.propLibrary.footprint(p.asset), p.scale) ?? null, p.x, p.y, p.z, p.heading, "#ff4a3a");
      k++;
    }
    for (; k < this.outlines.length; k++) this.outlines[k].hide();
    // The squares of roads and trees it passed over that stay: a faint outline each (the first few dozen).
    // (Only the ones new since last time are drawn: a sweep only adds to them.)
    const grid = g.landscape.grid;
    const from = m ? this.staysShown : 0;
    k = 0;
    for (const i of m?.stays ?? []) {
      if (k >= ERASE_STAY_MARKS) break;
      if (k < from) {
        k++;
        continue;
      }
      let o = this.stayOutlines[k];
      if (!o) {
        o = this.stayOutlines[k] = new FootprintOutline();
        g.scene.add(o.line);
      }
      const x = grid.centreX(grid.colOf(i));
      const z = grid.centreZ(grid.rowOf(i));
      o.show({ cx: 0, cz: 0, hw: CELL / 2 - 8, hd: CELL / 2 - 8 }, x, hillsOf(grid).groundAt(x, z), z, 0, "#c9b79a");
      k++;
    }
    this.staysShown = k;
    for (; k < this.stayOutlines.length; k++) this.stayOutlines[k].hide();
    // (Only drawn again: marking changes nothing the rest of the game keeps. QA: the whole on-change, a mark, 14 ms.)
    g.invalidate();
  }

  /**
   * The finger's lifted: take away what the sweep marked (the stands under its pieces with them), as one undo step.
   * Track a train came onto meanwhile, and a lift that's carrying one, stay.
   */
  commit(m: EraseMode): void {
    const g = this.host.game;
    this.show(null);
    // (Track a train rolled onto while the sweep was on its way stays too, and is said with the rest.)
    const free = [...m.pieces].filter((id) => g.layout.getPiece(id) && !g.sim.pieceOccupied(id));
    if (free.length < [...m.pieces].filter((id) => g.layout.getPiece(id)).length && !m.told.has("train")) m.told.set("train", say(TRAIN_ON_TRACK));
    const why = eraseRefusal(m.told);
    if (why) this.host.hud.toast(why);
    const ids = this.keepCarryingStands(this.host.withRisers(free)).filter((id) => !this.host.liftHeld(id));
    const props = [...m.props].filter((id) => g.props.get(id));
    const signals = [...m.signals].filter((id) => g.layout.getSignal(id));
    if (ids.length === 0 && props.length === 0 && signals.length === 0) return;
    const pieces = ids.map((id) => g.layout.getPiece(id)!);
    const ed = this.host.editor();
    ed.group(() => {
      // (Signals first: their track going would put them by, to come back on Undo with it.)
      for (const id of signals) if (g.layout.getSignal(id)) ed.removeSignalSet(id);
      if (ids.length > 0) ed.removeGroup(ids);
      this.host.removeProps(props);
    });
    // Stand-ins lift and shrink away where the pieces were (a few, for a big sweep).
    for (const p of pieces.slice(0, 24)) {
      const mesh = ghostMesh(p.type, p.flipped, [g.mats.track, g.mats.trackCut, g.mats.bridgePaint, g.mats.viaductStone], g.bridgeLevelsOf(p), g.archFloorsOf(p));
      mesh.position.set(p.pose.x, p.y, p.pose.z);
      mesh.rotation.y = -p.pose.heading;
      g.scene.add(mesh);
      g.flourishes.add(shrinkAway(mesh, () => g.scene.remove(mesh)));
    }
  }
}

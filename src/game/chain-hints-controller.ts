import { Vector3 } from "three";
import { GOODS_ICON, type DepotState } from "../economy";
import { ChainHintsView, type HintLine, type HintRing } from "../render/chain-hints-view";
import type { PieceTypeId } from "../track";
import { hintSeen, loadChainHints, markHintSeen, saveChainHints } from "../ui/prefs";
import type { AppContext } from "./app-context";
import { frameDistance } from "./camera-director";
import { chainOf, chainRows, partnersOf, stateWords, type PlaceOf } from "./chains";
import { plantedCells, siteWhy } from "./industries";
import { placeName } from "./route-stops";
import { INDUSTRY_ROLE } from "./world";
import { tr } from "../i18n";

/**
 * Sandbox's chain hints, pulled out of `main.ts`: what an industry makes and from what, where its goods come from and
 * go (its card, with Show buttons, and chevrons on the map while the card is open), rings round its suppliers (gold)
 * and customers (green) while one is held, and a train's card saying why it won't load somewhere. Sandbox only,
 * switched off in ☰. Worked out when a card opens or its piles change, or a piece is picked up or put down: never per
 * frame or per pointer move.
 *
 * Made where `boot()` made these, after the halt reach rings.
 */
export class ChainHintsController {
  private hintsOn = loadChainHints();
  /** The map's chevrons and rings (the debug handle reads it). */
  readonly view: ChainHintsView;
  /** An industry picked up (from the tray, or moved): the depots there were then. */
  private heldIndustry: { depots: number } | null = null;

  constructor(private readonly host: AppContext) {
    this.view = new ChainHintsView(host.game.scene);
  }

  /** The hints are on (☰), whatever the mode. */
  get on(): boolean {
    return this.hintsOn;
  }

  /** Shown: Sandbox, with the hints on. */
  readonly shown = (): boolean => this.host.mode() === "sandbox" && this.hintsOn;

  /** Where a depot stands, for the hints: the middle of its track (a yard's 216 mm straight, a station's). */
  private readonly placeOfDepot: PlaceOf = (d) => {
    const p = this.host.game.layout.getPiece(d.pieceId);
    if (!p) return null;
    // (The middle of its track: a yard's 216 mm straight, a station's.)
    return { x: p.pose.x + Math.cos(p.pose.heading) * 108, z: p.pose.z + Math.sin(p.pose.heading) * 108 };
  };

  private readonly groundAt = (x: number, z: number): number => {
    const g = this.host.game.landscape.grid;
    const i = g.cellAtWorld(x, z);
    return i === -1 ? 0 : g.groundY(i);
  };

  private showHints(lines: HintLine[], rings: HintRing[]): void {
    if (this.view.show(lines, rings, this.groundAt)) this.host.game.invalidate();
  }

  /** The map's chevrons and rings put away. */
  readonly hide = (): void => {
    if (this.view.hide()) this.host.game.invalidate();
  };

  /** The open card's chain (its block, and chevrons from its suppliers and to its customers on the map). */
  readonly showDepotChain = (d: DepotState): void => {
    const { game, hud } = this.host;
    const view = chainOf(d, game.economy.allDepots(), this.placeOfDepot);
    // (One placed short of what it works from, trees for a harvester or a farm field for a farm yard, works slowly or
    // not at all, as in Game mode, which won't let it be placed so: the card says so in Game mode's words.)
    const piece = game.layout.getPiece(d.pieceId);
    const site = piece && view.state !== null && ![...game.world.depots.values()].includes(d.pieceId) ? siteWhy(game.landscape, piece.type, piece.pose, undefined, plantedCells(game.landscape, game.world.props)) : null;
    hud.setDepotChain({ status: site ?? stateWords(view), tone: site ? "waiting" : view.state, rows: chainRows(view, (o) => placeName(game.world, o.id), (k) => GOODS_ICON[k]) });
    const at = this.placeOfDepot(d);
    const lines: HintLine[] = [];
    const rings: HintRing[] = [];
    if (at) {
      for (const [list, tone] of [[view.inputs, "in"], [view.outputs, "out"]] as const)
        for (const l of list) {
          const p = l.place && this.placeOfDepot(l.place);
          if (!p) continue;
          lines.push(tone === "in" ? { from: p, to: at, tone } : { from: at, to: p, tone });
          rings.push({ ...p, tone });
        }
    }
    this.showHints(lines, rings);
  };

  /** An industry picked up (from the tray, or moved): rings round where its goods would come from and go. */
  heldChains(type: PieceTypeId | null): void {
    const { game, hud, interaction } = this.host;
    const role = type ? INDUSTRY_ROLE[type] : undefined;
    if (!this.shown() || !role) {
      if (!type && this.heldIndustry && this.shown()) {
        // Put down: once, the first time one is placed, say what to do next.
        const before = this.heldIndustry.depots;
        window.setTimeout(() => {
          if (game.economy.allDepots().length > before) this.chainTip("chains-placed", tr("Tap it to see what it needs and where that comes from. Join them by track, then run a train with the right wagons"));
        }, 300);
      }
      this.heldIndustry = null;
      if (!hud.depotCardOpen) this.hide();
      return;
    }
    this.heldIndustry = { depots: game.economy.allDepots().length };
    const moving = interaction.openDepotId;
    const { from, to } = partnersOf(role, game.economy.allDepots(), (d) => game.economy.onMap(d), moving);
    const ring = (d: DepotState, tone: "in" | "out"): HintRing[] => {
      const p = this.placeOfDepot(d);
      return p ? [{ ...p, tone }] : [];
    };
    this.showHints([], [...from.flatMap((d) => ring(d, "in")), ...to.flatMap((d) => ring(d, "out"))]);
  }

  /** A first-time Sandbox tip (at most a few, each once on this device, none with the hints off). */
  chainTip(id: string, text: string): void {
    if (!this.shown() || hintSeen(id)) return;
    markHintSeen(id);
    this.host.hud.toast(text, false, 6500);
  }

  /** Frame a place named on the open card (its Show button); the card stays open. */
  showPlace(depotId: number): void {
    const { game, interaction } = this.host;
    const d = game.economy.depot(depotId);
    const p = d && this.placeOfDepot(d);
    const piece = d && game.layout.getPiece(d.pieceId);
    if (!p || !piece) return;
    if (game.following !== -1) interaction.toggleFollow();
    const distance = Math.min(frameDistance(260, game.camera.fov, game.camera.aspect), game.controls.maxDistance);
    game.director.glideTo(new Vector3(p.x, piece.y, p.z), distance, { duration: 0.7, inRoom: true });
  }

  /** The hints switched on or off (☰). */
  set(on: boolean): void {
    const { hud, interaction } = this.host;
    this.hintsOn = on;
    saveChainHints(on);
    hud.setChainHints(on);
    interaction.depotChain = this.shown() ? this.showDepotChain : null;
    if (!this.shown()) {
      hud.setDepotChain(null);
      this.hide();
    }
    interaction.redrawDepotCard();
    hud.toast(on ? tr("Chain hints on: cards and the map show where goods come from and go") : tr("Chain hints off"));
  }
}

import { say, tr } from "../i18n";
import type { Editor } from "../editor/editor";
import { LAND_MESSAGES, plotSlotOf, setHeights } from "../landscape/edit";
import type { LandView } from "../ui/land-card";
import type { LandTool } from "../ui/tray-catalogue";
import type { AppContext } from "./app-context";
import { LANDSCAPING, lowerPrice, lowerRefusal, raisePrice, raiseRefusal } from "./landscaping";
import { hasBank } from "./places";

export interface LandscapingHost extends AppContext {
  /** The editor (made again by a new game or a load): Sandbox's land edits are undo steps. */
  readonly editor: () => Editor;
  /** Choosing a plot to add (Add land): a land tool chosen puts it away. */
  readonly expanding: () => boolean;
  readonly setExpanding: (on: boolean) => void;
}

/**
 * The land tools, pulled out of `main.ts`: the one chosen (the Land tab's, and Game mode's Raise and Lower on the
 * Track tab's Landscaping shelf), Sandbox's free edit of a square (one undo step), and Game mode's step at a time for
 * coins, with its card (a square chosen, its price, paid for with Raise it / Lower it).
 *
 * Made where `boot()` made these, after Add land; taps on the land reach it from `interaction.onFloorTap`.
 */
export class LandscapingController {
  // Land editing (the Land tab): a tool chosen, and taps on the land use it.
  private landTool: LandTool | null = null;
  /** The square chosen to raise or lower (−1: none yet). */
  private shapeAt = -1;

  constructor(private readonly host: LandscapingHost) {}

  /** The land tool in use, or null. */
  get tool(): LandTool | null {
    return this.landTool;
  }

  /** Raise and Lower may be used: Game mode, Landscaping learned. */
  readonly canLandscape = (): boolean => this.host.mode() === "game" && this.host.progress().learned.has(LANDSCAPING);

  /** Game mode's Raise or Lower in use (Sandbox's tools are free and act at once: `editSquare`). */
  shaping(): boolean {
    return this.host.mode() === "game" && (this.landTool === "raise" || this.landTool === "lower");
  }

  /** The tool's card: a step's price from each level, or the square chosen (its level, price, steps to flat). */
  private shapeCard(note: string | null = null): void {
    const { game, hud } = this.host;
    const up = this.landTool === "raise";
    const bank = hasBank(game.landscape);
    const view: LandView = { job: up ? "raise" : "lower", coins: this.host.progress().coins, note, plot: null, price: null, square: null, steps: [1, 2, 3].map((h) => (up ? raisePrice(h, bank) : lowerPrice(h, bank))) };
    if (this.shapeAt !== -1) {
      const h = game.landscape.grid.height[this.shapeAt];
      let total = 0;
      for (let k = 1; k <= h; k++) total += lowerPrice(k, bank);
      view.square = { height: h, price: up ? raisePrice(h + 1, bank) : lowerPrice(h, bank), total };
    } else view.note ??= up ? tr("Tap a square on your land to raise it a step.") : tr("Tap a hill square on your land to lower it a step.");
    hud.setLandCard(view);
  }

  /** Why square `i` can't go a step now, coins aside (null: it can). */
  private shapeRefusal(i: number): string | null {
    const { game, interaction } = this.host;
    return this.landTool === "raise" ? raiseRefusal(game.landscape, interaction.landEditor(), i, Number.POSITIVE_INFINITY, hasBank(game.landscape)) : lowerRefusal(game.landscape, interaction.landEditor(), i, Number.POSITIVE_INFINITY, hasBank(game.landscape));
  }

  /**
   * A tap with Raise or Lower: choose the square (its level and price on the card), or say why not. A second tap on the
   * square chosen pays, as the card's button does.
   */
  chooseShape(x: number, y: number): void {
    const { game, hud, interaction, audio } = this.host;
    const i = interaction.squareAt(x, y);
    if (i !== -1 && i === this.shapeAt) {
      this.shapeChosen();
      return;
    }
    this.shapeAt = -1;
    if (i === -1) {
      interaction.showSquare(-1);
      this.shapeCard(tr("That's not your land. Tap a square on it."));
      return;
    }
    interaction.showSquare(i);
    // (Coins short: still chosen, its price shown against the coins, the button greyed.)
    const why = this.shapeRefusal(i);
    if (why) {
      this.shapeCard(why);
      audio.refuse();
      hud.haptic("refuse");
    } else {
      this.shapeAt = i;
      this.shapeCard();
      audio.tap();
    }
    game.invalidate();
  }

  /** Raise it / Lower it: pay, the square a step up or down, its plot redrawn (not undoable: the coins are spent). */
  shapeChosen(): void {
    const { game, hud, interaction, audio } = this.host;
    const i = this.shapeAt;
    if (i === -1 || !this.shaping()) return;
    const progress = this.host.progress();
    const up = this.landTool === "raise";
    const editor = interaction.landEditor();
    const bank = hasBank(game.landscape);
    const why = up ? raiseRefusal(game.landscape, editor, i, progress.coins, bank) : lowerRefusal(game.landscape, editor, i, progress.coins, bank);
    if (why) {
      this.shapeCard(why);
      audio.refuse();
      return;
    }
    const h0 = game.landscape.grid.height[i];
    const price = up ? raisePrice(h0 + 1, bank) : lowerPrice(h0, bank);
    if (editor.apply(i, up ? 1 : -1)) return;
    progress.coins -= price;
    hud.setCoins(progress.coins);
    const t0 = performance.now();
    game.editLand([plotSlotOf(i)]);
    console.info(`Woodrail: land ${up ? "raised" : "lowered"}, redrawn in ${Math.round(performance.now() - t0)} ms`);
    audio.putdown(true);
    // (Still able to go another step: kept chosen, for the next; else why not, as a tap there would say.)
    const next = this.shapeRefusal(i);
    this.shapeAt = next === null ? i : -1;
    const h = game.landscape.grid.height[i];
    const done = up ? tr("Raised a step, for {price} coins.", { price }) : h > 0 ? tr("Lowered a step, for {price} coins.", { price }) : tr("Lowered: it's flat now.");
    this.shapeCard(next === null ? done : `${done} ${h === 0 && !up ? tr("Tap another hill square.") : `${next}.`}`);
    interaction.showSquare(i);
    this.host.scheduleSave();
  }

  /** A land tool chosen (or none): the interaction's cursor and moves, and Game mode's Raise and Lower card. */
  setLandTool(tool: LandTool | null): void {
    const { hud, interaction } = this.host;
    const was = this.shaping();
    this.landTool = tool;
    if (tool && this.host.expanding()) this.host.setExpanding(false);
    this.shapeAt = -1;
    interaction.landCursor = tool === "raise" ? "#7ddc58" : tool === "lower" ? "#ffd27a" : null;
    interaction.landMove = tool === "move";
    if (tool !== "raise" && tool !== "lower") interaction.showSquare(-1);
    if (tool !== "move") {
      interaction.clearSelection();
      hud.hideCards();
    }
    // Game mode's Raise and Lower: their card, with the prices (put away: the card goes with them).
    if (this.shaping()) this.shapeCard();
    else if (was && !this.host.expanding()) hud.setLandCard(null);
  }

  /** Raise or lower the square at a screen point a block (one undo step), or say why not. */
  editSquare(x: number, y: number): void {
    const { game, hud, interaction, audio } = this.host;
    const i = interaction.squareAt(x, y);
    if (i === -1 || (this.landTool !== "raise" && this.landTool !== "lower")) return;
    const step = this.landTool === "raise" ? 1 : -1;
    const g = game.landscape.grid;
    const before = g.height[i];
    const why = interaction.landEditor().apply(i, step);
    if (why) {
      hud.toast(say(LAND_MESSAGES[why]));
      audio.refuse();
      hud.haptic("refuse");
      return;
    }
    const slots = [plotSlotOf(i)];
    const t0 = performance.now();
    game.editLand(slots);
    console.info(`Woodrail: land edit redrawn in ${Math.round(performance.now() - t0)} ms`);
    this.host.editor().recordLand({ do: () => setHeights(game.landscape, new Map([[i, before + step]])), undo: () => setHeights(game.landscape, new Map([[i, before]])), slots: () => slots });
    audio.putdown(true);
    interaction.showSquare(i);
  }
}

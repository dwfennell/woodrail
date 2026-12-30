import { aOrAn, total } from "../economy/goods";
import type { CarLook } from "../sim";
import type { PieceTypeId } from "../track";
import { costTag, moreNeeded, refundText, trayCostTag } from "../ui/cost-tag";
import type { TrayItem } from "../ui/tray-catalogue";
import type { AppContext } from "./app-context";
import { costOf, craftNow, craftShort, lacking, makeNote, uncraft, workshops } from "./crafting";
import { trayRing } from "./goals";
import type { Goal } from "./goals";
import { LANDSCAPING } from "./landscaping";
import { inUse } from "./progress";
import { unlockHow } from "./research-text";
import { describeThings } from "./rewards";
import { ROAD_COINS, roadShortText, roadsOnMap, roadsPrice, roadsSpare } from "./road-box";
import { pieceStock as supplyOf, pieceUnlearned as unlearnedOf } from "./supply";
import { techOf } from "./tech";
import { isFree, isGift, LOOK_TECH, ruleOf, thingName, thingsFor, type ThingId, type ThingItem } from "./things";
import { languageCode, mid, say, tr, trn, type Msg } from "../i18n";

/** A tray tile's badge (Game mode): how many are left, what the next costs, or locked. */
export type TrayBadge = { text: string; empty: boolean; attention?: boolean; craft?: boolean; locked?: boolean };

export interface TrayGateHost extends AppContext {
  /** The goal being worked on (its ring on the tray), or null. */
  readonly currentGoal: () => Goal | null;
  /** Raise and Lower may be used (Game mode, Landscaping learned). */
  readonly canLandscape: () => boolean;
  /** Open (or close) Research, on a blueprint. */
  readonly setBoardOpen: (open: boolean, on?: string) => void;
  /** Draw the open workshop card again (`force`: even if nothing it shows has changed). */
  readonly showWorkshop: (force?: boolean) => void;
}

/**
 * Game mode's tray gating, pulled out of `main.ts`: what a tray item needs to come out (known, and enough of it in the
 * toy box, or made on the spot at the workshop), what's made for a piece or train in hand and given back if it isn't
 * put down, the tray's badges and locks, the road squares bought as they go down, and the toy box's piece counts for a
 * drawn line. Sandbox: everything comes out, free.
 *
 * Made where `boot()` made these, after the progress and crafting: it sets the interaction's tray hooks then.
 */
export class TrayGate {
  /** What was made for the piece in hand (taken from the tray), until it's put down. */
  private pieceMade: Map<ThingId, number> | null = null;
  private pieceSaid = "";
  /** ...and what's said if it's given back ("Switch back in the box, 3 returned"). */
  private pieceRefund = "";
  /** The cars made for the train in hand (taken from the tray), until it's put down. */
  private trainMade: Map<ThingId, number> | null = null;
  private trainSaid = "";

  constructor(private readonly host: TrayGateHost) {
    const { game, hud, interaction } = host;
    /**
     * Game mode: can this tray item come out (known, and enough of it in the toy box)? Says why not if not. What's
     * missing is made on the spot, unless `make` is false (only asking).
     */
    interaction.trayAllowed = (item) => this.allowed(item);
    interaction.trayCanCarry = (item) => this.allowed(item, false);
    // After the last of something in the toy box goes down, no next one waits at its end.
    interaction.trayHas = (item) => host.mode() !== "game" || item.kind !== "piece" || host.progress().hasAnother(game.world, item);
    interaction.onTrayPieceDropped = (placed) => {
      const made = this.pieceMade;
      const said = this.pieceSaid;
      const refund = this.pieceRefund;
      this.pieceMade = null;
      this.pieceSaid = this.pieceRefund = "";
      if (!made || host.mode() !== "game") return;
      if (placed) {
        hud.toast(said, false, 2600);
        return;
      }
      uncraft(game.world, host.progress(), made);
      this.afterCraft();
      hud.toast(refund, false, 2600);
    };
    interaction.onTrayTrainDropped = (placed) => {
      if (placed) hud.trayPlaced();
      const made = this.trainMade;
      const said = this.trainSaid;
      this.trainMade = null;
      this.trainSaid = "";
      if (!made || host.mode() !== "game") return;
      if (placed) {
        hud.toast(said, false, 2600);
        return;
      }
      // Missed the track (or back over the tray): nothing was used, so nothing's spent.
      uncraft(game.world, host.progress(), made);
      this.afterCraft();
    };
  }

  /**
   * Game mode: can this tray item come out (known, and enough of it in the toy box)? Says why not if not. What's
   * missing is made on the spot, unless `make` is false (only asking).
   */
  allowed(item: ThingItem | { kind: string }, make = true): boolean {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    // Not learned yet: how to unlock it, in plain words ("Switch: Research Switches to unlock"); a tap on the toast
    // opens Research there. (A tap on a locked tile shows its note instead: Hud.lockedTap. This is a drag out of it.)
    // A signal mark too, till Signals is learned (then it's free: no piece from the toy box, signals spec §4).
    const lock = this.lockOf(item);
    if (lock) {
      const how = unlockHow(progress, lock.tech);
      const jump = how.jump;
      hud.toast(`${lock.label}: ${how.text}`, false, 3600, jump ? () => this.host.setBoardOpen(true, jump) : undefined);
      return false;
    }
    if (this.host.mode() !== "game" || (item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop")) return true;
    // (A new take: whatever an earlier one made is settled, or never was.)
    if (make) this.trainMade = this.pieceMade = null;
    const needs = thingsFor(item as ThingItem);
    // None left of something it takes: all of what's missing is made on the spot from the workshop's yard, or none.
    const lack = lacking(game.world, progress, needs);
    if (lack.size === 0) return true;
    // One thing short: by its own name; more (a train's wagons): by the tray item's.
    const one = lack.size === 1 ? [...lack.values()][0] : 0;
    const label = one === 1 ? thingName([...lack.keys()][0]) : "label" in item && typeof item.label === "string" ? say(item.label as Msg) : tr("That||a thing from the tray");
    // (A second engine before Signals: what it can't do yet, said as it's made. Asked before it's owned.)
    const engineNote = lack.has("car:engine") ? makeNote(progress, "car:engine") : null;
    const why = make ? craftNow(game.world, progress, lack) : craftShort(game.world, progress, lack);
    if (why === "no-workshop") {
      hud.toast(tr("No {thing} left. Place your workshop (Industries tab) to make more", { thing: mid(label) }), false, 3600);
      return false;
    }
    if (why) {
      hud.toast(tr("{thing}: needs {cost}", { thing: label, cost: moreNeeded(why.goods, why.coins) }), false, 3600);
      return false;
    }
    if (!make) return true;
    // A train's cars are made as it's taken out: kept to be given back if it's dropped off the track.
    this.trainMade = item.kind === "train" ? lack : null;
    // A piece's is given back if it isn't put down (a first switch dragged out and let go where it can't go).
    this.pieceMade = item.kind === "piece" ? lack : null;
    const cost = costOf(lack, game.world);
    this.pieceRefund = this.pieceMade ? refundText(one === 1 ? label : describeThings([...lack]), cost.goods, cost.coins) : "";
    // "a switch", "3 flatbed wagons", or a whole train by its name.
    const thing = one > 1 ? mid(describeThings([...lack])) : one === 1 && languageCode() === "en" ? aOrAn(mid(label)) : mid(label);
    const coins = cost.coins > 0 ? costTag({}, cost.coins) : "";
    const price = total(cost.goods) === 0 ? coins : coins ? tr("{goods} from the workshop and {coins}", { goods: costTag(cost.goods), coins }) : tr("{goods} from the workshop", { goods: costTag(cost.goods) });
    const said = `${tr("Made {thing}: {price}", { thing, price })}${engineNote ? `. ${engineNote}` : ""}`;
    // A train's is said once it's on the track (dropped off it, nothing's made after all).
    if (this.trainMade) this.trainSaid = said;
    else if (this.pieceMade) this.pieceSaid = said;
    else hud.toast(said, false, 2600);
    this.afterCraft();
    return true;
  }

  /** Something was made from the tray: the toy box's counts and the coins change. */
  afterCraft(): void {
    const { hud } = this.host;
    hud.setCoins(this.host.progress().coins);
    hud.refreshTrayBadges();
    this.host.showWorkshop(true);
    this.host.scheduleSave();
  }

  /**
   * What keeps a tray item locked (Game mode): the blueprint to learn, and the name to say it by (the train's look, or
   * the thing not known yet: "Switch"), or null if it isn't locked.
   */
  lockOf(item: ThingItem | TrayItem | { kind: string }): { tech: string; label: string } | null {
    const mode = this.host.mode();
    const progress = this.host.progress();
    // (A signal mark: locked till Signals is learned, as its tray badge says; its note and toast open Research there.)
    if (mode === "game" && item.kind === "signal") return progress.knows("piece:signal") ? null : { tech: ruleOf("piece:signal")!.tech!, label: thingName("piece:signal") };
    // (Raise and Lower, the Track tab's Landscaping shelf: locked till Landscaping is learned.)
    if (mode === "game" && item.kind === "tool") return this.host.canLandscape() ? null : { tech: LANDSCAPING, label: say(techOf(LANDSCAPING)!.label) };
    if (mode !== "game" || (item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop")) return null;
    const look = this.lockedLook(item);
    if (look) return { tech: look, label: "label" in item && typeof item.label === "string" ? say(item.label as Msg) : say(techOf(look)!.label) };
    for (const id of thingsFor(item as ThingItem).keys()) {
      const tech = ruleOf(id)?.tech;
      if (tech && !progress.knows(id)) return { tech, label: thingName(id) };
    }
    return null;
  }

  /** A train item in a look whose blueprint isn't learned yet (a dining car, an express engine): that blueprint. */
  private lockedLook(item: { kind: string; looks?: readonly CarLook[] }): string | null {
    if (item.kind !== "train") return null;
    const progress = this.host.progress();
    for (const look of item.looks ?? []) {
      const tech = LOOK_TECH[look];
      if (tech && !progress.learned.has(tech)) return tech;
    }
    return null;
  }

  /** Game mode: how many of a track piece the player could put down now (0 if not learned); see `pieceStock`. */
  readonly pieceStock = (type: PieceTypeId): number => supplyOf(this.host.progress(), this.host.game.world, type);
  /** Game mode: a track piece not learned yet, as the tray says it, or null. */
  readonly pieceUnlearned = (type: PieceTypeId): string | null => unlearnedOf(this.host.progress(), type);

  /** Why `added` more road squares can't go down now (coins short for those beyond the box), or null. */
  roadRefusal(added: number): string | null {
    const progress = this.host.progress();
    const price = roadsPrice(progress.roads, roadsOnMap(this.host.game.landscape.grid), added);
    return price > progress.coins ? roadShortText(price, progress.coins) : null;
  }

  /**
   * Road squares on the map beyond those owned are bought (`ROAD_COINS` each), after a road edit, its undo or redo
   * (each checked first: `roadRefusal`). Taken up, they go back in the box, free to lay again, as track does.
   */
  settleRoads(): void {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    const buy = roadsOnMap(game.landscape.grid) - progress.roads;
    if (buy > 0) {
      progress.roads += buy;
      progress.coins = Math.max(0, progress.coins - buy * ROAD_COINS);
      hud.setCoins(progress.coins);
      hud.toast(trn(buy, "Laid a square of road: {cost}🪙", "Laid {n} squares of road: {cost}🪙", { cost: buy * ROAD_COINS }), false, 2200);
    }
    hud.refreshTrayBadges();
  }

  /** The toy box on the tray (Game mode): how many of each are left. */
  readonly badge = (item: ThingItem | TrayItem | { kind: string }): TrayBadge | null => {
    const { game } = this.host;
    const progress = this.host.progress();
    // A road piece: the squares in the box, or (none left) what the next one costs.
    if (item.kind === "road") {
      const spare = roadsSpare(progress.roads, roadsOnMap(game.landscape.grid));
      return spare > 0 ? { text: String(spare), empty: false } : { text: `${ROAD_COINS}🪙`, empty: false, craft: true };
    }
    // (A signal mark: free once Signals is learned, signals spec §4.)
    if (item.kind === "signal") return progress.knows("piece:signal") ? null : { text: tr("Locked"), empty: true, locked: true };
    if (item.kind === "tool") return this.lockOf(item) ? { text: tr("Locked"), empty: true, locked: true } : null;
    if (item.kind !== "piece" && item.kind !== "train" && item.kind !== "prop") return null;
    const needs = thingsFor(item as ThingItem);
    if ([...needs.keys()].some((id) => !progress.knows(id)) || this.lockedLook(item)) return { text: tr("Locked"), empty: true, locked: true };
    // (Free things, a crossing style among them once it's learned: no count.)
    if ([...needs.keys()].every(isFree)) return null;
    let n = Infinity;
    for (const [id, k] of needs) n = Math.min(n, Math.floor(progress.available(game.world, id) / k));
    // What the current goal asks to place, while none is on the map (the school for "Place a school by a town").
    // And a gift kit given and not on the map yet (Grand Central's, the Royal shed: a user couldn't find Grand Central's,
    // 2026-11-30): ringed till it's placed.
    const attention = n > 0 && "type" in item && (item.type === trayRing(this.host.currentGoal(), game.world) || [...needs.keys()].some((id) => isGift(id) && inUse(game.world, id) === 0));
    // None left, but a workshop to make more: what one costs (taken from its yard on the spot).
    if (n === 0 && workshops(game.world).length > 0) {
      const lack = lacking(game.world, progress, needs);
      if (lack.size > 0) {
        const cost = costOf(lack, game.world);
        return { text: trayCostTag(cost.goods, cost.coins), empty: false, craft: true };
      }
    }
    return { text: String(n), empty: n === 0, ...(attention ? { attention } : {}) };
  };
}

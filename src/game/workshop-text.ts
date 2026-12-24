/**
 * What the game says about how goods reach the workshop and the school, and why a train passes a stop keeping its
 * goods (`Economy.keptAt`). Each stop takes goods in the order a train comes to it, by its own setting: nothing is held
 * back for a stop further on but by a setting you can see (a school set to Research first, a workshop's waiting tray
 * order). Short and kid-clear, as the warehouse's words
 * (warehouse-text.ts).
 */
import type { CargoKind } from "../economy/cargo";
import { msg, tr } from "../i18n";
import { goodsWord, plural, wagonFor } from "./chains";
import type { KeepWhy, TakerRoom } from "../economy/economy";

/** The workshop's card: how planks get there, under what it holds. */
export const SHOP_HELP = msg("Trains drop planks here as they pass. On a route, add the workshop as a stop");

/**
 * Why a train passing `place` keeps its `kind` (its engine card). `role`: the depot's. `place`: what it's called
 * ("Foxley", "the workshop", "the school"). `held`: how many it keeps for the school ("school"; 0: not said).
 */
export function keptText(why: Exclude<KeepWhy, "nothing" | "route">, kind: CargoKind, role: string, place: string, held = 0): string {
  const goods = goodsWord(kind);
  switch (why) {
    case "not-stop":
      return tr("Not dropping {goods}: {place} isn't on this line. Edit the line to add a stop here", { goods, place });
    case "full":
      return tr("Not dropping {goods}: {place} is full", { goods, place });
    case "shares":
      return role === "school" ? tr("Not dropping {goods}: the school shares with towns and has had its part", { goods }) : tr("Not dropping {goods}: {place} shares with towns and has its {goods}", { goods, place });
    case "order":
      return tr("Keeping {goods} for the workshop's order", { goods });
    case "unwanted":
      // (A town: "Rookhurst doesn't need bricks", spec 2026-11-27-towns-buy-what-they-need.md.)
      if (role === "school") return tr("Not dropping {goods}: the research doesn't need any", { goods });
      return role === "town" ? tr("Not dropping {goods}: {place} doesn't need {goods}", { goods, place }) : tr("Not dropping {goods}: {place} doesn't need any now", { goods, place });
    case "school":
      // How many (`Economy.heldForSchool`): a routed train holds at most one wagon's worth (issue #20).
      return held > 0 ? tr("Keeping {n} {goods} for the school (Research first)", { n: held, goods }) : tr("Keeping {goods} for the school (Research first)", { goods });
  }
}

/** `notLoadingText`'s words for why the stop it would carry goods to has no room for them. */
const takerRoom = (taker: string, room: TakerRoom): string => {
  switch (room) {
    case "full":
      return tr("{place} is full", { place: taker });
    case "aboard":
      return tr("{place} has room only for what's on board", { place: taker });
    case "unneeded":
      return tr("{place} doesn't need any yet", { place: taker });
    case "stocked":
      return tr("{place} has all it keeps stocked", { place: taker });
  }
};

/**
 * Why a routed train won't pick up `kind` at `place`, the stop it's heading for or standing at (`Economy.notLoadingAt`),
 * on its engine card: "Not loading planks at the sawmill: the workshop doesn't need any yet". `taker`: the later stop
 * that has no room for them, as the card names places ("" if none); `room`: why (`TakerRoom`). "buffer": it loads them
 * all the same, for `store` (a warehouse on the way) to keep what `taker` has no room for.
 * A no-wagon reason in the chain hints' words ("…go on a flatbed wagon").
 */
export function notLoadingText(why: "no-room" | "no-wagon" | "none" | "buffer", kind: CargoKind, place: string, taker = "", room: TakerRoom = "unneeded", store = ""): string {
  const goods = goodsWord(kind);
  switch (why) {
    case "no-room":
      return tr("Not loading {goods} at {place}: {why}", { goods, place, why: taker ? takerRoom(taker, room) : tr("no stop after it has room") });
    case "buffer":
      // (Loading at `place` all the same, for `store` to keep: "Taking flour to Warehouse 2: Bakery is full".)
      return taker ? tr("Taking {goods} to {place}: {why}", { goods, place: store, why: takerRoom(taker, room) }) : tr("Taking {goods} to {place}", { goods, place: store });
    case "no-wagon":
      return plural(kind)
        ? tr("Not loading {goods} at {place}: they go on {wagon}. Add one to this train", { goods, place, wagon: wagonFor(kind) })
        : tr("Not loading {goods} at {place}: it goes on {wagon}. Add one to this train", { goods, place, wagon: wagonFor(kind) });
    case "none":
      return tr("No {goods} to load at {place} yet", { goods, place });
  }
}

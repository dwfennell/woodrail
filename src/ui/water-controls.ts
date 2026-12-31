import { say, tr, trn } from "../i18n";
import { describe as describeGoods } from "../economy/goods";
import type { BoatState } from "../economy";
import { BARGE_GOODS, capacityOf, loaded, MAX_BARGES, type Fleet } from "../game/boats";
import { depotLabel } from "../game/route-stops";
import { SHIP_LOADS } from "../game/harbours";
import { berthOf, A_BUILD, BUILD_LABEL, BUILD_TECH, cancel as cancelOrder, LAUNCH_SECONDS, isYard, order as orderBuild, progressOf, stillNeeds, tickYards, whyNotOrder, whyWaits, YARD_BUILDS, YARD_COSTS } from "../game/yards";
import type { Game } from "../game/game";
import type { Interaction } from "../game/interaction";
import type { Progress } from "../game/progress";
import { BoatCard, type BoatCardView } from "./boat-card";
import type { Hud } from "./hud";
import { listed } from "../lib/words";

/**
 * Game mode's River barges on screen (docs/superpowers/specs/2026-11-04-water-transport.md §7): the landing's card's
 * "Boats here" and "+ New barge", the boat's card, planning a boat's route (a tap on a landing is a stop, through the
 * route planner's own hook, `Interaction.onPickPlace`), and a tap on a boat opening its card. main.ts calls `frame`
 * on each drawn frame's HUD pass (cheap: keys compared) and `tick` once a second of play.
 */
export interface WaterContext {
  game: Game;
  hud: Hud;
  interaction: Interaction;
  progress: () => Progress;
  isGame: () => boolean;
  /** Something the player did changed the map (boats, their routes): save it. */
  saved: () => void;
  /** The player's coins changed: save them. */
  paid: () => void;
  /**
   * A cargo ship was launched, afloat at `from` once its slide is done (`after` seconds), lying along `heading`: the harbour it sails straight
   * to for its first visit (its depot id), or −1 if none takes it (it sails off out to sea instead).
   */
  shipLaunched?: (from: { x: number; z: number }, after: number, heading: number) => number;
  /** A boat's History sheet (its card's History). */
  history?: (boatId: number) => void;
}

export interface WaterControls {
  /** On each frame's HUD pass: the open landing's boats, the open boat's card. */
  frame(): void;
  /** Once a second of play: the boats moved on (`seconds` of game time). */
  tick(seconds: number): void;
  /** A boat's card, opened (from a tap on it, or its chip on a landing's card). */
  open(boatId: number): void;
  /** A new map: no boat's card open, no planning. */
  reset(): void;
  /**
   * What the open boat's card is about, to keep clear of the card (main.ts `keepCardSubjectInView`): a number that
   * changes when it does (the boat, planning, its stops' count), or −1 with no boat's card open. Cheap: a frame's.
   */
  subjectKey(): number;
  /** The boat and (planning) its stops' landings, on the ground, for the camera to frame. */
  subjectPoints(): { x: number; z: number }[];
}

export function attachWater(ctx: WaterContext): WaterControls {
  const { game, hud, interaction } = ctx;
  const fleet: Fleet = game.fleet;
  let open = -1;
  let planning = false;

  const card = new BoatCard({
    close: () => hud.hideCards(),
    plan: (on) => setPlanning(on),
    cycleStop: (i) => {
      fleet.cycleAction(open, i);
      ctx.saved();
    },
    removeStop: (i) => {
      fleet.removeStop(open, i);
      ctx.saved();
    },
    history: () => ctx.history?.(open),
    goStop: () => {
      const b = game.economy.boats.get(open);
      if (!b) return;
      b.going = !b.going;
      ctx.saved();
    },
  });
  hud.addCard(card.el);

  function setPlanning(on: boolean): void {
    if (on === planning) return;
    planning = on;
    if (on) {
      // (A train's route being planned is left first: one planner at a time.)
      if (interaction.onPickPlace) interaction.onLeavePlanning?.();
      interaction.onPickPlace = (depotId) => {
        const why = fleet.addStop(open, depotId);
        if (why) hud.toast(why, false, 3200);
        else ctx.saved();
        return true;
      };
    } else if (interaction.onPickPlace) interaction.onPickPlace = null;
  }

  function openBoat(boatId: number): void {
    if (!game.economy.boats.has(boatId)) return;
    hud.hideCards();
    setPlanning(false);
    open = boatId;
    card.show(viewOf(game.economy.boats.get(boatId)!));
    // (A boat just bought has no route yet: planning starts at once, its landing stop 1.)
    if (game.economy.boats.get(boatId)!.stops.length < 2) setPlanning(true);
  }

  function viewOf(b: BoatState): BoatCardView {
    const n = loaded(b);
    const what = BARGE_GOODS.filter((k) => (b.load[k] ?? 0) > 0);
    const load = n === 0 ? tr("Empty: barges carry any goods") : tr("Carrying {n} of {cap}: {goods}", { n, cap: capacityOf(b), goods: describeGoods(Object.fromEntries(what.map((k) => [k, b.load[k]]))) });
    const current = b.docked || b.stops.length < 2 ? b.from : (b.from + 1) % b.stops.length;
    return {
      id: b.id,
      name: b.name,
      barges: b.barges,
      maxBarges: MAX_BARGES,
      load,
      status: fleet.status(b, (id) => depotLabel(game, id)),
      stops: b.stops.map((s, i) => ({ label: depotLabel(game, s.depotId), action: s.action, current: i === current })),
      planning,
      more: b.barges < MAX_BARGES ? tr("More barges: build them at a boatyard (each carries 4 loads).") : "",
      going: b.going,
    };
  }

  /** The open dock's or yard's row (its boats; a yard's build), as drawn (a key): made again only when it changes. */
  let dockShown = "";
  function showDock(): void {
    const id = ctx.isGame() ? interaction.openDepotId : -1;
    const d = id === -1 ? undefined : game.economy.depot(id);
    const role = d?.role;
    if (!d || !hud.depotCardOpen || (role !== "landing" && role !== "boatyard" && role !== "shipyard")) {
      dockShown = "";
      return;
    }
    const boats = role === "shipyard" ? [] : fleet.callingAt(id);
    const o = game.economy.yardOrders.get(id);
    // (Only the builds whose blueprints are learned: a cargo ship before Cargo ships would do nothing. The rest named.)
    const learned = ctx.progress().learned;
    const all = isYard(d) ? YARD_BUILDS[d.role as "boatyard" | "shipyard"] : [];
    const builds = all.filter((b) => !BUILD_TECH[b] || learned.has(BUILD_TECH[b].tech));
    const locked = all.filter((b) => !builds.includes(b)).map((b) => say(BUILD_TECH[b]!.label));
    const whys = builds.map((b) => whyNotOrder(game, d, b, learned));
    const waits = o ? whyWaits(game, id, o) : null;
    const key = `${id}|${waits}|${boats.map((b) => `${b.id}:${b.name}`).join()}|${o ? `${o.build}:${JSON.stringify(o.got)}` : ""}|${builds.join()}:${whys.join()}|${game.economy.shipsBuilt},${game.economy.ferriesBuilt}`;
    const box = hud.depotExtra;
    if (key === dockShown && box.querySelector("[data-dock]")) return;
    dockShown = key;
    box.hidden = false;
    box.innerHTML = "";
    const row = document.createElement("div");
    row.className = "landing-boats";
    row.dataset.dock = String(id);
    const line = (cls: string, text: string) => {
      const e = document.createElement("div");
      e.className = cls;
      e.textContent = text;
      row.append(e);
      return e;
    };
    if (o) {
      // Under way: the hull on the ways, and the goods still to come by train (as a town's building under way).
      const left = stillNeeds(o);
      line("yard-building", tr("Building {boat}: {n}% done", { boat: say(A_BUILD[o.build]), n: Math.round(progressOf(o) * 100) }));
      line("card-hint yard-needs", Object.keys(left).length > 0 ? tr("Still to come by train: {goods}", { goods: describeGoods(left) }) : (waits ?? tr("Launching!")));
      const stop = document.createElement("button");
      stop.className = "chip text yard-cancel";
      stop.textContent = tr("Stop building");
      stop.title = tr("Stop building: the goods gone into it are lost");
      stop.addEventListener("click", (e) => {
        e.stopPropagation();
        cancelOrder(game, id);
        ctx.saved();
      });
      row.append(stop);
    } else if (builds.length > 0) {
      line("card-hint", role === "boatyard" ? tr("Build a boat: trains bring the goods here, and it slides into the river when it's done.") : tr("Build a ship: trains bring the goods here, and it's launched into the sea when it's done. Ships need tools: a Smithy makes them."));
      const chips = document.createElement("div");
      chips.className = "card-row yard-builds";
      builds.forEach((b, k) => {
        const btn = document.createElement("button");
        btn.className = "chip text yard-build";
        btn.dataset.build = b;
        btn.textContent = `${say(BUILD_LABEL[b])}: ${describeGoods(YARD_COSTS[b])}`;
        btn.title = whys[k] ?? tr("Build {boat} here", { boat: say(A_BUILD[b]) });
        btn.disabled = !!whys[k];
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!orderBuild(game, d, b, learned)) {
            hud.toast(whyNotOrder(game, d, b, learned) ?? tr("The yard can't build that now"), false, 3200);
            return;
          }
          ctx.saved();
        });
        chips.append(btn);
      });
      row.append(chips);
    }
    if (!o && locked.length > 0) line("card-hint yard-locked", [locked.length === 1 ? tr("{research}: learn it at a school to build one here.", { research: locked[0] }) : tr("{research}: learn them at a school to build them here.", { research: listed(locked) }), ...(builds.length === 0 && role === "shipyard" ? [tr("Ships need tools: a Smithy makes them.")] : [])].join(" "));
    if (role === "shipyard") {
      line("card-hint", tr("Built here: {ships}, {ferries}.", { ships: trn(game.economy.shipsBuilt, "{n} cargo ship", "{n} cargo ships"), ferries: trn(game.economy.ferriesBuilt, "{n} train ferry", "{n} train ferries") }));
      // What the ships are for: a cargo ship calls at the harbours (src/game/harbours.ts), a ferry sails from the slips.
      if (game.economy.shipsBuilt > 0) line("card-hint yard-serves", ctx.progress().learned.has("cargo-ships") ? tr("Cargo ships call at your harbours: {n} loads a visit, at a town's full price.", { n: SHIP_LOADS }) : tr("Learn Cargo ships and they call at your harbours."));
    }
    if (role !== "shipyard") {
      const hint = boats.length > 0 ? tr("Boats here:") : role === "landing" ? tr("Tugs and barges are built at a boatyard: give one a route to call here.") : "";
      if (hint) line("card-hint", hint);
      const chips = document.createElement("div");
      chips.className = "card-row landing-boat-chips";
      for (const b of boats) {
        const chip = document.createElement("button");
        chip.className = "chip text";
        chip.textContent = `⛵ ${b.name}`;
        chip.title = tr("{name}'s card", { name: b.name });
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          openBoat(b.id);
        });
        chips.append(chip);
      }
      row.append(chips);
    }
    box.append(row);
  }

  /** What a launched cargo ship does next, for its toast (true to the map: a harbour to call at, Cargo ships learned). */
  function shipNext(to: number): string {
    if (!ctx.progress().learned.has("cargo-ships")) return tr("Learn Cargo ships and it calls at your harbours");
    if (to !== -1) return tr("Off to {place}: it calls at your harbours for goods, {n} loads at a town's full price", { place: depotLabel(game, to), n: SHIP_LOADS });
    let harbour = false;
    for (const d of game.economy.allDepots()) if (d.role === "harbour") harbour = true;
    return harbour ? tr("It calls at your harbours for goods, {n} loads at a town's full price", { n: SHIP_LOADS }) : tr("Build a harbour by the sea for it to call at");
  }

  interaction.boatAt = (x, y) => (ctx.isGame() && game.economy.boats.size > 0 ? game.riverBoats.boatAt(x, y, game.camera, game.canvas.getBoundingClientRect()) : -1);
  interaction.onBoatTap = (id) => openBoat(id);

  return {
    frame() {
      showDock();
      if (open === -1) return;
      const b = game.economy.boats.get(open);
      if (card.el.hidden || !b) {
        // Closed (a tap on the floor, ✕, another card), or sold: planning ends with it.
        if (planning) setPlanning(false);
        open = -1;
        card.hide();
        return;
      }
      card.show(viewOf(b));
    },
    tick(seconds) {
      // The train ferries: a train aboard sold abroad, one back with goods from abroad.
      for (const e of game.ferries.tick(game.world, ctx.progress(), seconds)) {
        hud.setCoins(ctx.progress().coins);
        ctx.paid();
        if (e.kind === "boarded") hud.toast(e.sold > 0 ? tr("Off abroad on the ferry: its {n} loads sold for {coins} coins", { n: e.sold, coins: e.coins }) : tr("Off abroad on the ferry"), false, 3600);
        else hud.toast(Object.keys(e.goods).length > 0 ? tr("Back from abroad with {goods} ({coins} coins)", { goods: describeGoods(e.goods), coins: e.coins }) : tr("Back from abroad"), false, 3600);
        game.invalidate();
      }
      // The yards: goods into their hulls; a finished one slides into the water.
      for (const e of tickYards(game.world, fleet)) {
        // A cargo ship sails from the ways straight to the harbour it first calls at (or, failing one, out to sea).
        const berth = e.build === "ship" ? berthOf(game, e.depotId) : null;
        const to = berth && ctx.shipLaunched ? ctx.shipLaunched(berth.out, LAUNCH_SECONDS, berth.heading) : -1;
        game.yardsView.launch(e.depotId, e.build, to === -1, game.simSeconds);
        const next = e.build === "ship" ? shipNext(to) : "";
        hud.toast([tr("Launched: {boat}!", { boat: say(A_BUILD[e.build]) }), next].filter(Boolean).join(" "), true, next ? 5200 : 3600);
        ctx.saved();
      }
      const events = fleet.tick(seconds);
      fleet.tickedAt = game.simSeconds;
      if (events.some((e) => e.kind === "docked" && e.dropped + e.picked > 0)) {
        ctx.saved();
        interaction.refreshDepotCard();
      }
      if (events.length > 0) game.invalidate();
    },
    open: openBoat,
    subjectKey() {
      const b = card.openId === -1 ? undefined : game.economy.boats.get(card.openId);
      return b ? b.id * 1000 + (planning ? 500 + b.stops.length : 0) : -1;
    },
    subjectPoints() {
      const b = card.openId === -1 ? undefined : game.economy.boats.get(card.openId);
      if (!b) return [];
      const at = game.fleet.where(b);
      const pts: { x: number; z: number }[] = at ? [{ x: at.x, z: at.z }] : [];
      if (planning) {
        for (const st of b.stops) {
          const p = game.layout.getPiece(game.economy.depot(st.depotId)?.pieceId ?? -1);
          if (p) pts.push({ x: p.pose.x, z: p.pose.z });
        }
      }
      return pts;
    },
    reset() {
      game.ferries.reset(game.world);
      setPlanning(false);
      open = -1;
      card.hide();
      fleet.tickedAt = game.simSeconds;
    },
  };
}

import { say, tr } from "../i18n";
import type { AppContext } from "./app-context";
import { earned } from "./grand";
import type { JournalEntry, NoteInput } from "./journal";
import { GRADES, gradeOf, overhaulTick, overhaulView, startOverhaul } from "./overhauls";
import { bringOut, grantOld, inShed, royalAt, royalEngine, ROYAL_SHED, shedPiece, toShed, toShedWhy, visitTick } from "./royal";
import { statusOf } from "./town-life";

/** What the works and the Royal shed need of `boot()` beyond the shared context: the News, and the towns' rewards. */
export interface EngineWorksHost extends AppContext {
  readonly note: (n: NoteInput, ms?: number, hold?: boolean) => JournalEntry | null;
  /** A town's rewards changed (a royal visit's 😊): its life told. */
  readonly rewardsChanged: () => void;
}

/**
 * Game mode's engine works and Royal Train, pulled out of `main.ts`: the engine card's Overhaul (src/game/overhauls.ts)
 * and To the shed, the Royal shed's card (Bring out), and their seconds of game time (an engine out of the works, an
 * old save's shed given, a new shed's train out, a City's royal visit).
 *
 * Made where `boot()` made these, after the engine card's controller: it sets the interaction's `onPieceCard` and
 * wraps the HUD's `onEngineCardShown`, as `boot()` did there.
 */
export class EngineWorksController {
  /** The Royal shed's piece last seen (−2: not looked yet): a shed newly laid with the train in it brings it out. */
  private shedSeen = -2;

  constructor(private readonly host: EngineWorksHost) {
    const { game, hud, interaction } = host;
    /** The Royal shed's card: Bring out while the train's inside. */
    interaction.onPieceCard = (pieceId) => {
      if (host.mode() !== "game" || game.layout.getPiece(pieceId)?.type !== ROYAL_SHED) return;
      const inside = inShed(game.world, host.progress());
      hud.showShedRow(inside ? tr("👑 Bring out the Royal Train") : royalEngine(game.world) !== -1 ? tr("The Royal Train is out") : "", inside, () => this.royalBringOut());
    };
    // The engine card's own (src/game/engine-card-controller.ts), and its Overhaul and To the shed.
    const cardShown = hud.onEngineCardShown;
    hud.onEngineCardShown = () => {
      cardShown?.();
      this.showOverhaul();
      this.showRoyalShed();
    };
  }

  /** The open engine card's Overhaul, as it stands (game/overhauls.ts): hidden in Sandbox and before Engine shed. */
  readonly showOverhaul = (): void => {
    const { game, hud, interaction } = this.host;
    const id = interaction.openEngineCarId;
    if (this.host.mode() !== "game" || id === -1) return hud.setOverhaul("", false);
    const v = overhaulView(game.world, this.host.progress(), id, (game.sim.findCar(id)?.train.cars.some((c) => c.kind === "engine" && c.lever !== 0)) ?? false);
    if (v.state === "closed" || v.state === "special") return hud.setOverhaul("", false);
    const why = v.state === "moving" ? tr("Stop the train first: it goes into the works standing") : v.state === "saving" ? tr("Research is waiting for coins: it comes first") : v.state === "works" ? GRADES[v.grade] ? tr("In the works: back {overhaul} soon", { overhaul: say(GRADES[v.grade].name) }) : tr("In the works: back better soon") : "";
    hud.setOverhaul(v.label, v.state === "ready", why);
  };

  /** Overhaul the open engine: its coins paid, into the works (it stands), the toast. */
  readonly overhaulOpen = (): void => {
    const { game, hud, interaction, audio, scheduleSave } = this.host;
    const progress = this.host.progress();
    const id = interaction.openEngineCarId;
    if (id === -1) return;
    const moving = game.sim.findCar(id)?.train.cars.some((c) => c.kind === "engine" && c.lever !== 0) ?? false;
    const v = overhaulView(game.world, progress, id, moving);
    if (!startOverhaul(game.world, progress, id, moving)) {
      audio.refuse();
      return this.showOverhaul();
    }
    hud.setCoins(progress.coins);
    const next = GRADES[v.grade];
    hud.toast(tr("🔧 {engine} is in the works: back {overhaul} ({gives}) in a moment", { engine: game.sim.nameOf(id) || tr("The engine"), overhaul: say(next.name), gives: say(next.gives) }), true, 4200);
    audio.tap();
    this.showOverhaul();
    scheduleSave();
    scheduleSave("progress");
  };

  // ---- the Royal Train's shed and visits (src/game/royal.ts) ----------------------------------------------------

  /** The open engine card's To the shed: the Royal Train's only, once its shed's given. */
  readonly showRoyalShed = (): void => {
    const { game, hud, interaction } = this.host;
    const id = interaction.openEngineCarId;
    if (this.host.mode() !== "game" || id === -1 || game.sim.lookOf(id) !== "royal" || !game.economy.royalShed) return hud.setRoyalShed("", false);
    const why = toShedWhy(game.world, id);
    hud.setRoyalShed(tr("👑 To the shed"), why === "", why);
  };

  /** To the shed: the Royal Train parked off the track and its line, its cards closed, the toast. */
  readonly royalToShed = (): void => {
    const { game, hud, interaction, audio, scheduleSave } = this.host;
    const id = interaction.openEngineCarId;
    if (id === -1) return;
    const why = toShedWhy(game.world, id);
    if (why) {
      hud.toast(why, false, 3000);
      return audio.refuse();
    }
    const name = game.sim.nameOf(id);
    toShed(game.world, id);
    hud.hideCards();
    interaction.clearSelection();
    hud.refreshTrayBadges();
    hud.toast(tr("👑 {name} is in the Royal shed. Tap the shed to bring it out", { name: name || tr("The Royal Train") }), false, 3600);
    audio.tap();
    game.trackChanged();
    scheduleSave();
  };

  /** Bring the Royal Train out of its shed: on the shed's road, coupled, on its line again; its card opened. */
  private royalBringOut(): void {
    const { game, hud, interaction, audio, scheduleSave } = this.host;
    const engine = bringOut(game.world, this.host.progress());
    if (engine === -1) {
      hud.toast(tr("No room on the shed's road: clear it first"), false, 3000);
      return audio.refuse();
    }
    hud.refreshTrayBadges();
    game.trackChanged();
    interaction.openEngineCard(engine);
    hud.toast(tr("👑 {name} is out of its shed", { name: game.sim.nameOf(engine) || tr("The Royal Train") }), false, 3200);
    audio.news("done");
    scheduleSave();
  }

  /** The Royal Train's second of game time: an old save's shed given, a new shed's train out, a City's visit. */
  readonly tickRoyal = (seconds: number): void => {
    const { game, hud, scheduleSave, note } = this.host;
    const progress = this.host.progress();
    if (!game.economy.royalShed && earned(game.world, "royal-train") && grantOld(game.world, progress, true)) {
      hud.refreshTrayBadges();
      hud.toast(tr("👑 The Royal Train has a shed now: it's in the tray, Industries tab, Stations. Tap to see it"), true, 6000, () => hud.openTray("industries", "Stations"));
      hud.trayLearned();
      scheduleSave();
      scheduleSave("progress");
    }
    const shed = shedPiece(game.world);
    if (shed !== this.shedSeen) {
      const laid = this.shedSeen !== -2 && shed !== -1;
      this.shedSeen = shed;
      if (laid && inShed(game.world, progress)) this.royalBringOut();
    }
    const { began, ended } = visitTick(game.world, seconds, royalAt(game.world), (townId) => statusOf(game.world, townId).level);
    for (const id of began) {
      const t = game.landscape.towns.find((x) => x.id === id);
      if (t) note({ kind: "milestone", text: tr("👑 A royal visit to {town}! The town keeps a 😊 for a month", { town: t.name }), place: { x: t.centre.x, z: t.centre.z } }, 4200);
    }
    // (A visit over takes its smile: what the town wants goes back up, on its card and for the trains alike.)
    if (began.length > 0 || ended.length > 0) {
      this.host.rewardsChanged();
      this.host.interaction.redrawDepotCard();
      scheduleSave();
    }
  };

  /** The works' second of game time: an engine out of its overhaul says so (src/game/overhauls.ts). */
  readonly tickOverhauls = (seconds: number): void => {
    const { game, hud, scheduleSave } = this.host;
    const out = overhaulTick(game.world, seconds);
    for (const id of out) {
      const grade = gradeOf(game.world, id);
      hud.toast(tr("✨ {engine} is out of the works: {overhaul}, {gives}", { engine: game.sim.nameOf(id) || tr("The engine"), overhaul: say(GRADES[grade - 1].name), gives: say(GRADES[grade - 1].gives) }), true, 4200);
    }
    if (out.length > 0) {
      this.showOverhaul();
      scheduleSave();
    }
  };
}

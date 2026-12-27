import { say, tr } from "../i18n";
import type { Editor } from "../editor/editor";
import { poseCentre } from "../editor/editor";
import { goalMarks } from "../render/goal-marks";
import type { AppContext } from "./app-context";
import { workshopStock } from "./crafting";
import { yardMiddle } from "./industries";
import type { JournalPlace } from "./journal";
import { ruinCard, ruinInWay, ruinNear, siteBlueprint } from "./map-sites";
import { clearPayment, clearRuinEdit, gamePayment, knowsRole, nearestRuin, RUIN_NO_WAY, restoredText, restoreRuin, ruinName, trackCanReach, type RestoreOptions, type RestorePayment } from "./restore";

/**
 * A payment made afresh each time it's asked for, so an undo pays the player's progress as it is then: another device's
 * merged in (cloud saves) replaces it, and the undo steps stay.
 */
const live = (now: () => RestorePayment): RestorePayment => ({ short: () => now().short(), pay: () => now().pay(), refund: () => now().refund() });

export interface RuinsHost extends AppContext {
  /** The editor (made again by a new game or a load): clearing and restoring are undo steps. */
  readonly editor: () => Editor;
  /** Draw the open workshop card again (`force`: even if nothing it shows has changed). */
  readonly showWorkshop: (force?: boolean) => void;
  /** Glide the view to a place (as the News does). */
  readonly flyTo: (place: JournalPlace) => void;
  /** An event in the News (the Journal), and the goals panel told. */
  readonly newsEvent: (text: string, place: JournalPlace) => void;
}

/**
 * Old industries' ruins (map sites) in Game mode, pulled out of `main.ts`: a ruin's card (what's around it, whether
 * track reaches it), Clear and Restore (each one undo step), the "in the way" message for track held over one, and
 * the toast that names a ruin a blueprint just opened, framing it when tapped.
 *
 * Made where `boot()` set the interaction's ruin hooks: it sets `onRuinTap` and `ruinMessage` then.
 */
export class RuinsController {
  /** The ruin whose card is open (site id), or −1. */
  private ruinShown = -1;
  /**
   * Can track be laid to this ruin from the line (`trackCanReach`: a flood fill of the land)? Worked out as its card
   * opens, and again only when the land or the pieces have changed since.
   */
  private reachShown = { key: "", yes: true };
  /** Can this ruin (a site of the map shown) be restored now (its card offers Restore)? Kept till a blueprint is learned. */
  private readonly restorable = new WeakMap<object, { learned: number; yes: boolean }>();

  constructor(private readonly host: RuinsHost) {
    const { game, interaction } = host;
    interaction.onRuinTap = this.openRuin;
    // Track held over a ruin: which, and what a tap on it offers ("An old farm is in the way: tap it to restore or
    // clear it"). Only while a piece is refused for a ruin; a few dozen squares looked at.
    interaction.ruinMessage = (type, flipped, pose) => {
      const c = poseCentre(type, flipped, pose);
      const site = game.landscape.sites?.[ruinNear(game.landscape, c.x, c.z)];
      if (!site || site.cleared) return null;
      const progress = host.progress();
      const mode = host.mode();
      let r = this.restorable.get(site);
      if (r?.learned !== progress.learned.size) {
        r = { learned: progress.learned.size, yes: mode === "game" && ruinCard(game.landscape, site, mode, (id) => progress.learned.has(id)).restore !== null };
        this.restorable.set(site, r);
      }
      return ruinInWay(site, r.yes);
    };
  }

  /** Open an old industry's card: what's around it, what opens it, and Clear the ruin. */
  readonly openRuin = (siteId: number): void => {
    const { game, hud, interaction, audio } = this.host;
    const mode = this.host.mode();
    const site = game.landscape.sites?.[siteId];
    // (Sandbox has no ruins: none is ever made there.)
    if (!site || site.cleared || mode !== "game") return;
    interaction.clearSelection();
    this.ruinShown = siteId;
    const progress = this.host.progress();
    hud.showRuinCard({ ...ruinCard(game.landscape, site, mode, (id) => progress.learned.has(id), workshopStock(game.world)), reach: this.canReach(siteId) ? null : say(RUIN_NO_WAY) });
    audio.tap();
  };

  private canReach(siteId: number): boolean {
    const { game } = this.host;
    const key = `${siteId}:${game.landscape.grid.revision}:${game.layout.piecesVersion}`;
    if (key !== this.reachShown.key) this.reachShown = { key, yes: trackCanReach(game.world, siteId) };
    return this.reachShown.yes;
  }

  /** "Clear the ruin": a few coins (Game mode) take it and its stub away, for track or an industry of your own. */
  clearShownRuin(): void {
    if (this.ruinShown === -1) return;
    const { game, hud, audio } = this.host;
    const mode = this.host.mode();
    const t0 = performance.now();
    // (One undo step, as Restore is: undone, the ruin and its stub come back and the coins are given back.)
    const done = clearRuinEdit(game.world, this.host.editor(), this.ruinShown, {
      pay: mode === "game" ? live(() => clearPayment(this.host.progress())) : undefined,
      changed: () => {
        game.syncRuins();
        if (this.host.mode() === "game") hud.setCoins(this.host.progress().coins);
      },
    });
    if ("why" in done) {
      hud.toast(done.why);
      audio.refuse();
      return;
    }
    this.ruinShown = -1;
    hud.hideCards();
    console.info(`Woodrail: ruin cleared in ${Math.round(performance.now() - t0)} ms`);
    hud.toast(tr("Cleared"));
    audio.putdown(true);
  }

  /**
   * How a restore is paid for and redrawn: Game mode's price (planks from the workshop's yard, coins from hand, as a new
   * industry's are), nothing in Sandbox; the ruins redrawn, and the coins, as it's done, undone or redone.
   */
  private restoreOptions(role: Parameters<typeof gamePayment>[2]): RestoreOptions {
    const { game, hud } = this.host;
    return {
      pay: this.host.mode() === "game" ? live(() => gamePayment(game.world, this.host.progress(), role)) : undefined,
      footprint: game.propLibrary.footprint,
      changed: () => {
        game.syncRuins();
        if (this.host.mode() !== "game") return;
        hud.setCoins(this.host.progress().coins);
        this.host.showWorkshop(true);
      },
    };
  }

  /** "Restore": the ruin's stub becomes its industry, in place (one undoable edit), for about half a new one's price. */
  restoreShownRuin(): void {
    const { game, hud, audio } = this.host;
    const site = this.ruinShown === -1 ? undefined : game.landscape.sites?.[this.ruinShown];
    if (!site) return;
    const t0 = performance.now();
    const done = restoreRuin(game.world, this.host.editor(), site.id, this.restoreOptions(site.role));
    if ("why" in done) {
      hud.toast(done.why, false, 3200);
      audio.refuse();
      return;
    }
    const ms = performance.now() - t0;
    this.ruinShown = -1;
    hud.hideCards();
    console.info(`Woodrail: ruin restored in ${ms.toFixed(1)} ms (ruins tile rebuilt in ${game.ruinsView.lastBuildMs.toFixed(1)} ms)`);
    // What it makes, what to do next and where its goods go (from the recipes), once; a tap frames it.
    const at = game.layout.getPiece(done.pieceId)?.pose;
    // (Naming only the industries the player knows: learned, or one on the map.)
    const progress = this.host.progress();
    const said = restoredText(site.role, (r) => knowsRole(r, progress.learned, (role) => game.economy.allDepots().some((d) => d.role === role)));
    hud.toast(said, true, 6000, at ? () => this.showSpot(yardMiddle(at)) : undefined);
    audio.putdown(true);
    if (this.host.mode() === "game") {
      hud.refreshTrayBadges();
      this.host.scheduleSave();
    }
  }

  /**
   * A blueprint just learned opens old industries' ruins (Farming, an old farm): the one nearest the player's line is
   * named, in a toast that frames it when tapped ("Old farm by Larkfield can be restored").
   */
  ruinOpened(tech: string): void {
    const { game, hud } = this.host;
    const sites = (game.landscape.sites ?? []).filter((s) => !s.cleared && siteBlueprint(s.role)?.id === tech);
    if (sites.length === 0) return;
    const fixed = new Set([...game.stations.values(), ...game.depots.values(), ...game.ruins.values()]);
    const line = [...game.layout.pieceIds()].filter((id) => !fixed.has(id)).map((id) => game.layout.getPiece(id)!.pose);
    const site = nearestRuin(game.landscape, sites[0].role, line.length > 0 ? line : game.landscape.towns.map((t) => t.station));
    if (!site) return;
    const place = { x: site.centre.x, z: site.centre.z };
    const text = `${ruinName(game.landscape, site)} can be restored`;
    this.host.newsEvent(text, place);
    hud.toast(text, true, 4200, () => this.showRuin(site.id));
  }

  /** Frame a spot and ring it (a tapped toast: an old industry just restored). */
  private showSpot(at: { x: number; z: number }): void {
    const { game } = this.host;
    this.host.flyTo({ x: at.x, z: at.z });
    const i = game.landscape.grid.cellAtWorld(at.x, at.z);
    const marks = goalMarks(game.scene, [{ x: at.x, y: i < 0 ? 0 : game.landscape.grid.groundY(i), z: at.z }]);
    if (marks) game.flourishes.add(marks);
    game.invalidate();
  }

  /** Frame a ruin and ring it (a tapped toast: "Old farm by Larkfield can be restored"). */
  private showRuin(siteId: number): void {
    const { game } = this.host;
    const site = game.landscape.sites?.[siteId];
    if (!site || site.cleared) return;
    this.host.flyTo({ x: site.centre.x, z: site.centre.z });
    const i = game.landscape.grid.cellAtWorld(site.centre.x, site.centre.z);
    const marks = goalMarks(game.scene, [{ x: site.centre.x, y: i < 0 ? 0 : game.landscape.grid.groundY(i), z: site.centre.z }]);
    if (marks) game.flourishes.add(marks);
    game.invalidate();
  }
}

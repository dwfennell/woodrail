import { say, tr } from "../i18n";
import { poseCentre, poseForCentre, type Placement, type RiserAt } from "../editor/editor";
import { BLOCK_MESSAGES, hillMessage, levelsAbove, tunnelsOn, type BlockReason } from "../landscape";
import { checkProp, inFootprint, PROP_MESSAGES, scaleFootprint, standsAside, TrackIndex, type Footprint, type PropBlock } from "../props/placement";
import { placeOn } from "../props/kinds";
import type { PropPose } from "../props/store";
import { findBuilding } from "../props/towns";
import { connectorRef, DRAW_TYPES, findOverlap, findSnap, gapFill, getPieceDef, isBridge, isFarBridge, isPlainStraight, kitOf, Layout, lowCrossings, METRO_KIT, normalizeAngle, pieceOfRef, RISER_HEIGHT, SNAP_CAPTURE_RADIUS, solveParentPose, SPLICE_POINTS, straightLength, type Ignore, type PieceTypeId, type Pose, type SnapResult } from "../track";
import type { Hud } from "../ui/hud";
import { checkYard, flipHint, footprintInYards, hasFootprint, inYardMessage, isYardBlock, placedYard, propPhrase, townMessage, trackInYards, yardMessage, type PlacedYard, type YardBlock, type YardObstacle } from "./depot-footprint";
import { refusalText } from "./drop";
import { BRIDGE_NO_ROOM } from "./far-bridge";
import type { Game } from "./game";
import type { SiteMove } from "./grand";
import { mirrors, SPLICE_MESSAGES, type Mode, type PlaceBlock } from "./interaction-types";
import { haltName, secretOfPiece } from "./secrets";
import { POST_ROOM } from "./signal-place";
import { OLD_SITES } from "./map-sites";
import { trackBlock, trackSupport, type TrackRules } from "./track-rules";
import { planBore, TUNNEL_MESSAGES, type TunnelPlan } from "./tunnel-dig";
import { DIG_MESSAGES, DIG_TRAIN, planUnderpass, planUnderpassAhead, UNDER_BRIDGE, type DigPlan } from "./underpass-dig";
import { DEPOT_NAMES, INDUSTRY_ROLE, movableMapDepot } from "./world";

/** What the placement rules read from the interaction that owns them (its game, and the hooks main sets on it). */
export interface PlaceRulesHost {
  readonly game: Game;
  readonly hud: Hud;
  /** Is a piece held (a drag-piece gesture)? Its yard checks are kept while it is. */
  readonly holding: () => boolean;
  /** Sandbox: props move freely (not a town's buildings or a grand site in Game mode). */
  readonly propsEditable: () => boolean;
  readonly tunnelStock: () => (() => number) | null;
  readonly siteRule: () => ((type: PieceTypeId, pose: Pose, ignoreId: Ignore, y?: number) => string | null) | null;
  readonly ruinMessage: () => ((type: PieceTypeId, flipped: boolean, pose: Pose) => string | null) | null;
  readonly siteTown: () => ((propId: number) => number) | null;
  readonly siteMove: () => ((propId: number) => SiteMove | null) | null;
}

/**
 * Where a piece or prop may go, and what to say when it can't: the track's rules (`trackBlock`, `trackSupport`), the
 * underpasses and tunnels a drop digs, depots' yards, a mode's own site rule, and the hints (Turn, Flip) a refused
 * piece offers. The answers are kept per spot and edit: they're asked on every move while something is held.
 * Split out of `Interaction` (src/game/interaction.ts), which keeps thin delegates for its public names.
 */
export class PlaceRules {
  private readonly game: Game;

  constructor(private readonly host: PlaceRulesHost) {
    this.game = host.game;
  }

  /** Why a piece can't go here (the landscape, or another piece in the way), or null when it can (see `trackBlock`). */
  blockedBy(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore): BlockReason | null {
    return trackBlock(this.rules, type, flipped, pose, y, ignoreId);
  }

  /** The track's own placement rules, on the map as it is now (see `TrackRules`). */
  readonly rules: TrackRules = ((self: PlaceRules): TrackRules => ({
    // (Read when asked: a new map replaces the landscape and layout.)
    get land() {
      return self.game.landscape;
    },
    get layout() {
      return self.game.layout;
    },
    get props() {
      return self.game.props;
    },
    footprint: (asset: string) => self.game.propLibrary.footprint(asset),
  }))(this);

  /**
   * Can a piece go here, and what holds it up: null and the risers to add under ends in the air, or why not (the
   * landscape, another piece, nothing under an end, or no room for its risers).
   */
  placement(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore, ahead = true): { reason: PlaceBlock | null; risers: RiserAt[] } {
    let reason: PlaceBlock | null = this.blockedBy(type, flipped, pose, y, ignoreId);
    // A bridge one level up over track: an underpass dug under it lets the trains through (`planUnderpass`).
    if ((reason === "headroom" || reason === "piece") && isBridge(type)) {
      const plan = this.digPlan(type, flipped, pose, y, ignoreId);
      if (plan?.kind === "dig") {
        // A train standing on the straights it would take up: not till it's moved.
        if (plan.covers.some((id) => this.game.sim.pieceOccupied(id))) {
          this.digWhy = say(DIG_TRAIN);
          reason = "dig";
        } else reason = null;
      } else if (plan?.kind === "refused") {
        this.digWhy = say(DIG_MESSAGES[plan.why]);
        reason = "dig";
      }
    }
    // A new plain straight on the ground under a bridge one level up: straights on from its end to an underpass under
    // the bridge go down in its place (`planUnderpassAhead`). An underpass laid by hand there: said where it goes.
    // Draw (`ahead` false): its own plain pieces under a bridge are "under-bridge", for it to lay straights on to an
    // underpass instead (`DrawLine.underBridge`; it asks `planUnderpassAhead` from the line's end).
    // (A curve too: a line drawn at a slant zigzags, and the piece that meets the bridge may be one.)
    if ((reason === "headroom" || reason === "piece") && !ahead && (isPlainStraight(type) || DRAW_TYPES.includes(type)) && this.underBridge(type, flipped, pose, y, ignoreId)) reason = "under-bridge";
    if ((reason === "headroom" || reason === "piece") && ahead && ignoreId === -1 && isPlainStraight(type)) {
      const plan = this.aheadPlan(type, flipped, pose, y);
      if (plan?.kind === "dig") reason = null;
      else if (plan?.kind === "refused") {
        this.digWhy = say(DIG_MESSAGES[plan.why]);
        reason = "dig";
      }
    }
    // A new plain straight on the felt run into a hill's side: a tunnel under the hill goes down in its place
    // (`planBore`): straights, a short mouth down, track a level under, a mouth up out the far side.
    if (reason === "hill" && ahead && ignoreId === -1 && tunnelsOn() && isPlainStraight(type)) {
      const plan = this.borePlan(type, flipped, pose, y);
      if (plan?.kind === "bore") {
        const stock = this.host.tunnelStock();
        const short = stock && stock() < 2;
        if (short) {
          this.digWhy = tr("A tunnel takes two short tunnel mouths: make them at the workshop");
          reason = "dig";
        } else {
          // (The straight itself doesn't go down: the tunnel's pieces do, each checked as the plan was made.)
          const site = this.host.siteRule()?.(type, pose, ignoreId) ?? null;
          if (!site) return { reason: null, risers: [] };
          this.siteWhy = site;
          return { reason: "site", risers: [] };
        }
      } else if (plan?.kind === "refused" && plan.why !== "none") {
        this.digWhy = say(TUNNEL_MESSAGES[plan.why]);
        reason = "dig";
      }
    }
    if (reason === "headroom" && type === "underpass") {
      this.digWhy = tr("Put the underpass's middle under the bridge");
      reason = "dig";
    }
    // A hill in the way: say how far up it is, and how to get there (only worked out when it's so).
    if (reason === "hill") this.hillWhy = hillMessage(levelsAbove(this.game.landscape, type, flipped, pose, y));
    // A depot is told it's the depot (its name, as its yard's messages say), not the track, that keeps out of town.
    if (reason === "town") this.townWhy = townMessage(type);
    // An old industry's ruin: which, and what a tap on it offers (only worked out when it's so).
    if (reason === "ruin") this.ruinWhy = this.host.ruinMessage()?.(type, flipped, pose) ?? say(BLOCK_MESSAGES.ruin);
    if (reason) return { reason, risers: [] };
    // A depot's yard and buildings beside its track need room too; other track keeps out of a player's depot's yard.
    const yard = this.yardBlock(type, pose, y, ignoreId) ?? this.inYard(type, flipped, pose, y, ignoreId);
    if (yard) return { reason: yard, risers: [] };
    const s = trackSupport(this.rules, type, flipped, pose, y, ignoreId);
    if (s.reason) return { reason: s.reason, risers: [] };
    const site = this.host.siteRule()?.(type, pose, ignoreId, y) ?? null;
    if (site) {
      this.siteWhy = site;
      return { reason: "site", risers: [] };
    }
    return { reason: null, risers: s.risers };
  }

  /**
   * The underpass a bridge put down here would dig (see `planUnderpass`), worked out once per spot and edit (it's asked
   * on every move while a bridge is held over track).
   */
  digPlan(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore): DigPlan | null {
    const ignore = typeof ignoreId === "number" ? String(ignoreId) : [...ignoreId].join(",");
    const key = `${type}|${flipped}|${pose.x.toFixed(2)}|${pose.z.toFixed(2)}|${pose.heading.toFixed(4)}|${y}|${ignore}|${this.game.trackVersion}`;
    if (this.digFor?.key !== key) this.digFor = { key, plan: planUnderpass(this.rules, type, flipped, pose, y, ignoreId) };
    return this.digFor.plan;
  }
  private digFor: { key: string; plan: DigPlan | null } | null = null;

  /** The straights and underpass a new straight under a bridge lays in its place (see `planUnderpassAhead`), once per spot and edit. */
  aheadPlan(type: PieceTypeId, flipped: boolean, pose: Pose, y: number): DigPlan | null {
    const key = `${type}|${flipped}|${pose.x.toFixed(2)}|${pose.z.toFixed(2)}|${pose.heading.toFixed(4)}|${y}|${this.game.trackVersion}`;
    if (this.aheadFor?.key !== key) this.aheadFor = { key, plan: planUnderpassAhead(this.rules, type, flipped, pose, y, -1) };
    return this.aheadFor.plan;
  }
  private aheadFor: { key: string; plan: DigPlan | null } | null = null;

  /** The tunnel a new straight run into a hill's side lays in its place (see `planBore`), once per spot and edit. */
  borePlan(type: PieceTypeId, flipped: boolean, pose: Pose, y: number): TunnelPlan | null {
    const key = `${type}|${flipped}|${pose.x.toFixed(2)}|${pose.z.toFixed(2)}|${pose.heading.toFixed(4)}|${y}|${this.game.trackVersion}`;
    if (this.boreFor?.key !== key) this.boreFor = { key, plan: planBore(this.rules, type, flipped, pose, y) };
    return this.boreFor.plan;
  }
  private boreFor: { key: string; plan: TunnelPlan | null } | null = null;
  /** Is a straight here on the ground under a bridge one level up (and only that in its way, a level up)? */
  private underBridge(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore): boolean {
    const layout = this.game.layout;
    const lows = lowCrossings(layout, type, flipped, pose, y, ignoreId);
    return lows.length === 1 && isBridge(layout.getPiece(lows[0])!.type) && Math.abs(layout.getPiece(lows[0])!.y - y - RISER_HEIGHT) < 1;
  }

  /** The message for the last "dig" refusal (why no underpass can go under the bridge). */
  private digWhy = say(DIG_MESSAGES.busy);

  /** The message for the last "site" refusal. */
  private siteWhy = "";
  /** The message for the last "ruin" refusal. */
  private ruinWhy = say(BLOCK_MESSAGES.ruin);

  /**
   * Is there room beside a depot piece's track for its yard (see `checkYard`)? Null for other pieces, and for a map's
   * own depots (they stand where the map put them). While a depot is held, the last answer is kept for its pose.
   */
  yardBlock(type: PieceTypeId, pose: Pose, y: number, ignoreId: Ignore): YardBlock | null {
    // (A metro stop's footprint is its entrance, up on a town's green or street: its own rule, `metroTown`.)
    if (!hasFootprint(type) || type === METRO_KIT) return null;
    const own = typeof ignoreId === "number" ? ignoreId : (ignoreId.values().next().value ?? -1);
    if (own !== -1 && this.fixedLabel(own) !== null && !this.movesAsPlaced(own)) return null;
    const g = this.game;
    const ignoreKey = typeof ignoreId === "number" ? ignoreId : [...ignoreId].join(",");
    const key = `${type}|${pose.x}|${pose.z}|${pose.heading}|${y}|${ignoreKey}|${g.layout.pieceCount}|${g.landscape.grid.revision}|${g.props.version}`;
    const held = this.host.holding();
    const hit = held ? this.yardMemo.find((e) => e.key === key) : undefined;
    if (hit) {
      this.yardWhy = hit.message;
      return hit.why;
    }
    const why = checkYard({ land: g.landscape, layout: g.layout, props: g.props, footprint: g.propLibrary.footprint }, type, pose, y, ignoreId, this.yardWhat);
    if (why) this.yardWhy = yardMessage(type, why, this.yardWhat.what);
    // (Two kept: held at a joint, both straights' places are checked on each move.)
    this.yardMemo = held ? [{ key, why, message: this.yardWhy }, ...this.yardMemo.slice(0, 1)] : [];
    return why;
  }
  /**
   * Does a piece (not a depot: those check their own yard against others') run into a player's depot's yard? Then
   * "in-yard", saying whose. Bounding boxes first, against the few player depots.
   */
  inYard(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore): "in-yard" | null {
    if (INDUSTRY_ROLE[type] || hasFootprint(type)) return null;
    const yard = trackInYards(this.playerYards(), type, flipped, pose, y, ignoreId);
    if (yard) this.inYardWhy = inYardMessage(yard.type);
    return yard ? "in-yard" : null;
  }
  /** The message for the last "in-yard" refusal ("That's the workshop's yard"). */
  private inYardWhy = "";

  /**
   * The yards of the depots the player placed (not the map's own, nor one in the hand), and the ground of the kit
   * pieces on the map (also not one in the hand), with their bounding boxes: built again only when one of them is
   * placed, moved or taken up (a key of their poses: a few numbers each).
   */
  private playerYards(): readonly PlacedYard[] {
    const g = this.game;
    const layout = g.layout;
    let key = "";
    for (const d of g.economy.allDepots()) {
      const p = layout.getPiece(d.pieceId);
      if (!p || !INDUSTRY_ROLE[p.type] || layout.isLifted(d.pieceId)) continue;
      key += `${d.pieceId}:${p.pose.x}:${p.pose.z}:${p.pose.heading}:${p.y};`;
    }
    const kits = g.kitView.pieceIds();
    for (const id of kits) {
      const p = layout.getPiece(id);
      if (!p || layout.isLifted(id)) continue;
      key += `k${id}:${p.pose.x}:${p.pose.z}:${p.pose.heading}:${p.y};`;
    }
    // (The map's own depots have their squares on the map, but one moved: its yard is with the player's, by its piece.)
    let moved = 0;
    for (const d of g.landscape.depots) if (d.moved) moved++;
    key += `m${moved}`;
    if (this.yardsFor?.key === key) return this.yardsFor.yards;
    const fixed = new Set([...g.depots].filter(([depotId]) => !g.landscape.depots[depotId]?.moved).map(([, id]) => id));
    const yards: PlacedYard[] = [];
    for (const d of g.economy.allDepots()) {
      const p = layout.getPiece(d.pieceId);
      // (A kit piece that's a cargo stop has its ground with the kits, below.)
      if (!p || fixed.has(d.pieceId) || layout.isLifted(d.pieceId) || kitOf(p.type)) continue;
      const yard = placedYard(d.pieceId, p.type, p.pose, p.y);
      if (yard) yards.push(yard);
    }
    for (const id of kits) {
      const p = layout.getPiece(id);
      if (!p || layout.isLifted(id)) continue;
      const yard = placedYard(id, p.type, p.pose, p.y);
      if (yard) yards.push(yard);
    }
    this.yardsFor = { key, yards };
    return yards;
  }
  private yardsFor: { key: string; yards: PlacedYard[] } | null = null;

  /**
   * What the player has put where a signal's post would stand at plan (x, z): a depot's or kit's yard pad, or a prop
   * (a phrase: "a yard", "a red barn"), else null. The game's `PostGround` asks it after the landscape (`groundForPost`).
   * A box test first: the post against each prop's footprint's reach.
   */
  postObstacle(x: number, z: number): string | null {
    const post: Footprint = { cx: 0, cz: 0, hw: POST_ROOM / 2, hd: POST_ROOM / 2 };
    if (footprintInYards(this.playerYards(), post, { x, z, heading: 0 })) return tr("a yard");
    const g = this.game;
    for (const prop of g.props.all()) {
      // (A crossing's prop stands on its crossing's track: its look, not in anything's way.)
      const fp = standsAside(prop.asset) ? undefined : scaleFootprint(g.propLibrary.footprint(prop.asset), prop.scale);
      if (!fp) continue;
      const reach = Math.abs(fp.cx) + Math.abs(fp.cz) + fp.hw + fp.hd + POST_ROOM;
      if (Math.abs(prop.x - x) > reach || Math.abs(prop.z - z) > reach) continue;
      if (inFootprint(fp, prop, x, z, POST_ROOM / 2)) return propPhrase(prop);
    }
    return null;
  }

  /** A prop's footprint in a player's depot's yard: "yard", the message saying whose. */
  propInYard(fp: Footprint, pose: Pick<Pose, "x" | "z" | "heading">): PropBlock | null {
    const yard = footprintInYards(this.playerYards(), fp, pose);
    if (yard) this.inYardWhy = inYardMessage(yard.type);
    return yard ? "yard" : null;
  }

  /** The depot of the station of the town a building's prop is in, or −1. */
  townStation(propId: number): number {
    const g = this.game;
    const building = g.props.get(propId)?.building;
    const found = building === undefined ? null : findBuilding(g.landscape, building);
    // (A grand project's site: its city's.)
    const site = this.grandSite(propId) ? (this.host.siteTown()?.(propId) ?? -1) : -1;
    const piece = found ? g.stations.get(found.town.id) : site >= 0 ? g.stations.get(site) : undefined;
    return piece === undefined ? -1 : (g.economy.depotAtPiece(piece)?.id ?? -1);
  }


  /**
   * Would grand site `propId` fit where it stands, turned to `heading`? The same rule as a drag's (`checkProp`, the
   * yards, its city's `siteMove`). Its pose there, or why not.
   */
  siteFits(propId: number, heading: number): PropPose | string {
    const g = this.game;
    const p = g.props.get(propId);
    const site = p ? this.host.siteMove()?.(propId) : null;
    if (!p || !site) return say(PROP_MESSAGES.site);
    if (site.snap) {
      const at = site.snap(p.x, p.z);
      return at ? { ...at, y: 0 } : say(BRIDGE_NO_ROOM);
    }
    const pose = { x: p.x, z: p.z, heading };
    const c = checkProp({ land: g.landscape, track: new TrackIndex(g.layout), props: g.props, footprint: g.propLibrary.footprint }, site.fp, pose, placeOn(p.asset), propId);
    if (c.kind !== "clear") return this.propMessage(c.reason);
    if (this.propInYard(site.fp, pose)) return this.propMessage("yard");
    const why = site.why(pose);
    return why ?? { ...pose, y: c.y };
  }

  /** Is this prop a grand project's site in Game mode? */
  grandSite(propId: number): boolean {
    return !this.host.propsEditable() && (this.host.siteTown()?.(propId) ?? -1) >= 0;
  }

  /** Is this prop a town's building in Game mode (moved only about its town: see town-moves.ts)? */
  townHouse(propId: number): boolean {
    return !this.host.propsEditable() && this.game.props.get(propId)?.building !== undefined;
  }

  /** What to say for a prop that can't go somewhere. */
  propMessage(reason: PropBlock): string {
    return reason === "yard" ? this.inYardWhy : reason === "site" ? this.siteWhyText : say(PROP_MESSAGES[reason]);
  }

  /** Why the site held can't go where it is (`siteMove`'s `why`). */
  siteWhyText = "";

  /** The last two yard checks while a depot was held, for their inputs (cleared when it's put down). */
  /** A held depot was put down or let go: its yard checks are not kept. */
  clearYardMemo(): void {
    this.yardMemo = [];
  }
  private yardMemo: { key: string; why: YardBlock | null; message: string }[] = [];
  /** The message for the last yard refusal ("The workshop's yard is on a hill"). */
  private yardWhy = "";
  /** What the last yard check found in the way (one object, reused on every move). */
  private readonly yardWhat: YardObstacle = { what: null };

  /**
   * A depot refused (`reason`: no room for its yard, too few trees by it, the river under it): would it go turned right
   * round (Flip), its yard on the other side of the line? Worked out only while it's refused, once per spot.
   */
  depotFlipHint(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore, reason: PlaceBlock): string | null {
    const ignoreKey = typeof ignoreId === "number" ? ignoreId : [...ignoreId].join(",");
    // not shown: a key
    const key = `flip|${type}|${flipped}|${pose.x}|${pose.z}|${pose.heading}|${y}|${ignoreKey}|${reason}|${this.game.layout.pieceCount}`;
    if (this.hintFor?.key === key) return this.hintFor.hint;
    const said = { memo: this.yardMemo, yard: this.yardWhy, site: this.siteWhy, hill: this.hillWhy, town: this.townWhy, ruin: this.ruinWhy, inYard: this.inYardWhy };
    // Turned right round on the same track (where the splice puts it held the other way), all of it checked.
    const hint = this.splices(type) ? flipHint(type, pose, (turned) => this.placement(type, flipped, turned, y, ignoreId).reason, reason) : null;
    // (The turned-round check mustn't take the place of what's said, or remembered, for where it's held.)
    this.yardMemo = said.memo;
    this.yardWhy = said.yard;
    this.siteWhy = said.site;
    this.hillWhy = said.hill;
    this.townWhy = said.town;
    this.ruinWhy = said.ruin;
    this.inYardWhy = said.inYard;
    this.hintFor = { key, hint };
    return hint;
  }

  /**
   * A piece seated on an end where it can't go: would it go there by another of its ends (turned), or the other hand
   * (flipped)? Then that's what to say, not why it can't go as it is. Kept for the seat it was worked out for (a few
   * placement checks, only while it's refused).
   */
  fitHint(type: PieceTypeId, flipped: boolean, snap: Extract<SnapResult, { kind: "snapped" }>, pieceId: number): string | null {
    // (Seated on no end, e.g. taking straights' place: nothing to turn about.)
    if (snap.target < 0) return null;
    const key = `${type}|${flipped}|${snap.target}|${snap.connector}|${pieceId}|${this.game.layout.pieceCount}`;
    if (this.hintFor?.key === key) return this.hintFor.hint;
    const t = this.game.layout.worldConnector(snap.target, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
    const seat = { x: t.x, z: t.z, heading: t.heading + Math.PI };
    const fits = (hand: boolean, skip: number) =>
      getPieceDef(type, hand).connectors.some((c, k) => {
        if (k === skip || Math.abs(t.y - (snap.y + c.y)) > 2) return false;
        const pose = solveParentPose(c.pose, seat, { x: 0, z: 0, heading: 0 });
        return this.placement(type, hand, pose, t.y - c.y, pieceId).reason === null;
      });
    const flippable = mirrors(type);
    const hint = fits(flipped, snap.connector) ? tr("Turn it to fit (↻\u00a0Turn)") : flippable && fits(!flipped, -1) ? tr("Flip it to fit (⇋\u00a0Flip)") : null;
    this.hintFor = { key, hint };
    return hint;
  }
  private hintFor: { key: string; hint: string | null } | null = null;

  /** A piece flipped by the player that can't go here as flipped: why, and that Flip puts it back. */
  flipHint(reason: PlaceBlock): string {
    return tr("Flipped, it won't fit: {why} (⇋\u00a0Flip back)", { why: this.blockMessage(reason) });
  }

  /**
   * The same end, seated by another of the piece's ends, as held otherwise (not mirrored), where it can go: the one
   * turning it least from how it's held. Null if none. Worked out once per seat while it's refused.
   */
  turnedSeat(type: PieceTypeId, flipped: boolean, snap: Extract<SnapResult, { kind: "snapped" }>, pieceId: number): Extract<SnapResult, { kind: "snapped" }> | null {
    const key = `${type}|${flipped}|${snap.target}|${snap.connector}|${pieceId}|${this.game.layout.pieceCount}`;
    if (this.turnedFor?.key === key) return this.turnedFor.seat;
    const t = this.game.layout.worldConnector(snap.target, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
    const at = { x: t.x, z: t.z, heading: t.heading + Math.PI };
    let best: Extract<SnapResult, { kind: "snapped" }> | null = null;
    let bestTurn = Infinity;
    getPieceDef(type, flipped).connectors.forEach((c, k) => {
      if (k === snap.connector || Math.abs(t.y - (snap.y + c.y)) > 2) return;
      const pose = solveParentPose(c.pose, at, { x: 0, z: 0, heading: 0 });
      const y = t.y - c.y;
      if (this.placement(type, flipped, pose, y, pieceId).reason !== null) return;
      const turn = Math.abs(normalizeAngle(pose.heading - snap.pose.heading));
      if (turn >= bestTurn) return;
      bestTurn = turn;
      best = { ...snap, pose, y, connector: k };
    });
    this.turnedFor = { key, seat: best };
    return best;
  }
  private turnedFor: { key: string; seat: Extract<SnapResult, { kind: "snapped" }> | null } | null = null;

  /**
   * A piece held loose where it can't go: would it seat clear on an end there, turned another way (an eighth of a turn
   * at a time)? Then say "Turn it to fit". Worked out once per spot (to the nearest 12 mm) while it's refused.
   */
  turnHint(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, pieceId: number): string | null {
    // not shown: a key
    const key = `loose|${type}|${flipped}|${Math.round(pose.x / 12)}|${Math.round(pose.z / 12)}|${pose.heading.toFixed(2)}|${y}|${this.game.layout.pieceCount}`;
    if (this.hintFor?.key === key) return this.hintFor.hint;
    let hint: string | null = null;
    for (let k = 1; k < 8 && !hint; k++) {
      // Turned about its middle, as Turn turns a held piece.
      const centre = poseCentre(type, flipped, pose);
      const at = poseForCentre(type, flipped, centre.x, centre.z, pose.heading + (k * Math.PI) / 4);
      const s = findSnap(this.game.layout, type, flipped, at, y, pieceId, SNAP_CAPTURE_RADIUS);
      if (s.kind === "snapped" && this.placement(type, s.flipped, s.pose, s.y, pieceId).reason === null) hint = tr("Turn it to fit (↻\u00a0Turn)");
    }
    this.hintFor = { key, hint };
    return hint;
  }

  /**
   * Why a piece of `type` can't go down at `pose` (as a drop would say it), with piece `ignoreId` not counted; null if
   * it can (a town's station upgraded in place: src/game/station-upgrade.ts).
   */
  placeWhy(type: PieceTypeId, pose: Pose, y: number, ignoreId: number): string | null {
    const r = this.placement(type, false, pose, y, ignoreId).reason;
    return r ? this.blockMessage(r) : null;
  }

  /** As `placeWhy`, for a piece mirrored or not, leaving out of the checks the pieces `ignore` (ones about to be taken up). */
  placeWhyIgnoring(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: Ignore): string | null {
    const r = this.placement(type, flipped, pose, y, ignore).reason;
    return r ? this.blockMessage(r) : null;
  }

  /** What to say for a piece refused for `reason` (never nothing: a refusal always says something). */
  blockMessage(reason: PlaceBlock): string {
    return refusalText(this.blockWhy(reason));
  }

  private blockWhy(reason: PlaceBlock): string {
    if (reason === "hill") return this.hillWhy;
    if (reason === "town") return this.townWhy;
    if (reason === "ruin") return this.ruinWhy;
    if (reason === "splice-fit" || reason === "splice-busy" || reason === "splice-onto") return say(SPLICE_MESSAGES[reason]);
    if (isYardBlock(reason)) return this.yardWhy;
    if (reason === "in-yard") return this.inYardWhy;
    if (reason === "dig") return this.digWhy;
    if (reason === "under-bridge") return say(UNDER_BRIDGE);
    return reason === "site" ? this.siteWhy : say(BLOCK_MESSAGES[reason]);
  }

  /** The message for the last "hill" refusal (how many levels up, and how to climb it). */
  private hillWhy = say(BLOCK_MESSAGES.hill);
  /** The message for the last "town" refusal (what keeps out of town: the track, or a depot by name). */
  private townWhy = say(BLOCK_MESSAGES.town);

  /** Check a would-be position for piece `id` (turned or flipped in place: no risers are added), explaining a refusal. */
  allowed(id: number, type: PieceTypeId, flipped: boolean, pose: Pose, y: number): boolean {
    const p = this.placement(type, flipped, pose, y, id);
    const reason = p.reason ?? (p.risers.length > 0 ? "unsupported" : null);
    if (reason) this.host.hud.refuse(this.blockMessage(reason));
    return reason === null;
  }
  /**
   * Is this a depot piece, or a kit that splices (`KitDef.splices`), which is dropped onto a straight of a line to take
   * its place (and turns round to flip)?
   */
  splices(type: PieceTypeId): boolean {
    return (!!INDUSTRY_ROLE[type] || !!kitOf(type)?.splices) && straightLength(type, false) > 0;
  }

  /**
   * Is it dropped onto a line's straights to take their place: a depot or splicing kit (`splices`), or points from the
   * tray (`SPLICE_POINTS`: a split or a switch, its straight-on leg along the line, its branch to the side it's held;
   * 2026-11-16, so a track laid beside a line can be joined to it). Points held at a line's open end still go on from it.
   */
  splicesIn(type: PieceTypeId): boolean {
    return this.splices(type) || SPLICE_POINTS.has(type);
  }

  /**
   * The track ends a placed piece is joined to, from its first end's to its second's, if it's joined at both ends
   * and only to plain track (not a station or a depot); else null.
   */
  inlineEnds(pieceId: number): [number, number] | null {
    const layout = this.game.layout;
    const ends: number[] = [];
    for (const i of [0, 1]) {
      const partner = layout.joinedConnector(connectorRef(pieceId, i));
      const q = partner === -1 ? undefined : layout.getPiece(pieceOfRef(partner));
      if (!q || q.type === "station" || INDUSTRY_ROLE[q.type] || q.type.startsWith("depot-") || kitOf(q.type) || getPieceDef(q.type, q.flipped).paths.length === 0) return null;
      ends.push(partner);
    }
    return [ends[0], ends[1]];
  }

  /**
   * Straights to close the gap a depot moved off a line leaves (see `gapFill`), or none: none unless it was inline,
   * the ends it was joined to are still free (it wasn't put back between them, nor onto them), and straights there
   * would be clear of everything, the depot where it's going and its yard included.
   */
  fillFor(m: Extract<Mode, { kind: "drag-piece" }>, pose: Pose, y: number): Placement[] {
    if (!m.leaves || m.pieceId === -1) return [];
    const g = this.game;
    const [from, to] = m.leaves;
    // (Moved onto the straight next to where it was: that straight goes, but the depot takes its place end for end,
    // so the gap it leaves is the same, filled between the same ends.)
    const fill = gapFill(g.layout, from, to);
    if (!fill) return [];
    // The depot where it's going, by itself: the fill mustn't run into it or its yard.
    const alone = new Layout();
    alone.addPiece(m.type, pose, y, m.flipped);
    const yard = placedYard(m.pieceId, m.type, pose, y);
    const ignore = new Set([m.pieceId, ...(m.covers ?? [])]);
    for (const f of fill) {
      if (findOverlap(alone, f.type, false, f.pose, f.y, -1) !== -1) return [];
      if (yard && trackInYards([yard], f.type, false, f.pose, f.y, -1)) return [];
      const p = this.placement(f.type, false, f.pose, f.y, ignore);
      if (p.reason !== null || p.risers.length > 0) return [];
    }
    return fill.map((f) => ({ type: f.type, pose: f.pose, y: f.y }));
  }
  /**
   * The piece of an industry you placed, or the starter map's lumber yard or sawmill (a drag on its yard or buildings
   * moves it), or −1 (another map's own depot).
   */
  movableIndustry(depotId: number): number {
    const d = this.game.economy.depot(depotId);
    const p = d && this.game.layout.getPiece(d.pieceId);
    if (!d || !p || !INDUSTRY_ROLE[p.type] || (this.fixedLabel(d.pieceId) && !this.movesAsPlaced(d.pieceId)) || this.game.sim.pieceOccupied(d.pieceId)) return -1;
    return d.pieceId;
  }

  /** The map depot (`Landscape.depots` id) on this piece, or −1. */
  mapDepotOf(pieceId: number): number {
    for (const [depotId, id] of this.game.depots) if (id === pieceId) return depotId;
    return -1;
  }

  /**
   * Is this one of the map's own depots that moves as an industry you placed (the starter map's lumber yard and
   * sawmill: `movableMapDepot`)? Still the map's own otherwise: not picked with others, nor put back in the box.
   */
  movesAsPlaced(pieceId: number): boolean {
    const id = this.mapDepotOf(pieceId);
    return id !== -1 && movableMapDepot(this.game.landscape, id);
  }

  /** The name of a fixed piece (a town's station or a depot), or null for ordinary track. */
  fixedLabel(pieceId: number): string | null {
    // (A found secret's halt: the game laid it, where the secret is.)
    const secret = secretOfPiece(this.game.world, pieceId);
    if (secret) return haltName(secret);
    const piece = this.game.layout.getPiece(pieceId);
    if (piece && isFarBridge(piece.type)) return tr("The Bridge to the Far Shore");
    for (const [siteId, id] of this.game.ruins) {
      const site = this.game.landscape.sites?.[siteId];
      if (id === pieceId && site) return say(OLD_SITES[site.role]);
    }
    for (const [townId, stationId] of this.game.stations) {
      if (stationId === pieceId) {
        const name = this.game.landscape.towns.find((t) => t.id === townId)?.name;
        return name ? tr("{town} station", { town: name }) : null;
      }
    }
    for (const [depotId, id] of this.game.depots) {
      if (id === pieceId) {
        const depot = this.game.landscape.depots.find((d) => d.id === depotId);
        return depot ? say(DEPOT_NAMES[depot.kind]) : null;
      }
    }
    return null;
  }
}

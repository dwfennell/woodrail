import { Plane, Raycaster, Vector2, Vector3, type Object3D } from "three";
import { CELL, MAX_HEIGHT } from "../landscape";
import type { LeverPost } from "../render/track-view";
import { connectorRef, getPieceDef, isLift, isSecretKit, LIFT_LENGTH, LIFT_RISE, METRO_KIT, RISER_HEIGHT, SNAP_CAPTURE_RADIUS, type WorldConnector } from "../track";
import type { Game } from "./game";
import { CAR_BODY_MID_MM, PLACE_SLACK_PX, shownInTree, TOUCH_SLACK_PX, type Press } from "./interaction-types";
import { signalRoadAt } from "./lineside";
import { ruinAt } from "./map-sites";
import type { RoadHand } from "./road-hand";
import { secretAt } from "./secrets";
import { SIGNAL_ON_PX, type SignalHand } from "./signal-hand";
import { deckTapWins, fingertipWinner, hiddenByHills, inFrontOfCamera, LEVER_SLACK_PX, liftTap, liftTapAlong, nearCarWins, nearestKnob, nearestOnScreen, nearLeverWins, type CarOnScreen, type TapUnder } from "./touch-pick";
import { WONDERS, wonderTapId } from "./wonders";

export interface PickHost {
  readonly game: Game;
  readonly roads: RoadHand;
  readonly signals: SignalHand;
  readonly isPickingPlace: () => boolean;
  /** The prop a tapped one stands for: the site being placed, for a part of it; else itself. */
  readonly siteOf: (propId: number) => number;
  readonly drawsNow: () => boolean;
  readonly selectedPiece: () => number;
  readonly routeGroup: () => Object3D | null;
  readonly hasTapStopDisc: () => boolean;
  readonly hasTapInsertDisc: () => boolean;
  readonly deckRoadMeant: (p: { pieceId: number; at?: { x: number; z: number } }) => boolean;
  readonly onSpan: (pieceId: number, x: number, z: number) => boolean;
  readonly squareAt: (x: number, y: number) => number;
}

/**
 * Raycasting, screen projection, and fingertip-slack picking for Interaction:
 * ground/level planes, exact scene hits, route discs, touch slack for cars/levers/places,
 * train-lift tap disambiguation, and capture-radius / camera-heading helpers.
 */
export class InteractionPicker {
  readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly floor = new Plane(new Vector3(0, 1, 0), 0);
  /** A level plane at some height, for seeing where the pointer points up off the ground. */
  private readonly level = new Plane(new Vector3(0, 1, 0), 0);
  private readonly pegAt = new Vector3();

  constructor(private readonly host: PickHost) {}

  setNdc(x: number, y: number): void {
    const r = this.host.game.canvas.getBoundingClientRect();
    this.ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.host.game.camera);
  }

  /** Where the pointer's ray meets the level plane at `height` (mm). */
  planeAt(x: number, y: number, height: number): Vector3 | null {
    this.setNdc(x, y);
    this.level.constant = -height;
    return this.raycaster.ray.intersectPlane(this.level, new Vector3());
  }

  groundAt(x: number, y: number): Vector3 | null {
    this.setNdc(x, y);
    const p = new Vector3();
    return this.raycaster.ray.intersectPlane(this.floor, p);
  }

  /**
   * What's under the pointer. On touch (`touch`), a car within a fingertip of the tap wins over track, a road, a town's
   * footprint or bare floor (see `nearCarWins`): at the default zoom a car is only 10–20 px long.
   */
  pick(x: number, y: number, touch = false): Press | null {
    const g = this.host.game;
    const pickingPlace = this.host.isPickingPlace();
    const exact = this.pickExact(x, y);
    // (A route's stop disc floats over the cars: it wins. Planning a route, so does a station or depot tapped.)
    if (exact?.kind === "route-stop" || exact?.kind === "route-via" || exact?.kind === "route-insert") return exact;
    if (pickingPlace && exact && (exact.kind === "depot" || (exact.kind === "piece" && g.economy.depotAtPiece(exact.pieceId)))) return exact;
    // Planning, a tap on plain track (or the ground) just beside a station or depot means the place: a via point there
    // was the stray tap's (audit F6). Within a fingertip of the place's track on screen.
    if (pickingPlace && (!exact || exact.kind === "piece")) {
      const place = this.placeNear(x, y, touch ? PLACE_SLACK_PX : PLACE_SLACK_PX / 2);
      if (place !== -1) return { kind: "piece", pieceId: place };
    }
    // A signal's post, within a fingertip of it over the track, a road or the ground; nearer, over a prop or a lever too
    // (a train still wins: the user, "selecting them is also very difficult").
    if (!pickingPlace && g.layout.signalCount > 0 && exact?.kind !== "car") {
      const mark = this.host.signals.markNear(x, y, touch);
      if (mark.id !== -1 && (!exact || exact.kind === "piece" || exact.kind === "road" || mark.d <= SIGNAL_ON_PX)) return { kind: "signal", markId: mark.id };
    }
    if (!touch) return this.deckOverTrain(exact, exact);
    const under: TapUnder = exact ? (exact.kind === "depot" && exact.footprint ? "station" : (exact.kind as TapUnder)) : null;
    // A car or a lever within a fingertip (see `nearCarWins`, `nearLeverWins`): the nearer of them, where it may.
    const car = nearCarWins(under) ? nearestOnScreen(x, y, this.carsOnScreen(), TOUCH_SLACK_PX) : null;
    // (By post: a wye has a lever at each corner, #15.)
    const posts = g.trackView.leverPosts();
    const near = nearestOnScreen(x, y, this.leversOnScreen(posts), LEVER_SLACK_PX);
    const post = near.id === -1 ? null : posts[near.id];
    let lever = { id: post ? post.pieceId : -1, d: near.d };
    const own = exact?.kind === "piece" && exact.pieceId === lever.id;
    if (!post || !nearLeverWins(under, lever.d, own, this.host.drawsNow() || pickingPlace) || this.hiddenFromEye({ x: post.x, y: post.y + post.height / 2, z: post.z })) lever = { id: -1, d: Infinity };
    const won = fingertipWinner(car, lever);
    // (A piece with levers a finger's width apart, a double three-way's: the one whose knob is nearest the tap. Seen
    // from the side, one stands in front of the other's knob, so neither the ray nor the nearest upright can tell.)
    const corner = won === "lever" ? this.nearestKnobAt(x, y, posts, lever.id, post?.corner) : undefined;
    if (won === "lever") return { kind: "lever", pieceId: lever.id, ...(corner ? { corner } : {}), slack: lever.d };
    // (Right on one of a piece's levers, by the ray: still the one whose knob is nearest. The ray meets whichever stands
    // in front, its stick across the other's knob: a tap 8 px off a double three-way's back knob threw the front one.)
    if (won === "exact" && exact?.kind === "lever" && exact.road === undefined) {
      const k = this.nearestKnobAt(x, y, posts, exact.pieceId, exact.corner);
      return { kind: "lever", pieceId: exact.pieceId, ...(k ? { corner: k } : {}) };
    }
    return this.deckOverTrain(won === "car" ? { kind: "car", carId: car!.id } : exact, exact);
  }

  /**
   * Planning: the piece of the station or depot whose track passes within `slack` px of (x, y) on screen (end to end),
   * the nearest; −1 for none. Asked once a tap (a few dozen places at most), never on a move.
   */
  private placeNear(x: number, y: number, slack: number): number {
    const g = this.host.game;
    const r = g.canvas.getBoundingClientRect();
    const v = new Vector3();
    const w = { x: 0, z: 0, heading: 0, y: 0, kind: "peg" } as WorldConnector;
    const toScreen = (): [number, number, number] => {
      v.set(w.x, w.y, w.z).project(g.camera);
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height, v.z];
    };
    const ends: CarOnScreen[] = [];
    for (const d of g.economy.allDepots()) {
      const piece = g.layout.getPiece(d.pieceId);
      if (!piece || getPieceDef(piece.type, piece.flipped).connectors.length < 2) continue;
      g.layout.worldConnector(connectorRef(d.pieceId, 0), w);
      const [ax, ay, az] = toScreen();
      g.layout.worldConnector(connectorRef(d.pieceId, 1), w);
      const [bx, by, bz] = toScreen();
      if (inFrontOfCamera(az, bz)) ends.push({ id: d.pieceId, ax, ay, bx, by });
    }
    return nearestOnScreen(x, y, ends, slack).id;
  }

  /**
   * Of piece `pieceId`'s levers (`posts`), the corner of the one whose knob, where it's drawn (leaning over toward the
   * way it's set), is nearest (x, y) on screen (`nearestKnob`); `fallback` when it has one lever. Asked once a tap.
   */
  private nearestKnobAt(x: number, y: number, posts: readonly LeverPost[], pieceId: number, fallback: number | undefined): number | undefined {
    const own = posts.filter((p) => p.pieceId === pieceId);
    if (own.length < 2) return fallback;
    const g = this.host.game;
    const r = g.canvas.getBoundingClientRect();
    const v = new Vector3();
    const knobs = own.map((p) => {
      if (p.knob) v.set(p.knob.x, p.knob.y, p.knob.z);
      else v.set(p.x, p.y + p.height, p.z);
      v.project(g.camera);
      return { corner: p.corner, sx: r.left + ((v.x + 1) / 2) * r.width, sy: r.top + ((1 - v.y) / 2) * r.height };
    });
    return nearestKnob(x, y, knobs, fallback);
  }

  /** The levers and semaphore posts on screen, base to top (px), for a fingertip's slack. */
  leversOnScreen(posts = this.host.game.trackView.leverPosts()): CarOnScreen[] {
    const g = this.host.game;
    const r = g.canvas.getBoundingClientRect();
    const v = new Vector3();
    const toScreen = (x: number, y: number, z: number): [number, number, number] => {
      v.set(x, y, z).project(g.camera);
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height, v.z];
    };
    const out: CarOnScreen[] = [];
    // (Each by its index in `posts`: a wye's three are one piece's.)
    posts.forEach((p, i) => {
      const [ax, ay, az] = toScreen(p.x, p.y, p.z);
      const [bx, by, bz] = toScreen(p.x, p.y + p.height, p.z);
      // (Behind the camera, it would project back onto the screen, mirrored.)
      if (inFrontOfCamera(az, bz)) out.push({ id: i, ax, ay, bx, by });
    });
    return out;
  }

  /**
   * Is this spot hidden behind a hill from the camera? The hills aren't in the tap's raycast (it would cost a pointer
   * move a test against every block), so a ray can meet a lever standing behind one: asked only of such a hit.
   */
  private hiddenFromEye(at: { x: number; y: number; z: number }): boolean {
    const g = this.host.game;
    const grid = g.landscape.grid;
    const ground = (x: number, z: number) => {
      const i = grid.cellAtWorld(x, z);
      return i === -1 ? 0 : grid.groundY(i);
    };
    return hiddenByHills(g.camera.position, at, ground, MAX_HEIGHT * RISER_HEIGHT, CELL / 4);
  }

  /**
   * A train standing still wholly on a turntable's deck covers most of it: a tap there is the deck's (it turns it) when
   * the tap is on the deck itself (a fingertip's slack doesn't give it to the train), or on the train with the turntable
   * selected (the player is working it). Otherwise, and for a train moving or on ordinary track, `hit` as it was.
   */
  private deckOverTrain(hit: Press | null, exact: Press | null): Press | null {
    if (hit?.kind !== "car") return hit;
    const g = this.host.game;
    // (Turntable controls: the deck's pit by one of its roads, round the train standing on it, means that road.)
    if (exact?.kind === "piece" && g.sim.deckUnder(hit.carId) === exact.pieceId && this.host.deckRoadMeant(exact)) return exact;
    const deck = deckTapWins(g.sim.deckUnder(hit.carId), exact, this.host.selectedPiece());
    return deck === -1 ? hit : { kind: "piece", pieceId: deck, deck: true };
  }

  /** The train lift whose model (its live platform and parts, or its drawing) or unseen track a ray hit, or −1. */
  private liftHit(object: Object3D, batchId: number | undefined, instanceId: number | undefined): number {
    const g = this.host.game;
    const lift = (id: number) => {
      const p = id === -1 ? undefined : g.layout.getPiece(id);
      return p && isLift(p.type) ? id : -1;
    };
    if (object.userData.kind === "switch-lever") return lift(object.userData.pieceId as number);
    const kit = g.kitView.pieceAt(object, batchId);
    if (kit !== -1) return lift(kit);
    return lift(g.trackView.pieceAt(object, instanceId));
  }

  /**
   * What a tap whose ray meets this lift first at `hits[from]` is (`liftTapAlong`): what the first of its parts the
   * ray meets says, "send" on its platform, "select" on its tower, posts, braces or base (its card, as any kit's: a post
   * in front of the platform takes the tap), "pass" past its ends (to what's behind). Hidden parts (a stop board put
   * away) are passed through.
   */
  private liftTapAlongHits(lift: number, hits: readonly { object: Object3D; point: Vector3; batchId?: number; instanceId?: number }[], from: number): "send" | "select" | "pass" {
    const self = this;
    function* along() {
      for (let k = from; k < hits.length; k++) {
        const h = hits[k];
        if ((k !== from && self.liftHit(h.object, h.batchId, h.instanceId) !== lift) || !shownInTree(h.object)) continue;
        const at = self.liftTapAt(lift, h.point);
        // (Its unseen track, the way a train goes at either level, isn't a part of it to tap: met off the platform, as
        // at its upper level over a platform standing down, it's passed through to what's seen behind. A tap from the
        // lift's low end met it first, and opened the card instead of sending the platform: e2e:lift, on some maps.)
        if (at === "select" && self.isLiftTrack(h.object, h.instanceId, lift)) continue;
        yield at;
      }
    }
    return liftTapAlong(along());
  }

  /** Is this the lift's unseen track (picked by, not drawn as a part of it: `TrackView`'s), rather than its model? */
  private isLiftTrack(object: Object3D, instanceId: number | undefined, lift: number): boolean {
    return object.userData.kind === "track" && this.host.game.trackView.pieceAt(object, instanceId) === lift;
  }

  /** What a tap at world point `at` on a train lift is (`liftTap`): on its platform, wherever it stands now, or not. */
  private liftTapAt(pieceId: number, at: Vector3): "send" | "select" | "pass" {
    const g = this.host.game;
    const p = g.layout.getPiece(pieceId)!;
    const c = Math.cos(p.pose.heading);
    const s = Math.sin(p.pose.heading);
    const dx = at.x - p.pose.x;
    const dz = at.z - p.pose.z;
    return liftTap(dx * c + dz * s, -dx * s + dz * c, at.y - p.y, g.sim.liftPosition(pieceId) * LIFT_RISE, LIFT_LENGTH);
  }

  pickExact(x: number, y: number): (Press & { footprint?: boolean }) | null {
    this.setNdc(x, y);
    const g = this.host.game;
    const routeGroup = this.host.routeGroup();
    // Planning a route: its stop discs float over everything, and win.
    if (routeGroup?.visible && this.host.hasTapStopDisc()) {
      const hits = this.raycaster.intersectObject(routeGroup, true);
      // (A + peg on the line: the one whose middle is nearest the finger on the screen. Their sprites are a finger's
      // size and may overlap where a leg is short; the nearest along the ray isn't the one meant.)
      let peg: { after: number; d: number } | null = null;
      const canInsert = this.host.hasTapInsertDisc();
      for (const h of hits) {
        if (h.object.userData.kind !== "route-insert" || !canInsert) continue;
        const c = h.object.getWorldPosition(this.pegAt).project(g.camera);
        const d = Math.hypot(c.x - this.ndc.x, c.y - this.ndc.y);
        if (!peg || d < peg.d) peg = { after: h.object.userData.after as number, d };
      }
      for (const h of hits) {
        if (h.object.userData.kind === "route-stop") return { kind: "route-stop", index: h.object.userData.index as number };
        if (h.object.userData.kind === "route-insert" && peg) return { kind: "route-insert", after: peg.after };
        if (h.object.userData.kind === "route-via") return { kind: "route-via", pieceId: h.object.userData.pieceId as number };
      }
    }
    // (The kits' group: a turntable's deck is tapped to turn it, picked as a switch's lever; a signal skin's model to
    // hold its signal. The crossings': a crossing style is its prop's.)
    // (The loop-the-loops' shows': a tap on an engine's copy running the loop is a tap on the engine.)
    const hits = this.raycaster.intersectObjects([g.trainView.group, g.trackView.group, g.depotView.group, g.propsView.group, g.kitView.group, g.crossingsView.group, g.loopShow.group, g.ruinsView.group, g.secretsView.group], true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const shown = g.loopShow.engineAt(h.object as Object3D);
      if (shown !== -1) return { kind: "car", carId: shown };
      const slot = g.depotView.cargoAt(h.object, h.instanceId);
      if (slot) {
        const cargo = slot.kind === "pile" ? slot.cargo : g.economy.cargoOf(slot.carId).kind;
        if (cargo) return { kind: "cargo", slot, cargo };
      }
      if (g.depotView.isDepotPart(h.object)) {
        // (The yard it's on, else the nearest crane, pile or loading point.)
        const on = g.depotView.depotAt(h.point.x, h.point.z);
        const depotId = on !== -1 ? on : g.depotView.depotNear(h.point.x, h.point.z);
        if (depotId !== -1) return { kind: "depot", depotId };
        continue;
      }
      const carId = g.trainView.carAt(h.object as Object3D);
      if (carId !== -1) return { kind: "car", carId };
      // A train lift: a tap on its platform, down or up (or between), sends it; on its tower or frame it's its piece's.
      // (Down, its platform lies level with the unseen track it's picked by: where the ray met it decides, see `liftTap`.)
      const lift = this.liftHit(h.object, h.batchId, h.instanceId);
      if (lift !== -1) {
        const what = this.liftTapAlongHits(lift, hits, i);
        if (what === "pass") continue;
        return what === "send" ? { kind: "piece", pieceId: lift, deck: true } : { kind: "piece", pieceId: lift };
      }
      if (h.object.userData.kind === "switch-lever") {
        const pieceId = h.object.userData.pieceId as number;
        // (A lever behind a hill, met through it: not seen, so not tapped, as with a fingertip's slack. QA: a tap right
        // on one hidden by a 2-riser hill threw it.)
        if (this.hiddenFromEye(h.point)) continue;
        const corner = h.object.userData.corner as number | undefined;
        return h.object.userData.deck ? { kind: "piece", pieceId, deck: true, at: { x: h.point.x, z: h.point.z } } : { kind: "lever", pieceId, ...(corner ? { corner } : {}) };
      }
      // A signal skin's model is its lever (a tap holds it at red, or lets it go: a gantry's, the road it's over). Any
      // other kit's model is passed through, to the track or ground behind it.
      const kitPiece = g.kitView.pieceAt(h.object, h.batchId);
      if (kitPiece !== -1) {
        // A lift bridge: a tap on its span sends it up for a boat (on its towers, its piece's: passed through).
        if (this.host.onSpan(kitPiece, h.point.x, h.point.z)) return { kind: "piece", pieceId: kitPiece, deck: true };
        const road = signalRoadAt(g.layout, kitPiece, h.point.x, h.point.z);
        if (road !== -1) return { kind: "lever", pieceId: kitPiece, road };
        // (A river landing's or a ferry slip's model, its quay or pier: the piece, whose card a tap opens.)
        const role = g.economy.depotAtPiece(kitPiece)?.role;
        if (role === "landing" || role === "slip" || role === "boatyard" || role === "shipyard") return { kind: "piece", pieceId: kitPiece };
        // (While a line's being made, a station kit, Grand Central's among them: its building is the station, a tap on
        // it a tap on that stop, not on a house behind it. A user couldn't find Grand Central to put on a line, 2026-11-30.)
        if (role === "town" && this.host.isPickingPlace()) return { kind: "piece", pieceId: kitPiece };
        // (A metro stop's entrance is all there is of it to see: a tap on it is a tap on the stop.)
        if (g.layout.getPiece(kitPiece)?.type === METRO_KIT) return { kind: "piece", pieceId: kitPiece };
        // (A found secret: the whole site is its halt's, whose card a tap opens.)
        if (isSecretKit(g.layout.getPiece(kitPiece)?.type ?? "straight-216")) return { kind: "piece", pieceId: kitPiece };
        continue;
      }
      // A level crossing's style (its barriers or gates) is its prop's.
      const stylePropId = g.crossingsView.propAt(h.object);
      if (stylePropId !== -1 && g.props.get(stylePropId)) return { kind: "prop", propId: stylePropId };
      const propId = g.propsView.propAt(h.object, h.batchId);
      // (Another part of a site being placed, the Bridge to the Far Shore's spans: the site itself.)
      if (propId !== -1) return { kind: "prop", propId: this.host.siteOf(propId) };
      const pieceId = g.trackView.pieceAt(h.object, h.instanceId);
      if (pieceId !== -1 && this.host.onSpan(pieceId, h.point.x, h.point.z)) return { kind: "piece", pieceId, deck: true, at: { x: h.point.x, z: h.point.z } };
      if (pieceId !== -1) return { kind: "piece", pieceId, at: { x: h.point.x, z: h.point.z } };
      // A secret site not yet found, in its mist, on the land (one on land not yet bought: passed through, to the ground).
      if (g.secretsView.holds(h.object)) {
        const site = secretAt(g.landscape, h.point.x, h.point.z);
        if (site) return { kind: "secret", secretId: site.id };
        // (A wonder on land for sale, in view from the start: its card all the same, by `wonderTapId`.)
        const far = g.aroundSecretAt(h.point.x, h.point.z);
        const wonder = far ? WONDERS.findIndex((w) => w.kind === far.kind) : -1;
        if (wonder >= 0) return { kind: "secret", secretId: wonderTapId(wonder) };
        continue;
      }
      // An old industry's ruin: its stub's (a tap opens its card; it stays put). One on land not yet bought: passed
      // through, to the ground.
      if (g.ruinsView.isRuin(h.object)) {
        const site = ruinAt(g.landscape, h.point.x, h.point.z);
        const stub = site === -1 ? undefined : g.ruins.get(site);
        if (stub !== undefined) return { kind: "piece", pieceId: stub };
      }
    }
    // Nothing solid under the tap, but it may be on a town's station (platform, canopy, house): the whole footprint
    // opens the town, with a fingertip's slack. Trains and track were tried first above, so they win.
    const town = g.depotView.stationUnder(this.raycaster.ray, this.fingerMm(x, y));
    if (town !== -1) return { kind: "depot", depotId: town, footprint: true };
    // Nothing standing there: a road piece the player laid, on the square under the pointer.
    const cell = this.host.squareAt(x, y);
    if (this.host.roads.pickable(cell)) return { kind: "road", cell };
    return null;
  }

  /** Every car's line end to end on screen (px), at about the height of its body. */
  private carsOnScreen(): CarOnScreen[] {
    const g = this.host.game;
    const sim = g.sim;
    const r = g.canvas.getBoundingClientRect();
    const out: CarOnScreen[] = [];
    const v = new Vector3();
    const toScreen = (p: { x: number; y: number; z: number }): [number, number] => {
      v.set(p.x, p.y + CAR_BODY_MID_MM, p.z).project(g.camera);
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    };
    for (const t of sim.trains()) {
      t.cars.forEach((car, i) => {
        const a = t.world[2 * i];
        const b = t.world[2 * i + 1];
        if (!a || !b) return;
        const [ax, ay] = toScreen(a);
        const [bx, by] = toScreen(b);
        out.push({ id: car.id, ax, ay, bx, by });
      });
    }
    return out;
  }

  /** About 22 screen pixels (half a 44 px phone target) as mm on the ground at the pointer, capped at 60. */
  private fingerMm(x: number, y: number): number {
    const a = this.groundAt(x, y);
    const b = this.groundAt(x + 22, y);
    this.setNdc(x, y); // groundAt moved the ray; put it back on the pointer
    if (!a || !b) return 0;
    return Math.min(60, a.distanceTo(b));
  }

  /**
   * Snap capture in mm: about 10 screen pixels at the pointer (was 28), never less than the physical 10 mm (was 30),
   * at most 40 mm zoomed far out (was 120). Tight, so a piece only jumps onto track dropped close to the joint.
   */
  captureRadius(x: number, y: number): number {
    const a = this.groundAt(x, y);
    const b = this.groundAt(x + 10, y);
    if (!a || !b) return SNAP_CAPTURE_RADIUS;
    return Math.min(40, Math.max(SNAP_CAPTURE_RADIUS, a.distanceTo(b)));
  }

  /** Heading (plan) pointing away from the camera, used for new pieces and trains. */
  cameraHeading(): number {
    const d = new Vector3();
    this.host.game.camera.getWorldDirection(d);
    return Math.round(Math.atan2(d.z, d.x) / (Math.PI / 4)) * (Math.PI / 4);
  }
}

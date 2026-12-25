/**
 * Every sentence of the slice that goes through `tr` so far (the engine card's status line, an industry's card), said
 * for a wide spread of made-up situations: what english.test.ts holds to the words the game said before it had a
 * translation layer. Tests only: nothing in the game imports this.
 *
 * The sim and the economy are stand-ins with only what `statusText` asks of them: the point is the words, for every
 * branch and every way a part can be missing, not how a train gets into a state (engine-status.test.ts has that).
 */
import { CARGO_KINDS } from "../economy";
import { needsWagonText, wagonTag } from "../economy/wagons";
import type { DepotState, Economy } from "../economy";
import type { Sim, Train } from "../sim";
import { type ChainView, chainRows, loadHintText, makerOf, stateWords, wagonFor } from "../game/chains";
import * as status from "../game/engine-status";
import type { Blocker, TrainState } from "../game/engine-status";
import { storeSkipText } from "../game/warehouse-text";
import { keptText, notLoadingText } from "../game/workshop-text";
import { depotModeText } from "../ui/depot-card";

const PLACES: Record<number, string> = { 1: "the mill", 2: "Foxley", 3: "the sawmill 2" };
const nameOf = (id: number) => PLACES[id] ?? "a dock";
const placeOf = (car: number) => (car === 20 ? "Elder" : "");

/** What a case changes of the stand-in economy. */
interface Setup {
  line?: boolean;
  /** The other train's line's name. */
  otherLine?: string;
  managing?: boolean;
  goneFirst?: number;
  noWay?: boolean;
  stuckNoWay?: boolean;
  noTrackTo?: boolean;
  short?: { depotId: number; at: number; stood?: boolean };
  apart?: { depotId: number; none?: true };
  full?: Extract<TrainState, { kind: "full-wait" }>["full"];
  route?: number[];
  headOnTrack?: { from: number; to: number };
  otherSpeed?: number;
  otherLever?: number;
  wagon?: string;
  named?: boolean;
}

function world(o: Setup): { sim: Sim; economy: Economy } {
  const train = (id: number, engine: number, lever: number, speed: number, wagon?: string) =>
    ({ id, speed, turnback: -1, cars: [{ id: engine, kind: "engine", lever, facing: 1 }, ...(wagon ? [{ id: engine + 1, kind: wagon, lever: 0 }] : [])], bogies: [{ pieceId: 5 }] }) as unknown as Train;
  const trains = [train(1, 10, 1, 0, "timber"), train(2, 20, o.otherLever ?? 1, o.otherSpeed ?? 60, o.wagon ?? "hopper"), train(3, 30, 1, 60)];
  const lineIdOf = new Map<number, number>();
  if (o.line) lineIdOf.set(10, 1);
  if (o.otherLine) lineIdOf.set(20, 2);
  const depot = (id: number) => ({ id, role: "mill", townId: -1, name: undefined });
  const sim = {
    findCar: (id: number) => {
      const t = trains.find((x) => x.cars.some((c) => c.id === id));
      return t && { train: t, index: t.cars.findIndex((c) => c.id === id) };
    },
    nameOf: (id: number) => (o.named === false ? "" : ({ 10: "Clover", 20: "Bramble", 30: "Wren" })[id] ?? ""),
    heldHow: () => "",
    atRedSignal: () => false,
    topSpeed: null,
  } as unknown as Sim;
  const economy = {
    sim,
    lineIdOf,
    lines: new Map([[1, { name: "Red line" }], [2, { name: o.otherLine ?? "" }]]),
    traffic: { intentOf: () => ({ block: null, points: null, noWay: !!o.noWay, stuck: o.stuckNoWay ? { kind: "no-way" } : null }), behindOf: () => null },
    sections: { managing: () => !!o.managing, goneFirst: () => o.goneFirst ?? 0, unreachable: () => !!o.full, fullness: () => o.full ?? null },
    layout: { getPiece: (id: number) => (id === 7 ? { type: "kit-coal-chute" } : id === 8 ? { type: "kit-log-loader" } : undefined) },
    depotAtPiece: (id: number) => (id === 6 ? depot(2) : undefined),
    shortSkipOf: () => o.short ?? null,
    apartSkipOf: () => o.apart ?? null,
    headOnTrack: () => o.headOnTrack ?? null,
    routeOf: () => (o.route ? { stops: o.route.map((depotId) => ({ depotId })), next: 0, at: false } : null),
    depot,
    liveDepot: (id: number) => (o.noTrackTo ? depot(id) : undefined),
    reachableTracks: () => [],
    hasWorkAt: () => false,
  } as unknown as Economy;
  return { sim, economy };
}

export function englishCases(): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (name: string, text: string | null) => {
    if (name in out) throw new Error(`two cases called ${name}`);
    out[name] = text ?? "(none)";
  };
  const who = (how: Blocker["how"], line = "", car = 20): Blocker => ({ car, points: -1, how, line });
  const BLOCKERS: [string, Blocker | null, string][] = [
    ["no one", null, ""],
    ["on a line", who("line", "Blue line"), ""],
    ["on a line not called one", who("line", "Passengers"), ""],
    ["on a line, no name", who("line"), ""],
    ["running by Elder", who("running"), "Elder"],
    ["running nowhere near", who("running"), ""],
    ["stopped by Elder", who("stopped"), "Elder"],
    ["stopped nowhere near", who("stopped"), ""],
    ["parked by the mill", who("parked"), "the mill"],
    ["parked nowhere near", who("parked"), ""],
    ["points alone", who("line", "", -1), ""],
  ];
  const say = (name: string, s: TrainState, o: Setup = {}, blockers = false) => {
    const { sim, economy } = world(o);
    for (const [b, w, place] of blockers ? BLOCKERS : BLOCKERS.slice(0, 1)) add(`${name}${blockers ? ` / ${b}` : ""}`, status.statusText(sim, economy, 10, s, nameOf, w, place, placeOf));
  };
  const bools = [false, true];

  say("derailed", { kind: "derailed" });
  for (const work of ["Loading", "Unloading", "Loading and unloading"] as const) for (const onPoints of bools) for (const depotId of [1, 2]) say(`worked ${work} ${onPoints} ${depotId}`, { kind: "worked", depotId, work, onPoints });
  say("turning behind", { kind: "turning-back", cause: "buffer", pieceId: 1, behind: 20 });
  for (const done of bools) say(`open end ${done}`, { kind: "turning-back", cause: "open-end", pieceId: 1, done });
  for (const pieceId of [6, 1]) say(`turning at a stop ${pieceId}`, { kind: "turning-back", cause: "stop", pieceId });
  for (const managing of bools) for (const line of bools) say(`turning at a buffer ${managing} ${line}`, { kind: "turning-back", cause: "buffer", pieceId: 1 }, { managing, line });
  say("held red", { kind: "red-signal", signalId: 1, holding: true });
  for (const gated of bools) say(`red ${gated}`, { kind: "red-signal", signalId: 1, by: 20, gated }, {}, true);
  for (const pieceId of [7, 8, 9]) say(`at stop ${pieceId}`, { kind: "at-stop", pieceId });
  for (const riding of bools) say(`lift ${riding}`, { kind: "lift", riding });
  for (const kind of ["lift-bridge", "too-heavy", "no-power", "slowing", "starting", "stopped", "running"] as const) say(kind, { kind });
  say("rack", { kind: "rack", pieceId: 1 });
  for (const at of [-1, 1, 2]) for (const depotId of [2, 3]) {
    say(`stood short of ${depotId} at ${at}`, { kind: "stopped" }, { short: { depotId, at, stood: true } });
    say(`running past ${depotId} at ${at}`, { kind: "running" }, { route: [1, 2], short: { depotId, at } });
  }
  for (const left of [null, 0.4, 1, 7.2]) say(`spacing ${left}`, { kind: "spacing", line: "Red line", left });
  say("aside for a line", { kind: "aside", line: "Blue line", by: 20 });
  say("aside", { kind: "aside", line: "", by: 20 }, {}, true);
  say("waiting for a line", { kind: "line-wait", line: "Blue line" });
  for (const other of bools) for (const parked of bools) say(`line wait ${other} ${parked}`, { kind: "line-wait", line: "", other, parked }, {}, true);
  for (const spare of bools) for (const parked of bools) for (const other of bools) for (const pinned of bools) for (const more of [0, 1, 3]) {
    const full = { more, spare, parked, other, pinned };
    const n = Object.entries(full).map(([k, v]) => `${k}=${v}`).join(" ");
    say(`full ${n}`, { kind: "full-wait", full }, {}, spare);
    say(`needs a loop ${n}`, { kind: "needs-loop", trains: 4, ...full }, {}, spare);
    say(`can't reach, full ${n}`, { kind: "running" }, { route: [1, 2], full });
  }
  say("points, a line's", { kind: "points-wait", line: "Blue line", by: 20, points: 3 });
  say("points, another line's", { kind: "points-wait", line: "Goods", by: 20, points: 3 });
  say("points", { kind: "points-wait", line: "", by: 20, points: 3 }, {}, true);
  say("too many", { kind: "stuck", why: "too-many" });
  say("stuck at signals", { kind: "stuck", why: "signals", by: 20 }, {}, true);
  for (const loop of bools) {
    say(`head on ${loop}`, { kind: "stuck", why: "signals", by: 20, headOn: { loop } }, {}, true);
    for (const [k, t] of Object.entries({ none: undefined, both: { from: 1, to: 2 }, same: { from: 2, to: 2 }, from: { from: 1, to: -1 }, to: { from: -1, to: 2 } })) say(`head on, two lines ${loop} ${k}`, { kind: "stuck", why: "signals", by: 20, headOn: { loop } }, { line: true, otherLine: "Blue line", headOnTrack: t });
    for (const first of [20, 30]) for (const otherSpeed of [0, 60]) for (const otherLever of [0, 1]) for (const otherLine of ["", "Goods"]) say(`behind a head on ${loop} ${first} ${otherSpeed} ${otherLever} ${otherLine}`, { kind: "stuck", why: "signals", by: 20, headOn: { loop, pair: [first, first === 20 ? 30 : 20] } }, { otherSpeed, otherLever, otherLine }, first === 20);
    say(`in the way ${loop}`, { kind: "stuck", why: "in-way", line: "", loop, by: 20 }, {}, true);
  }
  for (const from of [-1, 1]) for (const to of [-1, 2]) say(`single track ${from} ${to}`, { kind: "stuck", why: "single-track", by: 20, from, to, lines: 3 });
  say("stuck, parked", { kind: "stuck", why: "parked", by: 20 }, {}, true);
  say("red switch", { kind: "red-switch", points: 3 });
  say("held up", { kind: "held-up" }, {}, true);
  say("held up, no way", { kind: "held-up" }, { route: [1, 2], noTrackTo: true });
  say("held up, no way, stuck", { kind: "held-up" }, { route: [1, 2], noTrackTo: true, stuckNoWay: true });
  say("one-way signal", { kind: "stuck", why: "one-way", by: 20 });
  say("held up, no way on", { kind: "held-up" }, { noWay: true });
  for (const to of [-1, 1, 2]) for (const goneFirst of [0, 1, 4]) for (const single of bools) say(`line to clear ${to} ${goneFirst} ${single}`, { kind: "line-wait-for", by: 20, to, holder: "sections", single }, { goneFirst });
  for (const wagon of ["hopper", "passenger", "timber", "van", "tanker", "oiltank", "reefer", "carrier", "mailvan", "sortvan", "crane", "cleaner", "cage", "odd"]) for (const named of bools) add(`train ${wagon} ${named}`, status.trainLabel(world({ wagon, named }).sim, 20));
  add("an engine alone", status.trainLabel(world({}).sim, 30));
  add("no such train", status.trainLabel(world({}).sim, 99));
  say("on its way", { kind: "running" }, { route: [1, 2] });
  for (const none of [undefined, true] as const) {
    say(`on another railway ${none}`, { kind: "running" }, { route: [1, 2], apart: { depotId: 2, none } });
  }

  for (const kind of ["rerail", "lift"]) for (const phase of ["drive", "work", "home"]) for (const own of bools) {
    const economy = { breakdown: { busy: true, jobOf: () => ({ kind, phase }), jobFor: () => ({ kind, phase }) } } as unknown as Economy;
    add(`crane ${kind} ${phase} ${own}`, status.craneStatus(economy, { cars: [{ id: 1, kind: own ? "crane" : "engine" }] } as unknown as Train));
  }
  for (const line of ["", "Blue line", "Goods", "A name too long for it"]) add(`points set for ${line}`, status.pointsSetFor(world({ otherLine: line }).economy, 20));
  add("head on tip", status.headOnTip(null));
  add("head on tip, to learn", status.headOnTip(new Set()));
  for (const room of [0, 1, 2, 3]) for (const more of [1, 2, 3]) add(`full line toast ${room} ${more}`, status.fullLineToast(room, 4, more));
  for (const routed of bools) add(`warehouse skipped ${routed}`, storeSkipText(routed));

  for (const kind of CARGO_KINDS) {
    add(`${kind}: wagon`, `${wagonTag(kind)} | ${needsWagonText(kind)} | ${wagonFor(kind)} | ${makerOf(kind)}`);
    // (The rest for a good that goes and one that they go, one whose name is two words, and one two wagons carry.)
    if (!["log", "coal", "icecream", "cheese"].includes(kind)) continue;
    for (const why of ["not-stop", "full", "shares", "order", "unwanted", "school"] as const) for (const role of ["school", "town", "workshop"]) for (const held of why === "school" ? [0, 5] : [0]) add(`${kind}: kept ${why} ${role} ${held}`, keptText(why, kind, role, role === "town" ? "Foxley" : `the ${role}`, held));
    for (const why of ["no-room", "no-wagon", "none", "buffer"] as const) for (const taker of ["", "the workshop"]) for (const room of ["full", "aboard", "unneeded", "stocked"] as const) add(`${kind}: not loading ${why} ${taker} ${room}`, notLoadingText(why, kind, "the sawmill", taker, room, "the warehouse 2"));
    for (const why of ["wagon", "off", "not-stop"] as const) add(`${kind}: hint ${why}`, loadHintText({ depot: {} as DepotState, kind, why }, "the forest yard"));
    const at = (id: number, role: string) => ({ id, role }) as unknown as DepotState;
    const view = (v: Partial<ChainView>): ChainView => ({ inputs: [], outputs: [], state: null, short: [], ...v });
    const places = [null, at(2, "town"), at(1, "mill")];
    for (const [i, place] of places.entries()) for (const more of [0, 4]) {
      const link = [{ kind, place, more }];
      add(`${kind}: chain ${i} ${more}`, chainRows(view({ inputs: link, outputs: link }), (d) => (d.role === "town" ? "Foxley" : "Mill"), () => "*").map((r) => `${r.text} [${r.show}]`).join(" | "));
    }
    for (const state of ["working", "waiting", "full"] as const) for (const short of [[kind], [kind, "coal" as const], [kind, "coal" as const, "log" as const]]) add(`${kind}: ${state} ${short.length}`, stateWords(view({ state, short })));
  }
  add("working", stateWords({ inputs: [], outputs: [], state: "working", short: [] }));
  add("no state", stateWords({ inputs: [], outputs: [], state: null, short: [] }));
  for (const auto of bools) for (const wait of [null, false, true]) add(`crane's mode ${auto} ${wait}`, depotModeText(auto, wait));
  return out;
}

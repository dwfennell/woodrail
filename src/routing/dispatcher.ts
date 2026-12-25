/**
 * The dispatcher, acting (dispatcher spec §8 step 2, docs/superpowers/specs/2026-11-18-dispatcher.md): behind a setting
 * (`Economy.useDispatcher`), off by default. With it on, the one place that grants track to routed trains:
 *
 * - **Holds.** Each routed, lever-on train has a hold: a node on its booked way (`stretch.ts`) it may run to. Its speed
 *   reach (`reach`, its part of the one cap) stands it `STAND_SHORT` short of the hold's end, braking as for anything. A hold never runs past a line
 *   end's turn (the sim turns it there), and v1 doesn't close up behind a tail (part pieces stay a judgement only).
 * - **Grants.** On an event (a train's piece, stand, stop or lever changed, as the shadow looks), each routed train
 *   standing at its hold's end, or coming within braking distance of it, not busy at a stop, asks: the per-stretch search
 *   (`search`, `withDetours`) decides, the trains granted counted where their holds end and the track up to there taken.
 *   A grant moves its hold's end to the move's waiting point (a detour or a loop's other road steered by `steerHint`'s
 *   aim), fair turns as the shadow's.
 * - **Signals** read the holds (§R 3.6): a signal at a train's hold's end shows red (`holdEndAt`, through `signalOwner`).
 *
 * What it replaces while on: sections' cap, steering hint and signal gate (`Economy.capFor`, the router's `granted`,
 * `Sim.signalOwner`). What stays: the depot's and kit stops' caps, the router's points waits and the sim's signal blocks
 * (a safety net), stall detection, line ends turning. Hand-run and parked trains are never held or steered (§4.4): they
 * stand in the search as track that's taken. Back-ups are not acted on yet.
 *
 * Event-driven: it looks every `LOOK_TICKS` for a change in what it reads, and decides only then; `cap` is a lookup. A
 * paused or idle game costs a signature compare a look.
 */
import { CAR_SPECS, flipCursor, stopDistance, type Cursor, type Sim, type Train } from "../sim";
import { PLAN_AHEAD, PlanAhead } from "./plan-ahead";
import { connectorRef, getPieceDef, pathExitConnector, pathLength, pieceOfRef, indexOfRef, pointsWayFrom, type Layout } from "../track";
import { againstOneWay, next, waysFrom } from "./graph";
import { isPoints } from "./router";
import type { KeepTest } from "./plan";
import { holdsOf } from "./holds";
import { passingOf } from "./blocks";
import { STAND_SHORT, topologyOf } from "../economy/sections";
import { trainLength } from "../sim/train-cars";
import { q9Mirror, blockerOf, bodyOf, BOOKED, branchesOf, buildTrain, PLAN_FROM_ROAD, DISPATCH_STATES, FAIR_TURNS, relocate, REROUTE_AFTER_S, search, snapsOf, stretchOf, withDetours, detourAgainst, plainBlock, type DTrain, type RouteView, type Snap } from "./stretch";

/** §13.5 step 2, the dispatcher owning the points on its grants: on, unless OWNER=0 (for comparing runs). */
export const OWNER = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).OWNER !== "0" };

/** The head-on-ahead check (§13.5 step 3): on, unless HEAD_AHEAD=0. */
export const HEAD_AHEAD = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_AHEAD !== "0" };

/** Single lines booked whole (§13.5 step 3, the spec's §2.2a one at a time): on, unless SINGLE=0. */
/** A train waits in a dead end of its own while the one it turns in is busy (`deadEndBy`, own-08); DEAD=0: not. */
export const DEAD = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD !== "0" };
export const SINGLE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SINGLE !== "0" };
/** The most pieces a single line runs (a longer run, or a ring of plain track with no points: not booked). */
const SINGLE_MAX = 400;
/** A running train's way rebuilt: the next points of its old grant, its front this near them (mm, about a router look's run), are kept as granted. */
const COMMIT_MM = 40;
/** `lastRoadBy`: how near (nodes along its way, about a piece each) a train counts as coming at the loop. */
const LAST_ROAD_NEAR = 12;
/** Head on both ways (each refused for the other): broken once both have stood this long (s); a stand-off that lasts. */
const HEAD_TIE_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_TIE_S ?? 4);

/** `headOnAhead`'s ways, per booked way (its `pos`, shared by the copies `relocate` makes) and node. */
/** `deadTarget` per booked way and node. */
const deadCache = new WeakMap<Int32Array[], Map<number, number>>();
const aheadCache = new WeakMap<Int32Array[], Map<number, Map<number, number>>>();

/** A stuck train searches for a detour at most this often (s). */
const DETOUR_EVERY_S = 6;
/** §13.6.2: how many pieces of another train's way on past its grant count as its (`heldOf`). */
const CLAIM_AHEAD = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).CLAIM_AHEAD ?? 8);
/**
 * §13.6.2: another train holds only what it stands on, is granted, and `CLAIM_AHEAD` pieces on (HELD_ONLY=1); else its
 * way on to its next passing place (the default, round 1's).
 */
export const HELD_ONLY = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HELD_ONLY === "1" };
/** How long a train stands refused by the reservation book before it goes anyway (§13.6.2). */
const RESERVE_TIMEOUT_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).RESERVE_TIMEOUT_S ?? 4);
/** §13.6.2's reservation book (`reservedBy`): off unless RESERVE=1 (a prototype under measure). */
export const RESERVE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).RESERVE === "1" };
/** §13.6's safety check over the stretch (`safeOrder`): off unless SAFE=1 (a prototype under measure). */
export const SAFE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SAFE === "1" };
/**
 * A train granted a loop's other road keeps it when its way is built again (`trainsOf`), as far as the old grant ran
 * and no further than a decision would grant (not onto a single line another is on): off unless KEEP_ROADS=1 (own-10
 * +5 stops, jams 18 → 8; own-03 +4; user-2026-11-21 −14 and a jam at 1342 s in seed 1, §13.6's one-stop-too-early knot).
 */
export const KEEP_ROADS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).KEEP_ROADS === "1" };
/** …and a detour's, built again round what it avoided: off unless KEEP_DETOUR=1 (complex-1 −9, rowan-1 −9, user-2026-11-21 a jam). */
export const KEEP_DETOUR = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).KEEP_DETOUR === "1" };
/**
 * `headOnAhead`'s admission check on the leg after a move's stop: off unless ADMIT2=1 (measured: own-08, own-10,
 * complex-3 no better, rowan-2 −56, own-03 −5; dispatcher spec §13, the deeper lookahead).
 */
export const ADMIT2 = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ADMIT2 === "1" };
/**
 * `headOnAhead` timed (§13.6, `clearsFirst`): a move it would refuse goes if it clears the crossing before the other
 * train could come to it. Off unless TIMED=1 (measuring). Its ratio of the other's distance, margin (mm), and the gap
 * (mm) of track not crossed that ends the crossing stretch.
 */
export const TIMED = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TIMED === "1" };
const TIMED_RATIO = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TIMED_RATIO ?? 0.6);
const TIMED_MARGIN_MM = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TIMED_MARGIN_MM ?? 500);
/** …and a grant into the crossing from far off cut back to let it go: TIMED_CUT=1 (measuring), to a rest at least `TIMED_STOP_MM` on. */
export const TIMED_CUT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TIMED_CUT === "1" };
const TIMED_STOP_MM = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TIMED_STOP_MM ?? 600);
const TIMED_GAP_MM = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TIMED_GAP_MM ?? 2000);
/**
 * `headOnAhead`'s "already on the other's way, not refused" only where the other has no road round where this one
 * stands; with one (a loop's other road) they haven't met yet (fuzz seed 17: granted out of a passing loop onto the
 * single line to a dead end the other was turning in, as it stood on the other's booked road through the loop). On
 * (HEAD_PASS=0: off).
 */
export const HEAD_PASS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_PASS !== "0" };
/** …for any other train, not only one in a dead end (HEAD_PASS_ANY=1, measuring). */
const HEAD_PASS_ANY = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_PASS_ANY === "1";
/** `headOnAhead`: another's way runs on through the stop its hold ends at (NEXT_LEG=0: not). */
export const NEXT_LEG = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).NEXT_LEG !== "0" };
/** How long a train waits at a dead end of its own for another heading into the one it turns in (`deadEndBy`). */
const DEAD_PATIENCE_S = 20;

/**
 * The knot check (`decide`): short of all delivering with the others' granted track taken, weighed again with it free; a
 * move that leaves fewer delivering than waiting would isn't granted. Off unless KNOT=1 (measured 2026-11-25): it unties
 * the trap (three trains, one loop, two line ends: 0 loads → 13/14/13 in 330 s), and with the dispatcher on the routing
 * cases go wrong 68 times, not 109; but the big maps lose (dandelion −158, rowan-3 −155, rowan-2 −61, a deadlock on rowan-1
 * in 2 seeds of 3), and narrowed (only where none could deliver; only where all could with it free; stretches of three
 * trains at most) they still lose 70-180 stops on dandelion and rowan-3. Members' granted track not taken at all (the
 * search has them where their holds end), a move over it checked instead: 84 cases wrong, new ones on plain line.
 */
export const KNOT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).KNOT === "1" };

/**
 * A train on a single line heading for the end it ends at (a buffer) counts as coming back (`singleLineBy`): on, unless
 * DEAD_BACK=0. With the dispatcher on, the routing cases go wrong 79 times, not 109 (30 cleared: line1 2× and 3×, line2,
 * line3, terminus stops:far; two new, wye 2×mix same and wye-spare: a routed train at its stop, its tail on the wye, behind
 * a hand-run one standing beyond it); the reference maps as before (dandelion, rowan-2, rowan-3, wren over 6 seeds: the same).
 */
export const DEAD_BACK = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_BACK !== "0" };

/**
 * A move decided by the road the search found round a train standing on its booked one (`pathTo`): the search gives the
 * node, not the road, and by the booked road the move ran into the train standing there, the single-line rule refused it,
 * and the two waited on each other for good (line1 2×one same sig:pair). On (mode 3), unless ROAD_FREE=0: the booked road
 * unless a train stands on it; only in a stretch of two trains (`ROAD_FREE_MAX`); and no more than `ROAD_FREE_SLACK` nodes
 * past the booked road (a loop's other road, not the long way round). With the dispatcher on the routing cases go wrong 38
 * times, not 46 (line1 2×one/own same with signals, seven; ring1 sig:beforePoints; none new); the reference maps as before
 * (own-01 +20; rowan-2 over 6 seeds the same). Measured: round granted track too (=1), or in any stretch, rowan-2 −32 to
 * −51 over 6 seeds (seeds 4 and 5 −150: the long way round the map). =1 / =2 (round where they stand) kept for measuring.
 */
const ROAD_MODE = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROAD_FREE ?? "3";
export const ROAD_FREE = {
  on: ["1", "2", "3"].includes(ROAD_MODE),
  stand: ["2", "3"].includes(ROAD_MODE),
  blocked: ROAD_MODE === "3",
};
/** `ROAD_FREE`: the most trains its stretch has, and the most nodes past the booked road the road round may run. */
const ROAD_FREE_MAX = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROAD_FREE_MAX ?? 2);
const ROAD_FREE_SLACK = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROAD_FREE_SLACK ?? 2);

/** The others' granted track taken for the search's first moves only (`SearchOptions.takenFirst`): TAKEN_FIRST=1 (measuring). */
export const TAKEN_FIRST = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TAKEN_FIRST === "1" };

/** A train that has just turned round asks at once, its way built again from the way it now faces (`tick`): on (TURN_ASK=0: off). */
/** A grant kept through a rebuild only onto pieces it was granted (`trainsOf`): on (KEEP_PIECES=0: off). */
export const KEEP_PIECES = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).KEEP_PIECES !== "0" };
/** A held train's blocker looked for where trains stand on its way on, a signal's block included (`blocker`): on (NAME_BLOCKER=0: off). */
export const NAME_BLOCKER = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).NAME_BLOCKER !== "0" };
/** A stalled stretch handed to sections to step one aside into a spare end (`handAside`): on (ASIDE=0: off). */
export const ASIDE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ASIDE !== "0" };
/** `ASIDE`: how long (s) the stretch stands first, and the most it stays sections'. */
const ASIDE_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ASIDE_S ?? 2);
const ASIDE_MAX_S = 120;
const ASIDE_GATE = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ASIDE_GATE !== "0";
const ASIDE_ONE = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ASIDE_ONE !== "0";
/** A move onto track a train in a dead end comes back over after its turn there not granted (`comingBackBy`): on (DEAD_COME=0: off). */
/** The free road round a train standing on the booked loop road in any stretch, once the asker has stood this long (s). */
const ROAD_FREE_WAIT_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROAD_FREE_WAIT_S ?? 3);
export const ROAD_FREE_LATE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROAD_FREE_LATE !== "0" };
/** `TURNS2` keeps a waiter its turn from every train of the line of the one it waits on (`waitsOnLine`); TURN_LINE=0 off. */
export const TURN_LINE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TURN_LINE !== "0" };
/**
 * `lastRoadBy` also keeps a loop's last road for a train in a dead end beyond the points this move leaves by (on its single
 * line, no other points between it and them), standing or not, waiting on this one or not: it can only come out through
 * that loop (own-08: Through one into the east loop's last road while the shuttle stood at the line's end past it, then
 * the shuttle out toward the full loop; own-10 likewise at the west loop). A refusal so counts as a head-on wait for the
 * tie-break (`HEAD_TIE_S`), so the train in the dead end, held head on by this one, may go first. LAST_ROAD_DEAD=0 off.
 */
export const LAST_ROAD_DEAD = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).LAST_ROAD_DEAD !== "0" };
/** A train `lastRoadBy` refuses is held by policy, "last-road" (`policyHold`), as sections' `lastRoadFor`; LAST_ROAD_POLICY=0 off. */
export const LAST_ROAD_POLICY = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).LAST_ROAD_POLICY !== "0" };
/**
 * `DEAD_COME` with signals laid, where no signal stands on the way of the train coming back (from where it stands, through
 * its turn, to the meeting), and not for a move on past a signal into a plain block (no points in it: the signal shows red
 * while the train coming back is anywhere in it), nor for a meeting past the second points that train runs over out of its
 * dead end (a loop it can wait in), nor for a move up to a signal facing its way (it waits there): there the signals keep
 * them apart (the line1 sig cases; fuzz seed 30 with signals, a siding with signals in it; 152, a move up to a signal). own-10: Logs one into the west yard's last road while Logs two turned at the line's end
 * beyond, no signal between. DEAD_COME_SIGNALS=0 off.
 */
export const DEAD_COME_SIGNALS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_COME_SIGNALS !== "0" };
/**
 * `TURNS2` doesn't keep a waiter its turn from the train it waits on to come back out of a dead end (`Hold.come`, refused
 * by `DEAD_COME`): that train's way out runs over the waiter's move (own-05: with `DEAD_COME_SIGNALS`, 81 stops, not 92,
 * the two each waiting on the other till the jam was cleared). TURN_COME=0 off.
 */
export const TURN_COME = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TURN_COME !== "0" };
/**
 * A train waiting in a loop for one coming the other way, the loop's other road one-way for its own way, waits in that
 * road, leaving the booked road to the one coming, which has no way through the other (`freeRoadFor`; fuzz seed 142 with
 * signals: granted the main road, the westbound train beyond the far points needing it, the two stood head on).
 * FREE_ROAD_WAIT=0 off.
 */
export const FREE_ROAD_WAIT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).FREE_ROAD_WAIT !== "0" };
/**
 * Into the dead ends beyond a passing loop's points (track that reaches no other loop: the loop its only way out), not
 * while another routed train stands in them on this one's way in (its booked way, as far as it runs, staying on the track
 * from the loop to that train, never off into a branch of its own first): with nowhere to pass, the two would meet
 * (`deadTreeBy`). Not where the dead ends hold a spare siding (a buffer with no stop on its line), where one steps aside.
 * The dispatcher simple-maps report's cause 1: on the play-through's first two-train line (one loop, the rest dead ends)
 * Hazel was let out of the loop toward the single line Clover came back along, and the two stood nose to nose for good.
 * Its refusal is a dead-end policy hold (`policyHold` "dead-end", as sections' dead end one train at a time). DEAD_TREE=0 off.
 */
export const DEAD_TREE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_TREE !== "0" };
/**
 * A train's booked way that ends in a dead-end tree beyond a loop's points (`deadTrees`) is booked on one stop more
 * (`BOOKED` + 1), so where it goes on in the tree is seen: the play-through's two-train line, Hazel's way ended at its
 * stop short of the farm's points, the way on past them unseen, and it was held at the loop while Clover stood at the
 * farm (sections let it by). Not every way: one more stop for all cost the reference maps 167 stops. BOOKED_TREE=0 off.
 */
export const BOOKED_TREE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).BOOKED_TREE !== "0" };
/** A routed train's way planned through its line's kept ways at points (the router's stickiness, `WayMemory`): ROUTE_KEEP=0 off. */
export const ROUTE_KEEP = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROUTE_KEEP !== "0" };
/** Hand-run trains' ways booked by sections taken in a decision, as grants are (`DispatcherHost.handBooked`): HAND_BOOKED=0 off. */
/**
 * A hand-run train sections have held `HAND_TURN_S` for a section this train is named in (it goes round non-stop, taking
 * the section each time: ring1 2×mix opposed, the hand-run one stood in the loop for good, a deadlock), its turn: that
 * section is taken in this train's decisions while it stands off it, so it waits short of it. HAND_TURN=0: off.
 */
export const HAND_TURN = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_TURN !== "0" };
const HAND_TURN_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_TURN_S ?? 20);
export const HAND_BOOKED = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_BOOKED !== "0" };
/** A train whose way on is a loop's other road that never joins its booked way again has its way built afresh (`deadBranch`); DEAD_BRANCH=0 off. */
export const DEAD_BRANCH = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_BRANCH !== "0" };
/** Two trains each refused onto a single line for the other, both standing, moving apart, a loop on the way: the longer waiter goes (`SINGLE_TIE`); SINGLE_TIE=0 off. */
export const SINGLE_TIE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SINGLE_TIE !== "0" };
/** `headOnAhead` judges a train busy at its stop in a loop's or yard's road where it stands, not where its hold ends; HEAD_BUSY=0 off. */
export const HEAD_BUSY = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_BUSY !== "0" };
/** A train `DEAD_COME` refuses for one in the dead end it turns in next is held by policy, "dead-end" (`turnsWhereBy`); COME_DEAD_END=0 off. */
export const COME_DEAD_END = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).COME_DEAD_END !== "0" };
/** A routed train boxed in by hand-run trains handed to sections, which untie it (`handBoxed`); HAND_BOXED=0 off, to measure. */
export const HAND_BOXED = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_BOXED !== "0" };
/**
 * `DEAD_COME` for a hand-run train (`HAND_OUT`): one on a dead end's single line, under way or turning at its buffer, comes
 * back out through the dead end's points and on by the one way from them to the next facing points; a move onto that
 * track the other way isn't granted (given way by a road that didn't take: let out of the loop behind the hand-run train
 * going in to the buffer beyond, the routed one met it coming back on the line between and dodged into a siding, 6 stops
 * in 5 min, not off's 8, which waits in the loop's road). HAND_OUT=0: off.
 */
export const HAND_OUT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_OUT !== "0" };
export const DEAD_COME = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_COME !== "0" };
/** A line round to the same points at both ends: a train heading for its other end in the way only on this move's way (`singleLineBy`): on (LOOP_LINE=0: off). */
export const LOOP_LINE = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).LOOP_LINE !== "0" };
/** A detour's own place on it, not the booked way's node there (`wayAt`): on (DETOUR_AT=0: off). */
export const DETOUR_AT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DETOUR_AT !== "0" };

/**
 * A member's way as it stands now: as placed (its hold's end) back to where it stands (`now`). A detour (`DETOUR_AT`) is
 * another way, built from where it stands, its nodes not the booked way's: its own place on it (branch 2×one opposed
 * stops:far: granted a detour out of the branch by the loop's other side, its path read from the booked way's node on the
 * detour came to nothing, and it was never granted it).
 */
function wayAt(w: DTrain, placedK: DTrain, now: DTrain): DTrain {
  if (w === placedK) return now;
  if (DETOUR_AT.on && w.pos !== now.pos) return w;
  return { ...w, at: now.at };
}

/** Its move blocked outright (no first move at all): detours searched after `DETOUR_SOON_S`, not `REROUTE_AFTER_S` (DETOUR_SOON=1, measuring; off: in any form it cost rowan-2 −46, wren −18, clover −81). */
export const DETOUR_SOON = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DETOUR_SOON === "1" };
const DETOUR_SOON_S = 2;
/**
 * Two held trains, the stretch just them, each standing with its move blocked outright by the other (each one's
 * `waitsOn` the other): a knot
 * nothing on the track will undo, so detours are searched after `DETOUR_SOON_S`, not `REROUTE_AFTER_S` (stall detection
 * says a stuck pair at about 5 s). branch 2×one/2×own opposed stops:far: a train turned in the branch, booked out by the
 * wye's near leg where the other stands waiting to come in; its way out by the far leg is free. On (DETOUR_KNOT=0: off).
 */
export const DETOUR_KNOT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DETOUR_KNOT !== "0" };
/**
 * …in a stretch of any size, not only the two of them (DETOUR_KNOT_ANY=1, measuring: complex-1 +7, complex-2 +26,
 * complex-3 +10 stops, own-10 a break fewer; rowan-2 −56 (jams 10 → 17.7), wren −31, 3 seeds).
 */
const KNOT_ANY = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DETOUR_KNOT_ANY === "1";
/** Short of all delivering, searched again with the others' holds free where they stand (`takenHere`): on (TAKEN_POS=0: off). */
export const TAKEN_POS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TAKEN_POS !== "0" };
/**
 * The stop-now rule for a train held where it stands only once it's wholly there, its tail car clear of the joint behind
 * (STOP_IN=1, measuring; off: not needed for the ring mix once `LOOSE_PASS` is on, and it cost user-2026-11-21 17 stops,
 * own-12 6, dandelion 6, clover-pink3 7, dispatcher on, 3 seeds).
 */
export const STOP_IN = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).STOP_IN === "1" };
/**
 * A hand-run train under way (or turning at a buffer) whose way, by the points as they lie, runs onto a single line's far
 * end within `HAND_COME_PIECES` (or back out of a line end it heads into): coming at a move onto it: on (HAND_COME=0: off).
 * `HAND_COME_STILL=1` (measuring) counts a standing one with its lever on too; it cost fuzz 17 and 34 their stops.
 */
export const HAND_COME = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_COME !== "0" };
const HAND_COME_PIECES = 6;
const HAND_COME_STILL = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_COME_STILL === "1";
/** `headOnAhead` waived where the plan has all delivering, this train first, the one it would meet with no move now: on (HEAD_TRUST=0: off). */
const HEAD_TRUST_TURN = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_TRUST_TURN !== "0";
export const HEAD_TRUST = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HEAD_TRUST !== "0" };
export const TURN_ASK = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TURN_ASK !== "0" };
/** `ONE_LINE_SHORT`'s search again for two trains, the other granted on into a dead end (`deadShort`): on (DEAD_SHORT=0: off). */
export const DEAD_SHORT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_SHORT !== "0" };

/** …only where the search with it taken for good falls short (TAKEN_FIRST_SHORT=1, measuring). */
export const TAKEN_FIRST_SHORT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TAKEN_FIRST_SHORT === "1" };
/** How long (s) a train is held for `TAKEN_FIRST_SHORT`'s better order before it goes as the first search would (S_PATIENCE_S). */
const S_PATIENCE_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).S_PATIENCE_S ?? 1e9);
/** …only the stretch's own trains' (TAKEN_FIRST_MEMBERS=1, measuring). */
export const TAKEN_FIRST_MEMBERS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TAKEN_FIRST_MEMBERS === "1" };

/**
 * A line the dispatcher can't move (every one of its trains standing `HANDOFF_S`), and the swap planner could take (a
 * spare line end, no signals: `couldSwap`), handed to sections, whose planner trades places through the spare end (the
 * user's A1); handed back when the track changes (`handBack`). Its trains have no holds meanwhile: sections cap and steer
 * them, and no train is both (`twoOwners`). On, unless HANDOFF=0: with the dispatcher on the routing cases go wrong 65
 * times, not 79 (14 cleared: siding-spare, terminus-spare, wye-spare, branch-spare, line1+siding-spare, fuzz seeds 7 and 19;
 * none new); the reference maps as before (all have signals: never handed over).
 */
export const HANDOFF = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HANDOFF !== "0" };
const HANDOFF_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HANDOFF_S ?? 3);

/**
 * A small network with a hand-run train among routed ones run by sections, all of it, from its first look (`handNets`): the
 * dispatcher sees a hand-run train only as track that's taken, sections book its way as they do the routed ones'. Over the
 * fuzz's 200 seeds it was behind off on every seed with one, and three stalled only with it on (66, 92, 148). HAND_NET=0: off.
 */
export const HAND_NET = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HAND_NET !== "0" };

/**
 * The turn booked whole (§13.8, `decide`): a train waiting `TURN_S` on another, refused onto a single line or blocked by
 * its grant, keeps its move (through the line to its next waiting place, and the whole of each line on it); the other's
 * grants onto it heading toward it are cut back to the last rest before. On, unless TURNS2=0: with the dispatcher on the
 * routing cases go wrong 56 times, not 65 (ring1 2× opposed, nine; none new); the reference maps as before (rowan-1 +4).
 */
export const TURNS2 = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TURNS2 !== "0" };
/** How long (s) a train waits before its move is kept for it: 5 cost the big maps 40-110 stops (every busy wait a turn); 60 is past the stall. */
const TURN_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TURN_S ?? 30);

/**
 * `TAKEN_FIRST_SHORT` (searched again with the track in transit taken for the first moves only, where the usual search
 * falls short) only where three trains or more of one line make the stretch (the trap's shape: three trains, one loop, two
 * line ends), and not on a line the swap planner could take (`HANDOFF`'s). On, unless ONE_LINE_SHORT=0: with the dispatcher
 * on the routing cases go wrong 46 times, not 56 (line1 3×one same and its signal variants, line2 3×one same, fuzz seed 91;
 * none new); the reference maps exactly as before (on them, unlike everywhere, it cost dandelion jams: their stretches mix lines).
 */
export const ONE_LINE_SHORT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ONE_LINE_SHORT !== "0" };
const ONE_LINE_MIN = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ONE_LINE_MIN ?? 3);

/** A move out of a dead end to a waiting place short of the occupied dead end it turns in next not held (`deadEndBy`): on (DEAD_LOOP=0: off). */
export const DEAD_LOOP = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DEAD_LOOP !== "0" };

/** §16 Q9 in the search (§13.12 (a), `SearchOptions.q9`): planned turns close behind trains at the line's end, granted as `Q9`'s: on (Q9S=0: off). */
export const Q9S = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).Q9S !== "0" };
/** …with `DEAD_BACK` letting a turn-only train in behind a routed one (on; Q9S_IN=0: off). */
export const Q9S_IN = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).Q9S_IN !== "0" };
/** …the planned turn waits for the train(s) ahead to stand: granted up close behind them till then (Q9_WAIT=0: off). */
export const Q9_WAIT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).Q9_WAIT !== "0" };

/** A move refused onto a single line granted up to its last waiting place before it (`decide`): SINGLE_CUT=1 (measuring, off: with Q9 no case changed). */
export const SINGLE_CUT = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SINGLE_CUT === "1" };

/**
 * §16 Q9 under the dispatcher (§13.12, `q9End`): Q9=1 (measuring, off). With the dispatcher on: the routing cases 38 → 37
 * (fuzz seed 136; none new, once kept off hand-off lines and to routed trains at the end), but the 22 maps: own-10 a new
 * wrongRoad break (1 seed of 3), own-01 −21, own-03 −3, own-04 −2, own-08 +9. Fuzz seed 149, its aim, turns behind as it
 * should and then knots again further on (the loop: a train each way and one more coming).
 */
export const Q9 = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).Q9 === "1" };

const NO_ENGINES: ReadonlySet<number> = new Set();
/** How often (ticks) it looks for events (sections' asks' rate). */
const LOOK_TICKS = 12;
/** A hold ending at a line end runs on this much (mm) past it: to the end of the track, where the sim turns it. */
const TO_END = 1000;
/** A granted train standing short of its hold's end this long (s) gives the rest back. */
const GIVE_BACK_S = 3;
/** A granted train standing short this long (s) has the signal it faces shown red (it isn't going yet). */
const GATE_SHORT_S = 2;
/** A waiting train counts once more in the search's goal for each this long (s) it has stood (fair turns). */
const WEIGH_S = 20;
/** A train asking, not decided this long (ticks), is decided again though nothing changed (2 s). */
const RETRY_TICKS = 240;
/** A train asks for its next move this far (mm) before it would have to brake for its hold's end. */
const ASK_LOOK = 200;

export interface DispatcherHost {
  readonly layout: Layout;
  readonly sim: Sim;
  route: RouteView;
  /** Busy where it stands by its own choice (at a stop loading, its dwell; turning back): it asks for nothing. */
  /** Sections' booked ways for hand-run trains, piece → engine (`HAND_BOOKED`). */
  handBooked?(): ReadonlyMap<number, number>;
  /** Hand-run trains sections hold for a section, the train named, since when, the section's pieces (`HAND_TURN`). */
  handWaits?(): readonly { engine: number; by: number; since: number; pieces: ReadonlySet<number> }[];
  /** A routed engine's line's kept ways at points (the router's `ways`), for its plan (`ROUTE_KEEP`). */
  keep?(engine: number): KeepTest | undefined;
  busy(train: Train, engine: number): boolean;
  /** Is this engine's train on a network left to sections, no train there stuck so far (`Traffic.useStepIn`)? */
  leaves?(engine: number): boolean;
  /** A train's net drive toward its front. */
  drive(train: Train): number;
  /** Told of each grant (the router steers it at once). */
  granted?(engine: number): void;
  /**
   * What holds a train short of its grant, if anything does but the dispatcher: the router's points wait ("points"), or
   * the sim's own guards (its `HeldHow`: "signal", "follow", "nose", "side", "cross", "turn"); null: nothing seen. For
   * the count of grants overruled (`overruled`: dispatcher spec §13.5 step 1).
   */
  overruled?(train: Train): string | null;
  /** All the tracks of the depot whose track `piece` is, on this engine's railway (`plan-ahead.ts`: it picks which). */
  tracks?(engine: number, piece: number): readonly number[];
  /** The train (its engine) the router's points wait for this one names, or −1 (none). */
  pointsWaitBy?(engine: number): number;
  /** Its line (−1: none), and is sections' swap planner taking that line (`HANDOFF`)? */
  lineOf?(engine: number): number;
  swapping?(engine: number): boolean;
  /** Could the swap planner take its line as laid (a spare end, no signals)? Only such a line is handed over. */
  couldSwap?(engine: number): boolean;
  /** `ASIDE`: a spare end on this train's line to step aside into (sections' `couldStepAside`), and is it aside now. */
  couldStepAside?(engine: number): boolean;
  /** Sections' leave past a signal (`Sections.mayPass`) and its version: for trains handed to them (`ASIDE`). */
  sectionsMayPass?(ref: number, trainId: number): boolean;
  sectionsPassVersion?(): number;
  /** …and is a train called on past it (`Sections.callOnAt`)? */
  sectionsCallOn?(ref: number, trainId: number): boolean;
  asideNow?(engine: number): boolean;
  /** Did the swap planner search its line, as laid, and find no plan? Not handed over again then. */
  swapFailed?(engine: number): boolean;
}

export interface Hold {
  /** Its booked way, as last built (or moved along). */
  t: DTrain;
  sig: string;
  /** The node it may run to. */
  end: number;
  /** The nodes from where it stands to `end` (the granted way), and per front piece on them the run (mm) beyond that piece's far end to the hold's end. */
  path: number[];
  rem: Map<number, number>;
  /** Points on the way: the piece, the ends it's run in and out by, and its run (mm) to the hold's end from its near end. */
  points: { p: number; en: number; ex: number; from: number }[];
  /** Steered by: a piece on a loop road or detour it's granted, the router's aim till it's passed (−1: none). */
  aim: number;
  /** Standing waiting since (tick; −1: not). */
  stood: number;
  passed: number;
  trainId: number;
  /** Held with its move's way taken: the train (its key) in the way (−1: not so held). */
  waitsOn: number;
  /** When it was last decided (tick). */
  decided: number;
  /** Standing short of its hold's end since (tick; −1: not). */
  short: number;
  /** When it last searched for a detour (tick). */
  detourAt?: number;
  /** `pathRefs`, and the holds' version it was worked out at. */
  refs?: number[];
  refsVer?: number;
  /** The train it waits for to clear a single line it's not granted onto (−1: none), for its card. */
  singleWait?: number;
  /** Granted up to a train standing at the end of a dead end it turns in, to turn there (§16 Q9, `Q9`). */
  q9?: boolean;
  /** Its move as it waits for it (`TURNS2`, §13.8): the pieces from where it stands to its next waiting place. */
  want?: Set<number>;
  /** Why it was last refused (`TURNS2`): onto a single line, its move's way taken, or another rule. */
  waitWhy?: "single" | "blocked" | "other";
  /** …refused by `DEAD_COME`: it waits for that train (`waitsOn`) to come back out of its dead end (`TURN_COME`). */
  come?: boolean;
  /** …the single lines on it and the end it heads for on each (line → end ref). */
  wantLines?: Map<number, number>;
  /**
   * Held by a rule of the dispatcher's own, not for want of track (`policyHold`): "order" (the search's word: with its
   * move free, the others delivering do better with it waiting, as sections' `feasible` and `first-come`), "dead-end" (a
   * dead end one train at a time, as sections' `dead-end`), "last-road" (a loop's last road kept, `lastRoadBy`, as sections'
   * `lastRoadFor`). Undefined: not so held.
   */
  policy?: "order" | "dead-end" | "last-road";
  /** Refused at its last decision as head on (`headOnAhead`) with that train (its engine; −1: not). */
  headWait?: number;
  /** Refused at its last decision by the single-line rule for that train (its engine; −1: not; `SINGLE_TIE`). */
  lineWait?: number;
}

/** §13.6: a train's way (piece → the end its front comes onto it by) along its booked way from node `from`, its next two legs. */
const way2Cache = new WeakMap<Int32Array[], Map<number, Map<number, number>>>();
function way2(x: DTrain, from: number): Map<number, number> {
  let byAt = way2Cache.get(x.pos);
  if (!byAt) way2Cache.set(x.pos, (byAt = new Map()));
  const hit = byAt.get(from);
  if (hit) return hit;
  const out = new Map<number, number>();
  byAt.set(from, out);
  const stops = x.arrivals.filter((a) => x.order[a] > x.order[from]);
  let s = 0;
  let left = 2;
  for (let i = from, n = 0; i >= 0 && n < 600; n++) {
    for (const p of x.pos[i]) if (!out.has(p)) out.set(p, x.frontEn[i]);
    if (i === (s < stops.length ? stops[s] : x.main - 1) || (i !== from && x.turned[i])) {
      if (--left <= 0 || i === x.main - 1) break;
      if (s < stops.length && i === stops[s]) s++;
    }
    i = x.succ[i][0] ?? -1;
  }
  return out;
}

const capAt: Cursor = { pieceId: -1, pathIndex: 0, reversed: false, s: 0 };

export class Dispatcher {
  /** Decisions made, grants, and each decision's cost (ms). */
  decisions = 0;
  grants = 0;
  detours = 0;
  /** Moves let go by `clearsFirst` that `headOnAhead` would have refused. */
  timedGo = 0;
  private readonly cuts: { h: Hold; path: number[]; k: number }[] = [];
  /** Why `clearsFirst` said no, counted. */
  readonly timedWhy = new Map<string, number>();
  /** Grants refused by the reservation book (§13.6.2). */
  reservedRefused = 0;
  /** Grants refused by the safety check (§13.6). */
  unsafeRefused = 0;
  /** Lines handed to sections (`HANDOFF`). */
  handOffs = 0;
  /** Grants up to a train at a dead end's end, to turn behind it (`Q9`). */
  q9Grants = 0;
  /** `Q9_WAIT`'s grants up close behind, the turn left till the one ahead stands. */
  q9Waits = 0;
  /** Grants refused as ending nose to nose with another train. */
  noseRefused = 0;
  /** Grants refused as tying a knot: fewer delivering than waiting would, with the others' granted track free (`KNOT`). */
  knotRefused = 0;
  /**
   * Seconds granted trains stood short of their grants, by what held them (`DispatcherHost.overruled`; "other": nothing
   * seen): where the layout's own guards and the dispatcher disagree (§13.5 step 1).
   */
  readonly overruled = new Map<string, number>();
  /** Holds by why: its move's way taken ("blocked"), or another goes first ("order"). */
  heldBlocked = 0;
  heldOrder = 0;
  /** A few decisions in words (for debugging a run). */
  readonly notes: string[] = [];
  /** (Measuring: refusals `NEXT_LEG` alone made, debug only.) */
  readonly nextLegNotes: Record<string, number>[] = [];
  /** Keep `notes` and `offNotes` (debugging a run: they cost a few strings a decision). */
  debug = false;
  offWay = 0;
  /** Holds given back (granted, but held short by something else). */
  givenBack = 0;
  readonly offNotes: string[] = [];
  /** Per train: grants, holds. */
  readonly perTrain = new Map<number, [number, number]>();
  readonly decisionMs: number[] = [];
  /** Its holds, by engine: the hold table's row (routing/holds.ts), where the cards and stalls read why it holds a train. */
  private readonly holdsBy: Map<number, Hold>;
  /** Trains handed to sections (`HANDOFF`): engine → when (tick). */
  /** `ASIDE`: groups (their engines, sorted) handed back with none got on, and the layout's revision then. */
  private readonly asideFailed = new Map<string, number>();
  private readonly handedOff = new Map<number, { at: number; rev: number; aside?: { group: number[]; next: number }; net?: true; left?: boolean }>();
  /** Lines handed over that came back with no plan made: line → the layout's revision then (`handBack`). */
  private readonly handOffFailed = new Map<number, number>();
  /** Handed to sections (`HANDOFF`): it caps and steers this one, not the dispatcher. */
  released(engine: number): boolean {
    return this.handedOff.has(engine);
  }
  private sigs = new Map<number, string>();
  /** The signal at each held train's hold's end (joint ref → train id), for `holdEndAt`. */
  private gate = new Map<number, number>();
  private gateVer = 0;
  /** The sim's trains (ids) at the last look: one new since (put down by hand, or made by a coupling) cuts back any hold over it. */
  private seen = new Set<number>();

  /** Trains (sim ids) turned round since the last look (`TURN_ASK`, by the sim's `onTurnedRound`). */
  private turnedIds = new Set<number>();
  private unhookTurned: (() => void) | null = null;

  /**
   * The pieces routed trains it holds stand on (−1: met either way), and those granted them, by the connector each front
   * enters it by on the way granted: a hand-run train's road onto one of them, facing, is taken (`Router.freeRoad`).
   * Worked out once a tick.
   */
  routedPieces(): ReadonlyMap<number, number> {
    if (this.routedAt === this.host.sim.ticks && this.routedVer === this.holdVer) return this.routedNow;
    this.routedAt = this.host.sim.ticks;
    this.routedVer = this.holdVer;
    const out = new Map<number, number>();
    this.routedNow = out;
    for (const h of this.holdsBy.values())
      for (const n of h.path) {
        const ps = h.t.pos[n];
        const fp = ps[ps.length - 1];
        if (!out.has(fp)) out.set(fp, h.t.frontEn[n]);
      }
    for (const t of this.host.sim.trains()) {
      const e = t.cars.find((c) => c.kind === "engine");
      if (!e || !this.holdsBy.has(e.id)) continue;
      for (const b of t.bogies) out.set(b.pieceId, -1);
    }
    return out;
  }
  private routedAt = -1;
  private routedVer = -1;
  private routedNow: ReadonlyMap<number, number> = new Map();

  /** Small networks run from a plan (`plan-ahead.ts`); null: off. */
  readonly planAhead: PlanAhead | null;

  constructor(private readonly host: DispatcherHost) {
    this.holdsBy = holdsOf<Hold>(host.sim).dispatched;
    this.planAhead = PLAN_AHEAD.on
      ? new PlanAhead({
          layout: host.layout,
          sim: host.sim,
          route: host.route,
          ...(host.tracks ? { tracks: (e: number, p: number) => host.tracks!(e, p) } : {}),
          busy: (t, e) => host.busy(t, e),
          drive: (t) => host.drive(t),
          holds: this.holdsBy,
          setHold: (h, end, path) => this.setHold(h, end, path),
          gapTo: (t, h) => this.gapTo(t, h),
          granted: (e) => host.granted?.(e),
          renamed: () => void this.holdVer++,
          released: (e) => this.released(e),
          ...(host.leaves ? { leaves: (e: number) => host.leaves!(e) } : {}),
          pointsWaitBy: (e) => host.pointsWaitBy?.(e) ?? -1,
        })
      : null;
    // (A table another dispatcher on this sim left: not its holds.)
    this.holdsBy.clear();
    if (TURN_ASK.on && typeof host.sim.onTurnedRound === "function") this.unhookTurned = host.sim.onTurnedRound((id) => this.turnedIds.add(id));
  }

  /**
   * Held by a rule of its own, not because its way is taken (`Hold.policy`): which (null: not so held). Only as last
   * decided, and only while that's fresh (decided again within `RETRY_TICKS` and a look): a hold that's no longer
   * looked at is a lost wake, and stays the shadow's to find. The booking core keeps the holder's rules (routing
   * redesign §4.5), so its shadow takes these as given, as it takes sections' (`Sections.policyHold`).
   */
  policyHold(engine: number): string | null {
    const h = this.holdsBy.get(engine);
    if (!h?.policy || this.handedOff.has(engine)) return null;
    if (this.host.sim.ticks - h.decided > RETRY_TICKS + LOOK_TICKS) return null;
    return h.policy;
  }

  /** The engines it holds something for (`staleHold`: each a routed train on the track). */
  heldEngines(): IterableIterator<number> {
    return this.holdsBy.keys();
  }

  /** Let go of the sim (the setting turned off). */
  dispose(): void {
    this.unhookTurned?.();
    this.unhookTurned = null;
    // (Off: it holds nothing.)
    this.holdsBy.clear();
  }

  /** Call after each sim tick. */
  tick(): void {
    const { sim, layout } = this.host;
    // (Small networks run from a plan (`plan-ahead.ts`): their trains' holds are the plan's; it decides nothing for
    // them. A slice of its searches each tick.)
    const look = sim.ticks % LOOK_TICKS === 0;
    let changed = this.planAhead?.tick(look ? LOOK_TICKS : 0) ?? false;
    if (!look) return;
    if (this.handNets()) changed = true;
    const planned = this.planAhead?.has;
    const live = new Set<number>();
    const asking: number[] = [];
    for (const t of sim.trains()) {
      if (t.derailed) continue;
      const engine = t.cars.find((c) => c.kind === "engine");
      if (!engine) continue;
      live.add(engine.id);
      if (planned?.has(engine.id)) continue;
      const r = this.host.route(engine.id);
      const front = (t.speed >= 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]).pieceId;
      const busy = !!r && engine.lever !== 0 && this.host.busy(t, engine.id);
      const sig = `${front}.${t.bogies[t.bogies.length - 1].pieceId}.${t.speed > 0 ? 1 : 0}.${r ? `${r.next}.${r.at ? 1 : 0}` : "-"}.${engine.lever}.${busy ? 1 : 0}`;
      if (this.sigs.get(engine.id) !== sig) {
        this.sigs.set(engine.id, sig);
        changed = true;
      }
      const h = this.holdsBy.get(engine.id);
      // (Its train's id, kept current: it changes (a turn, a coupling), and signals ask by it (`clearFor`). Stale, a
      // granted train's signal fell back to the sim's own rule: red for good on own-07.)
      if (h && h.trainId !== t.id) {
        h.trainId = t.id;
        this.holdVer++;
      }
      const turnedNow = !!h && this.turnedIds.has(t.id);
      if (turnedNow) changed = true;
      // (Taken off its line (Leave line, its route gone, its stops off the map): what it was granted goes now. Kept, its
      // grant stood taken in every other train's search and at the signals for good (the user, 2026-11-26: "I removed
      // the train from the pink line entirely though!").)
      if (!r && h) {
        this.holdsBy.delete(engine.id);
        this.sigs.delete(engine.id);
        this.holdVer++;
        changed = true;
      }
      if (!r || engine.lever === 0 || busy) {
        if (h && r) h.stood = -1;
        continue;
      }
      if (this.handedOff.has(engine.id)) continue;
      // (Granted but standing short of its hold's end (held by something else: a red signal's block, points): after
      // `GIVE_BACK_S` it gives the rest of its hold back, and asks again from where it stands.)
      if (h && t.speed === 0 && h.end !== h.t.at) {
        // (Overruled, counted: once a look, its share of the time.)
        if (this.host.overruled) {
          let why = this.host.overruled(t) ?? "other";
          // (At a signal the dispatcher itself shows red for it (standing short, `GATE_SHORT_S`): its own gate, not
          // the layout's.)
          if (why === "signal") for (const id of this.gate.values()) if (id === t.id) why = "own-gate";
          // (Nothing the layout's: its own cap. Short of points on its way that don't lie for it yet ("unset"), or not.)
          if (why === "other") {
            const g = this.gapTo(t, h);
            why = this.host.busy(t, engine.id) ? "busy" : h.points.some((q) => !this.liesFor(q.p, q.en, q.ex)) ? "unset" : g <= 30 ? "at-end" : g === Infinity ? "off-way" : "own-cap";
          }
          this.overruled.set(why, (this.overruled.get(why) ?? 0) + LOOK_TICKS / 120);
        }
        // (Held short by the router at points it couldn't have (another train took them first): the grant back at once,
        // waiting on that one. Its signal then shows red for it, as for any hold (user-2026-11-21: held at a green one).)
        // (Or by the sim's own guard nose to nose with another train (its grant ran up against that one's front): the
        // same, waiting on that one (user-2026-11-21 seed 3: held at a green signal by a train facing it beyond).)
        if (OWNER.on && sim.heldHow(t.id) === "nose") {
          const byId = sim.heldBy(t.id);
          const bt = byId === null ? undefined : sim.getTrain(byId);
          const be = bt?.cars.find((c) => c.kind === "engine");
          if (be && be.id !== engine.id) {
            this.setHold(h, h.t.at, []);
            h.waitsOn = be.id;
            this.givenBack++;
            h.short = -1;
            changed = true;
            continue;
          }
        }
        if (OWNER.on && this.host.pointsWaitBy) {
          const by = this.host.pointsWaitBy(engine.id);
          if (by >= 0 && by !== engine.id) {
            this.setHold(h, h.t.at, []);
            h.waitsOn = by;
            this.givenBack++;
            h.short = -1;
            changed = true;
            continue;
          }
        }
        if (h.short < 0) h.short = sim.ticks;
        else if (sim.ticks - h.short >= GIVE_BACK_S * 120) {
          this.setHold(h, h.t.at, []);
          this.givenBack++;
          h.short = -1;
          changed = true;
        }
      } else if (h) h.short = -1;
      // (Asks: standing at its hold's end, or coming within braking distance of it.)
      const gap = h ? this.gapTo(t, h) : 0;
      // (Just turned (`TURN_ASK`): it asks, its way built again from the way it now faces. Its gap was its old way's, the
      // other way: fuzz seed 13, turned at the forest's buffer (no stop of its own there), it ran on past its grant.)
      if (!h || turnedNow || gap <= stopDistance(t.speed) + ASK_LOOK) {
        if (h && t.speed === 0 && h.stood < 0) h.stood = sim.ticks;
        asking.push(engine.id);
      } else if (h) h.stood = -1;
    }
    this.turnedIds.clear();
    if (this.cutForNew()) changed = true;
    if (this.handedOff.size > 0 && this.handBack(live)) changed = true;
    for (const e of [...this.holdsBy.keys()])
      if (!live.has(e)) {
        this.holdsBy.delete(e);
        this.sigs.delete(e);
        changed = true;
      }
    // (No event: but a train asking that hasn't been decided for `RETRY_TICKS` asks again (a detour's or a fair turn's
    // time may have come; nothing else changes while every train stands).)
    this.refreshHoldEnds();
    if (asking.length === 0) return;
    if (!changed && !asking.some((e) => sim.ticks - (this.holdsBy.get(e)?.decided ?? -Infinity) >= RETRY_TICKS)) return;
    // The event: each asking train decided, longest waiter first.
    let snaps = snapsOf(layout, sim, this.host.route);
    if (planned && planned.size > 0) snaps = snaps.filter((s) => !planned.has(s.key));
    if (this.host.leaves) snaps = snaps.filter((s) => !this.host.leaves!(s.key));
    // (`ROUTE_KEEP`: each line's kept ways at points (the router's stickiness): its way planned through them.)
    if (ROUTE_KEEP.on && this.host.keep) for (const s of snaps) if (s.stops) s.keep = this.host.keep(s.key);
    const ts = this.trainsOf(snaps);
    this.oneWay = oneWayOf(ts);
    asking.sort((a, b) => (this.holdsBy.get(a)?.stood ?? Infinity) - (this.holdsBy.get(b)?.stood ?? Infinity) || a - b);
    for (const e of asking) if (!this.planAhead?.waits(e)) this.decide(ts, snaps, e);
    this.refreshHoldEnds();
  }

  /** The engines on networks sections run whole: with a hand-run train on a small one (`HAND_NET`), or none stuck yet (`leaves`). */
  private sectionsNets(): ReadonlySet<number> {
    const hand = HAND_NET.on ? this.planAhead?.hand : undefined;
    const { leaves, sim } = this.host;
    if (!leaves) return hand ?? NO_ENGINES;
    const out = new Set(hand);
    for (const t of sim.trains()) for (const c of t.cars) if (c.kind === "engine" && leaves(c.id)) out.add(c.id);
    return out;
  }

  /**
   * `HAND_NET`: the routed trains of small networks with a hand-run train on them handed to sections, for as long as that's
   * so; taken back once it isn't (the hand-run one parked, put away or given a route), none of them running onto points or
   * stepped aside just then. True if any changed hands.
   */
  private handNets(): boolean {
    const nets = this.sectionsNets();
    let any = false;
    for (const [e, o] of [...this.handedOff]) {
      if (!o.net || nets.has(e)) continue;
      // (Stepping in: at once, as they stand, all of a stuck network together.)
      if (!o.left && this.host.sim.findCar(e) && (this.committedHere(e).length > 0 || this.host.asideNow?.(e) || this.host.swapping?.(e))) continue;
      this.handedOff.delete(e);
      any = true;
    }
    for (const e of nets) {
      const left = !!this.host.leaves?.(e);
      const have = this.handedOff.get(e);
      if (have?.net) have.left = left;
      if (have?.net || !this.host.route(e)) continue;
      this.handedOff.set(e, { at: this.host.sim.ticks, rev: this.host.layout.revision, net: true, left });
      this.holdsBy.delete(e);
      this.sigs.delete(e);
      any = true;
    }
    if (any) {
      this.holdVer++;
      this.gateVer++;
    }
    return any;
  }

  /**
   * Lines handed to sections taken back, all of a line together, once the track changes (as it stands, the dispatcher would
   * tie it again: sections run it as they would with the dispatcher off, the swap planner trading places when it must);
   * or at once where the planner searched and found no plan (they can't all deliver: not handed over again till the track
   * changes, else it went round, the stall said and unsaid each time: branch-spare 3×one opposed). True if any.
   */
  private handBack(live: ReadonlySet<number>): boolean {
    const rev = this.host.layout.revision;
    let any = false;
    for (const [e, o] of [...this.handedOff]) {
      if (!live.has(e)) {
        this.handedOff.delete(e);
        this.gateVer++;
        continue;
      }
      if (o.net) continue;
      // (`ASIDE`'s: back together once one of them has got on to its next stop, or the track changes, or `ASIDE_MAX_S`
      // has gone, and none is stepped aside or letting another by just then (sections' run of it finished).)
      if (o.aside) {
        if (!this.handedOff.has(e)) continue;
        const g = o.aside.group;
        const moved = g.some((x) => (this.host.route(x)?.next ?? -1) !== (this.handedOff.get(x)?.aside?.next ?? -1));
        const due = moved || o.rev !== rev || this.host.sim.ticks - o.at >= ASIDE_MAX_S * 120;
        if (!due || g.some((x) => this.host.asideNow?.(x) || this.committedHere(x).length > 0)) continue;
        // (Back with none got on (sections couldn't step one aside either): not handed over again till the track changes,
        // else it goes round, the stall said and unsaid each time (fuzz seed 22).)
        if (!moved && o.rev === rev) this.asideFailed.set([...g].sort((a, b) => a - b).join(","), rev);
        for (const x of g) this.handedOff.delete(x);
        this.gateVer++;
        any = true;
        continue;
      }
      if (this.host.swapping?.(e)) continue;
      const line = this.host.lineOf?.(e) ?? -1;
      const mates = [...this.handedOff.keys()].filter((x) => (this.host.lineOf?.(x) ?? -1) === line);
      const failed = mates.some((x) => this.host.swapFailed?.(x));
      if (o.rev === rev && !failed) continue;
      // (Its line's together: one back while another's still the planner's would put two owners on one line.)
      // (Nor while one runs onto points (`committedHere`): sections set them for it, and a grant now could lie another way,
      // too late to throw them (own-10 seed 2: taken back as its front came onto points 92; wrongRoad).)
      if (mates.some((x) => this.host.swapping?.(x) || this.committedHere(x).length > 0)) continue;
      for (const x of mates) this.handedOff.delete(x);
      this.gateVer++;
      if (failed) this.handOffFailed.set(line, rev);
      any = true;
    }
    return any;
  }

  /**
   * `HANDOFF`: a train held again, every train of its line (two at least, this one too) standing `HANDOFF_S` (asking, not
   * busy): the line stalled, handed to sections. True if it was. (`plain` (none able to deliver) isn't asked: refused by a
   * rule past the search, its stretch counts two of four delivering and it stands for good all the same: terminus-spare.)
   */
  private handOff(engine: number): boolean {
    if (!HANDOFF.on || !this.host.lineOf || !this.host.swapping || !this.host.couldSwap?.(engine)) return false;
    const line = this.host.lineOf(engine);
    if (line < 0 || this.handOffFailed.get(line) === this.host.layout.revision) return false;
    const now = this.host.sim.ticks;
    const mates = [...this.holdsBy.keys()].filter((e) => this.host.lineOf!(e) === line);
    if (mates.length < 2) return false;
    for (const e of mates) {
      const h = this.holdsBy.get(e)!;
      if (h.stood < 0 || now - h.stood < HANDOFF_S * 120) return false;
    }
    for (const e of mates) {
      this.handedOff.set(e, { at: now, rev: this.host.layout.revision });
      this.holdsBy.delete(e);
      this.sigs.delete(e);
    }
    this.holdVer++;
    this.gateVer++;
    this.handOffs++;
    return true;
  }

  /**
   * `ASIDE`: a train held again, its stretch's trains (two at least) all standing `ASIDE_S`, a spare end on its line to
   * step aside into (the user's A1) and no swap planner for it: the stretch handed to sections, which step one aside to
   * let the other by (as with the dispatcher off: siding-spare 2×own, a line each, head on either side of the points to
   * the spare siding, stood for good). Taken back by `handBack`. True if it was.
   */
  private handAside(engine: number, group: number[]): boolean {
    if (HAND_BOXED.on && this.handBoxed(engine, group)) return true;
    if (!ASIDE.on || !this.host.couldStepAside?.(engine) || group.length < 2) return false;
    // (Trains of lines apart only: two of one line are the swap planner's (`HANDOFF`), and sections' stepping aside
    // let three of one line stand for good (terminus-spare 3×one same).)
    const lines = new Set(group.map((e) => this.host.lineOf?.(e) ?? -1));
    // (`ASIDE_ONE`: two of one line where the swap planner won't take them (signals laid: it stays off there): stepped
    // aside as two of lines apart (fuzz seed 7 with signals: head on either side of the points to the spare end, for good).)
    const oneLine = ASIDE_ONE && group.length === 2 && lines.size === 1 && !lines.has(-1) && !group.some((e) => this.host.couldSwap?.(e));
    if (!oneLine && (lines.size !== group.length || lines.has(-1))) return false;
    // (With signals laid, only those (`ASIDE_SIG`): trains of lines apart stepped aside there cost rowan-1 17 stops and
    // two deadlocks in three seeds, own-12 18 stops, dispatcher on.)
    if (this.host.layout.signalCount > 0 && !oneLine) return false;
    if (this.asideFailed.get([...group].sort((a, b) => a - b).join(",")) === this.host.layout.revision) return false;
    const now = this.host.sim.ticks;
    for (const e of group) {
      const h = this.holdsBy.get(e);
      if (!h || h.stood < 0 || now - h.stood < ASIDE_S * 120 || this.handedOff.has(e)) return false;
    }
    for (const e of group) {
      this.handedOff.set(e, { at: now, rev: this.host.layout.revision, aside: { group, next: this.host.route(e)?.next ?? -1 } });
      this.holdsBy.delete(e);
      this.sigs.delete(e);
    }
    this.holdVer++;
    this.gateVer++;
    this.handOffs++;
    return true;
  }

  /** `TURN_LINE`: is `on` (a train waited on) `engine`, or another train of `engine`'s line? */
  private waitsOnLine(on: number, engine: number): boolean {
    if (on < 0 || on === engine || !this.host.lineOf) return false;
    const line = this.host.lineOf(engine);
    return line >= 0 && this.host.lineOf(on) === line;
  }

  /**
   * `HAND_BOXED`: a routed train held again, boxed in by hand-run trains (its stretch has one or more, none of them the
   * dispatcher's), every train of the stretch standing (the routed ones `ASIDE_S`): its routed trains handed to sections,
   * whose rules for hand-run trains untie it as with the dispatcher off (a road given way at a loop, points kept for the
   * boxed one, the routed one stepping aside into a spare end: the giving-way cases). Taken back as `ASIDE`'s are
   * (`handBack`). Not where signals are laid: sections' signal working is theirs alone. True if it was.
   */
  private handBoxed(engine: number, group: number[]): boolean {
    // (Only where sections have a spare end to step it aside into: else they can't untie it either, and handing it over
    // only says the stall again (a dead end's mouth: two hand-run trains and the routed one, no road out ahead).)
    if (group.length < 2 || this.host.layout.signalCount > 0 || !this.host.couldStepAside?.(engine)) return false;
    const routed = group.filter((e) => this.holdsBy.has(e));
    const hand = group.filter((e) => !this.holdsBy.has(e) && !this.handedOff.has(e) && !this.host.route(e));
    if (hand.length === 0 || routed.length + hand.length !== group.length || !routed.includes(engine)) return false;
    const key = [...routed].sort((a, b) => a - b).join(",");
    if (this.asideFailed.get(key) === this.host.layout.revision) return false;
    const now = this.host.sim.ticks;
    for (const e of routed) {
      const h = this.holdsBy.get(e)!;
      if (h.stood < 0 || now - h.stood < ASIDE_S * 120) return false;
    }
    for (const e of hand) if ((this.host.sim.findCar(e)?.train.speed ?? 0) !== 0) return false;
    for (const e of routed) {
      this.handedOff.set(e, { at: now, rev: this.host.layout.revision, aside: { group: routed, next: this.host.route(e)?.next ?? -1 } });
      this.holdsBy.delete(e);
      this.sigs.delete(e);
    }
    this.holdVer++;
    this.gateVer++;
    this.handOffs++;
    return true;
  }

  /**
   * `Q9`: the node to grant a train up to, to turn close behind (or nose to nose with) a train standing at the far end of
   * the dead end its way next turns in, with no stop of its own there (−1: not so). Its way up to there clear of every
   * other train but that one, none granted onto it, and that one standing with a piece at the line's end.
   */
  private q9End(engine: number, t: DTrain): number {
    // (Not a line the swap planner could take: the hand-off's.)
    if (HANDOFF.on && this.host.couldSwap?.(engine)) return -1;
    const s = this.deadTarget(t, t.at, true);
    if (s < 0) return -1;
    const seg = this.singleOf();
    // (Its way up to the node before its turn: its front at the line's end.)
    let end = -1;
    const way: number[] = [];
    for (let i = t.succ[t.at][0] ?? -1, n = 0; i >= 0 && n < 400; n++) {
      if (t.turned[i]) break;
      way.push(i);
      end = i;
      i = t.succ[i][0] ?? -1;
    }
    if (end < 0) return -1;
    const pieces = new Set<number>();
    for (const i of way) for (const p of t.pos[i]) pieces.add(p);
    for (const p of t.pos[t.at]) pieces.delete(p);
    // (The dead end's part of it: from where its way comes onto the line to the end (the buffer piece too).)
    const deadPart = new Set<number>();
    let inDead = false;
    for (const i of way) {
      const fp = t.pos[i][t.pos[i].length - 1];
      if (seg.get(fp) === s) inDead = true;
      if (inDead) for (const p of t.pos[i]) deadPart.add(p);
    }
    const self = this.host.sim.findCar(engine)?.train;
    let by: Train | null = null;
    for (const o of this.host.sim.trains()) {
      if (o === self || o.derailed) continue;
      const on = o.bogies.some((b) => pieces.has(b.pieceId));
      if (!on) continue;
      // (One train on its way: standing, on the dead end's part of it.)
      if (by || o.speed !== 0 || !o.bogies.every((b) => deadPart.has(b.pieceId) || !pieces.has(b.pieceId))) return -1;
      by = o;
    }
    if (!by) return -1;
    // (A routed one, the dispatcher's: a hand-run train standing at the buffer may stand there for good.)
    if (!this.holdsBy.has((by.cars.find((c) => c.kind === "engine") ?? by.cars[0]).id)) return -1;
    // (None other granted onto its way.)
    const byEngine = (by.cars.find((c) => c.kind === "engine") ?? by.cars[0]).id;
    for (const [key, o] of this.holdsBy) {
      if (key === engine || key === byEngine) continue;
      for (const n of o.path) if (o.t.pos[n].some((p) => pieces.has(p))) return -1;
    }
    return end;
  }

  /** May this train turn nose to nose with one at the line's end (the sim's `turnsNose`)? Granted so (`Q9`). */
  q9Turns(train: Train): boolean {
    const engine = train.cars.find((c) => c.kind === "engine");
    return !!engine && !!this.holdsBy.get(engine.id)?.q9;
  }

  /** Do all the stretch's members run one line (two at least)? */
  /**
   * `DEAD_SHORT`: two trains, the other granted on into a dead end, to turn at its end and come back (no points on from
   * where its hold ends): its granted track behind it is its way out again, not taken for good (line1+siding: the one
   * at the far forest granted there, the search had its way back taken, none could deliver, and the other was let on
   * to the line between them; nose to nose for good). Of one line or not (2×own).
   */
  private deadShort(placed: readonly DTrain[], members: readonly number[], k: number): boolean {
    if (members.length !== 2) return false;
    const o = placed[members[0] === k ? members[1] : members[0]];
    const h = this.holdsBy.get(o.key);
    if (!h || h.path.length < 2 || h.t.pos !== o.pos) return false;
    for (let i = o.at, n = 0; i >= 0 && n < 100; n++) {
      if (o.turned[i]) return true;
      if (o.succ[i].length !== 1) return false;
      i = o.succ[i][0];
    }
    return false;
  }

  private oneLine(placed: readonly DTrain[], members: readonly number[]): boolean {
    if (members.length < ONE_LINE_MIN || !this.host.lineOf) return false;
    const l = this.host.lineOf(placed[members[0]].key);
    return l >= 0 && members.every((m) => this.host.lineOf!(placed[m].key) === l);
  }

  /** A train new on the track (put down by hand where another was granted the way): each hold over a piece it's on cut
   * back to the node before (the held train brakes for it, as for any hold's end). True if one was. */
  private cutForNew(): boolean {
    const now = new Set<number>();
    let fresh: Set<number> | null = null;
    for (const t of this.host.sim.trains()) {
      now.add(t.id);
      if (this.seen.has(t.id)) continue;
      fresh ??= new Set();
      for (const b of t.bogies) fresh.add(b.pieceId);
    }
    this.seen = now;
    if (!fresh) return false;
    let cut = false;
    for (const h of this.holdsBy.values()) {
      if (fresh.size === 0 || !now.has(h.trainId)) continue;
      // (Run from a plan: a train new on its network ends the plan, and it's looked at here then.)
      if (this.planAhead?.has.has(h.t.key)) continue;
      const k = h.path.findIndex((i, n) => n > 0 && h.t.pos[i].some((x) => fresh!.has(x)));
      if (k < 0) continue;
      this.setHold(h, h.path[k - 1], h.path.slice(0, k));
      cut = true;
    }
    return cut;
  }

  /** Each train's booked way, moved along from the last, or built afresh; its hold kept (or started where it stands). */
  private trainsOf(snaps: Snap[]): DTrain[] {
    const { layout, sim } = this.host;
    return snaps.map((s) => {
      // (The layout's revision in it: track laid or taken up builds every way afresh, so a loop's road the player has
      // just closed is on it (situation-loops: two trains nose to nose for want of a loop, the loop then laid; their ways
      // as built before it, neither was ever granted its new road, and they stood for good).)
      const sig = `${s.stops?.join(",") ?? "-"}.${s.next}.${s.at ? 1 : 0}.${s.lever ? 1 : 0}.${layout.revision}`;
      const h = this.holdsBy.get(s.key);
      if (h && h.sig === sig) {
        // (Along its granted way first: a detour and its booked way can stand alike where they part.)
        const body = bodyOf(layout, s);
        const onPath = h.path.find((n) => h.t.pos[n].length === body.length && body.every((p, q) => h.t.pos[n][q] === p));
        const moved = onPath !== undefined ? (onPath === h.t.at ? h.t : { ...h.t, at: onPath }) : relocate(h.t, body);
        // (Moved along to the end of its way as last built, with nowhere on (it ran its way out, its route the same): its
        // way built afresh. Kept, it was never granted anything again: rowan-1's Pepper, "held up" by nobody, 60 s.)
        // (Its front on points, its way out by a road its axles aren't on: built afresh, from the road it's on
        // (`buildTrain`; complex-1: kept, it stood at the signal on its own road for 20 minutes).)
        // (`DEAD_BRANCH`: nor where its way on from there is a loop's other road that never joins its booked way again (the
        // loop's far points at its line's end, the train still in the road as it turns there): it was granted into the
        // road and stood at its last rest for good (balance seed 12 with two trains a line, a deadlock at minute 70).)
        if (moved && moved.succ[moved.at].length > 0 && !(PLAN_FROM_ROAD.on && this.pinnedFront(moved) === null) && !(DEAD_BRANCH.on && deadBranch(moved))) {
          h.t = moved;
          const k = h.path.indexOf(moved.at);
          if (k > 0) {
            h.path = h.path.slice(k);
            this.holdVer++;
          }
          else if (k < 0 && moved.at !== h.end) {
            // (Off its granted way: hold it where it is.)
            this.setHold(h, moved.at, []);
          }
          return moved;
        }
      }
      // (Granted a detour and still on it: built again round what it avoided, so the grant stays on the detour's road
      // (own-10: Logs two, granted loop 2's free road as it left the sawmill, was built afresh as its route moved on,
      // its way the booked road with Planks two on it; it stood on the loop's points for good).)
      const onDetour = KEEP_DETOUR.on && !!h && !!h.t.avoid && h.path.some((n) => h.t.detour[n] === 1);
      let t = onDetour ? buildTrain(layout, s, undefined, h!.t.avoid, true) : buildTrain(layout, s, undefined, undefined, true);
      // (`BOOKED_TREE`: a way that ends in a dead-end tree beyond a loop's points booked on a stop more, so where it
      // goes on in the tree is seen (`DEAD_TREE`, `DEAD_COME`'s way on, `onPast`).)
      if (BOOKED_TREE.on && this.endsInTree(t, s.key)) t = onDetour ? buildTrain(layout, s, undefined, h!.t.avoid, true, BOOKED + 1) : buildTrain(layout, s, undefined, undefined, true, BOOKED + 1);
      if (!s.stops || !s.lever || this.handedOff.has(s.key)) return t;
      const trainId = sim.findCar(s.key)?.train.id ?? -1;
      if (h) {
        const oldT = h.t;
        const oldPath = h.path;
        // (The old grant's points it's committed to, running: those under its front, or the next on its old way when its
        // front is within `COMMIT_MM` of them (the router looks again only every few ticks, too late to throw them for a way
        // built afresh): it goes over them as they're set for that grant, whatever the new way says.)
        const committed = this.committedPoints(s.key, h);
        h.t = t;
        h.sig = sig;
        h.trainId = trainId;
        // (Rebuilt (its route moved on, it turned, it left its way): its old grant kept as far as the new way runs over
        // the same joints the same way (a train running on as its route moves on doesn't stand dead mid-way, past a
        // signal's stop point); never further: carried whole, an old end could hand it track it was never granted (a
        // turned train's old end lies the other way, and none of its joints match).)
        const refs = new Set<number>();
        // (The joints it was granted past: each node's but the last's, its hold's end.)
        for (let k = 0; k + 1 < oldPath.length; k++) if (oldT.frontRef[oldPath[k]] >= 0) refs.add(oldT.frontRef[oldPath[k]]);
        // (And the pieces it was granted: a node kept is on them all (`KEEP_PIECES`; ring1 short: granted the loop's free
        // road, rebuilt as its via moved on, kept along its booked road one node past the points, onto the road the
        // other train stood on: it stood on the points for good).)
        const oldPieces = new Set<number>();
        if (KEEP_PIECES.on) for (const n of oldPath) for (const p of oldT.pos[n]) oldPieces.add(p);
        const granted = (j: number) => !KEEP_PIECES.on || t.pos[j].every((p) => oldPieces.has(p));
        // (The kept way's nodes from where it stands, by the road it was granted where roads part: a loop's other road
        // or a detour's, as well as the booked one (own-10: Logs two, granted loop 2's free road as it left the
        // sawmill, kept only along its booked road, the one Planks two stood on: it stood on the loop's points for good).)
        const keptEnd = (roads: boolean): [number, number[]] => {
        const seq = [t.at];
        for (let i = t.at; refs.has(t.frontRef[i]) && seq.length <= t.pos.length; ) {
          let nx = -1;
          if (roads) {
            for (const j of t.succ[i]) if ((j === i + 1 || j >= t.main) && (t.detour[j] === 0 || onDetour) && refs.has(t.frontRef[j]) && granted(j)) {
              nx = j;
              if (j === i + 1) break;
            }
          }
          if (nx < 0 && i + 1 < t.main && t.succ[i].includes(i + 1) && granted(i + 1)) nx = i + 1;
          if (nx < 0) break;
          seq.push(nx);
          i = nx;
        }
        let end = seq[seq.length - 1];
        // (Back to the last waiting point on it, if there's one: the new way's waits aren't the old one's (no longer its
        // stop; inside a path signal's block), and a hold ending between them left it standing where it may not wait.)
        // (None between: back to the last place clear of points, not on them (user-2026-11-21: kept to its front on points, a decision from there
        // ran it on into a train standing on the road the points lay for).)
        let w = seq.length - 1;
        while (w > 0 && !t.wait[seq[w]]) w--;
        if (w > 0) end = seq[w];
        else {
          // (Back to its last place clear of points. None, and it stands on points itself (a line end too short to turn
          // clear of them: it turns over them, as it must): the grant's end as kept, not where it stands (own-03: held
          // on points 5 on its way to turn at the buffer, it stood there for good).)
          let e = seq.length - 1;
          while (e > 0 && !t.rest[seq[e]]) e--;
          if (e > 0 || t.rest[t.at]) end = seq[e];
        }
        return [end, seq.slice(0, seq.indexOf(end) + 1)];
        };
        const roads = KEEP_ROADS.on;
        let [end, kept] = keptEnd(roads);
        // (Kept by another road than the booked one: as a decision would, not onto a single line another train is on or
        // waits to run along from its other end (user-2026-11-21, seed 1: kept past its stop onto the line Seven stood
        // at the far end of, nose to nose for good); else kept along its booked road only, as before.)
        if (roads && kept.some((n) => n >= t.main) && this.singleLineBy(s.key, t, kept) >= 0) [end, kept] = keptEnd(false);
        // (Each such points as its old grant had them: dropped or turned another way, the way it was steered was gone as it
        // came onto them, and `wrongRoad` judged it by the plan or the new way (own-10 seed 3: rebuilt as it left its stop,
        // its route on to the next, the new way out of points 39 by their other road, set and locked for the old grant
        // with its front a piece short of them).)
        this.setHold(h, end, end === t.at ? [] : this.pathTo(t, end), committed);
      } else {
        const nh: Hold = { t, sig, end: t.at, path: [], rem: new Map(), points: [], aim: -1, stood: -1, passed: 0, trainId, waitsOn: -1, decided: -Infinity, short: -1 };
        this.holdsBy.set(s.key, nh);
        this.setHold(nh, t.at, []);
      }
      return t;
    });
  }

  /** The nodes from `t.at` to `end` along its way (any road), or [] if it isn't ahead. */
  private pathTo(t: DTrain, end: number): number[] {
    if (end === t.at) return [t.at];
    // (Deciding a move (`moveAvoid`): by a road clear of the other trains and their grants first, as the search found it
    // (it gives the node, not the road); else by any. By the booked road always, a move the search found by a loop's
    // other road, its booked one taken, ran into the train standing there, and the single-line rule refused it: the
    // two waited on each other for good (line1 2×one same sig:pair).)
    if (this.moveAvoid) {
      // (ROAD_FREE=3: the booked road unless a train stands on it; only then round.)
      const booked = ROAD_FREE.blocked ? this.bfs(t, end, null) : null;
      if (booked && !booked.some((n) => t.pos[n].some((p) => this.moveAvoid!.has(p)))) return booked;
      const out = this.bfs(t, end, this.moveAvoid);
      // (A loop's other road, not the long way round: no more than a couple of nodes past the booked road (rowan-2 seeds 4
      // and 5: a way round the far side of the map, 150 stops lost).)
      if (out.length > 0 && !(booked && booked.length > 0 && out.length > booked.length + ROAD_FREE_SLACK)) return out;
    }
    return this.bfs(t, end, null);
  }
  /** Pieces a move being decided goes round if it can (`pathTo`): where the other trains stand and are granted. */
  private moveAvoid: Set<number> | null = null;
  private bfs(t: DTrain, end: number, avoid: ReadonlySet<number> | null): number[] {
    const prev = new Map<number, number>();
    const todo = [t.at];
    prev.set(t.at, -1);
    while (todo.length > 0) {
      const i = todo.shift()!;
      if (i === end) break;
      for (const x of t.succ[i])
        if (!prev.has(x) && !(avoid && t.pos[x].some((p) => avoid.has(p)))) {
          prev.set(x, i);
          todo.push(x);
        }
    }
    if (!prev.has(end)) return [];
    const out: number[] = [];
    for (let i = end; i >= 0; i = prev.get(i)!) out.unshift(i);
    return out;
  }

  /** Set a hold to end at node `end` along `path` (from where the train stands): the run left beyond each front piece. */
  /**
   * `keep`: points it's committed to (`committedPoints`, from the hold as it was), kept in its new hold as they were
   * granted, whatever the new way says: worked out here unless the caller replaced its way (`h.t`) before.
   */
  private setHold(h: Hold, end: number, path: number[], keep: Hold["points"] = this.committedPoints(h.t.key, h)): void {
    this.holdVer++;
    const t = h.t;
    // (Never past a turn: the run to the line end before it; the sim turns it there.)
    let stop = end;
    let p = path.length > 0 ? path : [t.at];
    const turn = p.findIndex((i, k) => k > 0 && t.turned[i]);
    // (Its way turns at a line end: on to the end of the track there (the buffer stops it, the sim turns it).)
    const toEnd = turn > 0;
    if (turn > 0) {
      stop = p[turn - 1];
      p = p.slice(0, turn);
    }
    // (v1: no closing up: a close-up node's hold ends a node back.)
    if (t.half[stop] && p.length > 1) {
      p = p.slice(0, -1);
      stop = p[p.length - 1];
    }
    h.end = stop;
    h.path = p;
    h.rem = new Map();
    // (Only where the track really ends past its hold's front piece: nothing beyond to run onto.)
    const ref = t.frontRef[stop];
    const beyond = ref >= 0 ? next(this.host.layout, pieceOfRef(ref), indexOfRef(ref)) : null;
    const ends = !beyond || (this.host.layout.getPiece(beyond.pieceId)?.type.startsWith("buffer") ?? false);
    let run = toEnd && ends ? TO_END : 0;
    let last = -1;
    h.points = [];
    for (let k = p.length - 1; k >= 0; k--) {
      const i = p[k];
      const fp = t.pos[i][t.pos[i].length - 1];
      if (fp === last) continue;
      if (!h.rem.has(fp)) h.rem.set(fp, run);
      // (Points its front runs over on the way: they must lie for it before it may run onto them.)
      // (Out by the exit toward the next front piece on the granted way: at a branch (a loop's other road, a detour) that
      // isn't the node's own joint, which runs the booked way (own-03: the points set for the booked road, the train
      // off its grant and nose to nose with another).)
      if (k > 0 && t.frontRef[i] >= 0 && waysFrom(this.host.layout, fp, t.frontEn[i]).length > 1) {
        let ex = indexOfRef(t.frontRef[i]);
        const nx = p[k + 1];
        if (nx !== undefined) {
          const nf = t.pos[nx][t.pos[nx].length - 1];
          if (nf !== fp) for (const w of waysFrom(this.host.layout, fp, t.frontEn[i], () => false)) if (next(this.host.layout, fp, w.exit)?.pieceId === nf) ex = w.exit;
        }
        h.points.push({ p: fp, en: t.frontEn[i], ex, from: run + t.frontLen[i] });
      }
      run += t.frontLen[i];
      last = fp;
    }
    // (Its aim: the first piece on the granted way that's off its booked one (a loop road, a detour).)
    h.aim = -1;
    const mainPieces = new Set<number>();
    for (let i = t.at; i < t.main; i++) for (const x of t.pos[i]) mainPieces.add(x);
    // (The furthest such piece on the way granted, not points: aimed at, the router sets every points short of it the
    // granted way; one at points was dropped as the train came onto them, and they were set the booked way.)
    for (const i of p) {
      const fp = t.pos[i][t.pos[i].length - 1];
      if (i >= t.main && !mainPieces.has(fp) && waysFrom(this.host.layout, fp, t.frontEn[i]).length < 2) h.aim = fp;
    }
    this.keepCommitted(h, keep);
  }

  private decide(tsIn: DTrain[], snaps: Snap[], engine: number): void {
    try {
      this.decideOne(tsIn, snaps, engine);
    } finally {
      this.moveAvoid = null;
    }
  }

  private decideOne(tsIn: DTrain[], snaps: Snap[], engine: number): void {
    let ts = tsIn;
    const h = this.holdsBy.get(engine);
    const k = ts.findIndex((t) => t.key === engine);
    if (!h || k < 0 || ts[k].fixed) return;
    h.decided = this.host.sim.ticks;
    h.headWait = -1;
    h.lineWait = -1;
    const t0 = performance.now();
    // (A train with its front on points goes the way they lie: they can't be thrown under it. Its moves out by another
    // road aren't moves (own-01: granted off points lying the other way, it stood at the signal on their other exit for
    // good; refused instead, rowan-2's train stood on them for good).)
    // (Ones whose booked way can't be followed from there at all (keys): as before, granted it, they go the way they
    // must and the router books them again (rowan-1: turned at its stop with its tail on points lying the other way).)
    let offWay: Set<number> | null = null;
    if (OWNER.on) {
      let copy: DTrain[] | null = null;
      for (let i = 0; i < ts.length; i++) {
        const pt = this.pinnedFront(ts[i]);
        if (pt === null) {
          offWay ??= new Set();
          offWay.add(ts[i].key);
          continue;
        }
        if (pt === ts[i]) continue;
        copy ??= ts.slice();
        copy[i] = pt;
      }
      if (copy) ts = copy;
    }
    // (Each held train where its hold ends: it'll get there. The track up to there is its own: taken.)
    const placed = ts.map((t) => {
      const o = this.holdsBy.get(t.key);
      return o && o.t.pos === t.pos && o.end !== t.at && !(Q9_WAIT.on && o.q9) ? { ...t, at: o.end } : t;
    });
    const members = stretchOf(placed, k);
    // (Every other held train's track up to its hold's end, member or not: it's on its way over it.)
    const taken = new Set<number>();
    // (The stretch's own trains' part of it (`TAKEN_FIRST_MEMBERS`), the track the search frees past its first moves.)
    const memberSet = TAKEN_FIRST_MEMBERS.on ? new Set(members) : null;
    const transit = memberSet ? new Set<number>() : null;
    // (Those granted on through their turn at a line's end, or up to it with no stop there (the sim turns them as they
    // come to it): none of them stands there facing it, to turn behind (the trap).)
    let q9Turning: Set<number> | undefined;
    if (Q9S.on)
      for (const [key, o] of this.holdsBy) if (key !== engine && (o.t.turned[o.end] || o.path.some((n) => o.t.turned[n]) || (o.t.turned[o.t.succ[o.end]?.[0] ?? -1] === 1 && !o.t.arrivals.includes(o.end)))) (q9Turning ??= new Set()).add(key);
    const takenHere = new Set<number>();
    placed.forEach((t, i) => {
      const o = this.holdsBy.get(t.key);
      if (!o || i === k || o.t.pos !== t.pos) return;
      const here = TAKEN_POS.on && members.includes(i) ? t.pos[t.at] : null;
      for (const n of o.path) for (const p of t.pos[n]) {
        if (here?.includes(p)) takenHere.add(p);
        taken.add(p);
        if (memberSet?.has(i)) transit!.add(p);
      }
    });
    // (`HAND_BOOKED`: a hand-run train's way booked by sections, taken as a grant is: the router throws its points for
    // it as it comes (boxed in on a line with a passing loop: the routed train granted into the loop's side road, the
    // hand-run one's way booked onto it from the other end, its points thrown; nose to nose).)
    if (HAND_BOOKED.on && this.host.handBooked) for (const p of this.host.handBooked().keys()) taken.add(p);
    if (HAND_TURN.on && this.host.handWaits) {
      const mine = placed[k].pos[ts[k].at];
      for (const w of this.host.handWaits())
        if (w.by === engine && this.host.sim.ticks - w.since >= HAND_TURN_S * 120 && !mine.some((p) => w.pieces.has(p))) for (const p of w.pieces) taken.add(p);
    }
    for (const p of placed[k].pos[ts[k].at]) taken.delete(p);
    // (`pathTo` while this move is decided: round the others where they stand and where they're granted.)
    // (In a bigger stretch too, once it has stood `ROAD_FREE_WAIT_S` (`ROAD_FREE_LATE`): fuzz seed 149 with signals, 38
    // at fz40, three trains, one standing on the loop's booked road, the asker behind it held for good with the
    // other road free. At once in any stretch it cost own-01 and wren their stops (round 1, `ROAD_FREE_MAX` 9).)
    const late = ROAD_FREE_LATE.on && h.stood >= 0 && this.host.sim.ticks - h.stood >= ROAD_FREE_WAIT_S * 120;
    if (ROAD_FREE.on && (members.length <= ROAD_FREE_MAX || late)) {
      // (ROAD_FREE=2: round where they stand only, not where they're granted.)
      const avoid = new Set<number>(ROAD_FREE.stand ? [] : taken);
      ts.forEach((o, i) => {
        if (i !== k) for (const p of o.pos[o.at]) avoid.add(p);
      });
      for (const p of ts[k].pos[ts[k].at]) avoid.delete(p);
      this.moveAvoid = avoid;
    }
    const order = members.map((_, i) => i).sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : (this.holdsBy.get(placed[members[a]].key)?.stood ?? Infinity) - (this.holdsBy.get(placed[members[b]].key)?.stood ?? Infinity)));
    // (Fair turns: a train counts for more the longer it has stood waiting, so an order that strands a long waiter loses.)
    const now = this.host.sim.ticks;
    const weights = members.map((i) => {
      const st = this.holdsBy.get(placed[i].key)?.stood ?? -1;
      return st < 0 ? 1 : 1 + Math.floor((now - st) / (WEIGH_S * 120));
    });
    let r = search(placed, members, { cap: DISPATCH_STATES, backUps: false, order, taken, takenFirst: TAKEN_FIRST_SHORT.on ? false : (transit ?? TAKEN_FIRST.on), weights, oneWay: this.oneWay, q9: Q9S.on, q9Turning });
    // (`TAKEN_FIRST_SHORT`: short of all delivering with the track in transit taken for good, searched again with it taken
    // for the first moves only, and that one's word taken.)
    if ((TAKEN_FIRST_SHORT.on || ((ONE_LINE_SHORT.on && this.oneLine(placed, members)) || (DEAD_SHORT.on && this.deadShort(placed, members, k))) && !(HANDOFF.on && this.host.couldSwap?.(engine))) && r.plain < r.of && taken.size > 0 && r.states < DISPATCH_STATES) {
      const r2 = search(placed, members, { cap: DISPATCH_STATES - r.states, backUps: false, order, taken, takenFirst: transit ?? true, weights, oneWay: this.oneWay, q9: Q9S.on, q9Turning });
      // (Not for ever: a train held `S_PATIENCE_S` for the better order (the others it waits on may not be able to go: at a
      // stop, held by something the search doesn't see) goes as the first search would let it.)
      const grantsNow = r.first[0] >= 0 && r.first[0] >= r.plain;
      const heldBy2 = !(r2.first[0] >= 0 && r2.first[0] >= r2.plain);
      const patient = !(grantsNow && heldBy2 && h.stood >= 0 && this.host.sim.ticks - h.stood >= S_PATIENCE_S * 120);
      if (!r2.capped && patient) r = { ...r2, states: r.states + r2.states };
    }
    // (`TAKEN_POS`: none delivering, searched again with the stretch's other trains' holds free where they're placed. They
    // stand there in the search themselves; taken, those pieces stayed taken once they moved off them in it, and the search
    // found no plan where there was one (fuzz seeds 34, 111, 126, 165, line1+siding-spare 3×one opposed: from none of
    // three delivering to all three). Only from none: also where some delivered, it cost rowan-1's decide p98 1.47 → 2.0 ms
    // and 8 stops, and told ring1 2×one opposed sig:pair's train to wait for the other where it was granted, the other
    // waiting for it in turn.)
    if (TAKEN_POS.on && r.plain === 0 && r.of > 0 && takenHere.size > 0 && r.states < DISPATCH_STATES) {
      const free = new Set(taken);
      for (const p of takenHere) free.delete(p);
      const r3 = search(placed, members, { cap: DISPATCH_STATES - r.states, backUps: false, order, taken: free, takenFirst: TAKEN_FIRST_SHORT.on ? false : (transit ?? TAKEN_FIRST.on), weights, oneWay: this.oneWay, q9: Q9S.on, q9Turning });
      // (Nor where its own first move runs over a place it freed, or goes nowhere it can get to from here: own-07, a train
      // put back facing two others was sent by it to a node it had no way to, and stood there for good; own-05 the same.)
      let over = false;
      if (r3.first[0] >= 0 && r3.firstTo[0] >= 0) {
        const tt = wayAt(placed[k], placed[k], ts[k]);
        const path = this.pathTo(tt, r3.firstTo[0]);
        over = path.length === 0 || path.some((n) => n !== tt.at && tt.pos[n].some((p) => takenHere.has(p)));
      }
      if (!r3.capped && !over && r3.plain > 0) r = { ...r3, states: r.states + r3.states };
    }
    let ways = placed;
    let to = -1;
    if (r.first[0] >= 0 && r.first[0] >= r.plain) to = r.firstTo[0];
    // (At most every `DETOUR_EVERY_S` a train: a stuck one asks again every `RETRY_TICKS`, and the detour search is the
    // costliest part of a decision (rowan-1's p98).)
    else if (r.plain < r.of && h.stood >= 0 && this.host.sim.ticks - h.stood >= ((DETOUR_SOON.on && r.first[0] < 0 && r.plain === 0) || (DETOUR_KNOT.on && r.first[0] < 0 && (KNOT_ANY || members.length === 2) && this.knotted(engine, h)) ? DETOUR_SOON_S : REROUTE_AFTER_S) * 120 && r.states < DISPATCH_STATES && this.host.sim.ticks - (h.detourAt ?? -Infinity) >= DETOUR_EVERY_S * 120) {
      h.detourAt = this.host.sim.ticks;
      // (Stuck: with detours.)
      const dt = withDetours(this.host.layout, snaps, placed, members, undefined, true);
      if (dt) {
        const rd = search(dt, members, { cap: DISPATCH_STATES - r.states, backUps: false, order, taken, takenFirst: transit ?? TAKEN_FIRST.on, detours: true, weights, oneWay: this.oneWay });
        // (Against a one-way signal its booked way needn't meet only to end a closed ring of waits it's in, as sections'
        // `ringWith` with the dispatcher off (the user's exception, #98; fuzz seed 33 with signals); else it waits.)
        if (rd.detourValue > r.plain && rd.firstD[0] >= rd.detourValue && rd.firstToD[0] >= 0 && (this.inRing(engine) || !detourAgainst(this.host.layout, dt[k]))) {
          ways = dt;
          r = rd;
          to = rd.firstToD[0];
          this.detours++;
        }
      }
    }
    // (Fair turns: passed over `FAIR_TURNS` times in a row with its move free, it goes, at the cost of one delivery at most.)
    if (to < 0 && r.first[0] >= 0) {
      h.passed++;
      if (h.passed >= FAIR_TURNS && r.first[0] >= r.plain - Math.min(...weights) && r.first[0] > 0) to = r.firstTo[0];
    }
    // (`FREE_ROAD_WAIT`: its waiting place in a loop's road another train's booked way runs through the other way, the
    // loop's other road one-way for this one's way (no way through it for the other): it waits in that road instead.)
    if (to >= 0 && FREE_ROAD_WAIT.on && ways === placed) {
      const alt = this.freeRoadFor(engine, wayAt(ways[k], placed[k], ts[k]), to, ts, taken);
      if (alt >= 0) to = alt;
    }
    // (§16 Q9 planned by the search (`Q9S`): its move a turn close behind the train(s) filling its way to the line's end
    // (its path through them): granted as `Q9`'s grant, up to them, to turn there; else not. The checks below are for a
    // move along its way, and this one's way runs through those trains: not asked of it.)
    let q9 = false;
    if (to >= 0 && Q9S.on) {
      const w = ways[k];
      const tt = wayAt(w, placed[k], ts[k]);
      // (A Q9 move: its node the mirror of one on its way before the turn (`q9Mirror`), a train standing between that one
      // and the turn. Not every move through a turn: one that runs to a free end, turns and comes back is a move as any.)
      let c = -1;
      for (let i = tt.at, n = 0; i >= 0 && !tt.turned[i] && n < 400; n++) {
        if (q9Mirror(tt, i) === to) c = i;
        i = tt.succ[i][0] ?? -1;
      }
      let standing = false;
      if (c >= 0) {
        const self = this.host.sim.findCar(engine)?.train;
        const between = new Set<number>();
        for (let i = tt.succ[c][0] ?? -1, n = 0; i >= 0 && !tt.turned[i] && n < 400; n++) {
          for (const p of tt.pos[i]) between.add(p);
          i = tt.succ[i][0] ?? -1;
        }
        for (const p of tt.pos[c]) between.delete(p);
        for (const o of this.host.sim.trains()) if (o !== self && o.speed === 0 && o.bogies.some((b) => between.has(b.pieceId))) standing = true;
      }
      // (`Q9_WAIT`: the train(s) ahead not yet standing (on its way to the end, granted there): up close behind them, no
      // further, and decided again once they stand (fuzz seed 149: granted the planned turn as a move while the one
      // ahead ran on to the end, it followed it in, and the one ahead turned there, nose to nose with it, for good).)
      let coming = false;
      if (c >= 0 && !standing && Q9_WAIT.on) {
        const self = this.host.sim.findCar(engine)?.train;
        const between = new Set<number>();
        for (let i = tt.succ[c][0] ?? -1, n = 0; i >= 0 && !tt.turned[i] && n < 400; n++) {
          for (const p of tt.pos[i]) between.add(p);
          i = tt.succ[i][0] ?? -1;
        }
        for (const p of tt.pos[c]) between.delete(p);
        for (const o of this.host.sim.trains()) if (o !== self && o.bogies.some((b) => between.has(b.pieceId))) coming = true;
        for (const [key, o] of this.holdsBy) if (key !== engine && o.path.some((n) => o.t.pos[n].some((p) => between.has(p)))) coming = true;
        if (coming) {
          to = c !== tt.at ? c : -1;
          this.q9Waits++;
        }
      }
      if (standing) {
        const end = this.q9End(engine, ts[k]);
        if (end >= 0) {
          to = end;
          q9 = true;
          this.q9Grants++;
        } else {
          // (Planned but not to be had (the train at the end not standing, a hand-run one, another granted in): decided as
          // without Q9 moves, not refused outright.)
          const r0 = search(ways, members, { cap: DISPATCH_STATES, backUps: false, order, taken, takenFirst: TAKEN_FIRST.on, weights, oneWay: this.oneWay });
          to = r0.first[0] >= 0 && r0.first[0] >= r0.plain ? r0.firstTo[0] : -1;
        }
      }
    }
    // (Short of all delivering with the others' granted track taken for good (the search holds it all the way: a train
    // granted to a line end stands in the way of everyone after it there, though it turns and leaves), weighed again with
    // it free: a move that leaves fewer delivering than waiting would isn't granted. The trap, a line with one passing loop
    // and three trains: with the way to the sawmill taken, none could deliver (0 of 3), so any move went, and the third
    // train took the loop's last road while the one at the sawmill had to come back through it; they stood for good.)
    let knotBy = -1;
    if (to >= 0 && !q9 && KNOT.on && r.plain < r.of && taken.size > 0 && r.states < DISPATCH_STATES) {
      const free = search(ways, members, { cap: DISPATCH_STATES - r.states, backUps: false, order, weights, oneWay: this.oneWay, detours: ways !== placed });
      const best = ways !== placed ? free.detourValue : free.plain;
      const mine = ways !== placed ? free.firstD[0] : free.first[0];
      if (!free.capped && best > r.plain && mine < best) {
        to = -1;
        knotBy = this.blocker(placed, k);
        this.knotRefused++;
      }
    }
    // (Its turn, booked whole (§13.8, `TURNS2`): a train waiting on this one `TURN_S` and longer than it keeps its move
    // (through the line to its next waiting place): this one's grant isn't run onto it, cut back to its last rest before.
    // Along it and off it, as it runs now, is fine; onto it again further on isn't (a ring's line, both its ends at one loop).)
    let turnBy = -1;
    if (to >= 0 && !q9 && TURNS2.on) {
      const w = ways[k];
      const tt = wayAt(w, placed[k], ts[k]);
      const now = this.host.sim.ticks;
      const mine = h.stood >= 0 ? h.stood : now;
      for (const o of ts) {
        if (o.key === engine || o.fixed) continue;
        const oh = this.holdsBy.get(o.key);
        // (`TURN_LINE`: waiting on a train of this one's line counts as on this one: two of a line going by a waiter by turns,
        // it named one, then the other, and neither kept it its turn (a ring with two loops: Blue's lone train stood 30
        // minutes in a loop as Red's two went round past it).)
        const line = TURN_LINE.on && this.waitsOnLine(oh?.waitsOn ?? -1, engine);
        if (!oh?.want || (oh.waitsOn !== engine && !line) || oh.stood < 0 || now - oh.stood < TURN_S * 120 || oh.stood >= mine || oh.t.pos !== o.pos) continue;
        // (`TURN_COME`: not from the train it waits on to come back out of its dead end (`DEAD_COME`): that one's way out
        // runs over its move, and kept from it, each would wait on the other.)
        if (TURN_COME.on && oh.come && oh.waitsOn === engine) continue;
        // (Only where it waits its turn: refused onto a single line, or blocked by this one's grant. Held head-on, nose to nose
        // or at locked points by this one, this one goes first (complex-2: Willow held head-on by Tansy coming its way, Tansy
        // held for Willow's turn: the two waited on each other, jammed at 322 s).)
        // (Any wait, for one waiting on a train of this one's line (`TURN_LINE`): its wait names whichever comes next, held
        // head on by it as often as not.)
        if (oh.waitWhy !== "single" && oh.waitWhy !== "blocked" && !line) continue;
        const path = this.pathTo(tt, to);
        // (Onto one of its lines heading for the other end (toward it): following it the same way is one at a time per
        // direction as ever (§2.2a), and holding followers cost the complex maps 30-50 stops.)
        const seg = this.singleOf();
        const toward = (i: number): boolean => {
          const fp = tt.pos[i][tt.pos[i].length - 1];
          const x = seg.get(fp);
          if (x === undefined || x < 0) return false;
          const theirs = oh.wantLines?.get(x);
          if (theirs === undefined) return false;
          const ex = tt.frontRef[i] >= 0 && pieceOfRef(tt.frontRef[i]) === fp ? indexOfRef(tt.frontRef[i]) : tt.frontEn[i] === 0 ? 1 : 0;
          return this.singleEnd(seg, fp, ex) !== theirs;
        };
        let on = tt.pos[tt.at].some((p) => oh.want!.has(p));
        let lastRest = -1;
        let cut = false;
        for (let q = 1; q < path.length; q++) {
          const i = path[q];
          const hits = tt.pos[i].some((p) => oh.want!.has(p));
          if (on && !hits) on = false;
          else if (!on && hits) {
            if (toward(i)) {
              cut = true;
              break;
            }
            on = true;
          }
          if (!on && tt.rest[i]) lastRest = i;
        }
        if (!cut) continue;
        turnBy = o.key;
        to = lastRest;
        if (to < 0) break;
      }
    }
    // (One at a time on a single line (§2.2a): a move onto a stretch of plain track between points that another train
    // is on, or is granted onto, heading for its other end, isn't granted; it waits where it is (its last place clear of
    // points before the line), and the longest waiter goes first (asks are decided longest waiter first).)
    let singleBy = -1;
    let singleRule = "";
    if (to >= 0 && !q9 && OWNER.on && SINGLE.on) {
      const w = ways[k];
      const tt = wayAt(w, placed[k], ts[k]);
      const way = this.pathTo(tt, to);
      singleBy = this.singleLineBy(engine, tt, way);
      if (singleBy >= 0) singleRule = "line";
      // (`SINGLE_TIE`: refused onto a single line for a train refused onto it for this one, both standing `HEAD_TIE_S`,
      // their moves running apart (this one's track and that one's way to its next waiting place share no piece), and a
      // passing loop on this one's way on, where they can pass when they meet again: the longer waiter goes (by engine on a
      // tie). Each one's leg past its next stop came back over the line, so each read the other as coming at it (the
      // dispatcher simple-maps report's cause 4: point to point with a run-round loop at each end, a jam at 41 s). Not
      // with no loop to pass at (the routing cases' branch: a ring and a stub, where the two do meet).)
      if (singleBy >= 0 && SINGLE_TIE.on) {
        const oh = this.holdsBy.get(singleBy);
        const now = this.host.sim.ticks;
        if (oh && oh.lineWait === engine && now - oh.decided <= RETRY_TICKS + LOOK_TICKS && h.stood >= 0 && oh.stood >= 0 && now - Math.max(h.stood, oh.stood) >= HEAD_TIE_S * 120 && (h.stood < oh.stood || (h.stood === oh.stood && engine < singleBy)) && this.apartWithLoop(engine, tt, way, oh)) {
          singleBy = -1;
          singleRule = "";
        }
      }
      h.lineWait = singleRule === "line" ? singleBy : -1;
      // (`SINGLE_CUT`: refused onto a single line, granted up to its last waiting place before it (a loop's road), not
      // held where it stands: fuzz seed 149, the east-bound train's move ran through the loop onto the line a west-bound one
      // came along; refused whole, it stood on the line before the loop, and that one and the train in the loop waited on it.)
      if (singleBy >= 0 && SINGLE_CUT.on) {
        let lastRest = -1;
        for (let q = 1; q < way.length; q++) {
          if (this.singleLineBy(engine, tt, way.slice(0, q + 1)) >= 0) break;
          if (tt.wait[way[q]]) lastRest = way[q];
        }
        if (lastRest >= 0) {
          to = lastRest;
          singleBy = -1;
        }
      }
      // (`DEAD_LOOP`: a move out of its dead end that ends at a waiting place short of the dead end it turns in next (a
      // loop's road), and never comes onto that one, isn't held for the train there: it waits in the loop (fuzz seed 149: held
      // in its dead end for good, the train in the other one waiting on it in turn).)
      if (singleBy < 0 && DEAD.on) {
        singleBy = this.deadBy(engine, tt, ts, to);
        if (singleBy >= 0) singleRule = "dead";
      }
      // (`DEAD_COME`: onto track a train in a dead end comes back over once it turns there (its way from its turn on to
      // its next waiting place), the other way: refused, as for one on that line already (line1+siding 3×one opposed: granted
      // out of the loop toward the junction while the one in the far dead end turned, the two met between; nose to nose).)
      // (With signals laid, only as `DEAD_COME_SIGNALS` says: a move up to a signal's waiting point on the line, the train
      // coming back held at its own signal in a loop short of it, is the signals' to keep apart, and refused, the line1 sig
      // cases stood for good.)
      const sigs = this.host.layout.signalCount > 0;
      if (singleBy < 0 && DEAD_COME.on && (!sigs || DEAD_COME_SIGNALS.on)) {
        singleBy = this.comingBackBy(engine, tt, way, placed, sigs);
        if (singleBy >= 0) singleRule = "come";
      }
      // (`DEAD_TREE`: into the dead ends beyond a passing loop's points (no passing place, the loop the only way out) while
      // another train stands there on this one's way in: they couldn't pass (the play-through's first two-train line: Hazel
      // let out of the loop toward the single line Clover, turned at the line's end, came back along; nose to nose).)
      if (singleBy < 0 && DEAD_TREE.on) {
        singleBy = this.deadTreeBy(engine, tt, way, ts);
        if (singleBy >= 0) singleRule = "tree";
      }
      // (Refused by those two only for where the move ends (on the line between points, where the train coming back runs,
      // or short of the loop it would wait in): on along its way to a later place its track is free to, past every
      // single-line rule, it's out of that one's way; it goes there (fuzz seeds 4 and 37: held at the line's mouth for a
      // train turning in the far dead end, while its own turn, in the near dead end, was free; 13 and 30 with signals:
      // held in its dead end, its move ending on the line short of the loop it could wait in).)
      if (singleBy >= 0 && (singleRule === "dead" || singleRule === "come")) {
        const on = this.onPast(engine, tt, to, ts, placed, k, taken);
        if (on >= 0) {
          to = on;
          singleBy = -1;
          singleRule = "";
        }
      }
      if (singleBy >= 0) to = -1;
    }
    // (Points on the move the router has locked for another train, or another train is on: not granted; it waits on that
    // one (dandelion: granted over points 301 held by Rowan, held short by the router at a green signal).)
    let lockedBy = -1;
    if (to >= 0 && !q9 && OWNER.on && this.host.sim.pathLocks) {
      const w = ways[k];
      const tt = wayAt(w, placed[k], ts[k]);
      const path = this.pathTo(tt, to);
      const pts: number[] = [];
      for (let q = 1; q < path.length; q++) {
        const i = path[q];
        const fp = tt.pos[i][tt.pos[i].length - 1];
        // (Facing or trailing: the router locks both (user-2026-11-21: granted over trailing points held for another).)
        if (fp !== tt.pos[path[q - 1]][tt.pos[path[q - 1]].length - 1] && isPoints(this.host.layout, fp)) pts.push(fp);
      }
      const train = this.host.sim.findCar(engine)?.train;
      if (train && pts.length > 0) {
        const by = this.host.sim.pathLocks.locks(train, pts, pts.map(() => false));
        if (by >= 0 && by !== engine) {
          lockedBy = by;
          to = -1;
        }
      }
    }
    // (Head-on ahead (§2.2a one at a time): a move that newly runs onto another train's way, the other way, while that
    // train stands on this one's way on, isn't granted: they'd meet with no way past (dandelion: Dandelion granted up to
    // the points at 426 with Conker standing on its way beyond them, coming the other way). Not for a train on the other's
    // way already: there, refusing it helps nobody (they've met), and the two would hold each other for good.)
    let headBy = -1;
    if (to >= 0 && !q9 && OWNER.on && HEAD_AHEAD.on) headBy = this.headOnAhead(engine, ts, placed, wayAt(ways[k], placed[k], ts[k]), to);
    // (`HEAD_TRUST`: the plan has every train delivering, this one moving first, and the one it'd meet has no move now
    // (it can't come at it yet): it goes, as planned (fuzz seed 4: into the dead end it only turns in, ahead of the one
    // that follows it in to stop there, held for good as that one was held behind the third in the loop).)
    if (headBy >= 0 && HEAD_TRUST.on && r.plain === r.of && r.first[0] >= r.plain && ways === placed) {
      const mi = members.findIndex((m) => placed[m].key === headBy);
      // (Only a move on into its turn at a line's end (it turns and comes back before the other moves): elsewhere the
      // check stands (on the maps, waived for any move it cost own-07 21 stops and complex-2 15, and broke rowan-1 once).)
      const tt = wayAt(ways[k], placed[k], ts[k]);
      const intoTurn = tt.turned[to] === 1 || this.pathTo(tt, to).some((n) => tt.turned[n] === 1);
      if (mi > 0 && r.first[mi] < 0 && r.order.length > 0 && members[r.order[0].k] === k && (intoTurn || !HEAD_TRUST_TURN)) headBy = -1;
    }
    // (Head on both ways: the other refused at its last decision as head on with this one, so neither would ever go. Once
    // both have stood `HEAD_TIE_S`, the longer waiter goes (by engine on a tie), if the search's plan with this move first
    // delivers as many as any: the other then finds it on its way and waits (fuzz seed 89: two trains bound for one stop in
    // a loop's road from either side, each refused for the other, for good). Not sooner: most such stand-offs end by
    // themselves as a third train moves, and breaking them at once cost wren 37 stops of 561.)
    if (headBy >= 0 && r.first[0] > 0 && r.first[0] >= r.plain && ways === placed) {
      const oh = this.holdsBy.get(headBy);
      const now = this.host.sim.ticks;
      if (oh && oh.headWait === engine && now - oh.decided <= RETRY_TICKS + LOOK_TICKS && h.stood >= 0 && oh.stood >= 0 && now - Math.max(h.stood, oh.stood) >= HEAD_TIE_S * 120) {
        const mine = h.stood;
        const theirs = oh.stood < 0 ? Infinity : oh.stood;
        if (mine < theirs || (mine === theirs && engine < headBy)) headBy = -1;
      }
    }
    h.headWait = headBy;
    if (headBy >= 0) to = -1;
    // (A loop's last free road kept for a train coming the other way (sections' `lastRoadFor`): a move into a loop's road,
    // every other road of it taken by a train leaving by the points this one leaves by, isn't granted while another comes
    // at the loop through those points: the loop full, neither could pass (fuzz seed 22: out of the stub into the loop's
    // last road, the train in the other road bound out the same way, the third coming in along the line; for good).)
    let lastBy = -1;
    if (to >= 0 && !q9 && OWNER.on) {
      const by = this.lastRoadBy(engine, wayAt(ways[k], placed[k], ts[k]), to, placed);
      if (by >= 0) {
        to = -1;
        headBy = by;
        lastBy = by;
        if (LAST_ROAD_DEAD.on) h.headWait = by;
      }
    }
    let noseBy = -1;
    // (Never to stand nose to nose: a move ending with its front against another lever-on train's front on the next piece
    // isn't granted (the sim keeps a gap there and holds it short: netActed; and two noses together is a head-on with
    // no way past). The router's "a train is coming" rule kept them apart before it stood down for held trains.)
    if (to >= 0 && !q9 && OWNER.on) {
      const w = ways[k];
      const ref = w.frontRef[to];
      const nx = ref >= 0 ? next(this.host.layout, pieceOfRef(ref), indexOfRef(ref)) : null;
      if (nx) {
        const fp = w.pos[to][w.pos[to].length - 1];
        // (A train's leading end on that piece, heading back across the same joint (standing there, or coming).)
        const layout = this.host.layout;
        const self = this.host.sim.findCar(engine)?.train;
        for (const o of this.host.sim.trains()) {
          if (o === self || o.derailed || noseBy >= 0) continue;
          const net = this.host.drive(o);
          const ends = net > 0 ? [o.bogies[0]] : net < 0 ? [o.bogies[o.bogies.length - 1]] : [];
          for (const b of ends) {
            if (b.pieceId !== nx.pieceId) continue;
            const bp = layout.getPiece(b.pieceId);
            if (!bp) continue;
            const ex = pathExitConnector(getPieceDef(bp.type, bp.flipped), b.pathIndex, net > 0 ? b.reversed : !b.reversed);
            if (ex >= 0 && next(layout, b.pieceId, ex)?.pieceId === fp) {
              const oe = o.cars.find((c) => c.kind === "engine");
              to = -1;
              noseBy = (oe ?? o.cars[0]).id;
              this.noseRefused++;
            }
          }
        }
        // (Another's hold ending with its front on that piece, facing back across the same joint.)
        for (const [key, o] of this.holdsBy) {
          if (key === engine) continue;
          const oe = o.t.pos[o.end];
          if (oe[oe.length - 1] !== nx.pieceId) continue;
          const oref = o.t.frontRef[o.end];
          const onx = oref >= 0 ? next(this.host.layout, pieceOfRef(oref), indexOfRef(oref)) : null;
          if (onx && onx.pieceId === fp) {
            to = -1;
            noseBy = key;
            this.noseRefused++;
            break;
          }
        }
      }
    }
    // (Its front on points already (they can't be thrown under it): a move out of them by a road they don't lie for
    // isn't granted; it would go the way they lie, off its grant, into another's (own-03: nose to nose).)
    if (to >= 0 && !q9 && OWNER.on) {
      const w = ways[k];
      const tt = wayAt(w, placed[k], ts[k]);
      const path = this.pathTo(tt, to);
      const fp = tt.pos[tt.at][tt.pos[tt.at].length - 1];
      for (let q = 1; q < path.length; q++) {
        const i = path[q];
        if (tt.pos[i][tt.pos[i].length - 1] === fp) continue;
        // (The first node whose front is past it: the way it leaves the points by, toward that node's front piece (at a
        // branch not the node's own joint, the booked way's: own-01, granted off points lying the other way, it stood at
        // the signal on their other exit for good).)
        const nf = tt.pos[i][tt.pos[i].length - 1];
        let ex = -1;
        for (const w of waysFrom(this.host.layout, fp, tt.frontEn[tt.at], () => false)) if (next(this.host.layout, fp, w.exit)?.pieceId === nf) ex = w.exit;
        const under = ex >= 0 && waysFrom(this.host.layout, fp, tt.frontEn[tt.at]).length > 1 ? this.exitsUnder(engine, fp, tt.frontEn[tt.at]) : null;
        if (under && !under.has(ex) && !offWay?.has(engine)) to = -1;
        break;
      }
    }
    // (§13.6.2, single-line working: a move whose claim (its way from where it stands to its next passing place, a road
    // of a loop or a yard) meets another train's claim the other way on any piece, or finds no road free there, isn't
    // granted. Both ways ask the same book: the train coming the other way waits at its own passing place.)
    let reservedBy = -1;
    // (Not for ever: refused `RESERVE_TIMEOUT_S` standing, it goes (a train holding the block may itself be held: at
    // its stop, at a signal; complex-2's refusals read as jams).)
    if (to >= 0 && !q9 && RESERVE.on && !(h.stood >= 0 && this.host.sim.ticks - h.stood >= RESERVE_TIMEOUT_S * 120)) {
      reservedBy = this.reservedBy(engine, ts, ways, k, to);
      if (reservedBy >= 0) {
        to = -1;
        this.reservedRefused++;
      }
    }
    // (§13.6, the safety check: a grant that leaves no order in which each of the stretch's trains reaches its stop
    // after next isn't granted, unless the stretch had none before it either (it makes nothing worse).)
    let unsafeBy = -1;
    if (to >= 0 && !q9 && SAFE.on) {
      // (Only where it can wait: safe with it standing where it is till the others are through; refused where it must
      // go first, its waiting helps nobody (rowan-2: refused alone, the trains it would meet came on to it anyway).)
      const before = this.safeOrder(ways, members, -1, -1, k);
      if (before < 0) {
        const after = this.safeOrder(ways, members, k, to);
        if (after >= 0) {
          unsafeBy = after;
          to = -1;
          this.unsafeRefused++;
        }
      }
    }
    if (unsafeBy >= 0) headBy = unsafeBy;
    if (reservedBy >= 0) headBy = reservedBy;
    this.decisions++;
    this.decisionMs.push(performance.now() - t0);
    h.singleWait = singleBy >= 0 ? singleBy : headBy;
    const pt = this.perTrain.get(engine) ?? [0, 0];
    this.perTrain.set(engine, pt);
    pt[to < 0 ? 1 : 0]++;
    // (Who it waits for: the train in its move's way, or (its turn not yet) the one the best order lets go first.)
    const firstOther = r.order.find((m) => m.k !== 0);
    h.waitsOn = to >= 0 ? -1 : turnBy >= 0 ? turnBy : knotBy >= 0 ? knotBy : singleBy >= 0 ? singleBy : headBy >= 0 ? headBy : lockedBy >= 0 ? lockedBy : noseBy >= 0 ? noseBy : r.first[0] < 0 ? this.blocker(placed, k) : firstOther ? placed[members[firstOther.k]].key : -1;
    // (Its move as it waits (`TURNS2`): refused with a move free, the move; blocked, its way on to its next waiting place.)
    if (TURNS2.on) {
      h.come = to < 0 && singleBy >= 0 && singleRule === "come";
      if (to >= 0) h.want = undefined;
      else {
        h.waitWhy = r.first[0] < 0 || (lockedBy >= 0 && headBy < 0 && noseBy < 0) ? "blocked" : singleBy >= 0 && headBy < 0 && noseBy < 0 ? "single" : "other";
        const w = wayAt(ways[k], placed[k], ts[k]);
        const want = new Set<number>();
        let nodes: number[] = [];
        if (r.first[0] >= 0 && r.firstTo[0] >= 0) nodes = this.pathTo(w, r.firstTo[0]);
        else
          for (let i = w.at, n = 0; i >= 0 && n < 200; n++) {
            nodes.push(i);
            if (i !== w.at && w.wait[i]) break;
            i = w.succ[i][0] ?? -1;
          }
        for (const n of nodes) for (const p of w.pos[n]) want.add(p);
        h.wantLines = this.linesOf(w, nodes);
        // (The whole of each single line it runs onto: a train let stand anywhere on one faces it there, and the single-line
        // rule holds it back in turn (a ring's line, half the ring: cut back short of the move but still on it).)
        const seg = this.singleOf();
        const lines = new Set<number>();
        for (const p of want) {
          const x = seg.get(p);
          if (x !== undefined && x >= 0) lines.add(x);
        }
        if (lines.size > 0) for (const [p, x] of seg) if (lines.has(x)) want.add(p);
        for (const p of w.pos[w.at]) want.delete(p);
        h.want = want.size > 0 ? want : undefined;
      }
    }
    // (§16 Q9 (`Q9`): its way turns next in a dead end, a train standing at the far end of it: granted up to that one, the
    // sim's own guard holds it close behind (or nose to nose), and it turns there, that train its end of the line.)
    if (to < 0 && Q9.on) {
      const end = this.q9End(engine, ts[k]);
      if (end >= 0) {
        to = end;
        q9 = true;
        this.q9Grants++;
      }
    }
    // (Not handed over while a plan is worked out for its network (`plan-ahead.ts`).)
    if (to < 0 && !this.planAhead?.awaited(engine) && (this.handOff(engine) || this.handAside(engine, members.map((m) => placed[m].key)))) return;
    // (Why, for the reservation shadow (`policyHold`): the search's order with its move free and no other rule against it,
    // or a dead end one train at a time; anything else (its way taken, a single line, head on, nose to nose, locked
    // points) is checked against the core as a hold for want of track.)
    h.policy = undefined;
    if (to < 0 && turnBy < 0 && knotBy < 0 && headBy < 0 && lockedBy < 0 && noseBy < 0) {
      if (singleBy >= 0 && (singleRule === "dead" || singleRule === "tree")) h.policy = "dead-end";
      // (`COME_DEAD_END`: refused by `DEAD_COME` for a train in the very dead end this one turns in next: a dead end one
      // train at a time, as sections' `dead-end`.)
      else if (singleBy >= 0 && singleRule === "come" && COME_DEAD_END.on && this.turnsWhereBy(wayAt(ways[k], placed[k], ts[k]), singleBy, ts)) h.policy = "dead-end";
      else if (singleBy < 0 && r.first[0] >= 0 && r.first[0] < r.plain) h.policy = "order";
    }
    // (A loop's last road kept (`lastRoadBy`), as sections' `lastRoadFor` ("last-road"): the core keeps that rule too.)
    if (to < 0 && lastBy >= 0 && LAST_ROAD_POLICY.on) h.policy = "last-road";
    if (to < 0) {
      if (r.first[0] < 0) this.heldBlocked++;
      else this.heldOrder++;
      if (this.debug && this.notes.length < 400)
        this.notes.push(`${(this.host.sim.ticks / 120).toFixed(0)}s train ${engine} held ${r.first[0] < 0 ? "blocked" : "order"}: at ${ts[k].at} end ${h.end} first ${r.first[0]} plain ${r.plain}/${r.of} members ${members.length} wait-ahead ${branchesSummary(placed[k])} taken-by ${takenBy(placed, k, this.holdsBy)} why t${turnBy} s${singleBy}${singleRule} l${lockedBy} h${headBy} n${noseBy} k${knotBy} u${unsafeBy} r${reservedBy} firstTo ${r.firstTo[0]} order ${r.order.map((m) => placed[members[m.k]].key + "@" + m.to).join(",")}`);
      return;
    }
    h.passed = 0;
    h.q9 = q9;
    this.grants++;
    // (Grants cut back so this move could go (`clearsFirst`), still as they were when it was weighed.)
    for (const c of this.cuts) if (c.h.path === c.path) this.setHold(c.h, c.path[c.k], c.path.slice(0, c.k + 1));
    this.cuts.length = 0;
    // (Points it's committed to, running (`committedPoints`, by its hold as it is), as they're set: a grant through them by
    // another road comes too late to throw them (own-10 seed 2: granted out of points 39 by their other road with its front
    // a few mm short).)
    const committed = this.committedPoints(engine, h);
    // (Granted: its way (a detour's, if that's it) from where it stands to the move's waiting point.)
    const t = wayAt(ways[k], placed[k], ts[k]);
    // (Its way now a detour's, if that's what it's granted: moved along it from here on, its route the same.)
    if (t.pos !== h.t.pos) h.t = t;
    const path = this.pathTo(t, to);
    if (this.debug && this.notes.length < 400) this.notes.push(`${(this.host.sim.ticks / 120).toFixed(0)}s train ${engine} granted to ${to}: ${path.map((n) => t.pos[n][t.pos[n].length - 1]).join(",")}${ways !== placed ? " (detour)" : ""}`);
    if (path.length > 0) this.setHold(h, to, path, committed);
    else this.keepCommitted(h, committed);
    this.host.granted?.(engine);
  }

  /**
   * The points of `h`'s grant (as it is, before a new hold is set) that `engine`'s train, running, is committed to: under
   * its front, or the next after its front piece on the granted way, its front within `COMMIT_MM` of them (the router looks
   * again only every few ticks, too late to throw them). Each as granted (first pass only, on a way that comes back over the
   * same points). A new hold keeps them so (`setHold`'s `keep`), whatever its way says: else the way it was steered was gone
   * as it came onto them, and `wrongRoad` judged it by a way it couldn't take (own-10 seed 3: rebuilt as it left its stop,
   * its route on to the next, the new way out of points 39 by their other road; seed 2: granted so a few mm short).
   */
  private committedPoints(engine: number, h: Hold): Hold["points"] {
    const train = this.host.sim.findCar(engine)?.train;
    if (!train || train.speed <= 0 || h.points.length === 0) return [];
    const net = this.host.drive(train);
    if (net === 0) return [];
    const layout = this.host.layout;
    const c = capAt;
    Object.assign(c, net > 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1]);
    if (net < 0) flipCursor(layout, c);
    const piece = layout.getPiece(c.pieceId);
    if (!piece) return [];
    const q0 = h.points.find((q) => q.p === c.pieceId);
    if (q0) return [q0];
    const left = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom) - c.s;
    if (left > COMMIT_MM) return [];
    // (The next piece after its front piece along the granted way.)
    for (let k = 0; k + 1 < h.path.length; k++) {
      const a = h.t.pos[h.path[k]];
      if (a[a.length - 1] !== c.pieceId) continue;
      const b = h.t.pos[h.path[k + 1]];
      const q = h.points.find((x) => x.p === b[b.length - 1]);
      return q ? [q] : [];
    }
    return [];
  }

  /**
   * The points `engine`'s train, running, is committed to, by the road it takes over them, as the track has it: under its
   * front (the road its axle is on), or the next ahead of its front piece, its front within `COMMIT_MM` of them (as they
   * lie: the router looks again only every few ticks, too late to throw them). A line isn't taken back from sections while
   * one of its trains runs onto points so (`handBack`).
   */
  private committedHere(engine: number): Hold["points"] {
    const train = this.host.sim.findCar(engine)?.train;
    if (!train || train.speed <= 0) return [];
    const net = this.host.drive(train);
    if (net === 0) return [];
    const layout = this.host.layout;
    const c = capAt;
    Object.assign(c, net > 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1]);
    if (net < 0) flipCursor(layout, c);
    const piece = layout.getPiece(c.pieceId);
    if (!piece) return [];
    const def = getPieceDef(piece.type, piece.flipped);
    const path = def.paths[c.pathIndex];
    const ex = pathExitConnector(def, c.pathIndex, c.reversed);
    const en = ex === path.from ? path.to : path.from;
    if (ex < 0 || en === undefined || en === null) return [];
    if (waysFrom(layout, c.pieceId, en).length > 1) return [{ p: c.pieceId, en, ex, from: 0 }];
    if (pathLength(path.geom) - c.s > COMMIT_MM) return [];
    const nx = next(layout, c.pieceId, ex);
    if (!nx) return [];
    const ways = waysFrom(layout, nx.pieceId, nx.entry);
    if (ways.length < 2) return [];
    const w = ways.find((x) => x.option === pointsWayFrom(layout, nx.pieceId, nx.entry, ways.length));
    return w && w.exit >= 0 ? [{ p: nx.pieceId, en: nx.entry, ex: w.exit, from: 0 }] : [];
  }

  /** Each of `committed` (`committedPoints`, before a new hold was set) into `h.points` as it was granted. */
  private keepCommitted(h: Hold, committed: Hold["points"]): void {
    if (committed.length === 0) return;
    const ps = new Set(committed.map((q) => q.p));
    h.points = [...h.points.filter((q) => !ps.has(q.p)), ...committed.map((q) => ({ ...q, from: 0 }))];
    this.holdVer++;
  }

  /** The train in a held train's way: on its next move's track as it stands, where its hold ends, or on its way there. */
  private blocker(placed: DTrain[], k: number): number {
    const b = blockerOf(placed, k);
    if (b >= 0) return b;
    const mine = new Set<number>();
    const t = placed[k];
    for (let i = t.succ[t.at][0] ?? -1, n = 0; i >= 0 && n < 400; i = t.succ[i][0] ?? -1, n++) {
      for (const p of t.pos[i]) mine.add(p);
      if (t.wait[i]) break;
    }
    for (const p of t.pos[t.at]) mine.delete(p);
    for (const [key, o] of this.holdsBy) {
      if (key === t.key) continue;
      for (const n of o.path) for (const p of o.t.pos[n]) if (mine.has(p)) return key;
    }
    // (A train on the track of its way on as it really stands (not where its hold ends), a signal's block ahead
    // included (`branchesOf`'s pieces): named, not left "something's in the way" (the user's maps, 2026-11-26: held at
    // a signal for a train in its block, its card said nothing of whom).)
    if (NAME_BLOCKER.on) {
      const ahead = new Set<number>();
      for (const b of branchesOf(t, t.at)) for (const p of b.flat) ahead.add(p);
      for (const p of t.pos[t.at]) ahead.delete(p);
      const self = this.host.sim.findCar(t.key)?.train;
      for (const o of this.host.sim.trains()) {
        if (o === self || o.derailed) continue;
        if (o.bogies.some((bg) => ahead.has(bg.pieceId))) return (o.cars.find((c) => c.kind === "engine") ?? o.cars[0]).id;
      }
    }
    return -1;
  }

  /** How far (mm) the train's nose is from its hold's end, less `STAND_SHORT`; Infinity off its way (the next look sorts it). */
  private gapTo(train: Train, h: Hold): number {
    const net = this.host.drive(train);
    if (net === 0 || train.turnback >= 0) return Infinity;
    const layout = this.host.layout;
    const c = capAt;
    Object.assign(c, net > 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1]);
    if (net < 0) flipCursor(layout, c);
    const rem = h.rem.get(c.pieceId);
    const piece = layout.getPiece(c.pieceId);
    // (Its front off its hold's way: it stands till the next look places it again.)
    if (rem === undefined || !piece) {
      this.offWay++;
      if (this.debug && this.offNotes.length < 20 && this.host.sim.ticks % 120 === 0) this.offNotes.push(`${(this.host.sim.ticks / 120).toFixed(0)}s train ${h.t.key} front on ${c.pieceId}; rem has ${[...h.rem.keys()].join(",")}; at ${h.t.at} end ${h.end} pos[at] ${[...h.t.pos[h.t.at]].join("/")}`);
      return 0;
    }
    const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    const len = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom);
    // (`s` runs the cursor's own way: what's left of the piece is the rest of it.)
    let gap = len - c.s + rem;
    // (Not short of points ahead that don't lie for it yet: the router sets them as it comes, and standing short of
    // them (when `liesFor` saw every road: it saw one before, and never did this) cost wren ~60 stops a run and broke
    // it twice in three: unset grants overruled 221.)
    // (Held where it stands (no move granted), another train on the piece just beyond its front: it stops now, not at
    // its front piece's end against that one (own-01: turned at its line's end, it ran on nose to nose: netActed).)
    // (`STOP_IN`: only once it's in its place, every axle on its pieces: still running in, its tail back over the points
    // behind, it runs on to its front piece's end (ring fuzz seed 6: stopped as it came into a loop's road with its tail
    // on the points, the hand-run trains round the ring waited for it to clear them, and it for one of them).)
    // (…and always for a train run from a plan (`plan-ahead.ts`), which has it wholly in its place: stopped with its tail
    // on the points, the train the plan had go next waited for them, and it for that one (own-03, loaded mid-run).)
    const wholly = STOP_IN.on || h.sig === "plan";
    let inPlace = !wholly || train.bogies.every((b) => h.t.pos[h.end].includes(b.pieceId));
    if (wholly && inPlace) {
      // (…its tail car's end too, not still over the joint behind (its axle just onto its last piece).)
      const tb = net > 0 ? train.bogies[train.bogies.length - 1] : train.bogies[0];
      const tc = net > 0 ? train.cars[train.cars.length - 1] : train.cars[0];
      const tp = layout.getPiece(tb.pieceId);
      if (tp) {
        const tlen = pathLength(getPieceDef(tp.type, tp.flipped).paths[tb.pathIndex].geom);
        const into = net > 0 ? tb.s : tlen - tb.s;
        if (into < CAR_SPECS[tc.kind].bogieInset + STAND_SHORT) inPlace = false;
      }
    }
    if (h.end === h.t.at && OWNER.on && inPlace) {
      const ref = h.t.frontRef[h.end];
      const nx = ref >= 0 ? next(layout, pieceOfRef(ref), indexOfRef(ref)) : null;
      if (nx) for (const o of this.host.sim.trains()) if (o !== train && o.bogies.some((b) => b.pieceId === nx.pieceId)) return 0;
    }
    return gap - CAR_SPECS[lead.kind].bogieInset - STAND_SHORT;
  }

  /** Does it hold this train (a routed one with its lever on)? */
  holds(train: Train): boolean {
    const engine = train.cars.find((c) => c.kind === "engine");
    return !!engine && engine.lever !== 0 && this.holdsBy.has(engine.id);
  }

  /** Do these points lie for a run in by `en` and out by `ex`? */
  /**
   * The exits from end `en` of points `fp` that `engine`'s train's bogies on them run to (null: none of its bogies on
   * them that way). A bogie on a piece keeps to its path: a train on points leaves by that, not by how they lie (rowan-2:
   * in trailing through points lying the other way, turned at the line's end, out the way it came).
   */
  private exitsUnder(engine: number, fp: number, en: number): Set<number> | null {
    const train = this.host.sim.findCar(engine)?.train;
    const bp = this.host.layout.getPiece(fp);
    if (!train || !bp) return null;
    const paths = getPieceDef(bp.type, bp.flipped).paths;
    let out: Set<number> | null = null;
    for (const b of train.bogies) {
      if (b.pieceId !== fp) continue;
      const p = paths[b.pathIndex];
      if (!p) continue;
      const ex = p.from === en ? p.to : p.to === en ? p.from : undefined;
      if (ex === undefined || ex === null || ex < 0) continue;
      (out ??= new Set()).add(ex);
    }
    return out;
  }

  /**
   * `t` with the moves off the points its front stands on by a road its bogies aren't on taken out (`t` if none; null:
   * none left, its booked way can't be followed from there).
   */
  private pinnedFront(t: DTrain): DTrain | null {
    if (t.fixed) return t;
    const layout = this.host.layout;
    const front = (i: number) => t.pos[i][t.pos[i].length - 1];
    const fp = front(t.at);
    if (!isPoints(layout, fp)) return t;
    const en = t.frontEn[t.at];
    const ways = waysFrom(layout, fp, en, () => false);
    if (ways.length < 2) return t;
    const out = this.exitsUnder(t.key, fp, en);
    if (!out) return t;
    let succ: Int32Array[] | null = null;
    let kept = 0;
    const seen = new Set<number>([t.at]);
    const todo = [t.at];
    while (todo.length > 0) {
      const i = todo.pop()!;
      const ss = t.succ[i];
      let keep: number[] | null = null;
      for (let q = 0; q < ss.length; q++) {
        const s = ss[q];
        const sf = front(s);
        if (sf === fp) {
          if (!seen.has(s)) (seen.add(s), todo.push(s));
          continue;
        }
        const w = ways.find((x) => next(layout, fp, x.exit)?.pieceId === sf);
        if (w && !out.has(w.exit)) {
          keep ??= Array.from(ss.subarray(0, q));
          continue;
        }
        kept++;
        keep?.push(s);
      }
      if (keep) {
        succ ??= t.succ.slice();
        succ[i] = Int32Array.from(keep);
      }
    }
    if (succ && kept === 0) return null;
    return succ ? { ...t, succ } : t;
  }

  private liesFor(p: number, en: number, ex: number): boolean {
    // (Every road from that end, pinned or not: asked as pinned there'd be just the set one, and any exit would "lie".)
    const ways = waysFrom(this.host.layout, p, en, () => false);
    if (ways.length < 2) return true;
    const set = ways[pointsWayFrom(this.host.layout, p, en, ways.length)];
    return !!set && set.exit === ex;
  }

  /**
   * How far (mm) ahead of its nose a routed train's hold ends (Infinity: none: hand-run, parked, or not held): its
   * part of the one cap (`Sim.reach`, routing redesign §3.5).
   */
  reach(train: Train): number {
    const engine = train.cars.find((c) => c.kind === "engine");
    const h = engine ? this.holdsBy.get(engine.id) : undefined;
    if (!h || engine!.lever === 0) return Infinity;
    const room = this.gapTo(train, h);
    return room === Infinity ? room : room > 0 ? room + STAND_SHORT : 0;
  }

  /** The router's steer for a train granted a loop road or detour: aim at a piece on it till it's passed. */
  steerHint(engine: number): { follow: (pieceId: number, path: number) => boolean; aim: number } | undefined {
    const h = this.holdsBy.get(engine);
    // (Owning the points (§13.5 step 2): every grant over points steers, by the exits it grants, aimed at its end.)
    // (Kept while it stands at its hold's end too: a grant ending on its points is still how they lie for it, as the train
    // runs onto them (rowan-1 seed 3: wrongRoad, judged by the plan once the hint had gone).)
    if (OWNER.on && h && h.points.length > 0) {
      const end = h.t.pos[h.end];
      const layout = this.host.layout;
      const byPiece = new Map(h.points.map((q) => [q.p, q]));
      // (Its aim on a loop's other road or a detour till it's on it, as below; else its hold's end.)
      // (By its engine: its train id can be stale.)
      const train = h.aim >= 0 ? this.host.sim.findCar(engine)?.train : undefined;
      if (train && train.bogies.some((b) => b.pieceId === h.aim)) h.aim = -1;
      return {
        // (Else its stop: the router's walk ends at its aim, so an aim on the grant's own last points never set them; the
        // walk is cut to the grant all the same: `grantedWay`.)
        aim: h.aim >= 0 ? h.aim : this.stopAhead(engine, end[end.length - 1]),
        follow: (pieceId, path) => {
          const q = byPiece.get(pieceId);
          if (!q) return true;
          // (The road out by the exit granted, from the end it comes on by: on a slip, a path from another end isn't it.)
          return waysFrom(layout, pieceId, q.en).find((x) => x.path === path)?.exit === q.ex;
        },
      };
    }
    if (!h || h.aim < 0) return undefined;
    // (On it: from there it's steered as booked again. By its engine: its train id can be stale.)
    const train = this.host.sim.findCar(engine)?.train;
    if (!train || train.bogies.some((b) => b.pieceId === h.aim)) {
      h.aim = -1;
      return undefined;
    }
    return { follow: () => true, aim: h.aim };
  }

  /**
   * The pieces of the way granted to a train it holds (from where it stands to its hold's end), for the router: it
   * asks for no points beyond them (§13.5 step 2). Null: not held. Cached by the holds' version.
   */
  grantedWay(engine: number): { pieces: ReadonlySet<number>; exits: ReadonlyMap<number, number> } | null {
    const h = this.holdsBy.get(engine);
    if (!h) return null;
    // (Only what it stands on and its way on from its front: the hold is built where it stood when granted and isn't cut
    // as it runs, and the track it has left behind is free (fuzz seed 18: a hand-run train held by sections for good
    // for the routed train's grant through the points behind it, the routed train far off toward its line's end).)
    const train = this.host.sim.findCar(engine)?.train;
    const fp = train ? (this.host.drive(train) >= 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1]).pieceId : -1;
    const c = this.wayCache.get(engine);
    if (c && c.ver === this.holdVer && c.front === fp) return c.way;
    const pieces = new Set<number>();
    let from = 0;
    if (train)
      for (let q = 0; q < h.path.length; q++) {
        const ps = h.t.pos[h.path[q]];
        if (ps[ps.length - 1] === fp) {
          from = q;
          break;
        }
      }
    if (train && from > 0) for (const p of this.host.sim.piecesUnder(train.id)) pieces.add(p);
    else for (const p of h.t.pos[h.t.at]) pieces.add(p);
    for (let q = from; q < h.path.length; q++) for (const p of h.t.pos[h.path[q]]) pieces.add(p);
    // (How each points on it must lie: out by the exit its way takes.)
    const exits = new Map<number, number>();
    for (const q of h.points) exits.set(q.p, q.ex);
    const way = { pieces, exits };
    this.wayCache.set(engine, { ver: this.holdVer, front: fp, way });
    return way;
  }
  private readonly wayCache = new Map<number, { ver: number; front: number; way: { pieces: Set<number>; exits: Map<number, number> } }>();

  /**
   * The single lines (§2.2a): each piece of plain track (no points, a crossing or a deck: one road through it) and the
   * stretch of such pieces it's in, joined end to end; per layout revision.
   */
  private singleOf(): Map<number, number> {
    const layout = this.host.layout;
    if (this.singles && this.singlesRev === layout.revision) return this.singles;
    const seg = new Map<number, number>();
    let id = 0;
    const plain = (p: number) => {
      const piece = layout.getPiece(p);
      if (!piece) return false;
      const def = getPieceDef(piece.type, piece.flipped);
      return def.paths.length === 1 && def.connectors.length === 2 && !isPoints(layout, p);
    };
    for (const p of layout.pieceIds()) {
      if (seg.has(p) || !plain(p)) continue;
      const todo = [p];
      const run: number[] = [];
      seg.set(p, id);
      while (todo.length > 0 && run.length <= SINGLE_MAX) {
        const q = todo.pop()!;
        run.push(q);
        for (let c = 0; c < 2; c++) {
          const n = next(layout, q, c);
          if (n && !seg.has(n.pieceId) && plain(n.pieceId)) {
            seg.set(n.pieceId, id);
            todo.push(n.pieceId);
          }
        }
      }
      if (run.length > SINGLE_MAX) for (const q of run) seg.set(q, -1);
      id++;
    }
    this.singles = seg;
    this.singlesRev = layout.revision;
    return seg;
  }
  private singles: Map<number, number> | null = null;
  private singlesRev = -1;

  /** The end a run along a single line from piece `p` out by connector `ex` comes to: the last piece's exit (a ref); −1: a ring. */
  private singleEnd(seg: Map<number, number>, p: number, ex: number): number {
    const s = seg.get(p);
    let cur = p;
    let out = ex;
    for (let n = 0; n < SINGLE_MAX + 2; n++) {
      const nx = next(this.host.layout, cur, out);
      if (!nx || seg.get(nx.pieceId) !== s) return connectorRef(cur, out);
      cur = nx.pieceId;
      out = nx.entry === 0 ? 1 : 0;
    }
    return -1;
  }

  /** Does single line `s` run round to the same points at both its ends (`LOOP_LINE`)? Per layout revision. */
  private loopLine(seg: Map<number, number>, s: number): boolean {
    if (this.loopsRev !== this.host.layout.revision) {
      this.loops.clear();
      this.loopsRev = this.host.layout.revision;
    }
    const hit = this.loops.get(s);
    if (hit !== undefined) return hit;
    let p = -1;
    for (const [q, x] of seg)
      if (x === s) {
        p = q;
        break;
      }
    let out = false;
    if (p >= 0) {
      const a = this.singleEnd(seg, p, 0);
      const b = this.singleEnd(seg, p, 1);
      const na = a >= 0 ? next(this.host.layout, pieceOfRef(a), indexOfRef(a)) : null;
      const nb = b >= 0 ? next(this.host.layout, pieceOfRef(b), indexOfRef(b)) : null;
      out = !!na && !!nb && na.pieceId === nb.pieceId;
    }
    this.loops.set(s, out);
    return out;
  }
  private readonly loops = new Map<number, boolean>();
  private loopsRev = -1;

  /** Whether a single line's end (a ref, `singleEnd`) runs onto a buffer, or onto nothing. */
  private endsDead(ref: number): boolean {
    if (ref < 0) return false;
    const layout = this.host.layout;
    const n = next(layout, pieceOfRef(ref), indexOfRef(ref));
    const np = n ? layout.getPiece(n.pieceId) : undefined;
    return !n || !np || getPieceDef(np.type, np.flipped).connectors.length < 2;
  }

  /** Whether single line `s` is a dead end: one of its ends runs onto a buffer, or onto nothing; per layout revision. */
  private deadEnd(s: number): boolean {
    const layout = this.host.layout;
    if (this.deadRev !== layout.revision) {
      this.deads.clear();
      this.deadRev = layout.revision;
    }
    const hit = this.deads.get(s);
    if (hit !== undefined) return hit;
    const seg = this.singleOf();
    let out = false;
    for (const [p, id] of seg) {
      if (id !== s) continue;
      for (let c = 0; c < 2 && !out; c++) {
        const ref = this.singleEnd(seg, p, c);
        if (ref < 0) continue;
        const n = next(layout, pieceOfRef(ref), indexOfRef(ref));
        const np = n ? layout.getPiece(n.pieceId) : undefined;
        if (!n || !np || getPieceDef(np.type, np.flipped).connectors.length < 2) out = true;
      }
      break;
    }
    this.deads.set(s, out);
    return out;
  }
  private readonly deads = new Map<number, boolean>();
  private deadRev = -1;

  /**
   * The dead end (its single line) `t`'s way from node `from` next stops or turns in, before any other stop or turn
   * (−1: none). Cached per booked way and node.
   */
  private deadTarget(t: DTrain, from: number, turnOnly = false): number {
    let byAt = deadCache.get(t.pos);
    if (!byAt) deadCache.set(t.pos, (byAt = new Map()));
    const ck = from * 2 + (turnOnly ? 1 : 0);
    const hit = byAt.get(ck);
    if (hit !== undefined) return hit;
    const stops = t.arrivals.filter((a) => t.order[a] > t.order[from]);
    const stop = stops.length > 0 ? stops[0] : -1;
    let out = -1;
    for (let i = t.succ[from][0] ?? -1, n = 0; i >= 0 && n < 400; n++) {
      if (t.turned[i] || i === stop) {
        const s = this.singleOf().get(t.pos[i][t.pos[i].length - 1]);
        if (s !== undefined && s >= 0 && this.deadEnd(s) && (!turnOnly || i !== stop)) out = s;
        break;
      }
      i = t.succ[i][0] ?? -1;
    }
    byAt.set(ck, out);
    return out;
  }

  /**
   * A train in a dead end of its own whose way next turns in another dead end (no stop of its own there) isn't moved
   * out while another train is on that one, granted onto it, or heading there to stop or turn (−1: none; else that
   * train's engine): it waits where it is, out of everyone's way, not on the way in (own-08: the shuttle, let off its
   * stop on the branch toward the forest's buffer where it turns, as another went in there to its stop, stood in the
   * loop's last road). Of two waiting on each other, the one that asked first waits.
   */
  private deadEndBy(engine: number, t: DTrain, ts: readonly DTrain[]): number {
    if (!t.rest[t.at]) return -1;
    // (Only a train that turns there, with no stop of its own in it: one going to its stop there waits at the line
    // before as on any single line, and to hold it back at its last stop till the far end is clear runs a line with
    // passing loops one train at a time (own-01).)
    const s = this.deadTarget(t, t.at, true);
    if (s < 0) return -1;
    const seg = this.singleOf();
    // (In it already: it turns there and comes out.)
    if (t.pos[t.at].some((p) => seg.get(p) === s)) return -1;
    // (Only from a dead end of its own, out of everyone's way: one standing on a line elsewhere, at a stop or not, may
    // be in the way of the train coming out (own-01: the farm, on the line between two loops).)
    const inDead = t.pos[t.at].some((p) => {
      const q = seg.get(p);
      return q !== undefined && q >= 0 && this.deadEnd(q);
    });
    if (!inDead) return -1;
    const self = this.host.sim.findCar(engine)?.train;
    for (const o of this.host.sim.trains()) {
      if (o === self || o.derailed) continue;
      const key = (o.cars.find((c) => c.kind === "engine") ?? o.cars[0]).id;
      if (this.holdsBy.get(key)?.singleWait === engine) continue;
      if (o.bogies.some((b) => seg.get(b.pieceId) === s)) return key;
      const h = this.holdsBy.get(key);
      if (h && h.path.some((i) => h.t.pos[i].some((p) => seg.get(p) === s))) return key;
    }
    // (Heading for it, not yet on it: waited for `DEAD_PATIENCE_S` at most; that one may be stuck on this one in turn
    // (own-08: Through one in the far loop, waiting on a train that waits on the shuttle).)
    const st = this.holdsBy.get(engine)?.stood ?? -1;
    if (st >= 0 && this.host.sim.ticks - st >= DEAD_PATIENCE_S * 120) return -1;
    for (const o of ts) {
      if (o.key === engine || o.fixed) continue;
      if (this.holdsBy.get(o.key)?.singleWait === engine) continue;
      if (this.deadTarget(o, o.at) === s) return o.key;
    }
    return -1;
  }

  /**
   * Another train on a single line this move runs onto, or granted onto it, heading for its other end (−1: none). Its
   * engine. A train standing on it with no way on but towards this one counts as heading that way.
   */
  /** The single lines a move along `path` runs onto, and the end of each it heads for (line → end ref). */
  private linesOf(t: DTrain, path: readonly number[]): Map<number, number> {
    const seg = this.singleOf();
    const mine = new Map<number, number>();
    for (let q = 1; q < path.length; q++) {
      const i = path[q];
      const fp = t.pos[i][t.pos[i].length - 1];
      const s = seg.get(fp);
      if (s === undefined || s < 0 || mine.has(s)) continue;
      const ex = t.frontRef[i] >= 0 && pieceOfRef(t.frontRef[i]) === fp ? indexOfRef(t.frontRef[i]) : t.frontEn[i] === 0 ? 1 : 0;
      const end = this.singleEnd(seg, fp, ex);
      if (end >= 0) mine.set(s, end);
    }
    return mine;
  }

  /**
   * `DEAD_COME`: a routed train whose way runs on (no points) to a turn at a line end, and from there back over any piece
   * of this move's way (`way`) the other way before its next waiting place: its key (−1: none).
   */
  private comingBackBy(engine: number, t: DTrain, way: readonly number[], placed: readonly DTrain[], sigs: boolean): number {
    const mine = new Map<number, number>();
    for (const n of way) {
      const ps = t.pos[n];
      const fp = ps[ps.length - 1];
      if (!mine.has(fp)) mine.set(fp, t.frontEn[n]);
    }
    for (const p of t.pos[t.at]) mine.delete(p);
    if (mine.size === 0) return -1;
    // (With signals (`DEAD_COME_SIGNALS`): a move on past a signal into a plain block is the signal's to keep apart.)
    if (sigs) for (let q = 0; q < way.length - 1; q++) if (t.blockAfter[way[q]]) return -1;
    // (…nor a move up to a signal facing its way: it waits at the signal, the signals' to keep apart.)
    if (sigs && way.length > 0 && t.frontRef[way[way.length - 1]] >= 0 && this.host.layout.signalAt(t.frontRef[way[way.length - 1]])) return -1;
    const here = new Set(t.pos[t.at]);
    for (const o of placed) {
      if (o.key === engine || o.fixed) continue;
      // (Heading for a turn at a line end with no points before it.)
      let i = o.at;
      let n = 0;
      for (; i >= 0 && !o.turned[i] && n < 200; n++) {
        // (Behind this one on its way there (it'd have to pass it first): it follows, not comes back at it.)
        if (o.succ[i].length !== 1 || (i !== o.at && o.pos[i].some((p) => here.has(p) || mine.has(p)))) {
          i = -1;
          break;
        }
        i = o.succ[i][0];
      }
      if (i < 0 || !o.turned[i]) continue;
      // (With signals: a signal on its way to its turn holds it short of this move, the signals' to keep apart.)
      if (sigs) {
        let sig = false;
        for (let q = o.at; q >= 0 && q !== i; q = o.succ[q][0] ?? -1) if (o.frontRef[q] >= 0 && this.host.layout.signalAt(o.frontRef[q])) sig = true;
        if (sig) continue;
      }
      // (Back from there to its next waiting place: onto a piece of this move, entered by the other end. At a loop's
      // points (more than one way on) it meets this move only if every road does: it takes a free one (fuzz seed 21: held
      // short of a loop for the train turning at the line's end beyond, its way planned by the road this one took, the
      // other road free).)
      if (this.backMeets(o, o.succ[i][0] ?? -1, false, mine, 0, sigs)) return o.key;
    }
    if (HAND_OUT.on && !sigs)
      for (const o of placed) {
        if (o.key === engine || !o.fixed || (this.host.lineOf?.(o.key) ?? -1) >= 0) continue;
        if (this.handComesBack(o.key, mine, this.deadTarget(t, t.at))) return o.key;
      }
    return -1;
  }

  /**
   * `HAND_OUT`: hand-run train `key` stands on a dead end's single line, under way or turning at its buffer, and its way
   * back out, from the dead end's points on by the one way to the next facing points, runs over a piece of `mine` (piece →
   * the end this move enters it by) the other way; that dead end the one `into` (`deadTarget`) this move's train goes in to next.
   */
  private handComesBack(key: number, mine: ReadonlyMap<number, number>, into: number): boolean {
    const o = this.host.sim.findCar(key)?.train;
    if (!o || o.derailed || (o.speed === 0 && o.turnback < 0)) return false;
    const layout = this.host.layout;
    const seg = this.singleOf();
    let s = -1;
    for (const b of o.bogies) {
      const q = seg.get(b.pieceId);
      if (q !== undefined && q >= 0 && this.deadEnd(q)) {
        s = q;
        break;
      }
    }
    // (Only the dead end this one's way goes in to next: one bound elsewhere is off its way (to another dead end off the
    // same points, a stop right before them) before the hand-run one is back out.)
    if (s < 0 || s !== into) return false;
    // (The line's other end: its mouth.)
    let mouth = -1;
    const p0 = o.bogies.find((b) => seg.get(b.pieceId) === s)!.pieceId;
    for (let c = 0; c < 2 && mouth < 0; c++) {
      const ref = this.singleEnd(seg, p0, c);
      if (ref >= 0 && !this.endsDead(ref)) mouth = ref;
    }
    if (mouth < 0) return false;
    let nx = next(layout, pieceOfRef(mouth), indexOfRef(mouth));
    for (let n = 0; nx && n < SINGLE_MAX + 40; n++) {
      const ways = waysFrom(layout, nx.pieceId, nx.entry, () => false);
      if (ways.length !== 1 || ways[0].exit < 0) return false;
      const en = mine.get(nx.pieceId);
      if (en !== undefined && en !== nx.entry && !isPoints(layout, nx.pieceId)) return true;
      nx = next(layout, nx.pieceId, ways[0].exit);
    }
    return false;
  }

  /** `deadEndBy` for a move to node `to`, but for one that waits in a loop's road short of that dead end (`DEAD_LOOP`). */
  private deadBy(engine: number, tt: DTrain, ts: readonly DTrain[], to: number): number {
    const by = this.deadEndBy(engine, tt, ts);
    if (by >= 0 && DEAD_LOOP.on && tt.wait[to]) {
      const s2 = this.deadTarget(tt, tt.at, true);
      const seg = this.singleOf();
      if (s2 >= 0 && !this.pathTo(tt, to).some((n) => tt.pos[n].some((p) => seg.get(p) === s2))) return -1;
    }
    return by;
  }

  /**
   * For a move to node `to` refused by `deadBy` or `comingBackBy`: the first place on along its way (its booked way's next
   * nodes, to its turn at most) it may rest at, the way there free (no other train standing on it, nor granted over it)
   * and refused by none of the single-line rules (−1: none).
   */
  private onPast(engine: number, tt: DTrain, to: number, ts: readonly DTrain[], placed: readonly DTrain[], k: number, taken: ReadonlySet<number>): number {
    const busy = new Set(taken);
    placed.forEach((o, i) => {
      if (i !== k) for (const p of o.pos[o.at]) busy.add(p);
    });
    for (const p of tt.pos[tt.at]) busy.delete(p);
    const come = DEAD_COME.on && this.host.layout.signalCount === 0;
    let i = to;
    for (let n = 0; n < 200 && !tt.turned[i]; n++) {
      const j = tt.succ[i][0] ?? -1;
      if (j < 0) return -1;
      if (tt.pos[j].some((p) => busy.has(p))) return -1;
      i = j;
      if (!tt.rest[i]) continue;
      const way = this.pathTo(tt, i);
      if (way.length === 0) return -1;
      if (this.singleLineBy(engine, tt, way) >= 0 || (DEAD.on && this.deadBy(engine, tt, ts, i) >= 0)) continue;
      // (The train coming back is never granted over the track this one is granted through (it's taken), so only where
      // it stands at the end counts for it: the nodes on the way whose front is under it there.)
      if (come) {
        const under = new Set(tt.pos[i]);
        const stand = way.filter((m) => under.has(tt.pos[m][tt.pos[m].length - 1]));
        if (this.comingBackBy(engine, tt, stand, placed, false) >= 0) continue;
      }
      return i;
    }
    return -1;
  }

  /**
   * Walking in along single line `seg` from its end `end` (a ref, `singleEnd`): is train `o` met before any of `mine`
   * (it's between those pieces and that end)?
   */
  private aheadToEnd(seg: Map<number, number>, end: number, o: Train, mine: ArrayLike<number>): boolean {
    const own = new Set<number>(Array.from(mine));
    const theirs = new Set(o.bogies.map((b) => b.pieceId));
    const s = seg.get(pieceOfRef(end));
    let cur = pieceOfRef(end);
    let out = indexOfRef(end) === 0 ? 1 : 0;
    for (let n = 0; n < SINGLE_MAX + 2; n++) {
      if (own.has(cur)) return false;
      if (theirs.has(cur)) return true;
      const nx = next(this.host.layout, cur, out);
      if (!nx || seg.get(nx.pieceId) !== s) return false;
      cur = nx.pieceId;
      out = nx.entry === 0 ? 1 : 0;
    }
    return false;
  }

  /** `lastRoadBy` above: the train (its engine) a move to node `to` would take a loop's last road from, or −1. */
  private lastRoadBy(engine: number, tt: DTrain, to: number, placed: readonly DTrain[]): number {
    const train = this.host.sim.findCar(engine)?.train;
    if (!train) return -1;
    const topo = topologyOf(this.host.layout, trainLength(train));
    const ps = tt.pos[to];
    const sid = topo.slotOf.get(ps[ps.length - 1]);
    if (sid === undefined) return -1;
    const d = topo.slots[sid];
    if (d.kind !== "road" || d.loop < 0) return -1;
    const loop = topo.loops[d.loop];
    const outBy = this.loopEnd(tt, to, loop.a, loop.b);
    if (outBy < 0) return -1;
    const inLoop = (xs: ArrayLike<number>): boolean => {
      for (let i = 0; i < xs.length; i++) {
        const sl = topo.slotOf.get(xs[i]);
        if (xs[i] === loop.a || xs[i] === loop.b || (sl !== undefined && (loop.roads as readonly number[]).includes(sl))) return true;
      }
      return false;
    };
    // (Every other road: a train in it leaving by the same points.)
    for (const r of loop.roads) {
      if (r === sid) continue;
      const pieces = topo.slots[r].pieces;
      const x = placed.find((o) => o.key !== engine && o.pos[o.at].some((p) => pieces.has(p)));
      if (!x || x.fixed || this.loopEnd(x, x.at, loop.a, loop.b) !== outBy) return -1;
    }
    // (Outside the loop, coming at it by those points, near (`LAST_ROAD_NEAR` nodes along its way, as sections' `headsTo`
    // looks 12 pieces): one further off isn't coming yet. Not one waiting on this one: holding for it would be a ring of
    // waits.)
    for (const x of placed) {
      if (x.key === engine || x.fixed || inLoop(x.pos[x.at])) continue;
      const xh = this.holdsBy.get(x.key);
      // (In a dead end beyond those points (`LAST_ROAD_DEAD`), on its single line with no other points before them, its
      // way out through them (by its turn, if it has one to make first): it can only come out through this loop, standing
      // or not, waiting on this one or not. Not with points between (a spare siding there: it may pass in the dead end).)
      if (LAST_ROAD_DEAD.on && this.onDeadLine(x) && this.loopEnd(x, x.at, loop.a, loop.b, LAST_ROAD_NEAR, true) === outBy && !this.pointsBefore(x, outBy)) return x.key;
      if (xh?.waitsOn === engine) continue;
      // (Under way: moving, or granted on from where it stands. One standing with nothing granted (held for another, at a
      // stop) isn't coming yet: own-03 lost 15 stops of 86 holding trains out of its platforms' loop for one so.)
      const xt = this.host.sim.findCar(x.key)?.train;
      if (!xt || (xt.speed === 0 && (!xh || xh.end === xh.t.at))) continue;
      if (this.loopEnd(x, x.at, loop.a, loop.b, LAST_ROAD_NEAR) === outBy) return x.key;
    }
    return -1;
  }

  /**
   * `FREE_ROAD_WAIT`: for a move to node `to`, a waiting place in a loop's road on its booked way, while another routed
   * train's booked way comes at the loop by the points this one leaves by and runs on through that road, and the loop's
   * other road is one-way this one's way (the other train has no way through it but against a one-way signal): the last
   * place it may rest at in the other road, its way there free (no train standing on it, nor granted over it). −1: none.
   */
  private freeRoadFor(engine: number, tt: DTrain, to: number, ts: readonly DTrain[], taken: ReadonlySet<number>): number {
    if (to >= tt.main || this.host.layout.signalCount === 0) return -1;
    const train = this.host.sim.findCar(engine)?.train;
    if (!train) return -1;
    const bs = branchesOf(tt, tt.at);
    const mine = bs.find((b) => b.nodes.includes(to));
    if (!mine) return -1;
    const topo = topologyOf(this.host.layout, trainLength(train));
    const slotAt = (n: number) => topo.slotOf.get(tt.pos[n][tt.pos[n].length - 1]);
    const sid = slotAt(to);
    if (sid === undefined) return -1;
    const d = topo.slots[sid];
    if (d.kind !== "road" || d.loop < 0) return -1;
    const loop = topo.loops[d.loop];
    const outBy = this.loopEnd(tt, to, loop.a, loop.b);
    if (outBy < 0) return -1;
    // (Another train booked through this road toward it: coming at the loop by those points, its way on through the road.)
    let needs = false;
    for (const o of ts) {
      if (o.key === engine || o.fixed) continue;
      if (o.pos[o.at].some((p) => p === loop.a || p === loop.b || d.pieces.has(p))) continue;
      if (this.loopEnd(o, o.at, loop.a, loop.b) !== outBy) continue;
      for (let i = o.at, n = 0; i >= 0 && n < 200 && !needs; n++) {
        if (n > 0 && o.turned[i]) break;
        if (o.pos[i].some((p) => d.pieces.has(p))) needs = true;
        i = o.succ[i][0] ?? -1;
      }
      if (needs) break;
    }
    if (!needs) return -1;
    const standing = new Set<number>();
    for (const o of ts) if (o.key !== engine) for (const p of o.pos[o.at]) standing.add(p);
    const otherRoad = (n: number) => {
      const s2 = slotAt(n);
      return s2 !== undefined && s2 !== sid && topo.slots[s2].loop === d.loop && topo.slots[s2].kind === "road";
    };
    for (const b of bs) {
      if (b === mine) continue;
      let best = -1;
      let oneWay = false;
      for (let j = 0; j < b.nodes.length; j++) {
        let free = true;
        for (let q = b.off[j]; q < b.off[j + 1] && free; q++) if (taken.has(b.flat[q]) || standing.has(b.flat[q])) free = false;
        if (!free) break;
        const nd = b.nodes[j];
        if (!otherRoad(nd)) continue;
        if (tt.rest[nd]) best = nd;
        const fp = tt.pos[nd][tt.pos[nd].length - 1];
        if (againstOneWay(this.host.layout, fp, tt.frontEn[nd])) oneWay = true;
      }
      if (best >= 0 && oneWay) return best;
    }
    return -1;
  }

  /**
   * `DEAD_TREE`: a move along `way` from outside into a dead-end tree beyond a passing loop's points (`deadTrees`) while
   * another routed train (lever on or off) stands in it or is granted into it: that train's engine (−1: none).
   */
  private deadTreeBy(engine: number, tt: DTrain, way: readonly number[], ts: readonly DTrain[]): number {
    const train = this.host.sim.findCar(engine)?.train;
    if (!train || way.length < 2) return -1;
    const trees = this.deadTrees(topologyOf(this.host.layout, trainLength(train)));
    if (trees.length === 0) return -1;
    for (const tree of trees) {
      if (tt.pos[tt.at].some((p) => tree.parent.has(p))) continue;
      if (!way.some((n) => tt.pos[n].some((p) => tree.parent.has(p)))) continue;
      for (const o of ts) {
        // (Routed trains, lever on or off (one set going late, standing in it, comes out later): not hand-run ones.)
        if (o.key === engine || (o.fixed && (this.host.lineOf?.(o.key) ?? -1) < 0)) continue;
        if (!o.pos[o.at].some((p) => tree.parent.has(p))) continue;
        // (The tree's track from its root to that train: this one's way in, as far as it's booked, running only along it
        // up to that train (never off it into another branch first: a platform of its own, a spur), it would have to pass
        // it with nowhere to.)
        const there = new Set(o.pos[o.at]);
        const toIt = new Set<number>();
        for (const p of there) for (let q: number | undefined = p; q !== undefined && q >= 0 && !toIt.has(q); q = tree.parent.get(q)) toIt.add(q);
        let meets = true;
        for (let i = tt.at, n = 0; i >= 0 && n < 400; n++) {
          if (n > 0 && tt.turned[i]) break;
          const ps = tt.pos[i];
          if (ps.some((p) => there.has(p))) break;
          const fp = ps[ps.length - 1];
          if (tree.parent.has(fp) && !toIt.has(fp)) {
            meets = false;
            break;
          }
          i = tt.succ[i][0] ?? -1;
        }
        if (meets) return o.key;
      }
    }
    return -1;
  }

  /** `BOOKED_TREE`: train `t`'s (engine `key`'s) booked way ends in a dead-end tree (`deadTrees`), not where it starts. */
  private endsInTree(t: DTrain, key: number): boolean {
    if (t.fixed || t.main < 1) return false;
    const train = this.host.sim.findCar(key)?.train;
    if (!train) return false;
    const trees = this.deadTrees(topologyOf(this.host.layout, trainLength(train)));
    const ps = t.pos[t.main - 1];
    const fp = ps[ps.length - 1];
    return trees.some((tree) => tree.parent.has(fp));
  }

  /**
   * The dead-end trees of a layout (per topology): from each passing loop's points, the track beyond them away from the
   * loop, if it reaches no other loop, nor back to this one (no passing place in it: the loop is its only way out).
   */
  private deadTrees(topo: ReturnType<typeof topologyOf>): { parent: Map<number, number> }[] {
    const hit = this.treesOf.get(topo);
    if (hit) return hit;
    const layout = this.host.layout;
    const out: { parent: Map<number, number> }[] = [];
    const inLoop = new Set<number>();
    for (const l of topo.loops) {
      inLoop.add(l.a);
      inLoop.add(l.b);
      for (const r of l.roads) for (const p of topo.slots[r].pieces) inLoop.add(p);
    }
    for (const l of topo.loops)
      for (const end of [l.a, l.b]) {
        const piece = layout.getPiece(end);
        if (!piece) continue;
        const n = getPieceDef(piece.type, piece.flipped).connectors.length;
        for (let c = 0; c < n; c++) {
          const nx = next(layout, end, c);
          if (!nx || inLoop.has(nx.pieceId)) continue;
          const tree = new Map<number, number>([[nx.pieceId, -1]]);
          const todo = [nx.pieceId];
          let ok = true;
          while (todo.length > 0 && ok) {
            const q = todo.pop()!;
            const qp = layout.getPiece(q);
            if (!qp) continue;
            const m = getPieceDef(qp.type, qp.flipped).connectors.length;
            for (let d = 0; d < m && ok; d++) {
              const y = next(layout, q, d);
              if (!y || tree.has(y.pieceId)) continue;
              if (y.pieceId === end) continue;
              if (inLoop.has(y.pieceId) || tree.size > 3000) ok = false;
              else {
                tree.set(y.pieceId, q);
                todo.push(y.pieceId);
              }
            }
          }
          // (Not one with a spare siding in it (a buffer with no stop on its line): a train steps aside there to let
          // another by (sections' step-aside; the routing cases' line1+siding-spare, fuzz seed 22).)
          if (ok && !this.spareIn(tree)) out.push({ parent: tree });
        }
      }
    this.treesOf.set(topo, out);
    return out;
  }
  private readonly treesOf = new WeakMap<object, { parent: Map<number, number> }[]>();

  /** Has `tree` a spare dead end: a buffer whose single line, up to its points, has no depot on it? */
  private spareIn(tree: ReadonlyMap<number, number>): boolean {
    const layout = this.host.layout;
    for (const b of tree.keys()) {
      const bp = layout.getPiece(b);
      if (!bp || !bp.type.startsWith("buffer")) continue;
      let depot = false;
      const seen = new Set<number>([b]);
      const todo = [b];
      while (todo.length > 0 && !depot) {
        const q = todo.pop()!;
        const qp = layout.getPiece(q);
        if (!qp) continue;
        if (qp.type.startsWith("depot")) depot = true;
        const def = getPieceDef(qp.type, qp.flipped);
        if (q !== b && (def.connectors.length !== 2 || isPoints(layout, q))) continue;
        for (let c = 0; c < def.connectors.length; c++) {
          const y = next(layout, q, c);
          if (y && !seen.has(y.pieceId) && !isPoints(layout, y.pieceId)) {
            seen.add(y.pieceId);
            todo.push(y.pieceId);
          }
        }
      }
      if (!depot) return true;
    }
    return false;
  }

  /** `SINGLE_TIE`: this move's track and `oh`'s way to its next waiting place share no piece, and a passing loop's road is on `tt`'s way on. */
  private apartWithLoop(engine: number, tt: DTrain, way: readonly number[], oh: Hold): boolean {
    const theirs = new Set<number>();
    for (let i = oh.t.at, n = 0; i >= 0 && n < 200; n++) {
      for (const p of oh.t.pos[i]) theirs.add(p);
      if (i !== oh.t.at && oh.t.wait[i]) break;
      i = oh.t.succ[i][0] ?? -1;
    }
    if (way.some((n) => tt.pos[n].some((p) => theirs.has(p)))) return false;
    const train = this.host.sim.findCar(engine)?.train;
    if (!train) return false;
    const topo = topologyOf(this.host.layout, trainLength(train));
    if (topo.loops.length === 0) return false;
    for (let i = tt.at, n = 0; i >= 0 && n < 400; n++) {
      const sid = topo.slotOf.get(tt.pos[i][tt.pos[i].length - 1]);
      if (sid !== undefined && topo.slots[sid].kind === "road" && topo.slots[sid].loop >= 0) return true;
      i = tt.succ[i][0] ?? -1;
    }
    return false;
  }

  /** Is train `by` (among `ts`) on the single line of the dead end `tt`'s way next turns in (`deadTarget`)? */
  private turnsWhereBy(tt: DTrain, by: number, ts: readonly DTrain[]): boolean {
    const s = this.deadTarget(tt, tt.at, true);
    if (s < 0) return false;
    const o = ts.find((x) => x.key === by);
    if (!o) return false;
    const seg = this.singleOf();
    return o.pos[o.at].some((p) => seg.get(p) === s);
  }

  /** Does `x` stand on a dead end's single line (one end a buffer, or nothing)? */
  private onDeadLine(x: DTrain): boolean {
    const seg = this.singleOf();
    for (const p of x.pos[x.at]) {
      const q = seg.get(p);
      if (q !== undefined && q >= 0 && this.deadEnd(q)) return true;
    }
    return false;
  }

  /** Does `x`'s way from where it stands come to points other than `to` (a piece) before it? */
  private pointsBefore(x: DTrain, to: number): boolean {
    for (let i = x.at, n = 0; i >= 0 && n < 120; n++) {
      const f = x.pos[i][x.pos[i].length - 1];
      if (f === to) return false;
      if (isPoints(this.host.layout, f)) return true;
      i = x.succ[i][0] ?? -1;
    }
    return false;
  }

  /** The first of points `a` and `b` a train's way from node `from` comes to within `max` nodes, before it turns (`turns`: or after) (−1: neither). */
  private loopEnd(x: DTrain, from: number, a: number, b: number, max = 120, turns = false): number {
    for (let i = from, n = 0; i >= 0 && n < max; n++) {
      if (n > 0 && x.turned[i] && !turns) return -1;
      const f = x.pos[i][x.pos[i].length - 1];
      if (f === a || f === b) return f;
      i = x.succ[i][0] ?? -1;
    }
    return -1;
  }

  /**
   * `comingBackBy`'s walk from node `j` (`out`: past its dead end's points yet, `mouth` the first it ran over; `sigs`:
   * signals laid, `DEAD_COME_SIGNALS`): every way on meets `mine` the other way.
   */
  private backMeets(o: DTrain, j: number, out: boolean, mine: ReadonlyMap<number, number>, m: number, sigs = false, mouth = -1): boolean {
    for (; j >= 0 && m < 200; m++) {
      const ps = o.pos[j];
      // (With signals: a signal on its way back first holds it there, the signals' to keep apart.)
      if (sigs && o.frontRef[j] >= 0 && this.host.layout.signalAt(o.frontRef[j])) return false;
      const fp = ps[ps.length - 1];
      // (Entered by the other end: head on. Not on points, where two ends that differ may both be trailing legs, a merge
      // the same way (fuzz seed 21: out of the dead end it turned in onto the line the other came along behind it); a train
      // that meets this move head on meets it on the plain track by the points too.)
      const points = isPoints(this.host.layout, fp);
      const en = mine.get(fp);
      // (Turned again: into another dead end, where it turns too. Whether it may go in there with this one about is that
      // dead end's rule (one at a time, or close behind to turn: §16 Q9), not a meeting on the way back (fuzz seed 19:
      // three dead ends off one set of points, the far train held from the turning stub both needed).)
      if (o.turned[j]) return false;
      if (en !== undefined && en !== o.frontEn[j] && !points) return true;
      // (With signals, past the second points out of its dead end it meets nobody: the loop between is where it waits.)
      if (points && sigs && out && fp !== mouth) return false;
      if (points && mouth < 0) mouth = fp;
      if (points) out = true;
      // (Waiting places in the dead end itself (its stop there) don't count: out past its points first.)
      if (out && o.wait[j] && o.succ[j].length > 0 && !o.turned[j]) {
        // (A waiting place in a passing loop's road or a yard: it waits there; on, past it, is another decision.)
        if (o.pos[j].every((p) => !mine.has(p))) return false;
      }
      if (o.succ[j].length > 1) {
        for (let b = 0; b < o.succ[j].length; b++) if (!this.backMeets(o, o.succ[j][b], out, mine, m + 1, sigs, mouth)) return false;
        return true;
      }
      j = o.succ[j][0] ?? -1;
    }
    return false;
  }

  /** Is `key`'s train the only other on single line `s`, none other granted onto it (one train to turn behind: §16 Q9)? */
  private aloneOn(s: number, key: number, engine: number): boolean {
    const seg = this.singleOf();
    for (const o of this.host.sim.trains()) {
      const e = (o.cars.find((c) => c.kind === "engine") ?? o.cars[0]).id;
      if (e === key || e === engine || o.derailed) continue;
      if (o.bogies.some((b) => seg.get(b.pieceId) === s)) return false;
    }
    for (const [e, h] of this.holdsBy) {
      if (e === key || e === engine) continue;
      for (const n of h.path) if (h.t.pos[n].some((p) => seg.get(p) === s)) return false;
    }
    return true;
  }

  private singleLineBy(engine: number, t: DTrain, path: readonly number[]): number {
    const seg = this.singleOf();
    const layout = this.host.layout;
    const { sim } = this.host;
    // (The lines its move runs onto, and the end of each it heads for.)
    const mine = this.linesOf(t, path);
    if (mine.size === 0) return -1;
    const onWay = new Set<number>();
    // (Only for a train whose next stop comes before its next turn: going round to call there, not into the dead end
    // only to turn and come back past the other (branch 2×one opposed: in the branch to turn, it stood there for good).)
    let toStop = false;
    if (LOOP_LINE.on)
      for (let i = t.at, n = 0; i >= 0 && n < 400; n++) {
        if (t.arrivals[0] === i) {
          toStop = true;
          break;
        }
        if (t.turned[i]) break;
        i = t.succ[i][0] ?? -1;
      }
    // (…and only where one of its stops is on a dead end: a branch it goes to call at, not one to turn in (branch 2×one
    // opposed: its stops on the ring, the branch only for turning, let round it went in and stood there for good).)
    if (toStop) {
      const seg0 = this.singleOf();
      toStop = t.arrivals.some((a) => {
        const ps = t.pos[a];
        const x = ps ? seg0.get(ps[ps.length - 1]) : undefined;
        return x !== undefined && x >= 0 && this.deadEnd(x);
      });
    }
    if (LOOP_LINE.on && toStop) {
      for (const n of path) for (const p of t.pos[n]) onWay.add(p);
      for (const p of t.pos[t.at]) onWay.delete(p);
    }
    const self = sim.findCar(engine)?.train;
    for (const o of sim.trains()) {
      if (o === self || o.derailed) continue;
      const oe = o.cars.find((c) => c.kind === "engine");
      const key = (oe ?? o.cars[0]).id;
      // (On the line: heading for the end its front runs to (its way, or as it faces standing).)
      const net = this.host.drive(o);
      // (Its axles from its leading end back: the first on such a line says which end it heads for.)
      const n = o.bogies.length;
      for (let j = 0; j < n; j++) {
        const b = net >= 0 ? o.bogies[j] : o.bogies[n - 1 - j];
        const s = seg.get(b.pieceId);
        if (s === undefined || !mine.has(s)) continue;
        const bp = layout.getPiece(b.pieceId);
        if (!bp) break;
        const ex = pathExitConnector(getPieceDef(bp.type, bp.flipped), b.pathIndex, net >= 0 ? b.reversed : !b.reversed);
        const end = ex >= 0 ? this.singleEnd(seg, b.pieceId, ex) : -1;
        if (end !== mine.get(s)) {
          // (`LOOP_LINE`: a line both of whose ends run onto the same points (a balloon's loop, a ring off a wye): heading
          // for its other end, the other moves away round the loop, unless it's on this move's way (branch 2×one opposed
          // stops:far: two trains either side of the loop, each held for the other, both bound for the branch).)
          if (LOOP_LINE.on && toStop && this.loopLine(seg, s) && !o.bogies.some((b) => onWay.has(b.pieceId))) break;
          return key;
        }
        // (Heading for the same end, where the line ends (a buffer, or nothing): it turns there and comes back, toward
        // this one (`DEAD_BACK`; line1 3×one opposed sig:blocks3: granted by a loop's other road onto the line a train stood
        // at the forest's buffer at, to turn and come back; nose to nose for good).)
        // (Only one that will: routed (it turns at the line's end), or a hand-run one under way. A hand-run train standing
        // at the buffer may stand there for good (wye 2×mix same: the routed one waited for it on the wye's points).)
        // (Not where this one heads there only to turn too (no stop of its own in it, `Q9`): the one ahead turns at the
        // buffer and this one close behind it (§16 Q9), and this one leads out; they never meet (fuzz seed 149).)
        // (Only one ahead of it, between it and that end: one behind follows it in (fuzz seed 79: two trains on a line with
        // no points, both bound for the buffer end; the one in front held for the one behind).)
        if (DEAD_BACK.on && (this.holdsBy.has(key) || o.speed !== 0) && this.endsDead(end) && this.aheadToEnd(seg, end, o, t.pos[t.at]) && !((Q9.on || (Q9S.on && Q9S_IN.on)) && this.holdsBy.has(key) && !(HANDOFF.on && this.host.couldSwap?.(engine)) && this.deadTarget(t, t.at, true) === s && (!Q9_WAIT.on || this.aloneOn(s, key, engine)))) return key;
        break;
      }
      // (Granted onto it, heading the other way.)
      const h = this.holdsBy.get(key);
      if (!h) {
        // (`HAND_COME`: a hand-run train under way toward the line, its way on by the points as they lie: onto it within
        // a few pieces, heading for the end this move comes in by, it's coming at this one (fuzz seed 17: granted onto the
        // stretch between two points as a hand-run one ran onto its far points the other way; nose to nose for good).)
        if (HAND_COME.on && net !== 0 && (o.speed > 0 || o.turnback >= 0 || HAND_COME_STILL) && !o.bogies.some((b) => { const x = seg.get(b.pieceId); return x !== undefined && mine.has(x); })) {
          // (Its way on from a bogie, by the points as they lie: onto the line heading for its other end (`key`), onto it
          // the same way (`same`), or not met: at a line's end (`end`, it turns there and comes back) or none.)
          const walk = (lb: Cursor, fwd: boolean): "key" | "same" | "end" | "none" => {
            const lp = layout.getPiece(lb.pieceId);
            let at = lb.pieceId;
            let ex = lp ? pathExitConnector(getPieceDef(lp.type, lp.flipped), lb.pathIndex, fwd ? lb.reversed : !lb.reversed) : -1;
            for (let q = 0; q < HAND_COME_PIECES; q++) {
              if (ex < 0) return "end";
              const nx = next(layout, at, ex);
              if (!nx) return "end";
              const ways = waysFrom(layout, nx.pieceId, nx.entry);
              if (ways.length === 0) return "end";
              const w = ways.length > 1 ? ways.find((x) => x.option === pointsWayFrom(layout, nx.pieceId, nx.entry, ways.length)) : ways[0];
              if (!w) return "none";
              const x = seg.get(nx.pieceId);
              if (x !== undefined && mine.has(x)) return this.singleEnd(seg, nx.pieceId, w.exit) !== mine.get(x) ? "key" : "same";
              if (w.exit < 0) return "end";
              at = nx.pieceId;
              ex = w.exit;
            }
            return "none";
          };
          const ahead = walk(net > 0 ? o.bogies[0] : o.bogies[o.bogies.length - 1], net >= 0);
          if (ahead === "key") return key;
          // (Heading into a line's end: it turns there and comes back the other way, onto the line (fuzz seed 34).)
          if (ahead === "end" && walk(net > 0 ? o.bogies[o.bogies.length - 1] : o.bogies[0], net < 0) === "key") return key;
        }
        continue;
      }
      for (let q = 1; q < h.path.length; q++) {
        const i = h.path[q];
        const fp = h.t.pos[i][h.t.pos[i].length - 1];
        const s = seg.get(fp);
        if (s === undefined || !mine.has(s)) continue;
        const ex = h.t.frontRef[i] >= 0 && pieceOfRef(h.t.frontRef[i]) === fp ? indexOfRef(h.t.frontRef[i]) : h.t.frontEn[i] === 0 ? 1 : 0;
        if (this.singleEnd(seg, fp, ex) !== mine.get(s)) return key;
        break;
      }
    }
    return -1;
  }

  /**
   * `headBy` above: the train (its engine) this move would run head-on into, or −1. `t` from where it stands, moving to
   * node `to`. Each other train by its booked way from where it stands (`ts`), to its next stop or a turn.
   */
  private headOnAhead(engine: number, ts: readonly DTrain[], placed: readonly DTrain[], t: DTrain, to: number): number {
    this.cuts.length = 0;
    const wayOf = (x: DTrain, from: number, legs = 1): Map<number, number> => {
      // (Piece → the end its front comes onto it by, along its main way from `from`, to its next stop after or a turn.
      // Cached per booked way and node: a train's way is asked of in many decisions while it stands.)
      let byAt = aheadCache.get(x.pos);
      if (!byAt) aheadCache.set(x.pos, (byAt = new Map()));
      const ck = from * 4 + legs;
      const hit = byAt.get(ck);
      if (hit) return hit;
      const out = new Map<number, number>();
      byAt.set(ck, out);
      const stops = x.arrivals.filter((a) => x.order[a] > x.order[from]);
      let s = 0;
      let left = legs;
      for (let i = from, n = 0; i >= 0 && n < 400; n++) {
        const fp = x.pos[i][x.pos[i].length - 1];
        if (!out.has(fp)) out.set(fp, x.frontEn[i]);
        if (i === (s < stops.length ? stops[s] : x.main - 1) || (i !== from && x.turned[i])) {
          if (--left <= 0 || i === x.main - 1) break;
          if (s < stops.length && i === stops[s]) s++;
        }
        i = x.succ[i][0] ?? -1;
      }
      return out;
    };
    const myAhead = wayOf(t, to);
    const here = new Set(t.pos[t.at]);
    const path = this.pathTo(t, to);
    const fresh = new Map<number, number>();
    for (const i of path) {
      const fp = t.pos[i][t.pos[i].length - 1];
      if (!here.has(fp) && !fresh.has(fp)) fresh.set(fp, t.frontEn[i]);
    }
    if (fresh.size === 0) return -1;
    // (`HEAD_PASS`: where this one and every other train stands, but `ts[m]` and those going its way on it ahead of it
    // (they clear its road: fuzz seed 17): a road round them all. A train facing it on the other road of the loop
    // stays (line1+siding-spare 3×one same: both loop roads filled).)
    const standing = (m: number, oWay: ReadonlyMap<number, number>): Set<number> => {
      const out = new Set(here);
      for (let x = 0; x < ts.length; x++) {
        const tx = ts[x];
        if (x === m || tx.key === engine || tx.fixed) {
          if (x !== m && tx.key !== engine) for (const p of tx.pos[tx.at]) out.add(p);
          continue;
        }
        const own = new Set(tx.pos[tx.at]);
        let ahead = false;
        for (const [p, en] of wayOf(tx, tx.at)) if (!own.has(p) && oWay.get(p) === en) {
          ahead = true;
          break;
        }
        if (!ahead) for (const p of own) out.add(p);
      }
      return out;
    };
    for (let m = 0; m < ts.length; m++) {
      const o = ts[m];
      if (o.key === engine || o.fixed) continue;
      // (Its hold ending at its stop: its way on is the leg after it too, it goes on from there next (complex-1: Willow
      // granted into a single stretch toward a stop another was granted into, its next leg back through that stretch).)
      const oEnd = placed[m].at;
      const oWay = wayOf(o, o.at, NEXT_LEG.on && oEnd !== o.at && o.arrivals.includes(oEnd) ? 2 : 1);
      // (This one already on its way: not refused here. Unless the other has a road round where it stands (a passing
      // loop's other road: `HEAD_PASS`): they haven't met, and it waits there while the other passes.)
      if ([...here].some((p) => oWay.has(p)) && !(HEAD_PASS.on && (HEAD_PASS_ANY || this.inDeadEnd(o)) && this.wayRound(o, o.at, standing(m, oWay)))) continue;
      // (Onto its way, the other way over a piece: its front onto it by another end than ours.)
      let against = false;
      for (const [p, en] of fresh) {
        const oen = oWay.get(p);
        if (oen !== undefined && oen !== en) {
          against = true;
          break;
        }
      }
      if (!against) continue;
      // (And it stands on our way on, or its hold runs onto it, with no other road round it: a loop's other road
      // free, they pass there (own-07: refused onto the line into a loop as the other stood in the loop's main road).)
      // (`HEAD_BUSY`: one busy at its stop (loading, its dwell) stands where it is: its grant on from there isn't run yet,
      // and judged from its end it held this one off track it won't reach for a while (the dispatcher simple-maps report's
      // cause 2: a two-road yard, the train worked on its second road granted on round to the loop beyond, the other held
      // short of the yard all the while).)
      const busyO = HEAD_BUSY.on && (() => {
        const ot = this.host.sim.findCar(o.key)?.train;
        if (!ot || !this.host.busy(ot, o.key)) return false;
        // (Only standing wholly in a passing loop's road (a yard's second road too): there the other passes it.)
        const topo = topologyOf(this.host.layout, trainLength(ot));
        const sid = topo.slotOf.get(o.pos[o.at][0]);
        return sid !== undefined && topo.slots[sid].kind === "road" && topo.slots[sid].loop >= 0 && o.pos[o.at].every((p) => topo.slotOf.get(p) === sid);
      })();
      const stand = busyO ? o.pos[o.at] : placed[m].pos[placed[m].at];
      if ((o.pos[o.at].some((p) => myAhead.has(p)) || stand.some((p) => myAhead.has(p))) && !this.wayRound(t, to, new Set([...o.pos[o.at], ...stand]))) {
        // (Timed (§13.6, complex-1: Bluebell held 20 s at a time at the school for trains half the map away): it goes
        // if it clears where their ways cross before the other could come to it, and the other's grant doesn't reach
        // there yet; once it's on that stretch, the other's next decision finds it on its way and waits.)
        if (TIMED.on && this.clearsFirst(t, o, myAhead, fresh, oWay)) {
          this.timedGo++;
          continue;
        }
        if (this.debug && NEXT_LEG.on && oEnd !== o.at && o.arrivals.includes(oEnd)) {
          const one = wayOf(o, o.at, 1);
          let a1 = false;
          for (const [p, en] of fresh) if (one.has(p) && one.get(p) !== en) a1 = true;
          if (!a1 && this.nextLegNotes.length < 2000) {
            const seg = this.singleOf();
            this.nextLegNotes.push({ s: Math.round(this.host.sim.ticks / 120), k: engine, o: o.key, toStop: t.arrivals.includes(to) ? 1 : 0, toSingle: t.pos[to].some((p) => seg.has(p)) ? 1 : 0, oStandSingle: o.pos[o.at].some((p) => seg.has(p)) ? 1 : 0, oEndSingle: stand.some((p) => seg.has(p)) ? 1 : 0, oMoving: o.at !== oEnd ? 1 : 0, path: path.length, oStandOnMine: o.pos[o.at].some((p) => myAhead.has(p)) ? 1 : 0, oEndOnMine: stand.some((p) => myAhead.has(p)) ? 1 : 0 });
          }
        }
        return o.key;
      }
    }
    // (Admission two stops on: a move ending at its stop, and the leg after it, from there to its next stop or turn,
    // taken (stood on, or granted onto) by trains coming the other way along it with no road round them all: not
    // granted. Once in, it could only meet them there (own-08, own-10, complex-3: let into a stretch toward its stop,
    // the train it would meet on the leg after already on it, the two held each other for good).)
    if (ADMIT2.on && t.arrivals.includes(to)) {
      const union = new Set<number>();
      let first = -1;
      for (const o of ts) {
        if (o.key === engine || o.fixed) continue;
        const oh = this.holdsBy.get(o.key);
        const pieces = new Set<number>(o.pos[o.at]);
        if (oh && oh.t.pos === o.pos) for (const i of oh.path) for (const p of oh.t.pos[i]) pieces.add(p);
        if (![...pieces].some((p) => myAhead.has(p))) continue;
        const oWay = wayOf(o, o.at);
        let opp = false;
        for (const [p, en] of oWay) {
          const mine = myAhead.get(p);
          if (mine !== undefined && mine !== en) {
            opp = true;
            break;
          }
        }
        if (!opp) continue;
        for (const p of pieces) union.add(p);
        if (first < 0) first = o.key;
      }
      if (first >= 0 && !this.wayRound(t, to, union)) return first;
    }
    return -1;
  }

  /**
   * `headOnAhead`, timed: whether `t` clears every piece where its way and `o`'s cross the other way before `o` could
   * come to the first of them (`TIMED_RATIO` of its distance, less `TIMED_MARGIN_MM`), and `o`'s grant reaches none.
   */
  private clearsFirst(t: DTrain, o: DTrain, myAhead: ReadonlyMap<number, number>, fresh: ReadonlyMap<number, number>, oWay: ReadonlyMap<number, number>): boolean {
    const cross = new Set<number>();
    for (const m of [fresh, myAhead]) for (const [p, en] of m) {
      const oen = oWay.get(p);
      if (oen !== undefined && oen !== en) cross.add(p);
    }
    const why = (k: string) => { this.timedWhy.set(k, (this.timedWhy.get(k) ?? 0) + 1); return false; };
    if (cross.size === 0) return why("no-cross");
    const oh = this.holdsBy.get(o.key);
    let inAt = -1;
    if (oh && oh.t.pos === o.pos) inAt = oh.path.findIndex((i) => o.pos[i].some((p) => cross.has(p)));
    if (inAt >= 0 && !TIMED_CUT.on) return why("granted-in");
    for (const p of o.pos[o.at]) if (cross.has(p)) return why("stands-in");
    // (Along a way's main nodes from where it stands (mm, across turns): to the last crossing piece (ours), the first (theirs).)
    const walk = (x: DTrain, last: boolean): number => {
      let run = 0;
      let found = -1;
      for (let i = x.at, prev = x.at, n = 0; i >= 0 && n < 600; n++) {
        if (i !== prev) run += x.seg[i] === x.seg[prev] ? Math.abs(x.dist[i] - x.dist[prev]) : 0;
        if (cross.has(x.pos[i][x.pos[i].length - 1])) {
          found = run;
          if (!last) return run;
        } else if (last && found >= 0 && run - found > TIMED_GAP_MM) break;
        prev = i;
        i = x.succ[i][0] ?? -1;
      }
      return found;
    };
    const mine = walk(t, true);
    const theirs = walk(o, false);
    if (mine < 0 || theirs < 0) return why(mine < 0 ? "mine-none" : "theirs-none");
    if (mine + t.length + TIMED_MARGIN_MM < theirs * TIMED_RATIO) {
      if (inAt < 0) return true;
      // (Granted into the crossing but far from it: its grant cut back to its last rest short of it, one it can still
      // stop at, as a signal there would hold it; done only if this move is granted (`cuts`, in `decide`).)
      let k = inAt - 1;
      while (k > 0 && !o.rest[oh!.path[k]]) k--;
      const at = oh!.path[k];
      if (k <= 0 || o.seg[at] !== o.seg[o.at] || o.dist[at] - o.dist[o.at] < TIMED_STOP_MM) return why("granted-close");
      this.cuts.push({ h: oh!, path: oh!.path, k });
      return true;
    }
    return why(`far ${Math.round((mine + t.length) / 500) * 500} vs ${Math.round(theirs / 500) * 500}`);
  }

  /**
   * Whether `t`, from node `to`, has a way by any road (its booked way's or a loop's other) to its next stop or a turn
   * that runs over none of `avoid`'s pieces.
   */
  private wayRound(t: DTrain, to: number, avoid: ReadonlySet<number>): boolean {
    const stops = t.arrivals.filter((a) => t.order[a] > t.order[to]);
    const until = stops.length > 0 ? stops[0] : t.main - 1;
    const seen = new Set<number>([to]);
    const todo = [to];
    while (todo.length > 0 && seen.size < 800) {
      const i = todo.pop()!;
      if (i !== to && (i === until || t.turned[i] || (i < t.main && t.order[i] >= t.order[until]))) return true;
      for (const j of t.succ[i]) {
        if (seen.has(j) || t.pos[j].some((p) => avoid.has(p))) continue;
        seen.add(j);
        todo.push(j);
      }
    }
    return false;
  }

  /** One road through (no points, crossing or deck). */
  private plainPiece(p: number): boolean {
    const piece = this.host.layout.getPiece(p);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    return def.paths.length === 1 && def.connectors.length === 2;
  }

  /** §13.6.2: what a train holds: the pieces it stands on and those its hold grants it (piece → the end its front comes onto it by). */
  private heldOf(o: DTrain, ahead: number): { way: Map<number, number>; place: number } {
    const way = new Map<number, number>();
    const h = this.holdsBy.get(o.key);
    const nodes = h && h.t.pos === o.pos && h.path.length > 0 ? h.path : [o.at];
    for (const i of nodes) for (const p of o.pos[i]) if (!way.has(p)) way.set(p, o.frontEn[i]);
    let end = h && h.t.pos === o.pos ? h.end : o.at;
    // (And `ahead` pieces of its way on past that, short of its next passing place: it's on its way there.)
    if (this.placeOf(o, end) < 0)
      for (let i = o.succ[end][0] ?? -1, n = 0; i >= 0 && n < ahead; n++) {
        const fp = o.pos[i][o.pos[i].length - 1];
        if (!way.has(fp)) way.set(fp, o.frontEn[i]);
        end = i;
        if (this.placeOf(o, i) >= 0) break;
        i = o.succ[i][0] ?? -1;
      }
    return { way, place: this.placeOf(o, end) };
  }

  /** §13.6.2: the passing place (its road's group) node `i` of `t` stands wholly on, or −1. */
  private placeOf(t: DTrain, i: number): number {
    const { group } = passingOf(this.host.layout);
    const g = group.get(t.pos[i][0]);
    return g !== undefined && t.pos[i].every((p) => group.get(p) === g) ? g : -1;
  }

  /**
   * §13.6.2: the claim of `t` from node `from`: each piece of its booked way after the passing place it stands on (if
   * it does), to the first node it stands wholly on a passing place's road again (the piece → the end its front comes
   * onto it by; that place, −1: none within reach).
   */
  private claimOf(t: DTrain, from: number): { way: Map<number, number>; place: number } {
    const way = new Map<number, number>();
    const start = this.placeOf(t, from);
    let out = start < 0;
    for (let i = from, n = 0; i >= 0 && n < 600; n++) {
      const g = this.placeOf(t, i);
      if (!out && g !== start) out = true;
      if (out) {
        if (i !== from && g >= 0 && way.size > 0) return { way, place: g };
        for (const p of t.pos[i]) if (!way.has(p)) way.set(p, t.frontEn[i]);
      }
      i = t.succ[i][0] ?? -1;
    }
    return { way, place: -1 };
  }

  /**
   * §13.6.2: the train (its key) whose hold on a block a move of member `k` to node `to` out of the passing place it
   * stands on would meet, or that has the last road of the place it heads for; −1: none (or it isn't leaving one: in a
   * block already, refusing it helps nobody).
   */
  private reservedBy(engine: number, ts: readonly DTrain[], ways: readonly DTrain[], k: number, to: number): number {
    const t = ways[k];
    const start = this.placeOf(t, t.at);
    if (start < 0 || this.placeOf(t, to) === start) return -1;
    const mine = this.claimOf(t, t.at);
    // (No passing place within reach on: no block to book (rowan-2's network: a claim of 45 pieces met everyone).)
    if (mine.way.size === 0 || mine.place < 0) return -1;
    const { roads } = passingOf(this.host.layout);
    const roadUsed = new Set<number>();
    let heading = 0;
    let firstOnPlace = -1;
    for (const o of ts) {
      if (o.key === engine) continue;
      const here = o.pos[o.at];
      // (A road is used by a train waiting on it (held there): one running through leaves it (double track, own-05/06).)
      const oh0 = this.holdsBy.get(o.key);
      const waits = o.fixed || !oh0 || oh0.t.pos !== o.pos || oh0.end === o.at || this.placeOf(o, oh0.end) === mine.place;
      if (mine.place >= 0 && waits)
        roads[mine.place].forEach((r, ri) => {
          if (r.some((p) => here.includes(p))) {
            roadUsed.add(ri);
            if (firstOnPlace < 0) firstOnPlace = o.key;
          }
        });
      if (o.fixed) {
        // (A train that never moves: its pieces taken both ways.)
        if (here.some((p) => mine.way.has(p))) return o.key;
        continue;
      }
      // (Holding a block: in one, or granted out of its passing place into one.)
      const og = this.placeOf(o, o.at);
      if (og >= 0) {
        const oh = this.holdsBy.get(o.key);
        if (!oh || oh.t.pos !== o.pos || this.placeOf(o, oh.end) === og) continue;
      }
      // (Standing, held, waiting on this one: it isn't coming; this one goes first (own-05: the train leaving a line end
      // refused for one held short of it, waiting for it to leave).)
      const ohw = this.holdsBy.get(o.key);
      if (ohw && ohw.end === ohw.t.at && ohw.waitsOn === engine) continue;
      // (Head-on on plain track: crossing the same points the other way, one after the other, isn't meeting.)
      // (What it holds: where it stands and what it's granted, not its whole way on (own-11, the two-train map: a train
      // far off, its way on 20-30 pieces, held the asker back long before it came). First granted, first through.)
      const oc = HELD_ONLY.on ? this.heldOf(o, CLAIM_AHEAD) : this.claimOf(o, o.at);
      for (const [p, en] of oc.way) {
        const me = mine.way.get(p);
        if (me !== undefined && me !== en && !isPoints(this.host.layout, p) && this.plainPiece(p)) return o.key;
      }
      if (mine.place >= 0 && oc.place === mine.place && og !== mine.place && this.holdsBy.get(o.key)?.t.pos === o.pos && this.placeOf(o, this.holdsBy.get(o.key)!.end) === mine.place) heading++;
    }
    if (mine.place >= 0 && roadUsed.size + heading >= roads[mine.place].length) return firstOnPlace >= 0 ? firstOnPlace : -1;
    return -1;
  }

  /**
   * §13.6: whether there's an order in which each train of the stretch (`members` of `ways`, standing where `ways` has
   * them, member `k` moved to node `to` if `k` ≥ 0) reaches its stop after next: repeatedly, any train with a way there
   * by any road round the others still standing is taken off. −1: all were (safe); else a train (its key) left that
   * can't (the one to name). Hand-run, parked and other trains stand throughout.
   */
  private safeOrder(ways: readonly DTrain[], members: readonly number[], k: number, to: number, last = -1): number {
    // (Each train moves on a leg at a time, to its next stop (or a turn, or its booked way's end), when it has a way
    // there round the others where they stand; two legs and it's off the board (it runs on). Safe: all were.)
    const pos = ways.map((w, i) => (i === k ? to : w.at));
    // (The stops its move passes count as legs done: before and after the move, the same stops ahead are asked of.)
    const legs = ways.map((w, i) => (i === k && to >= 0 && to < w.main ? w.arrivals.filter((a) => w.order[a] > w.order[w.at] && w.order[a] <= w.order[to]).length : 0));
    if (k >= 0 && legs[k] >= 2) return -1;
    const left = members.filter((i) => !ways[i].fixed);
    const gone = new Set<number>();
    for (let round = 0, changed = true; changed && gone.size < left.length && round < 3 * left.length; round++) {
      changed = false;
      for (const i of left) {
        if (gone.has(i)) continue;
        // (`last`: it stays where it is till every other one is off the board.)
        if (i === last && left.some((j) => j !== i && !gone.has(j))) continue;
        // (In its way: trains standing on its next two legs whose own way runs over them the other way, and trains that
        // never move; one going its way moves on ahead of it.)
        const mine = way2(ways[i], pos[i]);
        const avoid = new Set<number>();
        for (let j = 0; j < ways.length; j++) {
          if (j === i || gone.has(j)) continue;
          const here = ways[j].pos[pos[j]];
          if (!here.some((p) => mine.has(p))) continue;
          let against = ways[j].fixed;
          if (!against) for (const [p, en] of way2(ways[j], pos[j])) if (mine.has(p) && mine.get(p) !== en) { against = true; break; }
          if (against) for (const p of here) avoid.add(p);
        }
        for (const p of ways[i].pos[pos[i]]) avoid.delete(p);
        const got = this.legTo(ways[i], pos[i], avoid);
        if (got < 0) {
          // (No leg on empty track either (its booked way ends, a close-up node): nothing known; not stuck.)
          if (avoid.size > 0 && this.legTo(ways[i], pos[i], new Set()) >= 0) continue;
          gone.add(i);
          changed = true;
          continue;
        }
        pos[i] = got;
        changed = true;
        if (++legs[i] >= 2 || got >= ways[i].main - 1) gone.add(i);
      }
    }
    for (const i of left) if (!gone.has(i)) return ways[i].key;
    return -1;
  }

  /**
   * Where `t` from node `from` gets to on its next leg (its next stop, a turn, or its booked way's end) by any road
   * over none of `avoid`'s pieces (the main node there), or −1.
   */
  private legTo(t: DTrain, from: number, avoid: ReadonlySet<number>): number {
    const stops = t.arrivals.filter((a) => t.order[a] > t.order[from]);
    const until = stops.length > 0 ? stops[0] : t.main - 1;
    if (from === until) return until;
    const seen = new Set<number>([from]);
    const todo = [from];
    while (todo.length > 0 && seen.size < 1200) {
      const i = todo.pop()!;
      if (i !== from && i < t.main && (i === until || t.order[i] >= t.order[until] || (t.turned[i] && t.order[i] > t.order[from]))) return i;
      for (const j of t.succ[i]) {
        if (seen.has(j) || t.pos[j].some((p) => avoid.has(p))) continue;
        seen.add(j);
        todo.push(j);
      }
    }
    return -1;
  }

  /** The train a held train waits for to clear a single line (its card), or −1. */
  /** Does `o` stand on a single line that's a dead end (coming out of it, or to turn there)? */
  private inDeadEnd(o: DTrain): boolean {
    const seg = this.singleOf();
    return o.pos[o.at].some((p) => {
      const s = seg.get(p);
      return s !== undefined && s >= 0 && this.deadEnd(s);
    });
  }

  /** `DETOUR_KNOT`: it and the train it waits on each stand held where they are, waiting on the other. */
  private knotted(engine: number, h: Hold): boolean {
    if (h.waitsOn < 0 || h.end !== h.t.at) return false;
    const o = this.holdsBy.get(h.waitsOn);
    return !!o && o.waitsOn === engine && o.stood >= 0 && o.end === o.t.at;
  }

  /** Does this train stand waiting in a closed ring of waits: each held where it stands, on the next, round to it? */
  private inRing(engine: number): boolean {
    let e = engine;
    for (let i = 0; i <= this.holdsBy.size; i++) {
      const h = this.holdsBy.get(e);
      if (!h || h.stood < 0 || h.waitsOn < 0 || h.end !== h.t.at) return false;
      e = h.waitsOn;
      if (e === engine) return true;
    }
    return false;
  }

  singleLineWait(engine: number): number {
    const h = this.holdsBy.get(engine);
    return h ? singleWaitOf(h) : -1;
  }

  /** The piece of the stop a routed train heads for (the one after, while it's at one), else `fallback`. */
  private stopAhead(engine: number, fallback: number): number {
    const r = this.host.route(engine);
    if (!r || r.stops.length === 0) return fallback;
    let i = r.at ? r.next + 1 : r.next;
    // (Its next stop under it already (come onto it, not yet "at" it): the one after; the router's walk ends at its aim.)
    const under = this.host.sim.findCar(engine)?.train.bogies;
    for (let n = 0; n < r.stops.length && under?.some((b) => b.pieceId === r.stops[i % r.stops.length]); n++) i++;
    return r.stops[i % r.stops.length];
  }

  /** Held where it stands (no move granted on): the router steers it nothing yet (its `awaitingGrant`). */
  awaiting(engine: number): boolean {
    const h = this.holdsBy.get(engine);
    return !!h && h.end === h.t.at;
  }

  /** The tick a train held where it stands has stood since (−1: none). */
  stoodFor(engine: number): number {
    const h = this.holdsBy.get(engine);
    return h && h.end === h.t.at ? h.stood : -1;
  }

  /** The train (its engine) a train held where it stands waits on (`waitsOnOf`); −1: none, or not held so. */
  waitsOnFor(engine: number): number {
    const h = this.holdsBy.get(engine);
    return h && h.end === h.t.at ? waitsOnOf(h) : -1;
  }

  /**
   * Held where it stands with no move on from there at all, whoever else is on the track (its way round its line has
   * none: a stop further on out of reach). Not waiting on a train: for its card, which named none ("something's in
   * the way", the user's 2026-11-26 map: Clover held at Sawmill 2).
   */
  noWayOn(engine: number): boolean {
    const h = this.holdsBy.get(engine);
    return !!h && noWayOf(h);
  }

  /** The train (its engine) a held train waits for, its move's way taken by it (stall detection's wait graph). */
  waitingOn(engine: number): { engine: number } | null {
    const h = this.holdsBy.get(engine);
    const by = h ? waitsOnOf(h) : -1;
    return by >= 0 ? { engine: by } : null;
  }

  /**
   * The signals, owned (routing redesign §3.6, `Sim.signalOwner`): green for a train it holds iff its hold runs on past
   * that joint; null for a train it doesn't hold (the block decides, as before).
   */
  clearFor(ref: number, trainId: number): boolean | null {
    const h = this.byTrainId(trainId);
    if (!h) return null;
    const refs = this.pathRefs(h);
    for (let k = 0; k < refs.length - 1; k++) if (refs[k] === ref) return true;
    return false;
  }

  /**
   * The joint each node of a hold's path is left by, toward the next node on it: at a branch (a loop's other road, a
   * detour) that's the road granted, not the node's own joint (which runs the booked way: own-07, a signal on the loop
   * road's exit shown red for the train granted onto it). The last node's own joint. Cached by the holds' version.
   */
  private pathRefs(h: Hold): readonly number[] {
    if (h.refsVer === this.holdVer && h.refs) return h.refs;
    const t = h.t;
    const layout = this.host.layout;
    const out = h.path.map((i, k) => {
      const own = t.frontRef[i];
      const nx = h.path[k + 1];
      if (nx === undefined || own < 0) return own;
      const fp = t.pos[i][t.pos[i].length - 1];
      const nf = t.pos[nx][t.pos[nx].length - 1];
      if (nf === fp) return own;
      const ownNext = next(layout, fp, indexOfRef(own));
      if (ownNext?.pieceId === nf) return own;
      for (const w of waysFrom(layout, fp, t.frontEn[i], () => false)) if (next(layout, fp, w.exit)?.pieceId === nf) return connectorRef(fp, w.exit);
      return own;
    });
    h.refs = out;
    h.refsVer = this.holdVer;
    return out;
  }

  /**
   * Is this train called on past the signal at `ref` (as sections' `callOnAt`: the user's yes, 2026-11-14)? Granted up
   * behind a train at a line's end, to turn behind it (`Hold.q9`), that one in the plain block beyond.
   */
  calledOn(ref: number, trainId: number): boolean {
    const { layout, sim } = this.host;
    if (layout.signalCount === 0) return false;
    const h = this.byTrainId(trainId);
    if (!h?.q9 || layout.signalAt(ref)?.held || !this.clearFor(ref, trainId)) return false;
    const block = plainBlock(layout, ref);
    if (!block) return false;
    // (The grant let none but the one ahead be there.)
    for (const t of sim.trains()) if (t.id !== trainId && t.bogies.some((b) => block.includes(b.pieceId))) return true;
    return false;
  }

  /** What a signal shows: green with a hold running past it, red with one ending at it; null: no hold there (as before). */
  aspect(ref: number): boolean | null {
    let red = false;
    for (const h of this.holdsBy.values()) {
      // (Called on behind a train at the line's end: past it at red, as its block isn't clear (`calledOn`).)
      if (h.q9 && this.calledOn(ref, h.trainId)) continue;
      const refs = this.pathRefs(h);
      // (From its front on: the joints its hold ran past before it got there are behind it now, and green for them it
      // showed a signal clear with the train in its block (signal-fuzz `greenOnTrain`: a hold isn't cut as it runs).)
      for (let k = this.frontIndex(h); k < refs.length - 1; k++) if (refs[k] === ref) return true;
      if (h.t.frontRef[h.end] === ref) red = true;
    }
    return red ? false : null;
  }

  /** The index on `h.path` of the node its train's front is on now (its first; 0: not found, or no train). */
  private frontIndex(h: Hold): number {
    const train = this.host.sim.getTrain(h.trainId);
    if (!train) return 0;
    const fp = (this.host.drive(train) >= 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1]).pieceId;
    for (let q = 0; q < h.path.length; q++) {
      const ps = h.t.pos[h.path[q]];
      if (ps[ps.length - 1] === fp) return q;
    }
    return 0;
  }

  /** Goes up whenever a hold changes (the sim works its signals out again then). */
  ownerVersion(): number {
    return this.holdVer;
  }
  private holdVer = 0;
  /** The one-way pieces as of the last look (routing redesign §3.3 rule 3). */
  private oneWay: Uint8Array | undefined;

  private byTrainId(trainId: number): Hold | undefined {
    for (const h of this.holdsBy.values()) if (h.trainId === trainId) return h;
    return undefined;
  }

  /** The train held at the signal at this joint (its hold ends there), or −1: signals read the holds (§R 3.6). */
  holdEndAt(ref: number): number {
    return this.gate.get(ref) ?? -1;
  }

  /**
   * The dispatcher as the sim's signal owner (`Sim.signalOwner`, routing redesign §3.6, §4.4): red for a train at its
   * hold's end; for a train handed to sections (`ASIDE_GATE`), sections' leave (fuzz seed 7 with signals: one held at
   * its stop beside a green signal while the other stepped aside); else green iff its hold runs past (`clearFor`,
   * `OWNER`), null for a train it doesn't hold.
   */
  signalOwner(owner: boolean): NonNullable<Sim["signalOwner"]> {
    return {
      clearFor: (ref, id) => {
        if (this.holdEndAt(ref) === id) return false;
        // (On a network sections run (`HAND_NET`): their word, for its hand-run trains too, as with the dispatcher off.)
        if (this.onHandNet(id)) return this.host.sectionsMayPass?.(ref, id) === false ? false : null;
        if (ASIDE_GATE && this.handedOff.size > 0 && this.host.sectionsMayPass && !this.host.sectionsMayPass(ref, id)) {
          for (const e of this.handedOff.keys()) if (this.host.sim.findCar(e)?.train.id === id) return false;
        }
        return owner ? this.clearFor(ref, id) : null;
      },
      aspect: (ref) => this.aspect(ref),
      callOn: (ref, id) => (this.onHandNet(id) ? !!this.host.sectionsCallOn?.(ref, id) : this.calledOn(ref, id)),
      version: () => (this.handedOff.size > 0 && ASIDE_GATE ? (this.host.sectionsPassVersion?.() ?? 0) * 7 + 1 : 0) + this.gateVer * 65536 + this.holdVer * 31,
    };
  }

  /** Is this train on a network sections run whole (`sectionsNets`)? */
  private onHandNet(trainId: number): boolean {
    const nets = HAND_NET.on ? this.planAhead?.hand : undefined;
    if (!this.host.leaves && (!nets || nets.size === 0)) return false;
    const engine = this.host.sim.getTrain(trainId)?.cars.find((c) => c.kind === "engine");
    return !!engine && (!!nets?.has(engine.id) || !!this.host.leaves?.(engine.id));
  }

  private refreshHoldEnds(): void {
    const { layout, sim } = this.host;
    const next = new Map<number, number>();
    if (layout.signalCount > 0)
      for (const h of this.holdsBy.values()) {
        const ref = h.t.frontRef[h.end];
        if (ref >= 0 && layout.signalAt(ref)) next.set(ref, h.trainId);
        // (Standing, held where it stands (not granted on), or granted but standing short a while (something else holds
        // it: its grant goes back soon): the signal it faces there shows red too.)
        if (h.end !== h.t.at && !(h.short >= 0 && sim.ticks - h.short >= GATE_SHORT_S * 120)) continue;
        const train = sim.getTrain(h.trainId);
        if (!train || train.speed !== 0) continue;
        const net = this.host.drive(train);
        if (net === 0) continue;
        const b = net > 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1];
        const piece = layout.getPiece(b.pieceId);
        if (!piece) continue;
        const exit = pathExitConnector(getPieceDef(piece.type, piece.flipped), b.pathIndex, net > 0 ? b.reversed : !b.reversed);
        if (exit < 0) continue;
        const at = connectorRef(b.pieceId, exit);
        if (layout.signalAt(at)) next.set(at, h.trainId);
      }
    let same = next.size === this.gate.size;
    if (same) for (const [k, v] of next) if (this.gate.get(k) !== v) same = false;
    if (!same) {
      this.gate = next;
      this.gateVer++;
    }
  }

}

/** Debug: where a train's next waiting points are, from where it stands. */
function branchesSummary(t: DTrain): string {
  const out: string[] = [];
  for (const x of t.succ[t.at]) {
    let i = x;
    let n = 0;
    while (!t.wait[i] && t.succ[i].length > 0 && n < 500) {
      i = t.succ[i][0];
      n++;
    }
    out.push(`${n + 1} nodes to ${i}${t.wait[i] ? "" : " (no wait)"}`);
  }
  return out.join("; ") || "none";
}

/** Debug: whose held track is on a train's next move. */
function takenBy(ts: DTrain[], k: number, holds: Map<number, Hold>): string {
  const mine = new Set<number>();
  const t = ts[k];
  for (let i = t.at + 1, n = 0; i < t.pos.length && n < 30; i = t.succ[i][0] ?? t.pos.length, n++) for (const p of t.pos[i]) mine.add(p);
  for (const p of t.pos[t.at]) mine.delete(p);
  const out: string[] = [];
  ts.forEach((o, j) => {
    if (j === k) return;
    const h = holds.get(o.key);
    for (const p of o.pos[o.at]) if (mine.has(p)) out.push(`${o.key} stands on ${p}`);
    if (h && h.t.pos === o.pos) for (const n of h.path) for (const p of o.pos[n]) if (mine.has(p)) out.push(`${o.key} holds ${p} (node ${n}, at ${o.at}, h.t.at ${h.t.at}, end ${h.end}, path ${h.path.join(",")})`);
  });
  return [...new Set(out)].slice(0, 4).join("; ") || "nobody";
}

/**
 * One-way pieces (routing redesign §3.3 rule 3): those every routed train's booked way runs over the same way (by the
 * end it comes onto them by), none of them under a train the dispatcher doesn't steer (hand-run, parked: who knows
 * which way it goes next).
 */
/** Does `t`'s way from where it stands (its first ways on) end in a node of another road with nowhere on (`DEAD_BRANCH`)? */
function deadBranch(t: DTrain): boolean {
  let end = -1;
  for (let i = t.at, n = 0; i >= 0 && n < 400; n++) {
    if (i < t.main) return false;
    if (t.succ[i].length === 0) {
      end = i;
      break;
    }
    i = t.succ[i][0];
  }
  if (end < 0) return false;
  // (Only where the booked way turns at a line's end just past where the road left it, and runs on after: the road cut off
  // by that turn. A road off near the end of the way as built (its last stop booked) just ends with it.)
  let from = end;
  for (let n = 0; from >= t.main && n < 400; n++) from = t.prev[from];
  if (from < 0) return false;
  for (let k = from + 1; k < Math.min(t.main - 1, from + 80); k++) if (t.turned[k]) return true;
  return false;
}

function oneWayOf(ts: readonly DTrain[]): Uint8Array {
  let max = 0;
  for (const t of ts) if (t.maxPiece > max) max = t.maxPiece;
  const seen = new Int32Array(max + 1).fill(-1);
  const two = new Uint8Array(max + 1);
  const mark = (p: number, en: number) => {
    if (seen[p] === -1) seen[p] = en;
    else if (seen[p] !== en) two[p] = 1;
  };
  for (const t of ts) {
    if (t.fixed) {
      for (const p of t.pos[t.at]) two[p] = 1;
      continue;
    }
    for (let i = t.at; i < t.main; i++) mark(t.pos[i][t.pos[i].length - 1], t.frontEn[i]);
  }
  const out = new Uint8Array(max + 1);
  for (let p = 0; p <= max; p++) out[p] = seen[p] !== -1 && !two[p] ? 1 : 0;
  return out;
}

/** The train (its engine) a held train waits for, standing, its move's way taken by it; −1: none (`waitingOn`). */
export function waitsOnOf(h: Hold): number {
  return h.waitsOn >= 0 && h.stood >= 0 ? h.waitsOn : -1;
}

/** Held where it stands for a train to clear the single line ahead (dispatcher spec §2.2a): that train; −1: not so. */
export function singleWaitOf(h: Hold): number {
  return h.end === h.t.at ? (h.singleWait ?? -1) : -1;
}

/** Held where it stands with no move on round its line at all (`noWayOn`). */
export function noWayOf(h: Hold): boolean {
  return h.waitsOn < 0 && h.end === h.t.at && (h.t.succ[h.t.at]?.length ?? 0) === 0;
}

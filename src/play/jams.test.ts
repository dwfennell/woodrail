import { describe, it } from "vitest";
import { loadBugMap } from "./bugmap";
import { runJams, type JamsHooks } from "./jams";
import { BEFORE_S, judge, judgeWithBackUp, oTrainsOf, verdictOf, type Judgement } from "../routing/dispatch-shadow";
import type { OTrain } from "../routing/oracle";
import { DispatchShadow } from "../routing/dispatch-stretch-shadow";
import { economyWorld } from "../game/dev-checks";
import { trainState } from "../game/engine-status";
import { buildTrain, DISPATCH_STATES, judgeStretch, search, snapOf, stretchOf, type Snap, type StretchJudgement } from "../routing/stretch";

/**
 * The jams bar's runs (src/play/jams.ts), one a reference map: `npm run jams` (scripts/jams.mjs) runs them sharded and
 * prints one `JAMS {json}` line each. Skipped unless JAMS=1. JAMS_MAPS: the maps (file names, comma separated, default
 * all); JAMS_SECONDS: how long (default 1800).
 */
const ENV: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
/** The dispatcher on: JAMS_DISPATCHER set to anything but "" or "0" ("0" once turned it on). */
const DISPATCHER = !!ENV.JAMS_DISPATCHER && ENV.JAMS_DISPATCHER !== "0";
/**
 * JAMS_SET: which maps. Unset, the reference maps (src/play/bugmaps/reference/); "simple", the simple maps
 * (src/play/bugmaps/simple/: small layouts of the kind most players build, and the play-through's early track:
 * src/play/own-maps/simple.ts).
 */
const SET = ENV.JAMS_SET === "simple" ? "simple" : "reference";
const MAPS = Object.fromEntries(
  Object.entries(
    (SET === "simple"
      ? import.meta.glob("./bugmaps/simple/*.txt", { query: "?raw", import: "default", eager: true })
      : import.meta.glob("./bugmaps/reference/*.txt", { query: "?raw", import: "default", eager: true })) as Record<string, string>,
  ).map(([k, v]) => [k.split("/").pop()!, v]),
);
const ONLY = ENV.JAMS_MAPS ? new Set(ENV.JAMS_MAPS.split(",")) : null;
const SECONDS = Number(ENV.JAMS_SECONDS ?? 1800);

/** A stand logged (JAMS_STANDS): over this long (s). */
const STAND_S = Number(ENV.JAMS_STAND_S ?? 20);
/** Busy where it stands by its own choice (dev-checks' `BUSY`): no stand. */
const STAND_BUSY: ReadonlySet<string> = new Set(["worked", "at-stop", "spacing", "turning-back", "lift", "lift-bridge", "too-heavy", "no-power", "rack", "stopped", "starting", "derailed"]);
interface StandRec {
  engine: number;
  name: string;
  at: number;
  seconds: number;
  kinds: Record<string, number>;
  piece: number;
  end: string;
  by: number;
  byName: string;
  byMoved: number;
  byMovingS: number;
  byKinds: Record<string, number>;
  /** The most seconds any other train moved during it. */
  anyMovingS: number;
}

/** Decision times (ms): p50, p98, max. */
const msOf = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => (s.length === 0 ? 0 : Number(s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(3)));
  return { n: s.length, p50: at(0.5), p98: at(0.98), max: s.length ? Number(s[s.length - 1].toFixed(3)) : 0 };
};

describe.skipIf(!ENV.JAMS)("the jams bar: the reference maps, each jam cleared as a player would", () => {
  // (JAMS_SEEDS: each map run that many times, seeds 1…n (`startsOf`: a seeded run's trains set going a few seconds
  // apart), a line each.)
  // (JAMS_RUNS: "map@seed,…", the runs themselves (scripts/jams.mjs shards them so).)
  const SEEDS = Math.max(1, Number(ENV.JAMS_SEEDS ?? 1));
  const runs: [string, number][] = ENV.JAMS_RUNS
    ? ENV.JAMS_RUNS.split(",").map((x) => [x.slice(0, x.lastIndexOf("@")), Number(x.slice(x.lastIndexOf("@") + 1))])
    : Object.keys(MAPS).flatMap((f) => Array.from({ length: SEEDS }, (_, i) => [f, i + 1] as [string, number]));
  for (const [file, seed] of runs) {
    const text = MAPS[file];
    if (text === undefined || (ONLY && !ONLY.has(file))) continue;
    it(SEEDS > 1 || ENV.JAMS_RUNS ? `${file} seed ${seed}` : file, async () => {
      const { world } = await loadBugMap(text);
      // (JAMS_DISPATCHER: the dispatcher acting (§8 step 2), in place of sections' holds.)
      // (Else off, though the map's save had it on (a user's beta game): the bar's main run is the dispatcher off.)
      // (JAMS_DISPATCHER=step: only where a train is stuck, the game's switch.)
      world.economy.useDispatcher(DISPATCHER && ENV.JAMS_DISPATCHER !== "step");
      if (ENV.JAMS_DISPATCHER === "step") world.economy.traffic.useStepIn(true);
      if (world.economy.dispatcher && ENV.JAMS_DEBUG) world.economy.dispatcher.debug = true;
      const t0 = performance.now();
      let hooksEnd: ((now: number) => void) | null = null;
      // (JAMS_SHADOW: the dispatcher's first report (routing/dispatch-shadow.ts): each jam judged now and as it stood
      // `BEFORE_S` before it began, from where every train stood each second.)
      const shadow: { at: number; engine: number; verdict: string; now: Judgement; before: Judgement | null; backUp?: { best: number; by: number; tried: number; ms: number } }[] = [];
      const hooks: JamsHooks = {};
      if (ENV.JAMS_SHADOW) {
        const kept = new Map<number, OTrain[]>();
        hooks.second = (now) => {
          kept.set(now, oTrainsOf(world.layout, world.sim, world.economy));
          kept.delete(now - BEFORE_S - 90);
        };
        hooks.jam = (now, engine, since) => {
          const trains = oTrainsOf(world.layout, world.sim, world.economy);
          const j = judge(world.layout, trains);
          const then = kept.get(since - BEFORE_S);
          const b = j.best >= j.trains || !then ? null : judge(world.layout, then);
          const verdict = verdictOf(j, b);
          // (Neither: does one back-up keep more going? Only where the search finished: a capped one says nothing.)
          const backUp = verdict === "layout" && !j.capped ? judgeWithBackUp(world.layout, trains, j) : undefined;
          shadow.push({ at: now, engine, verdict: backUp && backUp.best > j.best ? "backup" : verdict, now: j, before: b, ...(backUp ? { backUp } : {}) });
        };
      }
      // (JAMS_STRETCH: the per-stretch search's judgement of each jam (routing/stretch.ts): now, as it stood `BEFORE_S`
      // before it began, and with one back-up.)
      const stretch: { at: number; engine: number; verdict: string; now: StretchJudgement | null; before: StretchJudgement | null; decide?: { build: number; ms: number; states: number; capped: boolean; trains: number; value: number; of: number }; snaps?: Snap[] }[] = [];
      if (ENV.JAMS_STRETCH) {
        const kept = new Map<number, Snap[]>();
        const second = hooks.second;
        hooks.second = (now) => {
          second?.(now);
          kept.set(now, snapOf(world.layout, world.sim, world.economy));
          kept.delete(now - BEFORE_S - 90);
        };
        const jam = hooks.jam;
        hooks.jam = (now, engine, since) => {
          jam?.(now, engine, since);
          const snaps = snapOf(world.layout, world.sim, world.economy);
          // (A dispatcher's decision here: its trains built (the dispatcher keeps them, cached), then one search at its cap.)
          const t0 = performance.now();
          const trains = snaps.map((x) => buildTrain(world.layout, x, undefined, undefined, !!world.economy.dispatcher));
          const t1 = performance.now();
          const k = trains.findIndex((t) => t.key === engine);
          const d = k < 0 ? null : search(trains, stretchOf(trains, k), { cap: DISPATCH_STATES, backUps: true });
          const t2 = performance.now();
          const decide = d ? { build: t1 - t0, ms: t2 - t1, states: d.states, capped: d.capped, trains: stretchOf(trains, k).length, value: d.value, of: d.of } : undefined;
          const j = judgeStretch(world.layout, snaps, engine, undefined, undefined, undefined, undefined, !!world.economy.dispatcher);
          const then = kept.get(since - BEFORE_S);
          const all = (x: StretchJudgement | null) => !!x && x.value >= x.of;
          const b = !j || all(j) || !then ? null : judgeStretch(world.layout, then, engine, j.keys, undefined, undefined, undefined, !!world.economy.dispatcher);
          const verdict = !j ? "none" : all(j) ? (j.plain >= j.of ? "resolvable" : "detour") : all(b) ? "avoidable" : j.backUp && j.backUp.value > j.value ? "backup" : j.capped || b?.capped ? "unknown" : "layout";
          stretch.push({ at: now, engine, verdict, now: j, before: b, decide, ...(ENV.JAMS_STRETCH_DUMP ? { snaps } : {}) });
        };
      }
      // (JAMS_DISPATCH: the dispatcher's grant/hold model in shadow beside today's rules (dispatch-stretch-shadow.ts).)
      let dispatch: DispatchShadow | null = null;
      if (ENV.JAMS_DISPATCH) {
        const eco = world.economy;
        const live = economyWorld(eco);
        dispatch = new DispatchShadow({
          layout: world.layout,
          sim: world.sim,
          route: (e) => {
            const route = eco.routeOf(e);
            if (!route || route.stops.length === 0) return null;
            const stops = route.stops.map((x) => eco.depot(x.depotId)?.pieceId ?? -1);
            return stops.every((p) => p >= 0) ? { stops, next: route.next, at: !!route.at } : null;
          },
          busy: (t, e) => live.busy!(t, e),
          stuck: (e) => !!eco.stalls.stuckOf(e),
          why: (t, e) => {
            const found = eco.sim.findCar(e);
            const st = trainState(eco.sim, eco, t, found ? found.train.cars[found.index].lever : 0);
            return st.kind === "stuck" ? `stuck:${st.why}` : st.kind;
          },
          blockRule: () => !!eco.dispatcher,
        });
        const tick = hooks.tick;
        hooks.tick = () => {
          tick?.();
          dispatch!.tick();
        };
      }
      // (JAMS_STANDS: every routed train's stand over `STAND_S` (lever on, still, not busy by its own choice), with what
      // its card said (by the seconds), the train it named, and how far that train moved meanwhile: a proper wait has
      // the other train using the track; a needless one has it standing too, or none named.)
      const stands: StandRec[] = [];
      if (ENV.JAMS_STANDS) {
        const eco = world.economy;
        const sim = world.sim;
        type Open = { engine: number; name: string; at: number; seconds: number; kinds: Record<string, number>; piece: number; by: Map<number, number>; moved: Map<number, number>; movingS: Map<number, number>; byKinds: Record<string, number> };
        const open = new Map<number, Open>();
        const trainOfId = (id: number) => sim.findCar(id)?.train ?? sim.getTrain(id) ?? null;
        const close = (e: number, _now: number, how: string) => {
          const o = open.get(e)!;
          open.delete(e);
          if (o.seconds < STAND_S) return;
          let top = -1;
          let n = 0;
          for (const [b, k] of o.by) if (k > n) [top, n] = [b, k];
          stands.push({ engine: o.engine, name: o.name, at: o.at, seconds: o.seconds, kinds: o.kinds, piece: o.piece, end: how, by: top, byName: top >= 0 ? sim.nameOf(top) || String(top) : "", byMoved: top >= 0 ? Math.round(o.moved.get(top) ?? 0) : 0, byMovingS: top >= 0 ? (o.movingS.get(top) ?? 0) : 0, byKinds: o.byKinds, anyMovingS: Math.max(0, ...o.movingS.values()) });
        };
        const second = hooks.second;
        hooks.second = (now) => {
          second?.(now);
          const seen = new Set<number>();
          for (const t of sim.trains()) {
            const eng = t.cars.find((c) => c.kind === "engine");
            if (!eng || eng.lever === 0 || t.derailed || !eco.lineIdOf.has(eng.id)) continue;
            const st = trainState(sim, eco, t, eng.lever);
            const busy = STAND_BUSY.has(st.kind);
            if (t.speed !== 0 || busy) {
              if (open.has(eng.id)) close(eng.id, now, "moved");
              continue;
            }
            seen.add(eng.id);
            let o = open.get(eng.id);
            if (!o) {
              o = { engine: eng.id, name: sim.nameOf(eng.id) || String(eng.id), at: now, seconds: 0, kinds: {}, piece: t.bogies[0].pieceId, by: new Map(), moved: new Map(), movingS: new Map(), byKinds: {} };
              open.set(eng.id, o);
            }
            o.seconds++;
            const k = st.kind === "stuck" ? `stuck:${st.why}` : st.kind;
            o.kinds[k] = (o.kinds[k] ?? 0) + 1;
            const byId = (st as { by?: number }).by ?? sim.heldBy(t.id) ?? undefined;
            const bt = byId === undefined ? null : sim.findCar(byId)?.train ?? sim.getTrain(byId) ?? null;
            if (bt && bt.id !== t.id) {
              const be = bt.cars.find((c) => c.kind === "engine")?.id ?? bt.cars[0].id;
              o.by.set(be, (o.by.get(be) ?? 0) + 1);
              const bs = trainState(sim, eco, bt, bt.cars.find((c) => c.kind === "engine")?.lever ?? 0);
              const bk = bs.kind === "stuck" ? `stuck:${bs.why}` : bs.kind;
              o.byKinds[bk] = (o.byKinds[bk] ?? 0) + 1;
            }
            // (Every other train's motion this second, so the named one's is known once the stand closes.)
            for (const ot of sim.trains()) {
              if (ot.id === t.id) continue;
              const oe = ot.cars.find((c) => c.kind === "engine")?.id ?? ot.cars[0].id;
              if (ot.speed !== 0) {
                o.moved.set(oe, (o.moved.get(oe) ?? 0) + Math.abs(ot.speed));
                o.movingS.set(oe, (o.movingS.get(oe) ?? 0) + 1);
              }
            }
          }
          for (const e of [...open.keys()]) if (!seen.has(e)) close(e, now, trainOfId(e) ? "busy" : "cleared");
        };
        const jam = hooks.jam;
        hooks.jam = (now, engine, since) => {
          jam?.(now, engine, since);
          if (open.has(engine)) close(engine, now, "cleared");
        };
        hooksEnd = (now) => {
          for (const e of [...open.keys()]) close(e, now, "end");
        };
      }
      // (Always: the first goods unloaded at a depot (s; null: none), and what the cards of standing trains said. Each
      // second, each lever-on routed train standing still and not busy by its own choice (`STAND_BUSY`): its card's
      // kind, counted; "unexplained" where the card gives no reason to stand (Running, Starting, Slowing, or Held up
      // naming no train); "no train named" where it waits on another train's account but names none.)
      let firstDelivery: number | null = null;
      const cardKinds: Record<string, number> = {};
      let unexplained = 0;
      let unexplainedLongest = 0;
      let noTrainNamed = 0;
      const unexplainedRun = new Map<number, number>();
      const unexplainedAt = new Map<number, number>();
      const unexplainedLog: { at: number; name: string; kind: string; seconds: number }[] = [];
      {
        const eco = world.economy;
        const sim = world.sim;
        const second = hooks.second;
        hooks.second = (now) => {
          second?.(now);
          for (const ev of eco.drainEvents()) if (ev.kind === "unloaded" && firstDelivery === null) firstDelivery = now;
          const seen = new Set<number>();
          for (const t of sim.trains()) {
            const eng = t.cars.find((c) => c.kind === "engine");
            if (!eng || eng.lever === 0 || t.derailed || !eco.lineIdOf.has(eng.id) || t.speed !== 0) continue;
            const st = trainState(sim, eco, t, eng.lever);
            if (STAND_BUSY.has(st.kind) && st.kind !== "starting" && st.kind !== "stopped") continue;
            const k = st.kind === "stuck" ? `stuck:${st.why}` : st.kind;
            cardKinds[k] = (cardKinds[k] ?? 0) + 1;
            const by = (st as { by?: number }).by;
            const none = k === "running" || k === "starting" || k === "slowing" || (k === "held-up" && by === undefined);
            if (!none && by === undefined && (k === "line-wait" || k === "red-signal" || k === "stuck:parked")) noTrainNamed++;
            if (none) {
              seen.add(eng.id);
              const n = (unexplainedRun.get(eng.id) ?? 0) + 1;
              unexplainedRun.set(eng.id, n);
              // (Counted from its third second: a train pulling away reads Starting for a second or two.)
              if (n >= 3) unexplained++;
              unexplainedLongest = Math.max(unexplainedLongest, n);
              // (A stretch of 5 s or more logged, by when it began.)
              if (n === 5) {
                unexplainedAt.set(eng.id, unexplainedLog.length);
                unexplainedLog.push({ at: now - 4, name: sim.nameOf(eng.id) || String(eng.id), kind: k, seconds: 5 });
              } else if (n > 5) unexplainedLog[unexplainedAt.get(eng.id)!].seconds = n;
            }
          }
          for (const e of [...unexplainedRun.keys()]) if (!seen.has(e)) unexplainedRun.delete(e);
        };
      }
      const r = runJams(world, SECONDS, hooks, seed);
      hooksEnd?.(SECONDS);
      const line = { map: file, seed, jams: r.jams, arrivals: r.arrivals, byEngine: Object.fromEntries(Object.entries(r.byEngine).map(([e, n]) => [`${e} ${r.names[Number(e)]}`, n])), longestStand: r.longestStand, runningMean: Math.round(r.runningMean * 100) / 100, running: r.running, firstJam: r.firstJam, stuckBefore: r.stuckBefore, standstills: r.standstills, firstStandstill: r.firstStandstill, firstDelivery, cards: { kinds: cardKinds, unexplained, unexplainedLongest, noTrainNamed, unexplainedLog: unexplainedLog.slice(0, 20) }, firstBreak: r.firstBreak, seconds: r.seconds, ms: Math.round(performance.now() - t0), log: r.log, ...(ENV.JAMS_SHADOW ? { shadow } : {}), ...(ENV.JAMS_STANDS ? { stands } : {}), ...(ENV.JAMS_STRETCH ? { stretch } : {}), ...(dispatch ? { dispatch: dispatch.summary() } : {}), ...(world.economy.dispatcher ? { dispatcher: { decisions: world.economy.dispatcher.decisions, reserved: world.economy.dispatcher.reservedRefused, unsafeRefused: world.economy.dispatcher.unsafeRefused, grants: world.economy.dispatcher.grants, detours: world.economy.dispatcher.detours, timedGo: world.economy.dispatcher.timedGo, timedWhy: Object.fromEntries(world.economy.dispatcher.timedWhy), overruled: Object.fromEntries([...world.economy.dispatcher.overruled].map(([k, v]) => [k, Math.round(v)])), heldBlocked: world.economy.dispatcher.heldBlocked, ms: msOf(world.economy.dispatcher.decisionMs), heldOrder: world.economy.dispatcher.heldOrder, notes: world.economy.dispatcher.notes, nextLegNotes: world.economy.dispatcher.nextLegNotes, perTrain: Object.fromEntries(world.economy.dispatcher.perTrain), offWay: world.economy.dispatcher.offWay, givenBack: world.economy.dispatcher.givenBack, offNotes: world.economy.dispatcher.offNotes } } : {}) };
      (globalThis as { process?: { stdout: { write(s: string): void } } }).process?.stdout.write(`\nJAMS ${JSON.stringify(line)}\n`);
    }, 3_600_000);
  }
});

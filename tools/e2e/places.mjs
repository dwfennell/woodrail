// End-to-end the late game's town places, each built as a player builds it and each paying off (`npm run e2e:places
// [-- <out dir>]`), on a phone at 390×844 with touch (spec 2026-11-04-civic-leisure-design.md; review T10: e2e:civic
// covers the town hall and the park, nothing covered the rest). Every group starts from the prepared `late` map
// (tools/e2e/maps: every research learned, every town a City ★, 20 000 coins): the set-up, not what's tested.
//
// For each place: its town's card, Build tab, the place's Build button tapped (its coins paid, the card saying its goods
// come by train), its goods brought to the town's station by a train (wagons standing at the station's crane), it
// stands in the town, and its payoff, by the game's own rules from the spec:
//   smiles     Larkfield: the town hall, then the fire station, police station, park, sports field and swimming baths:
//              each a 😊 and the town needs fewer goods to grow, up to 4 (the fifth counts for nothing, the card says it's
//              full); the hospital makes room and counts (5), the clock tower too (6, the most). Riders getting off
//              there pay the baths' ×1.5. 0 frames idle, and after a reload every place and smile is kept.
//   visitors   Elderwick: riders getting off there pay a plain fare; the museum (×1.5), the theatre (×2), the football
//              stadium (×2.5) each raise it, by a train of riders. The museum and stadium, one per map, are "built" on
//              another town's card.
//   seasons    Thimble Cross's cinema (×2 in winter, ×1.5 in summer) and golf course (×2: it beats the cinema in
//              summer); Brambleton's beach (summer ×2, no visitors in winter); Nettlecombe's sailing club (summer ×2).
//              Each by a train of riders in January and in July.
//   bank-fair  Rookhurst's bank: the next plot of land a quarter cheaper (Add land's card), and a plot bought by taps at
//              that price. Fernhill's funfair: bread brought by train pays a quarter more, and riders ×1.5. Treats in
//              Fernhill (a flower clock, an engine statue), bought at the rising price, standing; a street party waits
//              for a City ★★.
//
// Shortcuts, named (set-up, never the thing tested; AGENTS.md "Testing"):
//   - The prepared `late` map (research learned, towns grown, coins), as e2e:grand's `projects`.
//   - A town's card opened by the debug handle (`openDepotCard`), as e2e:civic and e2e:grand: finding a town on the
//     map isn't tested here; its tabs and buttons are tapped.
//   - The trains: a short spur laid behind the station and a train put on it with its wagons loaded (goods) or its
//     coaches full (riders, from another town's station), as e2e:civic's `bringPlanks`. The delivery itself is the
//     game's: its sim and economy run the train in, the crane unloads, the riders get off and pay their fare. Ticked
//     here with the game paused (SwiftShader draws too few frames to run a train in real time).
//   - The calendar turned to January or July (`simSeconds`) for a seasonal place, not waited for.
//
// Usage: npm run e2e:places [-- <out dir>]   (default out: e2e-out/places)
import { boot } from "../../scripts/e2e/lib/boot.mjs";

// On lib/boot.mjs's defaults: the test clock, DPR 1 (the checks read the game's state and the card's text, not pixels),
// the clocks held still (an idle frame count).
const e2e = boot("places", { out: process.argv[2] });
const { check, suite } = e2e;

/** The late map's towns, by index (tools/e2e/maps/late.txt: eight towns, all City ★, none with a place yet). */
const T = { larkfield: 0, elderwick: 1, thimble: 2, brambleton: 3, nettlecombe: 4, applebury: 5, rookhurst: 6, fernhill: 7 };
/** A month's game seconds (src/game/calendar.ts `MONTH_S`), for the calendar turned to a month. */
const MONTH_S = 120;

/** Open the late map on a new phone page. */
async function late() {
  const p = await e2e.page();
  await e2e.openMap(p, "late");
  return p;
}

/** Town `i`: its id, name, station piece and station depot. */
const townOf = (p, i) =>
  p.evaluate((i) => {
    const w = window.woodrail;
    const t = w.world.landscape.towns[i];
    const station = w.world.stations.get(t.id);
    return { i, id: t.id, name: t.name, station, depot: w.world.economy.depotAtPiece(station).id };
  }, i);

/**
 * The station of the town farthest from `town`, by depot: riders from there pay the most (a fare is by the distance,
 * a coin a 800 mm, src/game/passengers.ts), so a visitors' factor shows in whole coins.
 */
const farthestFrom = (p, town) =>
  p.evaluate((id) => {
    const w = window.woodrail;
    const at = (t) => w.layout.getPiece(w.world.stations.get(t.id)).pose;
    const me = at(w.world.landscape.towns.find((t) => t.id === id));
    const far = w.world.landscape.towns.filter((t) => t.id !== id).sort((a, b) => Math.hypot(at(b).x - me.x, at(b).z - me.z) - Math.hypot(at(a).x - me.x, at(a).z - me.z))[0];
    return w.world.economy.depotAtPiece(w.world.stations.get(far.id)).id;
  }, town.id);

/** A plain fare from depot `from` to `town`'s station: no visitors (`fareFor` as to no town), a coach of the default look. */
const plainFare = (p, from, town) =>
  p.evaluate(
    async ({ from, to }) => {
      const { fareFor } = await import("/src/game/passengers.ts");
      const w = window.woodrail;
      const e = w.world.economy;
      return fareFor(w.world, e.depot(from), { ...e.depot(to), townId: -1 }, -1);
    },
    { from, to: town.depot },
  );

/** What a town has now: its places, smiles and cap, what it wants to grow (all goods summed), the place under way. */
const townNow = (p, town) =>
  p.evaluate(async (id) => {
    const { townPlaces, townSmiles, smileCap } = await import("/src/game/places.ts");
    const { statusOf } = await import("/src/game/town-life.ts");
    const w = window.woodrail;
    const t = w.world.landscape.towns.find((x) => x.id === id);
    const wants = statusOf(w.world, id).wants;
    return { places: [...townPlaces(t)].sort(), smiles: townSmiles(t), cap: smileCap(t), wants: Object.values(wants).reduce((a, b) => a + (b ?? 0), 0), plan: w.world.economy.placePlans.get(id)?.id ?? null, coins: w.progress().coins };
  }, town.id);

/** The town's card open on its Build tab (opened by the handle, the tab by a tap), its rows drawn. */
async function openCard(p, town) {
  await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
  for (let k = 0; k < 4; k++) {
    await e2e.until(p, () => document.querySelector('.town-card .town-tab[data-tab="build"]')?.getBoundingClientRect().width > 0, null, 20000);
    if (await p.evaluate(() => document.querySelector(".town-card")?.dataset.tab === "build")) break;
    await e2e.tap(p, '.town-tab[data-tab="build"]');
    await e2e.frames(p);
  }
  await e2e.until(p, () => !!document.querySelector('.town-card .places-sec[data-section="places"]'), null, 20000);
  await e2e.frames(p);
}

/** Close the cards (Escape, as a keyboard's player does; the card's own close otherwise). */
async function closeCards(p) {
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".town-card:not([hidden]) > .close")?.click());
  await e2e.frames(p);
}

/** The Places row's tiles on the open card: `id:state`. */
const tiles = (p, sec = "places") => p.evaluate((sec) => Object.fromEntries([...document.querySelectorAll(`.town-card .places-sec[data-section="${sec}"] .place-tile`)].map((t) => [t.dataset.place, [...t.classList].find((c) => c !== "place-tile")])), sec);
/** The Places row's line (the smiles' payoff, or "Build a town hall…"). */
const placesLine = (p) => p.evaluate(() => document.querySelector('.town-card .places-sec[data-section="places"] .places-sub')?.textContent ?? "");

/**
 * Run a train in to `town`'s station along a spur laid behind it, with the game paused and its sim and economy ticked
 * here: `cars` after the engine, `load(w, train)` filling them, till `done(w, train)` or 30 s of game time. The spur is
 * laid once a station. Returns what `after(w, train)` says, then the train is put back in the box.
 */
const RUN = `(async ({ station, cars, load, done, after }) => {
  const w = window.woodrail;
  const spurs = (window.__spurs ??= {});
  if (spurs[station] === undefined) {
    // (Out from whichever end of the station is clear: six straights in a line pointing at it, none near another
    // station. Laid behind the station always, a spur behind Elderwick's ran into Larkfield's.)
    const { connectorRef } = await import("/src/track/layout.ts");
    const ends = [0, 1].map((i) => w.layout.worldConnector(connectorRef(station, i), { x: 0, z: 0, heading: 0, y: 0, kind: "" }));
    const others = [...w.world.stations.values()].filter((id) => id !== station).map((id) => w.layout.getPiece(id).pose);
    let best = null;
    for (const [i, c] of ends.entries()) {
      if (w.layout.joinedConnector(connectorRef(station, i)) >= 0) continue;
      const o = ends[1 - i];
      const len = Math.hypot(c.x - o.x, c.z - o.z) || 1;
      const out = { x: (c.x - o.x) / len, z: (c.z - o.z) / len };
      const at = (k) => ({ x: c.x + out.x * 216 * k, z: c.z + out.z * 216 * k });
      const clear = Math.min(...others.flatMap((q) => [1, 2, 3, 4, 5, 6].map((k) => Math.hypot(at(k).x - q.x, at(k).z - q.z))));
      if (!best || clear > best.clear) best = { c, out, at, clear };
    }
    const heading = Math.atan2(-best.out.z, -best.out.x);
    const laid = [1, 2, 3, 4, 5, 6].map((k) => w.layout.addPiece("straight-216", { ...best.at(k), heading }));
    spurs[station] = laid[3];
    w.trackChanged();
  }
  const placed = w.sim.addTrain(["engine", ...cars], { pieceId: spurs[station], pathIndex: 0, reversed: false, s: 150 });
  if (placed.kind !== "placed") return { why: placed.kind };
  const train = w.sim.getTrain(placed.trainId);
  const ids = train.cars.map((x) => x.id);
  (0, eval)(load)(w, train);
  w.sim.setLever(train.cars[0].id, 1);
  w.paused = true;
  let k = 0;
  for (; k < 120 * 30 && !(0, eval)(done)(w, train); k++) {
    w.sim.tick();
    w.economy.tick();
  }
  const out = { ...(0, eval)(after)(w, train), ticks: k };
  w.paused = false;
  for (const id of new Set(ids.map((x) => w.sim.findCar(x)?.train.id))) if (id !== undefined) w.sim.removeTrain(id);
  w.invalidate();
  return out;
})`;

/**
 * Bring `bag` (goods by kind) to `town`'s station by train: wagons of the kind that carries each good (cargo.ts
 * `CARRIES`), 3 to a wagon, at most 3 wagons a train. Returns how many were brought (unloaded by the crane).
 */
async function bring(p, town, bag) {
  const { CARRIES } = { CARRIES: await p.evaluate(async () => (await import("/src/economy/cargo.ts")).CARRIES) };
  const wagonFor = (kind) => Object.keys(CARRIES).find((car) => CARRIES[car].includes(kind));
  const loads = [];
  for (const [kind, n] of Object.entries(bag)) for (let left = n; left > 0; left -= 3) loads.push({ car: wagonFor(kind), kind, n: Math.min(3, left) });
  let brought = 0;
  for (let i = 0; i < loads.length; i += 3) {
    const batch = loads.slice(i, i + 3);
    const r = await p.evaluate(
      async ({ RUN, station, batch }) =>
        (0, eval)(RUN)({
          station,
          cars: batch.map((b) => b.car),
          load: `(w, t) => { const b = ${JSON.stringify(batch)}; t.cars.slice(1).forEach((c, i) => w.economy.setCargo(c.id, b[i].kind, b[i].n)); }`,
          done: "(w, t) => t.cars.slice(1).every((c) => w.economy.cargoOf(c.id).count === 0)",
          after: `(w, t) => ({ brought: ${batch.reduce((a, b) => a + b.n, 0)} - t.cars.slice(1).reduce((a, c) => a + w.economy.cargoOf(c.id).count, 0) })`,
        }),
      { RUN, station: town.station, batch },
    );
    brought += r.brought ?? 0;
    if (r.why) console.log(`  (a train of ${batch.map((b) => b.car)} not placed: ${r.why})`);
  }
  return brought;
}

/**
 * A train of riders into `town`'s station: two coaches, full, who got on at depot `from` (another town's station), the
 * calendar at `month` (0 January) if given. Returns the riders who got off there and the fare each paid (the game's own
 * `onAlight`, src/game/passengers.ts: fare, visitors and all).
 */
async function ride(p, town, from, month) {
  if (month !== undefined)
    await p.evaluate(
      ({ month, MONTH_S }) => {
        const w = window.woodrail;
        const year = Math.floor(w.simSeconds / (12 * MONTH_S));
        w.simSeconds = (year + 1) * 12 * MONTH_S + month * MONTH_S + MONTH_S / 2;
      },
      { month, MONTH_S },
    );
  return p.evaluate(
    async ({ RUN, station, depot, from }) => {
      const w = window.woodrail;
      const was = w.economy.onAlight;
      const fares = [];
      w.economy.onAlight = (a, b, car) => {
        const fare = was(a, b, car);
        if (b.id === depot) fares.push(fare);
        return fare;
      };
      const coins0 = w.progress().coins;
      try {
        const r = await (0, eval)(RUN)({
          station,
          cars: ["passenger", "passenger"],
          load: `(w, t) => { window.__seated = 0; for (const c of t.cars.slice(1)) { const n = w.economy.seatsOf(c.id); w.economy.setRiders(c.id, n, ${from}); window.__seated += n; } }`,
          done: "(w, t) => t.cars.slice(1).every((c) => w.economy.ridersOf(c.id).count === 0)",
          after: "() => ({ seated: window.__seated })",
        });
        const { dateOf } = await import("/src/game/calendar.ts");
        return { ...r, off: fares.length, fares: [...new Set(fares)], each: fares[0] ?? 0, paid: w.progress().coins - coins0, month: dateOf(w.simSeconds).month };
      } finally {
        w.economy.onAlight = was;
      }
    },
    { RUN, station: town.station, depot: town.depot, from },
  );
}

/**
 * Build place `id` in `town` as a player does: its card's Build tab, the place's Build button (its coins paid, its
 * goods coming by train), then its goods brought by train till it stands. `label` prefixes the checks.
 */
async function build(p, town, id, label) {
  const place = await p.evaluate(async (id) => {
    const { placeOf } = await import("/src/game/places.ts");
    const pl = placeOf(id);
    return { coins: pl.coins, goods: pl.goods, name: pl.name };
  }, id);
  await openCard(p, town);
  const before = await townNow(p, town);
  const state = (await tiles(p))[id];
  const tapped = state === "build" && (await e2e.tap(p, `.town-card .place-btn[data-place="${id}"]`));
  await e2e.until(p, ({ town, id }) => window.woodrail.world.economy.placePlans.get(town)?.id === id || window.woodrail.world.landscape.towns.find((t) => t.id === town).buildings.some((b) => b.landmark === id), { town: town.id, id }, 20000);
  const under = await townNow(p, town);
  const started = under.plan === id;
  check(`${label}: ${place.name}'s Build tapped on ${town.name}'s card: under way, ${place.coins} coins paid`, tapped && started && under.coins === before.coins - place.coins, JSON.stringify({ state, tapped, plan: under.plan, coins: `${before.coins} → ${under.coins}` }));
  if (!started) return false;
  await e2e.frames(p);
  const plan = await p.evaluate(() => document.querySelector(".town-card .place-plan")?.textContent ?? "");
  check(`${label}: the card says its goods come by train`, plan.includes("goods coming by train"), plan);
  await closeCards(p);
  const want = Object.values(place.goods).reduce((a, b) => a + b, 0);
  const brought = await bring(p, town, place.goods);
  // (It goes up on the town's next update, in a frame the game draws.)
  const up = await e2e.until(p, ({ town, id }) => !window.woodrail.world.economy.placePlans.has(town) && window.woodrail.world.landscape.towns.find((t) => t.id === town).buildings.some((b) => b.landmark === id), { town: town.id, id }, 30000);
  const stands = await p.evaluate(
    ({ town, id }) => {
      const w = window.woodrail;
      const t = w.world.landscape.towns.find((x) => x.id === town);
      const b = t.buildings.find((x) => x.landmark === id);
      // (Its model: a prop dressing the town's building, src/game/town-life.ts `addPlace`.)
      return !!b && [...w.world.props.all()].some((q) => q.building === b.id);
    },
    { town: town.id, id },
  );
  check(`${label}: trains brought its ${want} goods and the ${place.name.toLowerCase()} stands in ${town.name}`, brought === want && up && stands, JSON.stringify({ brought, want, up, stands }));
  return up;
}

/** The visitors' factor of place `id` in `month` (the spec's table, src/game/places.ts). */
const factorOf = (p, id, month) =>
  p.evaluate(
    async ({ id, month }) => {
      const { placeOf, visitorsNow } = await import("/src/game/places.ts");
      return visitorsNow(placeOf(id).visitors, month);
    },
    { id, month },
  );

/** Check a ride's riders paid `factor` times `plain` each (whole coins, as the game rounds). */
function paysCheck(label, r, plain, factor) {
  const want = Math.round(plain * factor);
  return check(`${label}: ${r.off} riders got off and paid ${want} each (${plain} × ${factor})`, r.off > 0 && r.off === r.seated && r.fares.length === 1 && r.each === want && r.paid === want * r.off, JSON.stringify(r));
}

// ---- smiles: Larkfield's town life -----------------------------------------------------------------------------------
suite.add("smiles", async () => {
  const p = await late();
  const lark = await townOf(p, T.larkfield);
  await openCard(p, lark);
  const first = await tiles(p);
  check("smiles: a City ★ with no places: only the town hall to build", JSON.stringify(first) === JSON.stringify({ "town-hall": "build" }), JSON.stringify(first));
  check("smiles: its line says a town hall comes first", (await placesLine(p)).includes("town hall"), await placesLine(p));
  await closeCards(p);
  await build(p, lark, "town-hall", "smiles");
  await openCard(p, lark);
  const offered = await tiles(p);
  const SMILERS = ["fire-station", "police", "park", "sports-field", "swimming"];
  check("smiles: with the hall up, the card offers every place", [...SMILERS, "hospital", "clock-tower", "bank", "museum", "theatre", "stadium", "golf"].every((id) => offered[id] === "build"), JSON.stringify(offered));
  await closeCards(p);
  await e2e.shot(p, "smiles-1-hall");
  let last = await townNow(p, lark);
  for (const [i, id] of SMILERS.entries()) {
    if (!(await build(p, lark, id, "smiles"))) continue;
    const now = await townNow(p, lark);
    if (i < 4) check(`smiles: ${id}: ${i + 1} 😊, and Larkfield needs fewer goods to grow (the payoff)`, now.smiles === i + 1 && now.wants < last.wants, JSON.stringify({ smiles: now.smiles, wants: `${last.wants} → ${now.wants}` }));
    else check(`smiles: ${id}: a fifth 😊 place counts for nothing over the cap of 4`, now.smiles === 4 && now.cap === 4 && now.wants === last.wants, JSON.stringify({ smiles: now.smiles, cap: now.cap, wants: `${last.wants} → ${now.wants}` }));
    last = now;
  }
  await openCard(p, lark);
  check("smiles: the card says it's full, and what makes room", (await placesLine(p)).includes("Full: a hospital or clock tower makes room"), await placesLine(p));
  await closeCards(p);
  await build(p, lark, "hospital", "smiles");
  let now = await townNow(p, lark);
  check("smiles: the hospital makes room: 5 😊 of 5, and fewer goods again", now.smiles === 5 && now.cap === 5 && now.wants < last.wants, JSON.stringify({ smiles: now.smiles, cap: now.cap, wants: `${last.wants} → ${now.wants}` }));
  last = now;
  await build(p, lark, "clock-tower", "smiles");
  now = await townNow(p, lark);
  check("smiles: the clock tower too: 6 😊 of 6, fewer goods again", now.smiles === 6 && now.cap === 6 && now.wants < last.wants, JSON.stringify({ smiles: now.smiles, cap: now.cap, wants: `${last.wants} → ${now.wants}` }));
  await openCard(p, lark);
  const line = await placesLine(p);
  check("smiles: the card says 30% fewer goods, the most a town can have", line.includes("30% fewer") && line.includes("The most a town can have"), line);
  await e2e.shot(p, "smiles-2-card");
  await closeCards(p);
  // Visitors: the swimming baths' ×1.5 all year (the sports field's is spring and autumn's, and no more).
  const from = await farthestFrom(p, lark);
  const r = await ride(p, lark, from, 0);
  paysCheck("smiles: riders from afar getting off at Larkfield pay the baths' visitors' fare", r, await plainFare(p, from, lark), 1.5);
  // 0 frames idle, then a reload: all kept.
  await e2e.idleCheck(p, "smiles: 0 frames drawn idle with the places standing");
  const kept = await townNow(p, lark);
  await e2e.reload(p);
  const back = await townNow(p, lark);
  check("smiles: after a reload: every place and all 6 😊 kept", JSON.stringify(back.places) === JSON.stringify(kept.places) && back.smiles === 6 && kept.places.length === 8, JSON.stringify({ kept: kept.places, back: back.places, smiles: back.smiles }));
  await e2e.close(p);
});

// ---- visitors: Elderwick's museum, theatre and stadium ---------------------------------------------------------------
suite.add("visitors", async () => {
  const p = await late();
  const lark = await townOf(p, T.larkfield);
  const elder = await townOf(p, T.elderwick);
  await build(p, elder, "town-hall", "visitors");
  // A plain fare first: riders from afar, no visitor place in Elderwick.
  const from = await farthestFrom(p, elder);
  const base = await ride(p, elder, from);
  check("visitors: riders from afar get off at Elderwick and pay a plain fare", base.off > 0 && base.off === base.seated && base.fares.length === 1 && base.each === (await plainFare(p, from, elder)) && base.paid === base.each * base.off, JSON.stringify(base));
  const plain = base.each;
  for (const [id, factor] of [
    ["museum", 1.5],
    ["theatre", 2],
    ["stadium", 2.5],
  ]) {
    if (!(await build(p, elder, id, "visitors"))) continue;
    paysCheck(`visitors: ${id}: the next train's riders pay more`, await ride(p, elder, from), plain, factor);
  }
  await e2e.shot(p, "visitors-elderwick");
  // One per map: the museum and the stadium on another town's card.
  await build(p, lark, "town-hall", "visitors");
  await openCard(p, lark);
  const other = await tiles(p);
  check("visitors: on Larkfield's card the museum and stadium are one per map, built", other.museum === "elsewhere" && other.stadium === "elsewhere" && other.theatre === "build", JSON.stringify(other));
  await closeCards(p);
  await e2e.close(p);
});

// ---- seasons: the cinema, golf, beach and sailing, in January and July -----------------------------------------------
suite.add("seasons", async () => {
  const p = await late();
  const JAN = 0;
  const JUL = 6;
  // Thimble Cross: the cinema (winter), then the golf course (all year, ×2) beats it in summer.
  const thimble = await townOf(p, T.thimble);
  const tFrom = await farthestFrom(p, thimble);
  const tPlain = await plainFare(p, tFrom, thimble);
  await build(p, thimble, "town-hall", "seasons");
  if (await build(p, thimble, "cinema", "seasons")) {
    paysCheck("seasons: cinema in January", await ride(p, thimble, tFrom, JAN), tPlain, await factorOf(p, "cinema", JAN));
    paysCheck("seasons: cinema in July", await ride(p, thimble, tFrom, JUL), tPlain, await factorOf(p, "cinema", JUL));
  }
  if (await build(p, thimble, "golf", "seasons")) paysCheck("seasons: golf beats the cinema in July", await ride(p, thimble, tFrom, JUL), tPlain, 2);
  // Brambleton: the beach (summer only).
  const bramble = await townOf(p, T.brambleton);
  const bFrom = await farthestFrom(p, bramble);
  const bPlain = await plainFare(p, bFrom, bramble);
  await build(p, bramble, "town-hall", "seasons");
  if (await build(p, bramble, "beach", "seasons")) {
    paysCheck("seasons: beach in January (no visitors)", await ride(p, bramble, bFrom, JAN), bPlain, 1);
    paysCheck("seasons: beach in July", await ride(p, bramble, bFrom, JUL), bPlain, await factorOf(p, "beach", JUL));
  }
  // Nettlecombe: the sailing club (summer).
  const nettle = await townOf(p, T.nettlecombe);
  const nFrom = await farthestFrom(p, nettle);
  const nPlain = await plainFare(p, nFrom, nettle);
  await build(p, nettle, "town-hall", "seasons");
  if (await build(p, nettle, "sailing", "seasons")) paysCheck("seasons: sailing club in July", await ride(p, nettle, nFrom, JUL), nPlain, await factorOf(p, "sailing", JUL));
  await e2e.close(p);
});

// ---- bank-fair: the bank's cheaper land, the funfair's food, the treats ----------------------------------------------
suite.add("bank-fair", async () => {
  const p = await late();
  // The bank: Add land's next plot a quarter cheaper.
  const rook = await townOf(p, T.rookhurst);
  // (By aria-label: the HUD's tips move a button's title to `data-tip` once it's been shown.)
  const nextPlot = async () => {
    for (let k = 0; k < 4 && !(await p.evaluate(() => !!document.querySelector(".land-card:not([hidden])"))); k++) {
      if (!(await e2e.tap(p, 'button[aria-label="Choose land to add to the map"]'))) {
        await e2e.tap(p, 'button[aria-label="Menu"]');
        await e2e.tap(p, 'button[aria-label="Choose land to add to the map"]');
      }
      await e2e.frames(p);
    }
    const text = await p.evaluate(() => document.querySelector(".land-card:not([hidden]) .land-price")?.textContent ?? "");
    return Number((text.match(/(\d[\d,]*)🪙/)?.[1] ?? "NaN").replace(/,/g, ""));
  };
  const before = await nextPlot();
  // (Put away by its Done, as a player does.)
  await e2e.tap(p, ".land-card:not([hidden]) .land-done");
  await closeCards(p);
  await build(p, rook, "town-hall", "bank-fair");
  if (await build(p, rook, "bank", "bank-fair")) {
    const after = await nextPlot();
    check("bank-fair: with the bank, Add land's next plot costs a quarter less", before > 0 && after === Math.round(before * 0.75), `${before} → ${after}`);
    // A plot bought by a tap on its badge and the card's Add this land: that price paid.
    await e2e.viewStill(p);
    const badge = await p.evaluate(() => {
      const w = window.woodrail;
      const r = w.canvas.getBoundingClientRect();
      const room = w.director.roomOf();
      const V = w.camera.position.constructor;
      const all = w.landscapeView.saleGroup.children
        .filter((c) => c.isSprite)
        .map((c) => {
          const v = new V(c.position.x, c.position.y, c.position.z).project(w.camera);
          const x = ((v.x + 1) / 2) * r.width;
          const y = ((1 - v.y) / 2) * r.height;
          return { x: r.left + x, y: r.top + y, wx: c.position.x, wz: c.position.z, in: v.z < 1 && x > room.left + 24 && x < room.right - 24 && y > room.top + 24 && y < room.bottom - 24 };
        });
      return all.find((q) => q.in) ?? all[0] ?? null;
    });
    if (badge && !badge.in) {
      await p.evaluate(({ wx, wz }) => {
        const w = window.woodrail;
        w.director.glideTo(new w.camera.position.constructor(wx, 320, wz), 9000, { duration: 0.2, inRoom: true });
      }, badge);
      await e2e.viewStill(p);
    }
    const at = await p.evaluate(({ wx, wz }) => {
      const w = window.woodrail;
      const r = w.canvas.getBoundingClientRect();
      const v = new w.camera.position.constructor(wx, 0, wz);
      const s = w.landscapeView.saleGroup.children.filter((c) => c.isSprite).sort((a, b) => Math.hypot(a.position.x - wx, a.position.z - wz) - Math.hypot(b.position.x - wx, b.position.z - wz))[0];
      v.copy(s.position).project(w.camera);
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    }, badge ?? { wx: 0, wz: 0 });
    await p.touchscreen.tap(at.x, at.y);
    await e2e.until(p, () => /Add this land/.test(document.querySelector(".land-card:not([hidden]) .land-go")?.textContent ?? ""), null, 30000);
    const go = await p.evaluate(() => document.querySelector(".land-card:not([hidden]) .land-go")?.textContent ?? "");
    const shown = Number((go.match(/(\d[\d,]*)🪙/)?.[1] ?? "NaN").replace(/,/g, ""));
    const was = await p.evaluate(() => ({ coins: window.woodrail.progress().coins, plots: window.woodrail.world.landscape.grid.plots.length }));
    await e2e.tap(p, ".land-card:not([hidden]) .land-go");
    await e2e.until(p, (n) => window.woodrail.world.landscape.grid.plots.length > n, was.plots, 30000);
    const now = await p.evaluate(() => ({ coins: window.woodrail.progress().coins, plots: window.woodrail.world.landscape.grid.plots.length }));
    check("bank-fair: a plot bought by taps at the bank's price", shown === after && now.plots === was.plots + 1 && now.coins === was.coins - after, JSON.stringify({ go, after, was, now }));
    await e2e.tap(p, ".land-card:not([hidden]) .land-done");
    await closeCards(p);
  }
  // The funfair: bread pays a quarter more, riders ×1.5.
  const fern = await townOf(p, T.fernhill);
  await build(p, fern, "town-hall", "bank-fair");
  /**
   * Bring 3 bread to Fernhill: what the town paid for them, and what it should by the rules: the price for a town in its
   * state (towns.ts `payFor`), the game's first five of a good paid double (rewards.ts `FIRST_LOADS`), a market's
   * half again (Fernhill may have one), and `fair` (the funfair's quarter more, or 1).
   */
  const bread = async (fair) => {
    const was = await p.evaluate(async (id) => {
      const { statusOf } = await import("/src/game/town-life.ts");
      const { payFor } = await import("/src/game/towns.ts");
      const { deliveredSoFar, FIRST_LOADS } = await import("/src/game/rewards.ts");
      const { townLandmarks, MARKET_BONUS } = await import("/src/game/landmarks.ts");
      const w = window.woodrail;
      const t = w.world.landscape.towns.find((x) => x.id === id);
      const soFar = deliveredSoFar(w.world, "bread");
      return { coins: w.progress().coins, plain: payFor("bread", statusOf(w.world, id)), doubled: Math.max(0, Math.min(3, FIRST_LOADS - soFar)), market: townLandmarks(t).has("market") ? MARKET_BONUS : 1 };
    }, fern.id);
    const brought = await bring(p, fern, { bread: 3 });
    // (Paid on the town's next update, in a frame drawn.)
    await e2e.until(p, (c) => window.woodrail.progress().coins !== c, was.coins, 20000);
    await e2e.pass(p);
    const coins = await p.evaluate(() => window.woodrail.progress().coins);
    return { brought, paid: coins - was.coins, want: Math.round(was.plain * (3 + was.doubled) * was.market * fair), ...was };
  };
  const base = await bread(1);
  check("bank-fair: bread brought to Fernhill by train pays its price", base.brought === 3 && base.paid === base.want, JSON.stringify(base));
  if (await build(p, fern, "funfair", "bank-fair")) {
    const fair = await bread(1.25);
    check("bank-fair: with the funfair, bread pays a quarter more", fair.brought === 3 && fair.paid === fair.want && fair.paid > Math.round(fair.plain * (3 + fair.doubled) * fair.market), JSON.stringify(fair));
    const from = await farthestFrom(p, fern);
    paysCheck("bank-fair: the funfair's visitors", await ride(p, fern, from), await plainFare(p, from, fern), 1.5);
  }
  // Treats: a flower clock and an engine statue, each at the price the card says (dearer each one on the map).
  await openCard(p, fern);
  const treats = await tiles(p, "treats");
  check("bank-fair: a City ★'s treats: flower clock and statue on sale, a street party when it's a City ★★", treats["flower-clock"] === "build" && treats.statue === "build" && treats["street-party"] === "level", JSON.stringify(treats));
  for (const id of ["flower-clock", "statue"]) {
    const was = await p.evaluate(async () => {
      const { treatPrice, treatsOnMap } = await import("/src/game/places.ts");
      const w = window.woodrail;
      return { coins: w.progress().coins, price: treatPrice(treatsOnMap(w.world.landscape)) };
    });
    const label = await p.evaluate((id) => document.querySelector(`.town-card .places-sec[data-section="treats"] .place-btn[data-place="${id}"]`)?.textContent ?? "", id);
    await e2e.tap(p, `.town-card .places-sec[data-section="treats"] .place-btn[data-place="${id}"]`);
    await e2e.until(p, ({ town, id }) => window.woodrail.world.landscape.towns.find((t) => t.id === town).buildings.some((b) => b.landmark === id), { town: fern.id, id }, 20000);
    const now = await townNow(p, fern);
    const drawn = await p.evaluate(
      ({ town, id }) => {
        const w = window.woodrail;
        const b = w.world.landscape.towns.find((t) => t.id === town).buildings.find((x) => x.landmark === id);
        return !!b && [...w.world.props.all()].some((q) => q.building === b.id);
      },
      { town: fern.id, id },
    );
    check(`bank-fair: ${id} bought for ${was.price} (its button said so), standing in Fernhill`, label.includes(`${was.price}`) && now.places.includes(id) && drawn && now.coins === was.coins - was.price, JSON.stringify({ label, price: was.price, coins: `${was.coins} → ${now.coins}`, places: now.places, drawn }));
    await e2e.frames(p);
  }
  await closeCards(p);
  await e2e.shot(p, "bank-fair-fernhill");
  await e2e.close(p);
});

await e2e.finish();

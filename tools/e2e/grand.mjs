// End-to-end grand projects as achievements in Game mode (`npm run e2e:grand [-- <out dir>]`), on a phone at 390×844
// with touch (spec 2026-11-05-character-and-goals.md, "Grand projects are achievements with a reward"):
//  1. Larkfield a City ★ and the other towns smaller (deliveries written as trains would bring them: a setup shortcut,
//     as e2e:civic). The Journal has an Achievements tab (🥇): the Great Exhibition, its reward said before it starts.
//     Larkfield made a Market city on its card first (game/specialty.ts: the Exhibition is one's; the wheel, in 8, a
//     Resort's): five kinds to pick from, the level kept, a good of its own asked for.
//  2. The achievement's "Build it in" lists Larkfield (the player picks the city); its row opens Larkfield's card on
//     Projects, the Exhibition's Start ringed: a tap on Start puts its plot by the city as a draft (spec
//     2026-11-22-grand-placement.md, step 2: not paid for, not saved), with a bar at the foot (⟳, Cancel, Build here ·
//     🪙 400, 44 px) and the tray put away; ⟳ turns it; Cancel takes it away, nothing paid; Start again, a finger drags
//     it (no rest) to a clear spot found by the game's own rules; Build here pays its coins and it's the project's plot
//     there (a prop of the map). The tab says stage 1 of 4, in Larkfield. Steps 6–8 Build here where it's suggested.
//  2b. The plot moved by a finger resting on it (spec 2026-11-22-grand-placement.md, step 1): held whole and green over a
//     clear spot by the city, let go there; Undo and Redo; red and told why over the station, staying put; let go on
//     the tray, back where it stood (never into the toy box). Kept after the reload (5).
//  3. Each stage's goods by train to Larkfield's station (wagons standing at its crane): each stage moves the project
//     on, its site's model swapped (foundations, the iron hall, the stands, opening day), the goods not paid for or
//     counted toward growth. A picture of each stage.
//  4. The payoff: finished, it's earned (✓ in the tab, a sticker), and every town grows a step: the smaller towns a
//     level each, Larkfield a quarter of its next star.
//  5. 0 frames idle with the finished hall in view; then a reload: the hall, the achievement and the growth all kept.
//  6. The Royal Train in a second City ★, by taps and trains: finished, it's given into the toy box (its tray tile).
//  7. The Cathedral in a third, glass among its goods: finished, every town needs a tenth fewer goods to grow.
//  8. The World's Fair wheel in a fourth: finished, a month on its tickets pay 60 coins. Four achievements earned.
//  9. Grand Central from Larkfield's card: its kit in the toy box, dragged from the tray onto the map by Larkfield (one of
//     its stops), its stages by train (and riders through it), the kit on the map moving on each stage; earned.
// 10. One of each per map: Elderwick, a City ★ too, is told the Exhibition is in another town, with no Start.
// 11. The Flyer: a Workshop city by taps, its project by trains, its tile dragged from the tray onto track, run: faster than
//     any other engine.
// 12. The Dinosaur museum: a University city by taps, its project by trains; the sticker book opens before the goals are
//     done, says what each sticker pays, and a month on it's paid.
// 13. The Bridge to the Far Shore: a Port city by taps; its site slid along the shore by a finger (it keeps to the shore),
//     Cancel takes every span away; Build here and its stages by trains; its track is laid, a train goes over (the
//     scene, the sticker), a far town pays half as much again for goods brought by train, and a far plot is bought by taps.
//
// Usage: npm run e2e:grand [-- <out dir>]   (default out: e2e-out/grand)
import { boot } from "../../scripts/e2e/lib/boot.mjs";
import { mouseMoves, steps } from "../../scripts/e2e/lib/fast.mjs";
import { still } from "../../scripts/e2e/lib/still.mjs";

// Groups: `exhibition` (sections 1-5), `projects` (6-10) `flyer` (11), `museum` (12) and `far` (13), each on a map of its own. In a full run `projects` goes on on the exhibition's page;
// run alone it first builds the exhibition in a City ★ Larkfield on a page of its own (`projectsSetup`).
//
// On lib/boot.mjs's defaults: the test clock (the trains here are run by ticks of the game's own sim, paused, so its
// clock is only the animations' and a month's tickets), Battery saver, DPR 1 (the checks read layout in CSS pixels and
// the game's state, not pixels), the clocks held still (this counts idle frames, and a clock in view draws one at each
// minute).
const e2e = boot("grand", { out: process.argv[2] });
const { check, suite } = e2e;
let p;
const shot = (n) => e2e.shot(p, n);
const settle = () => e2e.settle(p);
/** Tap the middle of the first visible element matching `selector`: scrolled into view, once it stands still. */
const tap = (selector) => e2e.tap(p, selector);
/** A city card open and drawn (its tabs laid out). */
const cardUp = async () => {
  await e2e.until(p, () => document.querySelector(".town-card .town-tab")?.getBoundingClientRect().width > 0, null, 20000);
  await e2e.frames(p);
};
/** Town `i` at `level` or more (growth is the economy's, on its next tick). */
const levelAtLeast = (i, level) =>
  p.evaluate(
    async ({ i, level }) => {
      const { statusOf } = await import("/src/game/town-life.ts");
      const w = window.woodrail;
      const end = performance.now() + 30000;
      while (statusOf(w.world, w.world.landscape.towns[i].id).level < level && performance.now() < end) await new Promise((r) => requestAnimationFrame(r));
    },
    { i, level },
  );

const openGame = async () => {
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
  await settle();
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
};

/** Close whatever a growth put up (its reward cards). */
const closeSheets = () => p.evaluate(() => document.querySelectorAll(".growth-sheet:not([hidden]) .close").forEach((x) => x.click()));

/** Larkfield (town 0): its id, name, station and depot (section 1's, or the projects' setup's). */
let town;
/** The page's CDP session (a finger's touches). */
let cdp;
/** The project site the camera looks at (`lookAtSite`). */
let site = { x: 0, z: 0 };
/** Whether this run's `exhibition` group got to its end on the page it leaves open: `projects` goes on there. */
let exhibitionDone = false;


const levels = () =>
  p.evaluate(async () => {
    const { statusOf } = await import("/src/game/town-life.ts");
    const w = window.woodrail;
    return w.world.landscape.towns.map((t) => ({ id: t.id, level: statusOf(w.world, t.id).level, fill: statusOf(w.world, t.id).fill }));
  });
// The Journal: open it, then its 🥇 tab.
const openJournal = async () => {
  if (await p.evaluate(() => document.querySelector(".goals")?.classList.contains("collapsed"))) await tap(".goals-top > button");
};
const row = () => p.evaluate(() => {
  const r = document.querySelector('.ach-row[data-id="exhibition"]');
  return r ? { text: r.textContent, got: r.closest(".ach-item").classList.contains("got"), pips: r.querySelector(".ach-pips")?.textContent } : null;
});
const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** A point of the world (y: up from the ground) on screen. */
const screenOf = (v) =>
  p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, v.y ?? 0, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
  }, v);
const siteNow = () => p.evaluate(() => {
  const w = window.woodrail;
  const plan = [...w.world.economy.grandPlans.values()].find((g) => g.id === "exhibition");
  const q = w.world.props.get(plan.prop);
  return { prop: plan.prop, x: q.x, z: q.z, heading: q.heading };
});
const said = () => p.evaluate(() => window.__said.splice(0));
/**
 * A finger put down on the site's middle (`from`, else the project's), held still past the hold (`hold` ms: a site still
 * being placed needs none), drawn towards the world point `to`
 * (or the screen point `toScreen`) in small steps, nudged by eye till the site held stands on `to`, and lifted. What
 * the interaction said while it was held (its mode, the site's rule set, blocked) comes back.
 */
const siteDrag = async ({ to, toScreen, from: start, hold = 700 }) => {
  const from = start ?? (await siteNow());
  const [x0, y0] = await screenOf({ x: from.x, y: 10, z: from.z });
  await touch("touchStart", x0, y0);
  await p.waitForTimeout(hold);
  await frames();
  let [fx, fy] = toScreen ?? (await screenOf({ x: to.x, z: to.z }));
  const steps = 16;
  for (let k = 1; k <= steps; k++) {
    await touch("touchMove", x0 + ((fx - x0) * k) / steps, y0 + ((fy - y0) * k) / steps);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
  }
  for (let k = 0; to && k < 5; k++) {
    const held = await p.evaluate(() => (window.woodrail.interaction.mode.kind === "drag-prop" ? window.woodrail.interaction.mode.pose : null));
    if (!held || Math.hypot(held.x - to.x, held.z - to.z) < 6) break;
    const [a, c] = [await screenOf(held), await screenOf(to)];
    fx += c[0] - a[0];
    fy += c[1] - a[1];
    await touch("touchMove", fx, fy);
    await frames();
  }
  const held = await p.evaluate(() => {
    const m = window.woodrail.interaction.mode;
    return { kind: m.kind, site: !!m.site, blocked: m.blocked ?? null, pose: m.pose ?? null };
  });
  await touch("touchEnd", 0, 0);
  await settle();
  return held;
};
/** Undo or Redo by the HUD's own button. */
const undoButton = (which) => p.evaluate((which) => {
  const u = [...document.querySelectorAll("button")].find((x) => (x.title || x.getAttribute("aria-label") || "").startsWith(which) && !x.hidden);
  // (Read before the tap: Undo of the last step leaves the button off.)
  const on = !!u && !u.disabled;
  u?.click();
  return on;
}, which);
/**
 * Where a site can go: the nearest clear spot 150–500 mm away by the game's own rules (the props' rule, the yards, its
 * city's rule as the drag asks it: `Interaction.siteMove`), turned as it is; away from the station first (so it leaves
 * room there: Grand Central goes by the station in step 9).
 */
const clearSpotNear = (site) => p.evaluate(async ([s, station]) => {
  const w = window.woodrail;
  const { checkProp, TrackIndex } = await import("/src/props/placement.ts");
  const { footprintInYards, worldYards } = await import("/src/game/depot-footprint.ts");
  const rule = w.interaction.siteMove(s.prop);
  if (!rule) return null;
  const ctx = { land: w.world.landscape, track: new TrackIndex(w.world.layout), props: w.world.props, footprint: w.propLibrary.footprint };
  const yards = worldYards(w.world);
  const st = w.world.layout.getPiece(station).pose;
  const away = Math.atan2(s.z - st.z, s.x - st.x);
  for (let r = 150; r <= 500; r += 30)
    for (let k = 0; k < 24; k++) {
      // (0, +1, −1, +2, −2 … steps of 15° from straight away from the station.)
      const a = away + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12);
      const pose = { x: Math.round((s.x + Math.cos(a) * r) / 2) * 2, z: Math.round((s.z + Math.sin(a) * r) / 2) * 2, heading: s.heading };
      if (checkProp(ctx, rule.fp, pose, "land", s.prop).kind === "clear" && !footprintInYards(yards, rule.fp, pose) && !rule.why(pose)) return pose;
    }
  return null;
}, [site, town.station]);
/**
 * Start tapped till the plot's bar is up (three tries): a tap on the card just opened again, as it redraws its row, was
 * now and then lost (red on main as well: "there's a clear spot by Larkfield" with no plot to start from).
 */
const startSiting = async () => {
  for (let i = 0; i < 3; i++) {
    await tap('.grand-ticket[data-grand="exhibition"] .grand-start');
    const up = await p.waitForFunction(() => document.querySelector(".site-bar") && !document.querySelector(".site-bar").hidden, null, { timeout: 10000 }).then(() => true, () => false);
    if (up) break;
  }
  await settle();
};
/** The site being placed (the interaction's pending prop), the bar and what's paid. */
const siting = () => p.evaluate(async () => {
  const w = window.woodrail;
  const id = w.interaction.sitePending;
  const q = w.world.props.get(id);
  const box = (sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r && r.width > 0 ? { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) } : null;
  };
  const { serializeWorld } = await import("/src/persist/save.ts");
  return {
    prop: id,
    at: q ? { x: q.x, z: q.z, heading: q.heading, asset: q.asset, draft: !!q.draft } : null,
    saved: q ? serializeWorld(w.world).props.some((s) => s.id === id) : null,
    plan: [...w.world.economy.grandPlans.values()].some((g) => g.id === "exhibition"),
    coins: w.progress().coins,
    bar: !document.querySelector(".site-bar")?.hidden,
    text: document.querySelector(".site-text")?.textContent ?? null,
    build: document.querySelector(".site-build")?.textContent ?? null,
    buttons: [box(".site-turn"), box(".site-cancel"), box(".site-build")],
    tray: getComputedStyle(document.querySelector(".tray")).visibility,
  };
});
/** The camera on the site, from the south-east, a little above. */
const lookAtSite = async (dist = 1100) => {
  await p.evaluate(() => window.woodrail.hud.hideCards?.());
  await p.evaluate(([v, dist]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), dist, { duration: 0.2, phi: 0.95, theta: 0.7 }), [site, dist]);
  // (The view at rest, for its picture: a line's trains running in view keep the whole scene from ever being still.)
  await e2e.viewStill(p);
};
// ---- 3. Each stage's goods by train ---------------------------------------------------------------------------------
/**
 * Bring `n` of `kind` to Larkfield's station by train: a train of the wagons that carry it driven in along a short line
 * laid behind the station (laid once: setup), halting there to be unloaded by the station's crane, then put back in the
 * box. The game's own sim and economy, ticked here with the game paused (as e2e:civic: SwiftShader draws too few
 * frames to run them in real time).
 */
const bring = async (kind, n, station = town.station) =>
  p.evaluate(
    async ({ station, kind, n }) => {
      const { CARRIES } = await import("/src/economy/cargo.ts");
      const { WAGON_CAPACITY } = await import("/src/economy/constants.ts");
      const w = window.woodrail;
      const at = w.layout.getPiece(station).pose;
      const c = Math.cos(at.heading);
      const s = Math.sin(at.heading);
      window.__approach ??= {};
      if (window.__approach[station] === undefined) {
        // (Laid on whichever side of the station is clear of track: behind it, or else ahead of it, turned round, so
        // the train still runs into the station. A town between two others has the starter line on one side.)
        const clear = (side) => {
          for (let k = 1; k <= 6; k++) {
            const x = at.x + side * c * 216 * k;
            const z = at.z + side * s * 216 * k;
            for (const id of w.layout.pieceIds()) {
              const q = w.layout.getPiece(id).pose;
              if (id !== station && Math.hypot(q.x - x, q.z - z) < 150) return false;
            }
          }
          return true;
        };
        // (Laid already, before a reload: the same line again, found where it was laid.)
        const laidAt = (side) => {
          const x = at.x + side * c * 216 * 4;
          const z = at.z + side * s * 216 * 4;
          return w.layout.pieceIds().find((id) => w.layout.getPiece(id).type === "straight-216" && Math.hypot(w.layout.getPiece(id).pose.x - x, w.layout.getPiece(id).pose.z - z) < 1);
        };
        const old = laidAt(-1) ?? laidAt(1);
        if (old !== undefined) window.__approach[station] = old;
        else {
          const side = clear(-1) ? -1 : 1;
          const along = (k) => ({ x: at.x + side * c * 216 * k, z: at.z + side * s * 216 * k, heading: side < 0 ? at.heading : at.heading + Math.PI });
          const before = [6, 5, 4, 3, 2, 1].map((k) => w.layout.addPiece("straight-216", along(k)));
          window.__approach[station] = before[before.length - 4];
          w.trackChanged();
        }
      }
      const wagon = Object.entries(CARRIES).find(([car, kinds]) => car !== "passenger" && kinds.includes(kind))?.[0] ?? "van";
      const cap = WAGON_CAPACITY;
      let brought = 0;
      for (let left = n; left > 0; ) {
        const take = Math.min(left, cap * 4);
        const placed = w.sim.addTrain(["engine", ...Array(Math.ceil(take / cap)).fill(wagon)], { pieceId: window.__approach[station], pathIndex: 0, reversed: false, s: 150 });
        if (placed.kind !== "placed") return { brought, why: placed.kind };
        const train = w.sim.getTrain(placed.trainId);
        const cars = train.cars.map((x) => x.id);
        let k = take;
        for (const car of train.cars.slice(1)) {
          const m = Math.min(cap, k);
          w.economy.setCargo(car.id, kind, m);
          k -= m;
        }
        w.sim.setLever(train.cars[0].id, 1);
        const onBoard = () => cars.reduce((m, id) => m + (w.economy.cargoOf(id).kind === kind ? w.economy.cargoOf(id).count : 0), 0);
        w.paused = true;
        for (let t = 0; t < 120 * 240 && onBoard() > 0; t++) {
          w.sim.tick();
          w.economy.tick();
        }
        w.paused = false;
        brought += take - onBoard();
        for (const id of new Set(cars.map((x) => w.sim.findCar(x)?.train.id))) if (id !== undefined) w.sim.removeTrain(id);
        left -= take;
      }
      return { brought };
    },
    { station, kind, n },
  );
const growthNow = () =>
  p.evaluate(async (id) => {
    const { receivedBy } = await import("/src/game/town-life.ts");
    return receivedBy(window.woodrail.world, id);
  }, town.id);
// ---- 6–8. The other grand projects, each in a City ★ of its own, by taps and trains --------------------------------
/** Town `i` a City ★ (setup shortcut, as section 1), and its station. */
const cityStar = async (i) => {
  const t = await p.evaluate(async (i) => {
    const { townLevel } = await import("/src/game/towns.ts");
    const w = window.woodrail;
    const t = w.world.landscape.towns[i];
    const bag = {};
    for (let k = 0; k < 4; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n;
    const had = w.economy.deliveredGoods.get(t.id) ?? {};
    for (const [g, n] of Object.entries(had)) bag[g] = Math.max(bag[g] ?? 0, n);
    w.economy.delivered.set(t.id, bag.planks ?? 0);
    w.economy.deliveredGoods.set(t.id, bag);
    w.invalidate();
    return { id: t.id, name: t.name, station: w.world.stations.get(t.id), depot: w.world.economy.depotAtPiece(w.world.stations.get(t.id)).id };
  }, i);
  await levelAtLeast(i, 4);
  await e2e.frames(p);
  await closeSheets();
  return t;
};
/**
 * City `t` made a `kind` city by taps (game/specialty.ts): its card opens on Projects with the choice on top; the
 * kind's row, then its button. Pictures of the choice and of what the card says after.
 */
const specialise = async (t, kind, label) => {
  await closeSheets();
  await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), t.depot);
  await cardUp();
  const asksNow = () => p.evaluate(() => ({ tab: document.querySelector(".town-card")?.dataset.tab, next: document.querySelector(".town-next")?.textContent ?? "", kinds: document.querySelectorAll(".special-sec [data-specialty]").length }));
  let asks = await asksNow();
  // (No line calls here yet: its Next up is a route before anything else, the card open on its goods (town-next.ts). The choice is a tap away.)
  const routeFirst = asks.tab === "grow" && /route/i.test(asks.next);
  if (routeFirst) {
    check(`${label}: with no line calling, a new City ★'s card says a route first`, /route/i.test(asks.next), JSON.stringify(asks));
    await tap('.town-card button[data-tab="projects"]');
    asks = await asksNow();
  }
  check(`${label}: a new City ★'s Projects ask what it's known for: five kinds`, asks.tab === "projects" && (routeFirst || /known for/.test(asks.next)) && asks.kinds === 5, JSON.stringify(asks));
  if (await p.evaluate((k) => !document.querySelector(`.special-ticket[data-specialty="${k}"]`), kind)) await tap(`.special-row[data-specialty="${kind}"]`);
  await e2e.frames(p);
  const seen = await p.evaluate(() => { const t = document.querySelector(".special-ticket").getBoundingClientRect(); const c = document.querySelector(".town-card").closest(".depot-card, .card")?.getBoundingClientRect(); return { top: t.top, card: c?.top ?? 0 }; });
  check(`${label}: its ticket is in view`, seen.top >= seen.card - 1, JSON.stringify(seen));
  const btn = await p.evaluate(() => { const b = document.querySelector(".special-choose"); const r = b?.getBoundingClientRect(); return r ? { h: r.height, right: r.right, text: b.textContent } : null; });
  check(`${label}: its button, 44 px or taller, inside the screen`, !!btn && btn.h >= 44 && btn.right <= 390, JSON.stringify(btn));
  await shot(`specialty-${kind}-choice`);
  await tap(".special-choose");
  await e2e.frames(p);
  const now = await p.evaluate(async (id) => {
    const { statusOf } = await import("/src/game/town-life.ts");
    const w = window.woodrail;
    const s = statusOf(w.world, id);
    return { picked: w.world.economy.specialties.get(id)?.id, level: s.level, wants: s.wants, tile: document.querySelector(".special-now")?.textContent ?? "", head: document.querySelector(".ledger-level")?.textContent ?? "" };
  }, t.id);
  check(`${label}: tapped, it's a ${kind} city, at the level it was, and its star asks for a good of its own`, now.picked === kind && now.level === 4 && /This star it asks for/.test(now.tile), JSON.stringify(now));
  await shot(`specialty-${kind}-picked`);
  await closeSheets();
  await p.evaluate(() => window.woodrail.hud.hideCards?.());
};
/** A train's tile on the Trains tab, by taps as a finger (the tab, then the Special trains shelf if it's a shelf): where it is, or null. */
const trainTile = async (label) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const [selector, text] of [[".tabs button", "Trains"], [".tray-item.tray-group", "Special trains"]]) {
      const at = await p.evaluate(({ selector, text }) => {
        const el = [...document.querySelectorAll(selector)].find((e) => e.textContent.trim().startsWith(text) && e.getBoundingClientRect().width > 0);
        if (!el) return null;
        el.scrollIntoView({ inline: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, { selector, text });
      if (at) await p.touchscreen.tap(at.x, at.y);
      await e2e.frames(p);
    }
    const at = await p.evaluate((label) => {
      const el = document.querySelector(`.tray-item[data-key='train:${label}']`);
      if (!el) return null;
      el.scrollIntoView({ inline: "center" });
      const r = el.getBoundingClientRect();
      return r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    }, label);
    if (at) return at;
  }
  return null;
};
/**
 * Start project `id` on the open city card by taps: its Projects tab (if it didn't open there), its row (if another's
 * ticket is open), then its Start.
 */
const startOnCard = async (id) => {
  // (The card's drawn on the next frame: its tabs waited for first.)
  await p.waitForFunction(() => document.querySelector(".town-tab")?.getBoundingClientRect().width > 0, null, { timeout: 20000 }).catch(() => {});
  if (await p.evaluate(() => document.querySelector(".town-card")?.dataset.tab !== "projects")) await tap('.town-tab[data-tab="projects"]');
  if (await p.evaluate((id) => !document.querySelector(`.grand-ticket[data-grand="${id}"]`), id)) await tap(`.grand-row[data-grand="${id}"]`);
  await tap(`.grand-ticket[data-grand="${id}"] .grand-start`);
};
/**
 * Build project `id` from city `t`'s card by a tap, then every stage's goods by train: pictures of each stage. Coins
 * topped up to `coins` first (setup); returns the coins Build here took.
 */
const buildByTrain = async (t, id, label, coins = 1500) => {
  await p.evaluate((coins) => {
    const w = window.woodrail;
    w.progress().coins = Math.max(w.progress().coins, coins);
    w.hud.setCoins(w.progress().coins);
    // (What's spent, counted as it goes: trains still earn while the site's found, and a fare then made the coins' drop
    // less than the price (routing step 7's CI run: 3 940 for 4 000).)
    const pr = w.progress();
    let v = pr.coins;
    window.__spent = 0;
    Object.defineProperty(pr, "coins", { configurable: true, enumerable: true, get: () => v, set: (x) => { if (x < v) window.__spent += v - x; v = x; } });
    return pr.coins;
  }, coins);
  // (This city's plan of it: each City ★ builds each project once.)
  const mine = (id, townId) => [...window.woodrail.world.economy.grandPlans.values()].find((g) => g.id === id && g.townId === townId);
  await p.evaluate((src) => (window.__mine = new Function(`return ${src}`)()), mine.toString());
  await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), t.depot);
  await cardUp();
  const state = await p.evaluate((id) => [...(document.querySelector(`.grand-tile[data-grand="${id}"]`)?.classList ?? [])].find((c) => !["place-tile", "grand-tile", "grand-ticket", "grand-row"].includes(c)) ?? null, id);
  check(`${label}: ${t.name}'s card offers it`, state === "build", String(state));
  // (A growth's reward sheet may come up late, over the card: shut first, the card opened again; tapped again if the
  // first tap met one.)
  for (let attempt = 0; attempt < 2; attempt++) {
    await closeSheets();
    await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), t.depot);
    await cardUp();
    await startOnCard(id);
    // (Its models are fetched before its site is found: slow on a busy machine. Then it's placed where the game
    // suggests, and Build here pays: spec 2026-11-22-grand-placement.md, step 2.)
    const bar = await p.waitForFunction(() => document.querySelector(".site-bar") && !document.querySelector(".site-bar").hidden, null, { timeout: 90000 }).then(() => true, () => false);
    if (bar) await tap(".site-build");
    const ok = await p.waitForFunction(([id, townId]) => !!window.__mine(id, townId), [id, t.id], { timeout: 90000 }).then(() => true, () => false);
    if (ok) break;
  }
  const plan0 = await p.evaluate(([id, townId]) => {
    const w = window.woodrail;
    const plan = window.__mine(id, townId);
    const prop = plan && w.world.props.get(plan.prop);
    const spent = window.__spent;
    // (The coins a plain field again.)
    const pr = w.progress();
    const v = pr.coins;
    delete pr.coins;
    pr.coins = v;
    return plan ? { town: plan.townId, asset: prop?.asset, x: prop?.x, z: prop?.z, coins: w.progress().coins, spent } : null;
  }, [id, t.id]);
  if (!plan0) await shot(`${id}-not-built`);
  const said = await p.evaluate(() => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join(" | "));
  check(`${label}: Build puts its plot up by ${t.name}`, plan0?.town === t.id && plan0?.asset === `grand-${id}-0`, `${JSON.stringify(plan0)} ${said}`);
  if (!plan0) return null;
  site = { x: plan0.x ?? 0, z: plan0.z ?? 0 };
  await lookAtSite(1300);
  await shot(`${id}-${t.id}-stage-0`);
  const stagesOf = await p.evaluate(async (id) => (await import("/src/game/grand.ts")).grandOf(id).stages.map((s) => s.goods), id);
  for (const [i, goods] of stagesOf.entries()) {
    const got = [];
    for (const [kind, n] of Object.entries(goods)) got.push({ kind, ...(await bring(kind, n, t.station)) });
    await p.waitForFunction(([id, townId, s]) => (window.__mine(id, townId)?.stage ?? 0) > s, [id, t.id, i], { timeout: 30000 }).catch(() => console.log(`(${id} stage ${i + 1} not done within 30 s)`));
    await e2e.frames(p);
    await closeSheets();
    const asset = await p.evaluate(([id, townId]) => window.woodrail.world.props.get(window.__mine(id, townId).prop)?.asset, [id, t.id]);
    check(`${label}: stage ${i + 1} of ${stagesOf.length} done by train, the site shows it`, asset === `grand-${id}-${i + 1}`, `${asset} ${JSON.stringify(got)}`);
    await lookAtSite(1300);
    await shot(`${id}-${t.id}-stage-${i + 1}`);
  }
  await e2e.frames(p);
  await closeSheets();
  return { paid: plan0.spent, stages: stagesOf };
};

suite.add("exhibition", async () => {
p = await e2e.page();
await openGame();

// ---- 1. Larkfield a City ★; the Journal's Achievements tab --------------------------------------------------------
town = await p.evaluate(() => {
  const w = window.woodrail;
  const t = w.world.landscape.towns[0];
  return { id: t.id, name: t.name, station: w.world.stations.get(t.id), depot: w.world.economy.depotAtPiece(w.world.stations.get(t.id)).id };
});
for (let level = 1; level <= 4; level++) {
  await p.evaluate(
    async ({ level, id }) => {
      const { townLevel } = await import("/src/game/towns.ts");
      const w = window.woodrail;
      const bag = {};
      for (let k = 0; k < level; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n;
      w.economy.delivered.set(id, bag.planks ?? 0);
      w.economy.deliveredGoods.set(id, bag);
      w.invalidate();
    },
    { level, id: town.id },
  );
  await p.waitForFunction((l) => window.woodrail.progress().bestLevel >= l, level, { timeout: 30000 }).catch(() => console.log(`(level ${level} not seen)`));
  await e2e.frames(p);
  await closeSheets();
}
await p.evaluate(() => {
  const w = window.woodrail;
  const pr = w.progress();
  pr.coins = 1000;
  w.hud.setCoins(pr.coins);
});
await e2e.frames(p);
await p.keyboard.press("Escape");
const levels0 = await levels();
check("1. Larkfield is a City ★", levels0.find((t) => t.id === town.id)?.level === 4, JSON.stringify(levels0));

await specialise(town, "market", "1. Larkfield");

await openJournal();
const tabShown = await p.evaluate(() => [...document.querySelectorAll(".goals-tab")].some((t) => t.getAttribute("aria-label") === "Achievements" && !t.hidden));
check("1. the Journal has an Achievements tab", tabShown);
await tap('.goals-tab[aria-label="Achievements"]');
const r1 = await row();
check("1. it lists the Great Exhibition with its reward, and \"Pick a City ★ to build it in\"", !!r1 && /Great Exhibition/.test(r1.text) && /Every town grows a step/.test(r1.text) && /Pick a City ★ to build it in/.test(r1.text), JSON.stringify(r1));
const tabsFit = await p.evaluate(() => {
  const tabs = document.querySelector(".goals-tabs").getBoundingClientRect();
  return [...document.querySelectorAll(".goals-tabs > *")].filter((e) => !e.hidden).every((e) => e.getBoundingClientRect().right <= tabs.right + 1 && e.getBoundingClientRect().height >= 40);
});
check("1. the Journal's tabs fit at 390 px, 44 px tall", tabsFit);
await tap('.ach-row[data-id="exhibition"]');
check("1. a tap on it shows its four stages and their goods", (await p.evaluate(() => document.querySelectorAll(".ach-item.open .ach-stages li").length)) === 4);
// The player picks the city: "Build it in" lists Larkfield, ready, first (the game never picks one for them).
const cities = await p.evaluate(() => [...document.querySelectorAll(".ach-item.open .ach-city")].map((c) => ({ town: Number(c.dataset.town), ready: c.classList.contains("ready"), text: c.textContent, h: c.getBoundingClientRect().height })));
check("1. Build it in: Larkfield first, ready, 44 px or more", cities[0]?.town === town.id && cities[0].ready && /Ready: start it for 400/.test(cities[0].text) && cities.every((c) => c.h >= 44), JSON.stringify(cities));
await shot("1-achievements");

// ---- 2. Build it from Larkfield's card, reached from the Journal -------------------------------------------------
// The city's row: the Journal closes (a phone), the card opens on Projects, the Exhibition's ticket, its Start ringed.
await tap(`.ach-item.open .ach-city[data-town="${town.id}"]`);
await p.waitForFunction(() => !!document.querySelector(".depot-card:not([hidden]) .grand-ticket"), null, { timeout: 20000 }).catch(() => {});
await still(p, ".grand-ticket .grand-start");
const landed = await p.evaluate(() => ({
  depot: window.woodrail.interaction.openDepotId,
  tab: document.querySelector(".town-card")?.dataset.tab,
  ticket: document.querySelector(".grand-ticket")?.dataset.grand,
  ringed: !!document.querySelector(".grand-ticket .grand-start.ringed"),
  journal: document.querySelector(".goals")?.classList.contains("collapsed"),
}));
check("2. the row opens Larkfield's card on Projects, the Exhibition's Start ringed", landed.depot === town.depot && landed.tab === "projects" && landed.ticket === "exhibition" && landed.ringed, JSON.stringify(landed));
const tileState = () => p.evaluate(() => [...(document.querySelector('.grand-tile[data-grand="exhibition"]')?.classList ?? [])].find((c) => !["place-tile", "grand-tile", "grand-ticket", "grand-row"].includes(c)) ?? null);
check("2. Larkfield's card offers the Great Exhibition", (await tileState()) === "build", String(await tileState()));
await shot("2-card");
const coins0 = await p.evaluate(() => window.woodrail.progress().coins);
cdp = await p.context().newCDPSession(p);
await p.evaluate(() => {
  window.__said = [];
  const h = window.woodrail.hud;
  const f = h.toast.bind(h);
  h.toast = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
});

// Start: placing, before paying (spec 2026-11-22-grand-placement.md, step 2).
await startSiting();
const s0 = await siting();
check("2. Start: the plot stands by the city as a draft, not paid for, not saved", s0.at?.asset === "grand-exhibition-0" && s0.at.draft && s0.saved === false && !s0.plan && s0.coins === coins0, JSON.stringify(s0));
check("2. …a bar at the foot says to drag it, with ⟳, Cancel and Build here · 🪙 400, each 44 px, the tray put away", s0.bar && /Drag the Great Exhibition/.test(s0.text ?? "") && /Build here · 🪙 400/.test(s0.build ?? "") && s0.buttons.every((b) => b && b.h >= 44 && b.b <= 844) && s0.tray === "hidden", JSON.stringify(s0));
await shot("2-siting");
await said();
await tap(".site-turn");
await frames();
const s1 = await siting();
const turnSaid = await said();
check("2. ⟳ turns it a quarter (or says why it can't there)", (Math.abs(Math.abs(s1.at.heading - s0.at.heading) - Math.PI / 2) < 0.01 && s1.at.x === s0.at.x) || turnSaid.length > 0, JSON.stringify({ s1: s1.at, turnSaid }));
await tap(".site-cancel");
await frames();
const s2 = await p.evaluate((id) => ({ prop: !!window.woodrail.world.props.get(id), pending: window.woodrail.interaction.sitePending, plan: [...window.woodrail.world.economy.grandPlans.values()].some((g) => g.id === "exhibition"), coins: window.woodrail.progress().coins, bar: !document.querySelector(".site-bar")?.hidden, tray: getComputedStyle(document.querySelector(".tray")).visibility }), s0.prop);
check("2. Cancel: no plot, no coins paid, the bar gone and the tray back", !s2.prop && s2.pending === -1 && !s2.plan && s2.coins === coins0 && !s2.bar && s2.tray === "visible", JSON.stringify(s2));
// Start again, and the plot dragged by a finger (no rest needed) to a clear spot, then Build here.
await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
await p.waitForFunction(() => document.querySelector(".town-tab")?.getBoundingClientRect().width > 0, null, { timeout: 20000 }).catch(() => {});
if (await p.evaluate(() => document.querySelector(".town-card")?.dataset.tab !== "projects")) await tap('.town-tab[data-tab="projects"]');
if (await p.evaluate(() => !document.querySelector('.grand-ticket[data-grand="exhibition"]'))) await tap('.grand-row[data-grand="exhibition"]');
await startSiting();
const s3 = await siting();
const draftSpot = await clearSpotNear({ prop: s3.prop, ...s3.at });
check("2. there's a clear spot by Larkfield to drag it to", !!draftSpot, JSON.stringify(draftSpot));
const between = { x: (s3.at.x + (draftSpot?.x ?? s3.at.x)) / 2, z: (s3.at.z + (draftSpot?.z ?? s3.at.z)) / 2 };
await p.evaluate(([v]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 1500, { duration: 0.2, phi: 0.95, theta: 0.7 }), [between]);
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
await settle();
const dragged = await siteDrag({ to: draftSpot, from: s3.at, hold: 60 });
const s4 = await siting();
check("2. a finger drags it straight away (no rest), whole and green", dragged.kind === "drag-prop" && dragged.site && dragged.blocked === null, JSON.stringify(dragged));
check("2. …let go, it stands there, still a draft and unpaid", s4.prop === s3.prop && Math.hypot(s4.at.x - draftSpot.x, s4.at.z - draftSpot.z) < 10 && s4.at.draft && s4.coins === coins0, JSON.stringify({ s4, draftSpot }));
await shot("2-siting-dragged");
await tap(".site-build");
await p.waitForFunction(() => [...window.woodrail.world.economy.grandPlans.values()].some((g) => g.id === "exhibition"), null, { timeout: 30000 }).catch(() => {});
const started = await p.evaluate(() => {
  const w = window.woodrail;
  const plan = [...w.world.economy.grandPlans.values()].find((g) => g.id === "exhibition");
  const prop = plan ? w.world.props.get(plan.prop) : null;
  return { plan: plan ? { ...plan } : null, prop: prop ? { asset: prop.asset, x: prop.x, z: prop.z, scale: prop.scale } : null, coins: w.progress().coins };
});
check("2. Build: it's under way in Larkfield, its 400 coins paid", started.plan?.townId === town.id && started.plan?.stage === 0 && started.coins === coins0 - 400, JSON.stringify(started));
check("2. its plot stands on the map by the city", started.prop?.asset === "grand-exhibition-0", JSON.stringify(started.prop));
const builtAt = await p.evaluate(async () => {
  const w = window.woodrail;
  const plan = [...w.world.economy.grandPlans.values()].find((g) => g.id === "exhibition");
  const q = plan && w.world.props.get(plan.prop);
  const { serializeWorld } = await import("/src/persist/save.ts");
  return q ? { x: q.x, z: q.z, draft: !!q.draft, saved: serializeWorld(w.world).props.some((s) => s.id === q.id), bar: !document.querySelector(".site-bar")?.hidden, tray: getComputedStyle(document.querySelector(".tray")).visibility } : null;
});
// Trees: none left standing inside the plot's fence (they step aside from it as from track, or go).
await e2e.frames(p);
const treesIn = await p.evaluate(async () => {
  const w = window.woodrail;
  const { inFootprint } = await import("/src/props/placement.ts");
  const plan = [...w.world.economy.grandPlans.values()].find((g) => g.id === "exhibition");
  const q = w.world.props.get(plan.prop);
  const fp = w.interaction.siteMove(plan.prop)?.fp;
  const a = w.landscapeView.treeAnim;
  if (!fp || !a) return null;
  const at = (t) => inFootprint(fp, q, t.x, t.z);
  return { grew: a.to.length, inside: a.to.filter((t) => t.s > 0 && at(t)).length };
});
check("2. no tree stands inside the plot", treesIn && treesIn.inside === 0, JSON.stringify(treesIn));
check("2. …where the finger left it, no longer a draft (saved), the bar gone and the tray back", builtAt && Math.hypot(builtAt.x - s4.at.x, builtAt.z - s4.at.z) < 1 && !builtAt.draft && builtAt.saved && !builtAt.bar && builtAt.tray === "visible", JSON.stringify(builtAt));
site = { x: started.prop?.x ?? 0, z: started.prop?.z ?? 0 };
await shot("2-after-build");
const card2 = await p.evaluate(() => ({ open: window.woodrail.hud.depotCardOpen, depot: window.woodrail.interaction.openDepotId, next: document.querySelector(".town-card .town-next")?.textContent ?? null, now: document.querySelector('.grand-ticket[data-grand="exhibition"] .grand-stages li.now')?.textContent ?? null }));
check("2. the card says stage 1 of 4, the foundations under way", /stage 1 of 4/.test(card2.next ?? "") && /foundations/.test(card2.now ?? ""), JSON.stringify(card2));

await lookAtSite();
await shot("3-stage-0");

// ---- 2b. The site moved by a finger (spec 2026-11-22-grand-placement.md, step 1) ---------------------------------------
const site0 = await siteNow();
const target = await clearSpotNear(site0);
check("2b. there's a clear spot by Larkfield to move the plot to", !!target, JSON.stringify(target));
site = { x: (site0.x + (target?.x ?? site0.x)) / 2, z: (site0.z + (target?.z ?? site0.z)) / 2 };
await lookAtSite(1500);
await said();
const moved = await siteDrag({ to: target });
const site1 = await siteNow();
check("2b. a finger resting on the plot takes hold of it, whole (its city's rule), green where it's going", moved.kind === "drag-prop" && moved.site && moved.blocked === null, JSON.stringify(moved));
check("2b. let go, the plot stands there (the same project's prop)", site1.prop === site0.prop && Math.hypot(site1.x - target.x, site1.z - target.z) < 10, JSON.stringify({ site0, site1, target }));
await shot("2b-moved");
const undone = await undoButton("Undo");
await frames();
const site2 = await siteNow();
check("2b. Undo puts it back where it was", undone && site2.x === site0.x && site2.z === site0.z, JSON.stringify(site2));
const redone = await undoButton("Redo");
await frames();
const site3 = await siteNow();
check("2b. Redo moves it again", redone && site3.x === site1.x && site3.z === site1.z, JSON.stringify(site3));
// Refused: onto Larkfield's station (track and the station), and onto the tray (never into the toy box).
const stationAt = await p.evaluate((id) => window.woodrail.world.layout.getPiece(id).pose, town.station);
// (Both in view, as for the first move: with the station off the screen the finger ends at its edge, the view pans on
// under it, and the plot is let go wherever that brought it, often on clear ground. 3 runs in 4 on a 16-core Mac.)
site = { x: (site1.x + stationAt.x) / 2, z: (site1.z + stationAt.z) / 2 };
await lookAtSite(1500);
await said();
const onStation = await siteDrag({ to: { x: stationAt.x, z: stationAt.z } });
const site4 = await siteNow();
const told4 = await said();
check("2b. held over the station it's red, told why, and let go there it stays where it was", onStation.blocked !== null && told4.length > 0 && site4.x === site1.x && site4.z === site1.z, JSON.stringify({ onStation, told4, site4 }));
// (The view back on the site.)
site = { x: site1.x, z: site1.z };
await lookAtSite(1500);
const tray = await p.evaluate(() => {
  const r = document.querySelector(".tray")?.getBoundingClientRect();
  return r ? [r.left + r.width / 2, r.top + Math.min(40, r.height / 2)] : null;
});
const onTray = tray ? await siteDrag({ toScreen: tray }) : null;
const site5 = await siteNow();
const told5 = await said();
check("2b. let go on the tray, it isn't put in the box: back where it stood, told so", !!tray && site5.prop === site0.prop && site5.x === site1.x && site5.z === site1.z && told5.some((m) => /stay on the map/.test(m)), JSON.stringify({ onTray, told5, site5 }));


const stages = await p.evaluate(async () => {
  const { grandOf } = await import("/src/game/grand.ts");
  return grandOf("exhibition").stages.map((s) => ({ name: s.name, goods: s.goods }));
});
const levelsBefore = await levels();
for (const [i, stage] of stages.entries()) {
  const before = await growthNow();
  const results = [];
  for (const [kind, n] of Object.entries(stage.goods)) results.push({ kind, ...(await bring(kind, n)) });
  await p.waitForFunction((s) => ([...window.woodrail.world.economy.grandPlans.values()].find((g) => g.id === "exhibition")?.stage ?? 0) > s, i, { timeout: 30000 }).catch(() => console.log(`(stage ${i + 1} not done within 30 s)`));
  await e2e.frames(p);
  await closeSheets();
  const now = await p.evaluate(() => {
    const w = window.woodrail;
    const plan = [...w.world.economy.grandPlans.values()].find((g) => g.id === "exhibition");
    return { stage: plan.stage, asset: w.world.props.get(plan.prop)?.asset };
  });
  check(`3. trains brought ${stage.name.toLowerCase()}'s goods`, results.every((r) => r.brought === stage.goods[r.kind]), JSON.stringify(results));
  check(`3. ${stage.name} done: stage ${i + 1} of 4, the site shows it`, now.stage === i + 1 && now.asset === `grand-exhibition-${i + 1}`, JSON.stringify(now));
  if (i < stages.length - 1) {
    const after = await growthNow();
    const counted = Object.keys(stage.goods).filter((k) => (after[k] ?? 0) !== (before[k] ?? 0));
    check(`3. ${stage.name}'s goods went into it, not toward Larkfield's growth`, counted.length === 0, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  }
  await lookAtSite();
  await shot(`3-stage-${i + 1}`);
}

// ---- 4. The payoff: earned, and every town grows a step ---------------------------------------------------------------
await e2e.until(p, () => window.woodrail.stickers().ids().includes("grand-exhibition"), null, 30000);
await e2e.frames(p);
await closeSheets();
const levels1 = await levels();
const grew = levels1.filter((t) => t.id !== town.id).map((t) => t.level - levelsBefore.find((x) => x.id === t.id).level);
check("4. every other town grew a level", grew.length > 0 && grew.every((d) => d === 1), JSON.stringify({ before: levelsBefore, after: levels1 }));
const lark0 = levelsBefore.find((t) => t.id === town.id);
const lark1 = levels1.find((t) => t.id === town.id);
check("4. Larkfield's next star is a quarter filled (or more)", lark1.level > lark0.level || lark1.fill >= lark0.fill + 0.2, `${JSON.stringify(lark0)} → ${JSON.stringify(lark1)}`);
const news = await p.evaluate(() => (window.woodrail.journal.toJSON().entries ?? []).map((e) => e.text).slice(0, 12));
check("4. the News says it opened", news.some((t) => /Great Exhibition opens/.test(t)), JSON.stringify(news.slice(0, 5)));
const sticker = await p.evaluate(() => window.woodrail.stickers().ids());
check("4. its sticker is earned", sticker.includes("grand-exhibition"), JSON.stringify(sticker));
await openJournal();
await tap('.goals-tab[aria-label="Achievements"]');
const r4 = await row();
check("4. the Achievements tab: ✓ Earned, all four stages", !!r4 && r4.got && /Earned/.test(r4.text) && r4.pips === "●●●●", JSON.stringify(r4));
await shot("4-earned");
await p.evaluate(() => document.querySelector(".goals-close")?.click());

// ---- 5. Idle frames, then a reload ----------------------------------------------------------------------------------
await lookAtSite(900);
await shot("5-finished");
const idle = await p.evaluate(async () => {
  const w = window.woodrail;
  await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
  const n0 = w.framesDrawn;
  await new Promise((r) => setTimeout(r, 3000));
  return w.framesDrawn - n0;
});
check("5. 0 frames drawn idle with the finished hall in view", idle === 0, `${idle} frames`);
await p.reload();
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
const back = await p.evaluate(async () => {
  const w = window.woodrail;
  const plan = [...w.world.economy.grandPlans.values()].find((g) => g.id === "exhibition");
  const q = plan ? w.world.props.get(plan.prop) : null;
  return { stage: plan?.stage, asset: q?.asset ?? null, x: q?.x, z: q?.z };
});
check("5. after a reload: the hall where the finger moved it", back.x === site.x && back.z === site.z, JSON.stringify({ back, site }));
const levels2 = await levels();
check("5. after a reload: the finished hall, earned", back.stage === 4 && back.asset === "grand-exhibition-4", JSON.stringify(back));
check("5. after a reload: the towns as big as they grew", JSON.stringify(levels2.map((t) => t.level)) === JSON.stringify(levels1.map((t) => t.level)), `${JSON.stringify(levels1)} → ${JSON.stringify(levels2)}`);


  exhibitionDone = true;
});

/**
 * The projects' group run without the exhibition's before it on this page (alone: E2E_ONLY, a shard, a retry): a new
 * game with Larkfield a City ★ (the prepared map `city`), and the Great Exhibition built in it by taps and trains (the map's projects
 * count toward the sixth's price in section 10). Setup, but by the same steps section 2-3 checks.
 */
async function cityMap() {
  if (p) await e2e.close(p);
  p = await e2e.page({ goto: false });
  cdp = await p.context().newCDPSession(p);
  // (The prepared map with Larkfield a City ★ and no track laid: tools/e2e/maps/city.txt.)
  await e2e.openMap(p, "city");
  town = await p.evaluate(() => {
    const w = window.woodrail;
    const t = w.world.landscape.towns[0];
    return { id: t.id, name: t.name, station: w.world.stations.get(t.id), depot: w.world.economy.depotAtPiece(w.world.stations.get(t.id)).id };
  });
}
async function projectsSetup() {
  await cityMap();
  await specialise(town, "market", "(setup) Larkfield");
  await buildByTrain(town, "exhibition", "(setup) the Great Exhibition", 1000);
  await closeSheets();
}

suite.add("projects", async () => {
  if (!exhibitionDone) await projectsSetup();

// 6. The Royal Train in Elderwick: finished, it's in the toy box (a tray tile on the Trains tab), the only train in that
//    look.
const t1 = await cityStar(1);
await buildByTrain(t1, "royal-train", "6. Royal Train");
const royal = await p.evaluate(() => {
  const w = window.woodrail;
  const pr = w.progress();
  return { look: pr.owned.get("look:royal") ?? 0, tile: [...document.querySelectorAll(".tray-item, .tray button")].some((e) => /Royal Train/.test(e.getAttribute("aria-label") ?? e.textContent ?? "")) };
});
check("6. Royal Train: finished, it's given into the toy box", royal.look === 1, JSON.stringify(royal));
// (Its saloons are coaches: shown once coaches are known, as any coach is. A player has them long before a City ★:
// learned here as setup.)
await p.evaluate(() => window.woodrail.learn("passengers"));
await closeSheets();
const royalTile = await trainTile("Royal Train");
check("6. Royal Train: its tile is on the Trains tab", !!royalTile, JSON.stringify(royalTile));
await closeSheets();

// 6b. The Royal shed (user requests 2026-11-29): given with the Royal Train, dragged from the tray onto
//     open ground by Elderwick (the Industries tab's Stations shelf, as Grand Central's); laid, the Royal Train stands on its road, coupled (engine and two saloons, royal);
//     joined to the line and on a line (setup: the game's own planner and a line, named shortcuts), it runs; its
//     saloon's riders pay 3× the plain fare. Its card's To the shed by a tap: off the track and its line. A reload: still
//     in the shed. A tap on the shed: its card's Bring out, the train back on the shed's road, its name and line kept.
const shedTile = async () => {
  for (let attempt = 0; attempt < 3; attempt++) {
    // (Taps, as a finger: the tab, then the shelf.)
    for (const [selector, text] of [[".tabs button", "Industries"], [".tray-item.tray-group", "Stations"]]) {
      const at = await p.evaluate(
        ({ selector, text }) => {
          const el = [...document.querySelectorAll(selector)].find((e) => e.textContent.trim().startsWith(text) && e.getBoundingClientRect().width > 0);
          if (!el) return null;
          el.scrollIntoView({ inline: "center" });
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        },
        { selector, text },
      );
      if (at) await p.touchscreen.tap(at.x, at.y);
      await e2e.frames(p);
    }
    const at = await p.evaluate(() => {
      const el = document.querySelector(".tray-item[data-key='piece:kit-royal-shed']");
      if (!el) return null;
      el.scrollIntoView({ inline: "center" });
      const r = el.getBoundingClientRect();
      return r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    if (at) return at;
  }
  return null;
};
const shedOwned = await p.evaluate(() => window.woodrail.progress().owned.get("piece:kit-royal-shed") ?? 0);
check("6b. Royal shed: given with the Royal Train, in the toy box", shedOwned === 1, String(shedOwned));
await closeSheets();
await p.evaluate(() => window.woodrail.hud.hideCards?.());
const shedSpot = await p.evaluate((townId) => {
  const w = window.woodrail;
  const st = w.layout.getPiece(w.world.stations.get(townId)).pose;
  for (let r = 360; r <= 1400; r += 72)
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const x = Math.round((st.x + Math.cos(a) * r) / 6) * 6;
      const z = Math.round((st.z + Math.sin(a) * r) / 6) * 6;
      const near = [[0, 0], [36, 0], [-36, 0], [0, 36], [0, -36]];
      if (near.every(([dx, dz]) => w.interaction.placeWhy("kit-royal-shed", { x: x - 160 + dx, z: z + dz, heading: 0 }, 0, -1) === null)) return { x, z };
    }
  return null;
}, t1.id);
check("6b. Royal shed: a clear spot for it by Elderwick", !!shedSpot, JSON.stringify(shedSpot));
if (shedSpot) {
  await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 1500, { duration: 0.1, phi: 0.9 }), shedSpot);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await settle();
  const from = await shedTile();
  const shelves = from ? "" : await p.evaluate(() => [...document.querySelectorAll(".tray-item")].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.dataset.key ?? e.textContent.trim().slice(0, 20)).join(" | "));
  check("6b. Royal shed: its tile on the Industries tab's Stations shelf", !!from, shelves);
  if (from) {
    const to = await p.evaluate((v) => {
      const w = window.woodrail;
      const c = new w.camera.position.constructor(v.x, 0, v.z).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
    }, shedSpot);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await mouseMoves(p, steps([from.x, from.y], [to.x, to.y], 24));
    await e2e.frames(p);
    await p.mouse.up();
  }
}
await p.waitForFunction(() => window.woodrail.world.sim.trains && [...window.woodrail.sim.trains()].some((t) => t.cars.some((c) => c.kind === "engine" && window.woodrail.sim.lookOf(c.id) === "royal")), null, { timeout: 20000 }).catch(() => {});
await e2e.frames(p);
const out1 = await p.evaluate(async () => {
  const { royalEngine, shedPiece } = await import("/src/game/royal.ts");
  const w = window.woodrail;
  const shed = shedPiece(w.world);
  const e = royalEngine(w.world);
  const t = e === -1 ? null : w.sim.findCar(e).train;
  return { shed, engine: e, cars: t ? t.cars.map((c) => `${c.kind}:${w.sim.lookOf(c.id)}`) : [], onShed: !!t && t.bogies.every((b) => b.pieceId === shed), toasts: window.__toasts?.slice(-3) ?? [] };
});
check("6b. Royal shed: laid, the Royal Train stands on its road, coupled", out1.shed !== -1 && out1.onShed && JSON.stringify(out1.cars) === JSON.stringify(["engine:royal", "passenger:royal", "passenger:royal"]), JSON.stringify(out1));
await shot("royal-shed-out");
// Setup (named shortcuts): the shed joined to Elderwick's line by the game's own planner, a line Elderwick ↔ Larkfield.
const joined = await p.evaluate(async ({ t1, town, shed }) => {
  const { play } = await import("/src/play/player.ts");
  const { rulesFor } = await import("/src/play/rules.ts");
  const { connectorRef } = await import("/src/track/layout.ts");
  const { createLine, joinLine } = await import("/src/game/lines.ts");
  const { royalEngine } = await import("/src/game/royal.ts");
  const w = window.woodrail;
  let ok = false;
  // (The shed has one connector, its road's open end: 0. The planner lays from an open end of the track by Elderwick to
  // it: a goal piece counts as reached once any of its ends is joined, so it's the shed's, its only one.)
  const mouth = connectorRef(shed, 0);
  const at = w.layout.worldConnector(mouth, { x: 0, z: 0, heading: 0, y: 0 });
  const near = [];
  w.layout.queryFreeConnectors(at.x, at.z, 1600, near);
  const d = (ref) => {
    const c = w.layout.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0 });
    return Math.hypot(c.x - at.x, c.z - at.z);
  };
  const starts = near.filter((r) => Math.floor(r / 8) !== shed).sort((a, b) => d(a) - d(b)).slice(0, 8);
  const tried = [];
  for (const from of starts) {
    if (w.layout.joinedConnector(mouth) !== -1) break;
    if (w.layout.joinedConnector(from) !== -1) continue;
    const before = new Set(w.layout.pieceIds());
    const r = play(w.world.layout, w.editor(), from, mouth, { blocked: rulesFor(w.world), maxPieces: 200, fiddle: 3 });
    tried.push(`${from}:${r.how}`);
    if (r.ok) {
      ok = true;
      break;
    }
    for (const id of [...w.layout.pieceIds()].filter((id) => !before.has(id)).reverse()) w.editor().remove(id);
  }
  w.trackChanged();
  const e = w.world.economy;
  const a = e.depotAtPiece(w.world.stations.get(t1.id));
  const b = e.depotAtPiece(w.world.stations.get(town.id));
  const line = createLine(e, [{ depotId: a.id, action: "auto" }, { depotId: b.id, action: "auto" }]);
  const engine = royalEngine(w.world);
  joinLine(e, engine, line.id);
  w.sim.setName(engine, "Sovereign");
  return { ok: ok && w.layout.joinedConnector(connectorRef(shed, 0)) !== -1, line: line.id, engine, tried, free: near.length, mouth: { x: Math.round(at.x), z: Math.round(at.z), h: +at.heading.toFixed(2) } };
}, { t1, town, shed: out1.shed });
check("6b. (setup) the shed joined to Elderwick's line, the Royal Train on a line", joined.ok, JSON.stringify(joined));
// It runs: its lever on, the game's ticks (as e2e:circus's harness shortcut), off the shed's road.
const ran = await p.evaluate(({ engine, shed }) => {
  const w = window.woodrail;
  w.sim.setLever(engine, 1);
  w.paused = true;
  for (let i = 0; i < 120 * 40; i++) {
    w.sim.tick();
    w.economy.tick();
  }
  w.paused = false;
  const t = w.sim.findCar(engine).train;
  const ends = [0, 1].map((i) => w.layout.joinedConnector(shed * 8 + i));
  return { off: t.bogies.some((b) => b.pieceId !== shed), speed: w.sim.topSpeed(t), lever: t.cars.map((c) => c.lever), at: t.bogies.map((b) => `${b.pieceId}:${Math.round(b.s)}`), ends, line: w.world.economy.lineIdOf.get(engine), why: document.querySelector(".engine-card .why, .engine-card .status")?.textContent ?? "" };
}, { engine: joined.engine, shed: out1.shed });
check("6b. the Royal Train runs its line, off the shed's road", ran.off && ran.speed > 0, JSON.stringify(ran));
// The payoff: a rider off its royal saloon pays 3× the plain fare (the economy's own hook, as a rider getting off).
const royalFare = await p.evaluate(async ({ engine, t1, town }) => {
  const { fareFor } = await import("/src/game/passengers.ts");
  const w = window.woodrail;
  const e = w.world.economy;
  const saloon = w.sim.findCar(engine).train.cars.find((c) => c.kind === "passenger").id;
  const from = e.depotAtPiece(w.world.stations.get(t1.id));
  const to = e.depotAtPiece(w.world.stations.get(town.id));
  const plain = fareFor(w.world, from, to, -1);
  const c0 = w.progress().coins;
  e.onAlight(from, to, saloon);
  return { plain, paid: w.progress().coins - c0 };
}, { engine: joined.engine, t1, town });
check("6b. the payoff: a royal saloon's rider pays 3× the plain fare", royalFare.paid === 3 * royalFare.plain && royalFare.plain > 0, JSON.stringify(royalFare));
// To the shed, by a tap on its card (stopped first, as its card asks).
// The idle frames as the check after To the shed counts them (cards closed, waited out, 4 s counted).
const idleFrames = (paused) => p.evaluate(async (paused) => {
  const w = window.woodrail;
  if (paused) w.paused = true;
  await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
  // (Stored, its engine and saloons are back on the tray: their tiles' pictures are drawn once; and its toast goes.
  // Waited out: the toast gone, then 2 s with nothing drawn, at most 15 s.)
  for (let t = 0; t < 10000 && document.querySelector(".toast.show"); t += 250) await new Promise((r) => setTimeout(r, 250));
  let last = w.framesDrawn;
  for (let still = 0, t = 0; still < 2000 && t < 15000; t += 250) {
    await new Promise((r) => setTimeout(r, 250));
    still = w.framesDrawn === last ? still + 250 : 0;
    last = w.framesDrawn;
  }
  const n0 = w.framesDrawn;
  const at = [];
  for (let t = 0; t < 4000; t += 100) {
    await new Promise((r) => setTimeout(r, 100));
    if (w.framesDrawn !== n0 + at.length) at.push(t);
  }
  if (paused) w.paused = false;
  return { frames: w.framesDrawn - n0, at, toast: document.querySelector(".toast.show")?.textContent ?? "" };
}, paused);
// (Before: the Royal Train standing on its line, the same count, to tell what storing it adds.)
await p.evaluate((engine) => {
  const w = window.woodrail;
  w.sim.setLever(engine, 0);
  for (let i = 0; i < 120 * 6; i++) w.sim.tick();
  w.hud.hideCards?.();
}, joined.engine);
// (Playing, a line between two towns draws now and then: people come to its stations. So the check's count is paused,
// where nothing changes; playing, the counts before and after are printed beside it.)
const idleOut = { playing: await idleFrames(false), paused: await idleFrames(true) };
console.log(`6b. (before) idle frames with the Royal Train standing on its line: ${JSON.stringify(idleOut)}`);
await p.evaluate((engine) => window.woodrail.interaction.openEngineCard(engine), joined.engine);
await e2e.until(p, () => !!document.querySelector(".engine-card .to-shed"), null, 20000);
const toShedBtn = await p.evaluate(() => {
  const b = document.querySelector(".engine-card .to-shed");
  return b ? { text: b.textContent, hidden: b.hidden, h: b.offsetHeight, refused: b.classList.contains("refused") } : null;
});
check("6b. its card's 👑 To the shed (44 px)", toShedBtn && !toShedBtn.hidden && toShedBtn.text === "👑 To the shed" && toShedBtn.h >= 44 && !toShedBtn.refused, JSON.stringify(toShedBtn));
await tap(".engine-card .to-shed");
await e2e.until(p, () => window.woodrail.world.economy.royalShed?.name === "Sovereign" && !document.querySelector(".engine-card .to-shed:not([hidden])"), null, 20000);
const stored = await p.evaluate(async () => {
  const { royalEngine, inShed } = await import("/src/game/royal.ts");
  const w = window.woodrail;
  return { engine: royalEngine(w.world), inShed: inShed(w.world, w.progress()), kept: w.world.economy.royalShed, onLine: [...w.world.economy.lineIdOf.values()] };
});
check("6b. tapped: the Royal Train in its shed, off the track and its line, its name and line kept", stored.engine === -1 && stored.inShed && stored.kept?.name === "Sovereign" && stored.kept?.line === joined.line, JSON.stringify(stored));
// Idle with it stored: nothing drawn.
const idleShed = { paused: await idleFrames(true), playing: await idleFrames(false) };
check("6b. 0 frames drawn idle (paused) with the Royal Train stored", idleShed.paused.frames === 0, JSON.stringify({ stored: idleShed, before: idleOut }));
// A reload: still in the shed.
await p.reload();
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click());
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.evaluate(() => {
  const hud = window.woodrail.hud;
  const toast = hud.toast.bind(hud);
  window.__toasts = [];
  hud.toast = (m, ...a) => {
    window.__toasts.push(m);
    return toast(m, ...a);
  };
});
const afterReload = await p.evaluate(async () => {
  const { royalEngine, inShed, shedPiece } = await import("/src/game/royal.ts");
  const w = window.woodrail;
  return { engine: royalEngine(w.world), inShed: inShed(w.world, w.progress()), shed: shedPiece(w.world), kept: w.world.economy.royalShed };
});
check("6b. after a reload: still in its shed", afterReload.engine === -1 && afterReload.inShed && afterReload.kept?.name === "Sovereign", JSON.stringify(afterReload));
// A tap on the shed: its card's Bring out.
const shedAt = await p.evaluate((shed) => {
  const w = window.woodrail;
  const pose = w.layout.getPiece(shed).pose;
  const mid = { x: pose.x + Math.cos(pose.heading) * 220, z: pose.z + Math.sin(pose.heading) * 220 };
  return mid;
}, afterReload.shed);
await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 900, { duration: 0.1, phi: 0.95 }), shedAt);
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
await settle();
for (let attempt = 0; attempt < 3 && !(await p.evaluate(() => !document.querySelector(".piece-card")?.hidden)); attempt++) {
  const sc = await p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, 6, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
  }, shedAt);
  await p.touchscreen.tap(sc.x, sc.y + attempt * 6);
  await e2e.until(p, () => !document.querySelector(".piece-card")?.hidden, null, 3000);
}
const bringBtn = await p.evaluate(() => {
  const b = document.querySelector(".piece-card .bring-out");
  return b ? { text: b.textContent, hidden: b.hidden, h: b.offsetHeight } : null;
});
check("6b. a tap on the shed: its card's 👑 Bring out the Royal Train (44 px)", bringBtn && !bringBtn.hidden && bringBtn.text === "👑 Bring out the Royal Train" && bringBtn.h >= 44, JSON.stringify(bringBtn));
await tap(".piece-card .bring-out");
await e2e.until(p, () => [...window.woodrail.sim.trains()].some((t) => t.cars.some((c) => c.kind === "engine" && window.woodrail.sim.lookOf(c.id) === "royal")), null, 20000);
const back2 = await p.evaluate(async (line) => {
  const { royalEngine, shedPiece } = await import("/src/game/royal.ts");
  const w = window.woodrail;
  const e = royalEngine(w.world);
  const t = e === -1 ? null : w.sim.findCar(e).train;
  return { engine: e, name: e === -1 ? "" : w.sim.nameOf(e), line: e === -1 ? null : w.world.economy.lineIdOf.get(e) ?? null, wantLine: line, onShed: !!t && t.bogies.every((b) => b.pieceId === shedPiece(w.world)), cars: t?.cars.length ?? 0 };
}, joined.line);
check("6b. tapped: the Royal Train out on the shed's road, coupled, its name and line kept", back2.engine !== -1 && back2.onShed && back2.cars === 3 && back2.name === "Sovereign" && back2.line === back2.wantLine, JSON.stringify(back2));
await shot("royal-shed-back");
await p.evaluate(() => window.woodrail.hud.hideCards?.());
// (Setup for what follows, not tested here: the Royal Train taken off its line and stood, so its fares don't move the
// coins the later sections count.)
await p.evaluate(async (engine) => {
  const { takeOffLine } = await import("/src/game/lines.ts");
  const w = window.woodrail;
  takeOffLine(w.world.economy, engine);
  w.sim.setLever(engine, 0);
}, back2.engine);

// 7. The Cathedral: glass among its goods (the Glassworks on the Mines & works shelf once learned); finished, every town
//    needs a tenth fewer goods to grow.
const t2 = await cityStar(2);
await p.evaluate(() => window.woodrail.learn("glassworks"));
const wantsBefore = await p.evaluate(async (id) => (await import("/src/game/town-life.ts")).statusOf(window.woodrail.world, id).wants, town.id);
await buildByTrain(t2, "cathedral", "7. Cathedral");
const wantsAfter = await p.evaluate(async (id) => (await import("/src/game/town-life.ts")).statusOf(window.woodrail.world, id).wants, town.id);
const cut = Object.keys(wantsBefore).every((k) => wantsAfter[k] === Math.max(1, Math.ceil(wantsBefore[k] * 0.9 - 1e-9)));
check("7. Cathedral: finished, Larkfield needs a tenth fewer of each good to grow", cut, `${JSON.stringify(wantsBefore)} → ${JSON.stringify(wantsAfter)}`);
const glassTile = await p.evaluate(async () => {
  const { trayTabs } = await import("/src/ui/tray-catalogue.ts");
  return trayTabs("game").flatMap((t) => t.groups.flatMap((g) => g.items)).some((i) => i.kind === "piece" && i.type === "depot-glassworks");
});
check("7. the Glassworks is on the tray", glassTile);

// 8. The World's Fair wheel: finished, its tickets pay 60 coins as a month passes.
const t3 = await cityStar(3);
await specialise(t3, "resort", "8. its city");
await buildByTrain(t3, "ferris-wheel", "8. Ferris wheel");
// The wheel turns, slowly, while it's in view (ambient motion: frames at the ambient rate), and stands still paused.
await lookAtSite(900);
await shot("ferris-wheel-turning");
const turning = await p.evaluate(async () => {
  const w = window.woodrail;
  w.turbinesView.calm = false;
  const a0 = w.turbinesView.time ?? 0;
  const n0 = w.framesDrawn;
  // (Two of its frames, waited for up to 30 s: a frame takes a second or two under SwiftShader, more on a loaded box,
  // and 2.5 s of the clock caught one or two, or, under load, none.)
  for (let t = 0; t < 30000 && w.framesDrawn - n0 < 2; t += 250) await new Promise((r) => setTimeout(r, 250));
  const running = w.framesDrawn - n0;
  w.paused = true;
  // (The frame under way when it paused let finish: two animation frames, then till the count stands still for a
  // second (up to 10 s). A frame takes a second or two under SwiftShader on a loaded box: one begun as it paused once
  // landed in the count after a fixed 600 ms.)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (let last = -1, still = 0, t = 0; still < 1000 && t < 10000; t += 250) {
    await new Promise((r) => setTimeout(r, 250));
    still = w.framesDrawn === last ? still + 250 : 0;
    last = w.framesDrawn;
  }
  const n1 = w.framesDrawn;
  await new Promise((r) => setTimeout(r, 2500));
  const paused = w.framesDrawn - n1;
  w.paused = false;
  return { running, paused, turned: (w.turbinesView.time ?? 0) - a0 };
});
check("8. Ferris wheel: it turns in view (frames drawn), and draws nothing paused", turning.running > 0 && turning.paused === 0 && turning.turned > 0, JSON.stringify(turning));
const coinsW0 = await p.evaluate(() => window.woodrail.progress().coins);
await p.evaluate(async () => {
  const { MONTH_S } = await import("/src/game/calendar.ts");
  window.woodrail.simSeconds += MONTH_S;
});
await e2e.until(p, (c) => window.woodrail.progress().coins >= c + 60, coinsW0, 30000);
const coinsW1 = await p.evaluate(() => window.woodrail.progress().coins);
check("8. Ferris wheel: a month on, its tickets pay 60 coins", coinsW1 - coinsW0 >= 60, `${coinsW0} → ${coinsW1}`);
await openJournal();
await tap('.goals-tab[aria-label="Achievements"]');
const earnedAll = await p.evaluate(() => [...document.querySelectorAll(".ach-item.got .ach-row")].map((r) => r.dataset.id));
check("8. the Achievements tab: four earned", ["exhibition", "cathedral", "royal-train", "ferris-wheel"].every((id) => earnedAll.includes(id)), JSON.stringify(earnedAll));
await shot("8-achievements");
await p.evaluate(() => document.querySelector(".goals-close")?.click());

// ---- 9. Grand Central: its kit given into the tray, found from its toast, put on the map by Larkfield and on a line ----
await p.evaluate(() => {
  const w = window.woodrail;
  w.progress().coins = Math.max(w.progress().coins, 1500);
  w.hud.setCoins(w.progress().coins);
});
await closeSheets();
// (The toasts recorded again: a reload since took the recorder away.)
await p.evaluate(() => {
  if (window.__said) return;
  const h = window.woodrail.hud;
  window.__said = [];
  const f = h.toast.bind(h);
  h.toast = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
});
await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
await cardUp();
check("9. Grand Central: Larkfield's card offers it", (await p.evaluate(() => !!document.querySelector('.grand-tile.build[data-grand="central"]'))) === true);
// (As the other projects: a sheet come up late over the card (the wheel's month on) is shut, and the tap made again.)
for (let attempt = 0; attempt < 2; attempt++) {
  if (attempt > 0) {
    await closeSheets();
    await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
    await cardUp();
  }
  await startOnCard("central");
  if (await p.waitForFunction(() => [...window.woodrail.world.economy.grandPlans.values()].some((g) => g.id === "central"), null, { timeout: 30000 }).then(() => true, () => false)) break;
}
const kitOwned = await p.evaluate(() => window.woodrail.progress().owned.get("piece:kit-grand-central-1") ?? 0);
check("9. Grand Central: Build gives its kit, a tile in the tray", kitOwned === 1, String(kitOwned));
// Where it is, said in the tray's own words, and a tap there to see it (a user, 2026-11-30: "it said it was 'in my toy
// box', but I don't see it"). The card says what's next.
const startSaid = (await said()).find((m) => m.includes("Grand Central is in")) ?? "";
check("9. …its toast says where it is, in the tray's words (Industries tab, Stations; no \"toy box\")", startSaid.includes("in the tray, Industries tab, Stations") && !/toy box/i.test(startSaid), startSaid);
const centralNote = () => p.evaluate(() => document.querySelector('.grand-tile[data-grand="central"] .grand-foot-note')?.textContent ?? "");
await p.evaluate(() => window.woodrail.hud.hideCards?.());
{
  // (It follows "planned for Larkfield": waited for.)
  await p.waitForFunction(() => [...document.querySelectorAll(".toast")].some((x) => x.textContent.includes("Grand Central is in") && x.getBoundingClientRect().width > 0), null, { timeout: 15000 }).catch(() => {});
  const toastAt = await p.evaluate(() => {
    const t = [...document.querySelectorAll(".toast")].find((x) => x.textContent.includes("Grand Central is in") && x.getBoundingClientRect().width > 0);
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  if (toastAt) await p.touchscreen.tap(toastAt.x, toastAt.y);
  await e2e.until(p, () => document.querySelector(".tray-item[data-key='piece:kit-grand-central-1']")?.getBoundingClientRect().width > 0, null, 10000);
  const shown = await p.evaluate(() => {
    const el = document.querySelector(".tray-item[data-key='piece:kit-grand-central-1']");
    const r = el?.getBoundingClientRect();
    return { tile: !!r && r.width > 0, ringed: !!el?.classList.contains("attention"), toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent.slice(0, 40)) };
  });
  check("9. …a tap on the toast opens the tray there: Grand Central's tile on show, ringed till it's placed", !!toastAt && shown.tile && shown.ringed, JSON.stringify({ toast: !!toastAt, ...shown }));
  await shot("central-toast-tray");
}
await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
await cardUp();
{
  const next = await centralNote();
  check("9. …its card says what's next: place it by Larkfield's line, from the tray's Industries tab, Stations", next.startsWith("Place Grand Central by") && next.includes("Industries tab, Stations"), next);
}
await p.evaluate(() => window.woodrail.hud.hideCards?.());
// The Industries tab's Stations shelf: the kit there.
const clickText = async (selector, text) => {
  const at = await p.evaluate(
    ({ selector, text }) => {
      const el = [...document.querySelectorAll(selector)].find((e) => e.textContent.trim().startsWith(text) && e.getBoundingClientRect().width > 0);
      if (!el) return null;
      el.scrollIntoView({ inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    { selector, text },
  );
  if (at) await p.touchscreen.tap(at.x, at.y);
  await e2e.frames(p);
  return !!at;
};
await clickText(".tabs button", "Industries");
await clickText(".tray-item.tray-group", "Stations");
const kitTile = await p.evaluate(() => !!document.querySelector(".tray-item[data-key='piece:kit-grand-central-1']"));
check("9. Grand Central: its tile on the Industries tab's Stations shelf", kitTile);
await shot("central-tray");
// A clear spot by Larkfield for it, by the game's own drop rule (`placeWhy`): its middle, for the drag.
const spot = await p.evaluate((townId) => {
  const w = window.woodrail;
  const t = w.world.landscape.towns.find((x) => x.id === townId);
  const st = w.layout.getPiece(w.world.stations.get(townId)).pose;
  for (let r = 300; r <= 1500; r += 72)
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const x = Math.round((st.x + Math.cos(a) * r) / 6) * 6;
      const z = Math.round((st.z + Math.sin(a) * r) / 6) * 6;
      const pose = { x: x - 108, z: z - 72, heading: 0 };
      if (Math.hypot(x - t.centre.x, z - t.centre.z) > 1200) continue;
      // (Room round it too: a drag lets go a few mm off the spot, and a project's plot may stand near.)
      const near = [[0, 0], [36, 0], [-36, 0], [0, 36], [0, -36]];
      if (near.every(([dx, dz]) => w.interaction.placeWhy("kit-grand-central-1", { ...pose, x: pose.x + dx, z: pose.z + dz }, 0, -1) === null)) return { x, z };
    }
  return null;
}, town.id);
check("9. Grand Central: there's a clear spot for it by Larkfield", !!spot, JSON.stringify(spot));
let from = null;
if (spot) {
  await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 1500, { duration: 0.1, phi: 0.9 }), spot);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await settle();
  // (The shelf opened again till the tile shows: the tab redraws itself once its prop shelves come in.)
  for (let attempt = 0; attempt < 3 && !from; attempt++) {
    await clickText(".tabs button", "Industries");
    await clickText(".tray-item.tray-group", "Stations");
    from = await p.evaluate(() => {
      const el = document.querySelector(".tray-item[data-key='piece:kit-grand-central-1']");
      if (!el) return null;
      el.scrollIntoView({ inline: "center" });
      const r = el.getBoundingClientRect();
      return r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
  }
}
if (spot && from) {
  const to = await p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, 0, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
  }, spot);
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await mouseMoves(p, steps([from.x, from.y], [to.x, to.y], 24));
  await e2e.frames(p);
  await p.mouse.up();
  await e2e.until(p, () => window.woodrail.layout.pieceIds().some((id) => window.woodrail.layout.getPiece(id).type === "kit-grand-central-1"), null, 15000);
}
const placed = await p.evaluate(() => {
  const w = window.woodrail;
  const id = w.layout.pieceIds().find((i) => w.layout.getPiece(i).type.startsWith("kit-grand-central-"));
  const d = id === undefined ? null : w.world.economy.depotAtPiece(id);
  return id === undefined ? null : { id, type: w.layout.getPiece(id).type, pose: w.layout.getPiece(id).pose, town: d?.townId ?? null, toast: document.querySelector(".toast")?.textContent ?? "" };
});
check("9. Grand Central: dragged from the tray, it stands by Larkfield, one of its stops", placed?.type === "kit-grand-central-1" && placed?.town === town.id, JSON.stringify(placed) + (await p.evaluate(() => document.querySelector(".toast")?.textContent ?? "")));
if (placed) {
  // Placed: the card says to put it on a line, and the tray's ring is gone.
  await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
  await cardUp();
  const next = await centralNote();
  const ringed = await p.evaluate(() => !!document.querySelector(".tray-item[data-key='piece:kit-grand-central-1'].attention"));
  check("9. …placed: its card says to put it on a line, the tray's ring gone", next.startsWith("Put Grand Central on a line") && !ringed, JSON.stringify({ next, ringed }));
  await p.evaluate(() => window.woodrail.hud.hideCards?.());
  // On a line, by taps: ☰ Lines, + New line, Grand Central tapped, Larkfield's station tapped, Done. (Lines come with
  // Routes: learned here, research isn't what's tested.)
  await p.evaluate(() => window.woodrail.learn("routes"));
  await e2e.frames(p);
  const menuItem = async (text) => {
    const at = await p.evaluate((text) => {
      const b = [...document.querySelectorAll(".menu button")].find((x) => x.getBoundingClientRect().width > 0 && x.textContent.trim().startsWith(text));
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, text);
    if (at) await p.touchscreen.tap(at.x, at.y);
    return !!at;
  };
  await tap('button[aria-label="Menu"]');
  await still(p, ".menu button");
  const linesOpened = (await menuItem("Lines")) && (await p.waitForFunction(() => !!document.querySelector(".lines-view:not([hidden])"), null, { timeout: 15000 }).then(() => true, () => false));
  if (linesOpened) await tap(".lines-new");
  const sheet = await p.waitForFunction(() => !!document.querySelector(".line-sheet:not([hidden])"), null, { timeout: 15000 }).then(() => true, () => false);
  check("9. …☰ Lines, + New line: the line sheet open", linesOpened && sheet, JSON.stringify({ linesOpened, sheet }));
  const tapGround = async (v, dist = 1300) => {
    // (The sheet's own framing of the last stop tapped first: it's asked for on a frame, and a loaded machine's late
    // frame glided the view off a place moved to after it, so the tap missed: CI.)
    await settle();
    await p.evaluate(({ v, dist }) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), dist, { duration: 0.1, phi: 0.8, inRoom: true }), { v, dist });
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
    await settle();
    const [x, y] = await screenOf({ x: v.x, y: 0, z: v.z });
    await p.touchscreen.tap(x, y);
    await e2e.frames(p);
  };
  const sheetStops = () => p.evaluate(() => {
    const w = window.woodrail;
    const l = w.economy.lines.get(w.lines?.sheetLine?.() ?? -1);
    return l ? l.stops.map((x) => x.depotId) : [];
  });
  const ids = await p.evaluate((pieceId) => {
    const w = window.woodrail;
    return { central: w.world.economy.depotAtPiece(pieceId)?.id ?? -1 };
  }, placed.id);
  if (sheet) {
    // (Its yard's spot, as a tap on a place finds it; else its middle, the building side's.)
    const h = placed.pose.heading;
    const spotC = await p.evaluate((id) => window.woodrail.depotView.placeSpots().find((x) => x.depotId === id), ids.central);
    await tapGround(spotC ?? { x: placed.pose.x + 108 * Math.cos(h) - 110 * Math.sin(h), z: placed.pose.z + 108 * Math.sin(h) + 110 * Math.cos(h) });
    const yard = await p.evaluate((id) => window.woodrail.depotView.placeSpots().find((x) => x.depotId === id), town.depot);
    if (yard) await tapGround(yard);
  }
  const stops = await sheetStops();
  check("9. …Grand Central tapped, then Larkfield's station: both stops on the line", stops.includes(ids.central) && stops.includes(town.depot), JSON.stringify({ stops, ids, larkfield: town.depot }));
  if (sheet) await tap(".ls-done");
  await e2e.frames(p);
  await closeSheets();
  await p.evaluate(() => window.woodrail.hud.hideCards?.());
  await p.keyboard.press("Escape");
  await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
  await cardUp();
  const after = await centralNote();
  check("9. …on a line: its card's next step done (goods by train)", after.startsWith("Trains bring"), after);
  await p.evaluate(() => window.woodrail.hud.hideCards?.());
}
// (Its middle, the building side's: t 108 along, l 110 across, by its heading.)
if (placed) site = { x: placed.pose.x + 108 * Math.cos(placed.pose.heading) - 110 * Math.sin(placed.pose.heading), z: placed.pose.z + 108 * Math.sin(placed.pose.heading) + 110 * Math.cos(placed.pose.heading) };
await lookAtSite(1200);
await shot("central-stage-0");
const centralStages = await p.evaluate(async () => (await import("/src/game/grand.ts")).grandOf("central").stages.map((s) => ({ goods: s.goods, riders: s.riders ?? 0 })));
for (const [i, st] of centralStages.entries()) {
  for (const [kind, n] of Object.entries(st.goods)) await bring(kind, n);
  if (st.riders > 0) {
    // Riders carried through Larkfield: each one's getting off told as the economy tells it (`onAlight`), from another
    // town's station to Larkfield's (a named shortcut: carrying 60 by train is the passenger line's, its fares in
    // grand.test.ts; what's tested here is the stage counting them).
    await p.evaluate(({ n, townId }) => {
      const w = window.woodrail;
      const e = w.world.economy;
      const other = w.world.landscape.towns.find((t) => t.id !== townId);
      const from = e.depotAtPiece(w.world.stations.get(other.id));
      const to = e.depotAtPiece(w.world.stations.get(townId));
      for (let k = 0; k < n; k++) e.onAlight(from, to, -1);
    }, { n: st.riders, townId: town.id });
  }
  await p.waitForFunction((s) => ([...window.woodrail.world.economy.grandPlans.values()].find((g) => g.id === "central")?.stage ?? 0) > s, i, { timeout: 30000 }).catch(() => console.log(`(central stage ${i + 1} not done within 30 s)`));
  await e2e.frames(p);
  await closeSheets();
  const now = await p.evaluate(() => {
    const w = window.woodrail;
    const id = w.layout.pieceIds().find((x) => w.layout.getPiece(x).type.startsWith("kit-grand-central-"));
    return { stage: [...w.world.economy.grandPlans.values()].find((g) => g.id === "central")?.stage, type: id === undefined ? null : w.layout.getPiece(id).type };
  });
  const want = ["kit-grand-central-2", "kit-grand-central-3", "kit-grand-central-3"][i];
  check(`9. Grand Central: stage ${i + 1} of 3 done, its kit on the map now ${want}`, now.stage === i + 1 && now.type === want, JSON.stringify(now));
  // (The last stage's toast gone first: its day's is a long one.)
  if (i === centralStages.length - 1) await e2e.until(p, () => !document.querySelector(".toast.show"), null, 20000);
  await lookAtSite(1200);
  await shot(`central-stage-${i + 1}`);
}
check("9. Grand Central: earned", (await p.evaluate(async () => (await import("/src/game/grand.ts")).earned(window.woodrail.world, "central"))) === true);

// ---- 9b. The other station kits, tapped while making a line: each its own stop ----------------------------------------
// (A tap on a station kit's building while a line's being made picks that station: it fell through to a house behind
// it, and the town's main station was added instead; Grand Central's is step 9.) Setup (named shortcut, placing isn't
// what's tested): Big stations learned, a two-platform station and a terminus put down by Larkfield, each where the
// game's own drop rule (`placeWhy`) lets it stand. Then ☰ Lines, + New line, each tapped by its yard.
{
  const kits = await p.evaluate((townId) => {
    const w = window.woodrail;
    w.learn("big-stations");
    const t = w.world.landscape.towns.find((x) => x.id === townId);
    const st = w.layout.getPiece(w.world.stations.get(townId)).pose;
    const out = {};
    for (const type of ["kit-two-platform-station", "kit-grand-terminus"]) {
      let placed = -1;
      for (let r = 300; r <= 1500 && placed === -1; r += 72)
        for (let k = 0; k < 24 && placed === -1; k++) {
          const a = (k / 24) * Math.PI * 2;
          const pose = { x: Math.round((st.x + Math.cos(a) * r) / 6) * 6, z: Math.round((st.z + Math.sin(a) * r) / 6) * 6, heading: 0 };
          if (Math.hypot(pose.x - t.centre.x, pose.z - t.centre.z) > 1200) continue;
          if (w.interaction.placeWhy(type, pose, 0, -1) !== null) continue;
          placed = w.editor().place(type, pose, 0, false);
        }
      const d = placed === -1 ? undefined : w.world.economy.depotAtPiece(placed);
      // (Its town: the nearest, as a halt's; and that town's main station, which a tap must not pick instead.)
      const main = d ? w.world.economy.depotAtPiece(w.world.stations.get(d.townId)) : undefined;
      out[type] = { piece: placed, depot: d?.id ?? -1, role: d?.role, town: d?.townId, main: main?.id ?? -1 };
    }
    w.invalidate();
    return out;
  }, town.id);
  const ok = Object.values(kits).every((k) => k.depot !== -1 && k.role === "town" && k.main !== -1 && k.main !== k.depot);
  check("9b. setup: a two-platform station and a terminus by Larkfield, each a station of its own beside its town's", ok, JSON.stringify(kits));
  if (ok) {
    await closeSheets();
    await p.evaluate(() => window.woodrail.hud.hideCards?.());
    await p.keyboard.press("Escape");
    await tap('button[aria-label="Menu"]');
    await still(p, ".menu button");
    const at = await p.evaluate(() => {
      const b = [...document.querySelectorAll(".menu button")].find((x) => x.getBoundingClientRect().width > 0 && x.textContent.trim().startsWith("Lines"));
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (at) await p.touchscreen.tap(at.x, at.y);
    await p.waitForFunction(() => !!document.querySelector(".lines-view:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
    await tap(".lines-new");
    const sheet = await p.waitForFunction(() => !!document.querySelector(".line-sheet:not([hidden])"), null, { timeout: 15000 }).then(() => true, () => false);
    check("9b. ☰ Lines, + New line: the line sheet open", sheet);
    for (const [type, k] of Object.entries(kits)) {
      const spot = await p.evaluate((id) => window.woodrail.depotView.placeSpots().find((x) => x.depotId === id), k.depot);
      const pose = await p.evaluate((id) => window.woodrail.layout.getPiece(id).pose, k.piece);
      const v = spot ?? pose;
      // (The sheet's own framing of the last stop tapped first: it's asked for on a frame, and a loaded machine's late
      // frame glided the view off a place moved to after it, so the tap missed: CI.)
      await settle();
      await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 1300, { duration: 0.1, phi: 0.8, inRoom: true }), v);
      await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
      await settle();
      const [x, y] = await screenOf({ x: v.x, y: 0, z: v.z });
      await p.touchscreen.tap(x, y);
      await e2e.frames(p);
      const stops = await p.evaluate(() => {
        const w = window.woodrail;
        const l = w.economy.lines.get(w.lines?.sheetLine?.() ?? -1);
        return l ? l.stops.map((x) => x.depotId) : [];
      });
      check(`9b. …the ${type === "kit-grand-terminus" ? "terminus" : "two-platform station"} tapped: its own stop, not its town's main station`, stops.at(-1) === k.depot && !stops.includes(k.main), JSON.stringify({ stops, kit: k.depot, main: k.main, spot: !!spot }));
    }
    await shot("station-kits-line");
    await tap(".ls-done");
    await e2e.frames(p);
    await closeSheets();
    await p.evaluate(() => window.woodrail.hud.hideCards?.());
    await p.keyboard.press("Escape");
  }
}
// ---- 10. One of each per map: Elderwick, a City ★ too, can't build the Exhibition again ---------------------------------
// (The user, 2026-12-24.) Its card's Projects tab says where it stands, with no Start; the Journal lists no city for it.
await p.evaluate((d) => {
  const w = window.woodrail;
  w.progress().coins = 9000;
  w.hud.setCoins(9000);
  w.interaction.openDepotCard(d);
}, t1.depot);
await p.waitForFunction(() => document.querySelector(".town-tab")?.getBoundingClientRect().width > 0, null, { timeout: 20000 }).catch(() => {});
if (await p.evaluate(() => document.querySelector(".town-card")?.dataset.tab !== "projects")) await tap('.town-tab[data-tab="projects"]');
if (await p.evaluate(() => !document.querySelector('.grand-ticket[data-grand="exhibition"]'))) await tap('.grand-row[data-grand="exhibition"]');
const tile10 = await p.evaluate(() => {
  const t = document.querySelector('.grand-ticket[data-grand="exhibition"]');
  const start = t?.querySelector(".grand-start");
  return { text: t?.textContent ?? "", start: !!start && !start.disabled && start.getAttribute("aria-disabled") !== "true" && start.getBoundingClientRect().width > 0 };
});
check("10. a second city's card: the Exhibition is one per map, in another town, with no Start", /One per map/.test(tile10.text) && !tile10.start, JSON.stringify(tile10));
const clipped = await p.evaluate(() => [...document.querySelectorAll(".grand-row .grand-mark")].filter((m) => m.scrollWidth > m.clientWidth + 1).map((m) => m.textContent));
check("10. …the other rows' marks fit", clipped.length === 0, JSON.stringify(clipped));
await shot("exhibition-one-per-map");
await closeSheets();
const all10 = await p.evaluate(async () => {
  const { achievements } = await import("/src/game/grand.ts");
  const { statusOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  const standing = w.world.landscape.towns.map((town) => ({ town, level: statusOf(w.world, town.id).level, name: "", have: 0, need: 1 }));
  return achievements(w.world, w.progress(), standing).map((v) => [v.id, v.builtIn.length, v.cities.length]);
});
// (The Flyer, the Dinosaur museum and the Bridge to the Far Shore are sections 11 to 13's, on maps of their own.)
const five10 = all10.filter(([id]) => id !== "flyer" && id !== "museum" && id !== "far-bridge");
check("10. five projects, each built once, none with a city left to build it in", five10.length === 5 && five10.every(([, built, cities]) => built === 1 && cities === 0), JSON.stringify(all10));
});

/** The Flyer, on its own page and map: Larkfield a City ★ (the prepared map `city`). */
suite.add("flyer", async () => {
await cityMap();
// 11. The Flyer: Larkfield made a Workshop city by taps, the project built by trains, its tile dragged from the tray onto
//     a line, and off it goes, faster than any engine there is.
await specialise(town, "workshop", "11. Larkfield");
await buildByTrain(town, "flyer", "11. the Flyer");
const gift = await p.evaluate(() => {
  const w = window.woodrail;
  return { flyer: w.progress().owned.get("look:flyer") ?? 0, news: [...document.querySelectorAll(".toast")].map((x) => x.textContent) };
});
check("11. finished, it's given into the toy box", gift.flyer === 1, JSON.stringify(gift));
// (Setup: coaches known, as a player has them long before a City ★; and a straight laid from its station, a named shortcut.)
await p.evaluate(() => window.woodrail.learn("passengers"));
await closeSheets();
const run11 = await p.evaluate(async (from) => {
  const { appendPiece, connectorRef } = await import("/src/track/index.ts");
  const w = window.woodrail;
  const st = w.layout.getPiece(from).pose;
  // Open ground for ten straights in a row, near the city.
  for (let r = 300; r < 2600; r += 72)
    for (let k = 0; k < 24; k++) {
      const x = Math.round((st.x + Math.cos((k / 24) * Math.PI * 2) * r) / 6) * 6;
      const z = Math.round((st.z + Math.sin((k / 24) * Math.PI * 2) * r) / 6) * 6;
      if (!Array.from({ length: 10 }, (_, i) => i).every((i) => w.interaction.placeWhy("straight-216", { x: x + i * 216, z, heading: 0 }, 0, -1) === null)) continue;
      const ids = [w.layout.addPiece("straight-216", { x, z, heading: 0 })];
      for (let i = 1; i < 10; i++) ids.push(appendPiece(w.layout, "straight-216", false, connectorRef(ids.at(-1), 1)));
      w.trackChanged();
      return { ids, x: x + 2 * 216, z };
    }
  return null;
}, town.station);
check("11. (setup) a straight run of track", !!run11, JSON.stringify(run11));
await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 1100, { duration: 0.1, phi: 0.7 }), run11);
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
await settle();
const tile11 = await trainTile("The Flyer");
check("11. its tile is on the Trains tab", !!tile11, JSON.stringify(tile11));
await shot("flyer-tray");
if (tile11) {
  const to = await p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, 8, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
  }, run11);
  await p.mouse.move(tile11.x, tile11.y);
  await p.mouse.down();
  await mouseMoves(p, steps([tile11.x, tile11.y], [to.x, to.y], 24));
  await e2e.frames(p);
  await p.mouse.up();
}
await p.waitForFunction(() => [...window.woodrail.sim.trains()].some((t) => t.cars.some((c) => window.woodrail.sim.lookOf(c.id) === "flyer")), null, { timeout: 20000 }).catch(() => {});
await e2e.frames(p);
await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 650, { duration: 0.1, phi: 0.9 }), run11);
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
await shot("flyer-on-track");
const went = await p.evaluate(async () => {
  const { ENGINES } = await import("/src/game/engines.ts");
  const { ENGINE_SPEED } = await import("/src/sim/index.ts");
  const w = window.woodrail;
  const t = [...w.sim.trains()].find((t) => t.cars.some((c) => w.sim.lookOf(c.id) === "flyer"));
  if (!t) return null;
  const cars = t.cars.map((c) => `${c.kind}:${w.sim.lookOf(c.id)}`);
  w.paused = true;
  w.sim.setLever(t.cars.find((c) => c.kind === "engine").id, 1);
  let top = 0;
  for (let i = 0; i < 240; i++) {
    w.sim.tick();
    top = Math.max(top, Math.abs(t.speed));
  }
  w.paused = false;
  const others = Math.max(...Object.entries(ENGINES).filter(([k]) => k !== "flyer").map(([, e]) => e.speed));
  return { cars, times: +(top / ENGINE_SPEED).toFixed(2), others };
});
check("11. dropped on the track: its engine and three carriages, coupled", JSON.stringify(went?.cars) === JSON.stringify(["engine:flyer", "passenger:flyer", "passenger:flyer", "passenger:flyer"]), JSON.stringify(went));
check("11. it runs faster than any other engine can", !!went && went.times > went.others, JSON.stringify(went));
const left11 = await p.evaluate(async () => {
  const { achievements } = await import("/src/game/grand.ts");
  const { statusOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  const standing = w.world.landscape.towns.map((town) => ({ town, level: statusOf(w.world, town.id).level, name: "", have: 0, need: 1 }));
  const v = achievements(w.world, w.progress(), standing).find((x) => x.id === "flyer");
  return { earned: v.earned, cities: v.cities.length };
});
check("11. earned on the Achievements tab, with no city left to build another in", left11.earned && left11.cities === 0, JSON.stringify(left11));
});

/** The Dinosaur museum, on its own page and map: Larkfield a City ★ (the prepared map `city`). */
suite.add("museum", async () => {
await cityMap();
// 12. Larkfield made a University city by taps, the museum built by trains; the sticker book, hidden till every goal is
//     done, opens with it, and visitors pay for each sticker as a month passes.
// ("none": no such tab at all, which would be this test's mistake, not the book being shut.)
const book = () => p.evaluate(() => {
  const t = [...document.querySelectorAll(".goals-tab")].find((e) => e.textContent.trim() === "Stickers");
  return !t ? "none" : t.hidden ? "shut" : "open";
});
const before = await book();
check("12. (setup) before it, the goals not done, the sticker book is shut", before === "shut", before);
await specialise(town, "university", "12. Larkfield");
await buildByTrain(town, "museum", "12. the museum");
const opened = await book();
check("12. finished, it opens the sticker book", opened === "open", opened);
await lookAtSite(700);
await shot("museum");
await closeSheets();
await openJournal();
const tab12 = await p.evaluate(() => {
  const r = [...document.querySelectorAll(".goals-tab")].find((e) => e.textContent.trim() === "Stickers").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await p.touchscreen.tap(tab12.x, tab12.y);
await e2e.frames(p);
const page12 = await p.evaluate(() => ({ showing: (document.querySelector(".museum-pays")?.getBoundingClientRect().height ?? 0) > 0, pays: document.querySelector(".museum-pays")?.textContent ?? null, got: document.querySelectorAll(".sticker.got").length, own: !!document.querySelector('.sticker.got[data-id="grand-museum"]') }));
check("12. the sticker page says what they pay: 3 a month for each earned, its own among them", page12.showing && page12.own && page12.got > 0 && page12.pays?.includes(`${3 * page12.got} a month now`), JSON.stringify(page12));
await shot("museum-stickers");
await p.evaluate(() => document.querySelector(".goals-close")?.click());
// (A month passed by the calendar's own clock, as section 8 does.)
const before12 = await p.evaluate(async () => {
  const { MONTH_S } = await import("/src/game/calendar.ts");
  const coins = window.woodrail.progress().coins;
  window.woodrail.simSeconds += MONTH_S;
  return coins;
});
await e2e.until(p, ([c, n]) => window.woodrail.progress().coins >= c + n, [before12, 3 * page12.got], 30000);
const after12 = await p.evaluate(() => window.woodrail.progress().coins);
check("12. a month on, its visitors have paid 3 coins for each sticker", page12.got > 0 && after12 - before12 >= 3 * page12.got, `${before12} → ${after12}, ${page12.got} stickers`);
});

/** The Bridge to the Far Shore, on its own page and map (the prepared map `city`, its coast bought). */
suite.add("far", async () => {
await cityMap();
// 13. (Setup, named shortcuts: the land out to the coast in front of the far shore given, a harbour put on it where one
//     fits, and the town nearest it a City ★, as a player's Port is.)
const nearest = await p.evaluate(async () => {
  const { farPlots } = await import("/src/landscape/index.ts");
  const { plotsForSale } = await import("/src/game/world.ts");
  const { siteWhy } = await import("/src/game/industries.ts");
  const { QUAY } = await import("/src/game/harbours.ts");
  const w = window.woodrail;
  w.paused = true;
  const land = w.landscape;
  const c = land.coast;
  const across = c.side === "n" || c.side === "s";
  const want = farPlots(c).slice(0, 2).map((q) => (across ? { px: q.px, pz: c.plot } : { px: c.plot, pz: q.pz }));
  for (let n = 0; n < 12; n++) {
    const left = want.filter((q) => !land.grid.hasPlot(q.px, q.pz));
    if (left.length === 0) break;
    const far = (a) => Math.min(...left.map((q) => Math.abs(q.px - a.px) + Math.abs(q.pz - a.pz)));
    const next = plotsForSale(land).sort((a, b) => far(a) - far(b))[0];
    w.unlockPlot(next.px, next.pz);
  }
  const g = land.grid;
  let pose = null;
  g.forEachCell((i, col, row) => {
    if (pose) return;
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const [k, s] = [Math.cos(heading), Math.sin(heading)];
      const at = { x: g.centreX(col) - k * QUAY.t + s * QUAY.l, z: g.centreZ(row) - s * QUAY.t - k * QUAY.l, heading };
      if (siteWhy(land, "depot-harbour", at) === null && w.interaction.placeWhy("depot-harbour", at, 0, -1) === null) return void (pose = at);
    }
  });
  if (!pose) return { why: "no harbour fits" };
  w.layout.addPiece("depot-harbour", pose);
  w.trackChanged();
  const d = (t) => Math.hypot(t.centre.x - pose.x, t.centre.z - pose.z);
  const i = land.towns.map((t, k) => [d(t), k]).sort((a, b) => a[0] - b[0])[0][1];
  w.paused = false;
  return { town: i };
});
check("13. (setup) a harbour on the coast", nearest.town !== undefined, JSON.stringify(nearest));
await settle();
const port = await cityStar(nearest.town);
await specialise(port, "port", "13. the Port");
await p.evaluate(() => {
  const w = window.woodrail;
  w.progress().coins = 4000;
  w.hud.setCoins(4000);
});
// Its Start puts the whole bridge on the shore as a draft; a finger slides it along the shore; Cancel takes it all away.
const bridge = () => p.evaluate(() => {
  const w = window.woodrail;
  const q = [...w.world.props.all()].filter((x) => x.asset.startsWith("grand-far-"));
  const near = w.world.props.get(w.interaction.sitePending);
  return { n: q.length, drafts: q.filter((x) => x.draft).length, near: near ? { x: near.x, z: near.z, heading: near.heading } : null, coins: w.progress().coins, bar: !document.querySelector(".site-bar")?.hidden, text: document.querySelector(".site-text")?.textContent, turn: document.querySelector(".site-turn")?.getBoundingClientRect().width ?? 0 };
});
const startBridge = async () => {
  for (let k = 0; k < 3; k++) {
    await closeSheets();
    await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), port.depot);
    await cardUp();
    await startOnCard("far-bridge");
    if (await p.waitForFunction(() => document.querySelector(".site-bar") && !document.querySelector(".site-bar").hidden, null, { timeout: 60000 }).then(() => true, () => false)) break;
  }
  await settle();
};
await startBridge();
const drawn = await bridge();
check("13. Start puts the whole bridge on the shore, a draft, nothing paid, and no turning it", drawn.bar && drawn.n >= 3 && drawn.drafts === drawn.n && drawn.turn === 0 && drawn.coins === 4000 && /along the shore/.test(drawn.text ?? ""), JSON.stringify(drawn));
await shot("far-bridge-siting");
if (drawn.near) {
  await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 1500, { duration: 0.1, phi: 0.6 }), drawn.near);
  await e2e.viewStill(p);
  // (A finger from its near end to a point some squares along the shore, and a little inland: it keeps to the shore. No
  // further: 200 mm inland is off a phone's screen, where the view pans on under the finger, over hills that shift where it
  // points, for as long as a slow machine takes. One first try in four or five was let go back at its first place.)
  const [c, s] = [Math.cos(drawn.near.heading), Math.sin(drawn.near.heading)];
  // (The next place along may be some squares off: how far, by the game's own list of them.)
  const next = await p.evaluate(async (at) => {
    const w = window.woodrail;
    const { landSpots } = await import("/src/game/far-bridge.ts");
    const [c, s] = [Math.cos(at.heading), Math.sin(at.heading)];
    const off = landSpots(w.landscape).map((q) => (-s * (q.pose.x - at.x) + c * (q.pose.z - at.z)) / 72).filter((n) => Math.abs(n) > 0.5);
    return off.sort((a, b) => Math.abs(a) - Math.abs(b));
  }, drawn.near);
  const slide = async (squares) => {
    const now = (await bridge()).near;
    const from = await screenOf({ x: now.x + c * 60, y: 10, z: now.z + s * 60 });
    const to = await screenOf({ x: now.x - s * 72 * squares - c * 60, y: 0, z: now.z + c * 72 * squares - s * 60 });
    await touch("touchStart", ...from);
    await frames();
    for (let k = 1; k <= 16; k++) {
      await touch("touchMove", from[0] + ((to[0] - from[0]) * k) / 16, from[1] + ((to[1] - from[1]) * k) / 16);
      await frames();
    }
    await touch("touchEnd");
    await settle();
    return (await bridge()).near;
  };
  let slid = await slide(next[0]);
  if (Math.hypot(slid.x - drawn.near.x, slid.z - drawn.near.z) < 72) slid = await slide(next[1]);
  const along = Math.abs(-s * (slid.x - drawn.near.x) + c * (slid.z - drawn.near.z));
  const onSpot = await p.evaluate(async (at) => !!(await import("/src/game/far-bridge.ts")).spotOf(window.woodrail.landscape, at), slid);
  await shot("far-bridge-slid");
  check("13. a finger slides it along the shore, to a place that fits", along >= 72 && onSpot && (await bridge()).drafts === (await bridge()).n, JSON.stringify({ from: drawn.near, slid, along }));
}
await tap(".site-cancel");
await settle();
const gone = await bridge();
check("13. Cancel takes every span away, nothing paid", gone.n === 0 && !gone.bar && gone.coins === 4000, JSON.stringify(gone));
const built = await buildByTrain(port, "far-bridge", "13. the Bridge", 4000);
check("13. it took its 800 coins", built?.paid === 800, String(built?.paid));
const opened = await p.evaluate(async () => {
  const m = await import("/src/game/far-bridge.ts");
  const w = window.woodrail;
  const ids = m.bridgePieces(w.layout);
  return { pieces: ids.length, far: w.landscape.towns.filter((t) => t.far).map((t) => ({ id: t.id, name: t.name, station: w.world.stations.get(t.id), x: t.centre.x, z: t.centre.z })), signals: w.layout.signalCount };
});
check("13. finished: its two tracks are laid, and a far town joins the map", opened.pieces >= 6 && opened.pieces % 2 === 0 && opened.far.length === 1, JSON.stringify(opened));
await closeSheets();
await p.evaluate(() => window.woodrail.hud.hideCards?.());
// A train over it (the box's engine and two vans put on the near ramp's own track, laid on by three straights: setup).
const over = await p.evaluate(async () => {
  const m = await import("/src/game/far-bridge.ts");
  const { appendPiece, connectorRef } = await import("/src/track/index.ts");
  const w = window.woodrail;
  const ids = m.bridgePieces(w.layout);
  const foot = connectorRef(ids[0], 0);
  const lead = [];
  let at = foot;
  for (let k = 0; k < 3; k++) {
    const id = appendPiece(w.layout, "straight-216", false, at, 0);
    lead.push(id);
    at = connectorRef(id, 1);
  }
  w.trackChanged();
  const placed = w.sim.addTrain(["engine", "van", "van"], { pieceId: lead[0], pathIndex: 0, reversed: true, s: 180 });
  if (placed.kind !== "placed") return { why: placed.kind };
  const train = w.sim.getTrain(placed.trainId);
  w.sim.setLever(train.cars[0].id, 1);
  window.__over = train.cars[0].id;
  window.__glides = 0;
  const glide = w.director.glideTo.bind(w.director);
  w.director.glideTo = (...a) => (window.__glides++, glide(...a));
  return { ok: true };
});
check("13. (setup) a train by the near ramp", over.ok, JSON.stringify(over));
// (Run by the game's own clock: the crossing is looked for once a second of play.)
const crossed = await e2e.until(p, () => (window.woodrail.progress().counts.get("farCrossed") ?? 0) > 0, null, 180000).then(() => true, () => false);
const scene = await p.evaluate(() => {
  const w = window.woodrail;
  const t = w.sim.findCar(window.__over)?.train;
  const b = t && w.layout.getPiece(t.bogies[0].pieceId);
  return { fireworks: !!w.scene.getObjectByName("fireworks"), glides: window.__glides, on: b?.type, said: [...document.querySelectorAll(".toast")].map((x) => x.textContent) };
});
check("13. the first train over: its scene plays (fireworks, the camera on it)", crossed && scene.fireworks && scene.glides > 0, JSON.stringify(scene));
await shot("far-first-crossing");
await p.evaluate(() => window.woodrail.canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
await e2e.frames(p);
await e2e.until(p, () => window.woodrail.stickers().ids().includes("far-crossing"), null, 30000).catch(() => {});
const after13 = await p.evaluate(async () => {
  const w = window.woodrail;
  w.canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  const { GRANDS, earned } = await import("/src/game/grand.ts");
  return { fireworks: !!w.scene.getObjectByName("fireworks"), sticker: w.stickers().ids().includes("far-crossing"), earned: earned(w.world, "far-bridge") && GRANDS.length > 0 };
});
check("13. a tap ends it; the sticker's earned", !after13.fireworks && after13.sticker && after13.earned, JSON.stringify(after13));
await p.evaluate(() => { const w = window.woodrail; w.sim.removeTrain(w.sim.findCar(window.__over).train.id); });
// Goods by train to the far town: paid half as much again as a town at home, wanting them the same, would pay.
const pay = await p.evaluate(async (far) => {
  const { payFor } = await import("/src/game/towns.ts");
  const { statusOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  return { price: payFor("planks", statusOf(w.world, far.id)), coins: w.progress().coins };
}, opened.far[0]);
await bring("planks", 2, opened.far[0].station);
await e2e.frames(p);
const paid13 = await p.evaluate(() => window.woodrail.progress().coins);
check("13. two planks by train to the far town pay half as much again", paid13 - pay.coins === Math.round(pay.price * 2 * 1.5), `${pay.coins} → ${paid13}, ${pay.price} each at home`);
await closeSheets();
await p.evaluate(() => { const w = window.woodrail; w.hud.hideCards?.(); w.interaction.openDepotCard(w.world.economy.depotAtPiece([...w.world.stations].find(([id]) => w.landscape.towns.find((t) => t.id === id)?.far)[1]).id); });
await cardUp();
await tap('.town-card button[data-tab="station"]');
await e2e.frames(p);
const row13 = await p.evaluate(() => document.querySelector(".town-card")?.textContent ?? "");
check("13. its card says so", /Far shore/.test(row13) && /half as much again/.test(row13), row13.slice(0, 200));
await shot("far-town-card");
await p.evaluate(() => { const w = window.woodrail; w.hud.hideCards?.(); w.progress().coins = 2000; w.hud.setCoins(2000); });
// The rest of the far shore, by taps: Add land, a far plot's + badge, Add this land, at its own price.
await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.title === "Choose land to add to the map" || b.title === "Add land")?.click());
await p.waitForFunction(() => { const c = document.querySelector(".land-card"); return !!c && !c.hidden; }, null, { timeout: 30000 }).catch(() => {});
await settle();
const farPlot = await p.evaluate(async () => {
  const { plotsForSale } = await import("/src/game/world.ts");
  const { farPlots } = await import("/src/landscape/index.ts");
  const w = window.woodrail;
  const sale = plotsForSale(w.landscape);
  return farPlots(w.landscape.coast).find((q) => sale.some((s) => s.px === q.px && s.pz === q.pz)) ?? null;
});
check("13. more of the far shore is for sale", !!farPlot, JSON.stringify(farPlot));
if (farPlot) {
  const [px, pz] = [(farPlot.px + 0.5) * 2232, (farPlot.pz + 0.5) * 1656];
  await p.evaluate(([x, z]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(x, 0, z), 3000, { duration: 0.1 }), [px, pz]);
  await e2e.viewStill(p);
  await p.touchscreen.tap(...(await screenOf({ x: px, y: 320, z: pz })));
  await p.waitForFunction(() => !!document.querySelector(".land-card .land-facts"), null, { timeout: 30000 }).catch(() => {});
  await shot("far-plot-for-sale");
  const was = await p.evaluate(() => ({ coins: window.woodrail.progress().coins, plots: window.woodrail.landscape.grid.plots.length }));
  const button = await p.evaluate(() => { const b = [...document.querySelectorAll(".land-card button")].find((x) => /Add this land/.test(x.textContent)); const text = b?.textContent; b?.click(); return text; });
  await e2e.until(p, (q) => window.woodrail.landscape.grid.hasPlot(q.px, q.pz), farPlot, 60000).catch(() => {});
  // (The first plot bought ticks "Buy some land", whose reward is paid too.)
  const now = await p.evaluate(async (q) => ({ coins: window.woodrail.progress().coins, own: window.woodrail.landscape.grid.hasPlot(q.px, q.pz), gift: (await import("/src/game/goals.ts")).BUY_LAND_COINS }), farPlot);
  check("13. it's bought for 600 coins, however much land the player has", now.own && /600/.test(button ?? "") && [0, now.gift].includes(now.coins - was.coins + 600), JSON.stringify({ button, was, now }));
}
});

await e2e.finish();

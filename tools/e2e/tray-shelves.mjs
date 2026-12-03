// End-to-end: Game mode's Industries tab, on shelves a player understands (`npm run e2e:tray-shelves [-- <out dir>]`;
// spec docs/superpowers/specs/2026-12-01-tray-shelves.md). On a 390×844 phone, by touch:
//   1. A new game: the tab opens straight onto the workshop's shelf (Town & power): the workshop and the school, no
//      shelf to pick, no kits.
//   2. Everything learned (a setup shortcut: research is e2e:research's): the ten shelves in order, each a tap target
//      of at least 44 px, the row scrolling sideways in the tray (the page itself doesn't).
//   3. A long press on a shelf says what it's for: its name and its line.
//   4. Each shelf tapped open: its items are the catalogue's, none Locked, its count badge says how many; then one of
//      them (the first that fits somewhere near the start, by the game's own placement and site rules) is dragged
//      off the shelf onto the map, and is there. Back goes back to the shelves.
//   5. Show me's way in: a guide opening a shelf by name (the Grand Central toast's "Industries tab, Stations").
//   6. Every tile's name and picture inside it (the name clear of the tile's bottom ledge, no line cut off; the picture
//      in its slot above the name, whole): the Industries, Track and Trains tabs, top level and every shelf.
// Then 360×740 (the row still scrolls cleanly, tiles still 44 px or more) and desktop (hover says the shelf's line and
// what's in it), each with step 6's fit across the three tabs.
//
// Starts its own dev server (5392, or the next free port). Chromium: $CHROMIUM_PATH, else /opt/pw-browsers/chromium.
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/tray-shelves";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5392, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
let failures = 0;
let checks = 0;
const check = (what, ok, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, ok ? "" : detail);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHELVES = ["Wood & crafts", "Farms & food", "Mines & works", "Town & power", "Stations", "Loading", "Engine sheds", "Sea & air", "Signal boxes", "Scenery"];

/** A page at `view`, in a new Game, with CDP touches (a phone) or the mouse (desktop). */
async function open(view) {
  const ctx = await b.newContext(view);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error" && !/ResizeObserver/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  const cdp = view.hasTouch ? await ctx.newCDPSession(p) : null;
  const now = () => Date.now() / 1000;
  const touch = (type, x, y, t = now()) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const tap = async (x, y) => {
    const t = now();
    await touch("touchStart", x, y, t);
    await touch("touchEnd", x, y, t + 0.08);
    await frames();
    await sleep(200);
  };
  /** A finger from `a` to `to`: up out of the tray first (as a pick-up is), then across, held still, lifted. */
  const drag = async (a, to) => {
    const t = now();
    await touch("touchStart", a[0], a[1], t);
    const steps = 16;
    for (let k = 1; k <= steps; k++) {
      await touch("touchMove", a[0] + ((to[0] - a[0]) * k) / steps, a[1] + ((to[1] - a[1]) * k) / steps, t + 0.03 * k);
      if (k % 3 === 0) await frames();
    }
    for (let k = 0; k < 6; k++) {
      await touch("touchMove", to[0], to[1], t + 0.03 * steps + 0.05 * (k + 1));
      await frames();
    }
    await touch("touchEnd", to[0], to[1], t + 0.03 * steps + 0.4);
    await frames();
    await sleep(400);
  };
  /** The centre of the first shown element matching `selector` (its text starting `text`), scrolled into view, or null. */
  const centre = (selector, text) =>
    p.evaluate(
      ({ selector, text }) => {
        const e = [...document.querySelectorAll(selector)].find((x) => x.getBoundingClientRect().width > 0 && !x.closest("[hidden]") && (!text || x.textContent.trim().startsWith(text)));
        if (!e) return null;
        e.scrollIntoView({ inline: "center", block: "nearest" });
        const r = e.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      },
      { selector, text },
    );
  const tapEl = async (selector, text) => {
    if (!(await centre(selector, text))) return false;
    await frames();
    const at = await centre(selector, text);
    if (cdp) await tap(...at);
    else await p.mouse.click(...at);
    await sleep(250);
    return true;
  };
  const shelfTile = (name) => `.scroller .tray-group[data-shelf="${name}"]`;
  const shelves = () => p.evaluate(() => [...document.querySelectorAll(".scroller .tray-group")].map((g) => g.dataset.shelf));
  const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
  const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));

  await p.goto(PAGE);
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((b) => !b.hidden && b.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await settle();
  await p.keyboard.press("Escape");
  // (The coach's first steps out of the way: not what's tested.)
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  /** Learn every blueprint (setup shortcut), the tray told as a finished study tells it. */
  const learnAll = () =>
    p.evaluate(async () => {
      const { BLUEPRINTS } = await import("/src/game/blueprints.ts");
      const w = window.woodrail;
      for (const bp of BLUEPRINTS) w.learn(bp.id);
      w.hud.refreshTrayBadges();
      w.hud.trayLearned();
    });
  /** The tray tab named `name` tapped, found by its id (its word shows as a picture on a narrow phone). */
  const tab = (name) => tapEl(`.tabs [data-tab="${name.toLowerCase()}"]`);
  return { p, ctx, tap, drag, centre, tapEl, tab, shelfTile, shelves, shot, settle, frames, learnAll, cdp };
}

/**
 * Every tile shown in the tray's row (shelves, items, Back), and whether its name and picture lie inside it: the name's
 * box within the tile and clear of its 4 px bottom ledge, none of its lines cut off; the picture within its own slot
 * above the name, drawn whole (object-fit: contain, never stretched), and not shrunk to a speck. Returns the misfits.
 */
const misfits = (p) =>
  p.evaluate(() => {
    const out = [];
    const LEDGE = 4;
    for (const t of document.querySelectorAll(".tray .scroller .tray-item")) {
      const r = t.getBoundingClientRect();
      if (r.width === 0) continue;
      const name = t.dataset.shelf ?? t.dataset.key ?? t.querySelector(".label")?.textContent ?? "?";
      const label = t.querySelector(".label");
      if (label) {
        const l = label.getBoundingClientRect();
        const why = [];
        if (l.top < r.top - 0.5 || l.left < r.left - 0.5 || l.right > r.right + 0.5) why.push("name outside the tile");
        if (l.bottom > r.bottom - LEDGE + 0.5) why.push(`name on the ledge or below (${Math.round(r.bottom - l.bottom)} px clear)`);
        if (label.scrollHeight > label.clientHeight + 2) why.push("name's lines cut off");
        if (why.length) out.push({ name, why, tile: [r.top, r.bottom], label: [l.top, l.bottom] });
      }
      const img = t.querySelector(".icon img");
      const slot = t.querySelector(".icon")?.getBoundingClientRect();
      if (img && slot) {
        const i = img.getBoundingClientRect();
        const why = [];
        if (i.top < slot.top - 0.5 || i.bottom > slot.bottom + 0.5 || i.left < slot.left - 0.5 || i.right > slot.right + 0.5) why.push("picture outside its slot");
        if (label && i.bottom > label.getBoundingClientRect().top + 0.5) why.push("picture under the name");
        if (getComputedStyle(img).objectFit !== "contain") why.push("picture may stretch");
        if (Math.min(i.width, i.height) < 30) why.push(`picture a speck (${Math.round(i.width)}×${Math.round(i.height)})`);
        if (why.length) out.push({ name, why, img: [i.top, i.bottom], slot: [slot.top, slot.bottom] });
      }
    }
    return out;
  });

/**
 * Names and pictures inside their tiles across a tab: its top level (shelves and favourites), then each shelf opened by
 * a tap. One check per tab, naming what doesn't fit.
 */
async function fitTab(P, tabName, tag) {
  await P.tab(tabName);
  if (await P.centre(".scroller .tray-back")) await P.tapEl(".scroller .tray-back");
  await P.frames();
  const bad = [...(await misfits(P.p)).map((m) => ({ at: "top", ...m }))];
  let n = (await P.p.evaluate(() => document.querySelectorAll(".tray .scroller .tray-item").length)) || 0;
  for (const name of await P.shelves()) {
    await P.tab(tabName);
    if (await P.centre(".scroller .tray-back")) await P.tapEl(".scroller .tray-back");
    await P.tapEl(P.shelfTile(name));
    await P.frames();
    // (Item pictures come as they're drawn: a moment for this shelf's.)
    await sleep(300);
    n += await P.p.evaluate(() => document.querySelectorAll(".tray .scroller .tray-item").length);
    bad.push(...(await misfits(P.p)).map((m) => ({ at: name, ...m })));
  }
  check(`${tag}: ${tabName} tab, every shelf's and item's name and picture inside its tile (${n} tiles)`, n > 0 && bad.length === 0, JSON.stringify(bad.slice(0, 6)));
}

// ---- the phone, 390×844 ----------------------------------------------------------------------------------------
{
  const P = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const { p } = P;

  // 1. A new game: straight onto Town & power's items.
  await P.tapEl(".tabs button", "Industries");
  const fresh = await p.evaluate(() => ({ shelves: document.querySelectorAll(".scroller .tray-group").length, keys: [...document.querySelectorAll(".scroller .tray-item[data-key]")].map((e) => e.dataset.key) }));
  check(
    "1. a new game's Industries tab opens straight onto the workshop's shelf: workshop and school, no shelf to pick, no kits",
    fresh.shelves === 0 && fresh.keys[0] === "piece:depot-workshop" && fresh.keys[1] === "piece:depot-school" && !fresh.keys.some((k) => k.startsWith("piece:kit-")),
    JSON.stringify(fresh),
  );
  await P.shot("1-new-game-390");

  // 2. Everything learned: the ten shelves, in order, each a good target, the row scrolling in the tray.
  await P.learnAll();
  await sleep(600);
  await P.tapEl(".tabs button", "Industries");
  check("2. everything learned: the ten shelves, in order", JSON.stringify(await P.shelves()) === JSON.stringify(SHELVES), JSON.stringify(await P.shelves()));
  const fit = await p.evaluate(() => {
    const s = document.querySelector(".tray .scroller");
    const tiles = [...s.querySelectorAll(".tray-group")].map((g) => g.getBoundingClientRect());
    return { min: Math.min(...tiles.map((r) => Math.min(r.width, r.height))), scrolls: s.scrollWidth > s.clientWidth, page: document.documentElement.scrollWidth <= window.innerWidth, overflowX: getComputedStyle(s).overflowX };
  });
  check("2. every shelf a tap target of 44 px or more", fit.min >= 44, JSON.stringify(fit));
  check("2. the row scrolls sideways in the tray, the page doesn't", fit.scrolls && fit.page && /auto|scroll|hidden/.test(fit.overflowX), JSON.stringify(fit));
  await p.evaluate(() => (document.querySelector(".tray .scroller").scrollLeft = 0));
  await P.shot("2-shelves-390");

  // 3. A long press on a shelf: its name and its line.
  {
    const at = await P.centre(P.shelfTile("Loading"));
    const t = Date.now() / 1000;
    await P.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: t, touchPoints: [{ x: at[0], y: at[1], id: 1 }] });
    // (Shown at TRAY_INFO_MS by the page's timer: waited for, as a slow SwiftShader frame can be late.)
    await p.waitForFunction(() => { const e = document.querySelector(".tooltip"); return !!e && !e.hidden; }, null, { timeout: 5000, polling: 100 }).catch(() => {});
    const tip = await p.evaluate(() => {
      const e = document.querySelector(".tooltip");
      return e && !e.hidden ? { name: e.querySelector(".tip-name")?.textContent, detail: e.querySelector(".tip-detail")?.textContent } : null;
    });
    await P.shot("3-long-press-390");
    await P.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", timestamp: t + 0.9, touchPoints: [] });
    await sleep(300);
    check("3. a long press on Loading says what it's for", tip?.name === "Loading" && /warehouse/i.test(tip?.detail ?? "") && /load trains faster/.test(tip?.detail ?? ""), JSON.stringify(tip));
    const still = await p.evaluate(() => !!document.querySelector(".scroller .tray-back"));
    check("3. …and opens nothing (the press only showed its line)", !still);
    await p.evaluate(() => window.woodrail.hud.tips?.hide?.());
  }

  // 4. Each shelf: its items, and one put on the map from it.
  // (Setup shortcuts, not under test: one of each in the toy box, so a drop needs no workshop or coins.)
  const expected = await p.evaluate(async () => {
    const { GAME_INDUSTRY_TAB, shownGroups, trayKey } = await import("/src/ui/tray-catalogue.ts");
    const w = window.woodrail;
    const shown = shownGroups(GAME_INDUSTRY_TAB, w.hud.trayKnown);
    for (const g of shown) for (const i of g.items) w.progress().add(trayKey(i), 1);
    w.hud.refreshTrayBadges();
    // (The gifts, Grand Central and the Royal shed, show once given: not here.)
    return Object.fromEntries(shown.map((g) => [g.label, g.items.map(trayKey)]));
  });
  await sleep(400);
  for (const [k, name] of SHELVES.entries()) {
    await P.tapEl(".tabs button", "Industries");
    if (await P.centre(".scroller .tray-back")) await P.tapEl(".scroller .tray-back");
    const badge = await p.evaluate((sel) => document.querySelector(sel)?.querySelector(".count")?.textContent ?? null, P.shelfTile(name));
    const opened = await P.tapEl(P.shelfTile(name));
    const on = await p.evaluate(() => ({
      shelf: document.querySelector(".tray")?.dataset.shelf,
      items: [...document.querySelectorAll(".scroller .tray-item[data-key]")].map((e) => ({ key: e.dataset.key, locked: e.classList.contains("locked"), w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height })),
    }));
    const keys = on.items.map((i) => i.key);
    check(`4.${k + 1} ${name}: tapped open, its items are the catalogue's`, opened && on.shelf === name && JSON.stringify(keys) === JSON.stringify(expected[name]), JSON.stringify({ on, want: expected[name] }));
    check(`4.${k + 1} ${name}: none Locked, the badge says ${keys.length}, each tile 44 px or more`, on.items.every((i) => !i.locked && i.w >= 44 && i.h >= 44) && badge === String(keys.length), JSON.stringify({ badge, on }));
    if (k === 0 || name === "Stations") await P.shot(`4-shelf-${name.replace(/\W+/g, "-")}-390`);

    // One of them onto the map, where the game's own rules let it go: the first on the shelf that fits near the start.
    const spot = await p.evaluate((keys) => {
      const w = window.woodrail;
      const i = w.interaction;
      const t = w.landscape.towns[0];
      // (A prop stands on open ground: where a short straight would go, clear of everything round it.)
      const fits = (type, pose) => !i.placement(type, false, pose, 0, -1).reason && !i.siteRule(type, pose);
      const roomy = (type, x, z) => [0, Math.PI / 2].every((heading) => [[0, 0], [120, 0], [-120, 0], [0, 120], [0, -120]].every(([dx, dz]) => fits(type, { x: x + dx, z: z + dz, heading })));
      for (const key of keys) {
        const [kind, id] = key.split(":");
        const type = kind === "piece" ? id : "straight-108";
        // Kits on the line splice into track and the bus stop wants a station: the shelf's others are tried first.
        for (let ring = 2; ring < 24; ring++)
          for (let a = 0; a < 16; a++) {
            const x = Math.round((t.centre.x + Math.cos((a * Math.PI) / 8) * ring * 150) / 18) * 18;
            const z = Math.round((t.centre.z + Math.sin((a * Math.PI) / 8) * ring * 150) / 18) * 18;
            if (roomy(type, x, z)) return { key, x, z };
          }
      }
      return null;
    }, keys);
    if (!spot) {
      check(`4.${k + 1} ${name}: somewhere near the start one of its items fits`, false, JSON.stringify(keys));
      continue;
    }
    await p.evaluate(({ x, z }) => {
      const w = window.woodrail;
      const V = w.camera.position.constructor;
      const at = new V(x, 0, z);
      w.controls.target.copy(at);
      w.camera.position.copy(at.clone().add(new V(0, 1.4, 1).normalize().multiplyScalar(900)));
      w.camera.lookAt(at);
      w.controls.update?.();
      w.invalidate?.();
    }, spot);
    await P.frames();
    await P.settle();
    const was = await p.evaluate(() => ({ pieces: [...window.woodrail.layout.pieceIds()], props: [...window.woodrail.props.all()].map((q) => q.id) }));
    const from = await P.centre(`.scroller .tray-item[data-key="${spot.key}"]`);
    const to = await p.evaluate(({ x, z }) => {
      const w = window.woodrail;
      const v = new w.camera.position.constructor(x, 0, z).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    }, spot);
    await P.drag(from, to);
    await P.settle();
    const put = await p.evaluate(
      ({ was, key }) => {
        const w = window.woodrail;
        const [kind, id] = key.split(":");
        if (kind === "piece") return [...w.layout.pieceIds()].some((p) => !was.pieces.includes(p) && w.layout.getPiece(p).type === id);
        return [...w.props.all()].some((q) => !was.props.includes(q.id) && q.asset === id);
      },
      { was, key: spot.key },
    );
    const said = await p.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | "));
    check(`4.${k + 1} ${name}: ${spot.key.split(":")[1]} dragged off the shelf is on the map`, put, said);
    if (k === 0) await P.shot("4-placed-390");
    // (The tray's next one waits ready: put away with a tap on Back.)
    await p.evaluate(() => window.woodrail.interaction.clearSelection?.());
  }

  // 5. Show me's way in: the Grand Central toast's tap opens "Industries tab, Stations".
  await P.tapEl(".tabs button", "Track");
  await p.evaluate(() => window.woodrail.hud.openTray("industries", "Stations"));
  await sleep(400);
  const onStations = await p.evaluate(() => document.querySelector(".tray")?.dataset.shelf);
  check("5. a guide opening \"Industries tab, Stations\" lands on the Stations shelf", onStations === "Stations", String(onStations));

  // 6. Names and pictures inside their tiles (QA 2026-12-03: two-line shelf names ran off the tile's foot on a phone).
  for (const tab of ["Industries", "Track", "Trains"]) await fitTab(P, tab, "6. 390");
  await P.tab("Industries");
  await P.shot("6-fit-390");
  await P.ctx.close();
}

// ---- the small phone, 360×740 ----------------------------------------------------------------------------------
{
  const P = await open({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const { p } = P;
  await P.learnAll();
  await sleep(600);
  await P.tapEl(".tabs button", "Industries");
  const fit = await p.evaluate(() => {
    const s = document.querySelector(".tray .scroller");
    const tiles = [...s.querySelectorAll(".tray-group")].map((g) => g.getBoundingClientRect());
    const labels = [...s.querySelectorAll(".tray-group .label")].map((l) => ({ t: l.textContent, cut: l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.clientHeight + 4 }));
    return { n: tiles.length, min: Math.min(...tiles.map((r) => Math.min(r.width, r.height))), scrolls: s.scrollWidth > s.clientWidth, page: document.documentElement.scrollWidth <= window.innerWidth, cut: labels.filter((l) => l.cut) };
  });
  check("360: the ten shelves, 44 px or more, scrolling in the tray (not the page), no name cut off", fit.n === 10 && fit.min >= 44 && fit.scrolls && fit.page && fit.cut.length === 0, JSON.stringify(fit));
  await P.shot("6-shelves-360");
  await p.evaluate(() => (document.querySelector(".tray .scroller").scrollLeft = 1e5));
  await sleep(300);
  await P.shot("6-shelves-360-end");
  // The last shelf, scrolled to and tapped: open.
  await P.tapEl(P.shelfTile("Scenery"));
  check("360: the last shelf, scrolled to, opens with a tap", (await p.evaluate(() => document.querySelector(".tray")?.dataset.shelf)) === "Scenery");
  for (const tab of ["Industries", "Track", "Trains"]) await fitTab(P, tab, "360");
  await P.ctx.close();
}

// ---- desktop ---------------------------------------------------------------------------------------------------
{
  const P = await open({ viewport: { width: 1280, height: 800 } });
  const { p } = P;
  await P.learnAll();
  await sleep(600);
  await P.tapEl(".tabs button", "Industries");
  const at = await P.centre(P.shelfTile("Signal boxes"));
  await p.mouse.move(at[0], at[1]);
  await p.waitForFunction(() => { const e = document.querySelector(".tooltip"); return !!e && !e.hidden; }, null, { timeout: 5000, polling: 100 }).catch(() => {});
  const tip = await p.evaluate(() => {
    const e = document.querySelector(".tooltip");
    return e && !e.hidden ? { name: e.querySelector(".tip-name")?.textContent, detail: e.querySelector(".tip-detail")?.textContent, use: e.querySelector(".tip-use")?.textContent } : null;
  });
  check("desktop: hover on a shelf says its line and what's in it", tip?.name === "Signal boxes" && /points and signals/.test(tip?.detail ?? "") && /Signal box, Lever frame, Telegraph pole/.test(tip?.use ?? ""), JSON.stringify(tip));
  await P.shot("7-desktop-hover");
  await p.mouse.move(5, 5);
  for (const tab of ["Industries", "Track", "Trains"]) await fitTab(P, tab, "desktop");
  await P.ctx.close();
}

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
console.log(`${checks - failures}/${checks} passed`);
await b.close();
await server.close();
process.exit(failures > 0 ? 1 : 0);

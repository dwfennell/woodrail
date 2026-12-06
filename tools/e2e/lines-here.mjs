// "Lines here" on a place's card, a row a line with its trains (the user, 2026-12-06: Warehouse 1 with nine line pills,
// four of them with a train, and no telling which). On the user's own map, on a phone:
//   1. Warehouse 1 (depot 13): nine rows; the four with a train first, one train chip each, its cars as a strip; the
//      five with none after, saying "No trains", each with + Train.
//   2. A tap on a train chip: its cars under the row, each with what it holds, as the game has it (the payoff: the
//      loads are the economy's own, not just a list).
//   3. A tap on the chip again closes it; + Train on a line with none opens that line's sheet on its trains.
//   4. A line's name opens its sheet.
// Pictures go to the out dir (default e2e-out/lines-here): `after-*.png`.
//
// Usage: node tools/e2e/lines-here.mjs [out-dir]
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/lines-here";
mkdirSync(OUT, { recursive: true });
const USER_MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-12-06-warehouse-lines-here.txt`, "utf8").trim();
const WAREHOUSE = 13;
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5473, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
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

const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
const cdp = await ctx.newCDPSession(p);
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
/** Tap the first shown element matching `selector` (inside the card, scrolled into view); false if there's none. */
const tapEl = async (selector) => {
  const at = await p.evaluate((selector) => {
    const e = [...document.querySelectorAll(selector)].find((x) => x.getBoundingClientRect().width > 0 && !x.closest("[hidden]"));
    if (!e) return null;
    e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, selector);
  if (!at) return false;
  await frames();
  await tap(...at);
  return true;
};
/** What the card's "Lines here" shows. */
const linesHere = () =>
  p.evaluate(() => {
    const box = document.querySelector(".depot-card .depot-routes");
    if (!box || box.hidden) return null;
    const rows = [...box.querySelectorAll(".here-row")].map((r) => ({
      line: Number(r.dataset.line),
      name: r.querySelector(".here-name")?.textContent ?? "",
      stops: r.querySelector(".here-stops")?.textContent ?? "",
      empty: r.classList.contains("empty"),
      none: r.querySelector(".here-none")?.textContent ?? "",
      add: !!r.querySelector(".here-add"),
      trains: [...r.querySelectorAll(".here-train")].map((t) => ({ engine: Number(t.dataset.engine), text: t.textContent, strip: t.querySelector(".here-strip")?.textContent ?? "", icons: t.querySelectorAll(".here-car-icon").length, h: t.getBoundingClientRect().height })),
      detail: [...r.querySelectorAll(".here-car")].map((c) => [c.querySelector(".here-car-name")?.textContent ?? c.textContent, c.querySelector(".here-car-load")?.textContent ?? ""]),
    }));
    return { rows, newRoute: !!box.querySelector(".route-new-here"), title: document.querySelector(".depot-card .card-title, .depot-card h2")?.textContent ?? "" };
  });
const shot = async (name, at = ".depot-card .here-title") => {
  await p.evaluate((at) => document.querySelector(at)?.scrollIntoView({ block: "start" }), at);
  await frames();
  await p.screenshot({ path: `${OUT}/${name}.png` });
};

try {
  await p.goto(`${PAGE}#load=${encodeURIComponent(USER_MAP)}`);
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
  await p.keyboard.press("Escape");
  const world = await p.evaluate(() => ({ lines: window.woodrail.economy.lines.size, trains: [...window.woodrail.sim.trains()].length, }));
  check("the user's map: 46 lines, 18 trains", world.lines === 46 && world.trains === 18, JSON.stringify(world));
  // (Harness shortcut, not the thing under test: the card opened as a tap on the warehouse opens it.)
  await p.evaluate((id) => window.woodrail.interaction.openDepotCard(id), WAREHOUSE);
  await frames();
  await sleep(300);
  const v = await linesHere();
  check("1. Warehouse 1's card shows Lines here", !!v, JSON.stringify(v));
  const rows = v?.rows ?? [];
  check("1. nine rows, one a line", rows.length === 9, JSON.stringify(rows.map((r) => r.name)));
  const busy = rows.filter((r) => r.trains.length > 0);
  check("1. four lines with a train, first, one train chip each", busy.length === 4 && rows.slice(0, 4).every((r) => r.trains.length === 1 && !r.empty), JSON.stringify(rows.map((r) => [r.name, r.trains.length])));
  check(
    "1. …they're Blue 4, Teal 2, Green 4 and Purple 2",
    ["Blue line 4", "Teal line 2", "Green line 4", "Purple line 2"].every((n) => busy.some((r) => r.name === n)),
    JSON.stringify(busy.map((r) => r.name)),
  );
  const idle = rows.slice(4);
  check("1. five after them, dimmed, saying No trains, each with + Train", idle.length === 5 && idle.every((r) => r.empty && r.none === "No trains" && r.add && r.trains.length === 0), JSON.stringify(idle));
  check(
    "1. …Pink 3, Teal 3, Green 3, Green 2 and Yellow 4",
    ["Pink line 3", "Teal line 3", "Green line 3", "Green line 2", "Yellow line 4"].every((n) => idle.some((r) => r.name === n)),
    JSON.stringify(idle.map((r) => r.name)),
  );
  check("1. every row says its stops", rows.every((r) => /^\d+ stops?$/.test(r.stops)), JSON.stringify(rows.map((r) => r.stops)));
  // Each chip's strip: a glyph a car past the engines, as the train has them.
  const cars = await p.evaluate((engines) => engines.map((e) => window.woodrail.sim.findCar(e)?.train.cars.filter((c) => c.kind !== "engine").length ?? -1), busy.map((r) => r.trains[0].engine));
  check(
    "1. each train chip: its engine's name and a strip of its cars",
    busy.every((r, i) => r.trains[0].text.startsWith("🚂") && r.trains[0].icons === Math.min(cars[i], 6)),
    JSON.stringify(busy.map((r, i) => [r.trains[0].text, cars[i]])),
  );
  check("1. train chips are 44 px tall at least", busy.every((r) => r.trains[0].h >= 44), JSON.stringify(busy.map((r) => r.trains[0].h)));
  check("1. New route from here is kept", !!v?.newRoute);
  await shot("after-rows");

  // 2. A train's cars, under its row.
  const first = busy.find((r) => cars[busy.indexOf(r)] > 0) ?? busy[0];
  const engine = first.trains[0].engine;
  await tapEl(`.depot-routes .here-train[data-engine="${engine}"]`);
  await sleep(200);
  const v2 = await linesHere();
  const open = v2?.rows.find((r) => r.line === first.line);
  const truth = await p.evaluate((engine) => {
    const w = window.woodrail;
    const e = w.economy;
    return w.sim
      .findCar(engine)
      .train.cars.filter((c) => c.kind !== "engine")
      .map((c) => (c.kind === "passenger" ? { kind: c.kind, count: e.ridersOf(c.id).count } : { kind: c.kind, cargo: e.cargoOf(c.id).kind, count: e.cargoOf(c.id).count, room: e.wagonCapacity }));
  }, engine);
  check("2. a tap on a train chip: a line under its row for each car", !!open && open.detail.length === truth.length && truth.length > 0, JSON.stringify({ open: open?.detail, truth }));
  check(
    "2. …each car's load as the game has it (count/room, or Empty)",
    !!open && truth.every((c, i) => (c.kind === "passenger" ? open.detail[i][1].includes(`${c.count}/`) : c.count > 0 ? open.detail[i][1].endsWith(`${c.count}/${c.room}`) : open.detail[i][1] === "" || open.detail[i][1].startsWith("Empty"))),
    JSON.stringify({ open: open?.detail, truth }),
  );
  check("2. …and only under that row", (v2?.rows ?? []).filter((r) => r.detail.length > 0).length === 1);
  await shot("after-train-open", `.depot-card .here-row[data-line="${first.line}"]`);
  // A load changing redraws the detail (and only that).
  const changed = await p.evaluate((engine) => {
    const w = window.woodrail;
    const e = w.economy;
    // (Harness shortcut: a wagon's load set as a crane would, to see the open detail follow it.)
    const car = w.sim.findCar(engine).train.cars.find((c) => c.kind !== "engine" && c.kind !== "passenger");
    if (!car) return null;
    const goods = { van: "tools", hopper: "stone", timber: "log", tanker: "milk", reefer: "cheese", oiltank: "oil", carrier: "autos", mailvan: "mail", sortvan: "mail" };
    const kind = e.cargoOf(car.id).kind ?? goods[car.kind] ?? null;
    return { car: car.id, kind };
  }, engine);
  if (changed?.kind) {
    // Filled: its icon in the strip lights (the rows drawn again: a car filled or emptied changes the strip).
    await p.evaluate(({ car, kind }) => window.woodrail.economy.setCargo(car, kind, 1), changed);
    await frames();
    await sleep(200);
    const lit = await p.evaluate((engine) => [...document.querySelectorAll(`.depot-routes .here-train[data-engine="${engine}"] .here-car-icon`)].some((x) => !x.classList.contains("empty")), engine);
    check("2. a car filled: its icon in the train's strip is lit", lit);
    // More of the same: only the open detail is said again.
    await p.evaluate(({ car, kind }) => {
      const w = window.woodrail;
      w.__hereRows = document.querySelector(".depot-routes .here-rows");
      w.economy.setCargo(car, kind, 2);
    }, changed);
    await frames();
    await sleep(200);
    const after = await p.evaluate(({ car }) => {
      const w = window.woodrail;
      const loads = [...document.querySelectorAll(".depot-routes .here-car-load")].map((x) => x.textContent);
      return { same: w.__hereRows === document.querySelector(".depot-routes .here-rows"), loads, count: w.economy.cargoOf(car).count, room: w.economy.wagonCapacity };
    }, changed);
    check("2. its load growing: the open detail follows it, the rows aren't drawn again", after.same && after.count === 2 && after.loads.some((l) => l.endsWith(` 2/${after.room}`)), JSON.stringify(after));
  } else check("2. the open train has a wagon to load", false, JSON.stringify(changed));

  // 3. Closed again; + Train opens the line's sheet on its trains.
  await tapEl(`.depot-routes .here-train[data-engine="${engine}"]`);
  const v3 = await linesHere();
  check("3. a second tap closes it", (v3?.rows ?? []).every((r) => r.detail.length === 0), JSON.stringify(v3?.rows.map((r) => r.detail)));
  const idleLine = idle[0]?.line;
  await tapEl(`.depot-routes .here-row[data-line="${idleLine}"] .here-add`);
  await sleep(400);
  const sheet = await p.evaluate(() => ({ line: window.woodrail.lines.sheetLine(), add: [...document.querySelectorAll(".ls-h")].some((h) => h.getBoundingClientRect().width > 0 && /add one|Add a train/.test(h.textContent)) }));
  check("3. + Train on a line with none: its sheet, on Add a train", sheet.line === idleLine && sheet.add, JSON.stringify({ sheet, idleLine }));
  await p.screenshot({ path: `${OUT}/after-add-train.png` });

  // 4. A line's name opens its sheet.
  await p.keyboard.press("Escape");
  await sleep(300);
  await p.evaluate((id) => window.woodrail.interaction.openDepotCard(id), WAREHOUSE);
  await frames();
  await sleep(300);
  await tapEl(`.depot-routes .here-row[data-line="${first.line}"] .here-line`);
  await sleep(400);
  const sheet2 = await p.evaluate(() => window.woodrail.lines.sheetLine());
  check("4. a line's name opens its sheet", sheet2 === first.line, JSON.stringify({ sheet2, line: first.line }));
} catch (e) {
  failures++;
  console.log("FAIL", e.stack ?? e.message);
}

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? `${checks}/${checks} passed` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);

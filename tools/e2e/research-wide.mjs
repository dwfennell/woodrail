// End-to-end Research board on a desktop window (`npm run e2e:research-wide [-- <out dir>]`), at 2000×1100 with a
// mouse, on the user's late map (docs/agents/reports/2026-11-30-research-empty-2.txt, Jul 2031, "Pick research"; opened
// by the dev-only #load= link: setup, not what's tested). The board opened from the pill shows its web: cards in view
// with a height, every branch's band, and the ticket under it; no page errors. (User, 2026-11-29/30: the board showed
// its head and nothing else. Metro's ticket threw on its Metro train, a look read as a car, and the board, building
// the ticket before the web, drew neither.) Then every card's ticket draws (a tap on each), and a card that can be
// researched, picked by its ticket's Research button, starts: it's under way in the game, and the pill says so.
//
// Usage: npm run e2e:research-wide [-- <out dir>]   (default out: e2e-out/research-wide)
// Starts its own dev server (on 5398, or the next free port). Chromium: $CHROMIUM_PATH, else /opt/pw-browsers/chromium
// if present, else Playwright's own.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { batterySaverIn, testClockIn } from "../../scripts/e2e/lib/fast.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/research-wide";
mkdirSync(OUT, { recursive: true });
const MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-11-30-research-empty-2.txt`, "utf8").trim();
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5398, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = testClockIn(await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }));
// (Battery saver: the checks read the board's DOM, not its pixels. The high tier's ambient occlusion and depth of field
// at 2000×1100 cost about 8 s a frame on SwiftShader, the page's main thread all but stopped: the board's code, fetched
// on its first open, took 2 min to come, past the wait. A profile: 51 s of 54 in the renderer, not in the game's code.)
batterySaverIn(b);
const p = await b.newPage({ viewport: { width: 2000, height: 1100 }, deviceScaleFactor: 1 });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error" && !m.text().startsWith("[invariants]")) errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
/** A real click on the middle of the first visible element matching `selector`. */
const click = async (selector) => {
  const at = await p.evaluate((selector) => {
    const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);
  if (!at) return false;
  await p.mouse.click(at.x, at.y);
  await p.waitForTimeout(400);
  return true;
};
/** The board as a player sees it: its cards in the viewport with a size, its bands, its ticket. */
const board = () =>
  p.evaluate(() => {
    const root = document.querySelector(".board-panel");
    const seen = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    };
    return {
      open: !!root && !root.hidden,
      cards: root ? [...root.querySelectorAll(".bp-node:not(.hint)")].length : 0,
      inView: root ? [...root.querySelectorAll(".bp-node:not(.hint)")].filter(seen).length : 0,
      bands: root ? root.querySelectorAll(".bp-band").length : 0,
      bodyH: Math.round(root?.querySelector(".board-body")?.getBoundingClientRect().height ?? 0),
      ticket: root?.querySelector(".board-sheet .bp-ticket-head b")?.textContent ?? null,
    };
  });

try {
  await p.goto(`${PAGE}#load=${encodeURIComponent(MAP)}`);
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await p.keyboard.press("Escape");
  const pill = await p.evaluate(() => document.querySelector(".research-pill")?.textContent ?? "");
  check("the user's map: nothing under way, the pill says Pick research", /Pick\s*research/.test(pill), JSON.stringify(pill));

  // 1. The pill opens the board: its web is drawn, with cards in view, and the ticket under it.
  await click(".research-pill");
  await p.waitForFunction(() => document.querySelector(".board-panel:not([hidden]) .bp-node"), null, { timeout: 60000 }).catch(() => {});
  const v = await board();
  check("the pill opens the board", v.open, JSON.stringify(v));
  check("…its web has cards", v.cards >= 40, JSON.stringify(v));
  check("…a screenful of them in view, each with a size", v.inView >= 12, JSON.stringify(v));
  check("…every branch's band", v.bands >= 4, JSON.stringify(v));
  check("…the web has room (not collapsed)", v.bodyH >= 300, JSON.stringify(v));
  check("…and a ticket under it", !!v.ticket, JSON.stringify(v));
  check("no page errors opening it", errors.length === 0, errors.join(" | "));
  await shot("1-board");

  // 2. Every card's ticket draws (Metro's, with its Metro train, among them).
  const ids = await p.evaluate(() => [...document.querySelectorAll(".board-panel .bp-node:not(.hint)")].map((n) => n.dataset.id));
  const bad = [];
  for (const id of ids) {
    await p.evaluate((id) => document.querySelector(`.board-panel .bp-node[data-id="${id}"]`).click(), id);
    const t = await p.evaluate(() => ({ head: document.querySelector(".board-sheet .bp-ticket-head b")?.textContent ?? "", cards: document.querySelectorAll(".board-panel .bp-node").length }));
    if (!t.head || t.cards === 0) bad.push(id);
  }
  check("every card's ticket draws, the web staying", bad.length === 0 && ids.length > 0, `${ids.length} cards; bad: ${bad.join(", ")}`);
  check("…Metro's among them", ids.includes("metro"), "");
  check("no page errors on the tickets", errors.length === 0, errors.join(" | "));

  // 3. Picking a card that can be researched starts it: under way in the game, and the pill says so.
  const ready = await p.evaluate(() => document.querySelector(".board-panel .bp-node.ready")?.dataset.id ?? null);
  check("a card can be researched", !!ready, `${ready}`);
  if (ready) {
    await click(`.board-panel .bp-node[data-id="${ready}"]`);
    const button = await p.evaluate(() => [...document.querySelectorAll('.board-sheet [data-act="pick"]')].map((x) => x.textContent.trim()));
    check("…its ticket has a Research button", button.some((t) => /^Research/.test(t)), JSON.stringify(button));
    await click('.board-sheet [data-act="pick"]');
    const now = await p.evaluate(() => window.woodrail.progress().research.current);
    check("…a click starts it", now === ready, `${now}`);
    const label = await p.evaluate((id) => document.querySelector(`.board-panel .bp-node[data-id="${id}"] .bp-name`)?.textContent ?? "", ready);
    await p.waitForFunction((l) => (document.querySelector(".research-pill")?.textContent ?? "").includes(l), label, { timeout: 30000 }).catch(() => {});
    const after = await p.evaluate(() => document.querySelector(".research-pill")?.textContent ?? "");
    check("…the pill names it", after.includes(label), JSON.stringify({ label, after }));
    check("…and the board still shows its cards", (await board()).inView >= 12);
    await shot("2-picked");
  }
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  failures++;
  console.log("FAIL", e.stack ?? e);
  await shot("error");
}
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);

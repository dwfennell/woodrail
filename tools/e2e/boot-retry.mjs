// End-to-end the boot guard (`npm run e2e:boot-retry`, src/boot-guard.ts): one of the scripts the game's entry imports
// answers 503, as GitHub Pages does for a moment while a deploy goes out (the stuck loading screen of 2026-11-29). On a
// desktop page, headless, about 1 min:
// - once: the first fetch of it fails, the page reloads by itself and the game comes up; the count of tries is cleared.
// - always: every fetch fails; after the reloads it says so on the loading screen ("Tap to reload"), the bar still at
//   its start; the script is served again and a tap brings the game up.
// - carver gone: the track carver's code (and the piece workers) can't be fetched; the game comes up with stand-ins and
//   says so with the reload toast (src/render/carver.ts).
// - no WebGL: a browser with 3D drawing off gets a card saying what to try (src/ui/no-webgl.ts).
//
// Usage: npm run e2e:boot-retry [-- <out dir>]   (default out: e2e-out/boot-retry; a picture of the message)
// Starts its own dev server (on 5391, or the next free port). The built page fails the same way (a chunk named in the
// entry's imports and modulepreloads): the dev server's /src/lib/lazy.ts is one of main.ts's own imports.
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/boot-retry";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5391, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--mute-audio", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
/** One of the scripts main.ts imports before any of the game runs. */
const CHUNK = "**/src/lib/lazy.ts*";
const TRIES_KEY = "woodrail.bootTries";
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};

async function page() {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  const loads = { count: 0 };
  p.on("load", () => loads.count++);
  return { ctx, p, loads };
}
const titleUp = (p, timeout = 240000) => p.waitForFunction(() => !!window.woodrail?.title?.shown, null, { timeout });
const tries = (p) => p.evaluate((k) => sessionStorage.getItem(k), TRIES_KEY);

try {
  // 1. Once: the first fetch of the chunk answers 503, then it's served.
  {
    const { ctx, p, loads } = await page();
    let failed = 0;
    await p.route(CHUNK, (route) => (failed++ === 0 ? route.fulfill({ status: 503, body: "" }) : route.continue()));
    await p.goto(PAGE);
    await titleUp(p);
    check("once: the game came up after a 503 on one of its scripts", true);
    check("once: by reloading by itself, once", loads.count === 2 && failed >= 2, `${loads.count} loads, ${failed} fetches of the chunk`);
    check("once: the count of tries is cleared once the game runs", (await tries(p)) === null, String(await tries(p)));
    await ctx.close();
  }

  // 2. Always: every fetch fails; the reloads run out and the loading screen says so.
  {
    const { ctx, p, loads } = await page();
    let serve = false;
    await p.route(CHUNK, (route) => (serve ? route.continue() : route.fulfill({ status: 503, body: "" })));
    await p.goto(PAGE);
    const button = p.locator("#loading .load-retry");
    await button.waitFor({ state: "visible", timeout: 60000 });
    // (The button shows at DOMContentLoaded, before the page's load event that `loads` counts: wait for it.)
    await p.waitForLoadState("load");
    const note = await p.locator("#loading .boot-failed").textContent();
    check("always: the loading screen says the game couldn't be fetched", /Couldn't fetch the game/.test(note ?? ""), JSON.stringify(note));
    check("always: with a Tap to reload button", (await button.textContent()) === "Tap to reload");
    check("always: after three reloads by itself", loads.count === 4, `${loads.count} loads`);
    check("always: the bar still at its start (nothing of the game ran)", (await p.locator("#loading .load-bar").getAttribute("aria-valuenow")) === "0");
    await p.screenshot({ path: `${OUT}/boot-failed.png` });
    // A wait: no more reloads once it's asking.
    await p.waitForTimeout(8000);
    check("always: no more reloads while it asks", loads.count === 4, `${loads.count} loads`);
    serve = true;
    await button.click();
    await titleUp(p);
    check("always: a tap, once the script is served, brings the game up", true);
    check("always: the count of tries is cleared", (await tries(p)) === null);
    await ctx.close();
  }

  // 3. The track carver's code gone (a tab older than the build now served: crash report 2026-11-28). On the dev server
  // the piece workers import the same file, so they fail with it and the opening map's pieces wait on the carver here:
  // the game still comes up (stand-ins), says so with the reload toast, and nothing is left uncaught. (The worker's
  // own file isn't refused: on the dev server it's one of main.ts's imports, the boot guard's case above.)
  {
    const { ctx, p } = await page();
    const errors = [];
    p.on("pageerror", (e) => errors.push(String(e)));
    const asked = new Set();
    const gone = (route) => (asked.add(route.request().url().replace(/\?.*/, "").split("/").pop()), route.fulfill({ status: 404, body: "" }));
    await ctx.route("**/src/render/piece-carve.ts*", gone);
    await p.goto(PAGE);
    await titleUp(p);
    check("carver gone: the game came up all the same", true, [...asked].join(", "));
    check("carver gone: its code was asked for (and refused)", asked.has("piece-carve.ts"), [...asked].join(", "));
    const toast = p.locator("text=Couldn't fetch that part of the game");
    await toast.first().waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
    check("carver gone: the toast says so, with a tap to reload", (await toast.count()) > 0);
    check("carver gone: nothing uncaught", errors.length === 0, errors.slice(0, 2).join(" | "));
    await p.screenshot({ path: `${OUT}/carver-gone.png` });
    await ctx.close();
  }
} catch (e) {
  failures++;
  console.log("FAIL ran to the end", e?.message ?? e);
} finally {
  await b.close();
}
// 4. No WebGL at all (hardware acceleration off: three crash reports, 2026-11 to 2026-12): a card says the game needs
// 3D graphics and what to try, with Reload, and nothing is left uncaught (no crash report).
{
  const nb = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--mute-audio", "--disable-3d-apis"] });
  try {
    const p = await (await nb.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(String(e)));
    await p.goto(PAGE);
    const card = p.locator("#no-webgl-title");
    await card.waitFor({ state: "visible", timeout: 60000 });
    check("no WebGL: the card says the game needs 3D graphics", (await card.textContent()) === "Woodrail needs 3D graphics");
    check("no WebGL: with a Reload button", (await p.locator(".gl-lost-card button").textContent()) === "Reload");
    await p.waitForTimeout(3000);
    check("no WebGL: nothing uncaught", errors.length === 0, errors.slice(0, 2).join(" | "));
    await p.screenshot({ path: `${OUT}/no-webgl.png` });
  } catch (e) {
    failures++;
    console.log("FAIL no WebGL ran to the end", e?.message ?? e);
  } finally {
    await nb.close();
  }
}
await server.close();
const total = 17;
console.log(failures === 0 ? `${total}/${total} passed` : `${total - failures}/${total} passed (${failures} failed)`);
process.exit(failures === 0 ? 0 : 1);

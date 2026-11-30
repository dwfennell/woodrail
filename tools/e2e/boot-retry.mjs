// End-to-end the boot guard (`npm run e2e:boot-retry`, src/boot-guard.ts): one of the scripts the game's entry imports
// answers 503, as GitHub Pages does for a moment while a deploy goes out (the stuck loading screen of 2026-11-29). On a
// desktop page, headless, about 1 min:
// - once: the first fetch of it fails, the page reloads by itself and the game comes up; the count of tries is cleared.
// - always: every fetch fails; after the reloads it says so on the loading screen ("Tap to reload"), the bar still at
//   its start; the script is served again and a tap brings the game up.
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
} catch (e) {
  failures++;
  console.log("FAIL ran to the end", e?.message ?? e);
} finally {
  await b.close();
  await server.close();
}
const total = 10;
console.log(failures === 0 ? `${total}/${total} passed` : `${total - failures}/${total} passed (${failures} failed)`);
process.exit(failures === 0 ? 0 : 1);

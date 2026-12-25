// CPU throttle for any e2e script, to reproduce a slow CI runner locally: every page the script opens gets Chrome's
// CPU throttle (`Emulation.setCPUThrottlingRate`), without touching the script.
//
//   E2E_CPU=4 node --import ./scripts/e2e/lib/throttle.mjs tools/e2e/plots-ready.mjs
//   E2E_CPU=4 NODE_OPTIONS="--import ./scripts/e2e/lib/throttle.mjs" npm run -s e2e:touch
//
// It wraps playwright-core's `chromium.launch` (the scripts' own import is the same object): each context it makes, and
// each page made on the browser directly, throttles its pages as they open. (SwiftShader's raster runs in the GPU
// process, which this doesn't slow: it slows the page's main thread, where the game's own work is.)
import { chromium } from "playwright-core";

const RATE = Number(process.env.E2E_CPU ?? 0);
if (RATE > 1) {
  const throttle = async (page) => {
    try {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: RATE });
    } catch {
      // (A page closed before it could be throttled.)
    }
  };
  const watch = (ctx) => {
    ctx.on("page", (page) => void throttle(page));
    return ctx;
  };
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (...args) => {
    const b = await launch(...args);
    const newContext = b.newContext.bind(b);
    b.newContext = async (...a) => watch(await newContext(...a));
    const newPage = b.newPage.bind(b);
    b.newPage = async (...a) => {
      const page = await newPage(...a);
      await throttle(page);
      return page;
    };
    return b;
  };
  console.log(`(e2e: every page's CPU throttled ${RATE}×)`);
}

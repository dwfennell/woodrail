// End-to-end cloud saves (`npm run e2e:cloud`): devices (browser contexts, each with its own storage) and the Worker in
// cloud/, run locally (`wrangler dev --local` on free ports, its R2 in a temporary folder). A turns Cloud save on and is
// given a code; B types it in and carries on with A's railway; B's next change, sent as its page hides, is what A finds
// when it starts again. Then a code that's wrong, and one with nothing saved, are said so. Needs cloud/'s packages
// (`npm --prefix cloud ci`).
//
// Groups (scripts/e2e/lib/groups.mjs: `-- --list`, E2E_ONLY, resume, E2E_SHARD): `sandbox` (steps 1–6, devices A, B and
// E), `game-sync` (7–8) and `game-rewards` (9–10), each Game group on two devices of its own (C and D) with a code of its
// own, `auto` (F and G: cloud saves on by themselves, the title's Continue from cloud) and `itch` (H, an iPhone, the game
// in another site's frame). Each sets up its own devices, so it runs alone. The whole suite as one ran 19 min idle and
// 27 min with a CPU hog, so a gate's timeout fell on its last step: now a killed run keeps the groups that passed, and two
// shards can run at once (each has a Worker on free ports of its own: its own inspector port too, or the second wrangler
// can't start).
//
// On lib/boot.mjs (docs/agents/e2e.md, "Writing a suite on boot.mjs"): its dev server and browser, a context a device,
// "no page errors" (but for what the browser logs of the Worker's own answers: a 404 for a code with nothing under it, a
// 429 or 409, a request made offline). Its defaults, and why they're safe here:
//   - The test clock. What the cloud runs on is the wall clock, not game time: its upload rounds (`setTimeout`, 30 s
//     after a layout edit, 60 s with only progress), the 5 s autosave (`setInterval`), the start-up check's cut-off, and
//     the Worker's 10 s between uploads. Game time only moves the map: the Sandbox devices are paused, or (A in step 3b,
//     whose clock running on must send nothing) have nothing on the map that edits as it runs. Game mode's C and D are
//     the exception, on the game's own clock (`ownClock`): unpaused (the set-up and step 7a), a new game's forest cuts
//     logs as game time runs, each a progress edit that goes up on its own minute timer and may start the other page
//     again mid-step (`pauseBoth`); at real time instead of a fifteenth of it, those would come fifteen times as often.
//   - DPR 1 on the phones (B, E, F, and the itch iPhone's own context): every check measures in CSS pixels (a finger's
//     height, inside the screen). The pictures (docs/agents/shots/cloud-*) are written there only with SHOTS=1 (with
//     E2E_PHONE_DPR=2 for their old size), else into the out dir.
//   - Battery saver on the desktop-sized pages (A, C, D, G) and the clocks held still: no check looks at pixels.
// Waits are on state: the Worker's (its copy of a code, polled; when it'll take the next upload), the page's (its cloud
// meta in storage, an upload round awaited to its end: `uploadRound`), never a guessed time, but for step 3b's 36 s,
// which is what it measures.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { boot } from "./lib/boot.mjs";
import { inFrames } from "./lib/fast.mjs";
import { quiet, shot } from "./lib/shot.mjs";
import { still } from "./lib/still.mjs";
import { shownToast, toastLogIn, toastsSince } from "./lib/toasts.mjs";

const e2e = boot("cloud", { out: process.argv[2], ignoreConsole: /^Failed to load resource/ });
const { check, suite, errors, sleep } = e2e;
/** Where the pictures go: docs/agents/shots with SHOTS=1, else the out dir. */
const SHOTS = process.env.SHOTS ? new URL("../../docs/agents/shots/", import.meta.url).pathname : `${e2e.OUT}/`;
/** A desktop-sized page (A, C, D, G): a mouse, no touch. */
const DESK = { viewport: { width: 1280, height: 800 } };

/** A port nothing listens on (CLOUD_PORT if set): two shards of the suite each run a Worker of their own. */
const freePort = () =>
  new Promise((done, fail) => {
    const s = netServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

// The Worker, and the dev server (boot's) told where it is: started by the first group that runs (`--list`, or every
// group cached, starts nothing). `GAME`: the game's address, without its last slash.
let WORKER, GAME, persist, worker;
let workerLog = "";
const stopWorker = () => {
  try {
    if (worker) process.kill(-worker.pid, "SIGTERM");
  } catch {
    // gone
  }
};
// (Killed (a gate's timeout, ^C): the Worker goes too. It runs in a process group of its own, so it would outlive us.)
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    stopWorker();
    process.exit(130);
  });
let up = null;
const cloudUp = () =>
  (up ??= (async () => {
    const WORKER_PORT = Number(process.env.CLOUD_PORT ?? (await freePort()));
    WORKER = `http://127.0.0.1:${WORKER_PORT}`;
    // (Read by the game's build as the dev server starts: so set before boot starts it.)
    process.env.VITE_CLOUD_URL = WORKER;
    GAME = (await e2e.url()).replace(/\/$/, "");
    const ORIGIN = new URL(GAME).origin;
    persist = mkdtempSync(join(tmpdir(), "woodrail-cloud-"));
    worker = spawn("npx", ["wrangler", "dev", "--local", "--port", String(WORKER_PORT), "--inspector-port", String(await freePort()), "--ip", "127.0.0.1", "--persist-to", persist, "--var", `ALLOWED_ORIGINS:${ORIGIN}`, "--var", "CODE_KEY:e2e-only-key", "--show-interactive-dev-session=false"], {
      cwd: new URL("../../cloud/", import.meta.url),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    worker.stdout.on("data", (d) => (workerLog += d));
    worker.stderr.on("data", (d) => (workerLog += d));
    // (Up when it answers: a lookup without a code is a 400.)
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${WORKER}/v1/saves/sandbox`)).status === 400) break;
      } catch {
        // not up yet
      }
      if (i > 120) {
        console.log(workerLog);
        stopWorker();
        // (Nothing left behind: the next group starts the Worker afresh.)
        rmSync(persist, { recursive: true, force: true });
        worker = null;
        up = null;
        throw new Error("the Worker didn't start");
      }
      await sleep(500);
    }
  })());

/** Browser contexts a group opened: closed after it, whatever it left (`around` below). */
const contexts = [];
/** A page in a context of its own (boot's `page()`, not yet anywhere: `opts` as its), closed after its group. */
async function open(opts = {}) {
  const p = await e2e.page({ goto: false, ...opts });
  contexts.push(p.context());
  return p;
}
/** A device's page, played into Sandbox. `before(p)`: anything to set up before the game loads. */
async function device(opts = {}, before = async () => {}) {
  const p = await open(opts);
  await before(p);
  await p.goto(GAME);
  await inSandbox(p);
  return p;
}
/**
 * In a page's `init`: the game's own clock, not the test clock (C and D: see the header). `__e2eClock` reads as unset
 * whichever of the two init scripts runs first (Playwright doesn't say): set after this, the setter drops it; set
 * before, this replaces it.
 */
const ownClock = () => Object.defineProperty(window, "__e2eClock", { configurable: false, get: () => undefined, set: () => {} });
/** In a page's `init` (arg: the Worker's address): its requests to the Worker counted while out (`__e2eWorker.out`). */
const countWorkerFetches = (worker) => {
  const send = window.fetch.bind(window);
  const n = (window.__e2eWorker = { out: 0 });
  window.fetch = (input, ...rest) => {
    const url = typeof input === "string" ? input : (input?.url ?? String(input));
    if (!url.startsWith(worker)) return send(input, ...rest);
    n.out++;
    return send(input, ...rest).finally(() => n.out--);
  };
};
/**
 * The page's asks of the Worker all answered (`countWorkerFetches`), and none more over the next two frames: a title's
 * check of the codes it remembers, in the background, one code after another.
 */
async function workerQuiet(p) {
  for (let i = 0; i < 10; i++) {
    await e2e.until(p, () => window.__e2eWorker.out === 0);
    await e2e.frames(p);
    if (await p.evaluate(() => window.__e2eWorker.out === 0)) return;
  }
}

async function inSandbox(p) {
  await inMode(p, "sandbox");
}
/** Into a mode: playing (the HUD up: a reload into play skips the title), or its title card pressed. */
async function inMode(p, mode) {
  // (The loading screen goes once a mode's entered: before that the HUD and the title can both be hidden. Not a page
  // on its way out: one that took the cloud's copy has asked to start again on it (`reloadInto`'s "woodrail.resume",
  // taken by the next page as it starts), and is still up till that commits.)
  const playing = (mode) => window.woodrail?.mode?.() === mode && !window.woodrail.title.shown && !window.woodrail.hud.root.hidden && !!document.querySelector("#loading.done") && sessionStorage.getItem("woodrail.resume") === null;
  await p.waitForFunction(
    ([playing, mode]) => new Function(`return (${playing})`)()(mode) || (!!window.woodrail && window.woodrail.title.shown && !window.woodrail.title.root.classList.contains("placing") && document.querySelector(`.title-card.mode-${mode} .title-buttons .primary`) !== null),
    [String(playing), mode],
    { timeout: 180000 },
  );
  await p.evaluate((mode) => {
    if (window.woodrail.title.shown) document.querySelector(`.title-card.mode-${mode} .title-buttons .primary`).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click());
  }, mode);
  await p.waitForFunction(playing, mode, { timeout: 120000 });
}
const menu = async (p, label) => {
  await menuTap(p, label);
  // (☰ Cloud save: its card's code is fetched the first time, so the card is up a moment after the tap, not with it.)
  if (label === "Cloud save")
    await p
      .waitForFunction(() => document.querySelector(".cloud-card:not(.stats-card)")?.hidden === false, null, { timeout: 15000 })
      .catch(() => null);
};
const menuTap = (p, label) =>
  p.evaluate((label) => {
    const item = [...document.querySelectorAll(".menu .menu-item")].find((b) => b.textContent.includes(label));
    if (!item) throw new Error(`no menu item ${label}: ${[...document.querySelectorAll(".menu .menu-item")].map((b) => b.textContent).join(", ")}`);
    item.click();
    // (New game and New map open the new-game sheet: Hilly, the land this was written on, and Start.)
    document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click();
    document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click();
  }, label);
/** The card's button with these words, once it's there (the card's code is fetched the first time ☰ Cloud save opens it). */
const cardButton = (p, label) =>
  p
    .waitForFunction((label) => [...document.querySelectorAll(".cloud-card:not(.stats-card):not([hidden]) button")].some((b) => b.textContent.trim() === label), label, { timeout: 15000 })
    .catch(() => null);
const tap = async (p, label) => {
  await cardButton(p, label);
  await p.evaluate((label) => {
    const c = [...document.querySelectorAll(".cloud-card:not(.stats-card) button")].find((b) => b.textContent.trim() === label);
    if (!c) throw new Error(`no ${label} on the card: ${document.querySelector(".cloud-card:not(.stats-card)")?.textContent}`);
    c.click();
  }, label);
};
/**
 * A finger on the first shown element `sel` finds in `where` (the page `p`, or a frame filling it): scrolled to, stood
 * still (lib/still.mjs: a card popping in moves under the finger), then tapped at its middle.
 */
async function tapOn(p, where, sel) {
  const there = await where.evaluate((sel) => {
    const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && getComputedStyle(x).visibility !== "hidden");
    e?.scrollIntoView({ block: "center" });
    return !!e;
  }, sel);
  if (!there) throw new Error(`nothing to tap: ${sel}`);
  await still(where, sel);
  const r = await where.evaluate((sel) => {
    const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && getComputedStyle(x).visibility !== "hidden");
    if (!e) return null;
    const q = e.getBoundingClientRect();
    return [q.x + q.width / 2, q.y + q.height / 2];
  }, sel);
  if (!r) throw new Error(`nothing to tap: ${sel}`);
  await p.touchscreen.tap(r[0], r[1]);
}
const seed = (p) => p.evaluate(() => window.woodrail.landscape.seed);
/** The railway on screen is in the device's autosave (it's saved every 5 s while played). */
const autosaved = (p) => p.waitForFunction(() => (localStorage.getItem("woodrail.autosave.v3") ?? "").includes(`"seed":${window.woodrail.landscape.seed},`), null, { timeout: 20000 }).catch(async (e) => {
    console.log("autosave:", await p.evaluate(() => ({ seed: window.woodrail.landscape.seed, title: window.woodrail.title.shown, mode: window.woodrail.mode(), head: (localStorage.getItem("woodrail.autosave.v3") ?? "").slice(0, 80) })));
    throw e;
  });
/** The page's copies sent all answered (its cloud meta: none waiting on the Worker, as one sent as its page hid). */
const noneOut = (p) => e2e.until(p, () => Object.values(JSON.parse(localStorage.getItem("woodrail.cloud.v1") ?? "{}").modes ?? {}).every((m) => !m.sentAt));
// (The cloud card, not the play-stats card, which wears its look: `card cloud-card stats-card`.)
const card = (p) => p.evaluate(() => document.querySelector(".cloud-card:not(.stats-card)")?.textContent ?? "");
const remote = async (code, mode = "sandbox") => {
  const res = await fetch(`${WORKER}/v1/saves/${mode}`, { method: "HEAD", headers: { "X-Woodrail-Code": code } });
  return { status: res.status, savedAt: Number(res.headers.get("X-Saved-At")), size: Number(res.headers.get("Content-Length")) };
};

/**
 * A page's upload round, now, as its own timer would run it (or its being back online: the `online` event's
 * `CloudSync.flush`), awaited to its end (`CloudSync.idle`: its copy's answer in, or none to send). True if the round
 * took a later copy and the page is starting again on it (`reloadInto`'s "woodrail.resume" set, or the page gone under
 * the wait); false if it stays. (The class's `flush`, wrapped once a page, notes the instance: the game keeps none on
 * the debug handle.)
 */
const uploadRound = (p) =>
  p
    .evaluate(async () => {
      const { CloudSync } = await import("/src/persist/cloud.ts");
      if (!CloudSync.prototype.e2eFlush) {
        const flush = (CloudSync.prototype.e2eFlush = CloudSync.prototype.flush);
        CloudSync.prototype.flush = function (...a) {
          window.__e2eCloud = this;
          return flush.apply(this, a);
        };
      }
      dispatchEvent(new Event("online"));
      await window.__e2eCloud?.idle();
      return sessionStorage.getItem("woodrail.resume") !== null;
    })
    .catch((e) => {
      if (/context was destroyed|navigat|closed|detached/i.test(String(e?.message ?? e))) return true;
      throw e;
    });

/**
 * The game, told its connection is back (an upload round: the cloud's copy checked first), starts again on a newer copy:
 * told again each round it doesn't (a newer copy waits while a gesture is under way), from the next frame, up to two
 * minutes. On none, says what the game was doing.
 */
async function untilTaken(p) {
  let done = false;
  const loaded = p.waitForEvent("load", { timeout: 120_000 }).then(
    () => (done = true),
    () => {},
  );
  const end = Date.now() + 120_000;
  while (!done && Date.now() < end) {
    if (await uploadRound(p)) {
      await loaded;
      break;
    }
    await Promise.race([loaded, e2e.frames(p).catch(() => {})]);
  }
  if (!done) {
    const state = await p.evaluate(() => ({ mode: window.woodrail?.interaction?.mode?.kind, status: document.querySelector(".cloud-status")?.textContent ?? null, online: navigator.onLine })).catch((e) => String(e));
    throw new Error(`no reload onto the newer copy in 2 min: ${JSON.stringify(state)}`);
  }
}

/** The Worker's least time between two uploads under one code and mode (`MIN_PUT_INTERVAL_MS`, cloud/src/limits.ts). */
const PUT_GAP_MS = 10_000;
/**
 * Till the Worker takes the next upload under `code` for `mode`: `PUT_GAP_MS` past when it stored the last (its own
 * record, `X-Stored-At`, by its own clock, `X-Server-Now`), and a quarter second more. Often it's past already.
 */
async function pastLimit(code, mode) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`${WORKER}/v1/saves/${mode}`, { method: "HEAD", headers: { "X-Woodrail-Code": code } });
    const stored = Number(res.headers.get("X-Stored-At"));
    const now = Number(res.headers.get("X-Server-Now"));
    if (!res.ok || !stored) return;
    // (A Worker that doesn't say its time: the whole gap and a second, as before.)
    if (!now) return sleep(PUT_GAP_MS + 1000);
    const left = stored + PUT_GAP_MS + 250 - now;
    if (left <= 0) return;
    await sleep(left);
  }
}

suite.add(
  "sandbox",
  async () => {
    // 1. A: a new map, then Cloud save on: a code, and the railway in the cloud.
    const a = await device(DESK);
    const ctxA = a.context();
    check("Cloud save is in the menu (VITE_CLOUD_URL set)", await a.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].some((b) => b.textContent.includes("Cloud save"))));
    // (Paused, so A's railway stays as it is while B plays: its clock would run on, and that's a change too.)
    await a.evaluate(() => (window.woodrail.paused = true));
    await menu(a, "New map");
    await a.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    const seedA = await seed(a);
    await autosaved(a);
    await menu(a, "Cloud save");
    check("the card says what it's for, off", /Keep your railway safe online/.test(await card(a)), await card(a));
    await tap(a, "Turn on");
    await a.waitForFunction(() => /Saved online/.test(document.querySelector(".cloud-status")?.textContent ?? ""), null, { timeout: 30000 }).catch(async (e) => {
      console.log("card:", await card(a), "\nworker:", workerLog.slice(-2000));
      throw e;
    });
    const shown = await a.evaluate(() => document.querySelector(".cloud-code").textContent);
    const code = shown.trim().replace(/ /g, "-");
    check("on: a code of three words and four digits, and “Saved online”", /^[a-z]{3,5}-[a-z]{3,5}-[a-z]{3,5}-\d{4}$/.test(code), `${shown} · ${await a.evaluate(() => document.querySelector(".cloud-status").textContent)}`);
    check("…with the kind warning", /Share it only with people you'd let play your railway/.test(await card(a)));
    check("the code is never in a URL", !(await a.evaluate(() => location.href)).includes(code.split("-")[0]));
    const r1 = await remote(code);
    check("A's railway is in the cloud", r1.status === 200 && r1.size > 0, JSON.stringify(r1));
    await tap(a, "Done");

    // 2. B: a new device. Types the code (in capitals, with spaces): carries on with A's railway.
    const bp = await device();
    const ctxB = bp.context();
    const seedB0 = await seed(bp);
    await menu(bp, "Cloud save");
    await tap(bp, "Load with a code");
    await bp.fill(".cloud-input", "not a code");
    await tap(bp, "Load");
    await bp.waitForFunction(() => !document.querySelector(".cloud-error")?.hidden, null, { timeout: 10000 });
    check("a malformed code is said so", /three words and four numbers/.test(await bp.evaluate(() => document.querySelector(".cloud-error").textContent)));
    await bp.fill(".cloud-input", "zebra zebra zebra 0000");
    await tap(bp, "Load");
    await bp.waitForFunction(() => /No railway/.test(document.querySelector(".cloud-error")?.textContent ?? ""), null, { timeout: 15000 });
    check("a code with nothing saved is said so", true);
    await bp.fill(".cloud-input", shown.toUpperCase());
    const reloaded = bp.waitForEvent("load", { timeout: 60000 });
    await tap(bp, "Load");
    await reloaded;
    await inSandbox(bp);
    const seedB = await seed(bp);
    check("B carries on with A's railway (after a reload, straight into Sandbox)", seedB === seedA && seedB0 !== seedA, `A ${seedA}; B ${seedB0} → ${seedB}`);
    check("B keeps the code", (await bp.evaluate(() => JSON.parse(localStorage.getItem("woodrail.cloud.v1")).code)) === code);

    // 2b. E: a new device, from the title screen's "Load with a code" (by taps): Cancel goes back to the title; the code
    // and Load start the game on A's railway.
    const ep = await open();
    const titleUp = async () => {
      await ep.goto(GAME);
      await ep.waitForFunction(() => !!window.woodrail && window.woodrail.title.shown && !window.woodrail.title.root.classList.contains("placing") && !!document.querySelector(".title-cloud"), null, { timeout: 180000 });
    };
    const tapEl = (sel) => tapOn(ep, ep, sel);
    // (First with the code entry's own code out of reach: the title says so itself, as a toast isn't seen over it.)
    const noCard = (route) => route.abort();
    await ep.route(/cloud-card/, noCard);
    await titleUp();
    await tapEl(".title-cloud");
    await ep.waitForSelector(".title-cloud-failed", { timeout: 15000 }).catch(() => null);
    const failed = await ep.evaluate(() => {
      const b = document.querySelector(".title-cloud-failed");
      const q = b?.getBoundingClientRect();
      return { text: b?.textContent ?? "", h: q?.height ?? 0, inside: !!q && q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth };
    });
    check("title: Load with a code out of reach (offline) says so there, with a tap to reload", /Tap here to reload/.test(failed.text) && failed.h >= 44 && failed.inside, JSON.stringify(failed));
    await e2e.shot(ep, "title-code-out-of-reach").catch(() => {});
    await ep.unroute(/cloud-card/, noCard);
    // (What that failure logs is this step's own doing: those lines only, and only the ones there by now.)
    for (let k = errors.length - 1; k >= 0; k--) if (/cloud-card/.test(errors[k]) && /fetch/i.test(errors[k])) errors.splice(k, 1);
    await titleUp();
    const link = await ep.evaluate(() => {
      const q = document.querySelector(".title-cloud").getBoundingClientRect();
      return { text: document.querySelector(".title-cloud").textContent, h: q.height, inside: q.left >= 0 && q.right <= innerWidth };
    });
    check("title: a quiet “Load with a code”, a finger's height", /Load with a code/.test(link.text) && link.h >= 44 && link.inside, JSON.stringify(link));
    await tapEl(".title-cloud");
    // (The entry open over the title, the title's cards hidden behind it, and done popping in.)
    await e2e.until(ep, () => {
      const c = document.querySelector(".title-screen .cloud-card");
      return !!c && !c.hidden && getComputedStyle(document.querySelector(".title-cards")).visibility === "hidden";
    }, null, 10000);
    await e2e.calm(ep);
    const entry = await ep.evaluate(() => {
      const c = document.querySelector(".title-screen .cloud-card");
      const q = c?.getBoundingClientRect();
      return { open: !!c && !c.hidden, input: !!c?.querySelector(".cloud-input"), says: c?.textContent ?? "", inside: !!q && q.top >= 0 && q.bottom <= innerHeight, cards: getComputedStyle(document.querySelector(".title-cards")).visibility };
    });
    check("…opens the code entry over the title, saying what Load does", entry.open && entry.input && /is kept, and you can bring it back/.test(entry.says) && entry.inside && entry.cards === "hidden", JSON.stringify(entry));
    await tapEl(".title-screen .cloud-card button:not(.primary)");
    await e2e.until(ep, () => document.querySelector(".title-screen .cloud-card").hidden && getComputedStyle(document.querySelector(".title-cards")).visibility === "visible", null, 10000);
    const back = await ep.evaluate(() => ({ closed: document.querySelector(".title-screen .cloud-card").hidden, title: window.woodrail.title.shown, cards: getComputedStyle(document.querySelector(".title-cards")).visibility }));
    check("…Cancel: back to the title", back.closed && back.title && back.cards === "visible", JSON.stringify(back));
    await tapEl(".title-cloud");
    await ep.fill(".title-screen .cloud-input", shown);
    const eLoaded = ep.waitForEvent("load", { timeout: 60000 });
    await tapEl(".title-screen .cloud-card button.primary");
    await eLoaded;
    await ep.waitForFunction(() => window.woodrail?.mode?.() === "sandbox" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
    const seedE = await seed(ep);
    check("…Load: the game starts on A's railway", seedE === seedA, `A ${seedA}; E ${seedE}`);
    await ep.context().close();

    // 3. B changes the railway (another new map), and its page hides: sent on the way out.
    await menu(bp, "New map");
    await bp.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    const seedB2 = await seed(bp);
    await autosaved(bp);
    // (Past the Worker's 10 s between uploads.)
    await pastLimit(code, "sandbox");
    await bp.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    let r2 = r1;
    for (let i = 0; i < 40 && r2.savedAt === r1.savedAt; i++) {
      await sleep(250);
      r2 = await remote(code);
    }
    check("B's change is sent as its page hides", r2.savedAt > r1.savedAt, `${r1.savedAt} → ${r2.savedAt}`);

    // 3b. (QA B1) A, open and running (its clock going on, nothing edited) past its 30 s timer: it sends nothing, so
    // B's edit stays.
    await a.evaluate(() => (window.woodrail.paused = false));
    // (A fixed wait: time is what's measured here, A's upload round (30 s on the wall clock) passing with nothing sent.)
    await sleep(36_000);
    const r3 = await remote(code);
    check("a device only open, running, sends nothing over another's edit (QA B1)", r3.savedAt === r2.savedAt, `${r2.savedAt} → ${r3.savedAt}`);

    // 4. A starts again: B's newer railway is the one it opens (A hadn't changed its own: no backup, no toast).
    await a.reload();
    await inSandbox(a);
    check("A, started again, opens B's newer railway", (await seed(a)) === seedB2, `A ${await seed(a)}; B ${seedB2}`);
    await menu(a, "Cloud save");
    check("…with no backup offered (nothing of A's was lost)", !/Bring back/.test(await card(a)), await card(a));
    await tap(a, "Done");
    console.log(`  bundle sizes (gzipped): ${r1.size} B, ${r2.size} B`);

    /** Wait for the cloud's copy to be other than `was` (an upload landing). */
    const landed = async (was) => {
      let r = await remote(code);
      for (let i = 0; i < 60 && r.savedAt === was.savedAt; i++) {
        await sleep(250);
        r = await remote(code);
      }
      return r;
    };

    // 5. (QA B3) Both paused. A edits (a new map) and its page hides: sent. B, which only sat there (its pages hid and
    // saved, nothing edited), starts again: it takes A's, and sends nothing over it.
    await a.evaluate(() => (window.woodrail.paused = true));
    await bp.evaluate(() => (window.woodrail.paused = true));
    // (B's backup now: its own first railway, kept when it took A's code. A sync now mustn't add another.)
    const keptB = () => bp.evaluate(() => localStorage.getItem("woodrail.cloud.backup.sandbox"));
    const keptB0 = await keptB();
    await bp.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    // (Whatever B sent as it hid answered, then past the Worker's 10 s since the last upload: A's is taken.)
    await noneOut(bp);
    await pastLimit(code, "sandbox");
    await menu(a, "New map");
    await a.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    const seedA3 = await seed(a);
    await autosaved(a);
    await a.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    const r4 = await landed(r3);
    await bp.reload();
    await inSandbox(bp);
    // (B's start-up check done: A's copy taken, nothing of B's own to send or out. Had B sent one over it, this would
    // run out its time, and the cloud's copy below say so.)
    await e2e.until(
      bp,
      (want) => {
        const m = JSON.parse(localStorage.getItem("woodrail.cloud.v1") ?? "{}").modes?.sandbox;
        return !!m && m.remoteSavedAt === want && !m.dirty && !m.sentAt;
      },
      r4.savedAt,
    );
    const r5 = await remote(code);
    await menu(bp, "Cloud save");
    check(
      "a device that only sat there takes the other's edit at its next start, and sends nothing over it (QA B3)",
      r4.savedAt > r3.savedAt && (await seed(bp)) === seedA3 && r5.savedAt === r4.savedAt && (await keptB()) === keptB0,
      `cloud ${r3.savedAt} → ${r4.savedAt} → ${r5.savedAt}; A ${seedA3}; B ${await seed(bp)}`,
    );
    await tap(bp, "Done");

    // 6. (QA B2) A goes offline and edits (a new map). B edits later (another), and sends it. A back online: B's edit
    // was the later, so A takes it (the game starts again on it, and says so), A's kept to restore; nothing sent over B's.
    await ctxA.setOffline(true);
    await menu(a, "New map");
    await a.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    const seedAOff = await seed(a);
    await autosaved(a);
    await pastLimit(code, "sandbox");
    await menu(bp, "New map");
    await bp.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    const seedB6 = await seed(bp);
    await autosaved(bp);
    await bp.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    const r6 = await landed(r5);
    await ctxA.setOffline(false);
    await untilTaken(a);
    await inSandbox(a);
    const told = await a.evaluate(() => document.querySelector(".toast")?.textContent ?? "");
    const r7 = await remote(code);
    await menu(a, "Cloud save");
    check(
      "back online, an edit made offline before the other device's: A takes B's (and says so), keeps its own to restore, sends nothing over it (QA B2)",
      seedAOff !== seedB6 && (await seed(a)) === seedB6 && r7.savedAt === r6.savedAt && /Bring back the other railway/.test(await card(a)) && /newer railway/.test(told),
      `A offline ${seedAOff}; B ${seedB6}; A now ${await seed(a)}; cloud ${r6.savedAt} → ${r7.savedAt}; said “${told}”; card ${await card(a)}`,
    );
    await ctxA.close();
    await ctxB.close();
  },
  { about: "steps 1–6: A turns Cloud save on, B takes the code; a page hidden sends; QA B1, B2, B3" },
);

/**
 * 7. Game mode, two more devices on a code of their own (C and D, each group its own pair): C turns Cloud save on, D
 * takes the code. With what the Game groups' steps use to send, wait and look.
 */
async function gameDevices() {
  // (Both on the game's own clock: see the header.)
  const c = await open({ ...DESK, init: ownClock });
  await c.goto(GAME);
  await inMode(c, "game");
  await c.waitForFunction(() => localStorage.getItem("woodrail.game.v2") !== null, null, { timeout: 30000 });
  await menu(c, "Cloud save");
  await tap(c, "Turn on");
  await c.waitForFunction(() => /Saved online/.test(document.querySelector(".cloud-status")?.textContent ?? ""), null, { timeout: 30000 });
  const code2 = (await c.evaluate(() => document.querySelector(".cloud-code").textContent)).trim().replace(/ /g, "-");
  await tap(c, "Done");
  const d = await open({ ...DESK, init: ownClock });
  await d.goto(GAME);
  await inMode(d, "game");
  await menu(d, "Cloud save");
  await tap(d, "Load with a code");
  await d.fill(".cloud-input", code2);
  const dIn = d.waitForEvent("load", { timeout: 60000 });
  await tap(d, "Load");
  await dIn;
  await inMode(d, "game");
  const coins = (p) => p.evaluate(() => window.woodrail.progress().coins);
  const remote2 = async () => {
    const res = await fetch(`${WORKER}/v1/saves/game`, { method: "HEAD", headers: { "X-Woodrail-Code": code2 } });
    return { savedAt: Number(res.headers.get("X-Saved-At")), layoutAt: Number(res.headers.get("X-Layout-At")), layoutStoredAt: Number(res.headers.get("X-Layout-Stored-At")) };
  };
  /** Till the Worker takes the next upload under this code (`pastLimit`). */
  const pastLimit2 = () => pastLimit(code2, "game");
  /**
   * Till neither page has anything waiting to go up: each one's upload round, now (as its minute timer would), and
   * whatever it then plays on (a merge may start it again on the other's later copy, with its own to send again).
   */
  const waitingToSend = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("woodrail.cloud.v1")).modes.game.dirty).catch(() => true);
  const quiesce = async () => {
    for (let i = 0; i < 6; i++) {
      const waiting = [];
      for (const p of [c, d]) {
        await inMode(p, "game");
        if (await waitingToSend(p)) waiting.push(p);
      }
      if (waiting.length === 0) return;
      // (Each one's round to its end: its copy in, or the page starting again on the other's; then looked at again.)
      for (const p of waiting) {
        await pastLimit2();
        await uploadRound(p);
      }
    }
    throw new Error("the pages never stopped having something to send");
  };
  /** The coins in the cloud's copy of the game (its bundle: gzipped JSON of the mode's storage keys). */
  const cloudCoins2 = async () => {
    const res = await fetch(`${WORKER}/v1/saves/game`, { headers: { "X-Woodrail-Code": code2 } });
    if (!res.ok) return null;
    const bundle = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString());
    return JSON.parse(bundle.keys["woodrail.game.progress.v1"] ?? "{}").coins ?? null;
  };
  /**
   * Started again, on the cloud's copy. The game waits on its start-up check of the cloud for 3 s past loading, then
   * cuts it off and leaves the cloud's copy for its next upload round, which a page with nothing of its own to send
   * hasn't got (QA 2026-11-01: C, reloaded, kept 375 coins where the cloud had 405). Headless, where a frame takes
   * seconds, the check is cut off now and then: the page is started again, as a player opening it again would.
   */
  const restart = async (p) => {
    for (let i = 0; i < 4; i++) {
      await p.reload();
      await inMode(p, "game");
      const m = await p.evaluate(() => JSON.parse(localStorage.getItem("woodrail.cloud.v1")).modes.game);
      if (m.dirty || m.remoteSavedAt === (await remote2()).savedAt) return;
      console.log(`  (${p === c ? "C" : "D"}'s start-up check was cut off: started again)`);
    }
  };
  /**
   * The cloud's copy once it's other than `was` (an upload landing: one sent as a page hid), or after 15 s. (A round a
   * suite starts itself is awaited to its end instead: `uploadRound`.)
   */
  const landed2 = async (was) => {
    let r = await remote2();
    for (let i = 0; i < 60 && r.savedAt === was.savedAt; i++) {
      await sleep(250);
      r = await remote2();
    }
    return r;
  };
  const earnOn = async (p, n) => {
    const want = await p.evaluate((n) => (window.woodrail.progress().coins += n), n);
    await p.waitForFunction((w) => JSON.parse(localStorage.getItem("woodrail.game.progress.v1")).coins === w, want, { timeout: 15000 });
    return want;
  };
  /**
   * A page's next upload round, now (as its timer would, in a minute: the cloud's copy checked first, and merged), and
   * whatever it then plays on (a merge may reload it onto the later railway) is in play. A merge that took the other's
   * later copy starts the page again on it, with the merged copy still to go up, and sends nothing that round: that
   * copy goes in a second round, now too (its timer would send it in a minute).
   */
  const hideAndSettle = async (p, was) => {
    let r = was;
    for (let i = 0; i < 3; i++) {
      await inMode(p, "game");
      // (The round to its end: its copy in, or none sent, or the page starting again on the later railway.)
      await uploadRound(p);
      r = await remote2();
      await inMode(p, "game");
      if (r.savedAt !== was.savedAt || !(await waitingToSend(p))) break;
      await pastLimit2();
    }
    return r;
  };
  // From here both games are paused (a setup shortcut, not what's tested: the steps below make the earnings and send
  // each upload themselves). Running, a new game's forest cuts logs (its `counts`: a progress edit every 15 s or so),
  // so each page also sends its progress on its own minute timer, and one that then finds the other's later copy
  // starts again on it (by design). At a moment of its own, that cut a step off (QA 2026-11-01: `progress` of
  // undefined, D reloading in the middle of step 8). Then what either still has to send goes now.
  const pauseBoth = async () => {
    for (const p of [c, d]) {
      await inMode(p, "game");
      await p.evaluate(() => (window.woodrail.paused = true));
    }
    // (Kept by the 5 s save, so a copy one takes from the other is paused too: till each one's saved session says so.)
    for (const p of [c, d]) await e2e.until(p, () => JSON.parse(localStorage.getItem("woodrail.game.v2.session") ?? "null")?.paused === true, null, 20000);
    await quiesce();
  };
  return { c, d, code2, coins, remote2, pastLimit2, waitingToSend, quiesce, cloudCoins2, restart, landed2, earnOn, hideAndSettle, pauseBoth };
}

suite.add(
  "game-sync",
  async () => {
    // The game's progress (coins, with trains running) goes up too, but a layout edit outranks it.
    const { c, d, coins, remote2, pastLimit2, cloudCoins2, restart, landed2, earnOn, hideAndSettle, pauseBoth } = await gameDevices();
    // 7a. C only earns (a delivery's coins: no edit of the layout), and its page hides. D did nothing: started again,
    // it has C's coins.
    const g0 = await remote2();
    await pastLimit2();
    const earned = await c.evaluate(() => (window.woodrail.progress().coins += 120));
    // (The 5 s save sees the progress changed: an edit, of the progress kind.)
    await c.waitForFunction((n) => JSON.parse(localStorage.getItem("woodrail.game.progress.v1")).coins === n, earned, { timeout: 15000 });
    await c.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    // (Landed: the cloud's copy has C's coins, not just any new copy. C's own minute timer may have sent a copy of its
    // progress just before (the forest's logs cut), and then the Worker turns the one sent as the page hid away as too soon
    // (429, 10 s between uploads): C keeps it and sends it on its next round, prompted here as being back online does.
    // QA 2026-11-01: it failed every run, D reloading onto C's earlier copy, without the coins.)
    let g1 = await landed2(g0);
    for (let i = 0; i < 6 && (await cloudCoins2()) !== earned; i++) {
      await pastLimit2();
      await inMode(c, "game");
      await uploadRound(c);
      g1 = await remote2();
    }
    await restart(d);
    check(
      "Game mode: coins earned on one device (trains running, no layout edit) go up, and the other takes them",
      g1.savedAt > g0.savedAt && g1.layoutAt === g0.layoutAt && (await coins(d)) === earned,
      `cloud ${g0.savedAt} → ${g1.savedAt} (layout at ${g0.layoutAt} → ${g1.layoutAt}); C ${earned}; D ${await coins(d)}`,
    );


    await pauseBoth();

    // 7b. C earns more (not sent yet); D lays a piece of track, sent as its page hides. C's next upload finds D's layout
    // edit: it outranks C's progress, though C's came later. C takes D's railway (starting again on it, and saying so,
    // its own copy kept to restore), but its earnings are merged in (CoS: not rolled back by one piece of track), and
    // go up on D's railway.
    await pastLimit2();
    const piecesD = await d.evaluate(() => {
      const w = window.woodrail;
      const g = w.interaction.groundAt(innerWidth / 2, innerHeight / 2);
      w.editor().place("straight-216", { x: g.x, z: g.z, heading: 0 }, 0, false);
      return w.layout.pieceCount;
    });
    // (The piece down, and the cloud told of D's layout edit (`CloudSync.edited`), to go up.)
    await d.waitForFunction((n) => {
      const m = JSON.parse(localStorage.getItem("woodrail.cloud.v1") ?? "{}").modes?.game;
      return window.woodrail.layout.pieceCount === n && !!m?.dirty && !!m.layout;
    }, piecesD);
    await d.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    // (D's layout copy in: by when the cloud stored a layout edit, not by a fixed wait. Sent as the page hid, it can meet
    // a 409 if C's progress went up just then: D, still with it to send, is prompted again (a round of its own, awaited
    // to its end) till it's in. QA's race.)
    const layoutIn = (g) => g.layoutStoredAt > g1.layoutStoredAt;
    await noneOut(d);
    let g2 = await remote2();
    for (let i = 0; i < 6 && !layoutIn(g2); i++) {
      await pastLimit2();
      await inMode(d, "game");
      await uploadRound(d);
      g2 = await remote2();
    }
    const dCoins = await coins(d);
    const more = await c.evaluate(() => (window.woodrail.progress().coins += 55));
    await c.waitForFunction((n) => JSON.parse(localStorage.getItem("woodrail.game.progress.v1")).coins === n, more, { timeout: 15000 });
    // (C's next upload, now rather than in a minute.)
    await untilTaken(c);
    await inMode(c, "game");
    const toldC = await c.evaluate(() => document.querySelector(".toast")?.textContent ?? "");
    const g3 = await remote2();
    await menu(c, "Cloud save");
    check(
      "Game mode: a layout edit outranks progress made later: C takes D's track (and says so, its own kept to restore), its earnings merged in",
      g2.layoutAt > g1.layoutAt && (await c.evaluate(() => window.woodrail.layout.pieceCount)) === piecesD && (await coins(c)) === dCoins + 55 && g3.layoutAt === g2.layoutAt && /newer railway/.test(toldC) && /Bring back the other railway/.test(await card(c)),
      `D pieces ${piecesD}, C now ${await c.evaluate(() => window.woodrail.layout.pieceCount)}; D coins ${dCoins}, C earned +55 → ${await coins(c)}; cloud layout ${g2.layoutAt} → ${g3.layoutAt}; said “${toldC}”`,
    );

    // 8. Both earn (progress only, on both): merged, nothing lost, nothing said. Then one learns a blueprint while the
    // other earns: both keep both.
    await tap(c, "Done");
    // (The toast keeps its words when it goes: cleared on D, so "no toast" below reads only what's said from here, not a
    // note from 7b, where D's layout copy can meet C's progress going up just then and say so.)
    await d.evaluate(() => (document.querySelector(".toast").textContent = ""));
    const syncedCoins = await coins(c);
    const g4 = await remote2();
    await pastLimit2();
    await earnOn(c, 200);
    await earnOn(d, 30);
    const g5 = await hideAndSettle(c, g4);
    await pastLimit2();
    const g6 = await hideAndSettle(d, g5);
    await restart(c);
    const both = { c: await coins(c), d: await coins(d), toasts: await d.evaluate(() => document.querySelector(".toast")?.textContent ?? "") };
    check(
      "Game mode: both earn; after each syncs and reloads, both have the sum (and no toast)",
      g6.savedAt > g5.savedAt && both.c === syncedCoins + 230 && both.d === syncedCoins + 230 && !/kept/.test(both.toasts),
      `synced ${syncedCoins}; C +200, D +30 → C ${both.c}, D ${both.d}; said “${both.toasts}”`,
    );
    await pastLimit2();
    const learnt = await c.evaluate(() => {
      const w = window.woodrail;
      const id = ["switches", "bridges", "routes", "junctions"].find((t) => !w.progress().learned.has(t));
      w.learn(id);
      return id;
    });
    await c.waitForFunction((id) => JSON.parse(localStorage.getItem("woodrail.game.progress.v1")).learned.includes(id), learnt, { timeout: 15000 });
    const earned2 = (await earnOn(d, 45)) - both.d;
    const g7 = await hideAndSettle(c, g6);
    await pastLimit2();
    await hideAndSettle(d, g7);
    await restart(c);
    const kept = await Promise.all([c, d].map((p) => p.evaluate((id) => ({ learned: window.woodrail.progress().learned.has(id), coins: window.woodrail.progress().coins }), learnt)));
    check(
      "Game mode: one learns a blueprint while the other earns: both keep both",
      kept.every((k) => k.learned && k.coins === both.d + earned2),
      `learned ${learnt}; ${JSON.stringify(kept)} (want coins ${both.d + earned2})`,
    );
  },
  { about: "steps 7–8: Game mode on C and D: coins go up; a layout edit outranks later progress; both earn; a blueprint and coins" },
);

suite.add(
  "game-rewards",
  async () => {
    const { c, d, coins, remote2, pastLimit2, restart, hideAndSettle, pauseBoth } = await gameDevices();
    await pauseBoth();

    // 9. One town grows on both devices (each draws its own cards): after both sync, one offer for it, not two.
    await pastLimit2();
    const grow = (p) =>
      p.evaluate(async () => {
        const w = window.woodrail;
        const { offerOnGrowth } = await import("/src/game/rewards.ts");
        offerOnGrowth(w.progress(), w.world, "Testbury", 2, Math.random);
      });
    const offersFor = (p) => p.evaluate(() => window.woodrail.progress().offers.filter((o) => o.from === "Testbury" && o.level === 2).length);
    await grow(c);
    await grow(d);
    for (const p of [c, d]) await p.waitForFunction(() => (localStorage.getItem("woodrail.game.progress.v1") ?? "").includes("Testbury"), null, { timeout: 15000 });
    const g8 = await remote2();
    const g9 = await hideAndSettle(c, g8);
    await pastLimit2();
    await hideAndSettle(d, g9);
    await restart(c);
    const offers = { c: await offersFor(c), d: await offersFor(d) };
    check("Game mode: one town's growth seen on both devices is one reward offer, not two (QA)", offers.c === 1 && offers.d === 1, JSON.stringify(offers));

    // 10. A city's offer synced to both, and its 200 coins taken on both before they sync again: paid once (QA: 400).
    await pastLimit2();
    const city = (p) => p.evaluate(() => window.woodrail.progress().offers.some((o) => o.from === "Testbury" && o.level === 3));
    await c.evaluate(() => window.woodrail.progress().offers.push({ from: "Testbury", level: 3, cards: [{ kind: "coins", n: 200 }, { kind: "coins", n: 1 }] }));
    await c.waitForFunction(() => JSON.parse(localStorage.getItem("woodrail.game.progress.v1")).offers.some((o) => o.from === "Testbury" && o.level === 3), null, { timeout: 15000 });
    const g11 = await hideAndSettle(c, await remote2());
    // (D, with nothing of its own to send, picks the cloud's copy up when it starts.)
    await restart(d);
    const before = { c: await coins(c), d: await coins(d), offer: (await city(c)) && (await city(d)) };
    const take = (p) =>
      p.evaluate(async () => {
        const w = window.woodrail;
        const { takeCard } = await import("/src/game/rewards.ts");
        const k = w.progress().offers.findIndex((o) => o.from === "Testbury" && o.level === 3);
        return takeCard(w.progress(), w.world, k, 0) !== null;
      });
    const took = [await take(c), await take(d)];
    for (const [p, n] of [[c, before.c], [d, before.d]]) await p.waitForFunction((n) => JSON.parse(localStorage.getItem("woodrail.game.progress.v1")).coins === n, n + 200, { timeout: 15000 }).catch(() => {});
    await pastLimit2();
    const g12 = await hideAndSettle(c, g11);
    await pastLimit2();
    await hideAndSettle(d, g12);
    await restart(c);
    const after = { c: await coins(c), d: await coins(d), offer: (await city(c)) || (await city(d)) };
    check(
      "Game mode: a reward taken on both devices pays once (QA: 0 → 400)",
      before.offer && before.c === before.d && took.every(Boolean) && after.c === before.c + 200 && after.d === before.c + 200 && !after.offer,
      `before ${JSON.stringify(before)}; took ${took}; after ${JSON.stringify(after)} (want ${before.c + 200})`,
    );
  },
  { about: "steps 9–10: Game mode on C and D: one town's growth is one offer; a reward taken on both pays once" },
);

// Cloud saves on by themselves, and the title's "Continue from cloud" (2026-11-07). F, a phone: a new map, nothing sent;
// a piece laid from the tray turns them on (a code made for it), and its railway goes up with the next round. G's
// code typed in on F: F's own code is remembered, and the title offers its railway back ("Continue from cloud"), which a
// tap takes. A remembered code with nothing under it goes from the title once asked; offline, a tap says so and nothing
// changes; Turn off: nothing offered, and a piece laid doesn't turn it on again. Pictures: cloud-auto-* (`SHOTS`).
suite.add(
  "auto",
  async () => {
    // (A phone. Every toast logged as it shows: lib/toasts.mjs. Its asks of the Worker counted, for the title's.)
    const f = await device({ init: countWorkerFetches, arg: WORKER }, (p) => toastLogIn(p.context()));
    const ctxF = f.context();
    const meta = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("woodrail.cloud.v1") ?? "null"));
    const known = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("woodrail.cloud.known.v1") ?? "[]"));
    await f.evaluate(() => (window.woodrail.paused = true));
    await menu(f, "New map");
    await f.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    await autosaved(f);
    check("auto: a new map alone doesn't turn cloud saves on", !(await meta(f))?.code, JSON.stringify(await meta(f)));

    // A piece from the tray, laid by a finger: the player's first build. The map is a new one each run, so a fixed
    // spot on the screen may be off the felt, a river or a hill: the finger moves over the map until the game's own
    // placement check (`debugState().blocked`) has nothing against it there, as a player looks for room, and lifts.
    const cdp = await ctxF.newCDPSession(f);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
    const blocked = () => f.evaluate(() => { const s = window.woodrail.interaction.debugState(); return s.mode === "drag-piece" ? s.blocked : "not dragging"; });
    // (Points over the map, between the HUD and the tray, nearest the middle first.)
    const spots = [];
    for (let y = 160; y <= 640; y += 40) for (let x = 40; x <= 350; x += 40) spots.push({ x, y });
    spots.sort((a, b) => Math.hypot(a.x - 195, a.y - 400) - Math.hypot(b.x - 195, b.y - 400));
    const before = await f.evaluate(() => [...window.woodrail.layout.pieceIds()].length);
    let dropped = null;
    for (let attempt = 0; attempt < 3 && !(await f.evaluate(() => window.woodrail.editor().canUndo)); attempt++) {
      const from = await f.evaluate(() => {
        const e = document.querySelector('.scroller .tray-item[data-key="piece:straight-144"]');
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      if (!from) throw new Error(`no tray item: ${await f.evaluate(() => document.querySelector(".tray")?.textContent)}`);
      let at = { ...from };
      // (A few moves to a frame, as a phone's finger: lib/fast.mjs `inFrames`.)
      const moveTo = async (to, steps) => {
        const o = at;
        await inFrames(Array.from({ length: steps }, (_, j) => () => touch("touchMove", o.x + ((to.x - o.x) * (j + 1)) / steps, o.y + ((to.y - o.y) * (j + 1)) / steps)));
        at = { ...to };
      };
      await touch("touchStart", from.x, from.y);
      dropped = null;
      for (const [i, to] of spots.entries()) {
        await moveTo(to, i === 0 ? 20 : 4);
        // (The moves taken, and the placement checked where the piece is now: a frame drawn on them.)
        await e2e.frames(f);
        if ((await blocked()) !== null) continue;
        // (Still clear a frame on.)
        await e2e.frames(f);
        if ((await blocked()) === null) {
          dropped = to;
          break;
        }
      }
      await touch("touchEnd", 0, 0);
      // (Down: the editor has it to undo. Not, if it was dropped nowhere: tried again.)
      await e2e.until(f, () => window.woodrail.editor().canUndo, null, 10000);
    }
    const laid = (await f.evaluate(() => [...window.woodrail.layout.pieceIds()].length)) > before && (await f.evaluate(() => window.woodrail.editor().canUndo));
    check("auto: a piece laid from the tray", laid, `seed ${await seed(f)}; dropped at ${JSON.stringify(dropped)}`);
    await f.waitForFunction(() => !!JSON.parse(localStorage.getItem("woodrail.cloud.v1") ?? "null")?.code, null, { timeout: 10000 }).catch(() => {});
    const codeF = (await meta(f))?.code;
    check("auto: …turns cloud saves on, a code made for this device", /^[a-z]{3,5}-[a-z]{3,5}-[a-z]{3,5}-\d{4}$/.test(codeF ?? ""), JSON.stringify(await meta(f)));
    // (Another toast may be showing first: this one waits its turn. Read from the toast log, not what's up when looked.)
    const told = await shownToast(f, `Your code: ${(codeF ?? "?").replace(/-/g, " ")}`, { ms: 30000 });
    const saidCode = (await f.evaluate(() => window.__toasts.map((t) => t.text))).filter((t) => /Your code:/.test(t));
    check("auto: …and says so once, with the code to keep", !!told && /saves online/.test(told.text) && saidCode.length === 1, `${JSON.stringify(saidCode)}; toasts: ${await toastsSince(f)}`);
    let rf = await remote(codeF);
    for (let i = 0; i < 160 && rf.status !== 200; i++) {
      await sleep(250);
      rf = await remote(codeF);
    }
    check("auto: …and the railway goes up on the next round (30 s), not at once", rf.status === 200, JSON.stringify(rf));
    await menu(f, "Cloud save");
    await f.waitForFunction(() => /Saved online/.test(document.querySelector(".cloud-status")?.textContent ?? ""), null, { timeout: 15000 }).catch(() => {});
    const onCard = await card(f);
    check("auto: the card shows the code, saved online by itself", onCard.includes(codeF.replace(/-/g, " ")) && /saves online by itself/.test(onCard) && /Saved online/.test(onCard), onCard);
    await quiet(f, 30_000);
    await shot(f, `${SHOTS}cloud-auto-card.jpg`, { type: "jpeg", quality: 80 });
    await tap(f, "Done");
    const seedF = await seed(f);
    const remembered = (await known(f)).find((k) => k.code === codeF);
    check("auto: the code is remembered, with its railway's pieces", /\d+ pieces?/.test(remembered?.modes?.sandbox?.desc ?? ""), JSON.stringify(remembered));

    // G: a code of its own (turned on by hand), with a railway of its own.
    const g = await device(DESK);
    await g.evaluate(() => (window.woodrail.paused = true));
    await menu(g, "New map");
    await g.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    await autosaved(g);
    await menu(g, "Cloud save");
    await tap(g, "Turn on");
    await g.waitForFunction(() => /Saved online/.test(document.querySelector(".cloud-status")?.textContent ?? ""), null, { timeout: 30000 });
    const codeG = (await meta(g)).code;
    const seedG = await seed(g);
    await g.context().close();

    // F takes G's code: its own railway kept aside, and its own code remembered.
    await menu(f, "Cloud save");
    await tap(f, "Load with a code");
    await f.fill(".cloud-input", codeG.replace(/-/g, " "));
    const reloaded = f.waitForEvent("load", { timeout: 60000 });
    await tap(f, "Load");
    await reloaded;
    await inSandbox(f);
    check("auto: F carries on with G's railway", (await seed(f)) === seedG, `F ${await seed(f)}; G ${seedG}`);

    // The title (the page opened afresh): F's own railway offered back from the cloud, without asking the cloud first.
    await f.goto(GAME);
    await f.waitForFunction(() => !!window.woodrail && window.woodrail.title.shown && !window.woodrail.title.root.classList.contains("placing"), null, { timeout: 180000 });
    const offer = await f.evaluate(() => {
      const b = document.querySelector(".title-card.mode-sandbox .title-cloud-go");
      const q = b?.getBoundingClientRect();
      return b && !b.closest("[hidden]") ? { text: b.textContent, code: b.dataset.code, h: q.height, inside: q.left >= 0 && q.right <= innerWidth && q.bottom <= innerHeight + 1 } : null;
    });
    check("title: “☁ Continue from cloud” on Sandbox's card, what it is and when (a finger's height)", !!offer && /Continue from cloud/.test(offer.text) && /\d+ pieces?, saved /.test(offer.text) && offer.code === codeF && offer.h >= 44, JSON.stringify(offer));
    check("title: …and Continue still opens this device's own (G's) railway", await f.evaluate(() => !document.querySelector(".title-card.mode-sandbox .title-buttons button").hidden));
    await shot(f, `${SHOTS}cloud-auto-title.jpg`, { type: "jpeg", quality: 80 });

    // Offline: a tap says so on the card, and nothing changes.
    const g0 = await f.evaluate(() => localStorage.getItem("woodrail.autosave.v3"));
    await ctxF.setOffline(true);
    await f.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-cloud-go").click());
    await f.waitForFunction(() => /Can't reach the cloud/.test(document.querySelector(".title-cloud-error")?.textContent ?? ""), null, { timeout: 30000 }).catch(() => {});
    const offlineSaid = await f.evaluate(() => ({ said: document.querySelector(".title-cloud-error")?.textContent ?? null, title: window.woodrail.title.shown, code: JSON.parse(localStorage.getItem("woodrail.cloud.v1")).code }));
    check("title offline: a tap says it can't reach the cloud, and nothing changes", /Can't reach the cloud/.test(offlineSaid.said ?? "") && offlineSaid.title && offlineSaid.code === codeG && (await f.evaluate(() => localStorage.getItem("woodrail.autosave.v3"))) === g0, JSON.stringify(offlineSaid));
    await ctxF.setOffline(false);

    // Online: a tap takes F's code up again, and the game starts on its railway (G's kept aside, to restore).
    const back = f.waitForEvent("load", { timeout: 60000 });
    await f.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-cloud-go").click());
    await back;
    await inSandbox(f);
    check("title: Continue from cloud carries on with F's own railway again", (await seed(f)) === seedF && (await meta(f)).code === codeF, `F ${await seed(f)} (want ${seedF}); code ${(await meta(f)).code}`);
    check("…G's railway kept aside, to restore", await f.evaluate(() => localStorage.getItem("woodrail.cloud.backup.sandbox") !== null));

    // A code remembered with nothing under it (gone): offered at first, then gone once the cloud's been asked.
    await f.evaluate(() => {
      const k = JSON.parse(localStorage.getItem("woodrail.cloud.known.v1"));
      k.push({ code: "zebra-zebra-zebra-0001", usedAt: 1, modes: { game: { savedAt: Date.now(), saveVersion: 1, desc: "3 pieces" } } });
      localStorage.setItem("woodrail.cloud.known.v1", JSON.stringify(k));
    });
    await f.goto(GAME);
    await f.waitForFunction(() => !!window.woodrail && window.woodrail.title.shown, null, { timeout: 180000 });
    await f.waitForFunction(() => !JSON.parse(localStorage.getItem("woodrail.cloud.known.v1")).some((k) => k.code === "zebra-zebra-zebra-0001"), null, { timeout: 30000 }).catch(() => {});
    const gone = await f.evaluate(() => ({ known: JSON.parse(localStorage.getItem("woodrail.cloud.known.v1")).map((k) => k.code), row: [...document.querySelectorAll(".title-cloud-go")].filter((b) => !b.closest("[hidden]")).map((b) => b.dataset.code) }));
    check("title: a remembered code with nothing saved under it is forgotten once asked, and not offered", !gone.known.includes("zebra-zebra-zebra-0001") && !gone.row.includes("zebra-zebra-zebra-0001"), JSON.stringify(gone));
    check("title: G's code (used before) is offered on Sandbox's card", gone.row.includes(codeG), JSON.stringify(gone));

    // Turn off: nothing offered on the title, and the next piece laid doesn't turn it on again.
    await inSandbox(f);
    await menu(f, "Cloud save");
    await tap(f, "Turn off");
    // (It asks again before it turns off.)
    await e2e.until(f, () => [...document.querySelectorAll(".cloud-card:not(.stats-card) button")].some((b) => /Tap again/.test(b.textContent)), null, 10000);
    await f.evaluate(() => [...document.querySelectorAll(".cloud-card:not(.stats-card) button")].find((b) => /Tap again/.test(b.textContent)).click());
    check("Turn off: off, and the card says this device only", /saved on this device only/.test(await card(f)), await card(f));
    await tap(f, "Done");
    const editedAt = (await meta(f)).modes.sandbox.changedAt;
    await f.evaluate(() => window.woodrail.interaction.onSwitched?.());
    // (A layout edit the cheap way here: auto-on itself was tested above by a tray drop. The edit noted by the cloud,
    // as a turning on would be with it: `scheduleSave` → `autoOn`, `CloudSync.edited`.)
    await e2e.until(f, (was) => JSON.parse(localStorage.getItem("woodrail.cloud.v1")).modes.sandbox.changedAt > was, editedAt, 10000);
    check("Turn off: an edit after doesn't turn it on again", !(await meta(f)).code && (await meta(f)).off === true, JSON.stringify(await meta(f)));
    await f.goto(GAME);
    await f.waitForFunction(() => !!window.woodrail && window.woodrail.title.shown && !window.woodrail.title.root.classList.contains("placing"), null, { timeout: 180000 });
    // (The title's check of the codes it remembers, in the background, answered: then it would have offered one.)
    await workerQuiet(f);
    check("Turn off: the title offers nothing from the cloud", await f.evaluate(() => [...document.querySelectorAll(".title-cloud-go")].every((b) => b.closest("[hidden]"))));
  },
  { about: "cloud saves on by themselves (a piece laid), the title's Continue from cloud, a gone code, offline, Turn off" },
);

// itch.io on an iPhone (2026-11-26): the game in a frame on another site (itch's html-classic.itch.zone in its page on
// itch.io), where WebKit's storage doesn't last: the owner's games there were gone at every reload. H, an iPhone, plays
// in such a frame (a page of its own round the game's: another site, 127.0.0.1 round localhost); the title says plainly
// that the railway is forgotten and makes "Load with a code" its main way in; Cloud save turned on, the card says to
// write the code down. Its storage cleared (a new context: what the iPhone does to it), the title's Load with a code,
// the code typed in, says what itch's shared storage means, and Load: the railway is back. `?itch` plays the itch
// build's part (dev only: main.ts `cloudWhere`). Pictures: cloud-itch-* (`SHOTS`).
suite.add(
  "itch",
  async () => {
    // (The page round the frame, on a server of its own on the other loopback name: another site than the game's (boot's
    // dev server, on localhost). A page routed in by Playwright counts as a public one, and Chromium won't put a local
    // page in its frame.)
    const other = new URL(GAME).hostname === "localhost" ? "127.0.0.1" : "localhost";
    const host = httpServer((_q, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style><iframe src="${GAME}/?itch" allow="clipboard-write"></iframe>`);
    });
    await new Promise((r) => host.listen(0, other, r));
    const HOST = `http://${other}:${host.address().port}/`;
    // (A context of its own, from boot's browser: an iPhone's user agent, which boot's `page()` doesn't set. Its pages
    // still get boot's test clock and pinned clocks (they're the browser's); DPR 1 as boot's phones.)
    const { browser } = await e2e.start();
    const iphone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: Number(process.env.E2E_PHONE_DPR ?? 1), userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" };
    /** An iPhone with nothing kept: the page round the frame, and the game in it. */
    const openFramed = async () => {
      const ctx = await browser.newContext(iphone);
      contexts.push(ctx);
      const p = await ctx.newPage();
      p.on("pageerror", (e) => errors.push(String(e)));
      // (The game's frame once it's on the game's page, not on the frame's first about:blank.)
      const framed = p.waitForEvent("framenavigated", { predicate: (x) => x.url().startsWith(GAME), timeout: 60000 }).catch(() => null);
      await p.goto(HOST);
      const fr = (await framed) ?? p.frames().find((x) => x.url().startsWith(GAME));
      if (!fr) throw new Error(`no game frame (${GAME}): ${p.frames().map((x) => x.url()).join(", ")}`);
      await fr.evaluate(() => localStorage.setItem("woodrail.helpSeen", "1"));
      await fr.waitForFunction(() => !!window.woodrail && window.woodrail.title.shown && !window.woodrail.title.root.classList.contains("placing") && !!document.querySelector(".title-cloud"), null, { timeout: 180000 });
      return { ctx, p, fr };
    };
    /** A tap on what `sel` finds in the frame (its place on the page: the frame fills it). */
    const tapIn = (p, fr, sel) => tapOn(p, fr, sel);
    const tapText = async (p, fr, label) => {
      await cardButton(fr, label);
      const sel = await fr.evaluate((label) => {
        const all = [...document.querySelectorAll(".cloud-card:not(.stats-card) button")];
        const i = all.findIndex((b) => b.textContent.trim() === label && b.offsetParent);
        if (i < 0) return null;
        all[i].dataset.e2eTap = "1";
        return "[data-e2e-tap]";
      }, label);
      if (!sel) throw new Error(`no ${label} on the card: ${await fr.evaluate(() => document.querySelector(".cloud-card:not(.stats-card)")?.textContent)}`);
      await tapIn(p, fr, sel);
      await fr.evaluate(() => document.querySelector("[data-e2e-tap]")?.removeAttribute("data-e2e-tap"));
    };

    const h = await openFramed();
    const framedOk = await h.fr.evaluate(() => window.self !== window.top);
    const foot = await h.fr.evaluate(() => {
      const b = document.querySelector(".title-cloud");
      const q = b.getBoundingClientRect();
      return { note: document.querySelector(".title-cloud-note")?.textContent ?? "", main: b.classList.contains("main"), h: q.height, inside: q.left >= 0 && q.right <= innerWidth && q.bottom <= innerHeight };
    });
    check("itch, iPhone: the game in another site's frame", framedOk);
    check("itch, iPhone: the title says the railway is forgotten, and Load with a code is its main way in (a finger's height)", /itch\.io forgets your railway/.test(foot.note) && foot.main && foot.h >= 44 && foot.inside, JSON.stringify(foot));
    await shot(h.p, `${SHOTS}cloud-itch-title.jpg`, { type: "jpeg", quality: 80 });
    // Into Sandbox, a new map, Cloud save on.
    await h.fr.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
    await h.fr.waitForFunction(() => window.woodrail?.mode?.() === "sandbox" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
    await h.fr.evaluate(() => (window.woodrail.paused = true));
    await menu(h.fr, "New map");
    await h.fr.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    const seedH = await seed(h.fr);
    await h.fr.waitForFunction(() => (localStorage.getItem("woodrail.autosave.v3") ?? "").includes(`"seed":${window.woodrail.landscape.seed},`), null, { timeout: 20000 });
    await menu(h.fr, "Cloud save");
    await tapText(h.p, h.fr, "Turn on");
    await h.fr.waitForFunction(() => /Saved online/.test(document.querySelector(".cloud-status")?.textContent ?? ""), null, { timeout: 30000 });
    const onCard = await h.fr.evaluate(() => {
      const c = document.querySelector(".cloud-card:not(.stats-card)");
      const keep = c.querySelector(".cloud-keep");
      const q = c.getBoundingClientRect();
      const copy = [...c.querySelectorAll("button")].find((b) => b.textContent.trim() === "Copy");
      return { code: c.querySelector(".cloud-code").textContent, keep: keep?.textContent ?? "", urgent: keep?.classList.contains("urgent"), copy: copy ? copy.offsetHeight : 0, inside: q.top >= 0 && q.bottom <= innerHeight + 1, first: c.querySelector(".card-title").nextElementSibling?.className };
    });
    check("itch, iPhone: the card leads with the code, a Copy a finger's height, and says plainly to write it down", /^[a-z]{3,5} [a-z]{3,5} [a-z]{3,5} \d{4}$/.test(onCard.code) && /Write this code down/.test(onCard.keep) && onCard.urgent && onCard.copy >= 44 && onCard.inside && /cloud-label/.test(onCard.first ?? ""), JSON.stringify(onCard));
    await quiet(h.fr, 10_000);
    await shot(h.p, `${SHOTS}cloud-itch-card.jpg`, { type: "jpeg", quality: 80 });
    const r = await remote(onCard.code.replace(/ /g, "-"));
    check("itch, iPhone: the railway is in the cloud", r.status === 200, JSON.stringify(r));
    await h.ctx.close();

    // The iPhone forgets it all: a new context, nothing kept. The title's Load with a code, the code typed, Load.
    const h2 = await openFramed();
    const empty = await h2.fr.evaluate(() => localStorage.getItem("woodrail.cloud.v1") === null && localStorage.getItem("woodrail.autosave.v3") === null);
    check("itch, iPhone, back again: nothing kept here (no code, no railway)", empty);
    await tapIn(h2.p, h2.fr, ".title-cloud");
    await e2e.until(h2.fr, () => {
      const c = document.querySelector(".title-screen .cloud-card");
      return !!c && !c.hidden;
    }, null, 10000);
    const said = await h2.fr.evaluate(() => document.querySelector(".title-screen .cloud-card")?.textContent ?? "");
    check("itch: the code entry says what itch's shared storage means for the code", /other games can read what this page keeps/.test(said), said);
    await shot(h2.p, `${SHOTS}cloud-itch-entry.jpg`, { type: "jpeg", quality: 80 });
    await h2.fr.fill(".title-screen .cloud-input", onCard.code);
    const loaded = h2.fr.waitForNavigation({ timeout: 60000 });
    await tapIn(h2.p, h2.fr, ".title-screen .cloud-card button.primary");
    await loaded;
    await h2.fr.waitForFunction(() => window.woodrail?.mode?.() === "sandbox" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
    check("itch, iPhone: …Load: the railway is back, in two taps and the code", (await seed(h2.fr)) === seedH, `want ${seedH}, got ${await seed(h2.fr)}`);
    await h2.ctx.close();
    host.close();
  },
  { about: "itch.io on an iPhone: the game in another site's frame, the title's plain word and Load with a code, the card's code to write down; storage cleared, the code typed on the title, the railway back" },
);

await e2e.finish({
  around: async (_g, go) => {
    await cloudUp();
    try {
      await go();
    } finally {
      for (const ctx of contexts.splice(0)) await ctx.close().catch(() => {});
    }
  },
  last: () => {
    if (!worker) return;
    stopWorker();
    rmSync(persist, { recursive: true, force: true });
  },
});

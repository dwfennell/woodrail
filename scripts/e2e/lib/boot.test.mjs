// What a suite on boot.mjs does about page errors, and when it reloads in WebKit (a browser of our own making: no
// browser and no dev server start).
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the page was asked, in order. */
let calls = [];
let page;
/** The page's tray pictures: drawn when a test says so. */
let picturesDone;
/** An error the page throws as it reloads. */
let onReload = () => {};

vi.mock("vite", () => ({ createServer: async () => ({ listen: async () => {}, close: async () => {}, resolvedUrls: { local: ["http://localhost:5400/"] } }) }));
vi.mock("playwright-core", () => {
  const launch = async () => ({ newContext: async () => ({ newPage: async () => page, on: () => {}, close: async () => {} }), newPage: async () => page, on: () => {}, close: async () => {} });
  return { chromium: { launch }, webkit: { launch } };
});
const { boot } = await import("./boot.mjs");

/** As Playwright gives WebKit's "Cannot load blob:http://… due to access control checks." (cut at the first colon). */
const blobError = () => Object.assign(new Error("ttp://localhost:5400/70940eb0-d1de-4b88-8f57-f5b9a45877c0 due to access control checks."), { name: "Cannot load blob" });

beforeEach(() => {
  calls = [];
  onReload = () => {};
  const pictures = new Promise((r) => (picturesDone = r));
  vi.stubGlobal("window", { woodrail: { trayThumbnailsSaved: () => (calls.push("pictures asked"), pictures), settled: async () => {} } });
  page = Object.assign(new EventEmitter(), {
    addInitScript: async () => {},
    goto: async () => {},
    evaluate: async (fn, arg) => fn(arg),
    waitForFunction: async () => {},
    reload: async () => {
      calls.push("reload");
      onReload();
    },
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const suiteIn = (browser) => boot("boot-test", { browser, out: "e2e-out/boot-test", clock: false, saver: false, pinClocks: false });
/** The suite's own last check, once it has finished. */
const noPageErrors = async (e2e) => {
  await e2e.finish();
  return e2e.results.find((r) => r.name === "no page errors")?.ok;
};

describe("a reload in WebKit", () => {
  it("waits for the tray's pictures: one still being read as the page goes is a page error there", async () => {
    const e2e = suiteIn("webkit");
    const p = await e2e.page();
    const reloaded = e2e.reload(p, "sandbox");
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual(["pictures asked"]);
    picturesDone();
    await reloaded;
    expect(calls).toEqual(["pictures asked", "reload"]);
    expect(await noPageErrors(e2e)).toBe(true);
  });
  it("in Chromium, reloads at once as before", async () => {
    const e2e = suiteIn("chromium");
    await e2e.reload(await e2e.page(), "sandbox");
    expect(calls).toEqual(["reload"]);
  });
});

describe("WebKit's \"access control checks\" error on a blob is never let off", () => {
  it("outside a reload it fails the suite", async () => {
    const e2e = suiteIn("webkit");
    (await e2e.page()).emit("pageerror", blobError());
    expect(await noPageErrors(e2e)).toBe(false);
  });
  it("during a reload it fails the suite too", async () => {
    const e2e = suiteIn("webkit");
    const p = await e2e.page();
    onReload = () => p.emit("pageerror", blobError());
    picturesDone();
    await e2e.reload(p, "sandbox");
    expect(await noPageErrors(e2e)).toBe(false);
  });
});

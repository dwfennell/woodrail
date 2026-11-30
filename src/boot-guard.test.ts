import { runInNewContext } from "node:vm";
import { bootGuardScript } from "../scripts/boot-guard-inline.mjs";
import { describe, expect, it } from "vitest";
import { BOOT_TRIES_KEY, bootStarted, installBootGuard, isModuleScriptFailure, nextStep, RELOAD_WAITS_MS } from "./boot-guard";

/** A stand-in for the page: just what the guard touches. */
function fakePage(tries?: number) {
  const store = new Map<string, string>();
  if (tries !== undefined) store.set(BOOT_TRIES_KEY, String(tries));
  const listeners: { type: string; fn: (e: { target: unknown }) => void; capture: unknown }[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  let reloads = 0;
  const appended: { className: string; textContent: string; click?: () => void }[] = [];
  const box = {
    querySelector: (sel: string) => (sel === ".boot-failed" ? (appended.find((a) => a.className === "boot-failed") ?? null) : null),
    append: (...els: typeof appended) => appended.push(...els),
  };
  const win = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    addEventListener: (type: string, fn: (e: { target: unknown }) => void, capture: unknown) => listeners.push({ type, fn, capture }),
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    location: { reload: () => reloads++ },
    document: {
      readyState: "complete",
      addEventListener: () => {},
      querySelector: (sel: string) => (sel === "#loading > div" ? box : null),
      createElement: () => {
        const el: { className: string; textContent: string; type?: string; click?: () => void; addEventListener: (t: string, f: () => void) => void } = {
          className: "",
          textContent: "",
          addEventListener: (_t, f) => (el.click = f),
        };
        return el;
      },
    },
  };
  const fire = (target: unknown) => listeners.filter((l) => l.type === "error").forEach((l) => l.fn({ target }));
  return {
    win: win as unknown as Window,
    store,
    listeners,
    timers,
    appended,
    fire,
    reloads: () => reloads,
  };
}

const moduleScript = { tagName: "SCRIPT", type: "module" };

describe("nextStep", () => {
  it("reloads after a growing wait, then asks", () => {
    expect(RELOAD_WAITS_MS.map((_, i) => nextStep(i))).toEqual(RELOAD_WAITS_MS.map((ms) => ({ reloadIn: ms })));
    expect(RELOAD_WAITS_MS[0]).toBeLessThan(RELOAD_WAITS_MS[1]);
    expect(nextStep(RELOAD_WAITS_MS.length)).toBe("ask");
    expect(nextStep(99)).toBe("ask");
  });
});

describe("isModuleScriptFailure", () => {
  it("is a module script's error only", () => {
    expect(isModuleScriptFailure(moduleScript as unknown as EventTarget)).toBe(true);
    expect(isModuleScriptFailure({ tagName: "script", type: "module" } as unknown as EventTarget)).toBe(true);
    expect(isModuleScriptFailure({ tagName: "SCRIPT", type: "" } as unknown as EventTarget)).toBe(false);
    expect(isModuleScriptFailure({ tagName: "IMG" } as unknown as EventTarget)).toBe(false);
    expect(isModuleScriptFailure({ tagName: "LINK", type: "" } as unknown as EventTarget)).toBe(false);
    // A script's own error (thrown as it runs) comes from the window.
    expect(isModuleScriptFailure({} as EventTarget)).toBe(false);
    expect(isModuleScriptFailure(null)).toBe(false);
  });
});

describe("installBootGuard", () => {
  it("listens in the capture phase (an element's error doesn't bubble)", () => {
    const p = fakePage();
    installBootGuard(p.win);
    expect(p.listeners).toEqual([expect.objectContaining({ type: "error", capture: true })]);
  });

  it("reloads after the first wait when the game's script fails, counting the try", () => {
    const p = fakePage();
    installBootGuard(p.win);
    p.fire(moduleScript);
    expect(p.timers.map((t) => t.ms)).toEqual([RELOAD_WAITS_MS[0]]);
    expect(p.reloads()).toBe(0);
    p.timers[0].fn();
    expect(p.reloads()).toBe(1);
    expect(p.store.get(BOOT_TRIES_KEY)).toBe("1");
  });

  it("waits longer on the next try, and handles one failure a page", () => {
    const p = fakePage(1);
    installBootGuard(p.win);
    p.fire(moduleScript);
    p.fire(moduleScript);
    expect(p.timers.map((t) => t.ms)).toEqual([RELOAD_WAITS_MS[1]]);
    p.timers[0].fn();
    expect(p.store.get(BOOT_TRIES_KEY)).toBe("2");
  });

  it("ignores other errors (an image, a thrown error)", () => {
    const p = fakePage();
    installBootGuard(p.win);
    p.fire({ tagName: "IMG" });
    p.fire(p.win);
    expect(p.timers).toEqual([]);
    expect(p.appended).toEqual([]);
  });

  it("asks once the tries are used up, and a tap reloads with the count cleared", () => {
    const p = fakePage(RELOAD_WAITS_MS.length);
    installBootGuard(p.win);
    p.fire(moduleScript);
    expect(p.timers).toEqual([]);
    expect(p.reloads()).toBe(0);
    const button = p.appended.find((a) => a.className === "load-retry");
    expect(p.appended.find((a) => a.className === "boot-failed")?.textContent).toMatch(/Couldn't fetch the game/);
    expect(button?.textContent).toBe("Tap to reload");
    button!.click!();
    expect(p.reloads()).toBe(1);
    expect(p.store.has(BOOT_TRIES_KEY)).toBe(false);
  });

  it("counts from nothing when session storage throws", () => {
    const p = fakePage();
    Object.defineProperty(p.win, "sessionStorage", {
      get() {
        throw new Error("denied");
      },
    });
    installBootGuard(p.win);
    p.fire(moduleScript);
    expect(p.timers.map((t) => t.ms)).toEqual([RELOAD_WAITS_MS[0]]);
    p.timers[0].fn();
    expect(p.reloads()).toBe(1);
  });
});

describe("bootStarted", () => {
  it("clears the count of tries", () => {
    const p = fakePage(2);
    bootStarted(p.win);
    expect(p.store.has(BOOT_TRIES_KEY)).toBe(false);
  });
});

describe("the inlined script (vite.config.ts, bootGuard)", () => {
  it("compiles on its own and installs the guard", async () => {
    const p = fakePage();
    runInNewContext(await bootGuardScript(), { window: p.win });
    expect(p.listeners).toHaveLength(1);
    p.fire(moduleScript);
    expect(p.timers).toHaveLength(1);
  });
});

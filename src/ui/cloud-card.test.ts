import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudSync } from "../persist/cloud";
import { CloudCard } from "./cloud-card";
import { FakeDocument, type FakeElement } from "./fake-dom";

describe("the Cloud save card in a tab whose railway is a newer tab's now", () => {
  let body: FakeElement;
  beforeEach(() => {
    const page = new FakeDocument();
    body = page.createElement("body") as unknown as FakeElement;
    vi.stubGlobal("document", Object.assign(page, { body }));
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("requestAnimationFrame", () => 0);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The card over a cloud that refuses everything, as `CloudSync` does there. */
  function cardOf(elsewhere: boolean) {
    const said: string[] = [];
    const shown = vi.fn(() => elsewhere);
    const cloud = {
      code: "acorn-badge-otter-0420",
      status: { kind: "saving" },
      onStatus: () => {},
      backupOf: () => 5,
      earlier: async () => ({ savedAt: 6 }),
      restore: async () => false,
      restoreEarlier: async () => false,
      useCode: async () => ({ ok: false, error: elsewhere ? "elsewhere" : "offline" }),
      disable: vi.fn(),
    };
    const card = new CloudCard(body as unknown as HTMLElement, cloud as unknown as CloudSync, { mode: () => "game", reload: () => said.push("reloaded"), toast: (m) => said.push(m), elsewhere: shown });
    card.show();
    const root = card.root as unknown as FakeElement;
    const tap = async (words: string) => {
      const b = root.all().find((e) => e.tagName.toLowerCase() === "button" && e.textContent.startsWith(words));
      if (!b) throw new Error(`no ${words}`);
      b.fire("click");
      await new Promise((r) => setTimeout(r, 0));
    };
    return { root, said, shown, cloud, tap };
  }

  it("says that, not that there's no room or the cloud can't be reached", async () => {
    const { root, said, shown, cloud, tap } = cardOf(true);
    await tap("Turn off");
    await tap("Tap again");
    expect(shown).toHaveBeenCalledTimes(1);
    await tap("Bring back");
    expect(shown).toHaveBeenCalledTimes(2);
    await tap("Go back");
    await tap("Go back");
    expect(shown).toHaveBeenCalledTimes(3);
    expect(cloud.disable).not.toHaveBeenCalled();
    await tap("Load with a code");
    await tap("Load");
    expect(shown).toHaveBeenCalledTimes(4);
    expect(said).toEqual([]);
    expect(root.textContent).not.toContain("Can't reach");
  });

  it("the reasons as they were in the tab that has it", async () => {
    const { said, tap } = cardOf(false);
    await tap("Bring back");
    expect(said).toEqual(["Couldn't bring it back: there's no room on this device"]);
  });
});

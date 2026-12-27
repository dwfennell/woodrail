import { afterEach, describe, expect, it, vi } from "vitest";
import type { TitleOffer } from "../persist/cloud-known";
import { TitleController, type TitleHost } from "./title-controller";

const { cloud, reloadInto } = vi.hoisted(() => ({ cloud: { takeNewer: vi.fn(), useCode: vi.fn() }, reloadInto: vi.fn() }));
vi.mock("./boot-env", () => ({ cloud, reloadInto, CLOUD_NOTE_KEY: "note" }));
vi.mock("./loading-screen", () => ({ loading: null, toys: null }));

describe("the title's Continue from cloud", () => {
  afterEach(() => vi.clearAllMocks());

  const setUp = () => {
    const play = vi.fn();
    const openElsewhere = vi.fn();
    const title = new TitleController({ title: {}, cloudNotes: {}, showTitleCards: () => {}, play, openElsewhere } as unknown as TitleHost);
    return { title, play, openElsewhere };
  };
  const offer = (current: boolean) => ({ code: "acorn-badge-otter-0420", mode: "game", current }) as TitleOffer;

  it("no room for the cloud's railway: said on the title, and this device's isn't started in its place", async () => {
    const { title, play } = setUp();
    cloud.takeNewer.mockResolvedValue({ ok: false, error: "room" });
    expect(await title.continueCloud(offer(true))).toBe("Couldn't bring it back: there's no room on this device");
    expect(play).not.toHaveBeenCalled();
    expect(reloadInto).not.toHaveBeenCalled();
  });

  it("the railway a newer tab's now: its card, nothing started", async () => {
    const { title, play, openElsewhere } = setUp();
    cloud.takeNewer.mockResolvedValue({ ok: false, error: "elsewhere" });
    cloud.useCode.mockResolvedValue({ ok: false, error: "elsewhere" });
    expect(await title.continueCloud(offer(true))).toBeUndefined();
    expect(await title.continueCloud(offer(false))).toBeUndefined();
    expect(openElsewhere).toHaveBeenCalledTimes(2);
    expect(play).not.toHaveBeenCalled();
  });

  it("this device's own the later: started, as before", async () => {
    const { title, play } = setUp();
    cloud.takeNewer.mockResolvedValue({ ok: true, changed: false, note: "kept-here" });
    expect(await title.continueCloud(offer(true))).toBeUndefined();
    expect(play).toHaveBeenCalledWith("game", false);
  });
});

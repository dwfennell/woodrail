import { describe, expect, it, vi } from "vitest";
import { ClipBank, clipFiles, ENGINE_SOUNDS, PLACES, SHOT_NAMES, SHOTS } from "./clips";

const BUFFER = { duration: 1 } as unknown as AudioBuffer;
const flush = () => new Promise((r) => setTimeout(r, 0));
const okFetch = () => vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) as unknown as Response);
const ctxWith = (decode: () => Promise<AudioBuffer>) => ({ decodeAudioData: vi.fn(decode) }) as unknown as BaseAudioContext;

describe("the clips' files", () => {
  const wanted = [...SHOT_NAMES, ...PLACES, ...ENGINE_SOUNDS].flatMap(clipFiles).map((f) => f.split("/").pop());
  const there = Object.keys(import.meta.glob("../../public/sounds/*")).map((f) => f.split("/").pop());

  it("are all in public/sounds, with none left over", () => {
    expect([...there].sort()).toEqual([...wanted].sort());
  });

  it("are all in the credits", () => {
    const credits = Object.values(import.meta.glob("../../docs/sound-credits.md", { eager: true, query: "?raw", import: "default" }))[0] as string;
    for (const f of there) expect(credits, f).toContain(`\`${f}\``);
  });

  it("what's heard often has several takes", () => {
    for (const s of ["place", "lay", "couple", "sold"] as const) expect(SHOTS[s], s).toBeGreaterThan(1);
  });
});

describe("the clip bank", () => {
  it("has nothing till it's asked, then every take, and says when it's ready", async () => {
    const fetchFn = okFetch();
    const bank = new ClipBank(fetchFn);
    const ready = vi.fn();
    expect(bank.takes("place")).toHaveLength(0);
    expect(fetchFn).not.toHaveBeenCalled();
    bank.want(ctxWith(async () => BUFFER), "place", ready);
    expect(bank.takes("place")).toHaveLength(0); // (still loading)
    await flush();
    expect(bank.takes("place")).toHaveLength(SHOTS.place);
    expect(ready).toHaveBeenCalledOnce();
  });

  it("asks once, however often it's wanted; again only after it's let go", async () => {
    const fetchFn = okFetch();
    const bank = new ClipBank(fetchFn);
    const ctx = ctxWith(async () => BUFFER);
    bank.want(ctx, "woods");
    bank.want(ctx, "woods");
    await flush();
    bank.want(ctx, "woods");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    bank.drop("woods");
    expect(bank.takes("woods")).toHaveLength(0);
    bank.want(ctx, "woods");
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(bank.takes("woods")).toHaveLength(1);
  });

  it("a 404, a dead network or a bad file leaves it missing for good, quietly", async () => {
    const missing = vi.fn(async () => ({ ok: false }) as unknown as Response);
    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    const cases: [typeof fetch, () => Promise<AudioBuffer>][] = [
      [missing, async () => BUFFER],
      [down, async () => BUFFER],
      [okFetch(), async () => Promise.reject(new Error("bad data"))],
    ];
    for (const [fetchFn, decode] of cases) {
      const bank = new ClipBank(fetchFn);
      const ready = vi.fn();
      bank.want(ctxWith(decode), "whistle", ready);
      await flush();
      expect(bank.takes("whistle")).toHaveLength(0);
      expect(ready).not.toHaveBeenCalled();
      bank.want(ctxWith(decode), "whistle", ready);
      await flush();
      expect(fetchFn).toHaveBeenCalledTimes(SHOTS.whistle);
    }
  });
});

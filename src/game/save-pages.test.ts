/**
 * Saving as a page does it: the game's own start-up (`boot-env.ts`), `SaveController` and `GamesController` over one
 * storage, each page a set of modules of its own (`openPage`), so two can be open at once and saves locked in one stay
 * locked only there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userMap from "../persist/fixtures/2026-11-23-lift-warehouse-game.txt?raw";
import type { GameMode } from "./modes";
import type { World } from "./world";

vi.mock("../ui/games-sheet", () => ({
  GamesSheet: class {
    shown = false;
    open(): void {}
    close(): void {}
    say(text: string): void {
      sheetSaid.push(text);
    }
  },
  smallPicture: () => "data:image/png;base64,x",
}));

// (No play stats.)
vi.mock("../stats/stats", () => ({ pageStats: () => ({ record: () => {}, flush: () => {} }) }));

vi.mock("./loading-screen", () => ({ sleep: (ms: number) => new Promise((r) => setTimeout(r, ms)) }));

/** What Your games said (its sheet is a stand-in here). */
let sheetSaid: string[] = [];
let stored: Map<string, string>;
let quota = Infinity;
/** What's asked of the cloud: never reached. */
const fetched = vi.fn(async (_url: string, _init?: { method?: string }): Promise<Response> => Promise.reject(new Error("offline")));

const size = () => [...stored].reduce((n, [k, v]) => n + k.length + v.length, 0);

beforeEach(() => {
  sheetSaid = [];
  stored = new Map();
  quota = Infinity;
  fetched.mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const was = stored.get(k);
      if (size() - (was === undefined ? 0 : k.length + was.length) + k.length + v.length > quota) throw new DOMException("full", "QuotaExceededError");
      stored.set(k, v);
    },
    removeItem: (k: string) => void stored.delete(k),
  });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal("location", { hash: "", search: "", origin: "http://x", reload: () => {} });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A page of the game, loaded over the storage as it is now and in play (the mode's railway, or the starter map). */
async function openPage(mode: GameMode = "game") {
  vi.resetModules();
  const env = await import("./boot-env");
  const save = await import("../persist/save");
  const { SaveController } = await import("./save-controller");
  const { GamesController } = await import("./games-controller");
  const { buildStarterWorld } = await import("./world");
  const { loadSaveSchemas } = await import("../persist/schemas");
  await loadSaveSchemas();
  const said: string[] = [];
  env.setSayToPlayer((t) => said.push(t));
  const loaded = mode === "game" ? await env.keepUnreadableGame() : save.loadFromStorage(mode);
  const p = {
    env,
    save,
    said,
    elsewhere: 0,
    coins: 5,
    switching: false,
    playing: true,
    world: (loaded?.ok ? loaded.value : buildStarterWorld(mode === "game")) as World,
    game: null as unknown as { simSeconds: number },
    saving: null as unknown as InstanceType<typeof SaveController>,
    games: null as unknown as InstanceType<typeof GamesController>,
  };
  const game = {
    get world() {
      return p.world;
    },
    get layout() {
      return p.world.layout;
    },
    get landscape() {
      return p.world.landscape;
    },
    get sim() {
      return p.world.sim;
    },
    simSeconds: 1,
    paused: false,
    grabSmall: async () => ({}),
  };
  p.game = game;
  const host = {
    game,
    hud: { toast: (t: string) => said.push(t), setPaused: () => {} },
    interaction: { flushDraw: () => {} },
    mode: () => mode,
    progress: () => ({ toJSON: () => ({ coins: p.coins }) }),
    playing: () => p.playing,
    setPlaying: (on: boolean) => (p.playing = on),
    switching: () => p.switching,
    setSwitching: (on: boolean) => (p.switching = on),
    editor: () => ({ canUndo: false }),
    journal: () => ({ toJSON: () => ({ entries: [], seq: 0, readSeq: 0 }) }),
    situations: () => ({ toJSON: () => undefined }),
    openCloudCard: () => {},
    openElsewhere: () => p.elsewhere++,
    snapshotEdited: () => {},
    goalsDone: () => 0,
  };
  p.saving = new SaveController(host as never);
  // (A new game's map, and saved at once, as main.ts's `newGame` and `play` do.)
  const fresh = () => {
    p.world = buildStarterWorld(true);
    p.saving.save();
  };
  p.games = new GamesController({ ...host, saving: p.saving, title: { shown: false }, showTitleCards: () => {}, play: fresh, newGame: fresh } as never);
  return p;
}

const SAVE = "woodrail.game.v2";
const PROGRESS = "woodrail.game.progress.v1";
const pieces = (key = SAVE): number => (JSON.parse(stored.get(key)!) as { pieces: unknown[] }).pieces.length;
const coins = (): number => (JSON.parse(stored.get(PROGRESS)!) as { coins: number }).coins;

/** The user's railway (267 pieces) in the game's keys. */
async function usersGame(change: (save: { pieces: { type: string }[] }) => void = () => {}): Promise<void> {
  const { readMapText } = await import("../persist/bug-map");
  const { GAME_SLOT_KEYS } = await import("../persist/save");
  for (const [k, v] of Object.entries((await readMapText(userMap))!.keys)) if ((GAME_SLOT_KEYS.live as readonly string[]).includes(k)) stored.set(k, v);
  const s = JSON.parse(stored.get(SAVE)!);
  change(s);
  stored.set(SAVE, JSON.stringify(s));
}

/** The user's railway as a page has it in play. */
async function usersWorld(p: Awaited<ReturnType<typeof openPage>>): Promise<World> {
  const { readMapText } = await import("../persist/bug-map");
  const r = p.save.deserializeWorld(JSON.parse((await readMapText(userMap))!.keys[SAVE]!));
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("a new game after this page's saves were locked", () => {
  it("one whose save couldn't be read, with no room to keep it: locked till a new game is begun, then that one is saved", async () => {
    await usersGame((s) => (s.pieces[0].type = "piece-from-a-newer-build"));
    const unreadable = stored.get(SAVE)!;
    // (No room for a parked copy of it.)
    quota = size() + 3000;
    const p = await openPage();
    expect(p.save.savesLocked("game")).toBe(true);
    // No room for a new game: nothing's begun, and it stays locked.
    await p.games.newGameBeside({} as never, 7);
    expect(sheetSaid[0]).toContain("No room for another game");
    expect(p.save.savesLocked("game")).toBe(true);
    p.saving.save();
    expect(stored.get(SAVE)).toBe(unreadable);
    // (The picture and the time played of the map made instead aren't put down as that game's.)
    await p.saving.takePicture(false);
    p.saving.stretchFrom = performance.now() - 600_000;
    p.saving.endStretch();
    expect([...stored.keys()].filter((k) => k.startsWith("woodrail.games.pic."))).toEqual([]);
    expect(p.env.slots.list()[0].playMs).toBe(0);
    // Room made, and a new game: saved, and the old one parked as it was.
    quota = Infinity;
    const old = p.env.slots.openId!;
    await p.games.newGameBeside({} as never, 7);
    expect(p.save.savesLocked("game")).toBe(false);
    expect(pieces()).toBe(p.world.layout.pieceCount);
    expect((await p.env.slots.keysOf(old))![SAVE]).toBe(unreadable);
    // (And it's the game the next page opens.)
    const next = await openPage();
    expect(next.world.layout.pieceCount).toBe(p.world.layout.pieceCount);
    expect(next.env.slots.openId).not.toBe(old);
  });

  it("the write guard's lock too, a copy it couldn't keep; one still being made as the new game begins doesn't lock it", async () => {
    await usersGame();
    const p = await openPage();
    const { buildStarterWorld } = await import("./world");
    vi.spyOn(p.env.saveSafety.backups, "take").mockResolvedValue(null);
    p.world = buildStarterWorld(true);
    p.saving.save();
    await vi.waitFor(() => expect(p.save.savesLocked("game")).toBe(true));
    expect(p.env.saveSafety.pending).toBe(true);
    await p.games.newGameBeside({} as never, 7);
    expect(pieces()).toBe(7);

    await usersGame();
    const q = await openPage();
    let done = (): void => {};
    vi.spyOn(q.env.saveSafety.backups, "take").mockReturnValue(new Promise((r) => (done = () => r(null))));
    q.world = buildStarterWorld(true);
    q.saving.save();
    await q.games.newGameBeside({} as never, 7);
    done();
    await new Promise((r) => setTimeout(r, 0));
    expect(q.save.savesLocked("game")).toBe(false);
    q.coins = 77;
    q.saving.save();
    expect(coins()).toBe(77);
  });

  it("a save no game is open for, and the index not fitting: a new game isn't begun over it", async () => {
    const p = await openPage();
    await usersGame((s) => (s.pieces[0].type = "piece-from-a-newer-build"));
    const raw = stored.get(SAVE);
    stored.delete("woodrail.games.v1");
    p.save.lockSaves("game");
    quota = size() + 5;
    await p.games.newGameBeside({} as never, 7);
    expect(stored.get(SAVE)).toBe(raw);
    expect(p.save.savesLocked("game")).toBe(true);
  });
});

describe("storage full", () => {
  /** Backups to free: two of a game's, and one of another's (its last). */
  function backups(chars: number): void {
    const b = (n: number, at: number) => ({ n, at, kind: "load", trains: 0, pieces: 0, coins: 0, chars, hash: "x" });
    stored.set("woodrail.games.backups.v1", JSON.stringify({ a: [b(2, 2), b(1, 1)], z: [b(1, 1)] }));
    for (const k of ["a.1", "a.2", "z.1"]) stored.set(`woodrail.games.backup.${k}`, "x".repeat(chars));
  }
  const backupsLeft = (): string[] => [...stored.keys()].filter((k) => k.startsWith("woodrail.games.backup.")).sort();

  it("Game: a railway that doesn't fit is said once, and no progress or session newer than the railway kept is written", async () => {
    const p = await openPage();
    p.saving.save();
    const kept = new Map(stored);
    // (Room for the small keys, not for the railway grown.)
    quota = size() + 200;
    p.world = await usersWorld(p);
    p.coins = 9999;
    p.saving.save();
    p.saving.save();
    for (const k of [SAVE, PROGRESS, `${SAVE}.session`]) expect(stored.get(k), k).toBe(kept.get(k));
    expect(p.said).toEqual(["Your railway can't be saved: this device's storage is full. Delete a game you don't need in Your games."]);
    // (Room again: saved, with nothing more said.)
    quota = Infinity;
    p.saving.save();
    expect(pieces()).toBe(267);
    expect(coins()).toBe(9999);
    expect(p.said).toHaveLength(1);
  });

  it("Sandbox: older backups make room for it, never a game's last; with none to let go, said once", async () => {
    const p = await openPage("sandbox");
    p.saving.save();
    backups(3000);
    quota = size() + 10;
    p.world.layout.addPiece("straight-216", { x: 60, z: 60, heading: 0 });
    for (let i = 0; i < 5; i++) p.world.layout.addPiece("straight-216", { x: 60, z: 70 + i * 5, heading: 0 });
    p.saving.save();
    expect(pieces("woodrail.autosave.v3")).toBe(p.world.layout.pieceCount);
    expect(backupsLeft()).toEqual(["woodrail.games.backup.a.2", "woodrail.games.backup.z.1"]);
    expect(p.said).toEqual([]);
    const session = stored.get("woodrail.autosave.v3.session");
    quota = size() + 10;
    for (let i = 0; i < 5; i++) p.world.layout.addPiece("straight-216", { x: 80, z: 70 + i * 5, heading: 0 });
    p.game.simSeconds = 2;
    p.saving.save();
    p.saving.save();
    expect(backupsLeft()).toHaveLength(2);
    expect(stored.get("woodrail.autosave.v3.session")).toBe(session);
    expect(p.said).toHaveLength(1);
  });

  it("storage the browser blocks isn't said to be full", async () => {
    const no = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: no, setItem: no, removeItem: no });
    const p = await openPage();
    p.saving.save();
    expect(p.said).toEqual([]);
  });
});

describe("two tabs of the game", () => {
  it("the same game: the older saves nothing over what the newer did, on its way out neither, and says so once", async () => {
    await usersGame();
    const a = await openPage();
    a.saving.save();
    expect(a.elsewhere).toBe(0);
    const b = await openPage();
    const { layout } = b.world;
    layout.removePiece([...layout.pieceIds()].find((id) => layout.getPiece(id)!.type === "straight-216")!);
    b.coins = 9999;
    b.saving.save();
    expect(pieces()).toBe(266);
    const newest = new Map(stored);
    a.coins = 6;
    a.saving.stretchFrom = performance.now() - 600_000;
    a.saving.saveOnLeaving();
    a.saving.save();
    a.saving.scheduleSave();
    a.save.saveGoals(["a-goal"]);
    a.save.saveStickers(["a-sticker"]);
    a.save.saveTips({ done: ["a-tip"], shown: [] });
    a.env.slots.rename(a.env.slots.openId!, "Old tab's");
    a.env.slots.noteOpen({ played: 1 });
    expect(a.env.saveSafety.backups.freeOne()).toBe(false);
    await a.saving.takePicture(false);
    await a.games.newGameBeside({} as never, 7);
    expect(stored).toEqual(newest);
    expect(a.said).toEqual([]);
    // (Once by itself, and once for the new game asked for.)
    expect(a.elsewhere).toBe(2);
    // The newer goes on, and the older reloaded has the railway in its turn.
    b.saving.save();
    expect(b.elsewhere).toBe(0);
    const again = await openPage();
    expect(again.world.layout.pieceCount).toBe(266);
    again.coins = 1;
    again.saving.save();
    expect(coins()).toBe(1);
    expect(again.elsewhere).toBe(0);
  });

  it("another game opened in the newer: the older's isn't written into it", async () => {
    await usersGame();
    const a = await openPage();
    const old = a.env.slots.openId!;
    const b = await openPage();
    await b.games.newGameBeside({} as never, 7);
    a.saving.save();
    expect(pieces()).toBe(7);
    expect((JSON.parse((await b.env.slots.keysOf(old))![SAVE]) as { pieces: unknown[] }).pieces).toHaveLength(267);
    expect(b.elsewhere).toBe(0);
  });

  it("Sandbox too", async () => {
    const a = await openPage("sandbox");
    const b = await openPage("sandbox");
    b.world.layout.addPiece("straight-216", { x: 60, z: 60, heading: 0 });
    b.saving.save();
    const newest = new Map(stored);
    a.saving.save();
    expect(stored).toEqual(newest);
    expect(a.elsewhere).toBe(1);
  });

  it("the older's cloud sends nothing more, nor writes a copy over the newer's", async () => {
    vi.stubEnv("VITE_CLOUD_URL", "http://cloud.test");
    await usersGame();
    const a = await openPage();
    expect(a.env.cloud!.autoOn()).toBe(true);
    await a.env.cloud!.flush();
    expect(fetched).toHaveBeenCalled();
    await openPage();
    await new Promise((r) => setTimeout(r, 20));
    fetched.mockClear();
    const newest = new Map(stored);
    a.env.cloud!.edited("game");
    await a.env.cloud!.flush();
    await a.env.cloud!.flush(true);
    expect(fetched).not.toHaveBeenCalled();
    expect(stored).toEqual(newest);
    vi.unstubAllEnvs();
  });

  it("the older's cloud does nothing asked of it, and says why: a railway brought back, a code loaded, turned on or off", async () => {
    vi.stubEnv("VITE_CLOUD_URL", "http://cloud.test");
    await usersGame();
    const a = await openPage();
    const cloud = a.env.cloud!;
    a.saving.save();
    expect(cloud.autoOn()).toBe(true);
    const code = cloud.code!;
    // Two earlier versions of the game (one could go, to make room), and the other railway kept from a sync.
    const { backups } = a.env.saveSafety;
    const keys = a.env.slots.liveKeys();
    for (const n of [1, 2]) await backups.take("a-game", { ...keys, [PROGRESS]: `{"coins":${n}}` }, "load");
    const { gzip, toBase64 } = await import("../persist/cloud");
    const other = { format: 1, mode: "game", savedAt: 5, saveVersion: a.save.SAVE_VERSION, keys };
    stored.set("woodrail.cloud.backup.game", JSON.stringify({ savedAt: 5, data: toBase64(await gzip(JSON.stringify(other))) }));
    expect(cloud.backupOf("game")).toBe(5);
    // (Asked for ever, the page hung.)
    let asked = 0;
    const freeOne = backups.freeOne.bind(backups);
    vi.spyOn(backups, "freeOne").mockImplementation(() => {
      if (++asked > 50) throw new Error("asked for ever");
      return freeOne();
    });
    await openPage();
    await new Promise((r) => setTimeout(r, 20));
    fetched.mockClear();
    const newest = new Map(stored);
    expect(await cloud.restore("game")).toBe(false);
    expect(await cloud.restoreEarlier("game")).toBe(false);
    expect(await cloud.useCode(code)).toEqual({ ok: false, error: "elsewhere" });
    expect(await cloud.takeNewer("game")).toEqual({ ok: false, error: "elsewhere" });
    expect(await cloud.enable()).toBeNull();
    cloud.disable();
    expect(cloud.code).toBe(code);
    expect(fetched).not.toHaveBeenCalled();
    expect(asked).toBe(0);
    expect(stored).toEqual(newest);
    vi.unstubAllEnvs();
  });

  it("one tab never stops itself: a new game, a version put back, storage cleared, blocked or too full for its mark", async () => {
    await usersGame();
    const p = await openPage();
    const old = p.env.slots.openId!;
    const keys = p.env.slots.liveKeys();
    await p.games.newGameBeside({} as never, 7);
    expect((await p.env.slots.open(old)).ok).toBe(true);
    expect((await p.env.slots.replace(old, keys)).ok).toBe(true);
    p.world = await usersWorld(p);
    p.coins = 12;
    p.saving.save();
    expect(coins()).toBe(12);
    stored.clear();
    p.saving.save();
    expect(coins()).toBe(12);
    // Too full for its mark, an earlier page's there: it saves what fits all the same.
    stored.set("woodrail.page", "x");
    quota = size();
    const q = await openPage();
    q.coins = 3;
    q.saving.save();
    expect(coins()).toBe(3);
    expect([p.elsewhere, q.elsewhere]).toEqual([0, 0]);
    // Blocked: played, nothing said.
    const no = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: no, setItem: no, removeItem: no });
    const r = await openPage();
    r.saving.save();
    expect(r.elsewhere).toBe(0);
  });
});

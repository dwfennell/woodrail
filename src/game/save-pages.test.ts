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

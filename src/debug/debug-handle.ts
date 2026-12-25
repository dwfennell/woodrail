import type { ToyAudio } from "../audio/audio";
import type { Editor } from "../editor/editor";
import type { Airports } from "../game/airports";
import type { Airships } from "../game/airship";
import type { slots } from "../game/boot-env";
import type { TipTracker } from "../game/feature-tips";
import type { Game } from "../game/game";
import type { GoalTracker } from "../game/goals";
import type { HarbourTrade } from "../game/harbours";
import type { Interaction } from "../game/interaction";
import type { Journal, JournalEntry, NoteInput } from "../game/journal";
import type { GameMode } from "../game/modes";
import type { Progress } from "../game/progress";
import type { SituationTracker } from "../game/situation-tips";
import type { StickerTracker } from "../game/stickers";
import type { ChainHintsView } from "../render/chain-hints-view";
import type { RibbonSpec } from "../render/route-view";
import type { Hud } from "../ui/hud";
import type { TitleScreen } from "../ui/title";

/**
 * What `boot()` adds to the game for the e2e suites (and for poking at a player's bug report in the console). The
 * suites drive the game through `window.woodrail`: this, and the whole of `Game` under it.
 */
export interface DebugParts {
  readonly airports: Airports;
  readonly airships: Airships;
  readonly harbours: HarbourTrade;
  /** The editor (made again by a new game or a load). */
  readonly editor: () => Editor;
  readonly hud: Hud;
  readonly interaction: Interaction;
  readonly title: TitleScreen;
  readonly mode: () => GameMode;
  readonly progress: () => Progress;
  readonly journal: Journal;
  readonly note: (n: NoteInput, ms?: number, hold?: boolean) => JournalEntry | null;
  readonly audio: ToyAudio;
  /** Learn a blueprint (an old id is renamed first), as research finishing does. Kept in production: the player's call. */
  readonly learn: (id: string) => void;
  /** The goals panel's Show me. */
  readonly showMe: () => void;
  readonly goals: () => GoalTracker;
  readonly stickers: () => StickerTracker;
  readonly tips: () => TipTracker;
  readonly situations: () => SituationTracker;
  /** The tray's pictures, once they're saved. */
  readonly trayThumbnailsSaved: () => Promise<void>;
  /** The open line's ribbons, and their lanes' length (mm). */
  readonly routeShown: () => readonly RibbonSpec[];
  readonly routeLanes: () => number;
  /** The Lines view's shared lanes' length (mm). */
  readonly linesShared: () => number;
  readonly lines: {
    readonly sheetLine: () => number;
    readonly sheetEngine: () => number;
    readonly open: (id: number) => void;
  };
  readonly chainHints: ChainHintsView;
  /** The map view is open and its camera has stopped. */
  readonly mapSettled: () => boolean;
  readonly slots: typeof slots;
}

/** Set on the handle after it's made: the lazy chunks fetched while idle (production builds only). */
export interface DebugLater {
  prefetched?: boolean;
}

/**
 * The suites' own scratch on the handle (`window.woodrail.__toasts = []`, `__asked`, `__reset`, …): whatever they put
 * there, under a name starting `__`. The game never reads them.
 */
export type DebugScratch = {
  // (Any shape they choose.)
  [scratch: `__${string}`]: any;
};

/** `window.woodrail`: the game, what `boot()` adds, and the suites' scratch. */
export type DebugHandle = Game & DebugParts & DebugLater & DebugScratch;

/**
 * Make the debug handle and put it on `window.woodrail`: the game itself, with `parts` assigned onto it (as
 * `Object.assign`, so `window.woodrail === game`). The one place it's made: a member the suites use is declared above,
 * and `npm run check:handle` fails when a suite uses one that isn't.
 */
export function installDebugHandle(game: Game, parts: DebugParts): DebugHandle {
  const handle = Object.assign(game, parts) as DebugHandle;
  (window as unknown as { woodrail: DebugHandle }).woodrail = handle;
  return handle;
}

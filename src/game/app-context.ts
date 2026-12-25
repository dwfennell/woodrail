import type { ToyAudio } from "../audio/audio";
import type { EditKind } from "../persist/cloud";
import type { Hud } from "../ui/hud";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import type { GameMode } from "./modes";
import type { Progress } from "./progress";

/**
 * What every slice of the app pulled out of `main.ts`'s `boot()` shares: the game, its HUD, input and sound, and the
 * three things `boot()` swaps as it goes (the progress and the mode, replaced by a new game or a load; the save, on a
 * timer). The two that are replaced are getters, never values: a slice holding `progress` itself would keep the old
 * game's after a new one starts.
 */
export interface AppContext {
  readonly game: Game;
  readonly hud: Hud;
  readonly interaction: Interaction;
  readonly audio: ToyAudio;
  readonly progress: () => Progress;
  readonly mode: () => GameMode;
  readonly scheduleSave: (kind?: EditKind) => void;
}

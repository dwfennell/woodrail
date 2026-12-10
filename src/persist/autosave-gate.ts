/**
 * Whether the 5-second autosave has anything to write (AGENTS.md: "no saving what hasn't changed"). A save serialises
 * the whole world and writes it (19 ms on the warehouse map at 4× CPU), so a paused or idle game shouldn't pay it
 * every 5 s.
 *
 * What moves without anyone saying so goes in the key (`autosaveKey`: the sim's ticks and clock, the pause, the
 * layout's revision, the mode and game open, Game mode's progress; and the sim, which a new world replaces). Everything else that changes
 * saved state says so with `touch()`: a `scheduleSave`, and the player's input (a click, a key: a card's toggle that
 * forgets to schedule a save is still saved within 5 s, as before). The other saves (after an edit, leaving the page, switching games, copying the map)
 * write whatever this says.
 */
export class AutosaveGate {
  private key: string | null = null;
  private sim: object | null = null;
  private dirty = true;

  /** Something saved may have changed: the next autosave writes. */
  touch(): void {
    this.dirty = true;
  }

  /**
   * Has anything changed since the last save (`saved`)? `key`: `autosaveKey`; `sim`: the world's sim, which a new or
   * loaded world replaces (not `Game.world`, a new object each time it's read).
   */
  due(key: string, sim: object): boolean {
    return this.dirty || key !== this.key || sim !== this.sim;
  }

  /** Written: nothing to save till the key, the sim or a `touch` says otherwise. */
  saved(key: string, sim: object): void {
    this.key = key;
    this.sim = sim;
    this.dirty = false;
  }
}

/**
 * What a save reads that changes without a `touch`: the running sim, the pause, the track, the mode and game open, and
 * Game mode's progress as text (`progress`: coins, offers, research; a cloud merge or the game can change them while
 * paused, and the save stringifies them anyway: a few KB, not the world).
 */
export function autosaveKey(parts: { mode: string; slot: string | null; ticks: number; clock: number; paused: boolean; revision: number; progress: string }): string {
  return `${parts.mode}|${parts.slot ?? ""}|${parts.ticks}|${parts.clock}|${parts.paused ? 1 : 0}|${parts.revision}|${parts.progress}`;
}

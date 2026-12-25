import { msg, tr } from "../i18n";

/** What a breakdown crane says (toasts), by what happened or why it couldn't go (src/economy/breakdown.ts). */
export const CRANE_TEXT = {
  /** A crane set out by itself for a derailed train. */
  auto: msg("🏗️ The breakdown crane is on its way"),
  /** Sent from a stuck train's card. */
  sent: msg("🏗️ The breakdown crane is on its way to lift the train off"),
  rerailed: msg("🏗️ The crane put the train back on the track"),
  removed: msg("🏗️ The crane lifted the train off the line, back into the box"),
  "no-crane": msg("Put a breakdown crane on the track first (an engine and a crane wagon)"),
  busy: msg("The breakdown crane is busy, or on a line: take it off its line to send it"),
  "no-way": msg("The breakdown crane can't find a way there"),
  "on-its-way": msg("The breakdown crane is already on its way"),
  blocked: msg("Something's in the breakdown crane's way: it stopped"),
  "no-room": msg("No room to set the train down: the crane put it back where it lay"),
} as const;

/** Put back with its levers as they were (`goes`): it carries on, a routed train along its route. */
export const carriesOnText = (name: string): string => tr("🏗️ Back on the rails: {name} carries on", { name });

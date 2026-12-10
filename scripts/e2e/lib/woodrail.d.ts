// The e2e suites' view of `window.woodrail`, the debug handle (src/debug/debug-handle.ts): every member and path they may
// use. A script names the type through JSDoc:
//
//   /** @type {import("./lib/woodrail").DebugHandle} */
//   const w = window.woodrail;
//
// `npm run check:handle` (scripts/e2e/debug-handle-check.mjs) checks each `woodrail.…` path in scripts/e2e and tools/e2e
// against it, so a rename in Game, Interaction or Hud that breaks a suite fails there, not in a 40-minute run.
import type { DebugHandle } from "../../../src/debug/debug-handle";

export type { DebugHandle };

declare global {
  interface Window {
    woodrail: DebugHandle;
  }
}

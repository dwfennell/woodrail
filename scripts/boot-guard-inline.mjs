// The boot guard (src/boot-guard.ts) as an inline script for index.html's <head> (vite.config.ts, `bootGuard`): built
// on its own by rolldown (the bundler Vite runs on) into a script that installs itself. Tested by src/boot-guard.test.ts.
import { build } from "rolldown";

export async function bootGuardScript() {
  const { output } = await build({
    input: new URL("../src/boot-guard.ts", import.meta.url).pathname,
    write: false,
    logLevel: "silent",
    output: { format: "iife", name: "woodrailBootGuard", minify: true },
  });
  return `${output[0].code.trim()}\nwoodrailBootGuard.installBootGuard(window);`;
}

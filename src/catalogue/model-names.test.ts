import { expect, it } from "vitest";
import { MODEL_NAMES } from "./model-names";
import { fileOf, loadFile } from "./registry";
import { PROP_TABS } from "./shelves";

it("the models' names listed for translation are the ones the tray's shelves say", async () => {
  const ids = PROP_TABS.flatMap((t) => t.shelves.flatMap((s) => s.assets));
  const names = new Map<string, string>();
  for (const file of new Set(ids.map(fileOf))) if (file) for (const [id, a] of await loadFile(file)) names.set(id, a.trayLabel ?? a.name);
  const said = new Set(ids.flatMap((id) => names.get(id) ?? []));
  expect([...said].filter((n) => !(MODEL_NAMES as readonly string[]).includes(n)), "add to MODEL_NAMES, and translate").toEqual([]);
  expect(MODEL_NAMES.filter((n) => !said.has(n)), "no longer said: take out").toEqual([]);
});

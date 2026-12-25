import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDocument } from "../ui/fake-dom";
import { WorkshopPanel } from "../ui/workshop-panel";
import { Crafting } from "./crafting";
import { DepotCardsController, type DepotCardsHost } from "./depot-cards-controller";
import { Progress } from "./progress";
import { buildStarterWorld } from "./world";

/** The workshop's card open on the starter map (its depot's role lent to the first town's), as `Game.onFrame` keeps it current. */
function openWorkshop() {
  vi.stubGlobal("document", new FakeDocument());
  const world = buildStarterWorld();
  const [shop, other] = world.economy.allDepots();
  Object.assign(shop, { role: "workshop" });
  const progress = Progress.fresh();
  const box = document.createElement("div");
  const panel = new WorkshopPanel(box, { order: () => {}, cancel: () => {} });
  const interaction = { openDepotId: shop.id };
  const host = {
    game: { world, economy: world.economy },
    interaction,
    hud: { depotYard: document.createElement("div") },
    workshopPanel: panel,
    shelfOfThing: new Map(),
    mode: () => "game",
    progress: () => progress,
    crafting: () => ({ now: null }) as unknown as Crafting,
    yardSpare: () => ({ planks: 0, for: null }),
    thingLabel: (id: string) => id,
    costTag: () => "",
    keepRowsOf: () => [],
  };
  const cards = new DepotCardsController(host as unknown as DepotCardsHost);
  const counted = vi.spyOn(progress, "available");
  return { cards, counted, interaction, shop, other, box };
}

describe("the workshop's card while it's open", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("counts what's laid once for eight frames, not once a frame, and again a quarter of a second on", () => {
    const { cards, counted } = openWorkshop();
    cards.workshopFrame(1000);
    const pass = counted.mock.calls.length;
    expect(pass).toBeGreaterThan(0);
    for (let i = 1; i <= 7; i++) cards.workshopFrame(1000 + i * 33);
    expect(counted.mock.calls.length).toBe(pass);
    cards.workshopFrame(1260);
    expect(counted.mock.calls.length).toBe(2 * pass);
  });

  it("is drawn at once when it opens, or opens again with its box emptied", () => {
    const { cards, interaction, shop, other, box } = openWorkshop();
    interaction.openDepotId = other.id;
    cards.workshopFrame(1000);
    expect(box.innerHTML).toBe("");
    interaction.openDepotId = shop.id;
    cards.workshopFrame(1033);
    expect(box.innerHTML).toContain("make-now");
    box.innerHTML = "";
    cards.workshopFrame(1066);
    expect(box.innerHTML).toContain("make-now");
  });
});

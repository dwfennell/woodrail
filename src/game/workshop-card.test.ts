import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SHEDS } from "../economy";
import { FakeDocument } from "../ui/fake-dom";
import { WorkshopPanel } from "../ui/workshop-panel";
import { Crafting } from "./crafting";
import { DepotCardsController, type DepotCardsHost } from "./depot-cards-controller";
import { SHED_PRICE } from "./harbours";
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
  return { cards, counted, interaction, shop, other, box, progress, host };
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

describe("a harbour's card while it's open", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("its last dock shed is built once, however quick a second tap, and the button goes at once", () => {
    const { cards, progress, host, shop } = openWorkshop();
    Object.assign(shop, { role: "harbour", sheds: MAX_SHEDS - 1 });
    progress.learned.add("dock-sheds");
    progress.coins = 500;
    const box = document.createElement("div");
    Object.assign(host, {
      hud: { depotExtra: box, setCoins: () => {}, toast: () => {} },
      harbourTrade: { describe: () => "", full: () => false, ordered: () => ({}), lastDelivery: () => null },
      audio: { news: () => {} },
      scheduleSave: () => {},
    });
    Object.assign(host.game, { layout: host.game.world.layout, depotView: { redrawYards: () => {} }, invalidate: () => {} });
    Object.assign(host.interaction, { refreshDepotCard: () => {} });
    cards.showHarbour();
    const build = () => [...box.children].find((e) => (e as HTMLElement).className === "chip text") as HTMLElement | undefined;
    const button = build() as unknown as { fire(type: string): void };
    expect(button).toBeDefined();
    button.fire("click");
    expect(build()).toBeUndefined();
    button.fire("click");
    expect([shop.sheds, progress.coins]).toEqual([MAX_SHEDS, 500 - SHED_PRICE]);
  });

  it("is worked out once for eight frames, at once for another harbour, and again a quarter of a second on", () => {
    const { cards, interaction, shop, other } = openWorkshop();
    // (The card's own drawing stood in for: what's counted is how often it's asked. Its line is on the page once drawn.)
    const shown = vi.spyOn(cards, "showHarbour").mockImplementation(() => {
      (cards as unknown as { harbourLine: { isConnected: boolean } }).harbourLine = { isConnected: true };
    });
    interaction.openDepotId = shop.id;
    cards.harbourFrame(1000);
    expect(shown).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= 7; i++) cards.harbourFrame(1000 + i * 33);
    expect(shown).toHaveBeenCalledTimes(1);
    interaction.openDepotId = other.id;
    cards.harbourFrame(1240);
    expect(shown).toHaveBeenCalledTimes(2);
    cards.harbourFrame(1500);
    expect(shown).toHaveBeenCalledTimes(3);
  });
});

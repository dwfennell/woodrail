import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDocument } from "./fake-dom";
import { Toasts } from "./toasts";

/**
 * The toast queue's order, without a page: the HUD's toasts with only what they touch (a stand-in toast element, no
 * cards, no help card), and fake timers.
 */
function toastHud(): { hud: Toasts; shown: string[] } {
  const shown: string[] = [];
  const classes = new Set<string>();
  const toastEl = {
    textContent: "",
    style: {} as Record<string, string>,
    offsetWidth: 0,
    offsetHeight: 20,
    offsetTop: 0,
    getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20 }),
    classList: {
      add: (c: string) => {
        if (c === "show" && !classes.has("show")) shown.push(toastEl.textContent);
        classes.add(c);
      },
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c),
      toggle: (c: string, on?: boolean) => ((on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c)),
    },
  };
  const hud = Object.create(Toasts.prototype) as Toasts;
  Object.assign(hud, {
    el: toastEl,
    host: {
      root: { querySelectorAll: () => [], classList: { contains: () => false } },
      // (No layout here: a tray of no size, which a toast needn't keep clear of.)
      tray: { getBoundingClientRect: () => ({ top: 0, height: 0 }) },
      // (No help card or coach up.)
      held: () => false,
    },
    queue: [],
    timer: 0,
    flushTimer: 0,
    heldUntil: 0,
    shownAt: 0,
    showing: null,
    waitsForCard: false,
    lastButtonAt: -Infinity,
    answering: false,
    heldRefusal: null,
    toastAbove: 8,
  });
  return { hud, shown };
}

describe("toasts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("come one at a time, in turn", () => {
    const { hud, shown } = toastHud();
    hud.toast("Joined");
    hud.toast("A hint");
    expect(shown).toEqual(["Joined"]);
    vi.advanceTimersByTime(10000);
    expect(shown).toEqual(["Joined", "A hint"]);
  });

  it("a card opened over a toast already read puts it away: it isn't shown again when the card closes (QA)", () => {
    const { hud, shown } = toastHud();
    const h = hud as unknown as { placeToast: (m: string) => boolean; refit: () => void };
    let room = true;
    const place = h.placeToast.bind(hud);
    h.placeToast = (m) => place(m) && room;
    hud.toast("2 goals done: Place your workshop · Bring planks to the workshop", true, 3200);
    vi.advanceTimersByTime(2000);
    // The workshop's card opens (and grows) over it: no room.
    room = false;
    h.refit();
    room = true;
    vi.advanceTimersByTime(20000);
    hud.toast("Next");
    vi.advanceTimersByTime(20000);
    expect(shown).toEqual(["2 goals done: Place your workshop · Bring planks to the workshop", "Next"]);
  });

  it("a toast a card covers as it comes on waits for the card, and shows then", () => {
    const { hud, shown } = toastHud();
    const h = hud as unknown as { placeToast: (m: string) => boolean; refit: () => void };
    let room = true;
    const place = h.placeToast.bind(hud);
    h.placeToast = (m) => place(m) && room;
    hud.toast("✓ Place your workshop", true, 3200);
    vi.advanceTimersByTime(200);
    room = false;
    h.refit();
    vi.advanceTimersByTime(20000);
    expect(shown).toEqual(["✓ Place your workshop"]);
    room = true;
    hud.toast("Next");
    vi.advanceTimersByTime(20000);
    expect(shown).toEqual(["✓ Place your workshop", "✓ Place your workshop", "Next"]);
  });

  it("a refusal goes first: never after the success toast of the same drop", () => {
    const { hud, shown } = toastHud();
    hud.toast("Made a switch: 3\uE000 from the workshop");
    hud.refuse("That's a house — go around it");
    expect(shown.at(-1)).toBe("That's a house — go around it");
    vi.advanceTimersByTime(20000);
    // The success it pushed off (it had only just come on) shows again after it; the refusal never comes last.
    expect(shown).toEqual(["Made a switch: 3\uE000 from the workshop", "That's a house — go around it", "Made a switch: 3\uE000 from the workshop"]);
  });

  it("a button's answer comes on at once over a plain hint read long enough, which then goes (e2e:depot-tracks)", () => {
    const { hud, shown } = toastHud();
    hud.toast("Drag to move · drag elsewhere to look", false, 3600);
    vi.advanceTimersByTime(2000);
    hud.lastButtonAt = performance.now();
    hud.toast("Mill has 2 tracks now: join the new one to the line with points", false, 3600);
    expect(shown.at(-1)).toBe("Mill has 2 tracks now: join the new one to the line with points");
    vi.advanceTimersByTime(30000);
    expect(shown).toEqual(["Drag to move · drag elsewhere to look", "Mill has 2 tracks now: join the new one to the line with points"]);
  });

  it("a toast said while a button's click is handled answers it, however long since the touch (e2e:depot-tracks)", () => {
    const { hud, shown } = toastHud();
    hud.toast("Drag to move · drag elsewhere to look", false, 3600);
    (hud as unknown as { lastButtonAt: number }).lastButtonAt = performance.now();
    vi.advanceTimersByTime(2000);
    (hud as unknown as { answering: boolean }).answering = true;
    hud.toast("Mill has 2 tracks now: join the new one to the line with points", false, 3600);
    expect(shown.at(-1)).toBe("Mill has 2 tracks now: join the new one to the line with points");
  });

  it("a button's answer over a hint only just come on: the hint shows again after it", () => {
    const { hud, shown } = toastHud();
    hud.toast("A hint");
    vi.advanceTimersByTime(300);
    hud.lastButtonAt = performance.now();
    hud.toast("Bought");
    vi.advanceTimersByTime(30000);
    expect(shown).toEqual(["A hint", "Bought", "A hint"]);
  });

  it("a button's answer waits for a celebration showing, but goes ahead of plain toasts waiting", () => {
    const { hud, shown } = toastHud();
    hud.toast("Goal done!", true);
    hud.toast("A hint");
    vi.advanceTimersByTime(300);
    hud.lastButtonAt = performance.now();
    hud.toast("Bought");
    expect(shown).toEqual(["Goal done!"]);
    vi.advanceTimersByTime(30000);
    expect(shown).toEqual(["Goal done!", "Bought", "A hint"]);
  });

  it("a full queue drops a plain toast waiting, never the button's answer at its front (e2e:train-off-line)", () => {
    const { hud, shown } = toastHud();
    hud.toast("2 goals done!", true);
    hud.toast("💡 A tip");
    hud.toast("Drag to move");
    vi.advanceTimersByTime(300);
    (hud as unknown as { answering: boolean }).answering = true;
    hud.toast("Willow is off Red line (Undo puts it back)");
    (hud as unknown as { answering: boolean }).answering = false;
    hud.toast("Willow stopped on Red line's track");
    vi.advanceTimersByTime(60000);
    expect(shown).toContain("Willow is off Red line (Undo puts it back)");
    expect(shown.slice(0, 2)).toEqual(["2 goals done!", "Willow is off Red line (Undo puts it back)"]);
    expect(shown).toContain("Willow stopped on Red line's track");
  });

  it("a refusal goes ahead of toasts waiting, and of a celebration that comes after it", () => {
    const { hud, shown } = toastHud();
    hud.toast("One");
    hud.toast("Two");
    vi.advanceTimersByTime(2000);
    hud.refuse("Can't go there");
    hud.toast("Goal done!", true);
    vi.advanceTimersByTime(30000);
    expect(shown.indexOf("Can't go there")).toBeLessThan(shown.indexOf("Two"));
    expect(shown.indexOf("Can't go there")).toBeLessThan(shown.indexOf("Goal done!"));
    expect(shown.filter((s) => s === "Can't go there")).toHaveLength(1);
  });

  it("a toast taken back goes, showing or waiting, and what waits after it comes on (a pin undone: QA)", () => {
    const { hud, shown } = toastHud();
    hud.toast("Pinned");
    hud.toast("Joined");
    hud.toast("A hint");
    // Showing: it goes now, the next on at once.
    hud.withdraw("Pinned");
    expect(hud.has("Pinned")).toBe(false);
    expect(shown).toEqual(["Pinned", "Joined"]);
    // Waiting: never shown.
    hud.withdraw("A hint");
    vi.advanceTimersByTime(30000);
    expect(shown).toEqual(["Pinned", "Joined"]);
    // Gone already, or never said: nothing happens.
    hud.withdraw("Other");
    expect(shown).toEqual(["Pinned", "Joined"]);
  });

  it("knows a toast showing or waiting from one gone", () => {
    const { hud } = toastHud();
    hud.toast("✓ A", true, 3200);
    hud.toast("Joined");
    expect(hud.has("✓ A")).toBe(true);
    expect(hud.has("Joined")).toBe(true);
    expect(hud.has("Other")).toBe(false);
    vi.advanceTimersByTime(30000);
    expect(hud.has("✓ A")).toBe(false);
  });

  it("a held refusal that's then put down where it can't go stays up, shown once", () => {
    const { hud, shown } = toastHud();
    hud.setRefusal("That's a house — go around it");
    hud.setRefusal(null);
    hud.refuse("That's a house — go around it");
    hud.toast("A hint");
    vi.advanceTimersByTime(2000);
    expect(shown).toEqual(["That's a house — go around it"]);
    vi.advanceTimersByTime(20000);
    expect(shown).toEqual(["That's a house — go around it", "A hint"]);
  });

  it("once the piece in hand can go, its held refusal gives way to the drop's toast at once", () => {
    const { hud, shown } = toastHud();
    hud.setRefusal("That's a house — go around it");
    hud.setRefusal(null);
    hud.toast("Joined");
    expect(shown).toEqual(["That's a house — go around it", "Joined"]);
  });
});

describe("the toast's element", () => {
  it("is a live region: a screen reader says what it shows", () => {
    vi.stubGlobal("document", new FakeDocument());
    const toasts = new Toasts({} as ConstructorParameters<typeof Toasts>[0]);
    expect(toasts.el.getAttribute("role")).toBe("status");
    vi.unstubAllGlobals();
  });
});

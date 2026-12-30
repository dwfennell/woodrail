import { GOODS_ICON, goodsName, type CargoKind } from "../economy/cargo";
import type { Bag } from "../economy/goods";
import { lazy } from "../lib/lazy";
import { kitOf, type PieceTypeId } from "../track";
import type { BlueprintBoardHandlers, Station } from "../ui/blueprint-board";
import { blueprintMake } from "../ui/blueprint-makes";
import { costTag } from "../ui/cost-tag";
import { GrowthSheet, sheetTitle } from "../ui/growth-sheet";
import { loadBlueprintBoard } from "../ui/lazy-chunks";
import { TRAIN_ITEMS, trayKey, type TrayItem } from "../ui/tray-catalogue";
import type { AppContext } from "./app-context";
import { BRANCHES, COLLEGE_SCHOOL_ID, describeNeed as describeNeedWords, needTag, SCHOOL_NEED, UNIVERSITY_SCHOOL_ID, type Need } from "./blueprints";
import { cloud } from "./boot-env";
import { tipFor } from "./feature-tips";
import { secondEngineTip, type GoalTracker } from "./goals";
import type { JournalEntry, NoteInput } from "./journal";
import { atSchool, schoolHowTo } from "./landmarks";
import { makesLine } from "./learn-text";
import type { MapViewController } from "./map-view-controller";
import type { Progress } from "./progress";
import { costOf as costOfResearch, dequeue, queuePlace, startNow, toggleQueue } from "./research";
import { andEach, cardState, costWords, goalPick, IdleNotice, learnedText, pickerKey, pillKey, pillView, removedText, researchCard, unlocksWords } from "./research-text";
import { cardView, describeThings, learnGift, takeCard } from "./rewards";
import { placeName } from "./route-stops";
import type { RuinsController } from "./ruins-controller";
import { needCount, needMet, seenOf, TECHS, techOf, unlocksOf } from "./tech";
import { isFree, isGift, thingName } from "./things";
import type { TownCardController } from "./town-card-controller";
import { applyCranes } from "./upgrades";
import { mid, type Msg, say, tr } from "../i18n";

/** A blueprint's requirement in words, a count of goods with its icon: "20🪨 stone delivered". */
export function describeNeed(n: Need): string {
  return n.kind === "delivered" ? tr("{n} {good} delivered", { n: `${n.n}${GOODS_ICON[n.good as CargoKind] ?? ""}`, good: mid(goodsName(n.good as CargoKind)) }) : describeNeedWords(n);
}

export interface ResearchHost extends AppContext {
  /** The tray's pictures (the board's tickets show them). */
  readonly thumbnails: ReadonlyMap<string, string>;
  /** Pictures drawn on demand (`boot()`'s `wantPictures`). */
  readonly wantPictures: (items: readonly TrayItem[], from: "tray" | "board") => void;
  /** A lazily loaded sheet's code failed to come. */
  readonly lazyFailed: (e: unknown) => void;
  readonly goals: () => GoalTracker;
  readonly mapCtrl: () => MapViewController;
  readonly townCards: () => TownCardController;
  readonly ruins: RuinsController;
  readonly note: (n: NoteInput, ms?: number, hold?: boolean) => JournalEntry | null;
  readonly step: (id: string) => void;
  readonly save: () => void;
  /** What a blueprint learned switches on elsewhere: the vans, the buses, the tunnels' look. */
  readonly syncVans: () => void;
  readonly syncBuses: () => void;
  readonly syncSpeed: () => void;
  readonly syncLandmarks: () => void;
  readonly industriesChanged: () => void;
  readonly checkGoals: (announce: boolean) => void;
}

/**
 * Game mode's research, pulled out of `main.ts`: the Research picker (the whole tree, each blueprint researched at a
 * school), the HUD's research pill, a blueprint learned (what it brings, said), and the growth sheet (a town's reward
 * offers, one tap to take a card).
 *
 * Made where `boot()` made these, after the workshop panel.
 */
/** For a tray item made only to have its picture drawn: never shown. */
const NO_LABEL = "" as Msg;

export class ResearchController {
  private pillKeyShown = "";
  private pillFor: unknown = null;
  /** What the open Research picker was last drawn from (`boardKey`). */
  private boardKeyShown = "";
  // The Research picker: the whole tree, each blueprint researched at a school. Its code is loaded the first time it's
  // opened (`setBoardOpen`); till then `board` stands in, shut. (By `lazy`: a fetch that fails, offline or a tab older
  // than the build served, says so and the next tap tries again. A flag of its own once stayed "loading" after a failed
  // fetch, and Research never opened again till a reload.)
  private readonly boardLazy = lazy(async () => new (await loadBlueprintBoard()).BlueprintBoard(document.body, this.boardHandlers), (e) => this.host.lazyFailed(e));
  private readonly boardHandlers: BlueprintBoardHandlers = {
    pick: (id) => this.picked(id, toggleQueue),
    now: (id) => this.picked(id, startNow),
    close: () => this.setBoardOpen(false),
    picture: (key) => this.host.thumbnails.get(key),
    // A kit's, a prop's or a car's picture is drawn on demand if it isn't yet, as for the tray (the cars' and the other
    // pieces' are drawn at start-up, or with Game mode's models), before the tray's; none once the board's shut ([]).
    needPictures: (keys) =>
      this.host.wantPictures(
        keys.flatMap((k): TrayItem[] => {
          if (k.startsWith("prop:")) return [{ kind: "prop", asset: k.slice(5), label: NO_LABEL }];
          if (k.startsWith("train:")) return TRAIN_ITEMS.filter((t) => trayKey(t) === k);
          const type = k.slice(6) as PieceTypeId;
          return k.startsWith("piece:") && kitOf(type) ? [{ kind: "piece", type, label: NO_LABEL }] : [];
        }),
        "board",
      ),
  };
  /**
   * The growth menu: a bottom sheet with the first town's offer waiting ("Larkfield grew! Pick one", three cards), one
   * tap to take a card. Closed, the offer keeps (the badge and the growth toast open it again).
   */
  readonly sheet: GrowthSheet;
  private readonly idleNotice = new IdleNotice();
  /**
   * What a blueprint makes, as the picker's ticket shows it: worked out once per blueprint (it never changes, and its
   * drawings are the bulk of the picker's view). Pieces (kits and industries among them) and props as their tray
   * pictures, as the tray shows them (a thing's id is its tray key); their drawings stand in till those are drawn. A car
   * as its tray card's picture (the car on its own, in its own look), its drawing standing in.
   */
  private readonly makesCache = new Map<string, Station["makes"]>();

  constructor(private readonly host: ResearchHost) {
    const { game, hud, audio } = host;
    this.sheet = new GrowthSheet(document.body, {
      take: (i) => {
        const progress = host.progress();
        const mode = host.mode();
        const o = progress.offers[0];
        const card = o?.cards[i];
        if (!card) return;
        const took = takeCard(progress, game.world, 0, i);
        if (!took) return;
        if (card.kind === "boost" || card.kind === "rare") {
          // Goods into the research: schools take less now (routed trains plan again), and the pill moves.
          game.economy.acceptsChanged();
          this.refreshPill();
        }
        if (card.kind === "planks") game.invalidate(); // (the yard's pile grows)
        if (card.kind === "crate" || card.kind === "wagon") hud.refreshTrayBadges();
        hud.setCoins(progress.coins);
        host.note({ kind: "milestone", text: tr("{place}'s reward: {what}", { place: o.from, what: `${took.taken ?? took.amount}${card.kind === "crate" ? ` (${took.line})` : ""}` }) }, 3200);
        audio.news("done");
        if (this.boardOpen) this.refreshBoard();
        host.save();
        cloud?.edited(mode);
        // The next offer waiting, if any; else the sheet closes.
        if (progress.offers.length > 0) this.refreshRewards();
        else this.closeRewards();
      },
      close: () => this.closeRewards(),
      reopen: () => this.openRewards(),
    });
  }

  /** The Research picker is open (shut while its code hasn't come). */
  get boardOpen(): boolean {
    return this.boardLazy.now?.open ?? false;
  }

  /** A picture the picker may be waiting for has been drawn. */
  pictureCame(key: string): void {
    this.boardLazy.now?.pictureCame(key);
  }

  /** Open the growth sheet on the first offer waiting (none: nothing). */
  openRewards(): void {
    const { hud, interaction } = this.host;
    const progress = this.host.progress();
    if (this.host.mode() !== "game" || progress.offers.length === 0) return;
    if (this.boardOpen) this.setBoardOpen(false);
    const mapCtrl = this.host.mapCtrl();
    if (mapCtrl.open) mapCtrl.close(false);
    interaction.clearSelection();
    hud.hideCards();
    this.sheetView();
  }

  closeRewards(): void {
    this.sheet.show(null);
    this.sheet.setWaiting(this.host.mode() === "game" ? this.host.progress().offers.length : 0);
  }

  /** The sheet (if open) and the badge, as the offers stand now. */
  refreshRewards(): void {
    if (this.sheet.open) this.sheetView();
    else this.sheet.setWaiting(this.host.mode() === "game" ? this.host.progress().offers.length : 0);
  }

  private sheetView(): void {
    const progress = this.host.progress();
    if (progress.offers.length === 0) return this.closeRewards();
    const o = progress.offers[0];
    this.sheet.show({ title: sheetTitle(progress.offers), cards: o.cards.map((c) => cardView(progress, this.host.game.world, c)), more: progress.offers.length - 1 });
    this.sheet.setWaiting(progress.offers.length);
  }

  /** A blueprint learned. `next`: the research the queue moved on to (`researched`), named in the same toast. */
  learned(id: string, next?: string): void {
    const host = this.host;
    const { game, hud, audio } = host;
    const progress = host.progress();
    const mode = host.mode();
    // Delivery vans: each station serving a town off the line by road gets its van now.
    if (id === "vans") host.syncVans();
    if (id === "buses") host.syncBuses();
    if (id === "tunnels") game.setTunnels(true);
    const makes = unlocksOf(id).filter((t) => !isGift(t) && !isFree(t)).map(thingName);
    const t = techOf(id)!;
    // Signals bring a second engine (into the toy box): a passing loop with signals lets two trains share the line.
    const gift = learnGift(progress, id);
    // (The HUD's clock, if this opens a speed (Clockmaker): shown now, not at the once-a-second sync, which a slow page's
    // frames starve: on CI it came more than 5 s after.)
    host.syncSpeed();
    // A College or a University (tech tree 3): a school may have just become one (`schoolLandmarks`).
    if (mode === "game" && (id === "college" || id === "university")) host.syncLandmarks();
    const present = gift.length > 0 ? ` · ${tr("Present: {things}", { things: describeThings(gift) })}` : "";
    // A goal it opens is named ("Run two trains at once" opened unseen behind the current goal), with where the
    // second engine is, or that one's to be made.
    const opened = host.goals().openedBy(id, progress.learned);
    const tip = opened.some((g) => g.id === "two-trains") ? secondEngineTip(progress.enginesFree(game.world), progress.engines()) : "";
    // (A feature says how to start using it: audit F4, "Tap a train, then Plan a route".)
    const goalLine = opened.length > 0 ? tr("New goal: {goal}", { goal: opened.map((g) => say(g.title as Msg)).join(", ") }) + (tip ? `. ${tip}` : "") : "";
    // A system with a tip (feature-tips.ts) says how to start using it, once, on its toast (the tip then waits under the goals).
    const tipText = tipFor(id)?.text;
    const said = learnedText({ label: say(t.label), makes: makes.length > 0 ? makesLine(makes) : "", how: t.how, blurb: t.blurb, present, goal: goalLine, tip: tipText, next: next && say(techOf(next)!.label) });
    // Two News lines (what was learned, then the goal it opens), one toast saying both (and what's studied next).
    host.note({ kind: "milestone", text: said.line }, 3800, true);
    if (goalLine) host.note({ kind: "milestone", text: goalLine }, 0, true);
    if (mode === "game") hud.toast(said.toast, true, goalLine || next || said.tipped ? 5200 : 3800);
    // A place's blueprint: plain buildings already standing in its model become it, free (game/places.ts).
    if (mode === "game") host.townCards().openPlaces(id);
    // An upgrade takes effect at once: industries' rates and the cranes.
    applyCranes(game.economy, progress);
    host.industriesChanged();
    audio.news("learned");
    hud.refreshTrayBadges();
    hud.trayLearned();
    game.invalidate();
    this.refreshBoard();
    // The goals card at once: a goal it opened counts (and "Research Signals to unlock a goal" goes).
    if (opened.length > 0) host.checkGoals(true);
    // Old industries' ruins it opens: the nearest is named, to restore.
    host.ruins.ruinOpened(id);
    host.save();
    cloud?.edited(mode, "progress");
  }

  /** The school research goods go to: one beside a town, by name ("Larkfield school"), or null if none is placed. */
  schoolName(): string | null {
    const { game } = this.host;
    const progress = this.host.progress();
    // (The research under way must be studied at a College or a University: the school that is one.)
    const schools = game.economy.allDepots().filter((x) => x.role === "school");
    const d = schools.find((x) => atSchool(game.world, x, progress)) ?? schools[0];
    return d ? placeName(game.world, d.id) : null;
  }

  /** Is a school placed (a lookup over the depots, which are kept in a list till the track changes)? */
  hasSchool(): boolean {
    return this.host.game.economy.allDepots().some((x) => x.role === "school");
  }

  /**
   * A research's button in the picker (#14): `toggleQueue` (it starts, joins the queue, or is taken out of it) or
   * `startNow` (one in the queue swaps in for the one under way). The card and the pill show it; a toast only when
   * taking one out took others that need it too ("Removed Mills and Bakery too").
   */
  private picked(id: string, how: (p: Progress, id: string) => unknown): void {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    if (!this.hasSchool()) return;
    if (how === toggleQueue && queuePlace(progress.research, id) > 0) {
      // Taken out of the queue, with every queued one that needs it: say which went too.
      const also = dequeue(progress, id);
      if (also.length > 0) hud.toast(removedText(also), false, 3500);
    } else if (!how(progress, id)) return;
    // What schools take has changed: routed trains plan again.
    game.economy.acceptsChanged();
    hud.setCoins(progress.coins);
    this.refreshBoard();
    this.refreshPill();
    this.host.scheduleSave();
  }

  /**
   * The HUD's research pill, redrawn only when what it shows may have changed (a pick, a delivery, a second of study,
   * a school placed, coins while one waits for them): asked on the workshop's clock and on those events, never per frame.
   */
  refreshPill(): void {
    const { hud } = this.host;
    const progress = this.host.progress();
    if (this.host.mode() !== "game") {
      this.pillKeyShown = "";
      this.pillFor = null;
      hud.setResearchPill(null);
      return;
    }
    const school = this.hasSchool();
    const key = pillKey(progress, school);
    if (key === this.pillKeyShown && this.pillFor === progress) return;
    this.pillKeyShown = key;
    this.pillFor = progress;
    hud.setResearchPill(pillView(progress, school));
  }

  /** A research finished: learned, with what it brings, and the next one started if it could be. */
  researched(id: string): void {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    game.economy.acceptsChanged();
    hud.setCoins(progress.coins);
    // (What's studied next is said in the learned one's toast: one toast, not two.)
    this.learned(id, progress.research.current ?? undefined);
    this.host.step(`learn:${id}`);
    // Nothing under way or up next: the school's idle, said once (a tap opens the picker). The pill and the school's
    // card show it from then on.
    const idle = this.idleNotice.finished(progress, id, this.schoolName());
    if (idle) hud.toast(idle, false, 6000, () => this.boardOpen || this.setBoardOpen(true));
  }

  /** Open or close the Research picker; `on`: open on that card ("Show me" for a goal's research). */
  setBoardOpen(open: boolean, on?: string): void {
    const { hud, interaction } = this.host;
    const boardImpl = this.boardLazy.now;
    if (open && !boardImpl) {
      // (Its code fetched the first time, then opened as asked: asks while it loads wait on it.)
      this.boardLazy.use(() => this.setBoardOpen(true, on));
      return;
    }
    if (!boardImpl) return this.refreshBoard();
    const mapCtrl = this.host.mapCtrl();
    if (open && mapCtrl.open) mapCtrl.close(false);
    boardImpl.setOpen(open);
    if (open && on) boardImpl.focus(on);
    hud.root.classList.toggle("board-open", open);
    if (open) {
      interaction.clearSelection();
      hud.hideCards();
    }
    this.refreshBoard();
  }

  private makesOf(t: (typeof TECHS)[number]): Station["makes"] {
    let makes = this.makesCache.get(t.id);
    if (makes) return makes;
    makes = unlocksOf(t.id).map(blueprintMake);
    if (t.feature) makes.push({ label: say(t.feature.label), icon: `<span class="bp-feature">${t.feature.icon}</span>` });
    if (makes.length === 0) makes.push({ label: say(t.brings), icon: `<span class="bp-feature">✨</span>` });
    this.makesCache.set(t.id, makes);
    return makes;
  }

  /**
   * A station's `makes`, worked out when the board first reads it (only the selected ticket shows them, and the
   * pictures for every blueprint were 40 ms of the first tap at 4× CPU): a getter, left out of the board's keys and of
   * spreads (not enumerable).
   */
  private withMakes(station: Station, t: (typeof TECHS)[number]): Station {
    Object.defineProperty(station, "makes", { get: () => this.makesOf(t), enumerable: false, configurable: true });
    return station;
  }

  refreshBoard(): void {
    const { game, hud } = this.host;
    const progress = this.host.progress();
    hud.setBoardButton(this.boardOpen);
    if (!this.boardOpen) return;
    this.boardKeyShown = this.boardKey();
    const school = this.schoolName();
    // The goal's research: the picker opens on it while nothing is under way, its button ringed (never picked for you).
    const goalTech = this.host.goals().current()?.blueprint;
    const seen = seenOf(progress);
    /** A need, and for a College or a University what to do for one: "a College: grow Larkfield into a town". */
    const needHow = (n: Need): string => {
      const level = n.kind === "landmark" ? (n.id === COLLEGE_SCHOOL_ID ? "college" : n.id === UNIVERSITY_SCHOOL_ID ? "university" : null) : null;
      return level ? tr("{need}: {how}", { need: describeNeed(n), how: schoolHowTo(game.world, progress.learned, level) }) : describeNeed(n) + needCount(progress, n);
    };
    const stations: Station[] = TECHS.map((t) => this.withMakes(stationOf(t), t));
    function stationOf(t: (typeof TECHS)[number]): Station {
      // (Its `makes` put on after, when it's asked for: see `withMakes`.)
      const makes: Station["makes"] = [];
      const requires = t.requires.map((n) => ({ text: n.kind === "count" && n.stat === "riders" ? tr("{need} ({n} so far)", { need: describeNeed(n), n: progress.riders }) : describeNeed(n) + needCount(progress, n), met: needMet(progress, n) }));
      // Its price is its research: every good brought to a school, and from tier 2 coins (left out once paid: one
      // started and set aside keeps them).
      const cost = costOfResearch(t.id, progress.learned);
      const price = costTag(cost.goods as Bag, progress.research.held.has(t.id) ? 0 : cost.coins) || tr("free||a research's price");
      const base = { id: t.id, label: say(t.label), blurb: say(t.blurb), branch: t.branch, makes, needs: [...t.needs], seen: seen.get(t.id)!, price, cost: costWords(progress, t.id), unlocks: unlocksWords(t.id), requires };
      const state = cardState(progress, t.id);
      if (state === "learned") return { ...base, state };
      const research = researchCard(progress, t.id, school);
      if (research) return { ...base, state, research, ...(state === "next" ? { queued: queuePlace(progress.research, t.id) } : {}), ...(t.id === goalTech && state !== "researching" ? { goal: true } : {}) };
      const missing = t.needs.filter((n) => !progress.learned.has(n));
      const unmet = t.requires.filter((n) => !needMet(progress, n));
      const waits =
        missing.length > 0
          ? tr("Research {research} first", { research: andEach(missing.map((n) => mid(say(techOf(n)!.label)))) })
          : unmet.length > 0
            ? tr("Needs {needs}||what must be done before a research", { needs: andEach(unmet.map(needHow)) })
            : tr("Later");
      // Locked till you have the school it's studied at (tech tree 3): its tag says which.
      const gate = t.school && unmet.includes(SCHOOL_NEED[t.school]) ? (t.school === "university" ? "University" : "College") : undefined;
      // Else, with what it needs learned, the first thing it waits for (a city, goods delivered), not a price it can't
      // be bought for yet (QA 2026-11-05 #5).
      const other = !gate && missing.length === 0 ? unmet[0] : undefined;
      return { ...base, state: "locked" as const, waits, ...(gate ? { school: gate } : other ? { gate: other.kind === "delivered" && GOODS_ICON[other.good as CargoKind] ? `${GOODS_ICON[other.good as CargoKind]} ${other.n} ${mid(goodsName(other.good as CargoKind))}` : needTag(other) + needCount(progress, other) } : {}) };
    }
    const focus = goalPick(progress, goalTech, school !== null);
    this.boardLazy.now?.show({
      stations,
      branches: BRANCHES.map((b) => ({ id: b.id, label: say(b.label), color: b.color })),
      ...(focus ? { focus } : {}),
    });
  }

  /**
   * What the open picker shows depends on (beyond a tray picture coming): see `pickerKey`. The workshop's clock rebuilds
   * it only when this changes.
   */
  private boardKey(): string {
    return pickerKey(this.host.progress(), this.schoolName(), this.host.goals().current()?.id ?? "");
  }

  /** The workshop's clock: the open picker drawn again if what it shows has changed. */
  refreshBoardIfChanged(): void {
    if (this.boardOpen && this.boardKey() !== this.boardKeyShown) this.refreshBoard();
  }
}

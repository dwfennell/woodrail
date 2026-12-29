import { type Msg, msg, say, tr } from "../i18n";
import { dateText } from "../game/calendar";
import { learnMoreAbout, type ExplainerId } from "./explainer-keys";
import { GOALS, type Goal, type GoalProgress } from "../game/goals";
import { type Journal, type JournalEntry, type JournalPlace } from "../game/journal";
import { STICKERS, type Sticker, type StickerTheme } from "../game/stickers";
import { grandOf, ridersWords, type AchievementView } from "../game/grand";
import { GOODS_ICON, goodsName, type CargoKind } from "../economy/cargo";
import { kindsOf } from "../economy/goods";

/** The Stickers tab's headings, in order. */
const THEMES: readonly [StickerTheme, Msg][] = [
  ["building", msg("Building||stickers for laying track and joining towns")],
  ["trains", msg("Trains")],
  ["towns", msg("Towns")],
  ["economy", msg("Goods and coins")],
];

/** What the Stickers tab shows: those earned, those not yet seen there, and whether the core goals are done. */
export interface StickersShown {
  earned: readonly string[];
  unseen: readonly string[];
  /** The core goals done, or the Dinosaur museum: the tab shows (before, a sticker earned is only a dot on the chip). */
  open: boolean;
  /** Coins a month the Dinosaur museum pays for each (0 or none: it isn't finished). */
  pays?: number;
}

/** A sticker's ticket line: how to earn it (a hidden one not yet earned: its hint). */
export function stickerTicket(s: Sticker, earned: boolean): string {
  if (s.hidden && !earned) return tr("Hint: {hint}", { hint: s.hint ?? "" });
  return earned ? tr("Earned! {how}.", { how: s.how }) : `${s.how}.`;
}

type Tab = "goals" | "news" | "stickers" | "achievements";

/** "●●◐○": an achievement's stages done, the one under way, and the rest. */
export function achievementPips(done: number, of: number, started: boolean): string {
  let s = "";
  for (let i = 0; i < of; i++) s += i < done ? "●" : i === done && started ? "◐" : "○";
  return s;
}

/**
 * An achievement not started: the towns it could be built in, each a row (its name, level stamped, what it can do); a
 * tap opens that town's card on the project. The player picks the city: the game never picks one for them.
 */
function cityList(v: AchievementView): string {
  if (v.cities.length === 0) return "";
  const rows = v.cities
    .map(
      (c) =>
        `<button class="ach-city${c.ready ? " ready" : ""}${c.star ? "" : " later"}" data-id="${v.id}" data-town="${c.townId}"><i class="${c.ready ? "town-peg" : "town-hole"}" aria-hidden="true"></i><span class="ach-city-words"><b>${escapeHtml(c.name)} <span class="ach-city-level">${escapeHtml(c.level)}</span></b><span class="ach-city-note">${escapeHtml(c.note)}</span></span><span class="ach-city-go" aria-hidden="true">›</span></button>`,
    )
    .join("");
  return `<div class="ach-cities"><p class="ach-cities-k">${v.cities.some((c) => c.star) ? tr("Build it in||then a list of cities") : tr("Nearest to City ★")}</p>${rows}</div>`;
}

/** A small screen (a phone, either way up): the card starts folded up. */
const SMALL_SCREEN = "(max-width: 640px), (max-height: 520px)";
/** Where the open Journal is a bottom sheet (keep in step with style.css). */
const SHEET = "(max-width: 560px), (max-height: 520px)";

/**
 * The panel's count: the goals done of all of them, those waiting for blueprints too ("16 / 17" beside "🔒 Learn
 * Signals to unlock a goal", never "16 / 16", which reads as all done).
 */
/** When a News entry happened, as the railway's date ("Mar 2001": its time is on the game's clock, in ms). */
const when = (e: JournalEntry): string => dateText(e.time / 1000);

const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function goalsCountText(done: number, total: number, locked: number): string {
  return `${done} / ${total + locked}`;
}

/** A wonder's row on the Achievements tab (src/game/wonders.ts): its stages done and how it stands, in a line. */
export interface WonderRowView {
  id: string;
  icon: string;
  name: string;
  done: number;
  of: number;
  built: boolean;
  line: string;
}

export interface GoalsPanelHandlers {
  /** A wonder's row was tapped: its card (or, not on the map's land yet, the camera to where it stands). */
  showWonder?(id: string): void;
  /** Show where the current goal is done, and reach for what it needs. */
  showMe(): void;
  /** A news entry with a place was tapped: fly the camera there. */
  fly(place: JournalPlace): void;
  /** The Stickers tab was looked at: its new ones are seen. */
  stickersSeen(): void;
  /** Show where the tip showing is used (its own Show me). */
  showTip?(): void;
  /** The tip was tapped away ("Got it"): it goes for good. */
  tipDone?(id: string): void;
  /** A situation tip's Learn more: its explainer sheet. */
  learnMore?(id: ExplainerId): void;
  /** An achievement's Show me: fly to its grand project's site (or, not started, to a City ★ to start it from). */
  showGrand?(id: string): void;
  /** An achievement's "Build it in" row: that town's card, on the project (its Start ringed) or on Grow. */
  showGrandIn?(id: string, townId: number): void;
}

/**
 * A tip shown on the Goals tab: a new system and how to use it (`FeatureTip`, src/game/feature-tips.ts), or a
 * situation on the map and its fix (`situation`: src/game/situation-tips.ts).
 */
export interface TipShown {
  id: string;
  title: string;
  text: string;
  situation?: {
    /** The chip's short title, while its toast is up ("Trains queuing"). */
    short: string;
    /** Its explainer, for the Learn more link. */
    more?: ExplainerId;
  };
}

/**
 * The tip's row: 💡 its name and line, Show me and Got it. A situation tip is stamped "Tip" (a feature tip says
 * "New:"), has a Learn more link under its line, and a printed Show where (the goal keeps the one painted Show me).
 */
export function tipRowHtml(t: TipShown): string {
  const sit = t.situation;
  const head = sit ? `<span class="tip-stamp">${tr("Tip")}</span> ${escapeHtml(t.title)}` : escapeHtml(tr("New: {title}", { title: t.title }));
  const more = sit?.more ? `<button class="tip-more" data-more="${sit.more}">${learnMoreAbout(sit.more)} ›</button>` : "";
  const show = sit ? `<button class="chip text tip-show tip-where" title="${tr("Show where")}">${tr("Show where")}</button>` : `<button class="chip text tip-show" title="${tr("Show me where to use it")}">${tr("Show me")}</button>`;
  const done = `<button class="chip text tip-done" title="${sit ? tr("Hide tips like this") : tr("Hide this tip")}">${tr("Got it")}</button>`;
  return `<div class="goal feature-tip${sit ? " situation-tip" : ""}" data-feature-tip="${escapeHtml(t.id)}"><span class="goal-box tip-box" aria-hidden="true">💡</span><div><b>${head}</b><p>${escapeHtml(t.text)}</p>${more}<span class="tip-buttons">${show}${done}</span></div></div>`;
}

/**
 * Game mode's Journal, under the logo: a chip with the goal to do now (and a bell with the unread news), opening a
 * panel with two tabs: Goals (the goal to do, how far along it is, what comes next) and News (what happened lately).
 * On a phone the open panel is a bottom sheet.
 */
export class GoalsPanel {
  readonly root = document.createElement("section");
  private readonly count = document.createElement("span");
  private readonly body = document.createElement("div");
  /** The Goals tab's content. */
  private readonly pane = document.createElement("div");
  private readonly newsPane = document.createElement("div");
  private readonly tabGoals = document.createElement("button");
  private readonly tabNews = document.createElement("button");
  private readonly tabStickers = document.createElement("button");
  private readonly stickersPane = document.createElement("div");
  private readonly tabAch = document.createElement("button");
  private readonly achPane = document.createElement("div");
  /** The grand projects as achievements (null: the tab's hidden, no town is a City yet). */
  private ach: readonly AchievementView[] | null = null;
  private achKey = "";
  /** The achievement opened to its stages. */
  private achPicked: string | null = null;
  /** A sticker earned and not yet seen in its tab: a dot on the chip. */
  private readonly dot = document.createElement("span");
  private stickers: StickersShown = { earned: [], unseen: [], open: false };
  private stickersKey = "";
  /** The sticker whose ticket is open. */
  private picked: string | null = null;
  private readonly bell = document.createElement("span");
  /** A situation tip under the goals, said on the chip as a 💡 beside the bell (the goal keeps the chip's words). */
  private readonly tipBadge = document.createElement("span");
  /** The situation tip's toast is up: the chip says the tip's short title for now. */
  private tipLoud = false;
  private readonly newsBadge = document.createElement("span");
  private tab: Tab = "goals";
  /** The journal entry each News row shows, and the newest entry seq drawn, so a new entry adds to the list in place. */
  private readonly rowEntry = new WeakMap<HTMLElement, JournalEntry>();
  private drawnSeq = 0;
  /** A finger (or button) is down on the News list. */
  private pressed = false;
  /** The current goal's title in the header, shown when the card is folded up. */
  private readonly now = document.createElement("span");
  private readonly showBtn = document.createElement("button");
  private readonly head: HTMLButtonElement;
  /** What's shown now, so an unchanged poll touches nothing. */
  private shownKey = "";
  /** The tip showing (null: none), and whether a goal is (the chip's Show me is the goal's then). */
  private tip: TipShown | null = null;
  private goalShown = false;
  private readonly track = document.createElement("span");
  private readonly trackFill = document.createElement("i");

  constructor(
    parent: HTMLElement,
    handlers: GoalsPanelHandlers,
    private readonly journal: Journal,
  ) {
    this.root.className = "goals";
    // Folded up to one line on a small screen, to leave the view clear.
    if (window.matchMedia(SMALL_SCREEN).matches) this.root.classList.add("collapsed");
    this.root.hidden = true;
    const head = document.createElement("button");
    head.className = "goals-head";
    head.title = tr("Show or hide the goals and news");
    head.innerHTML = `<span class="goals-label">${tr("Goals")}</span>`;
    this.count.className = "goals-count";
    this.now.className = "goals-now";
    this.bell.className = "goals-bell";
    this.bell.hidden = true;
    this.tipBadge.className = "goals-tip-badge";
    this.tipBadge.textContent = "💡";
    this.tipBadge.title = tr("A tip under the goals");
    this.tipBadge.hidden = true;
    this.dot.className = "goals-dot";
    this.dot.hidden = true;
    this.dot.title = tr("A sticker earned! Finish the goals to see your stickers.");
    // A chevron at the header's end, so it reads as something that folds (playthrough: not obvious it could).
    const fold = document.createElement("span");
    fold.className = "goals-fold";
    fold.setAttribute("aria-hidden", "true");
    fold.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>`;
    // Folded, how far along the goal is: a groove along the bar's foot, filling (the count itself is in the open panel).
    this.track.className = "goals-track";
    this.track.hidden = true;
    this.track.setAttribute("role", "img");
    this.track.append(this.trackFill);
    head.append(this.count, this.bell, this.tipBadge, this.dot, this.now, fold, this.track);
    this.head = head;
    head.setAttribute("aria-expanded", String(!this.root.classList.contains("collapsed")));
    head.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setOpen(this.root.classList.contains("collapsed"));
    });
    // Folded up, a small round button beside the goal's title; unfolded, "Show me" sits under the goal's hint.
    this.showBtn.className = "goals-show-icon";
    // (The room for the word changes as the phone turns.)
    let refit = 0;
    addEventListener("resize", () => {
      cancelAnimationFrame(refit);
      refit = requestAnimationFrame(() => this.fitShow());
    });
    this.showBtn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg><span class="goals-show-word">${tr("Show me")}</span>`;
    this.showBtn.title = tr("Show me where to do this goal");
    this.showBtn.setAttribute("aria-label", tr("Show me where to do this goal"));
    this.showBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      // (With every goal done, the chip's Show me is the tip's.)
      if (!this.goalShown && this.tip) handlers.showTip?.();
      else handlers.showMe();
    });
    const top = document.createElement("div");
    top.className = "goals-top";
    top.append(head, this.showBtn);
    this.body.className = "goals-body";
    const tabs = document.createElement("div");
    tabs.className = "goals-tabs";
    tabs.setAttribute("role", "tablist");
    this.tabGoals.textContent = tr("Goals");
    this.newsBadge.className = "goals-tab-badge";
    this.newsBadge.hidden = true;
    this.tabNews.append(tr("News"), this.newsBadge);
    this.tabStickers.textContent = tr("Stickers");
    this.tabStickers.hidden = true;
    // (🥇 alone on a narrow phone: style.css hides the word.)
    this.tabAch.innerHTML = `<span aria-hidden="true">🥇</span><span class="tab-word"> ${tr("Achievements")}</span>`;
    this.tabAch.setAttribute("aria-label", tr("Achievements"));
    this.tabAch.title = tr("Achievements");
    this.tabAch.hidden = true;
    for (const [b, which] of [
      [this.tabGoals, "goals"],
      [this.tabNews, "news"],
      [this.tabStickers, "stickers"],
      [this.tabAch, "achievements"],
    ] as const) {
      b.className = "goals-tab";
      b.setAttribute("role", "tab");
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setTab(which);
      });
    }
    const close = document.createElement("button");
    close.className = "goals-close";
    close.textContent = "✕";
    close.title = tr("Close");
    close.setAttribute("aria-label", tr("Close"));
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setOpen(false);
    });
    tabs.append(this.tabGoals, this.tabNews, this.tabStickers, this.tabAch, close);
    this.pane.className = "goals-pane";
    this.newsPane.className = "news-pane";
    this.newsPane.hidden = true;
    this.stickersPane.className = "stickers-pane";
    this.stickersPane.hidden = true;
    this.stickersPane.addEventListener("click", (e) => {
      const tile = (e.target as HTMLElement).closest<HTMLElement>(".sticker");
      if (!tile) return;
      e.stopPropagation();
      this.picked = this.picked === tile.dataset.id ? null : tile.dataset.id!;
      this.drawStickers(true);
    });
    this.achPane.className = "ach-pane";
    this.achPane.hidden = true;
    this.achPane.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      const city = t.closest<HTMLElement>(".ach-city");
      if (city) {
        e.stopPropagation();
        if (window.matchMedia(SHEET).matches) this.setOpen(false);
        handlers.showGrandIn?.(city.dataset.id!, Number(city.dataset.town));
        return;
      }
      const show = t.closest<HTMLElement>(".ach-show");
      if (show) {
        e.stopPropagation();
        if (window.matchMedia(SHEET).matches) this.setOpen(false);
        handlers.showGrand?.(show.dataset.id!);
        return;
      }
      const wonder = t.closest<HTMLElement>(".wonder-row");
      if (wonder) {
        e.stopPropagation();
        if (window.matchMedia(SHEET).matches) this.setOpen(false);
        handlers.showWonder?.(wonder.dataset.id!);
        return;
      }
      const row = t.closest<HTMLElement>(".ach-row");
      if (!row) return;
      e.stopPropagation();
      this.achPicked = this.achPicked === row.dataset.id ? null : row.dataset.id!;
      this.drawAchievements();
    });
    this.handlers = handlers;
    this.body.append(tabs, this.pane, this.newsPane, this.stickersPane, this.achPane);
    this.root.append(top, this.body);
    this.setTab("goals");
    // A new entry put in at the top mid-tap would move the row away from the finger: it waits for the press to end
    // (until just after the click it makes).
    this.newsPane.addEventListener("pointerdown", () => (this.pressed = true));
    const release = () => {
      if (!this.pressed) return;
      this.pressed = false;
      window.setTimeout(() => this.syncNews(), 0);
    };
    window.addEventListener("pointerup", release, { capture: true });
    window.addEventListener("pointercancel", release, { capture: true });
    this.newsPane.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>(".news-item");
      const entry = row ? this.rowEntry.get(row) : undefined;
      if (!entry?.place) return;
      // Folded up on a phone, so the sheet doesn't cover where the camera goes.
      if (window.matchMedia(SHEET).matches) this.setOpen(false);
      handlers.fly(entry.place);
    });
    this.body.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      // All goals done: on to the stickers (New game stays in the ☰ menu: the card doesn't push starting over).
      if (t.closest(".goals-stickers")) {
        e.stopPropagation();
        this.setTab("stickers");
      }
      if (t.closest(".tip-show")) {
        e.stopPropagation();
        this.setOpen(false);
        handlers.showTip?.();
      }
      const more = t.closest<HTMLElement>(".tip-more");
      if (more) {
        e.stopPropagation();
        handlers.learnMore?.(more.dataset.more as ExplainerId);
      }
      const gone = t.closest<HTMLElement>(".tip-done");
      if (gone) {
        e.stopPropagation();
        const id = gone.closest<HTMLElement>("[data-feature-tip]")?.dataset.featureTip;
        if (id) handlers.tipDone?.(id);
      }
      if (t.closest(".goals-show")) {
        e.stopPropagation();
        // Folded up, so the panel doesn't cover what it shows.
        this.setOpen(false);
        handlers.showMe();
      }
    });
    // A phone's sheet closes on a tap outside it (the map, or a drag of the camera, starts with a press).
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.root.classList.contains("collapsed") && window.matchMedia(SHEET).matches && !this.root.contains(e.target as Node)) this.setOpen(false);
      },
      { capture: true },
    );
    parent.appendChild(this.root);
  }

  /** Unfold or fold the card; the News tab counts as read while it's showing. */
  private setOpen(open: boolean): void {
    this.root.classList.toggle("collapsed", !open);
    this.head.setAttribute("aria-expanded", String(open));
    this.syncNews();
    this.syncStickers();
    this.fitShow();
  }

  /**
   * Folded, "Show me" has its word beside its ⌖ where the goal's title still fits beside it (QA: unlabelled), and is
   * the round ⌖ alone where the word would cut the title short (a long one on a narrow phone). Measured when the title
   * or the room changes, not per frame.
   */
  private fitShow(): void {
    this.root.classList.remove("show-tight", "title-small");
    if (!this.root.classList.contains("collapsed") || this.now.clientWidth === 0) return;
    // (Across, or down: on a phone the title is one line, cut with … past it.)
    const cut = () => this.now.scrollWidth > this.now.clientWidth + 1 || this.now.scrollHeight > this.now.clientHeight + 1;
    if (cut()) this.root.classList.add("show-tight");
    // (Cut even then, "Bring planks to the workshop" at 390 px (QA): the title a little smaller.)
    if (cut()) this.root.classList.add("title-small");
  }

  private setTab(tab: Tab): void {
    this.tab = tab;
    this.pane.hidden = tab !== "goals";
    this.newsPane.hidden = tab !== "news";
    this.stickersPane.hidden = tab !== "stickers";
    this.achPane.hidden = tab !== "achievements";
    for (const [b, which] of [
      [this.tabGoals, "goals"],
      [this.tabNews, "news"],
      [this.tabStickers, "stickers"],
      [this.tabAch, "achievements"],
    ] as const) {
      b.classList.toggle("on", tab === which);
      b.setAttribute("aria-selected", String(tab === which));
    }
    this.syncNews();
    this.syncStickers();
  }

  private readonly handlers: GoalsPanelHandlers;

  /** Open the Journal on its Stickers tab (a sticker's toast was tapped), on one sticker's ticket if given. */
  openStickers(id?: string): void {
    if (!this.stickers.open || this.root.hidden) return;
    if (id) this.picked = id;
    this.setTab("stickers");
    this.setOpen(true);
  }

  /** Open the Journal on its Achievements tab, on one achievement's stages if given. */
  openAchievements(id?: string): void {
    if (!this.ach || this.root.hidden) return;
    if (id) this.achPicked = id;
    this.setTab("achievements");
    this.drawAchievements();
    this.setOpen(true);
  }

  private wonders: readonly WonderRowView[] = [];
  private wondersKey = "";

  /** The wonders, at the top of the Achievements tab. Cheap when unchanged: called with every goals check. */
  setWonders(views: readonly WonderRowView[]): void {
    const key = views.map((v) => `${v.id}:${v.done}:${v.line}`).join("|");
    if (key === this.wondersKey) return;
    this.wondersKey = key;
    this.wonders = views;
    this.drawAchievements();
  }

  /** The grand projects as achievements (null: no tab yet). Cheap when unchanged: called with every goals check. */
  setAchievements(views: readonly AchievementView[] | null): void {
    const key = views ? views.map((v) => `${v.id}:${v.done}:${v.line}:${v.cities.map((c) => `${c.townId}${c.level}${c.note}`).join(",")}`).join("|") : "";
    if (key === this.achKey) return;
    this.achKey = key;
    this.ach = views;
    this.tabAch.hidden = !views;
    if (!views && this.tab === "achievements") this.setTab("goals");
    this.drawAchievements();
  }

  /** The tab: a count, then a row for each achievement (its stage pips, reward and what's next); a tapped one's stages. */
  private drawAchievements(): void {
    const views = this.ach;
    if (!views) {
      this.achPane.replaceChildren();
      return;
    }
    const earned = views.filter((v) => v.earned).length;
    const rows = views.map((v) => {
      const g = grandOf(v.id)!;
      const open = this.achPicked === v.id;
      const stages = open
        ? `<ol class="ach-stages">${g.stages
            .map((st, i) => {
              const goods = kindsOf(st.goods)
                .map((k) => `<span title="${escapeHtml(goodsName(k as CargoKind))}">${st.goods[k]} ${GOODS_ICON[k as CargoKind]}</span>`)
                .join(" ") + (st.riders ? ` <span>🧑 ${ridersWords(st.riders)}</span>` : "");
              const cls = i < v.done ? "done" : i === v.done && v.town ? "now" : "";
              return `<li class="${cls}"><b>${i < v.done ? "✓ " : ""}${escapeHtml(say(st.name as Msg))}</b> <span class="ach-goods">${goods}</span></li>`;
            })
            .join("")}</ol>${v.town ? `<button class="chip text ach-show" data-id="${v.id}">${tr("Show me the site")}</button>` : cityList(v)}`
        : "";
      return `<div class="ach-item${v.earned ? " got" : ""}${open ? " open" : ""}"><button class="ach-row" data-id="${v.id}" aria-expanded="${open}"><span class="ach-icon" aria-hidden="true">${v.icon}</span><span class="ach-main"><b class="ach-name">${escapeHtml(v.name)}${v.earned ? ` <span class="ach-earned">✓ ${tr("Earned")}</span>` : ""}</b><span class="ach-pips" title="${tr("{n} of {total} stages", { n: v.done, total: v.of })}">${achievementPips(v.done, v.of, !!v.town)}</span><span class="ach-reward">🎁 ${escapeHtml(v.reward)}</span><span class="ach-line">${escapeHtml(v.line)}</span></span></button>${stages}</div>`;
    });
    const wonders = this.wonders.length
      ? `<p class="stickers-count">⛰️ ${tr("Wonders")}</p>${this.wonders
          .map((v) => `<div class="ach-item${v.built ? " got" : ""}"><button class="ach-row wonder-row" data-id="${v.id}"><span class="ach-icon" aria-hidden="true">${v.icon}</span><span class="ach-main"><b class="ach-name">${escapeHtml(v.name)}${v.built ? ` <span class="ach-earned">✓ ${tr("Built")}</span>` : ""}</b><span class="ach-pips" title="${tr("{n} of {total} stages", { n: v.done, total: v.of })}">${achievementPips(v.done, v.of, false)}</span><span class="ach-line">${escapeHtml(v.line)}</span></span></button></div>`)
          .join("")}`
      : "";
    this.achPane.innerHTML = `${wonders}<p class="stickers-count">🥇 ${tr("{n} / {total} grand projects", { n: earned, total: views.length })}</p><p class="sticker-ticket hint">${tr("Big builds in a City ★: trains bring each stage's goods. Finish one for a reward that lasts.")}</p>${rows.join("")}`;
  }

  /** The stickers earned and seen, and whether the tab shows yet (cheap when unchanged: called with every goals check). */
  setStickers(shown: StickersShown): void {
    const key = `${shown.open}|${shown.pays ?? 0}|${shown.earned.join(",")}|${shown.unseen.join(",")}`;
    if (key === this.stickersKey) return;
    this.stickersKey = key;
    this.stickers = shown;
    this.tabStickers.hidden = !shown.open;
    if (!shown.open && this.tab === "stickers") this.setTab("goals");
    this.dot.hidden = shown.unseen.length === 0;
    this.dot.title = shown.open ? tr("A new sticker! See it in the Stickers tab") : tr("A sticker earned! Finish the goals to see your stickers.");
    this.tabStickers.classList.toggle("fresh", shown.open && shown.unseen.length > 0);
    this.drawStickers(false);
    this.syncStickers();
  }

  /** The tab looked at: its new stickers are seen (the dot goes once the next check says so). */
  private syncStickers(): void {
    const showing = !this.root.hidden && !this.root.classList.contains("collapsed") && this.tab === "stickers";
    if (showing && this.stickers.unseen.length > 0) this.handlers.stickersSeen();
  }

  /** The tab: a count, then a grid of tiles under each theme's heading; a tapped tile's ticket under the grid. */
  private drawStickers(force: boolean): void {
    if (!this.stickers.open && !force) {
      this.stickersPane.replaceChildren();
      return;
    }
    const earned = new Set(this.stickers.earned);
    const unseen = new Set(this.stickers.unseen);
    const tile = (s: Sticker) => {
      const got = earned.has(s.id);
      const name = s.hidden && !got ? "???" : s.title;
      const cls = `sticker${got ? " got" : ""}${unseen.has(s.id) ? " new" : ""}${this.picked === s.id ? " picked" : ""}`;
      return `<button class="${cls}" data-id="${s.id}" title="${escapeHtml(`${name}: ${stickerTicket(s, got)}`)}" aria-label="${escapeHtml(name)}"><span class="sticker-icon">${s.hidden && !got ? "❔" : s.icon}</span><span class="sticker-name">${escapeHtml(name)}</span></button>`;
    };
    const groups = THEMES.flatMap(([theme, label]) => {
      const of = STICKERS.filter((s) => s.theme === theme);
      return of.length === 0 ? [] : [`<h4 class="stickers-theme">${say(label)}</h4><div class="stickers-grid">${of.map(tile).join("")}</div>`];
    });
    const picked = STICKERS.find((s) => s.id === this.picked);
    const ticket = picked
      ? `<p class="sticker-ticket"><b>${escapeHtml(picked.hidden && !earned.has(picked.id) ? "???" : picked.title)}</b> ${escapeHtml(stickerTicket(picked, earned.has(picked.id)))}</p>`
      : `<p class="sticker-ticket hint">${tr("Tap a sticker to see how to earn it.")}</p>`;
    const each = this.stickers.pays ?? 0;
    const pays = each > 0 ? `<p class="sticker-ticket hint museum-pays">${tr("🦕 Your museum pays {each} coins a month for each: {total} a month now.", { each, total: each * earned.size })}</p>` : "";
    this.stickersPane.innerHTML = `<p class="stickers-count">🌟 ${tr("{n} / {total} stickers", { n: earned.size, total: STICKERS.length })}</p>${pays + ticket}${groups.join("")}`;
  }

  /** The journal changed: the badge, and the list if it's showing. */
  newsChanged(): void {
    this.syncNews();
  }

  /** Badge and list (each entry dated as it happened: nothing on a timer). */
  private syncNews(): void {
    const showing = !this.root.hidden && !this.root.classList.contains("collapsed") && this.tab === "news";
    if (showing) {
      this.journal.markRead();
      this.updateNews();
    }
    const n = this.journal.unread;
    this.bell.hidden = n === 0;
    this.bell.textContent = `🔔${n}`;
    this.newsBadge.hidden = n === 0;
    this.newsBadge.textContent = String(n);
  }

  private row(e: JournalEntry): HTMLElement {
    const el = document.createElement(e.place ? "button" : "div");
    this.fillRow(el, e);
    return el;
  }

  private fillRow(el: HTMLElement, e: JournalEntry): void {
    el.className = `news-item${e.kind === "milestone" ? " milestone" : ""}${e.place ? " go" : ""}`;
    // One mark per row: a star for a milestone, unless its text has its own (a goal's "✓", maybe joined onto a growth).
    const star = e.kind === "milestone" && !e.text.includes("✓") ? `<i>★</i> ` : "";
    el.innerHTML = `<span class="news-text">${star}${escapeHtml(e.text)}</span><span class="news-time">${when(e)}</span>${e.place ? `<span class="news-go" aria-hidden="true">›</span>` : ""}`;
    this.rowEntry.set(el, e);
  }

  /**
   * Bring the list up to date without redrawing it (rows shift under a finger): a new entry is put in at the top, a
   * merged one moves up to the top, and the first showing draws everything.
   */
  private updateNews(): void {
    if (this.pressed && this.drawnSeq !== 0) return;
    const entries = this.journal.entries;
    const pane = this.newsPane;
    if (entries.length === 0) {
      pane.innerHTML = `<p class="news-empty">${tr("Nothing yet. Towns growing, things learned and new places show up here.")}</p>`;
      this.drawnSeq = 0;
      return;
    }
    if (this.drawnSeq === 0 || pane.firstElementChild?.classList.contains("news-empty")) {
      pane.replaceChildren(...entries.map((e) => this.row(e)));
      this.drawnSeq = entries[0].seq;
      return;
    }
    const have = new Map<JournalEntry, HTMLElement>();
    for (const el of Array.from(pane.children) as HTMLElement[]) {
      const e = this.rowEntry.get(el);
      if (e) have.set(e, el);
    }
    // Entries newer than what's drawn are a prefix of the list (each add or merge takes the next seq).
    const fresh: JournalEntry[] = [];
    for (const e of entries) {
      if (e.seq <= this.drawnSeq) break;
      fresh.push(e);
    }
    // New and merged entries go to the top, newest first (a merged one moves up from where it was).
    const top: HTMLElement[] = [];
    for (const e of fresh) {
      const el = have.get(e);
      if (el) this.fillRow(el, e);
      top.push(el ?? this.row(e));
    }
    if (top.length > 0) pane.prepend(...top);
    // Entries that fell off the end of the journal.
    const keep = new Set<JournalEntry>(entries);
    for (const [e, el] of have) if (!keep.has(e)) el.remove();
    // A row for every entry and no more: should the list ever disagree (QA once saw an entry's row twice, not
    // reproduced), it's drawn again whole rather than left wrong.
    if (pane.children.length !== entries.length) pane.replaceChildren(...entries.map((e) => this.row(e)));
    this.drawnSeq = entries[0].seq;
  }

  /** A goal was just done: pop the count. */
  celebrate(): void {
    this.root.classList.remove("ticked");
    void this.root.offsetWidth; // restart the animation
    this.root.classList.add("ticked");
  }

  /** Forget what's shown (a new game starts over without the arrival flourish). */
  reset(): void {
    this.shownKey = "";
    this.drawnSeq = 0;
    this.newsPane.replaceChildren();
    this.picked = null;
    this.setStickers({ earned: [], unseen: [], open: false });
    this.syncNews();
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    // Leaving Game mode: fold the sheet up, and stop the news timer.
    if (!visible) {
      this.root.classList.add("collapsed");
      this.head.setAttribute("aria-expanded", "false");
    }
    this.syncNews();
  }

  /** The tip to show under the goals (null: none). Drawn with the next `show`; cheap when unchanged. */
  setTip(tip: TipShown | null, loud = false): void {
    this.tip = tip;
    this.tipLoud = loud && !!tip?.situation;
  }

  /**
   * Show the current goal (null when all are done) and its progress. `total`: the goals open or done; `lockedCount` more
   * wait for blueprints (`locked` says which to learn).
   */
  show(done: number, current: Goal | null, progress: GoalProgress | null, next: Goal | null, total = GOALS.length, locked: string | null = null, lockedCount = 0): void {
    const key = `${done}|${total}|${lockedCount}|${current?.id}|${progress?.count}|${progress?.hint}|${next?.id}|${locked}|${this.stickers.open}|${this.stickers.earned.length}|${this.tip?.id}|${this.tip?.title}|${this.tip?.text}|${this.tipLoud}`;
    if (key === this.shownKey) return;
    const fresh = this.shownKey !== "" && !this.shownKey.startsWith(`${done}|`);
    this.shownKey = key;
    this.count.textContent = goalsCountText(done, total, lockedCount);
    // (Every goal done, or one waiting for blueprints: a tip, folded, says itself on the chip, with its Show me.)
    const tipChip = !current && this.tip ? `💡 ${this.tip.situation?.short ?? this.tip.title}` : null;
    // (A situation tip says itself on the chip only while its toast is up; then a 💡 beside the bell.)
    const loud = this.tipLoud && this.tip?.situation ? `💡 ${this.tip.situation.short}` : null;
    this.tipBadge.hidden = !(this.tip?.situation && current && !loud);
    // (While the chip says the tip, its Show me is the tip's.)
    this.goalShown = !!current && !loud;
    this.now.textContent = loud ?? current?.title ?? tipChip ?? locked ?? (this.stickers.open ? `${tr("Goals")} ✓ · 🌟 ${this.stickers.earned.length} / ${STICKERS.length}` : tr("All done!"));
    this.showBtn.hidden = !current && !this.tip;
    const target = this.goalShown ? (progress?.target ?? 0) : 0;
    this.track.hidden = target <= 0;
    if (target > 0) {
      const count = progress?.count ?? 0;
      this.trackFill.style.width = `${Math.min(100, Math.round((100 * count) / target))}%`;
      this.track.setAttribute("aria-label", tr("{n} of {target} {unit}", { n: count, target, unit: progress?.unit ?? "" }).trim());
    }
    this.showBtn.title = this.goalShown || !this.tip ? tr("Show me where to do this goal") : tr("Show me where to use {title}", { title: this.tip.title });
    this.showBtn.setAttribute("aria-label", this.showBtn.title);
    this.fitShow();
    const tipRow = this.tip ? tipRowHtml(this.tip) : "";
    // A goal still to come waits for blueprints: said in a line of its own ("Research Signals to unlock a goal").
    const lockedRow = locked ? `<div class="goal upcoming locked"><span class="goal-box">🔒</span><span>${locked}</span></div>` : "";
    if (!current && locked) {
      this.pane.innerHTML = tipRow + lockedRow;
      return;
    }
    if (!current) {
      this.pane.innerHTML = `
        <div class="goal current all-done"><span class="goal-tick">✓</span><div><b>${tr("All goals done!")}</b><p>${this.stickers.open ? tr("Keep building, and collect stickers.") : tr("Keep building.")}</p></div></div>
        ${this.stickers.open ? `<button class="chip text primary goals-stickers">${tr("See stickers")}</button>` : ""}${tipRow}`;
      return;
    }
    const counted = progress?.target ? `<span class="goal-progress">${progress.count} / ${progress.target} ${progress.unit ?? ""}</span>` : "";
    this.pane.innerHTML = `
      <div class="goal current${fresh ? " arrive" : ""}"><span class="goal-box"></span><div><b>${current.title}</b>${counted}<p>${progress?.hint ?? current.hint}</p><button class="chip text goals-show" title="${tr("Show me where to do this goal")}">${tr("Show me")}</button></div></div>
      ${next ? `<div class="goal upcoming"><span class="goal-box"></span><span>${next.title}</span></div>` : lockedRow}${tipRow}`;
  }
}

import { dateOf } from "../game/calendar";
import type { Game } from "../game/game";
import type { Interaction } from "../game/interaction";
import type { Progress } from "../game/progress";
import { findSecret, foundText, haltName, hiddenCard, nextTier, secretsReached, TOURIST_COUNT, TOURIST_TIERS } from "../game/secrets";
import { EXPLORING } from "../game/stickers";
import type { SecretSite } from "../landscape";
import type { Hud } from "./hud";
import { SecretCard, type SecretCardView } from "./secret-card";
import { GOODS_ICON } from "../economy/cargo";
import { kindsOf } from "../economy/goods";
import { advanceWonder, nextStage, orderFilled, payOrder, refreshOrder, ridersSince, stagesDone, startStage, SUMMIT_FARE, TREATS_BONUS, TREATS_FARE, wonderAt, wonderOfTap, wonderOpen, type Wonder } from "../game/wonders";
import { MONTH_S } from "../game/calendar";
import { WonderCard, type WonderCardView } from "./wonder-card";
import { type Msg, num, say, tr } from "../i18n";

/** What the secrets need from the game around them (main.ts). */
export interface SecretsContext {
  game: Game;
  hud: Hud;
  interaction: Interaction;
  progress: () => Progress;
  /** A secret was found: saved, and heard (a chime). */
  found: (site: SecretSite) => void;
  /** A wonder's stage was started (its coins paid), or one was done (`last`: its last, the wonder built): saved, heard. */
  wonderChanged: (site: SecretSite, done: { stage: number; last: boolean } | null) => void;
  /** A wonder's site found as it opened (its halt laid, not by the player's track change): the layout's change done. */
  layoutChanged: () => void;
  /** A built wonder's month's order of treats filled: its bonus coins (`TREATS_BONUS`) to pay, saved, heard. */
  treatsPaid: (site: SecretSite, coins: number) => void;
}

export interface SecretControls {
  /** The track changed: any hidden site it now reaches is found (its halt laid). Returns those found. */
  trackChanged(): SecretSite[];
  /** Once a second: midsummer at the stones comes or goes; an open card's numbers follow. */
  tick(): void;
  /** Open a secret's card (by its id). */
  open(id: number): void;
  /** The secret whose card is open (−1: none). */
  readonly openId: number;
}

/** June, by the railway's calendar: the standing stones' midsummer. */
const MIDSUMMER = 5;

/**
 * Game mode's secrets (src/game/secrets.ts) wired to the game: found as the track reaches them (a toast, their halt laid,
 * drawn restored), their cards (a tap on one in the mist, or on a found one's site or halt), and midsummer.
 */
export function attachSecrets(ctx: SecretsContext): SecretControls {
  const { game, hud, interaction } = ctx;
  const card = new SecretCard({ close: () => hud.hideCards() });
  hud.addCard(card.el);

  const site = (id: number) => game.landscape.secrets?.[id];
  const wonderCard = new WonderCard({
    close: () => hud.hideCards(),
    start: (id) => {
      const s = site(id);
      if (!s) return;
      const why = startStage(s, ctx.progress());
      if (why) hud.toast(why);
      else ctx.wonderChanged(s, null);
      wonderCard.show(wonderView(s, wonderAt(s)!));
    },
  });
  hud.addCard(wonderCard.el);

  /** Is a wonder open (its town level and rows), so its site can be reached? */
  const isOpen = (w: Wonder) => wonderOpen(w, ctx.progress().bestLevel, ctx.progress().learned).open;

  /** What's had of what's wanted, in a line: "🪨 12/24 · 🪵 20/20 · 🧑 30/80". */
  function goodsLine(goods: Partial<Record<string, number>>, riders: number | undefined, got: Partial<Record<string, number>> | null, ridden: number): string {
    const parts = kindsOf(goods as never).map((k) => `${GOODS_ICON[k]} ${got ? `${Math.min(got[k] ?? 0, goods[k] ?? 0)}/` : ""}${goods[k]}`);
    if (riders) parts.push(`🧑 ${got ? `${Math.min(ridden, riders)}/` : ""}${riders}`);
    return parts.join(" · ");
  }

  /** A wonder's card: on the map's land (`s`), or still on land for sale (null, tapped by `wonderTapId` as `id`). */
  function wonderView(s: SecretSite | null, w: Wonder, id = s?.id ?? -1): WonderCardView {
    const o = wonderOpen(w, ctx.progress().bestLevel, ctx.progress().learned);
    if (!s) {
      const stages = w.stages.map((st) => ({ name: say(st.name), state: "later" as const, goods: goodsLine(st.goods, st.riders, null, 0) }));
      const note = o.open ? tr("Open! Its peak is on land for sale: add that land, then lay track up to its halt.") : tr("Opens when all of these are done. Its peak is on land for sale.");
      return { id, icon: w.icon, title: say(w.title), blurb: say(w.blurb), state: o.open ? "open" : "closed", needs: o.needs, stages, start: null, note };
    }
    const done = stagesDone(s);
    const state = !o.open && !s.found ? "closed" : !s.found ? "open" : done >= w.stages.length ? "done" : "building";
    const stages = w.stages.map((st, i) => ({
      name: say(st.name),
      state: (i < done ? "done" : i === done && s.under ? "now" : "later") as "done" | "now" | "later",
      goods: i < done ? "✓" : goodsLine(st.goods, st.riders, i === done && s.under ? (s.got ?? {}) : null, ridersSince(s)),
    }));
    const next = nextStage(s);
    const coins = ctx.progress().coins;
    const start = state === "building" && next ? { name: say(next.name), coins: next.coins, why: coins < next.coins ? tr("🪙 {coins} short", { coins: num(next.coins - coins) }) : "" } : null;
    const note =
      state === "closed" ? tr("Opens when all of these are done.")
      : state === "open" ? tr("Open! Lay track up to its halt on the peak: ramps, the rack or a tunnel.")
      : state === "done" ? `${tr("Built! {trips} tourist trips here, 🪙 {coins} in fares.", { trips: num(s.trips ?? 0), coins: num(Math.round(s.fares ?? 0)) })} ${orderLine(s)}`
      : s.under
        ? (w.stages[done].riders
            ? tr("Put the halt on a line from a town (tap it while making the line): riders count as they get off. Bring its goods there by train.")
            : tr("Bring its goods to the halt by train: put the halt on a line (tap it while making the line) with the goods' place."))
      : tr("Next: {stage}. Start it when you're ready.", { stage: next ? say(next.name) : "" });
    return { id: s.id, icon: w.icon, title: say(w.title), blurb: say(w.blurb), state, needs: o.needs, stages, start, note };
  }

  /** A built wonder's month's order, in a line: what it wants, how many in, what filling it gives. */
  function orderLine(s: SecretSite): string {
    const o = s.order;
    if (!o) return tr("Tourists pay {times}× the fare.", { times: SUMMIT_FARE });
    const icon = GOODS_ICON[o.kind as keyof typeof GOODS_ICON] ?? "";
    return orderFilled(s)
      ? tr("This month's {goods} are in: tourists pay {times}× the fare till the month's end.", { goods: icon, times: TREATS_FARE })
      : tr("The hotel wants {goods} {got}/{want} this month: bring them by train for 🪙 {coins} and {times}× fares ({now}× till then).", { goods: icon, got: o.got, want: o.want, coins: TREATS_BONUS, times: TREATS_FARE, now: SUMMIT_FARE });
  }

  function viewOf(s: SecretSite): SecretCardView {
    if (!s.found) return { id: s.id, found: false, ...hiddenCard(s) };
    const p = ctx.progress();
    const all = p.counts.get(TOURIST_COUNT) ?? 0;
    const reached = TOURIST_TIERS.filter((t) => all >= t).length;
    const next = nextTier(all);
    const year = dateOf(game.simSeconds).year;
    const towns = Object.entries(s.from ?? {})
      .map(([id, trips]) => ({ name: game.landscape.towns.find((t) => t.id === Number(id))?.name ?? tr("A town"), trips }))
      .sort((a, b) => b.trips - a.trips);
    return {
      id: s.id,
      found: true,
      title: haltName(s),
      trips: s.trips ?? 0,
      thisYear: s.year && s.year[0] === year ? s.year[1] : 0,
      fares: s.fares ?? 0,
      tier: reached > 0 ? say(EXPLORING[reached - 1].title as Msg) : "",
      all,
      next: next === null ? null : { at: next, name: say(EXPLORING[TOURIST_TIERS.indexOf(next as (typeof TOURIST_TIERS)[number])].title as Msg) },
      towns,
      note: s.kind === "stones" && game.midsummer ? tr("🔥 Midsummer: garlands on the stones, a bonfire lit") : "",
    };
  }

  function open(id: number): void {
    // (A wonder on land for sale: `wonderTapId`.)
    const far = wonderOfTap(id);
    if (far) {
      hud.hideCards();
      interaction.clearSelection();
      wonderCard.show(wonderView(null, far, id));
      return;
    }
    const s = site(id);
    if (!s) return;
    hud.hideCards();
    interaction.clearSelection();
    const w = wonderAt(s);
    if (w) wonderCard.show(wonderView(s, w));
    else card.show(viewOf(s));
  }
  /** Wonders open now, by site id: looked at once a second, so a site the track already reaches is found as it opens. */
  const opened = new Set<number>();
  interaction.onSecretTap = open;

  return {
    trackChanged() {
      // (A wonder's site is found only once it's open: game/wonders.ts.)
      const found = secretsReached(game.world).filter((s) => {
        const w = wonderAt(s);
        return !w || isOpen(w);
      });
      for (const s of found) {
        findSecret(game.world, s);
        hud.toast(foundText(s), true, 5200, () => open(s.id));
        ctx.found(s);
      }
      if (found.length > 0) game.syncSecrets();
      return found;
    },
    tick() {
      const midsummer = dateOf(game.simSeconds).month === MIDSUMMER;
      if (midsummer !== game.midsummer) {
        game.midsummer = midsummer;
        game.syncSecrets();
      }
      const id = card.openId;
      const s = id === -1 ? undefined : site(id);
      if (s) card.show(viewOf(s));
      // Wonders: one opening (its site found if the track already reaches it), a stage done.
      let reach = false;
      for (const w of game.landscape.secrets ?? []) {
        const wonder = wonderAt(w);
        if (!wonder) continue;
        if (!w.found && !opened.has(w.id) && isOpen(wonder)) {
          opened.add(w.id);
          reach = true;
        }
        // Built: its month's order of treats (game/wonders.ts), put up as the month turns; filled, its bonus.
        if (refreshOrder(w, Math.floor(game.simSeconds / MONTH_S))) game.economy.acceptsChanged();
        const bonus = payOrder(w);
        if (bonus > 0) {
          hud.toast(`${wonder.icon} ${tr("The {wonder}'s treats are in: 🪙 {coins}, and tourists pay {times}× the fare this month", { wonder: say(wonder.name), coins: bonus, times: TREATS_FARE })}`, true, 5200, () => open(w.id));
          ctx.treatsPaid(w, bonus);
        }
        const stage = advanceWonder(w);
        if (stage >= 0) {
          const last = stage === wonder.stages.length - 1;
          game.syncSecrets();
          hud.toast(`${wonder.icon} ${last ? say(wonder.day) : tr("{stage} built! The {wonder}'s next stage can start.", { stage: say(wonder.stages[stage].name), wonder: say(wonder.name) })}`, true, 5200, () => open(w.id));
          ctx.wonderChanged(w, { stage, last });
        }
      }
      // (Found here, not by a change of the track: the track's own work after a change done now, its halt a stop.)
      if (reach && this.trackChanged().length > 0) ctx.layoutChanged();
      const wid = wonderCard.openId;
      const far = wonderOfTap(wid);
      const ws = wid === -1 || far ? undefined : site(wid);
      if (far) wonderCard.show(wonderView(null, far, wid));
      else if (ws && wonderAt(ws)) wonderCard.show(wonderView(ws, wonderAt(ws)!));
    },
    open,
    get openId() {
      return card.openId !== -1 ? card.openId : wonderCard.openId;
    },
  };
}

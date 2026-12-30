// The free plan's prices for one developer's own tickers, kept so they are asked for as seldom as
// possible and never past the plan's limits. One call a ticker brings both its quote and its history.
import { nextDue } from "../src/handler.mjs";
import { historyOf, quoteOf } from "../src/sources.mjs";

/** The free plan: 8 credits a minute, 800 a day. Counted over any minute and any 24 hours, so no clock's midnight matters. */
export const LIMITS = [{ seconds: 61, credits: 8 }, { seconds: 86_460, credits: 800 }];
const HELD_BACK = 90; // after the vendor refuses or can't be reached
const TRY_AGAIN = 86_400; // a ticker the vendor doesn't have

/** Minutes between looks in market hours, so that a day of them fits the daily limit. */
export const quoteMinutes = (tickers) => Math.max(15, Math.ceil((tickers * 395) / Math.max(100, 800 - 3 * tickers)));

/** When a price fetched at `at` is due again. Kept, because finding the next market day is slow. */
const looks = new Map();
function nextLook(at, minutes) {
  const key = `${at}/${minutes}`;
  if (!looks.has(key)) {
    if (looks.size > 1000) looks.clear();
    looks.set(key, Math.min(nextDue("quotes", at, minutes), nextDue("history", at)));
  }
  return looks.get(key);
}

/**
 * `vendor.closes(list)` → { TICKER: closes, oldest first }, without the ones it doesn't have.
 * `load()` → what `save` was last given, or null. `now` in Unix seconds.
 */
export function keptPrices({ vendor, load = () => null, save = () => {}, now = () => Math.floor(Date.now() / 1000), log = console.log }) {
  const state = { spent: [], kept: {}, ...load() };
  let followed = Object.keys(state.kept);
  let heldUntil = 0;
  let asking = null;

  const left = (t) => Math.min(...LIMITS.map((l) => l.credits - state.spent.filter((s) => s.at > t - l.seconds).reduce((n, s) => n + s.credits, 0)));
  const due = (ticker, t) => {
    const k = state.kept[ticker];
    if (!k) return true;
    if (!k.closes) return t >= k.at + TRY_AGAIN;
    return t >= nextLook(k.at, quoteMinutes(followed.length));
  };

  async function ask() {
    const t = now();
    if (t < heldUntil) return;
    const list = followed.filter((s) => due(s, t))
      .sort((a, b) => (state.kept[a]?.at ?? 0) - (state.kept[b]?.at ?? 0))
      .slice(0, Math.max(0, Math.min(8, left(t))));
    if (!list.length) return;
    // Counted and saved before asking, so a crash or a refusal can't lead to spending it twice.
    const longest = Math.max(...LIMITS.map((l) => l.seconds));
    state.spent = [...state.spent.filter((s) => s.at > t - longest), { at: t, credits: list.length }];
    save(state);
    try {
      const got = await vendor.closes(list);
      for (const s of list) {
        // One it had before and leaves out now keeps its last prices.
        state.kept[s] = { at: t, closes: got[s]?.length ? got[s] : state.kept[s]?.closes ?? null };
      }
      save(state);
      log(`${list.length} tickers updated, ${left(t)} more allowed now`);
    } catch (e) {
      heldUntil = t + HELD_BACK;
      log(`Prices not updated: ${e.message}${/\b401\b/.test(e.message) ? ". The saved key isn't accepted. Press Ctrl-C and run: npm run local:key" : ""}`);
    }
  }

  return {
    left: () => left(now()),
    /** Ask for what is due, as far as the limits allow. One at a time. */
    update: () => (asking ??= ask().finally(() => (asking = null))),
    /** From now on only these. */
    follow(tickers) {
      followed = [...new Set(tickers)];
      for (const s of Object.keys(state.kept)) if (!followed.includes(s)) delete state.kept[s];
      save(state);
    },
    /** All but the ones known to have no price, so waiting for one isn't taken for a failure. */
    symbols: async () => followed.filter((s) => state.kept[s]?.closes !== null),
    async fetch(kind, list) {
      const shape = kind === "quotes" ? quoteOf : (c) => historyOf(c, now() * 1000);
      return Object.fromEntries(list.flatMap((s) => {
        const item = state.kept[s]?.closes && shape(state.kept[s].closes);
        return item ? [[s, item]] : [];
      }));
    },
  };
}

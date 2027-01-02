// The timer's half of the service: once a minute it refills the kept copies, and nothing else ever
// asks a vendor. So the cost is the vendor's plan, however many customers there are.
//
//   - From 6 AM Eastern after each market day, every ticker's closes are fetched once, groups in use
//     first. That gives both the history and the latest price, so a first customer waits for nothing.
//   - In market hours the groups someone asked for in the last few days get new prices every 15
//     minutes, or as often as the plan's credits allow when more are in use.
//   - Those groups' company filings are read once an hour.
//
// Environment: CREDITS_PER_MINUTE (default 550, and never over nine tenths of the plan), GROUPS.
import { easternClock, easternDay, groupOf, groupsIn, keyOf, metric, MARKET, nextDue, sweepDay } from "./handler.mjs";
import { isoDay } from "./apps.mjs";
import { historyOf, quoteOf } from "./sources.mjs";

const DAY = 86400;
const WANTED_DAYS = 4; // over a weekend, and a holiday beside it
const SPLIT_YEARS = 5;
const SPLIT_PAGE = { rows: 500, credits: 40 };
const LAST_LOOK = 16 * 60 + 5; // the closing price, a few minutes after the close

/**
 * `store`: get(key), put(key, string), list(prefix) → keys. `vendor` and `news`: see sources.mjs.
 * `quickly()` → false once the run should start nothing more.
 */
export function createRefill({ store, vendor, news = null, env = process.env, now = () => Math.floor(Date.now() / 1000), log = console.log }) {
  const groups = groupsIn(env);
  const kept = async (key) => JSON.parse((await store.get(key)) ?? "null");
  let plan = { at: 0, credits: null };

  return async function refill(quickly = () => true) {
    const t = now();
    const clock = easternClock(t);
    if (!plan.credits || t - plan.at > 3600) plan = { at: t, credits: await vendor.licensed() };
    if (!plan.credits) return void log(metric("NotLicensed", "refill"));
    let left = Math.min(Number(env.CREDITS_PER_MINUTE) || 550, Math.floor(plan.credits * 0.9));
    const most = left;
    const afford = (credits) => credits <= left && quickly() && ((left -= credits), true);

    const stateKey = `g${groups}/state`;
    const state = { swept: {}, quoted: {}, read: {}, tried: {}, ...(await kept(stateKey)) };
    const sweep = sweepDay(t);

    let lists = await kept("lists");
    async function listTickers() {
      if (lists && lists.day >= sweep) return;
      if (!afford(3)) return;
      const got = await vendor.lists();
      // A short list would take tickers away from people who hold them.
      const size = (l) => l.trading.length + l.daily.length;
      if (!size(got) || (lists && size(got) < size(lists) * 0.8)) throw new Error("the list of tickers came back short");
      lists = { day: sweep, ...got };
      await store.put("lists", JSON.stringify(lists));
    }

    let splits = (await kept("splits")) ?? { through: null, from: null, page: 1, of: {} };
    async function listSplits() {
      while (splits.through !== sweep) {
        // The first time, years of them. After that the last two weeks, for any that came in late.
        const from = splits.from ?? isoDay(splits.through ? Date.parse(splits.through) / 1000 - 14 * DAY : t - SPLIT_YEARS * 365 * DAY);
        const to = splits.to ?? sweep;
        if (!afford(SPLIT_PAGE.credits)) return;
        const rows = await vendor.splits(from, to, splits.page);
        for (const { ticker, day, ratio } of rows) {
          if (!(ratio > 0) || !Number.isFinite(ratio) || ratio === 1) continue;
          const others = (splits.of[ticker] ?? []).filter((x) => x.day !== day);
          splits.of[ticker] = [...others, { day, ratio }].sort((a, b) => (a.day < b.day ? -1 : 1));
        }
        splits = rows.length >= SPLIT_PAGE.rows
          ? { ...splits, from, to, page: splits.page + 1 }
          : { through: to, from: null, page: 1, of: splits.of };
        await store.put("splits", JSON.stringify(splits));
      }
    }

    const of = { trading: new Map(), daily: new Map() };
    function sort() {
      for (const kind of ["trading", "daily"]) {
        for (const s of lists[kind]) {
          const n = groupOf(s, groups);
          if (!of[kind].has(n)) of[kind].set(n, []);
          of[kind].get(n).push(s);
        }
      }
    }
    const trading = (n) => of.trading.get(n) ?? [];
    const all = (n) => [...trading(n), ...(of.daily.get(n) ?? [])];

    /** A ticker the vendor skipped this time keeps its last answer. One it no longer lists goes. */
    async function keep(kind, n, items, next) {
      const before = (await kept(keyOf(groups, kind, n)))?.items ?? {};
      const now = Object.fromEntries(all(n).map((s) => [s, items[s] ?? before[s]]).filter(([, v]) => v));
      await store.put(keyOf(groups, kind, n), JSON.stringify({ next, items: now }));
    }

    const days = Array.from({ length: WANTED_DAYS }, (_, i) => isoDay(t - i * DAY));
    const marks = (await Promise.all(days.map((d) => store.list(`want/${d}/`)))).flat();
    const wanted = [...new Set(marks.map((k) => Number(k.split("/").at(-1))))].filter((n) => n < groups);

    /**
     * Each in turn, passing over any that costs more than is left. One that fails goes to the back of the line, so
     * it can't keep the others waiting; three in one run and the vendor is taken to be down.
     */
    async function each(kind, line, cost, one) {
      const tried = (n) => state.tried[`${kind}/${n}`] ?? 0;
      let failed = 0;
      for (const n of [...line].sort((a, b) => tried(a) - tried(b))) {
        if (!quickly()) return;
        if (!afford(cost(n))) continue;
        try {
          await one(n);
          delete state.tried[`${kind}/${n}`];
        } catch (e) {
          if (e?.busy) throw e;
          state.tried[`${kind}/${n}`] = t;
          if (++failed === 3) throw e;
          log(metric("SourceFailed", kind));
        }
      }
    }

    let period = 15;
    async function sweepCloses() {
      // Without the splits, shares on an older statement would be valued wrongly, so they come first.
      if (!splits.through) return;
      // A group's funds apart from the rest, so that a minute's credits are used up nearly to the end.
      const parts = [...wanted, ...Array(groups).keys()].flatMap((n) => [`${n} trading`, `${n} daily`]);
      const due = [...new Set(parts)].filter((p) => state.swept[p] !== sweep);
      const tickers = (p) => of[p.split(" ")[1]].get(Number(p.split(" ")[0])) ?? [];
      await each("history", due, (p) => tickers(p).length, async (p) => {
        const list = tickers(p), n = Number(p.split(" ")[0]);
        const closes = list.length ? await vendor.closes(list) : {};
        if (list.length && !Object.keys(closes).length) throw new Error("no closes came back");
        const history = {}, quotes = {};
        for (const [s, c] of Object.entries(closes)) {
          const h = historyOf(c, t * 1000), q = quoteOf(c);
          if (h) history[s] = { ...h, splits: splits.of[s] ?? [] };
          if (q) quotes[s] = q;
        }
        await keep("history", n, history, nextDue("history", t));
        await keep("quotes", n, quotes, nextDue("quotes", t, period));
        state.swept[p] = sweep;
        if (p.endsWith("trading")) state.quoted[n] = t;
        log(metric("Fetched", "history", { Tickers: list.length }));
      });
    }

    const open = !clock.weekend && clock.minutes >= MARKET.from && clock.minutes < 17 * 60;
    const age = (n) => t - (state.quoted[n] ?? 0);
    async function lookAtPrices() {
      if (!open) return;
      const tickers = wanted.reduce((sum, n) => sum + trading(n).length, 0);
      // A tenth is left for the morning's catching up.
      period = Math.max(15, Math.ceil(tickers / (most * 0.9)));
      const closed = clock.minutes >= MARKET.to;
      const late = closed ? (clock.minutes - LAST_LOOK) * 60 : period * 60 - 30;
      await each("quotes", wanted.filter((n) => age(n) >= late).sort((a, b) => age(b) - age(a)), (n) => trading(n).length, async (n) => {
        const list = trading(n);
        const closes = list.length ? await vendor.closes(list, 2) : {};
        if (list.length && !Object.keys(closes).length) throw new Error("no prices came back");
        const quotes = Object.fromEntries(Object.entries(closes).map(([s, c]) => [s, quoteOf(c)]).filter(([, q]) => q));
        await keep("quotes", n, quotes, nextDue("quotes", t, period + 1));
        state.quoted[n] = t;
        log(metric("Fetched", "quotes", { Tickers: list.length }));
      });
    }

    async function readFilings() {
      if (!news) return;
      const last = (n) => state.read[n] ?? 0;
      await each("news", wanted.filter((n) => t - last(n) >= 3600).sort((a, b) => last(a) - last(b)), () => 0, async (n) => {
        const list = trading(n);
        await keep("news", n, list.length ? await news.fetch("news", list) : {}, nextDue("news", t));
        state.read[n] = t;
        log(metric("Fetched", "news"));
      });
    }

    const attempt = async (kind, step) => {
      try {
        await step();
        return true;
      } catch (e) {
        // Only the kind: a vendor's own words can hold its key.
        log(metric(e?.busy ? "VendorBusy" : "SourceFailed", kind));
        return !e?.busy;
      }
    };
    let on = await attempt("lists", listTickers);
    if (lists) {
      sort();
      on = on && (await attempt("quotes", lookAtPrices));
      on = on && (await attempt("splits", listSplits));
      on = on && (await attempt("history", sweepCloses));
      await attempt("news", readFilings);
    }
    await store.put(stateKey, JSON.stringify(state));

    // Someone is looking at prices that should be newer by now.
    const behind = (clock.minutes >= 10 * 60 && easternDay(t) === sweep && wanted.some((n) => state.swept[`${n} trading`] !== sweep)) ||
      (open && clock.minutes >= 11 * 60 && wanted.some((n) => age(n) > Math.max(period * 3, 45) * 60));
    if (behind) log(metric("Behind", "refill"));
  };
}

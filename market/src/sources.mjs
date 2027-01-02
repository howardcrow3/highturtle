// Where the numbers come from. Prices are Twelve Data's, which our customers may see on a business
// plan (Venture and up) and never on a personal one: `licensed` is asked before anything is kept.

/** Numbers made up from the ticker's letters, for trying the whole path without a vendor. */
export function madeUp({ now = () => Date.now(), symbols = ["AAPL", "BND", "MSFT", "VTI", "VXUS"] } = {}) {
  const seed = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7);
  const price = (s, day) => Number((40 + (seed(s) % 300) + 6 * Math.sin((day + seed(s)) / 23) + (day % 400) / 40).toFixed(2));
  const iso = (day) => new Date(day * 86400e3).toISOString().slice(0, 10);
  const weekday = (day) => ![0, 6].includes(new Date(day * 86400e3).getUTCDay());
  const back = (day) => {
    do day--; while (!weekday(day));
    return day;
  };
  const make = {
    quotes: (s, today) => {
      const day = weekday(today) ? today : back(today);
      const prev = back(day);
      return { day: iso(day), price: price(s, day), prev: price(s, prev), prevDay: iso(prev) };
    },
    history: (s, today) => {
      const closes = [];
      for (let d = back(today); closes.length < 280; d = back(d)) closes.unshift([iso(d), price(s, d)]);
      return { closes, splits: [] };
    },
    news: (s, today) => [
      { title: `Made-up headline about ${s}`, url: `https://news.example/${s}`, source: "Example Wire", day: iso(today) },
    ],
  };
  return {
    symbols: async () => symbols,
    licensed: async () => 610,
    lists: async () => ({ trading: symbols.filter((x) => x.length < 5), daily: symbols.filter((x) => x.length === 5) }),
    splits: async () => [],
    closes: async (list) => {
      const today = Math.floor(now() / 86400e3);
      return Object.fromEntries(list.map((x) => [x, [...make.history(x, today).closes, [iso(today), price(x, today)]]]));
    },
    fetch: async (kind, list) => {
      const today = Math.floor(now() / 86400e3);
      return Object.fromEntries(list.map((s) => [s, make[kind](s, today)]));
    },
  };
}


/** An error that says only what kind it was: a vendor's own message can repeat the key. */
const failed = (who, what) => Object.assign(new Error(`${who} answered ${what}`), { busy: what === 429 });

/** The plans that are for one person's own use. Their prices can't be shown to customers. */
const PERSONAL = ["basic", "grow", "pro", "ultra"];
const TICKER = /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/;
const EXCHANGES = ["NASDAQ", "NYSE", "CBOE", "IEX"];

const easternDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(ms);

/** Closes, oldest first, adjusted for splits and not for dividends. */
const closesOf = (x) =>
  (Array.isArray(x?.values) ? x.values : [])
    .map((v) => [String(v.datetime).slice(0, 10), Number(v.close)])
    .filter(([d, c]) => /^\d{4}-\d\d-\d\d$/.test(d) && c > 0)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));

/** The latest price and the close before it, or null. */
export function quoteOf(closes) {
  const [before, last] = closes.slice(-2);
  return last ? { day: last[0], price: last[1], prev: before[1], prevDay: before[0] } : null;
}

/** Finished days only: today's is still trading, so not a close yet. */
export function historyOf(closes, nowMs) {
  const done = closes.filter(([d]) => d < easternDay(nowMs));
  return done.length ? { closes: done, splits: [] } : null;
}

/** Prices from Twelve Data, at one credit a ticker. The free plan has 8 credits a minute and 800 a day. */
export function twelveData({ key, atOnce = 120, fetchImpl = fetch, now = () => Date.now() }) {
  async function ask(path, params = {}, seconds = 12) {
    const url = new URL(`https://api.twelvedata.com/${path}`);
    url.search = new URLSearchParams(params);
    // In a header, so the key is never part of an address.
    const r = await fetchImpl(url, { headers: { authorization: `apikey ${key}` }, signal: AbortSignal.timeout(seconds * 1000) });
    if (r.status === 404) return {};
    if (!r.ok) throw failed("Twelve Data", r.status);
    const body = await r.json();
    if (body?.status === "error") throw failed("Twelve Data", body.code);
    return body;
  }

  /** { TICKER: its daily closes, oldest first, today's price included }, without the ones it doesn't have. */
  async function closes(list, days = 300) {
    const parts = [];
    for (let i = 0; i < list.length; i += atOnce) parts.push(list.slice(i, i + atOnce));
    const got = await Promise.all(parts.map(async (part) => {
      const body = await ask("time_series", { symbol: part.join(","), interval: "1day", outputsize: days, adjust: "splits" });
      // One ticker comes back by itself, several under their names.
      const each = part.length === 1 ? { [part[0]]: body } : body;
      // One ticker can be refused for a reason that will pass, which isn't the same as not having it.
      const busy = part.map((s) => each[s]?.code).find((c) => c === 429 || c >= 500);
      if (busy) throw failed("Twelve Data", busy);
      return part.map((s) => [s, closesOf(each[s])]).filter(([, c]) => c.length);
    }));
    return Object.fromEntries(got.flat());
  }

  return {
    closes,
    /** Credits a minute, or null when this key's plan is for personal use only. */
    async licensed() {
      const u = await ask("api_usage");
      return !u.plan_category || PERSONAL.includes(String(u.plan_category).toLowerCase()) ? null : Number(u.plan_limit) || null;
    },
    /** US tickers: those that trade all day, and mutual funds, which have one price a day. */
    async lists() {
      const us = { country: "United States" };
      const [stocks, etfs, funds] = [await ask("stocks", us, 25), await ask("etfs", us, 25), await ask("funds", us, 25)];
      const tidy = (rows, keep) => rows.filter((x) => TICKER.test(x.symbol) && keep(x)).map((x) => x.symbol);
      const listed = (x) => EXCHANGES.includes(x.exchange);
      const all = funds.result?.list ?? [];
      const trading = new Set([
        ...tidy(stocks.data ?? [], (x) => listed(x) && !["Warrant", "Unit", "Right"].includes(x.type)),
        ...tidy(etfs.data ?? [], listed),
        ...tidy(all, (x) => listed(x) && x.type === "Closed-end Fund"),
      ]);
      const daily = new Set(tidy(all, (x) => ["Mutual Fund", "MONEY_MARKET_FUND"].includes(x.type) && /^[A-Z]{4}X$/.test(x.symbol)));
      return { trading: [...trading].sort(), daily: [...daily].filter((s) => !trading.has(s)).sort() };
    },
    /** One page of the splits between two days, as new shares for each old one. 500 to a page, 40 credits. */
    async splits(from, to, page) {
      const rows = await ask("splits_calendar", { country: "United States", start_date: from, end_date: to, outputsize: 500, page });
      if (!Array.isArray(rows)) throw failed("Twelve Data", "no list of splits");
      return rows.map((x) => ({ ticker: x.symbol, day: x.date, ratio: x.from_factor / x.to_factor }));
    },
  };
}

const FORMS = {
  "10-K": "Annual report", "10-Q": "Quarterly report", "8-K": "Company news filing",
  4: "Insider trade reported", "DEF 14A": "Shareholder meeting and pay",
};

/** Company filings from the SEC, which are free to reuse. Funds have none here. */
export function secFilings({ userAgent, fetchImpl = fetch, gapMs = 125, most = 10, trades = 3 }) {
  const wait = () => new Promise((done) => setTimeout(done, gapMs)); // under 10 requests a second
  async function ask(url) {
    const r = await fetchImpl(url, { headers: { "user-agent": userAgent }, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404) return null; // a company with nothing filed there
    if (!r.ok) throw failed("SEC", r.status);
    return r.json();
  }
  let ids, idsAt = 0;
  return {
    async fetch(_kind, list) {
      if (!ids || Date.now() - idsAt > 86400e3) ids = new Map(Object.values((await ask("https://www.sec.gov/files/company_tickers.json")) ?? {})
        .map((c) => [String(c.ticker).replace("-", "."), c.cik_str])), idsAt = Date.now();
      const out = {};
      for (const s of list) {
        out[s] = [];
        const cik = ids.get(s);
        if (!cik) continue;
        await wait();
        const f = (await ask(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`))?.filings.recent;
        if (!f) continue;
        for (let i = 0; i < f.form.length && out[s].length < most; i++) {
          const what = FORMS[f.form[i]];
          if (!what || !f.primaryDocument[i]) continue;
          // Insiders file so often that their trades would push out the company's own reports.
          if (f.form[i] === "4" && out[s].filter((x) => x.title.endsWith("(Form 4)")).length >= trades) continue;
          out[s].push({
            title: `${what} (${f.form[i] === "4" ? "Form 4" : f.form[i]})`,
            url: `https://www.sec.gov/Archives/edgar/data/${cik}/${f.accessionNumber[i].replaceAll("-", "")}/${f.primaryDocument[i]}`,
            source: "SEC", day: f.filingDate[i],
          });
        }
      }
      return out;
    },
  };
}

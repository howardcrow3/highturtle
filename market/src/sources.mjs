// Where the numbers come from. Only a source whose license lets us show its data to customers
// belongs here. The licensed one is added once the vendor confirms our use in writing.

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
    fetch: async (kind, list) => {
      const today = Math.floor(now() / 86400e3);
      return Object.fromEntries(list.map((s) => [s, make[kind](s, today)]));
    },
  };
}


/** An error that says only what kind it was: a vendor's own message can repeat the key. */
const failed = (who, what) => new Error(`${who} answered ${what}`);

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

/**
 * Prices from Twelve Data. `splits` needs a paid plan. One credit a ticker a call, so on the free
 * plan (8 a minute, 800 a day) keep `symbols` to 8 or fewer.
 */
export function twelveData({ key, symbols, splits = false, atOnce = 120, fetchImpl = fetch, now = () => Date.now() }) {
  async function ask(path, list, params = {}) {
    const url = new URL(`https://api.twelvedata.com/${path}`);
    url.search = new URLSearchParams({ symbol: list.join(","), ...params });
    // In a header, so the key is never part of an address.
    const r = await fetchImpl(url, { headers: { authorization: `apikey ${key}` }, signal: AbortSignal.timeout(20_000) });
    // Asked for by itself, a ticker it doesn't have is a 404; among others it is only left out.
    if (r.status === 404 && list.length === 1) return {};
    if (!r.ok) throw failed("Twelve Data", r.status);
    const body = await r.json();
    if (body.status === "error") throw failed("Twelve Data", body.code);
    // One ticker comes back by itself, several under their names.
    return list.length === 1 ? { [list[0]]: body } : body;
  }

  const series = (list, outputsize) => ask("time_series", list, { interval: "1day", outputsize, adjust: "splits" });

  const make = {
    async quotes(list) {
      const got = await series(list, 2);
      return list.flatMap((s) => {
        const q = quoteOf(closesOf(got[s]));
        return q ? [[s, q]] : [];
      });
    },
    async history(list) {
      const got = await series(list, 300);
      const when = splits ? await ask("splits", list, { range: "5y" }) : {};
      return list.flatMap((s) => {
        const h = historyOf(closesOf(got[s]), now());
        const sp = (when[s]?.splits ?? [])
          .map((x) => ({ day: x.date, ratio: x.from_factor / x.to_factor }))
          .filter((x) => x.ratio > 0 && Number.isFinite(x.ratio));
        return h ? [[s, { ...h, splits: sp }]] : [];
      });
    },
  };

  return {
    symbols: async () => symbols,
    /** Every close of the last 300 days, today's price included, at one credit a ticker. */
    async closes(list) {
      const got = await series(list, 300);
      // One ticker can be refused for a reason that will pass, which isn't the same as not having it.
      const busy = list.map((s) => got[s]?.code).find((c) => c === 429 || c >= 500);
      if (busy) throw failed("Twelve Data", busy);
      return Object.fromEntries(list.map((s) => [s, closesOf(got[s])]).filter(([, c]) => c.length));
    },
    async fetch(kind, list) {
      if (!make[kind]) throw failed("Twelve Data", `nothing for ${kind}`);
      const out = [];
      for (let i = 0; i < list.length; i += atOnce) out.push(...(await make[kind](list.slice(i, i + atOnce))));
      return Object.fromEntries(out);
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
    if (!r.ok) throw failed("SEC", r.status);
    return r.json();
  }
  let ids;
  return {
    async fetch(_kind, list) {
      ids ??= new Map(Object.values(await ask("https://www.sec.gov/files/company_tickers.json"))
        .map((c) => [String(c.ticker).replace("-", "."), c.cik_str]));
      const out = {};
      for (const s of list) {
        out[s] = [];
        const cik = ids.get(s);
        if (!cik) continue;
        await wait();
        const f = (await ask(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`)).filings.recent;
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

/** The free plan's own words: "testing, evaluation, or development purposes only". */
const DEV_ONLY = ["twelve-data-free"];

/**
 * The source named in MARKET_SOURCE; null (the service answers 503) when there is none, or when it
 * may only be used in development and this is running on Amazon.
 */
export function sourceFor(env = {}, deps = {}) {
  const deployed = Boolean(env.AWS_LAMBDA_FUNCTION_NAME || env.AWS_EXECUTION_ENV);
  if (deployed && DEV_ONLY.includes(env.MARKET_SOURCE)) return null;
  let prices = null;
  if (env.MARKET_SOURCE === "made-up") prices = madeUp();
  if (env.MARKET_SOURCE === "twelve-data-free") {
    prices = twelveData({ key: env.TWELVE_DATA_KEY || "from-network-secret", symbols: ["AAPL", "BND", "MSFT", "VFIAX", "VTI"], atOnce: 8, ...deps });
  }
  if (!prices || !env.SEC_USER_AGENT) return prices;
  const filings = secFilings({ userAgent: env.SEC_USER_AGENT, ...deps });
  return { symbols: prices.symbols, fetch: (kind, list) => (kind === "news" ? filings : prices).fetch(kind, list) };
}

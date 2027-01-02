import test from "node:test";
import assert from "node:assert/strict";
import { historyOf, quoteOf, secFilings, twelveData } from "../src/sources.mjs";

const NOW = Date.parse("2026-12-30T16:00:00Z");
const answer = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const bars = (...rows) => ({ status: "ok", values: rows.map(([datetime, close]) => ({ datetime, close: String(close) })) });
// Newest first, as Twelve Data sends them.
const VTI = bars(["2026-12-30", 318], ["2026-12-29", 315], ["2026-12-28", 312]);

function vendor(replies) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers });
    return replies(new URL(url));
  };
  return { seen, fetchImpl };
}

test("closes come oldest first, with the key out of the address", async () => {
  const v = vendor(() => answer(VTI));
  const { VTI: closes } = await twelveData({ key: "k123", fetchImpl: v.fetchImpl }).closes(["VTI"]);
  assert.deepEqual(closes, [["2026-12-28", 312], ["2026-12-29", 315], ["2026-12-30", 318]]);
  assert.deepEqual(quoteOf(closes), { day: "2026-12-30", price: 318, prev: 315, prevDay: "2026-12-29" });
  // Today's day isn't over, so it isn't a close yet.
  assert.deepEqual(historyOf(closes, NOW).closes, [["2026-12-28", 312], ["2026-12-29", 315]]);
  assert.ok(!v.seen[0].url.includes("k123"));
  assert.equal(v.seen[0].headers.authorization, "apikey k123");
  assert.equal(new URL(v.seen[0].url).searchParams.get("adjust"), "splits");
});

test("tickers are asked for in batches, and one it doesn't have is left out", async () => {
  const v = vendor((u) => answer(Object.fromEntries(u.searchParams.get("symbol").split(",").map((s) => [s, s === "B" ? { status: "error", code: 404 } : VTI]))));
  const got = await twelveData({ key: "k", atOnce: 2, fetchImpl: v.fetchImpl }).closes(["A", "B", "C", "D"]);
  assert.deepEqual(v.seen.map((x) => new URL(x.url).searchParams.get("symbol")), ["A,B", "C,D"]);
  assert.deepEqual(Object.keys(got), ["A", "C", "D"]);
});

test("an error never repeats what the vendor said, and over the limit is told apart", async () => {
  for (const [reply, busy] of [[answer({ message: "bad key k123" }, 401), false], [answer({ status: "error", code: 429, message: "k123 is out of credits" }), true]]) {
    const v = vendor(() => reply);
    await assert.rejects(twelveData({ key: "k123", fetchImpl: v.fetchImpl }).closes(["VTI"]), (e) => /401|429/.test(e.message) && !e.message.includes("k123") && e.busy === busy);
  }
});

test("only a business plan may be shown to customers", async () => {
  const plan = (plan_category, plan_limit = 610) => twelveData({ key: "k", fetchImpl: vendor(() => answer({ plan_category, plan_limit })).fetchImpl }).licensed();
  assert.equal(await plan("venture"), 610);
  for (const personal of ["basic", "Grow", "pro", "ultra", undefined]) assert.equal(await plan(personal), null);
});

test("the tickers are US stocks, ETFs and funds a person can hold", async () => {
  const row = (symbol, exchange, type) => ({ symbol, exchange, type });
  const v = vendor((u) => answer({
    "/stocks": { data: [row("AAPL", "NASDAQ", "Common Stock"), row("AAPL", "BLUE OCEAN", "Common Stock"), row("BRK.B", "NYSE", "Common Stock"), row("ABR-D", "NYSE", "Preferred Stock"), row("PENNY", "OTC", "Common Stock"), row("ACMEW", "NASDAQ", "Warrant")] },
    "/etfs": { data: [row("VTI", "NYSE"), row("AAMBAX", "NASDAQ")] },
    "/funds": { result: { list: [row("VFIAX", "NASDAQ", "Mutual Fund"), row("0P00000AMG", "OTC", "Mutual Fund"), row("VTI", "NYSE", "ETF"), row("ADX", "NYSE", "Closed-end Fund")] } },
  }[u.pathname]));
  assert.deepEqual(await twelveData({ key: "k", fetchImpl: v.fetchImpl }).lists(), { trading: ["AAPL", "ADX", "BRK.B", "VTI"], daily: ["VFIAX"] });
});

test("splits come as new shares for each old one", async () => {
  const v = vendor(() => answer([{ date: "2026-06-01", symbol: "VTI", ratio: 0.25, from_factor: 4, to_factor: 1 }]));
  assert.deepEqual(await twelveData({ key: "k", fetchImpl: v.fetchImpl }).splits("2026-01-01", "2026-12-30", 2), [{ ticker: "VTI", day: "2026-06-01", ratio: 4 }]);
  assert.equal(new URL(v.seen[0].url).searchParams.get("page"), "2");
  await assert.rejects(twelveData({ key: "k", fetchImpl: vendor(() => answer({})).fetchImpl }).splits("a", "b", 1));
});

test("filings carry a plain title and a link, and a fund has none", async () => {
  const recent = {
    form: ["4", "S-8", "10-K"], filingDate: ["2026-12-20", "2026-12-10", "2026-11-01"],
    accessionNumber: ["0001-26-3", "0001-26-2", "0001-26-1"], primaryDocument: ["a.xml", "b.htm", "c.htm"],
  };
  const v = vendor((u) => answer(u.pathname.endsWith("company_tickers.json") ? { 0: { ticker: "BRK-B", cik_str: 42 } } : { filings: { recent } }));
  const got = await secFilings({ userAgent: "High Turtle test", gapMs: 0, fetchImpl: v.fetchImpl }).fetch("news", ["BRK.B", "VTI"]);
  assert.deepEqual(got, {
    "BRK.B": [
      { title: "Insider trade reported (Form 4)", url: "https://www.sec.gov/Archives/edgar/data/42/0001263/a.xml", source: "SEC", day: "2026-12-20" },
      { title: "Annual report (10-K)", url: "https://www.sec.gov/Archives/edgar/data/42/0001261/c.htm", source: "SEC", day: "2026-11-01" },
    ],
    VTI: [],
  });
  assert.equal(v.seen[1].url, "https://data.sec.gov/submissions/CIK0000000042.json");
  assert.ok(v.seen.every((x) => x.headers["user-agent"] === "High Turtle test"));
});

test("insider trades never crowd out the company's reports", async () => {
  const n = 12;
  const recent = {
    form: [...Array(n).fill("4"), "10-Q"], filingDate: Array(n + 1).fill("2026-12-01"),
    accessionNumber: Array.from({ length: n + 1 }, (_, i) => `1-26-${i}`), primaryDocument: Array(n + 1).fill("a.htm"),
  };
  const v = vendor((u) => answer(u.pathname.endsWith("company_tickers.json") ? { 0: { ticker: "AAPL", cik_str: 1 } } : { filings: { recent } }));
  const { AAPL } = await secFilings({ userAgent: "High Turtle test", gapMs: 0, fetchImpl: v.fetchImpl }).fetch("news", ["AAPL"]);
  assert.deepEqual(AAPL.map((x) => x.title), [...Array(3).fill("Insider trade reported (Form 4)"), "Quarterly report (10-Q)"]);
});

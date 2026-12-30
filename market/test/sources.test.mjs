import test from "node:test";
import assert from "node:assert/strict";
import { secFilings, sourceFor, twelveData } from "../src/sources.mjs";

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

test("a quote is the latest close and the one before it, with the key out of the address", async () => {
  const v = vendor(() => answer(bars(["2026-12-30", 318], ["2026-12-29", 315])));
  const s = twelveData({ key: "k123", symbols: ["VTI"], fetchImpl: v.fetchImpl, now: () => NOW });
  assert.deepEqual(await s.fetch("quotes", ["VTI"]), { VTI: { day: "2026-12-30", price: 318, prev: 315, prevDay: "2026-12-29" } });
  assert.ok(!v.seen[0].url.includes("k123"));
  assert.equal(v.seen[0].headers.authorization, "apikey k123");
  assert.equal(new URL(v.seen[0].url).searchParams.get("adjust"), "splits");
});

test("history is oldest first, without today's unfinished day, with splits as new shares for old", async () => {
  const v = vendor((u) =>
    answer(u.pathname === "/splits"
      ? { VTI: { splits: [{ date: "2026-06-01", ratio: 0.25, from_factor: 4, to_factor: 1 }] }, BND: { splits: [] } }
      : { VTI, BND: { status: "error", code: 404 } }));
  const s = twelveData({ key: "k", symbols: [], splits: true, fetchImpl: v.fetchImpl, now: () => NOW });
  // A ticker with an error of its own is left out; the others still come through.
  assert.deepEqual(await s.fetch("history", ["VTI", "BND"]), {
    VTI: { closes: [["2026-12-28", 312], ["2026-12-29", 315]], splits: [{ day: "2026-06-01", ratio: 4 }] },
  });
});

test("tickers are asked for in batches", async () => {
  const v = vendor(() => answer({}));
  await twelveData({ key: "k", symbols: [], atOnce: 2, fetchImpl: v.fetchImpl }).fetch("quotes", ["A", "B", "C", "D"]);
  assert.deepEqual(v.seen.map((x) => new URL(x.url).searchParams.get("symbol")), ["A,B", "C,D"]);
});

test("an error never repeats what the vendor said", async () => {
  for (const reply of [answer({ message: "bad key k123" }, 401), answer({ status: "error", code: 429, message: "k123 is out of credits" })]) {
    const v = vendor(() => reply);
    await assert.rejects(twelveData({ key: "k123", symbols: [], fetchImpl: v.fetchImpl }).fetch("quotes", ["VTI"]), (e) => /401|429/.test(e.message) && !e.message.includes("k123"));
  }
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

test("the free plan works in development and is refused once deployed", () => {
  const env = { MARKET_SOURCE: "twelve-data-free", TWELVE_DATA_KEY: "k", SEC_USER_AGENT: "High Turtle test" };
  assert.ok(sourceFor(env));
  assert.equal(sourceFor({ ...env, AWS_LAMBDA_FUNCTION_NAME: "highturtle-market" }), null);
  assert.equal(sourceFor({ ...env, AWS_EXECUTION_ENV: "AWS_Lambda_nodejs26.x" }), null);
});

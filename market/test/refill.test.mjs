import test from "node:test";
import assert from "node:assert/strict";
import { createRefill } from "../src/refill.mjs";
import { easternClock, groupOf, keyOf, GROUPS } from "../src/handler.mjs";
import { isoDay } from "../src/apps.mjs";

const at = (iso) => Date.parse(iso) / 1000;
const SWEEP = at("2026-12-30T11:00:00Z"); // a Wednesday, 6 AM Eastern
const letters = (i, n) => (n ? letters(Math.floor(i / 26), n - 1) + String.fromCharCode(65 + (i % 26)) : "");
const names = (count, size, end = "") => Array.from({ length: count }, (_, i) => letters(i, size) + end);

/** A store and a vendor that count, and a clock that runs the timer once a minute. */
function setup({ trading = ["AAPL", "VTI"], daily = ["VFIAX"], plan = 610, splits = [], news = null } = {}) {
  const s = { t: SWEEP, m: new Map(), calls: [], logs: [], fail: null, plan, quick: () => true };
  const store = {
    get: async (k) => s.m.get(k) ?? null,
    put: async (k, v) => void s.m.set(k, v),
    list: async (p) => [...s.m.keys()].filter((k) => k.startsWith(p)),
  };
  const spend = (what, credits, list) => {
    if (s.fail?.(what, list)) throw Object.assign(new Error("key=SECRET"), { busy: s.fail === BUSY });
    s.calls.push({ at: s.t, what, credits, list });
  };
  const vendor = {
    licensed: async () => s.plan,
    lists: async () => (spend("lists", 3), { trading, daily }),
    splits: async (from, to, page) => (spend("splits", 40, [from, to, page]), splits.slice((page - 1) * 500, page * 500)),
    async closes(list, days = 300) {
      spend(days === 2 ? "quotes" : "history", list.length, list);
      const now = isoDay(s.t);
      return Object.fromEntries(list.filter((x) => x !== "GONE").map((x) => [x, [["2026-12-28", 10], ["2026-12-29", 11], [now, 12 + s.calls.length]]]));
    },
  };
  const run = createRefill({ store, vendor, news, env: {}, now: () => s.t, log: (l) => s.logs.push(l) });
  s.run = async (minutes = 1) => {
    for (let i = 0; i < minutes; i++, s.t += 60) await run(s.quick);
  };
  s.want = (ticker, day = isoDay(s.t)) => s.m.set(`want/${day}/golden/${groupOf(ticker)}`, "");
  s.item = (kind, ticker) => JSON.parse(s.m.get(keyOf(GROUPS, kind, groupOf(ticker))) ?? "null")?.items[ticker];
  s.of = (what) => s.calls.filter((c) => c.what === what);
  s.logged = (name) => s.logs.filter((l) => l.includes(`"${name}":1`)).length;
  return s;
}
function BUSY() { return true; }

test("the whole market is fetched once a day within the plan, groups in use first", async () => {
  const s = setup({ trading: names(16_700, 4), daily: names(43_400, 4, "X") });
  s.want("AAAB");
  await s.run(125);
  const history = s.of("history");
  assert.equal(new Set(history.flatMap((c) => c.list)).size, 60_100);
  assert.equal(history.flatMap((c) => c.list).length, 60_100, "each once");
  assert.ok(history[0].list.includes("AAAB"));
  for (const t of new Set(s.calls.map((c) => c.at))) assert.ok(s.calls.filter((c) => c.at === t).reduce((n, c) => n + c.credits, 0) <= 549);
  assert.ok(history.at(-1).at - SWEEP < 120 * 60, "in by eight");
  await s.run(60);
  assert.equal(s.of("history").length, history.length);
  assert.ok(s.item("quotes", "AAAB").price > 0 && s.item("history", "AAAB").closes.length === 2);
});

test("prices follow the groups in use through the day, and the closing price is the last", async () => {
  const s = setup();
  s.want("VTI");
  await s.run(5);
  s.t = at("2026-12-30T14:40:00Z"); // 9:40
  await s.run(8 * 60);
  const looks = s.of("quotes");
  assert.ok(looks.every((c) => c.list.includes("VTI") && !c.list.includes("AAPL") && !c.list.includes("VFIAX")));
  const minutes = looks.map((c) => easternClock(c.at).minutes);
  assert.ok(minutes[0] >= 585 && minutes.at(-1) >= 965 && minutes.at(-1) < 1020, `${minutes}`);
  assert.ok(looks.length >= 26 && looks.length <= 29, `${looks.length} looks`);
  for (let i = 1; i < minutes.length - 1; i++) assert.ok(minutes[i] - minutes[i - 1] >= 14);
  assert.equal(s.item("quotes", "VFIAX") !== undefined, true, "a fund keeps its morning price");
  assert.equal(s.logged("Behind"), 0);
});

test("with more groups in use than the plan can carry every 15 minutes, all of them take longer", async () => {
  const trading = names(13_000, 4);
  const s = setup({ trading, daily: [] });
  for (const x of trading.slice(0, 3000)) s.want(x);
  await s.run(125);
  s.t = at("2026-12-30T14:45:00Z");
  await s.run(120);
  const seen = new Map();
  for (const c of s.of("quotes")) for (const x of c.list) seen.set(x, [...(seen.get(x) ?? []), c.at]);
  assert.equal(seen.size, 13_000);
  const gaps = [...seen.values()].flatMap((l) => l.slice(1).map((t, i) => (t - l[i]) / 60));
  assert.ok(Math.max(...gaps) <= 35 && Math.min(...gaps) >= 15, `${Math.min(...gaps)} to ${Math.max(...gaps)} minutes`);
  assert.equal(s.logged("Behind"), 0);
});

test("nothing is fetched on a Sunday, and Friday's closes come on Saturday", async () => {
  const s = setup();
  s.t = at("2027-01-09T11:00:00Z");
  s.want("VTI");
  await s.run(10);
  assert.ok(s.of("history").length);
  const n = s.calls.length;
  s.t = at("2027-01-10T05:30:00Z");
  await s.run(24 * 60);
  assert.equal(s.calls.length, n);
});

test("splits come before any history, page by page, and then only the last two weeks", async () => {
  const many = Array.from({ length: 1100 }, (_, i) => ({ ticker: letters(i, 3), day: "2025-01-02", ratio: 2 }));
  const s = setup({ splits: [...many, { ticker: "VTI", day: "2026-06-01", ratio: 4 }, { ticker: "AAPL", day: "2026-06-01", ratio: 0 }] });
  await s.run(3);
  assert.deepEqual(s.of("splits").map((c) => c.list[2]), [1, 2, 3]);
  assert.ok(s.calls.findIndex((c) => c.what === "history") > s.calls.findLastIndex((c) => c.what === "splits"));
  assert.deepEqual(s.item("history", "VTI").splits, [{ day: "2026-06-01", ratio: 4 }]);
  assert.deepEqual(s.item("history", "AAPL").splits, []);
  s.t += 86400;
  await s.run();
  assert.deepEqual(s.of("splits").at(-1).list, ["2026-12-16", "2026-12-31", 1].map((x, i) => (i === 2 ? s.of("splits").at(-1).list[2] : x)));
  assert.equal(s.item("history", "VTI").splits.length, 1, "kept, and not twice");
});

test("without the splits no history is given out", async () => {
  const s = setup();
  s.fail = (what) => what === "splits";
  await s.run(3);
  assert.equal(s.of("history").length, 0);
  assert.equal(s.logged("SourceFailed"), 3);
  assert.ok(!s.logs.join().includes("SECRET"));
});

test("a personal plan's prices are never kept", async () => {
  const s = setup({ plan: null });
  s.want("VTI");
  await s.run(3);
  assert.equal(s.calls.length, 0);
  assert.equal(s.logged("NotLicensed"), 3);
  assert.ok(![...s.m.keys()].some((k) => k.startsWith("g")));
});

test("when the vendor is down the last prices stay, and it says it is behind", async () => {
  const s = setup();
  s.want("VTI");
  await s.run(5);
  const good = s.item("quotes", "VTI");
  s.fail = () => true;
  s.t = at("2026-12-30T16:30:00Z");
  await s.run(10);
  assert.deepEqual(s.item("quotes", "VTI"), good);
  assert.ok(s.logged("SourceFailed") >= 10 && s.logged("Behind") >= 9);
});

test("over the vendor's limit, the run asks for nothing more", async () => {
  const s = setup();
  await s.run(2);
  s.want("VTI");
  s.fail = BUSY;
  s.t = at("2026-12-31T16:30:00Z");
  await s.run();
  assert.equal(s.logged("VendorBusy"), 1);
});

test("a ticker left out this time keeps its last answer, and one no longer listed goes", async () => {
  const beside = names(20_000, 4).find((x) => groupOf(x) === groupOf("GONE"));
  const s = setup({ trading: ["VTI", "GONE", beside] });
  await s.run(2);
  const key = keyOf(GROUPS, "quotes", groupOf("GONE"));
  const kept = JSON.parse(s.m.get(key));
  s.m.set(key, JSON.stringify({ ...kept, items: { ...kept.items, GONE: { price: 5 }, OLD: { price: 1 } } }));
  s.t += 86400;
  await s.run(2);
  const after = JSON.parse(s.m.get(key)).items;
  assert.ok(after.GONE.price === 5 && !after.OLD && after[beside].price > 0);
});

test("a group that keeps failing doesn't hold up the others", async () => {
  const s = setup({ trading: names(3000, 3) });
  s.fail = (what, list) => what === "history" && list.includes("AAA");
  await s.run(10);
  assert.equal(new Set(s.of("history").flatMap((c) => c.list)).size, 3001 - names(3000, 3).filter((x) => groupOf(x) === groupOf("AAA")).length - (groupOf("VFIAX") === groupOf("AAA") ? 1 : 0));
});

test("a list of tickers that comes back short doesn't replace the good one", async () => {
  const trading = names(100, 3);
  const s = setup({ trading });
  await s.run(2);
  trading.length = 10;
  s.t += 86400;
  await s.run(2);
  assert.equal(JSON.parse(s.m.get("lists")).trading.length, 100);
  assert.ok(s.logged("SourceFailed") >= 1);
});

test("filings are read once an hour, only for groups in use, and not past the time there is", async () => {
  const asked = [];
  const s = setup({ news: { fetch: async (_k, list) => (asked.push(list), Object.fromEntries(list.map((x) => [x, []]))) } });
  s.want("VTI");
  await s.run(65);
  assert.deepEqual(asked, [["VTI"], ["VTI"]]);
  s.quick = () => false;
  s.t += 3600;
  await s.run(3);
  assert.equal(asked.length, 2);
});

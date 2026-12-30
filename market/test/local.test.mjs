import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { keptPrices, LIMITS, quoteMinutes } from "../local/prices.mjs";
import { createLocal , saveKey } from "../local/server.mjs";
import { groupOf } from "../src/handler.mjs";
import { twelveData } from "../src/sources.mjs";

const WED = Date.parse("2026-12-30T14:00:00Z") / 1000; // 9 AM Eastern, before the market opens
const names = (n) => Array.from({ length: n }, (_, i) => `A${String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))}`);
const CLOSES = [["2026-12-28", 312], ["2026-12-29", 315], ["2026-12-30", 318]];

function setup({ missing = [], saved = null } = {}) {
  const s = { t: WED, asked: [], saved, down: false };
  s.vendor = {
    async closes(list) {
      s.asked.push({ at: s.t, list });
      if (s.down) throw new Error("Twelve Data answered 429");
      return Object.fromEntries(list.filter((x) => !missing.includes(x)).map((x) => [x, CLOSES]));
    },
  };
  s.make = () => keptPrices({ vendor: s.vendor, load: () => s.saved && JSON.parse(s.saved), save: (x) => (s.saved = JSON.stringify(x)), now: () => s.t, log: () => {} });
  s.prices = s.make();
  /** Every 15 seconds, as the server does. */
  s.run = async (seconds, prices = s.prices) => {
    for (const end = s.t + seconds; s.t < end; s.t += 15) await prices.update();
  };
  return s;
}
const spentIn = (asked, seconds) => Math.max(...asked.map((a) => asked.filter((b) => b.at <= a.at && b.at > a.at - seconds).reduce((n, b) => n + b.list.length, 0)));

test("never more than 8 in any minute or 800 in any day, however many tickers", async () => {
  assert.deepEqual(LIMITS.map((l) => l.credits), [8, 800]);
  for (const n of [5, 40, 120, 300]) {
    const s = setup();
    s.prices.follow(names(n));
    await s.run(2 * 86_400);
    assert.ok(spentIn(s.asked, 60) <= 8, `${n} tickers in a minute`);
    assert.ok(spentIn(s.asked, 86_400) <= 800, `${n} tickers in a day`);
    assert.equal(new Set(s.asked.flatMap((a) => a.list)).size, n, "each was reached");
  }
  assert.equal(quoteMinutes(10), 15);
  assert.ok(quoteMinutes(60) > 30);
});

test("what was spent is still counted after stopping and starting again", async () => {
  const s = setup();
  s.prices.follow(names(20));
  await s.prices.update();
  const again = s.make();
  again.follow(names(20)); // Golden names them each time
  await again.update();
  assert.equal(s.asked.length, 1, "the minute's 8 are gone");
  s.t += 62;
  await again.update();
  assert.equal(s.asked[1].list.filter((x) => s.asked[0].list.includes(x)).length, 0, "it carries on with the rest");
});

test("nothing is asked again overnight or at the weekend, and the day's close is fetched once", async () => {
  const s = setup();
  s.prices.follow(["VTI"]);
  s.t = Date.parse("2027-01-08T21:30:00Z") / 1000; // Friday, 4:30 PM Eastern
  await s.prices.update();
  await s.run(2 * 86_400);
  assert.equal(s.asked.length, 1);
});

test("a refusal is waited out and keeps the prices there were", async () => {
  const s = setup();
  s.prices.follow(["VTI"]);
  await s.prices.update();
  s.t += 3 * 3600;
  s.down = true;
  await s.prices.update();
  s.t += 30;
  await s.prices.update();
  assert.equal(s.asked.length, 2);
  assert.equal((await s.prices.fetch("quotes", ["VTI"])).VTI.price, 318);
});

test("a ticker with no price is left out and not asked for again that day", async () => {
  const s = setup({ missing: ["ZZZZQ"] });
  s.prices.follow(["VTI", "ZZZZQ"]);
  assert.deepEqual(await s.prices.symbols(), ["VTI", "ZZZZQ"]);
  await s.run(6 * 3600);
  assert.deepEqual(await s.prices.symbols(), ["VTI"]);
  assert.equal(s.asked.filter((a) => a.list.includes("ZZZZQ")).length, 1);
});

test("a ticker refused for being over the limit isn't taken for one with no price", async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ VTI: { status: "error", code: 429 }, BND: { status: "error", code: 404 } }) });
  await assert.rejects(twelveData({ key: "k", symbols: [], fetchImpl }).closes(["VTI", "BND"]), /429/);
});

test("the server answers a test copy of Golden, and no one else", async (t) => {
  const s = setup();
  const port = 18_788;
  const { server, keepUp } = createLocal({ prices: s.prices, port, now: () => s.t });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  t.after(() => server.close());
  const send = (method, path, headers = {}, body = "") => new Promise((done, fail) => {
    const r = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode, ...JSON.parse(text || "{}") }));
    });
    r.on("error", fail).end(body);
  });
  const app = { "x-ht-app": "golden" };
  const list = JSON.stringify(["VTI"]);
  await keepUp();
  assert.equal(s.asked.length, 0, "nothing before Golden asks");
  assert.equal((await send("POST", "/local/tickers", {}, list)).status, 403);
  assert.equal((await send("POST", "/local/tickers", { ...app, origin: "https://page.example" }, list)).status, 403);
  assert.equal((await send("POST", "/local/tickers", { ...app, host: "page.example" }, list)).status, 403);
  for (const bad of ["VTI", "{}", '["not a ticker"]', JSON.stringify(names(301))]) assert.equal((await send("POST", "/local/tickers", app, bad)).status, 400);
  assert.equal(s.asked.length, 0);
  assert.equal((await send("POST", "/local/tickers", app, list)).status, 200);
  assert.deepEqual(s.asked.map((a) => a.list), [["VTI"]]);
  assert.equal((await send("GET", `/v1/quotes/${groupOf("VTI")}`)).status, 401);
  const { pass } = await send("POST", "/v1/pass", app, '{"license":"any"}');
  const auth = { authorization: `Bearer ${pass}` };
  assert.equal((await send("GET", `/v1/quotes/${groupOf("VTI")}`, auth)).items.VTI.price, 318);
  assert.deepEqual((await send("GET", `/v1/news/${groupOf("VTI")}`, auth)).items.VTI, []);
  s.t += 3 * 3600;
  await keepUp(Date.now() + 31 * 60_000);
  assert.equal(s.asked.length, 1, "nothing once Golden has gone quiet");
  await keepUp();
  assert.equal(s.asked.length, 2);
});

test("it can't be deployed", () => {
  assert.match(readFileSync(new URL("../deploy.sh", import.meta.url), "utf8"), /zip -q -r "\$WORK\/code\.zip" src package\.json/);
  assert.ok(!/from "\.\.\/local/.test(["handler", "index", "sources", "apps"].map((f) => readFileSync(new URL(`../src/${f}.mjs`, import.meta.url), "utf8")).join()));
});

test("a key is saved only after Twelve Data takes it, and is never shown", async () => {
  const KEY = "a1".repeat(16);
  const run = async (typed, closes) => {
    const kept = [], said = [];
    const ok = await saveKey({ ask: async () => typed, vendor: () => ({ closes }), store: (k) => kept.push(k), say: (l) => said.push(l) });
    assert.ok(!said.join().includes(KEY));
    return { ok, kept, said: said.join() };
  };
  const good = async () => ({ AAPL: [["2026-12-29", 1]] });
  assert.deepEqual((await run(` ${KEY}\n`, good)).kept, [KEY]);
  // The next command pasted by mistake at a hidden prompt.
  for (const bad of ["", "npm run local", "short"]) {
    const r = await run(bad, () => assert.fail("not tried"));
    assert.ok(!r.ok && !r.kept.length);
  }
  const refused = await run(KEY, async () => { throw new Error("Twelve Data answered 401"); });
  assert.ok(!refused.kept.length && /doesn't accept/.test(refused.said));
  const down = await run(KEY, async () => { throw new Error("Twelve Data answered 500"); });
  assert.ok(!down.kept.length && /Couldn't check/.test(down.said));
});

import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createHandler, dayPass, groupOf, keyOf, nextDue, passApp, sweepDay, GROUPS } from "../src/handler.mjs";
import { APPS } from "../src/apps.mjs";

const at = (iso) => Date.parse(iso) / 1000;
const raw = (k) => k.export({ format: "der", type: "spki" }).subarray(12);
const seller = generateKeyPairSync("ed25519");
const env = { GOLDEN_LICENSE_PUBKEY: raw(seller.publicKey).toString("base64url"), PASS_SECRET: "s".repeat(40) };
const OPEN = at("2026-12-30T16:00:00Z"); // a Wednesday, 11 AM Eastern

function license(over = {}, key = seller.privateKey) {
  const p = { product: "golden", major: 1, issued: "2026-12-01", plaid_until: "2027-01-20", buyer: "b1", core: false, tier: "investor", ...over };
  const body = Buffer.from(JSON.stringify(p));
  return `${body.toString("base64url")}.${sign(null, body, key).toString("base64url")}`;
}

const VTI = { next: OPEN + 900, items: { VTI: { day: "2026-12-30", price: 318, prev: 315, prevDay: "2026-12-29" } } };

function setup(over = {}) {
  const m = new Map();
  const s = { t: OPEN, m, puts: 0, logs: [], mode: "on" };
  const store = { get: async (k) => m.get(k) ?? null, put: async (k, v) => void (s.puts++, m.set(k, v)) };
  for (const kind of ["quotes", "history"]) m.set(keyOf(GROUPS, kind, groupOf("VTI")), JSON.stringify(VTI));
  s.handler = createHandler({ store, mode: async () => s.mode, env, now: () => s.t, log: (l) => s.logs.push(l), ...over });
  s.pass = async (body, headers = {}) => {
    const r = await s.handler({ rawPath: "/v1/pass", requestContext: { http: { method: "POST" } }, headers: { "x-ht-app": "golden", ...headers }, body });
    return { status: r.statusCode, ...JSON.parse(r.body) };
  };
  s.get = async (path, pass = dayPass(env.PASS_SECRET, "golden", s.t).pass, headers = {}) => {
    const r = await s.handler({
      rawPath: path, requestContext: { http: { method: "GET", sourceIp: "203.0.113.9" } }, headers: { authorization: `Bearer ${pass}`, ...headers },
    });
    return { status: r.statusCode, ...JSON.parse(r.body) };
  };
  return s;
}

function install(t, body, keys = generateKeyPairSync("ed25519")) {
  const id = raw(keys.publicKey).toString("hex");
  return {
    keys,
    headers: {
      "x-ht-install": id, "x-ht-timestamp": String(t),
      "x-ht-signature": sign(null, Buffer.from(`golden.${id}.${t}.${body}`), keys.privateKey).toString("hex"),
    },
  };
}

// The same table is in golden, crates/fin-app/src/market_data.rs: every app must agree with it.
test("groups match the apps", () => {
  assert.deepEqual(["VTI", "AAPL", "BRK.B", "VFIAX"].map((s) => groupOf(s)), [178, 170, 117, 176]);
});

test("golden: every Investor customer gets the same pass, and only Investor", async () => {
  const s = setup();
  const one = await s.pass(JSON.stringify({ license: license({ buyer: "b1" }) }));
  const two = await s.pass(JSON.stringify({ license: license({ buyer: "b2", plaid_until: "2027-09-01" }) }));
  assert.equal(one.status, 200);
  assert.deepEqual(one, two);
  const other = generateKeyPairSync("ed25519").privateKey;
  const refused = [
    license({ tier: "pro" }), license({ tier: null }), license({ plaid_until: "2026-12-20" }), license({ plaid_until: null }),
    license({ product: "ceevee" }), license({ major: 2 }), license({}, other), "nonsense", "a.b",
  ];
  for (const l of refused) assert.equal((await s.pass(JSON.stringify({ license: l }))).status, 403, l.slice(0, 40));
  assert.equal((await s.pass("not json")).status, 400);
  assert.equal(one.groups, GROUPS, "the app is told how many groups there are");
  assert.equal(s.puts, 0, "nothing about a customer is stored");
});

test("a trial install gets a pass until its trial is over", async () => {
  const s = setup();
  const body = "{}";
  const a = install(s.t, body);
  assert.equal((await s.pass(body, a.headers)).status, 200);
  assert.equal((await s.pass('{"x":1}', a.headers)).status, 403, "signature is for another body");
  assert.equal((await s.pass(body)).status, 403);
  assert.ok(![...s.m.keys()].join().includes(a.headers["x-ht-install"]), "only a hash is kept");
  s.t += 400;
  assert.equal((await s.pass(body, a.headers)).status, 403, "an old signature can't be used again");
  s.t += 17 * 86400;
  assert.equal((await s.pass(body, install(s.t, body, a.keys).headers)).status, 403);
});

test("a pass lasts the day, names only its app and can't be made up", () => {
  const { pass, until } = dayPass(env.PASS_SECRET, "golden", OPEN);
  assert.equal(passApp(env.PASS_SECRET, pass, until - 1), "golden");
  assert.equal(passApp(env.PASS_SECRET, pass, until + 599), "golden");
  assert.equal(passApp(env.PASS_SECRET, pass, until + 601), null);
  const swapped = pass.replace("golden", "other");
  for (const p of [undefined, "", "golden.20817.x", swapped, dayPass("t".repeat(40), "golden", OPEN).pass])
    assert.equal(passApp(env.PASS_SECRET, p, OPEN), null);
});

test("each app has its own license rule, trial and data", async () => {
  const other = { needs: [], paid: (l) => l === "paid", trialDays: 0, kinds: ["quotes"] };
  const s = setup({ apps: { golden: APPS.golden, other } });
  const as = { "x-ht-app": "other" };
  assert.equal((await s.pass(JSON.stringify({ license: license() }), as)).status, 403, "golden's license is no use to another app");
  assert.equal((await s.pass("{}", { ...install(s.t, "{}").headers, ...as })).status, 403, "no trial");
  assert.equal((await s.pass("{}", { "x-ht-app": "constructor" })).status, 403);
  const { pass } = await s.pass(JSON.stringify({ license: "paid" }), as);
  assert.equal((await s.get(`/v1/history/${groupOf("VTI")}`, pass)).status, 403);
  assert.equal((await s.get(`/v1/quotes/${groupOf("VTI")}`, pass)).status, 200);
});

test("a request gets the kept copy, and one that is late is asked for again in five minutes", async () => {
  const s = setup();
  const path = `/v1/quotes/${groupOf("VTI")}`;
  assert.deepEqual(await s.get(path), { status: 200, ...VTI });
  s.t = VTI.next + 60;
  assert.deepEqual(await s.get(path), { status: 200, items: VTI.items, next: s.t + 300 });
  // Never filled: says so instead of inventing an answer.
  assert.equal((await s.get(`/v1/quotes/${groupOf("BND")}`)).status, 503);
});

test("a group someone asks for is marked once a day, by app and nothing else", async () => {
  const s = setup();
  for (let i = 0; i < 20; i++) await s.get(`/v1/quotes/${groupOf("VTI")}`);
  await s.get(`/v1/history/${groupOf("VTI")}`);
  assert.equal(s.puts, 1);
  assert.equal(s.m.get(`want/2026-12-30/golden/${groupOf("VTI")}`), "");
  s.t += 86400;
  await s.get(`/v1/quotes/${groupOf("VTI")}`);
  assert.equal(s.puts, 2);
});

test("a big answer is packed for an app that can open it", async () => {
  const s = setup();
  const big = { next: OPEN + 900, items: { VTI: { closes: Array.from({ length: 300 }, (_, i) => ["2026-12-30", i]), splits: [] } } };
  s.m.set(keyOf(GROUPS, "history", groupOf("VTI")), JSON.stringify(big));
  const ask = (encoding) => s.handler({ rawPath: `/v1/history/${groupOf("VTI")}`, headers: { authorization: `Bearer ${dayPass(env.PASS_SECRET, "golden", s.t).pass}`, "accept-encoding": encoding } });
  const r = await ask("gzip, br");
  assert.equal(r.headers["content-encoding"], "gzip");
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(r.body, "base64"))), big);
  assert.deepEqual(JSON.parse((await ask(undefined)).body), big);
});

test("another number of groups needs a new pass and has its own copies", async () => {
  const s = setup({ env: { ...env, GROUPS: "400" } });
  assert.equal((await s.get("/v1/quotes/1")).status, 401, "a pass from before says 200");
  const now = await s.pass(JSON.stringify({ license: license() }));
  assert.equal(now.groups, 400);
  assert.equal((await s.get(`/v1/quotes/${groupOf("VTI")}`, now.pass)).status, 503, "the copies for 200 groups aren't handed out");
  assert.equal((await s.get("/v1/quotes/400", now.pass)).status, 404);
});

test("what is logged and stored says nothing about who asked", async () => {
  const s = setup();
  const l = license();
  const { pass } = await s.pass(JSON.stringify({ license: l }));
  await s.get(`/v1/quotes/${groupOf("VTI")}`, pass);
  const broken = setup({ store: { get: async () => { throw new Error("SECRET"); }, put: async () => {} } });
  assert.equal((await broken.get(`/v1/quotes/${groupOf("VTI")}`)).status, 500);
  const all = [...s.logs, ...broken.logs].join() + JSON.stringify([...s.m]);
  for (const secret of ["203.0.113.9", l, pass, "b1", "SECRET", env.PASS_SECRET]) assert.ok(!all.includes(secret), secret);
  assert.ok(!broken.logs.join().includes(`${groupOf("VTI")}`), "a log line never names a group");
});

test("only the listed paths answer, and only with a pass", async () => {
  const s = setup();
  assert.equal((await s.get("/v1/quotes/1", "wrong")).status, 401);
  for (const p of ["/", "/v1/quotes", `/v1/quotes/${GROUPS}`, "/v1/quotes/01", "/v1/quotes/VTI", "/v1/claim/1", "/v1/../trial/1"])
    assert.equal((await s.get(p)).status, 404, p);
  assert.equal((await s.get("/v1/pass")).status, 405);
  assert.ok(![...s.m.keys()].some((k) => k.startsWith("want/")));
});

test("switched off, or not set up, it serves nobody", async () => {
  for (const mode of ["off", "test", "", "ON "]) {
    const s = setup();
    s.mode = mode;
    assert.equal((await s.get(`/v1/quotes/${groupOf("VTI")}`)).status, 503, mode);
    assert.equal((await s.pass(JSON.stringify({ license: license() }))).status, 503, mode);
    assert.deepEqual(await s.get("/v1/health"), { status: 200, on: false });
    assert.equal(s.puts, 0);
  }
  assert.deepEqual(await setup().get("/v1/health"), { status: 200, on: true });
  assert.equal((await setup({ env: { ...env, PASS_SECRET: "short" } }).get("/v1/quotes/1")).status, 503);
});

test("only requests that came through its own address are answered", async () => {
  const s = setup({ env: { ...env, ORIGIN_SECRET: "o".repeat(48) } });
  assert.equal((await s.get("/v1/health")).status, 403);
  assert.equal((await s.get("/v1/health", undefined, { "x-ht-origin": "o".repeat(48) })).status, 200);
});

test("quotes follow the market's hours, history comes once a day", () => {
  const due = (kind, iso) => new Date(nextDue(kind, at(iso)) * 1000).toISOString();
  assert.equal(due("quotes", "2026-12-30T16:00:00Z"), "2026-12-30T16:15:00.000Z");
  // After the close: when that day's closing prices are in. Then 9:45 Eastern on the next weekday.
  assert.equal(due("quotes", "2026-12-30T21:30:00Z"), "2026-12-31T13:00:00.000Z");
  assert.equal(due("quotes", "2026-12-31T13:00:00Z"), "2026-12-31T14:45:00.000Z");
  assert.equal(due("quotes", "2026-12-30T13:15:00Z"), "2026-12-30T14:45:00.000Z");
  assert.equal(due("quotes", "2027-01-08T22:00:00Z"), "2027-01-09T13:00:00.000Z", "Friday's are in on Saturday");
  assert.equal(due("quotes", "2027-01-09T13:00:00Z"), "2027-01-11T14:45:00.000Z");
  // The weekend the clocks go forward.
  assert.equal(due("quotes", "2027-03-13T22:00:00Z"), "2027-03-15T13:45:00.000Z");
  assert.equal(due("history", "2026-12-30T16:00:00Z"), "2026-12-31T13:00:00.000Z");
  assert.equal(due("history", "2027-01-09T13:00:00Z"), "2027-01-12T13:00:00.000Z", "nothing closes on a Sunday or is new on a Monday");
});

test("the closes are fetched once for each market day, from 6 AM after it", () => {
  const day = (iso) => sweepDay(at(iso));
  assert.equal(day("2026-12-30T10:59:00Z"), "2026-12-29");
  assert.equal(day("2026-12-30T11:00:00Z"), "2026-12-30");
  assert.equal(day("2027-01-09T11:00:00Z"), "2027-01-09", "Saturday, for Friday");
  for (const t of ["2027-01-10T23:00:00Z", "2027-01-11T23:00:00Z", "2027-01-12T10:00:00Z"]) assert.equal(day(t), "2027-01-09");
});

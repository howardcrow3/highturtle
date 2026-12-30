import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createHandler, dayPass, groupOf, nextDue, passApp, GROUPS } from "../src/handler.mjs";
import { APPS } from "../src/apps.mjs";
import { madeUp, sourceFor } from "../src/sources.mjs";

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

function memory() {
  const m = new Map();
  return {
    m,
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => void m.set(k, v),
    claim: async (k) => !m.has(k) && !!m.set(k, ""),
  };
}

function setup(over = {}) {
  const s = { t: OPEN, store: memory(), logs: [], fetched: [], down: false };
  const inner = madeUp({ now: () => s.t * 1000 });
  s.source = {
    symbols: inner.symbols,
    fetch: async (kind, list) => {
      s.fetched.push(`${kind} ${list}`);
      if (s.down) throw new Error("vendor said no to key=SECRET");
      return inner.fetch(kind, list);
    },
  };
  s.handler = createHandler({ store: s.store, source: s.source, env, now: () => s.t, log: (l) => s.logs.push(l), ...over });
  s.pass = async (body, headers = {}) => {
    const r = await s.handler({ rawPath: "/v1/pass", requestContext: { http: { method: "POST" } }, headers: { "x-ht-app": "golden", ...headers }, body });
    return { status: r.statusCode, ...JSON.parse(r.body) };
  };
  s.get = async (path, pass = dayPass(env.PASS_SECRET, "golden", s.t).pass) => {
    const r = await s.handler({
      rawPath: path, requestContext: { http: { method: "GET", sourceIp: "203.0.113.9" } }, headers: { authorization: `Bearer ${pass}` },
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
  assert.deepEqual(["VTI", "AAPL", "BRK.B", "VFIAX"].map(groupOf), [178, 170, 117, 176]);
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
  assert.equal(s.store.m.size, 0, "nothing about a customer is stored");
});

test("a trial install gets a pass until its trial is over", async () => {
  const s = setup();
  const body = "{}";
  const a = install(s.t, body);
  assert.equal((await s.pass(body, a.headers)).status, 200);
  assert.equal((await s.pass('{"x":1}', a.headers)).status, 403, "signature is for another body");
  assert.equal((await s.pass(body)).status, 403);
  assert.ok(![...s.store.m.keys()].join().includes(a.headers["x-ht-install"]), "only a hash is kept");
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

test("each app has its own license rule, trial, data and limit", async () => {
  const other = { needs: [], paid: (l) => l === "paid", trialDays: 0, kinds: ["quotes"], fetchesPerDay: 1 };
  const s = setup({ apps: { golden: APPS.golden, other } });
  const as = { "x-ht-app": "other" };
  assert.equal((await s.pass(JSON.stringify({ license: license() }), as)).status, 403, "golden's license is no use to another app");
  assert.equal((await s.pass("{}", { ...install(s.t, "{}").headers, ...as })).status, 403, "no trial");
  assert.equal((await s.pass("{}", { "x-ht-app": "constructor" })).status, 403);
  const { pass } = await s.pass(JSON.stringify({ license: "paid" }), as);
  const [vti, bnd] = ["VTI", "BND"].map(groupOf);
  assert.equal((await s.get(`/v1/news/${vti}`, pass)).status, 403);
  assert.equal((await s.get(`/v1/quotes/${vti}`, pass)).status, 200);
  assert.equal((await s.get(`/v1/quotes/${bnd}`, pass)).status, 503, "its one fetch today is used up");
  assert.equal((await s.get(`/v1/quotes/${vti}`, pass)).status, 200, "kept copies still come");
  // Golden's own limit is untouched, and it shares the kept copy instead of paying again.
  await s.get(`/v1/quotes/${vti}`);
  assert.deepEqual(s.fetched, ["quotes VTI"]);
  assert.equal((await s.get(`/v1/history/${bnd}`)).status, 200);
  const lines = s.logs.map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.App, l.Kind, l.Tickers]), [["other", "quotes", 1], ["other", "quotes", undefined], ["golden", "history", 1]]);
});

test("a group comes from the vendor once, then from the kept copy", async () => {
  const s = setup();
  const path = `/v1/quotes/${groupOf("VTI")}`;
  const first = await s.get(path);
  assert.equal(first.status, 200);
  assert.equal(first.items.VTI.day, "2026-12-30");
  assert.equal(first.next, OPEN + 900);
  for (let i = 0; i < 20; i++) assert.deepEqual(await s.get(path), first);
  assert.deepEqual(s.fetched, ["quotes VTI"]);
  s.t += 901;
  await Promise.all(Array.from({ length: 20 }, () => s.get(path)));
  assert.equal(s.fetched.length, 2, "twenty at once still make one fetch");
});

test("when the vendor is down the kept copy is served, and it is tried again every five minutes", async () => {
  const s = setup();
  const path = `/v1/history/${groupOf("VTI")}`;
  const good = await s.get(path);
  s.t = good.next + 1;
  s.down = true;
  for (let i = 0; i < 5; i++) assert.deepEqual((await s.get(path)).items, good.items);
  assert.equal(s.fetched.length, 2);
  s.t += 300;
  await s.get(path);
  assert.equal(s.fetched.length, 3);
  assert.equal(s.logs.filter((l) => l.includes("SourceFailed")).length, 2);
  // Never seen before and down: says so instead of inventing an answer.
  assert.equal((await s.get(`/v1/news/${groupOf("BND")}`)).status, 503);
});

test("what is logged and stored says nothing about who asked", async () => {
  const s = setup();
  const l = license();
  const { pass } = await s.pass(JSON.stringify({ license: l }));
  await s.get(`/v1/quotes/${groupOf("VTI")}`, pass);
  s.down = true;
  await s.get(`/v1/news/${groupOf("VTI")}`, pass);
  const all = s.logs.join() + JSON.stringify([...s.store.m]);
  for (const secret of ["203.0.113.9", l, pass, "b1", "SECRET", env.PASS_SECRET]) assert.ok(!all.includes(secret), secret);
  assert.ok(!s.logs.join().includes(`${groupOf("VTI")}`), "a log line never names a group");
});

test("only the listed paths answer, and only with a pass", async () => {
  const s = setup();
  assert.equal((await s.get("/v1/quotes/1", "wrong")).status, 401);
  for (const p of ["/", "/v1/quotes", `/v1/quotes/${GROUPS}`, "/v1/quotes/01", "/v1/quotes/VTI", "/v1/claim/1", "/v1/../trial/1"])
    assert.equal((await s.get(p)).status, 404, p);
  assert.equal((await s.get("/v1/pass")).status, 405);
  assert.deepEqual(s.fetched, []);
});

test("a group with no tickers is empty, not an error", async () => {
  const s = setup();
  const used = new Set((await s.source.symbols()).map(groupOf));
  const empty = [...Array(GROUPS).keys()].find((g) => !used.has(g));
  const r = await s.get(`/v1/quotes/${empty}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.items, {});
  assert.deepEqual(s.fetched, []);
});

test("nothing is served until it is set up", async () => {
  assert.equal(sourceFor({}), null);
  assert.equal((await setup({ source: null }).get("/v1/quotes/1")).status, 503);
  assert.equal((await setup({ env: { ...env, PASS_SECRET: "short" } }).get("/v1/quotes/1")).status, 503);
});

test("quotes follow the market's hours, history comes once a day", () => {
  const due = (kind, iso) => new Date(nextDue(kind, at(iso)) * 1000).toISOString();
  assert.equal(due("quotes", "2026-12-30T16:00:00Z"), "2026-12-30T16:15:00.000Z");
  // After the close, before the open, and over a weekend: 9:45 Eastern on the next weekday.
  assert.equal(due("quotes", "2026-12-30T21:30:00Z"), "2026-12-31T14:45:00.000Z");
  assert.equal(due("quotes", "2026-12-30T12:00:00Z"), "2026-12-30T14:45:00.000Z");
  assert.equal(due("quotes", "2027-01-08T22:00:00Z"), "2027-01-11T14:45:00.000Z");
  // The weekend the clocks go forward.
  assert.equal(due("quotes", "2027-03-12T22:00:00Z"), "2027-03-15T13:45:00.000Z");
  assert.equal(due("history", "2026-12-30T16:00:00Z"), "2026-12-31T11:00:00.000Z");
});

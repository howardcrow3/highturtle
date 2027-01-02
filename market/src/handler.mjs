// High Turtle's market service: prices, price history and news for any of our apps (see apps.mjs).
//
// What it can and can't know, by design:
//   - POST /v1/pass takes an app's license (or a trial install's signature) and hands back that
//     app's pass for the day, which is the SAME for every customer of the app.
//   - GET /v1/{quotes,history,news}/{group} takes only that pass. A group is about 300 tickers, so
//     a request says neither who is asking nor which ticker they want.
//   - No request is logged or stored. Two things are kept. A hash of a trial install's key with the
//     day it was first seen, so a trial ends. And for each app and day, which groups anyone asked
//     for at all, so those are refilled most often: not who, when or how many times.
//
// A request never reaches a data vendor. It gets the kept copy, which a timer refills (refill.mjs).
// When the vendor fails, the kept copy is still served, with its dates.
//
// Environment: PASS_SECRET (32+ random characters), ORIGIN_SECRET (when set, only requests that
// came through our own address are answered), GROUPS (default 200), and what each app needs.
import { createHash, createHmac, timingSafeEqual, verify } from "node:crypto";
import { gzipSync } from "node:zlib";
import { APPS, ed25519Key, isoDay } from "./apps.mjs";

/** How many groups the tickers are in. Apps are told with their pass, so it can be changed. */
export const GROUPS = 200;
export const groupsIn = (env) => Number(env?.GROUPS) || GROUPS;
export const KINDS = ["quotes", "history", "news"];
/** Where a group's copy is kept. Each size of group has its own, so changing it never mixes them. */
export const keyOf = (groups, kind, n) => `g${groups}/${kind}/${n}`;
const RETRY_SECONDS = 300;
const DAY = 86400;

/** The first four bytes of the ticker's SHA-256, modulo the number of groups. */
export const groupOf = (ticker, groups = GROUPS) => createHash("sha256").update(ticker).digest().readUInt32BE(0) % groups;

/** The signature our apps' installs make for every High Turtle service: app.install.timestamp.body */
export function verifyInstall(app, { install, timestamp, signature }, body, now) {
  if (!/^[0-9a-f]{64}$/.test(install ?? "") || !/^[0-9a-f]{128}$/.test(signature ?? "")) return false;
  if (!/^\d{1,12}$/.test(timestamp ?? "") || Math.abs(now - Number(timestamp)) > 300) return false;
  try {
    return verify(null, Buffer.from(`${app}.${install}.${timestamp}.${body}`),
      ed25519Key(Buffer.from(install, "hex")), Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}

/** An app's pass for the day: the same for all its customers, so it can't say whose it is. */
export function dayPass(secret, app, now, groups = GROUPS) {
  const day = Math.floor(now / DAY);
  // The number of groups is signed too: change it, and apps come back for a new pass that says so.
  const sig = createHmac("sha256", secret).update(`market.${app}.${groups}.${day}`).digest("base64url");
  return { pass: `${app}.${day}.${sig}`, until: (day + 1) * DAY, groups };
}

/** The app a pass is for, or null when it is made up or out of date. */
export function passApp(secret, pass, now, groups = GROUPS) {
  const got = Buffer.from(String(pass ?? ""));
  const app = String(pass ?? "").split(".")[0];
  // Yesterday's still works for ten minutes, for a request on its way at midnight.
  const ok = [now, now - 600].some((t) => {
    const want = Buffer.from(dayPass(secret, app, t, groups).pass);
    return got.length === want.length && timingSafeEqual(got, want);
  });
  return ok ? app : null;
}

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function easternClock(now) {
  const p = Object.fromEntries(eastern.formatToParts(now * 1000).map((x) => [x.type, x.value]));
  return { weekday: p.weekday, weekend: p.weekday === "Sat" || p.weekday === "Sun", minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** The market's day in minutes, Eastern: from a little after it opens to a little after it closes. */
export const MARKET = { from: 9 * 60 + 45, to: 16 * 60 + 20 };
/** Every closing price is fetched from 6 AM after a market day, and is in by eight. */
export const SWEEP = { from: 6 * 60, ready: 8 * 60 };
const afterMarketDay = (c) => c.weekday !== "Sun" && c.weekday !== "Mon";

/** When a copy fetched now goes out of date (Unix seconds). */
export function nextDue(kind, now, quoteMinutes = 15) {
  if (kind === "news") return now + 3600;
  const c = easternClock(now);
  if (kind === "quotes" && !c.weekend && c.minutes >= MARKET.from && c.minutes < MARKET.to) return now + quoteMinutes * 60;
  // Otherwise when the closing prices are in, or for a quote the next opening if that is sooner.
  // Stepping by minutes, so a clock change can't skip it.
  let t = Math.floor(now / 60) * 60 + 60;
  for (let i = 0; i < 5 * 24 * 60; i++, t += 60) {
    const at = easternClock(t);
    if (at.minutes === SWEEP.ready && afterMarketDay(at)) return t;
    if (kind === "quotes" && at.minutes === MARKET.from && !at.weekend) return t;
  }
  return now + DAY;
}

/** The day of the last 6 AM after a market day: every ticker's closes are fetched once for each. */
export function sweepDay(now) {
  for (let t = now; ; t -= DAY) {
    const c = easternClock(t);
    if (afterMarketDay(c) && (t !== now || c.minutes >= SWEEP.from)) return easternDay(t);
  }
}
export const easternDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now * 1000);

const reply = (status, body) => ({
  statusCode: status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

/** A group's year of closes is over a megabyte as it is, and about a quarter of that packed. */
function packed(event, r) {
  if (r.statusCode !== 200 || r.body.length < 2048 || !/\bgzip\b/.test(event.headers?.["accept-encoding"] ?? "")) return r;
  return { ...r, headers: { ...r.headers, "content-encoding": "gzip" }, body: gzipSync(r.body).toString("base64"), isBase64Encoded: true };
}

/** One line CloudWatch turns into numbers to add up and alarm on. It names no group, install or customer. */
export const metric = (name, kind, values = {}) => JSON.stringify({
  _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{
    Namespace: "HighTurtleMarket", Dimensions: [["Kind"]],
    Metrics: [name, ...Object.keys(values)].map((Name) => ({ Name, Unit: "Count" })),
  }] },
  Kind: kind, [name]: 1, ...values,
});

/** `store`: get(key) → string|null, put(key, string). `mode()` → "on" when customers may be served. */
export function createHandler({ store, mode = async () => "on", apps = APPS, env = process.env, now = () => Math.floor(Date.now() / 1000), log = console.log }) {
  const groups = groupsIn(env);
  const marked = new Set();

  async function trial(app, headers, body, t) {
    if (!apps[app].trialDays) return false;
    const who = {
      install: headers["x-ht-install"], timestamp: headers["x-ht-timestamp"], signature: headers["x-ht-signature"],
    };
    if (!verifyInstall(app, who, body, t)) return false;
    const key = `trial/${app}/${createHash("sha256").update(`market.${who.install}`).digest("hex")}`;
    const first = await store.get(key);
    if (first === null) {
      await store.put(key, isoDay(t));
      return true;
    }
    return first >= isoDay(t - apps[app].trialDays * DAY);
  }

  async function pass(event, t) {
    const app = event.headers?.["x-ht-app"];
    if (!Object.hasOwn(apps, app ?? "")) return reply(403, { error: "unknown app" });
    if (apps[app].needs.some((name) => !env[name])) return reply(503, { error: "not set up for this app" });
    const body = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body ?? "";
    if (body.length > 4096) return reply(413, { error: "too long" });
    let input;
    try {
      input = JSON.parse(body);
    } catch {
      return reply(400, { error: "not JSON" });
    }
    const ok = input?.license
      ? apps[app].paid(input.license, env, t)
      : await trial(app, event.headers, body, t);
    return ok ? reply(200, dayPass(env.PASS_SECRET, app, t, groups)) : reply(403, { error: "this plan does not include market data" });
  }

  /** Someone uses this group today, so keep it fresh. The first request for it each day writes it. */
  async function want(app, n, t) {
    const key = `want/${isoDay(t)}/${app}/${n}`;
    if (marked.has(key)) return;
    if (marked.size > 5000) marked.clear();
    marked.add(key);
    try {
      await store.put(key, "");
    } catch {
      marked.delete(key); // the copy still goes out, and the next request tries again
    }
  }

  async function group(app, kind, n, t) {
    await want(app, n, t);
    const raw = await store.get(keyOf(groups, kind, n));
    if (raw === null) return reply(503, { error: "not ready yet" });
    const kept = JSON.parse(raw);
    return reply(200, kept.next > t ? raw : { ...kept, next: t + RETRY_SECONDS });
  }

  async function answer(event, path, method, t) {
    if ((env.PASS_SECRET ?? "").length < 32) return reply(503, { error: "not set up" });
    if (env.ORIGIN_SECRET && event.headers?.["x-ht-origin"] !== env.ORIGIN_SECRET) return reply(403, { error: "use the service's own address" });
    const on = (await mode()) === "on";
    if (path === "/v1/health") return reply(200, { on });
    if (!on) return reply(503, { error: "switched off" });
    if (path === "/v1/pass") return method === "POST" ? await pass(event, t) : reply(405, { error: "POST only" });
    const m = /^\/v1\/([a-z]+)\/(0|[1-9]\d{0,3})$/.exec(path);
    if (!m || !KINDS.includes(m[1]) || Number(m[2]) >= groups) return reply(404, { error: "unknown path" });
    if (method !== "GET") return reply(405, { error: "GET only" });
    const bearer = /^Bearer (.+)$/.exec(event.headers?.authorization ?? "")?.[1];
    const app = passApp(env.PASS_SECRET, bearer, t, groups);
    if (!app || !Object.hasOwn(apps, app)) return reply(401, { error: "pass missing or out of date" });
    if (!apps[app].kinds.includes(m[1])) return reply(403, { error: "this app does not have that data" });
    return await group(app, m[1], Number(m[2]), t);
  }

  return async function handler(event) {
    try {
      return packed(event, await answer(event, event?.rawPath ?? "", event?.requestContext?.http?.method ?? "GET", now()));
    } catch {
      log(metric("Failed", "service"));
      return reply(500, { error: "something went wrong" });
    }
  };
}

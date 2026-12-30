// High Turtle's market service: prices, price history and news for any of our apps (see apps.mjs).
//
// What it can and can't know, by design:
//   - POST /v1/pass takes an app's license (or a trial install's signature) and hands back that
//     app's pass for the day, which is the SAME for every customer of the app.
//   - GET /v1/{quotes,history,news}/{group} takes only that pass. A group is about 60 tickers, so
//     a request says neither who is asking nor which ticker they want.
//   - Nothing about a request is logged or stored. The only customer record is a hash of a trial
//     install's key with the day it was first seen, so a trial ends.
//
// Customers never reach the data vendor: each group is fetched once per period, kept, and served
// to every app from the same copy. When the vendor fails, the kept copy is served with its dates.
//
// Environment: PASS_SECRET (32+ random characters), CACHE_BUCKET, MARKET_SOURCE (see sources.mjs;
// unset answers 503), QUOTE_MINUTES (default 15), and what each app in apps.mjs needs.
import { createHash, createHmac, timingSafeEqual, verify } from "node:crypto";
import { APPS, ed25519Key, isoDay } from "./apps.mjs";

/** Every app works out groups the same way, so this can never change. */
export const GROUPS = 200;
const KINDS = ["quotes", "history", "news"];
const RETRY_SECONDS = 300;
const DAY = 86400;

/** The first four bytes of the ticker's SHA-256, modulo GROUPS. */
export const groupOf = (ticker) => createHash("sha256").update(ticker).digest().readUInt32BE(0) % GROUPS;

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
export function dayPass(secret, app, now) {
  const day = Math.floor(now / DAY);
  const sig = createHmac("sha256", secret).update(`market.${app}.${day}`).digest("base64url");
  return { pass: `${app}.${day}.${sig}`, until: (day + 1) * DAY };
}

/** The app a pass is for, or null when it is made up or out of date. */
export function passApp(secret, pass, now) {
  const got = Buffer.from(String(pass ?? ""));
  const app = String(pass ?? "").split(".")[0];
  // Yesterday's still works for ten minutes, for a request on its way at midnight.
  const ok = [now, now - 600].some((t) => {
    const want = Buffer.from(dayPass(secret, app, t).pass);
    return got.length === want.length && timingSafeEqual(got, want);
  });
  return ok ? app : null;
}

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function easternClock(now) {
  const p = Object.fromEntries(eastern.formatToParts(now * 1000).map((x) => [x.type, x.value]));
  return { weekend: p.weekday === "Sat" || p.weekday === "Sun", minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** When a group fetched now goes out of date (Unix seconds). */
export function nextDue(kind, now, quoteMinutes = 15) {
  if (kind === "news") return now + 3600;
  // The US market's day: 9:30 to 4:00 Eastern. Vendors settle closes and split days overnight.
  const from = kind === "quotes" ? 9 * 60 + 45 : 6 * 60;
  const to = kind === "quotes" ? 16 * 60 + 20 : -1;
  if (kind === "quotes") {
    const c = easternClock(now);
    if (!c.weekend && c.minutes >= from && c.minutes < to) return now + quoteMinutes * 60;
  }
  // Otherwise the next weekday at `from`, stepping by minutes so a clock change can't skip it.
  let t = Math.floor(now / 60) * 60 + 60;
  for (let i = 0; i < 5 * 24 * 60; i++, t += 60) {
    const c = easternClock(t);
    if (!c.weekend && c.minutes === from) return t;
  }
  return now + DAY;
}

const reply = (status, body, cache = "no-store") => ({
  statusCode: status,
  headers: { "content-type": "application/json", "cache-control": cache },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

/**
 * One line CloudWatch turns into numbers to add up and alarm on. `Tickers` is what a fetch cost at
 * the vendor, counted for the app that set it off. It names no group, install or customer.
 */
const metric = (name, app, kind, tickers) => JSON.stringify({
  _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{
    Namespace: "HighTurtleMarket", Dimensions: [["App", "Kind"], ["Kind"]],
    Metrics: [{ Name: name, Unit: "Count" }, ...(tickers ? [{ Name: "Tickers", Unit: "Count" }] : [])],
  }] },
  App: app, Kind: kind, [name]: 1, ...(tickers ? { Tickers: tickers } : {}),
});

/**
 * `store`: get(key) → string|null, put(key, string), claim(key) → true for the first caller only.
 * `source`: symbols() → string[], fetch(kind, symbols) → { TICKER: item }.
 */
export function createHandler({ store, source, apps = APPS, env = process.env, now = () => Math.floor(Date.now() / 1000), log = console.log }) {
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

  /** True while the app is within its own day's limit. Two at once can both count as one, which is close enough. */
  async function withinLimit(app, t) {
    const key = `count/${app}/${isoDay(t)}`;
    const used = Number(await store.get(key)) || 0;
    if (used >= apps[app].fetchesPerDay) return false;
    await store.put(key, String(used + 1));
    return true;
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
    return ok ? reply(200, dayPass(env.PASS_SECRET, app, t)) : reply(403, { error: "this plan does not include market data" });
  }

  async function group(app, kind, n, t) {
    const key = `${kind}/${n}`;
    const raw = await store.get(key);
    const kept = raw === null ? null : JSON.parse(raw);
    if (kept && kept.next > t) return reply(200, raw);
    // One caller in each five minutes goes to the vendor; everyone else gets the kept copy.
    if (await store.claim(`claim/${key}/${Math.floor(t / RETRY_SECONDS)}`)) {
      if (!(await withinLimit(app, t))) log(metric("OverLimit", app, kind));
      else try {
        const symbols = (await source.symbols()).filter((s) => groupOf(s) === n);
        const items = symbols.length ? await source.fetch(kind, symbols) : {};
        if (symbols.length && !Object.keys(items).length) throw new Error("nothing came back");
        // A ticker the vendor skipped this time keeps its last answer.
        const all = Object.fromEntries(symbols.map((s) => [s, items[s] ?? kept?.items?.[s]]).filter(([, v]) => v));
        const fresh = JSON.stringify({ next: nextDue(kind, t, Number(env.QUOTE_MINUTES) || 15), items: all });
        await store.put(key, fresh);
        log(metric("Fetched", app, kind, symbols.length));
        return reply(200, fresh);
      } catch {
        // The vendor's own words can hold its key in an address, so only the count is kept.
        log(metric("SourceFailed", app, kind));
      }
    }
    if (kept) return reply(200, { ...kept, next: t + RETRY_SECONDS });
    return reply(503, { error: "not ready yet" });
  }

  return async function handler(event) {
    const method = event?.requestContext?.http?.method ?? "GET";
    const path = event?.rawPath ?? "";
    const t = now();
    if (!source || (env.PASS_SECRET ?? "").length < 32) {
      return reply(503, { error: "not set up" });
    }
    try {
      if (path === "/v1/pass") return method === "POST" ? await pass(event, t) : reply(405, { error: "POST only" });
      const m = /^\/v1\/([a-z]+)\/(0|[1-9]\d{0,2})$/.exec(path);
      if (!m || !KINDS.includes(m[1]) || Number(m[2]) >= GROUPS) return reply(404, { error: "unknown path" });
      if (method !== "GET") return reply(405, { error: "GET only" });
      const bearer = /^Bearer (.+)$/.exec(event.headers?.authorization ?? "")?.[1];
      const app = passApp(env.PASS_SECRET, bearer, t);
      if (!app || !Object.hasOwn(apps, app)) return reply(401, { error: "pass missing or out of date" });
      if (!apps[app].kinds.includes(m[1])) return reply(403, { error: "this app does not have that data" });
      return await group(app, m[1], Number(m[2]), t);
    } catch {
      log(metric("Failed", "any", "service"));
      return reply(500, { error: "something went wrong" });
    }
  };
}

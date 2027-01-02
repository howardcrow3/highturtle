// The market service on a developer's own computer, for a test build of Golden and nothing else.
//
// It answers only on this computer, asks Twelve Data's free plan ("testing, evaluation, or
// development purposes only") for only the tickers the test build names, and keeps to its limits.
// See README.md, "Real prices on your own computer".
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { APPS } from "../src/apps.mjs";
import { createHandler, groupOf, nextDue } from "../src/handler.mjs";
import { secFilings, twelveData } from "../src/sources.mjs";
import { keptPrices } from "./prices.mjs";

export const PORT = 8788; // the test build is made with this address
export const KEYCHAIN = "Golden price test";
const TICKER = /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/;
const MOST = 300;
const QUIET = 30 * 60 * 1000; // longer than Golden waits between looks in market hours

/** What the timer keeps filled on Amazon, here made when it is asked for and kept until it is due. */
function madeOnAsking(source, now) {
  const m = new Map(), asking = new Map();
  async function make(key, kind, n) {
    const old = m.get(key);
    const t = now();
    if (old && old.next > t) return old;
    try {
      const list = (await source.symbols()).filter((s) => groupOf(s) === n);
      const items = list.length ? await source.fetch(kind, list) : {};
      if (list.length && !Object.keys(items).length) return old ?? null;
      m.set(key, { next: nextDue(kind, t, 5), items });
    } catch { /* the last copy, or none yet */ }
    return m.get(key) ?? null;
  }
  return {
    async get(key) {
      const found = /^g\d+\/([a-z]+)\/(\d+)$/.exec(key);
      if (!found) return m.get(key) ?? null;
      if (!asking.has(key)) asking.set(key, make(key, found[1], Number(found[2])).finally(() => asking.delete(key)));
      const made = await asking.get(key);
      return made && JSON.stringify(made);
    },
    put: async (key, value) => void m.set(key, value),
  };
}

/** `prices` from keptPrices; `filings` from secFilings, or null for no news. */
export function createLocal({ prices, filings = null, port = PORT, now }) {
  const source = {
    symbols: prices.symbols,
    fetch: async (kind, list) => {
      if (kind !== "news") return prices.fetch(kind, list);
      return filings ? filings.fetch(kind, list) : Object.fromEntries(list.map((s) => [s, []]));
    },
  };
  // One developer's own copy, so it isn't asked to show it has paid.
  const apps = { golden: { ...APPS.golden, needs: [], paid: () => true, trialDays: 36_500 } };
  let heard = -Infinity;
  const env = { PASS_SECRET: randomBytes(32).toString("hex") };
  const handler = createHandler({ store: madeOnAsking(source, now ?? (() => Math.floor(Date.now() / 1000))), apps, env, now, log: () => {} });

  async function answer(req, body) {
    const own = [`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host);
    // A web page open on this computer must not be able to ask.
    if (!own || req.headers.origin) return { statusCode: 403, body: "{}" };
    if (req.url !== "/local/tickers") {
      return handler({ rawPath: req.url, headers: req.headers, body, requestContext: { http: { method: req.method } } });
    }
    if (req.method !== "POST" || req.headers["x-ht-app"] !== "golden") return { statusCode: 403, body: "{}" };
    let list;
    try {
      list = JSON.parse(body);
    } catch { /* turned away below */ }
    if (!Array.isArray(list) || list.length > MOST || !list.every((s) => typeof s === "string" && TICKER.test(s))) return { statusCode: 400, body: "{}" };
    heard = Date.now();
    prices.follow(list);
    await prices.update();
    return { statusCode: 200, body: "{}" };
  }

  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > 16_384) req.destroy();
    });
    req.on("end", async () => {
      const r = await answer(req, body).catch(() => ({ statusCode: 500, body: "{}" }));
      res.writeHead(r.statusCode, r.headers).end(r.body);
    });
  });
  /** Between looks, only while the test copy is open with prices on: once it goes quiet, nothing is asked. */
  const keepUp = async (at = Date.now()) => {
    if (at - heard < QUIET) await prices.update();
  };
  return { server, keepUp };
}

/** The key from the environment, or on a Mac from the keychain. Never printed or written down. */
function readKey() {
  if (process.env.TWELVE_DATA_KEY) return process.env.TWELVE_DATA_KEY;
  if (process.platform !== "darwin") return null;
  try {
    return execFileSync("security", ["find-generic-password", "-s", KEYCHAIN, "-w"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || null;
  } catch {
    return null;
  }
}

/** Ask for one line without showing it. */
function askHidden(question) {
  const unseen = new Writable({ write: (_c, _e, done) => done() });
  const rl = createInterface({ input: process.stdin, output: unseen, terminal: Boolean(process.stdin.isTTY) });
  process.stdout.write(question);
  return new Promise((resolve) => {
    let answered = false;
    rl.on("line", (l) => ((answered = true), rl.close(), resolve(l)));
    rl.on("close", () => (process.stdout.write("\n"), answered || resolve("")));
  });
}

const LOOKS_RIGHT = /^[A-Za-z0-9]{20,64}$/;

/**
 * Ask for the key, try it on one price, and save it only if Twelve Data takes it.
 * `ask(question)` → what was typed; `vendor(key)` → a source; `store(key)` keeps it.
 */
export async function saveKey({ ask = askHidden, vendor = (key) => twelveData({ key }), store, say = console.log }) {
  const key = (await ask("Paste your Twelve Data API key and press Return (it stays hidden): ")).trim();
  if (!LOOKS_RIGHT.test(key)) {
    say(key ? "That doesn't look like a Twelve Data key, so nothing was saved. Copy it from your Twelve Data account and run this again." : "Nothing was pasted, so nothing was saved.");
    return false;
  }
  try {
    const got = await vendor(key).closes(["AAPL"]);
    if (!got.AAPL?.length) throw new Error("Twelve Data sent no price");
  } catch (e) {
    say(/\b40[13]\b/.test(e.message) ? "Twelve Data doesn't accept that key, so it wasn't saved. Copy it from your Twelve Data account and run this again." : `Couldn't check the key, so it wasn't saved: ${e.message}. Try again in a minute.`);
    return false;
  }
  store(key);
  say("The key works, and it's saved in this Mac's keychain. Now start the service: npm run local");
  return true;
}

/** Given to `security` on its input, so the key is never in a command that other programs can list. */
function storeKey(key) {
  execFileSync("security", ["-i"], { input: `add-generic-password -U -a twelve-data -s "${KEYCHAIN}" -w ${key}\n`, stdio: ["pipe", "ignore", "inherit"] });
  if (readKey() !== key) throw new Error("The keychain didn't keep the key. Try again.");
}

function start() {
  if (process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.AWS_EXECUTION_ENV) throw new Error("This is for a developer's own computer only.");
  if (process.argv.includes("--save-key")) {
    saveKey({ store: storeKey }).then((ok) => (process.exitCode = ok ? 0 : 1), (e) => (console.error(e.message), (process.exitCode = 1)));
    return;
  }
  const key = readKey();
  if (!key) {
    console.error("No Twelve Data key yet. Run: npm run local:key");
    process.exit(1);
  }
  const dir = process.env.MARKET_TEST_DIR || join(homedir(), "Library", "Application Support", KEYCHAIN);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "prices.json");
  const prices = keptPrices({
    vendor: twelveData({ key, atOnce: 8 }),
    load() {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch (e) {
        if (e.code === "ENOENT") return null;
        throw new Error(`${file} can't be read, so what was spent today isn't known. Delete it tomorrow and start again.`);
      }
    },
    save(state) {
      writeFileSync(`${file}.new`, JSON.stringify(state), { mode: 0o600 });
      renameSync(`${file}.new`, file);
    },
  });
  const agent = process.env.SEC_USER_AGENT;
  const { server, keepUp } = createLocal({ prices, filings: agent ? secFilings({ userAgent: agent }) : null });
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? "It is already running." : e.message);
    process.exit(1);
  });
  // Listening comes first: a second copy stops here, before it can spend anything.
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Prices for your own test copy of Golden, on this computer only.${agent ? "" : " No news: SEC_USER_AGENT isn't set."}`);
    console.log("While the test copy has prices on, the tickers you hold or watch go to Twelve Data by name. Ctrl-C stops it.");
    setInterval(() => void keepUp(), 15_000);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) start();

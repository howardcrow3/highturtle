// The apps that may use the service. Each has its own way to show it is paid for, its own data and
// its own limit. To add one, add an entry: nothing else in the service names an app.
import { createPublicKey, verify } from "node:crypto";

const DAY = 86400;
const PAID_SLACK_DAYS = 3; // a renewal key can take a moment to be opened

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
export const ed25519Key = (raw) =>
  createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });

export const isoDay = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);

/** What a signed license (`payload.signature`, both base64url) says, or null when it isn't ours. */
export function openLicense(token, publicKey) {
  try {
    const [bodyB64, sigB64] = String(token).trim().split(".");
    const body = Buffer.from(bodyB64, "base64url");
    return verify(null, body, ed25519Key(publicKey), Buffer.from(sigB64, "base64url")) ? JSON.parse(body.toString("utf8")) : null;
  } catch {
    return null;
  }
}

/**
 * needs: settings without which this app is turned away.
 * paid(license, env, now): whether the license pays for market data today.
 * trialDays: how long an install with no license may use it (0: not at all).
 * kinds: the data this app may show, which is what the vendors licensed for it.
 * fetchesPerDay: the most vendor fetches this app may set off in a day; past it, kept copies only.
 */
export const APPS = {
  golden: {
    needs: ["GOLDEN_LICENSE_PUBKEY"],
    paid(license, env, now) {
      const p = openLicense(license, Buffer.from(env.GOLDEN_LICENSE_PUBKEY, "base64url"));
      return p?.product === "golden" && p.major === 1 && p.tier === "investor" &&
        typeof p.plaid_until === "string" && p.plaid_until >= isoDay(now - PAID_SLACK_DAYS * DAY);
    },
    trialDays: 16, // the 14-day trial, and a little for time zones and late starts
    kinds: ["quotes", "history", "news"],
    fetchesPerDay: 12_000,
  },
};

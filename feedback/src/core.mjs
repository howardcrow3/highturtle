// Feedback intake: validation, access control and rate limiting. No AWS imports here, so the logic
// can be tested with in-memory stand-ins (see test/feedback.test.mjs). handler.mjs wires in DynamoDB.

import { createHash, createHmac, createPublicKey, verify, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { validateUsage, usageCounters, USAGE_LIMITS } from './usage.mjs';
import { validateProblem, PROBLEM_LIMITS } from './problem.mjs';

export const APPS = ['backer', 'ceevee', 'golden', 'timebox', 'highturtle-site', 'turtlebox-site'];
// failed_file: an app's report on a file it couldn't read (Golden's "Report it").
export const CATEGORIES = ['feature', 'issue', 'praise', 'other', 'failed_file'];

export const DEFAULT_ORIGINS = [
  'https://highturtle.com', 'https://www.highturtle.com',
  'https://highturtle.ai', 'https://www.highturtle.ai',
  'https://turtlebox.studio', 'https://www.turtlebox.studio',
  'https://backer.live', 'https://www.backer.live',
  'https://ceevee.jobs', 'https://www.ceevee.jobs',
  'https://goldenplan.ai', 'https://www.goldenplan.ai',
  'https://timeboxai.co', 'https://www.timeboxai.co',
];

export const LIMITS = {
  bodyBytes: 16 * 1024,
  message: 5000,
  subject: 120, // a one-line title, such as the summary of a website issue report
  short: 64, // appVersion, platform, locale
  email: 254,
  clockSkewSec: 300,
  perIpPerHour: 20, // signed app submissions
  webPerIpPerHour: 5, // website submissions: a person rarely sends more than one or two
  newInstallsPerIpPerDay: 3, // first submissions from install keys never seen before, per IP
  installSeenSec: 90 * 86400, // how long an install key counts as "seen" after an accepted submission
  webPerDay: 200, // ceiling on accepted website submissions per UTC day, across all IPs
  appPerDay: 1000, // ceiling on accepted signed app submissions per UTC day
  spamLinks: 3, // a website message with this many links or more is stored as status "spam"
  installBodyBytes: 10 * 1024,
  perInstallPerHour: 5,
  perInstallPerDay: 20,
};

// Apps that may sign with a per-install Ed25519 key.
export const INSTALL_APPS = ['backer', 'ceevee', 'golden'];

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const header = (event, name) => {
  const h = event.headers || {};
  return h[name] ?? h[name.toLowerCase()] ?? Object.entries(h).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
};

// Per-install signing: the app makes its own Ed25519 key; x-ht-install is the 32-byte public key in hex.
// Signed text: `<app>.<install>.<timestamp>.<raw body>`.
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
// Ed25519 public keys of small order verify forged signatures (all zeros, for one), so they are refused. A key is
// small order exactly when its y coordinate is one of these five values; y >= p is a non-canonical encoding.
const ED_P = 2n ** 255n - 19n;
const yOf = (hex) => BigInt(`0x${Buffer.from(hex, 'hex').reverse().toString('hex')}`) & ((1n << 255n) - 1n);
const SMALL_ORDER_Y = new Set([0n, 1n, ED_P - 1n,
  yOf('c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a'),
  yOf('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05')]);
export function isWeakInstallKey(hex) {
  const y = yOf(hex);
  return y >= ED_P || SMALL_ORDER_Y.has(y);
}

export function verifyInstall(app, install, timestamp, rawBody, sigHex) {
  if (typeof install !== 'string' || !/^[0-9a-f]{64}$/i.test(install)) return false;
  if (typeof sigHex !== 'string' || !/^[0-9a-f]{128}$/i.test(sigHex)) return false;
  if (isWeakInstallKey(install)) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(install, 'hex')]), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(`${app}.${install.toLowerCase()}.${timestamp}.${rawBody}`), key, Buffer.from(sigHex, 'hex'));
  } catch { return false; }
}

// Practical address check: one @, no spaces or control characters, a dotted domain made of letters, digits and
// hyphens, and a top-level domain of 2+ letters. (Full RFC 5322 allows far more than any mailbox really uses.)
const EMAIL_RE = /^[^\s@"<>()\[\],;:\\\x00-\x1f\x7f]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export function isEmail(v) {
  if (typeof v !== 'string' || v.length > LIMITS.email) return false;
  const [local] = v.split('@');
  return EMAIL_RE.test(v) && local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}

const cleanShort = (v) => (typeof v === 'string' ? v.trim().slice(0, LIMITS.short) : undefined) || undefined;

// Links in a website message: people reporting an issue rarely paste more than one; link spam pastes many.
const LINK_RE = /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\.[a-z]/gi;
export function countLinks(...texts) {
  return texts.reduce((n, t) => n + ((typeof t === 'string' && t.match(LINK_RE)) || []).length, 0);
}

// Cloudflare Turnstile check for website forms. The token comes from the widget on the page; Cloudflare says whether
// a person (not a script) produced it, for which hostname. Returns { success, hostname }.
export const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export function makeTurnstile(secret, fetchFn = globalThis.fetch) {
  return async function verifyHuman(token, ip) {
    const form = new URLSearchParams({ secret, response: token });
    if (ip && ip !== 'unknown') form.set('remoteip', ip);
    try {
      const res = await fetchFn(TURNSTILE_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(3000) });
      const out = await res.json();
      return { success: out.success === true, hostname: out.hostname };
    } catch {
      return { success: false };
    }
  };
}

// Proof of work for website forms (our own, no third party; same shape as the open ALTCHA format). The server hands
// out a challenge: SHA-256(salt + n) for a secret random n below maxnumber, signed with our key. The page finds n by
// trying numbers (about a second of work in a browser) and sends it back with the submission. The server checks the
// signature, the hash and the expiry, and accepts each challenge once. A script can still solve it, but every
// submission then costs it real CPU time, on top of the per-IP and daily limits.
export const POW = { maxNumber: 60000, ttlSec: 30 * 60 };
const sha256 = (t) => createHash('sha256').update(t).digest('hex');
const hmac = (key, t) => createHmac('sha256', key).update(t).digest('hex');
export function makeChallenge(key, nowMs, rand = () => randomBytes(12).toString('hex'), pick = (max) => Math.floor(Math.random() * max)) {
  const salt = `${rand()}?expires=${Math.floor(nowMs / 1000) + POW.ttlSec}`;
  const challenge = sha256(`${salt}${pick(POW.maxNumber)}`);
  return { algorithm: 'SHA-256', challenge, maxnumber: POW.maxNumber, salt, signature: hmac(key, challenge) };
}
// Returns the challenge (for the single-use claim) when the solution is good, else null.
export function checkSolution(key, sol, nowMs) {
  if (!sol || typeof sol !== 'object') return null;
  const { challenge, salt, number, signature } = sol;
  if (typeof challenge !== 'string' || !/^[0-9a-f]{64}$/.test(challenge)) return null;
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return null;
  if (typeof salt !== 'string' || salt.length > 100 || !Number.isInteger(number) || number < 0 || number > POW.maxNumber) return null;
  const expires = Number((salt.match(/[?&]expires=(\d+)$/) || [])[1]);
  if (!expires || expires < nowMs / 1000) return null;
  if (!timingSafeEqual(Buffer.from(hmac(key, challenge), 'hex'), Buffer.from(signature, 'hex'))) return null;
  if (sha256(`${salt}${number}`) !== challenge) return null;
  return challenge;
}

// Returns { ok: true, item } or { ok: false, error }.
export function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'body must be a JSON object' };
  const { app, rating, message, subject, category, email, anonymous, appVersion, platform, locale } = input;
  if (!APPS.includes(app)) return { ok: false, error: `app must be one of ${APPS.join(', ')}` };
  if (rating !== undefined && rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) {
    return { ok: false, error: 'rating must be a whole number from 1 to 5' };
  }
  if (message !== undefined && message !== null && typeof message !== 'string') return { ok: false, error: 'message must be text' };
  const text = (message || '').trim();
  if (text.length > LIMITS.message) return { ok: false, error: `message is longer than ${LIMITS.message} characters` };
  if (!text && (rating === undefined || rating === null)) return { ok: false, error: 'give a rating, a message, or both' };
  if (category !== undefined && category !== null && !CATEGORIES.includes(category)) {
    return { ok: false, error: `category must be one of ${CATEGORIES.join(', ')}` };
  }
  if (subject !== undefined && subject !== null && typeof subject !== 'string') return { ok: false, error: 'subject must be text' };
  const title = (subject || '').trim();
  if (title.length > LIMITS.subject) return { ok: false, error: `subject is longer than ${LIMITS.subject} characters` };
  if (anonymous !== undefined && anonymous !== null && typeof anonymous !== 'boolean') return { ok: false, error: 'anonymous must be true or false' };
  // Anonymous wins: whatever arrives in email is dropped unchecked and never stored. Older app builds don't send the
  // flag, so a missing one means "not anonymous" and an email they send is kept as before.
  let contact;
  if (anonymous !== true && email !== undefined && email !== null && !(typeof email === 'string' && email.trim() === '')) {
    if (typeof email !== 'string' || !isEmail(email.trim())) return { ok: false, error: 'email is not a valid address' };
    contact = email.trim();
  }
  const item = {
    app,
    ...(Number.isInteger(rating) ? { rating } : {}),
    ...(title ? { subject: title } : {}),
    ...(text ? { message: text } : {}),
    category: category || (text ? 'other' : undefined),
    ...(contact ? { email: contact } : {}),
    appVersion: cleanShort(appVersion),
    platform: cleanShort(platform),
    locale: cleanShort(locale),
  };
  for (const k of Object.keys(item)) if (item[k] === undefined) delete item[k];
  return { ok: true, item };
}

// deps: { store: { put(item), hit(key, ttlSec) -> count, claim(key, ttlSec) -> bool, get(key) -> bool (row exists) },
//                  addCounters(pk, { name: amount }) (usage only) },
//         now: () => ms, newId: () => string, origins: string[],
//         verifyHuman: (token, ip) -> { success, hostname }  (optional; when set, website submissions need a Turnstile token),
//         powKey: string (optional; when set, website submissions need a solved proof-of-work challenge, see makeChallenge) }
export function makeApp(deps) {
  const now = deps.now || (() => Date.now());
  const newId = deps.newId || (() => randomUUID());
  const origins = deps.origins || DEFAULT_ORIGINS;
  const perIp = deps.perIpPerHour ?? LIMITS.perIpPerHour;
  const perInstallHour = deps.perInstallPerHour ?? LIMITS.perInstallPerHour;
  const perInstallDay = deps.perInstallPerDay ?? LIMITS.perInstallPerDay;
  const webPerIp = deps.webPerIpPerHour ?? LIMITS.webPerIpPerHour;
  const newInstallsPerIp = deps.newInstallsPerIpPerDay ?? LIMITS.newInstallsPerIpPerDay;
  const webPerDay = deps.webPerDay ?? LIMITS.webPerDay;
  const appPerDay = deps.appPerDay ?? LIMITS.appPerDay;

  // CORS for our websites: the browser may read the answer only when the page's origin is on the allowlist.
  // (Handled here rather than by the HTTP API, so the allowlist lives in one place.)
  const corsHeaders = (event) => {
    const origin = header(event, 'origin');
    return origin && origins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : { vary: 'Origin' };
  };

  return async function handle(event) {
    const res = await route(event);
    res.headers = { ...res.headers, ...corsHeaders(event) };
    return res;
  };

  async function route(event) {
    const method = event.requestContext?.http?.method || event.httpMethod || 'GET';
    const path = event.rawPath || event.path || '/';

    if (method === 'OPTIONS' && path.endsWith('/v1/feedback')) {
      const allowed = origins.includes(header(event, 'origin'));
      return { statusCode: allowed ? 204 : 403, headers: allowed ? {
        'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400',
      } : {}, body: '' };
    }

    if (method === 'GET' && path.endsWith('/health')) return json(200, { ok: true });
    if (method === 'GET' && path.endsWith('/v1/challenge')) {
      if (!deps.powKey) return json(404, { error: 'not found' });
      return json(200, makeChallenge(deps.powKey, now()));
    }
    if (method === 'POST' && path.endsWith('/v1/usage')) return usage(event);
    if (method === 'POST' && path.endsWith('/v1/problem')) return problem(event);
    if (deps.notice) {
      const t = event.queryStringParameters?.t;
      if (method === 'POST' && path.endsWith('/v1/notice')) return notice(event);
      if (method === 'GET' && path.endsWith('/v1/notice/confirm')) return deps.notice.confirm(t);
      // GET from the link in the email; POST from a mail app's one-click unsubscribe (RFC 8058).
      if ((method === 'GET' || method === 'POST') && path.endsWith('/v1/notice/stop')) return deps.notice.stop(t);
    }
    if (method !== 'POST' || !path.endsWith('/v1/feedback')) return json(404, { error: 'not found' });

    let raw = event.body || '';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    const rawBytes = Buffer.byteLength(raw);
    if (rawBytes > LIMITS.bodyBytes) return json(413, { error: 'request is too large' });

    // ---- Who is calling: a signed app, or one of our websites ----
    const sigApp = header(event, 'x-ht-app');
    const sig = header(event, 'x-ht-signature');
    const ts = header(event, 'x-ht-timestamp');
    const install = header(event, 'x-ht-install');
    let source;
    let installId;
    if (install) {
      // Per-install key: proves the sender holds this install's key and the body is unaltered.
      const tsNum = Number(ts);
      if (!INSTALL_APPS.includes(sigApp) || !sig || !Number.isInteger(tsNum)) return json(401, { error: 'unknown app or missing signature' });
      if (rawBytes > LIMITS.installBodyBytes) return json(413, { error: 'request is too large' });
      if (Math.abs(now() / 1000 - tsNum) > LIMITS.clockSkewSec) return json(401, { error: 'timestamp is too far from server time' });
      if (!verifyInstall(sigApp, install, ts, raw, sig)) return json(401, { error: 'bad signature' });
      if (!(await deps.store.claim(`sig#${sig.toLowerCase()}`, 2 * LIMITS.clockSkewSec))) return json(409, { error: 'duplicate request' });
      installId = install.toLowerCase();
      if (deps.blockedInstalls?.has?.(installId)) return json(403, { error: 'install is blocked' });
      source = 'app';
    } else if (sigApp || sig || ts) {
      // Shared per-app HMAC keys are retired; apps must sign with a per-install key.
      return json(401, { error: 'unknown app or missing signature' });
    } else {
      const origin = header(event, 'origin');
      if (!origin || !origins.includes(origin)) return json(403, { error: 'origin not allowed' });
      source = 'web';
    }

    let input;
    try { input = JSON.parse(raw); } catch { return json(400, { error: 'body is not valid JSON' }); }
    // Honeypot: a hidden form field people never fill in. Pretend success so bots learn nothing.
    if (input && typeof input === 'object' && input.hp) return json(201, { id: newId(), createdAt: new Date(now()).toISOString() });

    const v = validate(input);
    if (!v.ok) return json(400, { error: v.error });
    if (source === 'app' && v.item.app !== sigApp) return json(403, { error: 'app does not match the signing key' });

    const ip = event.requestContext?.http?.sourceIp || 'unknown';
    const hour = Math.floor(now() / 3_600_000);
    const day = Math.floor(now() / 86_400_000);
    const ipHash = createHash('sha256').update(`feedback:${ip}`).digest('hex').slice(0, 32);
    const busy = () => json(429, { error: 'too many submissions, try again later' });

    // ---- Website: prove a person sent it (Cloudflare Turnstile), since any script can fake an Origin header ----
    if (source === 'web' && deps.verifyHuman) {
      const token = input.turnstile;
      if (typeof token !== 'string' || !token || token.length > 2048) return json(403, { error: 'human check missing, reload the page and try again' });
      const check = await deps.verifyHuman(token, ip);
      const pageHost = new URL(header(event, 'origin')).hostname;
      if (!check.success || (check.hostname && check.hostname !== pageHost)) {
        return json(403, { error: 'human check failed, reload the page and try again' });
      }
    }

    // ---- Website: a solved proof-of-work challenge, each usable once ----
    if (source === 'web' && deps.powKey) {
      const solved = checkSolution(deps.powKey, input.pow, now());
      if (!solved) return json(403, { error: 'human check failed, reload the page and try again' });
      if (!(await deps.store.claim(`pow#${solved}`, POW.ttlSec + 60))) return json(403, { error: 'human check failed, reload the page and try again' });
    }

    // ---- Per-IP rate limit (hashed IP, hourly bucket, expires on its own); stricter for websites ----
    if (source === 'web') {
      if ((await deps.store.hit(`wip#${ipHash}#${hour}`, 2 * 3600)) > webPerIp) return busy();
    } else if ((await deps.store.hit(`ip#${ipHash}#${hour}`, 2 * 3600)) > perIp) return busy();

    // ---- Per-install rate limit (hour and day buckets) ----
    let newInstall = false;
    if (installId) {
      // Anyone can make a fresh key, so a key we have not seen before also counts against its IP's daily allowance of
      // new installs. A key becomes "seen" only once a submission from it is accepted, so refused keys stay new.
      newInstall = !(await deps.store.get(`iseen#${installId}`));
      if (newInstall && (await deps.store.hit(`inew#${ipHash}#d${day}`, 2 * 86400)) > newInstallsPerIp) return busy();
      const hourCount = await deps.store.hit(`inst#${installId}#h${hour}`, 2 * 3600);
      if (hourCount > perInstallHour) return json(429, { error: 'too many submissions, try again later' });
      const dayCount = await deps.store.hit(`inst#${installId}#d${day}`, 2 * 86400);
      if (dayCount > perInstallDay) return json(429, { error: 'too many submissions, try again later' });
    }

    // ---- Daily ceiling, so a flood from many IPs can't fill the table or the triage ----
    if ((await deps.store.hit(`day#${source}#${day}`, 2 * 86400)) > (source === 'web' ? webPerDay : appPerDay)) return busy();

    // Link-heavy website messages are kept (in case one is real) but marked spam, so the triage and dashboard skip them.
    const spam = source === 'web' && countLinks(v.item.subject, v.item.message) >= LIMITS.spamLinks;
    const createdAt = new Date(now()).toISOString();
    const item = { id: newId(), createdAt, ...v.item, ...(installId ? { installId } : {}), source, status: spam ? 'spam' : 'new' };
    await deps.store.put(item);
    if (newInstall) await deps.store.hit(`iseen#${installId}`, LIMITS.installSeenSec);
    return json(201, { id: item.id, createdAt });
  }

  // Email notice request from a desktop app (see notice.mjs): signed with the install's key, like feedback.
  async function notice(event) {
    let raw = event.body || '';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    if (Buffer.byteLength(raw) > 2048) return json(413, { error: 'request is too large' });
    const sigApp = header(event, 'x-ht-app');
    const sig = header(event, 'x-ht-signature');
    const ts = header(event, 'x-ht-timestamp');
    const install = header(event, 'x-ht-install');
    const tsNum = Number(ts);
    if (!install || !INSTALL_APPS.includes(sigApp) || !sig || !Number.isInteger(tsNum)) return json(401, { error: 'unknown app or missing signature' });
    if (Math.abs(now() / 1000 - tsNum) > LIMITS.clockSkewSec) return json(401, { error: 'timestamp is too far from server time' });
    if (!verifyInstall(sigApp, install, ts, raw, sig)) return json(401, { error: 'bad signature' });
    if (!(await deps.store.claim(`sig#${sig.toLowerCase()}`, 2 * LIMITS.clockSkewSec))) return json(409, { error: 'duplicate request' });
    const installId = install.toLowerCase();
    if (deps.blockedInstalls?.has?.(installId)) return json(403, { error: 'install is blocked' });
    let input;
    try { input = JSON.parse(raw); } catch { return json(400, { error: 'body is not valid JSON' }); }
    if (input?.app !== sigApp) return json(403, { error: 'app does not match the signing key' });
    const ip = event.requestContext?.http?.sourceIp || 'unknown';
    const ipHash = createHash('sha256').update(`notice:${ip}`).digest('hex').slice(0, 32);
    if ((await deps.store.hit(`nip#${ipHash}#${Math.floor(now() / 3_600_000)}`, 2 * 3600)) > perIp) {
      return json(429, { error: 'too many requests, try again later' });
    }
    return deps.notice.request(input, installId);
  }

  // Anonymous usage summary from a desktop app (see usage.mjs). No signature and no install id on purpose: either
  // would identify the computer. Abuse is bounded by the strict schema, the per-IP limit and the API's rate limit.
  async function usage(event) {
    let raw = event.body || '';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    if (Buffer.byteLength(raw) > USAGE_LIMITS.bodyBytes) return json(413, { error: 'request is too large' });
    let input;
    try { input = JSON.parse(raw); } catch { return json(400, { error: 'body is not valid JSON' }); }
    const v = validateUsage(input, now());
    if (!v.ok) return json(400, { error: v.error });

    const ip = event.requestContext?.http?.sourceIp || 'unknown';
    const hour = Math.floor(now() / 3_600_000);
    const ipHash = createHash('sha256').update(`usage:${ip}`).digest('hex').slice(0, 32);
    if ((await deps.store.hit(`uip#${ipHash}#${hour}`, 2 * 3600)) > (deps.usagePerIpPerHour ?? USAGE_LIMITS.perIpPerHour)) {
      return json(429, { error: 'too many summaries, try again later' });
    }

    const day = new Date(now()).toISOString().slice(0, 10);
    await deps.store.addCounters(`${v.summary.app}#${day}`, usageCounters(v.summary));
    return json(202, { ok: true });
  }

  // One failure in an app (see problem.mjs). Unsigned for the same reason as usage.
  async function problem(event) {
    let raw = event.body || '';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    if (Buffer.byteLength(raw) > PROBLEM_LIMITS.bodyBytes) return json(413, { error: 'request is too large' });
    let input;
    try { input = JSON.parse(raw); } catch { return json(400, { error: 'body is not valid JSON' }); }
    const v = validateProblem(input);
    if (!v.ok) return json(400, { error: v.error });
    const ip = event.requestContext?.http?.sourceIp || 'unknown';
    const ipHash = createHash('sha256').update(`problem:${ip}`).digest('hex').slice(0, 32);
    const busy = () => json(429, { error: 'too many problems, try again later' });
    if ((await deps.store.hit(`pip#${ipHash}#${Math.floor(now() / 3_600_000)}`, 2 * 3600)) > PROBLEM_LIMITS.perIpPerHour) return busy();
    if ((await deps.store.hit(`day#problem#${Math.floor(now() / 86_400_000)}`, 2 * 86400)) > PROBLEM_LIMITS.perDay) return busy();
    (deps.log ?? console.log)(JSON.stringify({ problem: v.problem }));
    return json(202, { ok: true });
  }
}

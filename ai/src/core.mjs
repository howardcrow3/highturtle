// Turtle AI: signing, licences, entitlement, credits, rate limits and the Bedrock call shape.
// No AWS imports here, so the logic can be tested with in-memory stand-ins (see test/ai.test.mjs).
// handler.mjs wires in DynamoDB, Bedrock, SSM and Secrets Manager. API contract: ../README.md.

import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

export const APPS = ['golden', 'ceevee'];

// Bedrock ids (US cross-region inference profiles) and list prices in USD per 1M tokens.
// Both can be overridden from the environment (MODEL_<KEY>_ID / MODEL_<KEY>_PRICE="in,out") once
// the Bedrock pricing page is confirmed for launch.
export const MODELS = {
  haiku: { id: 'us.anthropic.claude-haiku-5-5', inPerM: 0.10, outPerM: 0.50 },
  sonnet: { id: 'us.anthropic.claude-sonnet-5-5', inPerM: 2.00, outPerM: 10.00 },
  nova: { id: 'us.amazon.nova-lite-v1:0', inPerM: 0.06, outPerM: 0.24 },
};

// Task name -> model for "standard" and "best" quality, and the output cap.
const t = (standard, best, maxTokens) => ({ standard, best, maxTokens });
export const TASKS = {
  'golden.chat': t('haiku', 'sonnet', 1200),
  'golden.whatif': t('haiku', 'sonnet', 1200),
  'golden.ask_route': t('haiku', 'sonnet', 1200),
  'golden.explain': t('haiku', 'sonnet', 1200),
  'golden.suggest_assumptions': t('haiku', 'sonnet', 1200),
  'golden.categorize': t('nova', 'nova', 1500),
  'golden.name_statement': t('nova', 'nova', 1500),
  'ceevee.tailor_resume': t('sonnet', 'sonnet', 2500),
  'ceevee.write_cover_letter': t('sonnet', 'sonnet', 2500),
  'ceevee.import_resume': t('haiku', 'haiku', 2000),
  'ceevee.extract_posting': t('haiku', 'haiku', 2000),
  'ceevee.score_match': t('haiku', 'sonnet', 1200),
  'ceevee.label_email': t('haiku', 'sonnet', 1200),
  'ceevee.draft_reply': t('haiku', 'sonnet', 1200),
  'ceevee.interview_questions': t('haiku', 'sonnet', 1200),
  'ceevee.interview_feedback': t('haiku', 'sonnet', 1200),
  'ceevee.chat': t('haiku', 'sonnet', 1200),
};

export const LIMITS = {
  bodyBytes: 200 * 1024,
  inputTokens: 32_000, // estimated from bytes, see estimateTokens
  messages: 100,
  clockSkewSec: 300,
  perInstallPerMinute: 10,
  perInstallConcurrent: 3,
  paidCredits: 1000,
  investorCredits: 2000, // Golden Investor: double Golden Pro (Howard, 2026-12-19)
  trialCredits: 100, // enough for one job application: a tailored resume, a cover letter and a little chat (Howard, 2026-12-24)
  trialMonthlyCredits: 50_000, // all trial use together, a month: $50. Override with TRIAL_MONTHLY_CREDITS.
  sessionSec: 3600,
  newsPerInstallPerDay: 10, // new company news lookups; asking again for one already started is free
  newsPerDay: 150, // all installs together, so one person making install keys can't use up the month in a day
};

// Apps that may ask for company news. BlackUmber holds the news key and each app's monthly limit.
export const NEWS_APPS = ['ceevee'];

export const CREDIT_USD = 0.001;

export const TASK_SYSTEM = 'You are a component inside a desktop app. Answer with a single JSON value that matches the JSON Schema '
  + 'given below, and nothing else: no prose, no code fences. If the input does not allow a good answer, still return JSON '
  + 'that matches the schema, using the schema\'s way of saying "unknown" or "none" where it has one.';

// ---------- small helpers ----------

export class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new HttpError(status, code, message); };

export const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});
const errorBody = (e) => json(e.status, { error_code: e.code, error: e.message });

const header = (event, name) => {
  const h = event.headers || {};
  const lower = name.toLowerCase();
  return h[lower] ?? Object.entries(h).find(([k]) => k.toLowerCase() === lower)?.[1];
};

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const accountHash = (customerId) => sha(`turtle-ai:${customerId}`).slice(0, 16);

// Cautious token estimate (English runs about 4 bytes a token, numbers and JSON nearer 2). Used for the
// reservation and the size limit; the charge itself uses Bedrock's real token counts.
export const estimateTokens = (text) => Math.ceil(Buffer.byteLength(text || '') / 2);

// ---------- per-install signing (same scheme as the feedback service) ----------

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const ed25519Key = (raw32) => createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw32]), format: 'der', type: 'spki' });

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
    return verify(null, Buffer.from(`${app}.${install.toLowerCase()}.${timestamp}.${rawBody}`),
      ed25519Key(Buffer.from(install, 'hex')), Buffer.from(sigHex, 'hex'));
  } catch { return false; }
}

// ---------- app licences ----------

// Both apps use base64url(json).base64url(Ed25519 signature over the json bytes).
function openSigned(token, publicKeyRaw) {
  if (typeof token !== 'string' || token.length > 4096 || !publicKeyRaw) return null;
  const [body, sig, extra] = token.trim().split('.');
  if (!body || !sig || extra !== undefined) return null;
  try {
    const bytes = Buffer.from(body, 'base64url');
    const ok = verify(null, bytes, ed25519Key(publicKeyRaw), Buffer.from(sig, 'base64url'));
    return ok ? JSON.parse(bytes.toString('utf8')) : null;
  } catch { return null; }
}

// Golden: the licence's buyer field is the Paddle customer id.
export function readGoldenLicence(token, publicKeyB64url) {
  const key = publicKeyB64url ? Buffer.from(publicKeyB64url.trim(), 'base64url') : null;
  if (!key || key.length !== 32) return null;
  const p = openSigned(token, key);
  if (!p || p.product !== 'golden' || typeof p.buyer !== 'string' || !/^ctm_[a-z0-9]+$/i.test(p.buyer)) return null;
  return { customerId: p.buyer };
}

// CeeVee: an activation token names the licence key; the billing mirror maps it to a customer.
export function readCeeveeLicence(token, publicKeyHex) {
  if (!publicKeyHex || !/^[0-9a-f]{64}$/i.test(publicKeyHex.trim())) return null;
  const c = openSigned(token, Buffer.from(publicKeyHex.trim(), 'hex'));
  if (!c || c.kind !== 'license' || typeof c.key !== 'string' || !c.key) return null;
  return { licenseKey: c.key };
}

// ---------- entitlement ----------

const GRANTS = new Set(['active', 'trialing', 'past_due']); // billing/src/access.mjs, past_due policy "grant"

// subscriptions: rows from highturtle-billing-subscriptions. Returns 'golden-investor', 'turtle-ai' (Golden Pro),
// 'turtle-ai-ceevee' or null. prices.goldenInvestor (optional) holds the Golden Investor prices.
// Each app has its own Turtle AI add-on (Howard, 2026-12-14): Golden's prices give Turtle AI in Golden only, and
// CeeVee's prices in CeeVee only. Someone who wants it in both buys both.
export function planFor(app, subscriptions, prices) {
  const mine = app === 'ceevee' ? prices.ceevee : prices.golden;
  const investor = app === 'ceevee' ? new Set() : (prices.goldenInvestor || new Set());
  const plan = app === 'ceevee' ? 'turtle-ai-ceevee' : 'turtle-ai';
  let found = null;
  for (const s of subscriptions || []) {
    if (!GRANTS.has(s.status)) continue;
    const owned = new Set([s.price_id, ...(s.items || []).map((i) => i.price_id ?? i.price?.id)].filter(Boolean));
    if ([...owned].some((p) => investor.has(p))) return 'golden-investor';
    if ([...owned].some((p) => mine.has(p))) found = plan;
  }
  return found;
}

// ---------- session tokens (HMAC, bound to app and install) ----------

export function signSession(key, claims) {
  const body = b64url(JSON.stringify(claims));
  return `${body}.${b64url(createHmac('sha256', key).update(body).digest())}`;
}

export function readSession(key, token, nowSec) {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const want = createHmac('sha256', key).update(body).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return c.exp > nowSec ? c : null;
  } catch { return null; }
}

// ---------- credits ----------

export const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
export const nextMonthStart = (ms) => {
  const d = new Date(ms);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().replace('.000Z', 'Z');
};

export const creditsFor = (model, inputTokens, outputTokens) =>
  Math.max(1, Math.ceil(((inputTokens * model.inPerM + outputTokens * model.outPerM) / 1e6) / CREDIT_USD - 1e-9));

// The usage row a plan draws on: one per month for paid plans, one for life for the trial.
export function bucketFor(plan, customerId, ms) {
  // A CeeVee install with no licence yet (the 14-day trial): one grant per install key, for life.
  if (plan === 'trial-install') return { key: `ceevee-install#${customerId}#trial`, limit: LIMITS.trialCredits, resetsAt: null };
  if (plan === 'trial') return { key: `${customerId}#trial`, limit: LIMITS.trialCredits, resetsAt: null };
  // Each add-on has its own 1,000 credits; Golden's keeps the original key so this month's count carries on.
  // Golden Investor shares Golden's row, so an upgrade mid-month keeps the month's count and just raises the cap.
  const app = plan === 'turtle-ai-ceevee' ? 'ceevee#' : '';
  const limit = plan === 'golden-investor' ? LIMITS.investorCredits : LIMITS.paidCredits;
  return { key: `${customerId}#${app}${monthOf(ms)}`, limit, resetsAt: nextMonthStart(ms) };
}
export const isTrial = (plan) => plan === 'trial' || plan === 'trial-install';
// Every trial draws on this too, so trial spend as a whole stays under a monthly cap whatever the number of installs.
export const trialPool = (ms, limit = LIMITS.trialMonthlyCredits) => ({ key: `trial-pool#${monthOf(ms)}`, limit, resetsAt: nextMonthStart(ms) });
const meter = (bucket, used) => ({ used, limit: bucket.limit, resetsAt: bucket.resetsAt });

// ---------- request validation ----------

function checkTask(app, name) {
  const task = typeof name === 'string' && Object.hasOwn(TASKS, name) ? TASKS[name] : null;
  if (!task) fail(400, 'TASK', 'unknown task');
  if (!name.startsWith(`${app}.`)) fail(400, 'TASK', 'task belongs to another app');
  return task;
}
const quality = (q) => (q === 'best' ? 'best' : 'standard');

export function validateTask(app, input) {
  if (!input || typeof input !== 'object') fail(400, 'BAD_REQUEST', 'body must be a JSON object');
  const task = checkTask(app, input.task);
  if (typeof input.prompt !== 'string' || !input.prompt.trim()) fail(400, 'BAD_REQUEST', 'prompt is required');
  if (input.schema !== undefined && (typeof input.schema !== 'object' || input.schema === null)) fail(400, 'BAD_REQUEST', 'schema must be a JSON Schema object');
  const schemaText = input.schema ? JSON.stringify(input.schema) : '';
  const system = schemaText ? `${TASK_SYSTEM}\n\nJSON Schema:\n${schemaText}` : TASK_SYSTEM;
  const inTokens = estimateTokens(input.prompt) + estimateTokens(system);
  if (inTokens > LIMITS.inputTokens) fail(413, 'TOO_LARGE', 'prompt is too long');
  return { task, modelKey: task[quality(input.quality)], system, messages: [{ role: 'user', content: input.prompt }], inTokens };
}

export function validateChat(app, input) {
  if (!input || typeof input !== 'object') fail(400, 'BAD_REQUEST', 'body must be a JSON object');
  const task = checkTask(app, input.task);
  const { messages } = input;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > LIMITS.messages) fail(400, 'BAD_REQUEST', `messages must be a list of 1 to ${LIMITS.messages}`);
  for (const [i, m] of messages.entries()) {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim()) fail(400, 'BAD_REQUEST', 'each message needs a role (user or assistant) and text');
    if (i > 0 && messages[i - 1].role === m.role) fail(400, 'BAD_REQUEST', 'messages must alternate between user and assistant');
  }
  if (messages[0].role !== 'user' || messages.at(-1).role !== 'user') fail(400, 'BAD_REQUEST', 'messages must start and end with the user');
  if (input.system !== undefined && typeof input.system !== 'string') fail(400, 'BAD_REQUEST', 'system must be text');
  const system = input.system?.trim() || undefined;
  const inTokens = messages.reduce((n, m) => n + estimateTokens(m.content), estimateTokens(system));
  if (inTokens > LIMITS.inputTokens) fail(413, 'TOO_LARGE', 'conversation is too long');
  return { task, modelKey: task[quality(input.quality)], system, messages, inTokens };
}

// ---------- company news ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEWS_FIELDS = new Set(['request_id', 'name', 'website', 'months', 'max_stories']);
const NEWS_KINDS = new Set(['product', 'growth', 'money', 'people', 'layoffs', 'legal', 'other']);

// Only a company's name and website may pass. Any other field is refused, so nothing about a person slips through.
export function validateNews(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'BAD_REQUEST', 'body must be a JSON object');
  if (Object.keys(input).some((k) => !NEWS_FIELDS.has(k))) fail(400, 'BAD_REQUEST', 'only a company name and website can be sent');
  if (typeof input.request_id !== 'string' || !UUID.test(input.request_id)) fail(400, 'BAD_REQUEST', 'request_id must be a UUID');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120) fail(400, 'BAD_REQUEST', 'name must be 1 to 120 characters');
  const out = { name };
  if (input.website) {
    let u = null;
    try { u = new URL(input.website); } catch { /* refused below */ }
    if (!u || !['http:', 'https:'].includes(u.protocol) || u.username || u.password) fail(400, 'BAD_REQUEST', 'website must be a web address');
    out.website = `${u.origin}/`; // never a longer address, which could say more than which company it is
  }
  for (const [k, max] of [['months', 12], ['max_stories', 5]]) {
    if (input[k] === undefined) continue;
    if (!Number.isInteger(input[k]) || input[k] < 1 || input[k] > max) fail(400, 'BAD_REQUEST', `${k} must be 1 to ${max}`);
    out[k] = input[k];
  }
  return out;
}

// BlackUmber sees a different id for each install, so no install can read a lookup another one started.
export const newsRequestId = (install, requestId) => {
  const h = sha(`company-news:${install}:${requestId.toLowerCase()}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const webLink = (v) => (typeof v === 'string' && v.length <= 2000 && /^https?:\/\//i.test(v) ? v : '');

// Passes on only the fields apps know. A story without a working link is left out.
export function readNews(body) {
  const stories = (Array.isArray(body?.stories) ? body.stories : []).map((s) => ({
    headline: text(s?.headline, 200),
    summary: text(s?.summary, 600),
    date: text(s?.date, 10),
    kind: NEWS_KINDS.has(s?.kind) ? s.kind : 'other',
    sources: (Array.isArray(s?.sources) ? s.sources : []).map((a) => ({
      title: text(a?.title, 300), outlet: text(a?.outlet, 100), url: webLink(a?.url), date: text(a?.date, 10),
      from: a?.from === 'press_page' ? 'press_page' : 'search',
    })).filter((a) => a.url).slice(0, 8),
  })).filter((s) => s.headline && s.sources.length).slice(0, 5);
  return {
    status: 'ready', as_of: text(body?.as_of, 30),
    company: { name: text(body?.company?.name, 120), website: webLink(body?.company?.website), press_page: webLink(body?.company?.press_page) },
    stories, note: text(body?.note, 40),
  };
}

// ---------- the app ----------

// deps:
//   now() -> ms
//   mode() -> 'on' | 'paid-only' | 'off'
//   keys() -> { session: Buffer|string, origin?: string }      (origin: the header CloudFront adds)
//   licenceKeys: { golden: base64url, ceevee: hex }
//   prices: { golden: Set, ceevee: Set }
//   billing: { subscriptions(customerId) -> rows, ceeveeLicence(key) -> row|null, transaction(id) -> row|null }
//   limits: { hit(key, ttlSec) -> n, claim(key, ttlSec) -> bool, add(key, delta, ttlSec) -> n }
//   usage: { reserve(key, amount, limit) -> used|null, adjust(key, delta) -> used, get(key) -> used }
//   bedrock: { converse(req) -> { text, inputTokens, outputTokens },
//              stream(req) -> async iterable of { text } | { inputTokens, outputTokens } }
//   models: MODELS-shaped map
//   news(app, body) -> { status, body } | null     (null: company news is not set up)
//   log(obj)
export function makeApp(deps) {
  const now = deps.now || (() => Date.now());
  const models = deps.models || MODELS;
  const log = deps.log || ((o) => console.log(JSON.stringify(o)));

  async function authenticate(event, raw) {
    const app = header(event, 'x-ht-app');
    const install = header(event, 'x-ht-install');
    const ts = header(event, 'x-ht-timestamp');
    const sig = header(event, 'x-ht-signature');
    if (!APPS.includes(app) || !install || !sig || !/^\d+$/.test(ts || '')) fail(401, 'SIGNATURE', 'unknown app or missing signature');
    if (Math.abs(now() / 1000 - Number(ts)) > LIMITS.clockSkewSec) fail(401, 'SIGNATURE', 'timestamp is too far from server time; check the computer clock');
    if (!verifyInstall(app, install, ts, raw, sig)) fail(401, 'SIGNATURE', 'bad signature');
    if (!(await deps.limits.claim(`sig#${sig.toLowerCase()}`, 2 * LIMITS.clockSkewSec))) fail(401, 'SIGNATURE', 'this request was already used');
    return { app, install: install.toLowerCase() };
  }

  async function session(event, who) {
    const auth = header(event, 'authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const c = readSession((await deps.keys()).session, token, Math.floor(now() / 1000));
    if (!c || c.app !== who.app || c.install !== who.install) fail(401, 'TOKEN', 'session expired or for another install; start a new session');
    return c;
  }

  async function customerFor(app, licence) {
    if (app === 'golden') {
      const g = readGoldenLicence(licence, deps.licenceKeys.golden);
      if (!g) fail(403, 'LICENCE', 'licence is not valid for Golden');
      return g.customerId;
    }
    const c = readCeeveeLicence(licence, deps.licenceKeys.ceevee);
    if (!c) fail(403, 'LICENCE', 'licence is not valid for CeeVee');
    const row = await deps.billing.ceeveeLicence(c.licenseKey);
    if (!row || row.status !== 'active' || !row.transaction_id) fail(403, 'LICENCE', 'licence is not active');
    const txn = await deps.billing.transaction(row.transaction_id);
    if (!txn?.customer_id) fail(403, 'LICENCE', 'licence has no customer on record');
    return txn.customer_id;
  }

  // Paid plan if the billing mirror shows one; otherwise the trial while it has credits left.
  async function resolvePlan(app, customerId) {
    const paid = planFor(app, await deps.billing.subscriptions(customerId), deps.prices);
    if (paid) return paid;
    const trial = bucketFor('trial', customerId, now());
    const used = await deps.usage.get(trial.key);
    if (used >= trial.limit) fail(402, 'NO_PLAN', 'the free trial is used up; Turtle AI needs a subscription');
    return 'trial';
  }

  // A CeeVee install with no licence gets its own small trial, once per install key.
  async function resolveInstallTrial(install) {
    const bucket = bucketFor('trial-install', install, now());
    if ((await deps.usage.get(bucket.key)) >= bucket.limit) fail(402, 'NO_PLAN', 'the free trial credits for this computer are used up; Turtle AI needs a subscription');
    return 'trial-install';
  }
  const poolFor = () => trialPool(now(), deps.trialMonthlyCredits ?? LIMITS.trialMonthlyCredits);

  function checkMode(mode, plan) {
    if (mode === 'off') fail(503, 'PAUSED', 'Turtle AI is paused; using this computer instead');
    if (mode === 'paid-only' && isTrial(plan)) fail(503, 'PAUSED', 'Turtle AI trials are paused for now');
  }

  // In-flight count per install, in 5-minute windows (longer than the Lambda timeout). A count left behind by a
  // crashed or timed-out call disappears when the window rolls over, so an install can never be locked out.
  async function rateLimit(install) {
    const minute = Math.floor(now() / 60_000);
    if ((await deps.limits.hit(`rate#${install}#${minute}`, 120)) > LIMITS.perInstallPerMinute) fail(429, 'RATE', 'too many requests; try again in a minute');
    const key = `busy#${install}#${Math.floor(now() / 300_000)}`;
    const running = await deps.limits.add(key, 1, 900);
    if (running > LIMITS.perInstallConcurrent) {
      await deps.limits.add(key, -1, 900);
      fail(429, 'RATE', 'too many requests at once');
    }
    return () => deps.limits.add(key, -1, 900).catch(() => {});
  }

  // Plan and bucket for a live session. The plan is re-read on every session, not every call.
  async function reserve(sess, req) {
    const model = models[req.modelKey];
    const worst = creditsFor(model, req.inTokens, req.task.maxTokens);
    const bucket = bucketFor(sess.plan, sess.cust, now());
    // Trials count against the monthly pool first, so a full pool never leaves a stray reservation on the install.
    const pool = isTrial(sess.plan) ? poolFor() : null;
    if (pool && (await deps.usage.reserve(pool.key, worst, pool.limit)) === null) fail(402, 'CREDITS', 'free trial AI is full for this month; using this computer');
    const used = await deps.usage.reserve(bucket.key, worst, bucket.limit);
    if (used === null) {
      if (pool) await deps.usage.adjust(pool.key, -worst).catch(() => {});
      fail(402, 'CREDITS', isTrial(sess.plan) ? 'the free trial is used up' : 'this month\'s cloud credits are used up');
    }
    return { model, worst, bucket, pool, app: sess.app, plan: sess.plan };
  }
  // Charges what Bedrock actually reports, even when that is above the reservation (token estimates are rough).
  async function settle(r, inputTokens, outputTokens) {
    const credits = creditsFor(r.model, inputTokens || 0, outputTokens || 0);
    const used = await deps.usage.adjust(r.bucket.key, credits - r.worst);
    if (r.pool) await deps.usage.adjust(r.pool.key, credits - r.worst).catch(() => {});
    // One small row per day, app and kind (trial or paid): what the High Turtle dashboard's AI spend tab reads. No content.
    await deps.spend?.({ day: new Date(now()).toISOString().slice(0, 10), app: r.app, kind: isTrial(r.plan) ? 'trial' : 'paid', credits })?.catch?.(() => {});
    return { usage: { inputTokens, outputTokens, credits }, credits: meter(r.bucket, used) };
  }
  const refund = (r) => Promise.all([
    deps.usage.adjust(r.bucket.key, -r.worst).catch(() => {}),
    r.pool ? deps.usage.adjust(r.pool.key, -r.worst).catch(() => {}) : null,
  ]);

  // Needs no plan and no credits: the install's signature is enough. The app asks again with the same request_id
  // until the lookup is ready, and only the first ask counts.
  async function companyNews(who, input) {
    if (!NEWS_APPS.includes(who.app)) fail(403, 'NEWS_OFF', 'company news is not available in this app');
    const req = validateNews(input);
    const minute = Math.floor(now() / 60_000);
    if ((await deps.limits.hit(`news-rate#${who.install}#${minute}`, 120)) > 30) fail(429, 'RATE', 'too many requests; try again in a minute');
    const id = newsRequestId(who.install, input.request_id);
    if (await deps.limits.claim(`news#${id}`, 86_400)) {
      const day = new Date(now()).toISOString().slice(0, 10);
      const over = (await deps.limits.hit(`news-day#${who.install}#${day}`, 172_800)) > LIMITS.newsPerInstallPerDay
        || (await deps.limits.hit(`news-all#${day}`, 172_800)) > LIMITS.newsPerDay;
      if (over) {
        await deps.limits.add(`news-over#${id}`, 1, 86_400);
        fail(429, 'NEWS_LIMIT', 'no more company news today; try again tomorrow');
      }
    } else if ((await deps.limits.add(`news-over#${id}`, 0, 86_400)) > 0) {
      fail(429, 'NEWS_LIMIT', 'no more company news today; try again tomorrow'); // refused before, so asking again changes nothing
    }
    let out;
    try { out = await deps.news?.(who.app, { request_id: id, ...req }); } catch { fail(502, 'NEWS', 'company news did not answer; try again later'); }
    if (!out) fail(503, 'NEWS_OFF', 'company news is not available yet');
    if (out.status === 200 && out.body?.status === 'ready') return json(200, readNews(out.body));
    if (out.status === 202) return json(202, { status: 'working', retry_after: Math.min(30, Math.max(2, Number(out.body?.retry_after) || 5)) });
    if (out.status === 429) fail(429, 'NEWS_LIMIT', 'company news is used up for this month');
    return fail(502, 'NEWS', 'company news did not answer; try again later');
  }

  const bedrockRequest = (req, model) => ({ modelId: model.id, system: req.system, messages: req.messages, maxTokens: req.task.maxTokens });

  return async function handle(event) {
    const started = now();
    const method = event.requestContext?.http?.method || 'GET';
    const path = (event.rawPath || '/').replace(/\/+$/, '');
    let ctx = { path };
    try {
      const mode = await deps.mode();
      const keys = await deps.keys();
      // The Function URL is only for CloudFront, which adds this header.
      if (keys.origin && header(event, 'x-ht-origin') !== keys.origin) fail(403, 'FORBIDDEN', 'use https://ai.turtlebox.studio');

      if (method === 'GET' && path === '/v1/health') return json(200, { ok: true, mode });

      let raw = event.body || '';
      if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
      if (Buffer.byteLength(raw) > LIMITS.bodyBytes) fail(413, 'TOO_LARGE', 'request is too large');
      const route = `${method} ${path}`;
      if (!['POST /v1/session', 'POST /v1/task', 'POST /v1/chat', 'POST /v1/company-news', 'GET /v1/usage'].includes(route)) fail(404, 'NOT_FOUND', 'not found');

      const who = await authenticate(event, raw);
      ctx.app = who.app;
      let input = {};
      if (method === 'POST') {
        try { input = JSON.parse(raw); } catch { fail(400, 'BAD_REQUEST', 'body is not valid JSON'); }
      }

      if (route === 'POST /v1/session') {
        if (mode === 'off') fail(503, 'PAUSED', 'Turtle AI is paused; using this computer instead');
        // CeeVee without a licence is a trial install; every other app needs its licence.
        const noLicence = who.app === 'ceevee' && !input?.licence;
        const cust = noLicence ? who.install : await customerFor(who.app, input?.licence);
        ctx.account = accountHash(cust);
        const plan = noLicence ? await resolveInstallTrial(who.install) : await resolvePlan(who.app, cust);
        checkMode(mode, plan);
        if (isTrial(plan) && (await deps.usage.get(poolFor().key)) >= poolFor().limit) fail(402, 'CREDITS', 'free trial AI is full for this month; using this computer');
        const exp = Math.floor(now() / 1000) + LIMITS.sessionSec;
        const token = signSession(keys.session, { app: who.app, install: who.install, cust, plan, exp });
        const bucket = bucketFor(plan, cust, now());
        return json(200, {
          token, expiresAt: new Date(exp * 1000).toISOString().replace('.000Z', 'Z'), plan,
          credits: meter(bucket, await deps.usage.get(bucket.key)),
        });
      }

      if (route === 'POST /v1/company-news') {
        if (mode === 'off') fail(503, 'PAUSED', 'company news is paused');
        const res = await companyNews(who, input);
        log({ ...ctx, status: res.statusCode, ms: now() - started }); // never the company's name
        return res;
      }

      const sess = await session(event, who);
      ctx.account = accountHash(sess.cust);
      checkMode(mode, sess.plan);

      if (route === 'GET /v1/usage') {
        const bucket = bucketFor(sess.plan, sess.cust, now());
        return json(200, { plan: sess.plan, credits: meter(bucket, await deps.usage.get(bucket.key)) });
      }

      const req = route === 'POST /v1/task' ? validateTask(who.app, input) : validateChat(who.app, input);
      ctx.task = input.task;
      const done = await rateLimit(who.install);
      let r;
      try {
        r = await reserve(sess, req);
      } catch (e) { await done(); throw e; }
      ctx.model = req.modelKey;

      if (route === 'POST /v1/task') {
        try {
          const out = await deps.bedrock.converse(bedrockRequest(req, r.model));
          const s = await settle(r, out.inputTokens, out.outputTokens);
          ctx = { ...ctx, ...s.usage };
          return json(200, { text: out.text, model: req.modelKey, ...s });
        } catch (e) {
          await refund(r);
          if (e instanceof HttpError) throw e;
          ctx.bedrockError = e?.name;
          fail(502, 'MODEL', 'the AI model did not answer; try again or use this computer');
        } finally { await done(); }
      }

      // Streaming chat. The first Bedrock event is read before answering, so a model that fails up front
      // (throttled, no access) gets a plain 502 the app can fall back on; later failures end with an error line.
      let iter; let first;
      try {
        iter = deps.bedrock.stream(bedrockRequest(req, r.model))[Symbol.asyncIterator]();
        first = await iter.next();
      } catch (e) {
        await refund(r);
        await done();
        ctx.bedrockError = e?.name;
        fail(502, 'MODEL', 'the AI model did not answer; try again or use this computer');
      }
      const stream = (async function* chat() {
        let inputTokens = 0; let outputTokens = 0; let settled = false; let sent = '';
        try {
          for (let step = first; !step.done; step = await iter.next()) {
            const part = step.value;
            if (part.text) { sent += part.text; yield `${JSON.stringify({ type: 'delta', text: part.text })}\n`; }
            if (part.inputTokens !== undefined) { inputTokens = part.inputTokens; outputTokens = part.outputTokens; }
          }
          const s = await settle(r, inputTokens, outputTokens);
          settled = true;
          yield `${JSON.stringify({ type: 'done', model: req.modelKey, ...s })}\n`;
          log({ ...ctx, status: 200, inputTokens, outputTokens, credits: s.usage.credits, ms: now() - started });
        } catch (e) {
          log({ ...ctx, status: 502, bedrockError: e?.name, ms: now() - started });
          yield `${JSON.stringify({ type: 'error', error_code: 'MODEL', error: 'the AI model stopped answering; try again or use this computer' })}\n`;
        } finally {
          // Also runs when the app disconnects mid-reply. Charge what was used, never the whole reservation.
          if (!settled) {
            iter.return?.().catch?.(() => {});
            if (inputTokens) await settle(r, inputTokens, outputTokens).catch(() => {});
            else if (sent) await settle(r, req.inTokens, estimateTokens(sent)).catch(() => {});
            else await refund(r);
          }
          await done();
        }
      })();
      return { statusCode: 200, headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' }, stream };
    } catch (e) {
      if (!(e instanceof HttpError)) {
        log({ ...ctx, status: 500, error: e?.name || 'Error', ms: now() - started });
        return json(500, { error_code: 'SERVER', error: 'server error' });
      }
      log({ ...ctx, status: e.status, error_code: e.code, ms: now() - started });
      return errorBody(e);
    } finally {
      if (ctx.inputTokens !== undefined) log({ ...ctx, status: 200, ms: now() - started });
    }
  };
}

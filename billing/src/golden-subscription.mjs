// What the Golden app asks about a subscription (Settings > License in howardcrow3/golden), and moving Pro to Investor
// on the same subscription so nobody ever pays for both.
//   POST /api/billing/golden/subscription     {license}                -> 200 {subscription | null, license | null}
//   POST /api/billing/golden/upgrade/preview  {license}                -> 200 {due_now_cents, next_payment_cents, ...}; charges nothing
//   POST /api/billing/golden/upgrade          {license, due_now_cents} -> 200 {license} | 402 payment_failed | 409 price_changed, cannot_upgrade
// The licence key is the credential: its signature is checked before anything is looked up, and the customer comes only
// from inside it. Answers carry no name, email or card. Keys are never logged.

import { createPublicKey, verify } from 'node:crypto';
import { goldenPublicKey, issueGoldenToken } from './golden.mjs';
import { ownsGoldenApp } from './golden-fulfillment.mjs';

const PREFIX = '/api/billing/golden/';
// Paddle prorates by the minute, so the amount can move a few cents while someone reads it. More than this is refused.
const DRIFT_CENTS = 5;

const json = (status, obj) => ({
  statusCode: status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(obj),
});

export const isGoldenPath = (path) => path.startsWith(PREFIX);

function parseBody(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '';
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/** The payload of a key this service signed, or null. */
export async function readGoldenToken(seed, token) {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts.map((p) => Buffer.from(p, 'base64url'));
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: await goldenPublicKey(seed) }, format: 'jwk' });
  try {
    if (!verify(null, body, key, sig)) return null;
    const p = JSON.parse(body.toString('utf8'));
    return p?.product === 'golden' ? p : null;
  } catch { return null; }
}

const day = (t) => (t ? String(t).slice(0, 10) : null);
const cents = (v) => (v !== null && v !== undefined && /^-?\d+$/.test(String(v)) ? Number(v) : null);
const RANK = { active: 0, trialing: 1, past_due: 2, paused: 3, canceled: 4 };
const PAID = ['active', 'trialing'];

export function makeGoldenApi({ cfg, store, paddle, log = () => {}, now = () => new Date() }) {
  const plans = new Map([
    [cfg.goldenPlaidPriceId, { plan: 'pro', interval: 'month', investor: cfg.goldenInvestorPriceId }],
    [cfg.goldenPlaidYearlyPriceId, { plan: 'pro', interval: 'year', investor: cfg.goldenInvestorYearlyPriceId }],
    [cfg.goldenInvestorPriceId, { plan: 'investor', interval: 'month' }],
    [cfg.goldenInvestorYearlyPriceId, { plan: 'investor', interval: 'year' }],
  ].filter(([id]) => id));

  /** Which Golden plan a list of price ids pays for; Investor wins. */
  function planOf(priceIds) {
    const found = priceIds.map((id) => plans.get(id)).filter(Boolean);
    return found.find((p) => p.plan === 'investor') || found[0] || null;
  }
  const rowPlan = (row) => planOf((row.items || []).map((i) => i.price_id));
  const livePlan = (sub) => planOf((sub.items || []).map((i) => i.price?.id));

  /** The customer's Golden subscription that counts: running before stopped, Investor before Pro, newest first. */
  async function findRow(customerId) {
    const rows = (await store.listSubscriptions(customerId)).filter(rowPlan);
    const rank = (r) => RANK[r.status] ?? 9;
    return rows.sort((a, b) => rank(a) - rank(b)
      || (rowPlan(a).plan === 'investor' ? 0 : 1) - (rowPlan(b).plan === 'investor' ? 0 : 1)
      || String(b.current_period_ends_at || b.canceled_at || '').localeCompare(String(a.current_period_ends_at || a.canceled_at || '')))[0] || null;
  }

  const canUpgrade = (sub) => {
    const p = livePlan(sub);
    return sub.status === 'active' && !sub.scheduledChange && p?.plan === 'pro' && !!p.investor;
  };

  /** Everything the app shows. `next` is the payment Paddle will take, when Paddle could be asked. */
  function describe({ plan, status, nextBilledAt, change, canceledAt, next, currency, upgrade }) {
    const stopping = change === 'canceled' ? canceledAt : change;
    const coming = PAID.includes(status) && !stopping;
    return {
      plan: plan.plan, interval: plan.interval, status,
      next_payment_on: coming ? day(nextBilledAt) : null,
      next_payment_cents: coming ? next : null,
      currency: currency ?? null,
      ends_on: day(stopping),
      can_upgrade: upgrade,
    };
  }

  // A scheduled resume isn't an ending; a cancel or pause is.
  const endOf = (status, action, at) => (status === 'canceled' ? 'canceled' : action === 'cancel' || action === 'pause' ? at : null);

  const fromRow = (row) => describe({
    plan: rowPlan(row), status: row.status, nextBilledAt: row.next_billed_at, canceledAt: row.canceled_at,
    change: endOf(row.status, row.scheduled_change_action, row.scheduled_change_at), next: null, upgrade: false,
  });
  const fromLive = (sub) => describe({
    plan: livePlan(sub), status: sub.status, nextBilledAt: sub.nextBilledAt, canceledAt: sub.canceledAt,
    change: endOf(sub.status, sub.scheduledChange?.action, sub.scheduledChange?.effectiveAt),
    next: cents(sub.nextTransaction?.details?.totals?.grandTotal), currency: sub.currencyCode, upgrade: canUpgrade(sub),
  });

  async function keyFor(buyer, tier, paidThrough) {
    return issueGoldenToken(cfg.goldenSigningKey, {
      issued: day(now().toISOString()), plaidUntil: paidThrough, buyer, core: await ownsGoldenApp(store, cfg.goldenPriceId, buyer), tier,
    });
  }

  /** A newer key when the subscription is paid for longer, or for a different plan, than the key says. */
  async function newerKey(key, plan, status, paidThrough) {
    if (!PAID.includes(status) || !paidThrough) return null;
    const held = key.plaid_until || '';
    if (paidThrough < held || (paidThrough === held && (key.tier || 'pro') === plan)) return null;
    return keyFor(key.buyer, plan, paidThrough);
  }

  const live = (row) => paddle.subscriptions.get(row.subscription_id, { include: ['next_transaction'] });

  async function subscription(key) {
    const row = await findRow(key.buyer);
    if (!row) return json(200, { subscription: null, license: null });
    let sub = null;
    if (row.status !== 'canceled') {
      try {
        sub = await live(row);
      } catch (err) {
        log({ golden: 'subscription lookup failed', code: err?.code ?? null, message: String(err?.message || err) });
      }
    }
    if (sub && livePlan(sub)) {
      const license = await newerKey(key, livePlan(sub).plan, sub.status, day(sub.currentBillingPeriod?.endsAt));
      return json(200, { subscription: fromLive(sub), license });
    }
    // Paddle can't be asked right now: what its last webhook said, without an amount.
    const license = await newerKey(key, rowPlan(row).plan, row.status, day(row.current_period_ends_at));
    return json(200, { subscription: fromRow(row), license });
  }

  /** The same subscription with Pro swapped for Investor. Anything else on it stays. */
  function change(sub) {
    const items = (sub.items || []).map((i) => {
      const p = plans.get(i.price?.id);
      return { priceId: p?.plan === 'pro' ? p.investor : i.price.id, quantity: i.quantity };
    });
    // The difference is charged now, and a declined card leaves the plan as it was.
    return { items, prorationBillingMode: 'prorated_immediately', onPaymentFailure: 'prevent_change' };
  }

  async function price(sub) {
    const p = await paddle.subscriptions.previewUpdate(sub.id, change(sub));
    const due = cents(p.immediateTransaction?.details?.totals?.grandTotal) ?? 0;
    // Paddle states the result twice. Show the larger, so nobody is charged more than they agreed to.
    const result = p.updateSummary?.result;
    const summed = result?.action === 'charge' ? cents(result.amount) ?? 0 : 0;
    const next = cents(p.nextTransaction?.details?.totals?.grandTotal) ?? cents(p.recurringTransactionDetails?.totals?.grandTotal);
    if (next === null || !p.nextBilledAt) throw new Error('the preview has no next payment');
    return {
      due_now_cents: Math.max(due, summed), next_payment_cents: next, next_payment_on: day(p.nextBilledAt),
      interval: livePlan(sub).interval, currency: p.currencyCode,
    };
  }

  /** Paddle's refusal in the app's words. A missing API key permission is ours to fix, so it is "unavailable". */
  function refusal(err, id) {
    const code = String(err?.code || '');
    log({ golden: 'upgrade refused', subscription: id, code: code || null, message: String(err?.message || err) });
    if (code === 'subscription_payment_declined') return json(402, { error: 'payment_failed' });
    if (code.startsWith('subscription_')) return json(409, { error: 'cannot_upgrade' });
    return json(503, { error: 'unavailable' });
  }

  async function preview(key) {
    const row = await findRow(key.buyer);
    if (!row || row.status === 'canceled') return json(409, { error: 'cannot_upgrade' });
    try {
      const sub = await live(row);
      if (!canUpgrade(sub)) return json(409, { error: 'cannot_upgrade' });
      return json(200, await price(sub));
    } catch (err) {
      return refusal(err, row.subscription_id);
    }
  }

  async function upgrade(key, body) {
    const agreed = body.due_now_cents;
    if (!Number.isSafeInteger(agreed) || agreed < 0) return json(400, { error: 'bad_request' });
    const row = await findRow(key.buyer);
    if (!row || row.status === 'canceled') return json(409, { error: 'cannot_upgrade' });
    let done;
    try {
      const sub = await live(row);
      // A second click, or a retry after a lost answer: already switched, so hand over the key and charge nothing.
      if (livePlan(sub)?.plan === 'investor' && PAID.includes(sub.status)) done = sub;
      else {
        if (!canUpgrade(sub)) return json(409, { error: 'cannot_upgrade' });
        if ((await price(sub)).due_now_cents > agreed + DRIFT_CENTS) return json(409, { error: 'price_changed' });
        done = await paddle.subscriptions.update(sub.id, change(sub));
        log({ golden: 'upgraded to investor', subscription: sub.id });
      }
    } catch (err) {
      return refusal(err, row.subscription_id);
    }
    return json(200, { license: await keyFor(key.buyer, 'investor', day(done.currentBillingPeriod?.endsAt || done.nextBilledAt)) });
  }

  return async function handle(event, method, path) {
    const route = { subscription, 'upgrade/preview': preview, upgrade }[path.slice(PREFIX.length)];
    if (!route || method !== 'POST') return json(404, { error: 'not found' });
    if (!cfg.goldenSigningKey) {
      log({ error: 'GOLDEN_SIGNING_KEY is not set' });
      return json(503, { error: 'unavailable' });
    }
    const body = parseBody(event);
    const key = body && await readGoldenToken(cfg.goldenSigningKey, body.license);
    if (!key) return json(401, { error: 'unknown_key' });
    // Keys made by hand (gifts, tests) have no order behind them.
    if (!/^ctm_/.test(key.buyer || '')) {
      return path.endsWith('/subscription') ? json(200, { subscription: null, license: null }) : json(409, { error: 'cannot_upgrade' });
    }
    return route(key, body);
  };
}

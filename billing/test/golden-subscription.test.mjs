import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/handler.mjs';
import { MemoryStore } from '../src/store.mjs';
import { subscriptionRow } from '../src/events.mjs';
import { issueGoldenToken, goldenFields } from '../src/golden.mjs';

const SEED = Buffer.alloc(32, 7).toString('base64url');
const PRICES = {
  goldenPriceId: 'pri_core', goldenPlaidPriceId: 'pri_pro_m', goldenPlaidYearlyPriceId: 'pri_pro_y',
  goldenInvestorPriceId: 'pri_inv_m', goldenInvestorYearlyPriceId: 'pri_inv_y',
};

// A subscription as the Paddle SDK returns it.
const liveSub = (over = {}, priceId = 'pri_pro_m') => ({
  id: 'sub_1', customerId: 'ctm_1', status: 'active', currencyCode: 'USD', createdAt: '2026-12-15T10:00:00Z',
  nextBilledAt: '2027-01-15T10:00:00Z', canceledAt: null, pausedAt: null, scheduledChange: null,
  currentBillingPeriod: { startsAt: '2026-12-15T10:00:00Z', endsAt: '2027-01-15T10:00:00Z' },
  items: [{ price: { id: priceId, productId: 'pro_1' }, quantity: 1, status: 'active' }],
  nextTransaction: { details: { totals: { grandTotal: '1097' } } },
  ...over,
});
const paddleError = (code) => Object.assign(new Error(code), { code });

async function setup({ sub = liveSub(), due = '512', key = {}, cfg = {}, fail = {}, rows } = {}) {
  const store = new MemoryStore();
  for (const s of rows || (sub ? [sub] : [])) await store.upsertSubscription(subscriptionRow(s), '2026-12-15T10:00:00Z');
  const calls = { get: 0, preview: [], update: [] };
  const logs = [];
  const state = { sub, due, fail };
  const swapped = (body) => ({ ...state.sub, items: body.items.map((i) => ({ price: { id: i.priceId }, quantity: i.quantity })) });
  const paddle = { subscriptions: {
    get: async () => { calls.get++; if (state.fail.get) throw paddleError(state.fail.get); return state.sub; },
    previewUpdate: async (id, body) => {
      calls.preview.push(body);
      if (state.fail.preview) throw paddleError(state.fail.preview);
      return { ...swapped(body), immediateTransaction: { details: { totals: { grandTotal: state.due } } },
        updateSummary: { result: { action: 'charge', amount: state.due } }, nextTransaction: { details: { totals: { grandTotal: '2197' } } } };
    },
    update: async (id, body) => {
      calls.update.push(body);
      if (state.fail.update) throw paddleError(state.fail.update);
      state.sub = swapped(body);
      return state.sub;
    },
  } };
  const now = () => new Date('2026-12-31T12:00:00Z');
  const realLog = console.log;
  const app = makeApp({ cfg: { sessionSecret: 's', site: 'https://x.test', goldenSigningKey: SEED, ...PRICES, ...cfg }, store, paddle, now });
  const license = await issueGoldenToken(SEED, { issued: '2026-12-15', plaidUntil: '2027-01-15', buyer: 'ctm_1', core: false, tier: 'pro', ...key });
  const ask = async (path, body = {}, method = 'POST') => {
    console.log = (l) => logs.push(l);
    try {
      const out = await app({ rawPath: `/api/billing/golden/${path}`, requestContext: { http: { method } }, body: JSON.stringify({ license, ...body }) });
      return { status: out.statusCode, ...JSON.parse(out.body) };
    } finally { console.log = realLog; }
  };
  return { ask, store, state, calls, license, logs };
}
const read = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url'));

test('a Pro month says when the next payment is and how much', async () => {
  const s = await setup();
  assert.deepEqual(await s.ask('subscription'), { status: 200, license: null, subscription: {
    plan: 'pro', interval: 'month', status: 'active', next_payment_on: '2027-01-15', next_payment_cents: 1097,
    currency: 'USD', ends_on: null, can_upgrade: true } });
});

test('yearly and Investor are named, and Investor has nothing above it', async () => {
  let a = await (await setup({ sub: liveSub({}, 'pri_pro_y') })).ask('subscription');
  assert.equal(a.subscription.interval, 'year');
  assert.equal(a.subscription.can_upgrade, true);
  a = await (await setup({ sub: liveSub({}, 'pri_inv_m'), key: { tier: 'investor' } })).ask('subscription');
  assert.equal(a.subscription.plan, 'investor');
  assert.equal(a.subscription.can_upgrade, false);
  assert.equal(a.license, null);
});

test('a canceled plan that is still running has an end and no next payment', async () => {
  const s = await setup({ sub: liveSub({ nextBilledAt: null, nextTransaction: null, scheduledChange: { action: 'cancel', effectiveAt: '2027-01-15T10:00:00Z' } }) });
  const { subscription } = await s.ask('subscription');
  assert.equal(subscription.ends_on, '2027-01-15');
  assert.equal(subscription.next_payment_on, null);
  assert.equal(subscription.next_payment_cents, null);
  assert.equal(subscription.can_upgrade, false);
});

test('one that ended says when, without asking Paddle, and gives no new key', async () => {
  const s = await setup({ sub: liveSub({ status: 'canceled', canceledAt: '2026-12-20T10:00:00Z', nextBilledAt: null, currentBillingPeriod: null }) });
  const a = await s.ask('subscription');
  assert.equal(a.subscription.status, 'canceled');
  assert.equal(a.subscription.ends_on, '2026-12-20');
  assert.equal(a.license, null);
  assert.equal(s.calls.get, 0);
});

test('a failed payment is past due: no date, no switch, no new key', async () => {
  // Paddle moves the period on when it tries the renewal, before the money arrives.
  const s = await setup({ sub: liveSub({ status: 'past_due', currentBillingPeriod: { startsAt: '2027-01-15T10:00:00Z', endsAt: '2027-02-15T10:00:00Z' } }) });
  const a = await s.ask('subscription');
  assert.equal(a.subscription.status, 'past_due');
  assert.equal(a.subscription.next_payment_on, null);
  assert.equal(a.subscription.can_upgrade, false);
  assert.equal(a.license, null);
});

test('a renewed subscription hands over a newer key that keeps unlocking the app', async () => {
  const s = await setup({ sub: liveSub({ currentBillingPeriod: { startsAt: '2027-01-15T10:00:00Z', endsAt: '2027-02-15T10:00:00Z' } }) });
  await s.store.upsertTransaction({ transaction_id: 'txn_core', customer_id: 'ctm_1', status: 'completed', items: [{ price_id: 'pri_core', quantity: 1 }] }, '2026-11-15T10:00:00Z');
  const p = read((await s.ask('subscription')).license);
  assert.equal(p.plaid_until, '2027-02-15');
  assert.equal(p.tier, 'pro');
  assert.equal(p.core, true);
  assert.equal(p.buyer, 'ctm_1');
});

test('when Paddle cannot be asked, the last webhook answers without an amount or a switch', async () => {
  const s = await setup({ fail: { get: 'forbidden' } });
  const { subscription } = await s.ask('subscription');
  assert.equal(subscription.next_payment_on, '2027-01-15');
  assert.equal(subscription.next_payment_cents, null);
  assert.equal(subscription.can_upgrade, false);
});

test('Investor counts over a Pro plan paid beside it, and other products are ignored', async () => {
  const inv = liveSub({ id: 'sub_2' }, 'pri_inv_m');
  let a = await (await setup({ sub: inv, rows: [liveSub(), inv], key: { tier: 'investor' } })).ask('subscription');
  assert.equal(a.subscription.plan, 'investor');
  a = await (await setup({ sub: null, rows: [liveSub({}, 'pri_other')] })).ask('subscription');
  assert.equal(a.subscription, null);
});

test('forged keys are refused and hand-made keys have no subscription', async () => {
  const s = await setup();
  for (const license of ['', 'a.b', 'x', null, 7, 'z'.repeat(5000), `${s.license.split('.')[0]}.${'A'.repeat(86)}`]) {
    assert.equal((await s.ask('subscription', { license })).status, 401);
  }
  const body = Buffer.from(JSON.stringify({ ...read(s.license), buyer: 'ctm_other' })).toString('base64url');
  assert.equal((await s.ask('upgrade', { license: `${body}.${s.license.split('.')[1]}`, due_now_cents: 512 })).status, 401);
  const gift = await setup({ key: { buyer: 'gift-1' } });
  assert.deepEqual(await gift.ask('subscription'), { status: 200, subscription: null, license: null });
  assert.equal((await gift.ask('upgrade', { due_now_cents: 0 })).error, 'cannot_upgrade');
  assert.equal(gift.calls.get, 0);
  assert.equal((await s.ask('nothing')).status, 404);
  assert.equal((await s.ask('subscription', {}, 'GET')).status, 404);
});

test('the preview charges nothing and says what is due now and next', async () => {
  const s = await setup();
  assert.deepEqual(await s.ask('upgrade/preview'), { status: 200, due_now_cents: 512, next_payment_cents: 2197, next_payment_on: '2027-01-15', interval: 'month', currency: 'USD' });
  assert.equal(s.calls.update.length, 0);
});

test('switching swaps Pro for Investor on the same subscription, once', async () => {
  const s = await setup({ sub: liveSub({ items: [{ price: { id: 'pri_pro_y' }, quantity: 1 }, { price: { id: 'pri_extra' }, quantity: 2 }] }) });
  const a = await s.ask('upgrade', { due_now_cents: 512 });
  assert.equal(a.status, 200);
  assert.deepEqual(s.calls.update, [{
    items: [{ priceId: 'pri_inv_y', quantity: 1 }, { priceId: 'pri_extra', quantity: 2 }],
    prorationBillingMode: 'prorated_immediately', onPaymentFailure: 'prevent_change' }]);
  assert.equal(read(a.license).tier, 'investor');
  assert.equal(read(a.license).plaid_until, '2027-01-15');
  // A second click gets the key and no second charge.
  assert.equal(read((await s.ask('upgrade', { due_now_cents: 512 })).license).tier, 'investor');
  assert.equal(s.calls.update.length, 1);
});

test('never charges more than was agreed, beyond a few cents of drift', async () => {
  const s = await setup({ due: '518' });
  assert.deepEqual(await s.ask('upgrade', { due_now_cents: 512 }), { status: 409, error: 'price_changed' });
  assert.equal(s.calls.update.length, 0);
  for (const due_now_cents of [undefined, '512', -1, 5.5]) assert.equal((await s.ask('upgrade', { due_now_cents })).status, 400);
  assert.equal((await s.ask('upgrade', { due_now_cents: 513 })).status, 200);
});

test('refusals: declined card, locked, past due, ending, no price, missing permission', async () => {
  const ask = async (o) => { const s = await setup(o); const a = await s.ask('upgrade', { due_now_cents: 512 }); return [a.status, a.error]; };
  assert.deepEqual(await ask({ fail: { update: 'subscription_payment_declined' } }), [402, 'payment_failed']);
  assert.deepEqual(await ask({ fail: { update: 'subscription_locked_processing' } }), [409, 'cannot_upgrade']);
  assert.deepEqual(await ask({ fail: { update: 'forbidden' } }), [503, 'unavailable']);
  assert.deepEqual(await ask({ sub: liveSub({ status: 'past_due' }) }), [409, 'cannot_upgrade']);
  assert.deepEqual(await ask({ sub: liveSub({ scheduledChange: { action: 'cancel', effectiveAt: 'x' } }) }), [409, 'cannot_upgrade']);
  assert.deepEqual(await ask({ cfg: { goldenInvestorPriceId: '' } }), [409, 'cannot_upgrade']);
  assert.deepEqual(await ask({ cfg: { goldenSigningKey: '' } }), [503, 'unavailable']);
});

test('keys never reach the log', async () => {
  const s = await setup({ fail: { update: 'forbidden' } });
  await s.ask('upgrade', { due_now_cents: 512 });
  assert.ok(s.logs.length > 0);
  assert.ok(!s.logs.join('\n').includes(s.license.split('.')[0]));
});

test('the switch payment emails an Investor key even when Paddle lists the old price too', () => {
  const ids = { plaidPriceId: 'pri_pro_m', investorPriceId: 'pri_inv_m' };
  const f = goldenFields({ id: 't', billedAt: '2026-12-31T12:00:00Z', billingPeriod: { endsAt: '2027-01-15T10:00:00Z' },
    items: [{ price: { id: 'pri_pro_m' }, quantity: 1 }, { price: { id: 'pri_inv_m' }, quantity: 1 }] }, ids);
  assert.equal(f.tier, 'investor');
  assert.equal(f.plaidUntil, '2027-01-15');
});

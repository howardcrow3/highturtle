// Checks, on the live Paddle account, that Golden's License screen can get its answers: the next payment, and what
// moving Pro to Investor would cost today. Runs the service's own code. Changes and charges nothing: `update` is taken
// out before that code sees Paddle. This log is public, so it prints yes and no, never an amount, date, id or name.
import { randomBytes } from 'node:crypto';
import { Paddle, Environment } from '@paddle/paddle-node-sdk';
import { makeGoldenApi } from '../src/golden-subscription.mjs';
import { issueGoldenToken } from '../src/golden.mjs';
import { subscriptionRow } from '../src/events.mjs';
import { MemoryStore } from '../src/store.mjs';

const env = process.env;
const live = new Paddle(env.PADDLE_API_KEY, { environment: Environment.production });
const cfg = {
  goldenPriceId: env.GOLDEN_PRICE_ID, goldenPlaidPriceId: env.GOLDEN_PLAID_PRICE_ID, goldenPlaidYearlyPriceId: env.GOLDEN_PLAID_YEARLY_PRICE_ID,
  goldenInvestorPriceId: env.GOLDEN_INVESTOR_PRICE_ID, goldenInvestorYearlyPriceId: env.GOLDEN_INVESTOR_YEARLY_PRICE_ID,
  goldenSigningKey: randomBytes(32).toString('base64url'), // for this run only, never the real one
};
// An error's own text can name a customer, so only its code is printed.
process.on('uncaughtException', (e) => { console.log(`::error title=Golden::stopped: ${code(e)}`); process.exit(1); });
let bad = false;
const say = (what, ok) => { if (!ok) bad = true; console.log(`::${ok ? 'notice' : 'error'} title=Golden::${what}: ${ok ? 'yes' : 'NO'}`); };
const code = (e) => String(e?.code || 'unknown').replace(/[^a-z_]/g, '');

for (const [name, id] of Object.entries(cfg)) if (name.includes('PriceId')) say(`${name} is set`, !!id);

// Allowed to change subscriptions? Asked about one that doesn't exist, so there is nothing to change.
const write = await live.subscriptions.update('sub_00000000000000000000000000', { customData: { check: '1' } }).then(() => 'changed', code);
say(`the key may change subscriptions (Paddle says ${write})`, write !== 'forbidden' && /not_found/.test(write));

const pro = { [cfg.goldenPlaidPriceId]: cfg.goldenInvestorPriceId, [cfg.goldenPlaidYearlyPriceId]: cfg.goldenInvestorYearlyPriceId };
const found = [];
try {
  for await (const s of live.subscriptions.list({ status: ['active'], priceId: Object.keys(pro).filter((k) => k !== 'undefined') })) found.push(s);
  say('the key may read subscriptions', true);
} catch (e) {
  say(`the key may read subscriptions (Paddle says ${code(e)})`, false);
}
say('there is an active Pro subscription to look at', found.length > 0);

for (const s of found.slice(0, 5)) {
  const store = new MemoryStore();
  await store.upsertSubscription(subscriptionRow(s), s.updatedAt);
  // One that is ending isn't offered the switch. Seen as if it weren't, its preview still shows whether the sums are right.
  let asIfRunning = false;
  let seen = null;
  const lookOnly = { subscriptions: { get: async (...a) => { const got = await live.subscriptions.get(...a); return asIfRunning ? { ...got, scheduledChange: null } : got; }, previewUpdate: async (...a) => (seen = await live.subscriptions.previewUpdate(...a)) } };
  const api = makeGoldenApi({ cfg, store, paddle: lookOnly, log: (l) => console.log(`refused: ${code(l)}`) });
  const license = await issueGoldenToken(cfg.goldenSigningKey, { issued: '2026-01-01', plaidUntil: s.currentBillingPeriod?.endsAt?.slice(0, 10) ?? null, buyer: s.customerId, tier: 'pro' });
  const ask = async (path) => {
    const p = `/api/billing/golden/${path}`;
    const r = await api({ body: JSON.stringify({ license }) }, 'POST', p);
    return { status: r.statusCode, ...JSON.parse(r.body) };
  };
  const { subscription } = await ask('subscription');
  say('next payment date and amount are known, or it is ending', !!subscription && (!!subscription.ends_on || (!!subscription.next_payment_on && subscription.next_payment_cents !== null)));
  if (!subscription?.can_upgrade) {
    say('it is ending, so the app offers no switch', !!subscription?.ends_on);
    if (!subscription?.ends_on) continue;
    asIfRunning = true;
  }
  const bill = await ask('upgrade/preview');
  say('Paddle previews the switch', !!seen);
  if (!seen) continue;
  // One that is ending has no payment after today's, so the service rightly has no answer for it.
  if (asIfRunning) bill.due_now_cents = Number(seen.immediateTransaction?.details.totals.grandTotal ?? NaN);
  else say('the app gets that preview', bill.status === 200);
  // The difference in price, for the part of the period that is left, with this customer's own tax rate.
  const item = s.items.find((i) => pro[i.price?.id]);
  const investor = Number((await live.prices.get(pro[item.price.id])).unitPrice.amount);
  const { nextTransaction, recurringTransactionDetails } = await live.subscriptions.get(s.id, { include: ['next_transaction', 'recurring_transaction_details'] });
  const { totals } = nextTransaction?.details || recurringTransactionDetails;
  const net = Number(totals.subtotal) - Number(totals.discount);
  const tax = net > 0 ? Number(totals.total) / net : 1;
  const [from, to] = [s.currentBillingPeriod.startsAt, s.currentBillingPeriod.endsAt].map(Date.parse);
  const expected = (investor - Number(item.price.unitPrice.amount)) * ((to - Date.now()) / (to - from)) * tax;
  if (Number(totals.discount) > 0) console.log('::notice title=Golden::this one has a discount, so the sum below is only a guide');
  const said = seen.updateSummary?.result;
  say('Paddle calls it a charge of the same amount', said?.action === 'charge' && Number(said.amount) === bill.due_now_cents);
  const near = (x) => Math.abs(bill.due_now_cents - x) <= 5;
  // Someone who paid nothing for this period (a free code) has nothing to take off, so pays Investor's share in full.
  const left = (to - Date.now()) / (to - from);
  const free = near(investor * left * tax) || near(investor * left);
  say('due today is right for the time left, within 5 cents', near(expected) || near(expected / tax) || free);
  if (!asIfRunning) say('the next payment after a switch is the full Investor price', Math.abs(bill.next_payment_cents - investor * tax) <= 5);
}
process.exit(bad ? 1 : 0);

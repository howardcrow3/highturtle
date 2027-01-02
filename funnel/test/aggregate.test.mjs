import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot } from '../src/collect.mjs';
import { priceIndex, lastDays } from '../src/aggregate.mjs';

const catalog = {
  apps: [
    { slug: 'backer', name: 'Backer', price_id: 'pri_backer' },
    { slug: 'golden', name: 'Golden', price_id: 'pri_golden', plans: [{ label: 'Monthly', price_id: 'pri_gold_m' }] },
  ],
  extra: {},
};
const now = new Date('2026-12-05T12:00:00Z');

function fakePaddle(routes) {
  return async (path) => {
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) throw new Error('unexpected ' + path);
    return { data: routes[key], meta: { pagination: { has_more: false } } };
  };
}

test('lastDays ends today (UTC) and has n days', () => {
  const d = lastDays(3, now);
  assert.deepEqual(d, ['2026-12-03', '2026-12-04', '2026-12-05']);
});

test('priceIndex maps license and plan prices', () => {
  const idx = priceIndex(catalog.apps);
  assert.deepEqual(idx.get('pri_backer'), { app: 'backer', plan: 'license' });
  assert.deepEqual(idx.get('pri_gold_m'), { app: 'golden', plan: 'monthly' });
});

test('snapshot joins every source into per-app daily totals, with no person-level data', async () => {
  const txns = [
    { id: 'txn_1', origin: 'web', status: 'draft', customer_id: null, created_at: '2026-12-04T10:00:00Z', items: [{ price: { id: 'pri_backer' } }] },
    { id: 'txn_2', origin: 'web', status: 'completed', customer_id: 'ctm_1', custom_data: { source: 'ad' }, created_at: '2026-12-04T11:00:00Z', billed_at: '2026-12-04T11:02:00Z',
      items: [{ price: { id: 'pri_backer' } }], details: { payout_totals: { total: '499', tax: '0', fee: '75', earnings: '424' } } },
    { id: 'txn_3', origin: 'subscription_recurring', status: 'completed', customer_id: 'ctm_2', created_at: '2026-12-05T01:00:00Z', billed_at: '2026-12-05T01:00:00Z',
      items: [{ price: { id: 'pri_gold_m' } }], details: { payout_totals: { total: '997', tax: '0', earnings: '900' } } },
    { id: 'txn_4', origin: 'web', status: 'ready', customer_id: 'ctm_3', created_at: '2026-12-05T02:00:00Z', items: [{ price: { id: 'pri_unknown' } }] },
  ];
  const snap = await buildSnapshot({
    now,
    paddle: fakePaddle({
      '/transactions?': txns,
      '/adjustments': [{ action: 'refund', status: 'approved', transaction_id: 'txn_2', created_at: '2026-12-05T03:00:00Z', payout_totals: { total: '499', tax: '0' } }],
      '/subscriptions': [{ items: [{ price: { id: 'pri_gold_m' } }] }],
    }),
    usageItems: async () => [
      { pk: 'backer#2026-12-05', n: 10, 'lic:trial': 7, 'lic:paid': 3, 'f:backer.job.create:used': 4, 'r30:backer.job.create': 5, 'cohort:2026-W48|trial': 6, 'e:E_X': 2, 'e:E_IMPORT_CSV_NO_DATE_COLUMN': 3, 'e:E_IMPORT_PDF_NOT_RECOGNIZED': 1, 'b:indeed.com|email_alert': 3, 'b:indeed.com|extension': 1, 'b:acme.com|unsupported': 1 },
    ],
    feedbackRows: async (app) => (app === 'backer' ? [{ app: 'backer', createdAt: '2026-12-05T04:00:00Z', rating: 4, category: 'issue' }] : []),
    downloadItems: async () => [{ pk: 'dl#backer#2026-12-04', clicked: 3, requested: 2, delivered: 4, 'src:ad': 2, 'os:mac': 3, 'dev:clicked:mobile': 1, 'dev:requested:mobile': 2 }],
    siteRows: null,
  }, catalog);

  const b4 = snap.series.backer['2026-12-04'];
  assert.equal(b4.checkout_opened, 2);
  assert.equal(b4.checkout_details, 1);
  assert.equal(b4.paid_new, 1);
  assert.equal(b4.gross_cents, 499);
  assert.equal(b4.net_cents, 424);
  assert.equal(b4.downloads_requested, 3); // Download clicks only
  assert.equal(b4.link_requests, 2); // "email me a link" requests count apart
  assert.equal(b4.downloads_mobile, 1);
  assert.equal(b4.link_requests_mobile, 2);
  assert.equal(b4.downloads_delivered, 4);
  const b5 = snap.series.backer['2026-12-05'];
  assert.equal(b5.refunds, 1);
  assert.equal(b5.refund_cents, 499);
  assert.equal(b5.active_installs, 10);
  assert.equal(b5.trials, 7);
  assert.equal(b5.errors, 6);
  assert.equal(b5.feedback, 1);
  assert.equal(b5.issues, 1);
  assert.equal(b5.rating_sum, 4);
  assert.equal(snap.series.golden['2026-12-05'].renewals, 1);
  assert.equal(snap.series.golden['2026-12-05'].checkout_opened, 0);
  assert.equal(snap.series.other['2026-12-05'].checkout_details, 1);
  assert.deepEqual(snap.subscriptions, { golden: { monthly: 1 } });
  assert.deepEqual(snap.sources.backer.ad, { opened: 1, paid: 1, downloads: 2 });
  assert.equal(snap.features.backer[0].id, 'backer.job.create');
  assert.equal(snap.features.backer[0].reach, 50);
  assert.deepEqual(snap.cohorts.backer['2026-W48'], { trial: 6 });
  assert.deepEqual(snap.unread, { backer: [
    { kind: 'CSV', reason: 'NO_DATE_COLUMN', last7: 3, last30: 3, lastDay: '2026-12-05' },
    { kind: 'PDF', reason: 'NOT_RECOGNIZED', last7: 1, last30: 1, lastDay: '2026-12-05' },
  ] });
  assert.deepEqual(snap.boards.backer.map((b) => [b.domain, b.total, b.email_alert, b.unsupported]), [['indeed.com', 4, 3, 0], ['acme.com', 1, 0, 1]]);
  assert.match(snap.status.site, /not connected/);
  const text = JSON.stringify(snap);
  for (const bad of ['ctm_', 'txn_', '@']) assert.ok(!text.includes(bad), `snapshot must not contain ${bad}`);
});

test('a failing source is reported and the others still show', async () => {
  const snap = await buildSnapshot({
    now, paddle: null,
    usageItems: async () => { throw new Error('boom'); },
    feedbackRows: async () => [],
    downloadItems: async () => [],
  }, catalog);
  assert.match(snap.status.paddle, /error/);
  assert.match(snap.status.usage, /boom/);
  assert.match(snap.status.feedback, /^ok/);
});

test('a connected GA4 with no rows shows zero visits, not "not connected"', async () => {
  const snap = await buildSnapshot({ now, paddle: null, usageItems: async () => [], feedbackRows: async () => [], downloadItems: async () => [], siteRows: async () => [] }, catalog);
  assert.equal(snap.series.backer['2026-12-05'].visits, 0);
  assert.match(snap.status.site, /^ok: 0 rows/);
});

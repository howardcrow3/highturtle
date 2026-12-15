import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropTeamPaddle, teamCustomerIds, teamSet, isTeamFeedback, isInternalTxn } from '../src/team.mjs';
import { buildSnapshot } from '../src/collect.mjs';

test('team Paddle records and internal checkouts are dropped, with their refunds', () => {
  const txns = [
    { id: 't1', customer_id: 'c_team' },
    { id: 't2', customer_id: 'c_real' },
    { id: 't3', custom_data: { internal: '1' } },
    { id: 't4', custom_data: { source: 'ad' } },
  ];
  const refunds = [{ transaction_id: 't1', customer_id: 'c_team' }, { transaction_id: 't3' }, { transaction_id: 't2', customer_id: 'c_real' }];
  const subs = [{ id: 's1', customer_id: 'c_team' }, { id: 's2', customer_id: 'c_real' }];
  const r = dropTeamPaddle({ txns, refunds, subs }, new Set(['c_team']));
  assert.deepEqual(r.txns.map((t) => t.id), ['t2', 't4']);
  assert.deepEqual(r.refunds.map((x) => x.transaction_id), ['t2']);
  assert.deepEqual(r.subs.map((x) => x.id), ['s2']);
  assert.deepEqual([...r.droppedTxnIds].sort(), ['t1', 't3']);
  assert.equal(isInternalTxn({ custom_data: { internal: '0' } }), false);
});

test('customer ids are looked up by exact, lower-cased email', async () => {
  const urls = [];
  const paddle = async (u) => { urls.push(u); return { data: [{ id: 'c1' }], meta: { pagination: { has_more: false } } }; };
  const ids = await teamCustomerIds(paddle, ['A@x.com', 'a@x.com', ' b@y.com ']);
  assert.deepEqual([...ids], ['c1']);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /email=a%40x\.com%2Cb%40y\.com/);
});

test('team feedback is matched by email, case-insensitive', () => {
  const team = teamSet(['Me@Example.com']);
  assert.equal(isTeamFeedback({ email: 'me@example.com ' }, team), true);
  assert.equal(isTeamFeedback({ email: 'you@example.com' }, team), false);
  assert.equal(isTeamFeedback({}, team), false);
});

test('snapshot leaves team feedback out and never keeps an email', async () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const snap = await buildSnapshot({
    now, paddle: null, teamEmails: ['me@example.com'],
    usageItems: async () => [], downloadItems: async () => [], siteRows: null,
    feedbackRows: async (app) => (app === 'backer' ? [
      { app: 'backer', createdAt: '2026-12-09T10:00:00Z', rating: 1, email: 'me@example.com' },
      { app: 'backer', createdAt: '2026-12-09T11:00:00Z', rating: 5, email: 'someone@else.com' },
    ] : []),
  }, { apps: [{ slug: 'backer', name: 'Backer' }], extra: {}, experiments: { tests: [] } });
  assert.equal(snap.series.backer['2026-12-09'].feedback, 1);
  assert.equal(snap.series.backer['2026-12-09'].rating_sum, 5);
  assert.match(snap.status.feedback, /1 of our own left out/);
  assert.ok(!JSON.stringify(snap).includes('@'));
});

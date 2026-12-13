import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as auth from '../src/auth.mjs';
import { summarize, asText } from '../tools/report.mjs';

const tok = 'a'.repeat(64);
const env = { READ_TOKEN_SHA256: createHash('sha256').update(tok).digest('hex') };

test('the read token opens only with the exact token, and never when none is deployed', () => {
  assert.equal(auth.readTokenOk({ 'x-ht-read-token': tok }, env), true);
  assert.equal(auth.readTokenOk({ 'X-HT-Read-Token': tok }, env), true);
  assert.equal(auth.readTokenOk({ 'x-ht-read-token': 'b'.repeat(64) }, env), false);
  assert.equal(auth.readTokenOk({ 'x-ht-read-token': 'short' }, env), false);
  assert.equal(auth.readTokenOk({}, env), false);
  assert.equal(auth.readTokenOk({ 'x-ht-read-token': tok }, {}), false);
  assert.equal(auth.readTokenOk({ 'x-ht-read-token': tok }, { READ_TOKEN_SHA256: 'not-a-hash' }), false);
  // A session cookie value is not a read token.
  assert.equal(auth.readTokenOk({ cookie: `ht_dash=${tok}` }, env), false);
});

test('report sums tagged rows per test, channel and variant inside the date range', () => {
  const snap = {
    generatedAt: '2026-12-10T03:00:00Z', days: ['2026-12-08', '2026-12-09', '2026-12-10'], status: { paddle: 'ok: 1', site: 'ok: 3' },
    series: { backer: {
      '2026-12-08': { visits: 9, downloads_requested: 1, checkout_opened: 0, paid_new: 0, net_cents: 0, trials_started: 1, active_installs: 4 },
      '2026-12-09': { visits: 5, downloads_requested: 2, checkout_opened: 1, paid_new: 1, net_cents: 400, trials_started: 0, active_installs: 6 },
      '2026-12-10': { visits: 1, downloads_requested: 0, checkout_opened: 0, paid_new: 0, net_cents: 0, trials_started: 0, active_installs: 7 },
    } },
    attribution: [
      { app: 'backer', date: '2026-12-08', channel: 'reddit', test: 'B3', variant: 'nas-safety', visits: 3, downloads: 1 },
      { app: 'backer', date: '2026-12-09', channel: 'reddit', test: 'B3', variant: 'nas-safety', visits: 2, downloads: 1 },
      { app: 'backer', date: '2026-12-09', channel: 'google', test: 'B1', variant: 'ai', impressions: 40, clicks: 2, cost_cents: 150 },
      { app: 'golden', date: '2026-12-09', channel: 'reddit', test: 'G1', variant: 'x', visits: 7 },
    ],
    experiments: [{ id: 'B1', app: 'backer', name: 'Message on search', channel: 'google', metric: 'ctr', cap: 40 }, { id: 'G1', app: 'golden' }],
  };
  const s = summarize(snap, { app: 'backer', since: '2026-12-09', until: '2026-12-10' });
  assert.equal(s.since, '2026-12-09');
  assert.deepEqual(s.byTest.map((r) => [r.test, r.variant, r.visits, r.downloads, r.impressions]), [['B1', 'ai', 0, 0, 40], ['B3', 'nas-safety', 2, 1, 0]]);
  assert.equal(s.totals.visits, 6);
  assert.equal(s.totals.active_installs, 7); // newest day, not a sum
  assert.deepEqual(s.tests.map((t) => t.id), ['B1']);
  assert.match(asText(s), /B3 reddit nas-safety: 0 0 \$0\.00 2 \(0\/0\) 1 0/);
});

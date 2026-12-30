import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot } from '../src/collect.mjs';
import { makeResolver, tag, channelOf } from '../src/attribution.mjs';
import { toAttrRows } from '../src/ga4.mjs';

const experiments = { tests: [{ id: 'B1', app: 'backer', aliases: ['E1'] }, { id: 'B3', app: 'backer' }] };
const perf = [{ date: '2026-12-14', channel: 'google', app: 'backer', rows: [
  { campaign_id: '111', campaign: 'Backer | Search | Photo backup to NAS', ad_id: '901', ad_group: 'Synology photo backup', experiment: 'E1', variant: 'safety', impressions: 400, clicks: 12, cost_cents: 1500 },
  { campaign_id: '111', campaign: 'Backer | Search | Photo backup to NAS', ad_id: '902', ad_group: 'Synology photo backup', experiment: 'E1', variant: 'ownership', impressions: 380, clicks: 8, cost_cents: 1100 },
] }];
const catalog = { apps: [{ slug: 'backer', name: 'Backer', price_id: 'pri_backer' }], extra: {}, experiments };
const now = new Date('2026-12-15T12:00:00Z');

test('tags match the browser and the download counter', () => {
  assert.equal(tag('Synology Safety!'), 'synology-safety');
  assert.equal(tag('x'.repeat(99)).length, 40);
  assert.equal(channelOf(''), 'direct');
  assert.equal(channelOf('google-ads'), 'google');
});

test('resolver maps aliases, Google ids and plain utm tags', () => {
  const r = makeResolver(experiments, perf);
  assert.deepEqual(r({ channel: 'google', test: '111', variant: '901' }), { channel: 'google', test: 'B1', variant: 'safety' });
  assert.deepEqual(r({ channel: 'google', test: '111', variant: '' }), { channel: 'google', test: 'B1', variant: '' });
  assert.deepEqual(r({ channel: 'google', test: 'Backer | Search | Photo backup to NAS', variant: '(not set)' }).test, 'B1');
  assert.deepEqual(r({ channel: 'reddit', test: 'b3', variant: 'nas-safety' }), { channel: 'reddit', test: 'B3', variant: 'nas-safety' });
  assert.deepEqual(r({ channel: 'reddit', test: 'e1', variant: '' }).test, 'B1');
  assert.deepEqual(r({ channel: 'youtube', test: 'spring', variant: '' }).test, 'SPRING');
  assert.deepEqual(r({ channel: '', test: '', variant: '' }), { channel: 'direct', test: '', variant: '' });
});

test('snapshot lines up ad, visit, download and checkout totals by channel, test and variant', async () => {
  const txns = [
    { id: 'txn_a', origin: 'web', status: 'completed', customer_id: 'ctm_1', created_at: '2026-12-14T10:00:00Z', billed_at: '2026-12-14T10:01:00Z',
      custom_data: { source: 'ad', channel: 'google', test: '111', variant: '901' }, items: [{ price: { id: 'pri_backer' } }],
      details: { payout_totals: { total: '499', tax: '0', earnings: '424' } } },
    { id: 'txn_b', origin: 'web', status: 'draft', created_at: '2026-12-14T11:00:00Z', custom_data: { channel: 'reddit', test: 'b3', variant: 'nas-safety' }, items: [{ price: { id: 'pri_backer' } }] },
    { id: 'txn_c', origin: 'web', status: 'draft', created_at: '2026-12-14T12:00:00Z', items: [{ price: { id: 'pri_backer' } }] },
  ];
  const snap = await buildSnapshot({
    now,
    paddle: async (path) => ({ data: path.startsWith('/transactions') ? txns : [], meta: { pagination: { has_more: false } } }),
    usageItems: async () => [{ pk: 'backer#2026-12-14', n: 5, 'lic:trial': 5, 'trial_day:0': 3 }],
    feedbackRows: async () => [],
    downloadItems: async () => [{ pk: 'dl#backer#2026-12-14', clicked: 6, requested: 1, 'x:google|111|901': 4, 'x:reddit|b3|nas-safety': 2, 'e:reddit|b3|nas-safety': 1 }],
    siteRows: async () => [],
    attrVisitRows: async () => [{ app: 'backer', date: '2026-12-14', source: 'google', campaign: '111', content: '901', sessions: 11 }],
    adPerfItems: async (keys) => perf.filter((p) => keys.includes(`ads#perf#${p.date}`)).map((p) => ({ pk: `ads#perf#${p.date}`, json: JSON.stringify(p) })),
  }, catalog);
  const find = (ch, t, v) => snap.attribution.find((r) => r.channel === ch && r.test === t && r.variant === v);
  assert.deepEqual(find('google', 'B1', 'safety'), { app: 'backer', date: '2026-12-14', channel: 'google', test: 'B1', variant: 'safety',
    impressions: 400, clicks: 12, cost_cents: 1500, visits: 11, visits_mobile: 0, visits_engaged: 0, downloads: 4, links: 0, checkouts: 1, paid: 1, net_cents: 424 });
  assert.equal(find('google', 'B1', 'ownership').impressions, 380);
  assert.equal(find('reddit', 'B3', 'nas-safety').downloads, 2);
  assert.equal(find('reddit', 'B3', 'nas-safety').checkouts, 1);
  assert.equal(find('reddit', 'B3', 'nas-safety').links, 1); // phone "email me a link" requests, apart from downloads
  assert.equal(find('untagged', '', '').checkouts, 1);
  assert.equal(snap.series.backer['2026-12-14'].trials_started, 3);
  assert.match(snap.status.ads, /^ok/);
  assert.equal(snap.experiments.length, 2);
  const text = JSON.stringify(snap);
  for (const bad of ['ctm_', 'txn_', '@']) assert.ok(!text.includes(bad), `snapshot must not contain ${bad}`);
});

test('GA4 tag rows group sessions by app, day, source, campaign and content', () => {
  const row = (vals, n, engaged = 0) => ({ dimensionValues: vals.map((value) => ({ value })), metricValues: [{ value: String(n) }, { value: String(engaged) }] });
  const rows = toAttrRows({ rows: [
    row(['20261214', 'backer.live', '/', 'reddit', 'B3', 'nas-safety', 'mobile'], 2, 1),
    row(['20261214', 'backer.live', '/support.html', 'reddit', 'B3', 'nas-safety', 'desktop'], 1, 1),
    row(['20261214', 'turtlebox.studio', '/golden/', 'google', '(organic)', '(not set)', 'tablet'], 4),
  ] }, ['backer', 'golden']);
  assert.deepEqual(rows[0], { app: 'backer', date: '2026-12-14', source: 'reddit', campaign: 'B3', content: 'nas-safety', sessions: 3, mobile: 2, engaged: 2 });
  assert.equal(rows[1].mobile, 4); // tablets count with phones
  assert.equal(rows[1].app, 'golden');
});

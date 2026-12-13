import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reddit from '../src/reddit.mjs';
import { buildSnapshot } from '../src/collect.mjs';

const experiments = { tests: [{ id: 'B3', app: 'backer' }, { id: 'B17', app: 'backer' }, { id: 'G2', app: 'golden' }] };
const now = new Date('2026-12-15T12:34:00Z');

// A fake Reddit: records calls, answers by URL.
function fakeReddit({ rotate = false, accounts = [{ id: 'a2_one' }], reportStatus = 200 } = {}) {
  const calls = [];
  const res = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (url === reddit.TOKEN_URL) {
      const form = new URLSearchParams(init.body);
      if (form.get('grant_type') === 'refresh_token') return res(200, { access_token: 'acc', ...(rotate ? { refresh_token: 'rt2' } : {}) });
      return res(200, { access_token: 'acc', refresh_token: 'rt1', scope: 'adsread' });
    }
    if (u.pathname === '/api/v3/me/businesses') return res(200, { data: [{ id: 'biz1' }] });
    if (u.pathname === '/api/v3/businesses/biz1/ad_accounts') return res(200, { data: accounts });
    if (u.pathname.endsWith('/reports')) {
      if (reportStatus !== 200) return res(reportStatus, { error: { message: 'nope' } });
      if (u.searchParams.get('page.token') === 'p2') {
        return res(200, { data: { metrics: [{ date: '2026-12-14T00:00:00Z', ad_id: 'ad3', campaign_id: 'c2', impressions: 50, clicks: 1, spend: 990000 }] }, pagination: {} });
      }
      return res(200, { data: { metrics: [
        { date: '2026-12-14T00:00:00Z', ad_id: 'ad1', campaign_id: 'c1', impressions: 1000, clicks: 9, spend: 4_210_000 },
        { date: '2026-12-14T00:00:00Z', ad_id: 'ad2', campaign_id: 'c1', impressions: 800, clicks: 4, spend: 3_005_000 },
        { date: '2026-12-15T00:00:00Z', ad_id: 'ad1', campaign_id: 'c1', impressions: 10, clicks: 0, spend: 0 },
        { date: '2025-01-01T00:00:00Z', ad_id: 'ad1', campaign_id: 'c1', impressions: 5, clicks: 5, spend: 5 },
      ] }, pagination: { next_url: `${url}?page.token=p2` } });
    }
    if (u.pathname.endsWith('/ads')) return res(200, { data: [
      { id: 'ad1', name: 'NAS safety', ad_group_id: 'g1', campaign_id: 'c1', click_url: 'https://backer.live/?utm_source=reddit&utm_campaign=B3&utm_content=nas-safety' },
      { id: 'ad2', name: 'NAS ownership', ad_group_id: 'g1', campaign_id: 'c1', click_url: 'https://backer.live/?utm_source=reddit&utm_campaign=B3&utm_content={{AD_ID}}' },
      { id: 'ad3', name: 'Buy now', ad_group_id: 'g2', campaign_id: 'c2', click_url: 'https://backer.live/buy' },
    ] });
    if (u.pathname.endsWith('/ad_groups')) return res(200, { data: [{ id: 'g1', name: 'NAS owners' }, { id: 'g2', name: 'B17 buy' }] });
    if (u.pathname.endsWith('/campaigns')) return res(200, { data: [{ id: 'c1', name: 'B3 nas-ownership' }, { id: 'c2', name: 'NAS owners' }] });
    return res(404, {});
  };
  return { calls, fetchImpl };
}

const cfg = { client_id: 'id', client_secret: 'sec', refresh_token: 'rt0', app: 'backer' };

test('authorize link asks for permanent, read-only access', () => {
  const u = new URL(reddit.authorizeUrl({ clientId: 'id', redirectUri: 'https://highturtle.com/api/dashboard/reddit/callback', state: 's' }));
  assert.equal(u.origin + u.pathname, reddit.AUTHORIZE_URL);
  assert.equal(u.searchParams.get('duration'), 'permanent');
  assert.equal(u.searchParams.get('scope'), 'adsread');
  assert.equal(u.searchParams.get('response_type'), 'code');
});

test('code exchange uses Basic auth and a user agent, and keeps the refresh token', async () => {
  const f = fakeReddit();
  const t = await reddit.exchangeCode(cfg, { code: 'abc#_', redirectUri: 'https://x/cb' }, f.fetchImpl);
  assert.equal(t.refresh_token, 'rt1');
  const { init } = f.calls[0];
  assert.equal(init.headers.authorization, 'Basic ' + Buffer.from('id:sec').toString('base64'));
  assert.ok(init.headers['user-agent']);
  const form = new URLSearchParams(init.body);
  assert.equal(form.get('code'), 'abc');
  assert.equal(form.get('redirect_uri'), 'https://x/cb');
});

test('report window is whole UTC days and never ends in the future', () => {
  const days = reddit.dayList(14, now);
  assert.equal(days.length, 14);
  assert.equal(days.at(-1), '2026-12-15');
  const b = reddit.reportBody(days, now);
  assert.equal(b.starts_at, '2026-12-02T00:00:00Z');
  assert.equal(b.ends_at, '2026-12-15T12:00:00Z');
  assert.deepEqual(b.breakdowns, ['AD_ID', 'CAMPAIGN_ID', 'DATE']);
  assert.deepEqual(b.fields, ['IMPRESSIONS', 'CLICKS', 'SPEND']);
});

test('utm values come from the link; Reddit macros are ignored', () => {
  assert.deepEqual(reddit.utmOf({ click_url: 'https://a.b/?utm_campaign=B3&utm_content={{AD_ID}}&x=1' }), { campaign: 'B3' });
  assert.deepEqual(reddit.utmOf({ click_url: 'https://a.b/', click_url_query_parameters: [{ name: 'utm_content', value: 'buy' }] }), { content: 'buy' });
  assert.deepEqual(reddit.utmOf({}), {});
  assert.equal(reddit.testOf(experiments, {}, ['NAS owners', 'B17 buy'])?.id, 'B17');
  assert.equal(reddit.testOf(experiments, { campaign: 'b3' }, ['B17'])?.id, 'B3');
  assert.equal(reddit.testOf(experiments, {}, ['Photographers']), null);
});

test('pull reads every page and writes one item per day in the Google item shape', async () => {
  const f = fakeReddit({ rotate: true });
  const { items, refreshToken, accountId } = await reddit.pull(cfg, experiments, { fetchImpl: f.fetchImpl, now, sleep: async () => {} });
  assert.equal(refreshToken, 'rt2');
  assert.equal(accountId, 'a2_one');
  assert.equal(items.length, 14);
  assert.ok(items.every((it) => it.channel === 'reddit' && it.app === 'backer'));
  const d14 = items.find((it) => it.date === '2026-12-14').rows;
  assert.deepEqual(d14.map((r) => [r.ad_id, r.experiment, r.variant, r.impressions, r.clicks, r.cost_cents]), [
    ['ad1', 'B3', 'nas-safety', 1000, 9, 421],
    ['ad2', 'B3', 'nas-ownership', 800, 4, 301],
    ['ad3', 'B17', 'buy-now', 50, 1, 99],
  ]);
  assert.equal(d14[0].ad_group, 'NAS owners');
  assert.equal(d14[0].campaign, 'B3 nas-ownership');
  // Days with no spend still get an item, so the dashboard can tell connected from not connected.
  assert.deepEqual(items.find((it) => it.date === '2026-12-15').rows.length, 1);
  assert.deepEqual(items.find((it) => it.date === '2026-12-03').rows, []);
  const report = f.calls.find((c) => c.url.endsWith('/reports'));
  assert.equal(report.init.method, 'POST');
  assert.equal(report.init.headers.authorization, 'Bearer acc');
  assert.ok(JSON.parse(report.init.body).data.starts_at);
});

test('pull uses the configured ad account and refuses to guess between several', async () => {
  const one = fakeReddit({ accounts: [{ id: 'a2_x' }, { id: 'a2_y' }] });
  await assert.rejects(reddit.pull(cfg, experiments, { fetchImpl: one.fetchImpl, now }), /2 ad accounts/);
  const set = fakeReddit();
  const r = await reddit.pull({ ...cfg, ad_account_id: 'a2_set' }, experiments, { fetchImpl: set.fetchImpl, now });
  assert.equal(r.accountId, 'a2_set');
  assert.ok(!set.calls.some((c) => c.url.includes('/me/businesses')));
  assert.equal(r.refreshToken, null);
});

test('API errors name the path but not the account id', async () => {
  const f = fakeReddit({ reportStatus: 403 });
  await assert.rejects(reddit.pull({ ...cfg, ad_account_id: 'a2_secretish' }, experiments, { fetchImpl: f.fetchImpl, now }),
    (e) => /403/.test(e.message) && !e.message.includes('a2_secretish'));
});

test('Reddit spend joins Reddit downloads and sales on the Experiments table', async () => {
  const f = fakeReddit();
  const { items } = await reddit.pull(cfg, experiments, { fetchImpl: f.fetchImpl, now, sleep: async () => {} });
  const stored = new Map(items.map((it) => [`ads#perf#reddit#${it.date}`, { json: JSON.stringify(it) }]));
  const catalog = { apps: [{ slug: 'backer', name: 'Backer', price_id: 'pri_backer' }], extra: {}, experiments };
  const snap = await buildSnapshot({
    now,
    paddle: async (path) => ({ data: path.startsWith('/transactions') ? [
      { id: 'txn_r', origin: 'web', status: 'completed', created_at: '2026-12-14T10:00:00Z', billed_at: '2026-12-14T10:01:00Z',
        custom_data: { channel: 'reddit', test: 'B17', variant: 'buy-now' }, items: [{ price: { id: 'pri_backer' } }],
        details: { payout_totals: { total: '499', tax: '0', earnings: '424' } } },
    ] : [], meta: { pagination: { has_more: false } } }),
    usageItems: async () => [],
    feedbackRows: async () => [],
    downloadItems: async () => [{ pk: 'dl#backer#2026-12-14', 'x:reddit|b3|nas-safety': 3, 'x:reddit|b3|ad2': 1 }],
    siteRows: null,
    attrVisitRows: null,
    adPerfItems: async (keys) => keys.filter((k) => stored.has(k)).map((k) => stored.get(k)),
    redditStatus: 'ok: 14 days read',
  }, catalog);
  const find = (t, v) => snap.attribution.find((r) => r.channel === 'reddit' && r.test === t && r.variant === v && r.date === '2026-12-14');
  assert.deepEqual(find('B3', 'nas-safety'), { app: 'backer', date: '2026-12-14', channel: 'reddit', test: 'B3', variant: 'nas-safety',
    impressions: 1000, clicks: 9, cost_cents: 421, visits: 0, visits_mobile: 0, visits_engaged: 0, downloads: 3, links: 0, checkouts: 0, paid: 0, net_cents: 0 });
  // utm_content={{AD_ID}} on the link: the download carries the ad id and still lands on that ad's row.
  assert.equal(find('B3', 'nas-ownership').downloads, 1);
  assert.equal(find('B17', 'buy-now').paid, 1);
  assert.equal(find('B17', 'buy-now').cost_cents, 99);
  assert.match(snap.status.ads, /^ok: reddit 4 ad-days/);
  assert.equal(snap.status.reddit, 'ok: 14 days read');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pull, pullChannel, seconds, videoHistory, viewsKey } from '../src/youtube.mjs';
import { buildSnapshot } from '../src/collect.mjs';
import { summarize, asText } from '../tools/report.mjs';

const CH = { channel_id: 'UCgolden', earlier_cuts: ['old'] };
const video = (id, views, extra = {}) => ({
  id, snippet: { channelId: 'UCgolden', title: `T ${id}`, publishedAt: '2026-12-29T10:00:00Z', description: `Try: https://goldenplan.ai/?utm_source=youtube&utm_content=Lesson-${id}\n\nmore`, ...extra },
  status: { privacyStatus: id === 'old' ? 'unlisted' : 'public' }, contentDetails: { duration: 'PT2M5S' }, statistics: { viewCount: String(views), likeCount: '1' },
});

// A fake YouTube: two pages of uploads (public only, as a key sees them), videos by id.
function fake(videos, { status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (status !== 200) return { ok: false, status, json: async () => ({ error: { errors: [{ reason: 'quotaExceeded' }] } }) };
    const u = new URL(url); const q = u.searchParams; const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (u.pathname.endsWith('/channels')) return ok({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'UU' } }, statistics: { subscriberCount: '3' } }] });
    if (u.pathname.endsWith('/playlistItems')) return ok(q.get('pageToken') ? { items: [{ contentDetails: { videoId: 'b' } }] } : { items: [{ contentDetails: { videoId: 'a' } }], nextPageToken: 'p2' });
    return ok({ items: q.get('id').split(',').map((id) => videos[id]).filter(Boolean) });
  };
  return { calls, fetchImpl };
}

test('a pull counts public videos, earlier cuts and ids seen before, and keeps the key out of addresses', async () => {
  const f = fake({ a: video('a', 5), b: video('b', 0), old: video('old', 4), gone: video('gone', 2), other: video('other', 9, { channelId: 'UCelse' }) });
  const got = await pullChannel({ api_key: 'KEY' }, 'golden', CH, ['gone', 'a', 'other'], { fetchImpl: f.fetchImpl, now: new Date('2027-01-02T03:00:00Z') });
  assert.deepEqual(got.videos.map((v) => [v.id, v.views, v.status]).sort(), [['a', 5, 'public'], ['b', 0, 'public'], ['gone', 2, 'public'], ['old', 4, 'unlisted']]);
  assert.equal(got.day, '2027-01-02');
  assert.equal(got.subscribers, 3);
  assert.deepEqual([got.videos[0].slug.startsWith('lesson-'), got.videos[0].seconds, got.videos[0].comments], [true, 125, null]);
  assert.ok(f.calls.every((c) => !c.url.includes('KEY') && c.init.headers['x-goog-api-key'] === 'KEY'));
  assert.equal(seconds('PT1H2M'), 3720);
});

const day = (d, videos) => ({ app: 'golden', day: d, at: d + 'T12:00:00Z', channel: 'UCgolden', subscribers: 3, videos });
const v = (id, published, views) => ({ id, title: id, published: published + 'T10:00:00Z', status: 'public', slug: id, views, likes: 0, comments: 0 });

test('daily views are differences; a new video counts in full, an older one only from the second stored day', () => {
  const h = videoHistory([
    day('2026-12-31', [v('a', '2026-12-29', 13), v('b', '2026-12-31', 2), v('c', '2026-12-31', 7)]),
    day('2026-12-30', [v('a', '2026-12-29', 10)]),
    day('2027-01-02', [v('a', '2026-12-29', 20), v('b', '2026-12-31', 1), v('c', '2026-12-31', 7), v('late', '2026-12-01', 50)]),
  ]);
  const daily = Object.fromEntries(h.videos.map((x) => [x.id, x.daily]));
  assert.deepEqual(daily, { a: { '2026-12-31': 3, '2027-01-02': 7 }, b: { '2026-12-31': 2, '2027-01-02': -1 }, c: { '2026-12-31': 7 }, late: {} });
  assert.equal(h.since, '2026-12-30');
  assert.equal(videoHistory([]), null);
});

const catalog = { apps: [{ slug: 'golden', name: 'Golden' }, { slug: 'backer', name: 'Backer' }], extra: {}, experiments: { tests: [] }, channels: { golden: CH } };
const base = { now: new Date('2027-01-02T12:00:00Z'), paddle: null, usageItems: async () => [], feedbackRows: async () => [], downloadItems: async () => [], siteRows: null };

test('the snapshot has each video and daily views per app; other apps and the first day stay empty', async () => {
  const stored = { [viewsKey('golden', '2026-12-31')]: day('2026-12-31', [v('a', '2026-12-29', 13)]), [viewsKey('golden', '2027-01-01')]: day('2027-01-01', [v('a', '2026-12-29', 20)]) };
  const snap = await buildSnapshot({ ...base, ga4Property: '123', youtubeStatus: 'ok: 1 videos', videoItems: async (keys) => keys.filter((k) => stored[k]).map((k) => ({ pk: k, json: JSON.stringify(stored[k]) })) }, catalog);
  assert.equal(snap.videos.length, 1);
  assert.deepEqual(['2026-12-31', '2027-01-01', '2027-01-02'].map((d) => snap.series.golden[d].video_views), [null, 7, null]);
  assert.equal(snap.series.backer['2027-01-01'].video_views, null);
  assert.equal(snap.status.youtube, 'ok: 1 videos');
  assert.equal(snap.ga4Property, '123');
  const s = summarize(snap, { app: 'golden', since: '2027-01-01' });
  assert.deepEqual([s.videos[0].views, s.videos[0].total], [7, 20]);
  assert.match(asText(s), /7 \/ 20 a a/);
});

test('the pull stores today, says when no key is set, and a failure keeps what was stored', async () => {
  const items = new Map([['yt#golden#2027-01-01', { json: JSON.stringify(day('2027-01-01', [v('gone', '2026-12-29', 1)])) }]]);
  const db = { get: async (k) => items.get(k) || null, put: async (i) => items.set(i.pk, i) };
  const opts = { now: new Date('2027-01-02T12:00:00Z'), store: db };
  const missing = async () => { throw Object.assign(new Error('x'), { name: 'ResourceNotFoundException' }); };
  assert.match(await pull(catalog, { ...opts, readSecret: missing }), /^not connected/);
  const key = async () => ({ api_key: 'KEY' });
  assert.match(await pull(catalog, { ...opts, readSecret: key, fetchImpl: fake({}, { status: 403 }).fetchImpl }), /^error: golden: YouTube channels -> 403 quotaExceeded/);
  assert.equal(items.size, 1);
  assert.equal(await pull(catalog, { ...opts, readSecret: key, fetchImpl: fake({ a: video('a', 5), gone: video('gone', 2) }).fetchImpl }), 'ok: 2 videos');
  assert.equal(JSON.parse(items.get('yt#golden#2027-01-02').json).videos.length, 2);
});

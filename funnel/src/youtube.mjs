// Video views: public counts from the YouTube Data API v3, for each app channel in youtube/channels.json.
//
// An API key is enough (Secrets Manager highturtle/youtube, { api_key }): view counts are public, and a key can't post,
// edit or see anything private. YouTube only gives the count so far, never a history, so each day's counts are kept as
// yt#<app>#<day> in the funnel table and a day's views are the difference from the day before.
//
// A key lists only public videos. Old cuts are unlisted, so their ids come from `earlier_cuts` in channels.json and from
// what was stored before: a video that is unlisted later stays counted.
import { tag } from './attribution.mjs';

export const API = 'https://youtube.googleapis.com/youtube/v3';
export const viewsKey = (app, day) => `yt#${app}#${day}`;

const int = (v) => (v == null ? null : Number(v) || 0);
export const seconds = (iso) => {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : null;
};

async function get(cfg, path, query, fetchImpl) {
  // The key goes in a header, so it never shows up in an address that an error or a log could repeat.
  const res = await fetchImpl(`${API}/${path}?${new URLSearchParams(query)}`, { headers: { 'x-goog-api-key': cfg.api_key } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`YouTube ${path} -> ${res.status} ${j.error?.errors?.[0]?.reason || j.error?.status || ''}`.trim());
  return j;
}

// One channel's counts now. `known` are ids seen before.
export async function pullChannel(cfg, app, ch, known = [], { fetchImpl = fetch, now = new Date() } = {}) {
  const c = (await get(cfg, 'channels', { part: 'contentDetails,statistics', id: ch.channel_id }, fetchImpl)).items?.[0];
  if (!c) throw new Error(`YouTube has no channel ${ch.channel_id}`);
  const ids = new Set([...(ch.earlier_cuts || []), ...known]);
  for (let pageToken = ''; ;) {
    const j = await get(cfg, 'playlistItems', { part: 'contentDetails', playlistId: c.contentDetails.relatedPlaylists.uploads, maxResults: 50, ...(pageToken ? { pageToken } : {}) }, fetchImpl);
    for (const i of j.items || []) ids.add(i.contentDetails.videoId);
    if (!(pageToken = j.nextPageToken)) break;
  }
  const videos = [];
  const all = [...ids];
  for (let i = 0; i < all.length; i += 50) {
    const j = await get(cfg, 'videos', { part: 'snippet,statistics,status,contentDetails', id: all.slice(i, i + 50).join(',') }, fetchImpl);
    for (const v of j.items || []) {
      if (v.snippet.channelId !== ch.channel_id) continue;
      videos.push({
        id: v.id, title: v.snippet.title, published: v.snippet.publishedAt, status: v.status?.privacyStatus || '',
        // The utm_content its description links carry (youtube/lib.mjs): joins it to site visits and downloads.
        slug: tag(/[?&]utm_content=([\w.-]+)/.exec(v.snippet.description || '')?.[1]),
        seconds: seconds(v.contentDetails?.duration),
        views: int(v.statistics?.viewCount) ?? 0, likes: int(v.statistics?.likeCount), comments: int(v.statistics?.commentCount),
      });
    }
  }
  return { app, day: now.toISOString().slice(0, 10), at: now.toISOString(), channel: ch.channel_id, subscribers: int(c.statistics?.subscriberCount), videos };
}

// Today's YouTube counts into yt#<app>#<day> (each run replaces the day's item). A channel that fails keeps the counts
// stored before, and doesn't stop the others.
export async function pull(catalog, { store, readSecret, now = new Date(), fetchImpl = fetch }) {
  const channels = Object.entries(catalog.channels || {}).filter(([app, ch]) => ch.channel_id && catalog.apps.some((a) => a.slug === app));
  if (!channels.length) return 'not connected: no channel in youtube/channels.json';
  let cfg;
  try { cfg = await readSecret(); } catch (e) { if (e.name !== 'ResourceNotFoundException') return 'error: ' + e.message; }
  if (!cfg?.api_key) return 'not connected: add the YOUTUBE_API_KEY secret (see funnel/README.md, Video views)';
  const errors = []; let n = 0;
  for (const [app, ch] of channels) {
    try {
      // The newest stored day knows every id counted so far.
      let known = [];
      for (let back = 0; back < 30 && !known.length; back++) {
        const it = await store.get(viewsKey(app, new Date(now - back * 86400000).toISOString().slice(0, 10)));
        if (it) known = JSON.parse(it.json).videos.map((v) => v.id);
      }
      const got = await pullChannel(cfg, app, ch, known, { fetchImpl, now });
      await store.put({ pk: viewsKey(app, got.day), json: JSON.stringify(got) });
      n += got.videos.length;
    } catch (e) {
      console.log(JSON.stringify({ youtube: e.message, app }));
      errors.push(`${app}: ${e.message}`);
    }
  }
  return errors.length ? 'error: ' + errors.join('; ') : `ok: ${n} videos`;
}

// Stored days of one app -> its videos as of the newest day, each with `daily` (views gained per day).
// The first stored day has nothing to compare with, so older videos start at the day after. A video published since the
// last stored day is new, and all its views count.
export function videoHistory(items) {
  const sorted = [...items].sort((a, b) => (a.day < b.day ? -1 : 1));
  const newest = sorted.at(-1);
  if (!newest) return null;
  const seen = new Map(); const daily = new Map();
  let before = null;
  for (const it of sorted) {
    for (const v of it.videos) {
      const isNew = !seen.has(v.id) && v.published.slice(0, 10) >= (before || it.day);
      if (seen.has(v.id) || isNew) {
        const n = v.views - (seen.get(v.id) || 0);
        if (n) { if (!daily.has(v.id)) daily.set(v.id, {}); daily.get(v.id)[it.day] = n; }
      }
      seen.set(v.id, v.views);
    }
    before = it.day;
  }
  return {
    app: newest.app, channel: newest.channel, at: newest.at, since: sorted[0].day, subscribers: newest.subscribers,
    videos: newest.videos.map((v) => ({ ...v, daily: daily.get(v.id) || {} })),
  };
}

// Daily views per app for the trend chart. Days up to and including the first stored one stay null (not known).
// YouTube sometimes takes views back; a day never goes below zero on the chart.
export function addVideoViews(series, channels, days, counted = () => true) {
  for (const c of channels) {
    for (const d of days) {
      const cell = series[c.app]?.[d];
      if (!cell || d <= c.since || d > c.at.slice(0, 10) || !counted(d)) continue;
      cell.video_views = Math.max(0, c.videos.reduce((n, v) => n + (v.daily[d] || 0), 0));
    }
  }
}

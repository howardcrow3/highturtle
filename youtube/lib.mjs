// YouTube Data API v3: upload a video private, add its thumbnail, captions and playlist, then set its publish date.
// YouTube itself makes the video public at that time, so nothing has to be running then.
// Field rules come from Google's discovery document: https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest

import { open, readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';

export const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl'; // upload, captions, playlists and scheduling
const CHUNK = 16 * 1024 * 1024; // must be a multiple of 256 KiB

export const seconds = (t) => {
  if (!/^\d+(:[0-5]\d){1,2}$/.test(t)) return NaN;
  return t.split(':').reduce((n, p) => n * 60 + Number(p), 0);
};
const stamp = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${String(m).padStart(2, '0')}:${x}`;
};

// Which version of the app a video shows: a tag, plus a line viewers can read, because YouTube hides tags.
const goodVersion = (n) => /^\d+\.\d+(\.\d+)?$/.test(n || '');
const versionTag = (ch, n) => `${ch.name} ${n}`;
const versionLine = (ch, n) => `Filmed in ${ch.name} ${n}.`;
const allTags = (v, ch) => [...new Set([...(ch.tags || []), ...(v.tags || []), ...(v.app_version ? [versionTag(ch, v.app_version)] : [])])];

// Which plan a video's lesson needs, right under the "Try" link.
const planProblem = (ch, plan) => (ch.plans && !ch.plans.names.includes(plan) ? `"plan" must be one of ${ch.plans.names.join(', ')}` : '');
const planLine = (ch, plan) => `Plan: ${ch.name} ${plan}. Compare the plans: ${ch.plans.url}`;

export function description(v, ch) {
  const link = (u) => {
    const url = new URL(u);
    for (const [k, val] of Object.entries({ utm_source: 'youtube', utm_medium: 'video', utm_campaign: ch.campaign, utm_content: v.slug })) url.searchParams.set(k, val);
    return url.href;
  };
  const parts = [v.summary];
  if (v.help) parts.push(`Step by step, in writing: ${link(`${ch.help_url}${v.help}.html`)}`);
  parts.push(`Try ${ch.name}: ${link(ch.site_url)}`);
  if (ch.plans && v.plan) parts.push(planLine(ch, v.plan));
  if (v.chapters?.length) parts.push(['Chapters', ...v.chapters.map(([t, name]) => `${stamp(seconds(t))} ${name}`)].join('\n'));
  if (ch.footer?.length) parts.push(ch.footer.join('\n'));
  if (v.app_version) parts.push(versionLine(ch, v.app_version));
  return parts.join('\n\n');
}

// Everything that is wrong with a video file, all at once, before anything is sent.
export function problems(v, ch, { now = Date.now() } = {}) {
  const out = [];
  for (const k of ['slug', 'title', 'summary', 'file']) if (!v[k]) out.push(`"${k}" is missing`);
  if (out.length) return out;
  if (!/^[a-z0-9-]+$/.test(v.slug)) out.push('"slug" may only use a-z, 0-9 and dashes');
  if (!goodVersion(v.app_version)) out.push('"app_version" must be the version the video was filmed in, like 0.26.0');
  if (planProblem(ch, v.plan)) out.push(planProblem(ch, v.plan));
  if ([...v.title].length > 100) out.push(`title is ${[...v.title].length} characters; YouTube allows 100`);
  if (ch.title_must_include && !v.title.toLowerCase().includes(ch.title_must_include.toLowerCase())) out.push(`title must include "${ch.title_must_include}"`);
  if (v.chapters?.length) {
    const at = v.chapters.map(([t]) => seconds(t));
    if (at.some(Number.isNaN)) out.push('a chapter time is not m:ss or h:mm:ss');
    else {
      if (at[0] !== 0) out.push('the first chapter must start at 0:00');
      if (at.length < 3) out.push('YouTube needs at least 3 chapters');
      if (at.some((s, i) => i && s - at[i - 1] < 10)) out.push('chapters must be in order and at least 10 seconds apart');
    }
  }
  const d = out.length ? '' : description(v, ch);
  if (/[<>]/.test(v.title + d)) out.push('title and description cannot contain < or >');
  if ([...d].length > 5000) out.push('description is over 5,000 characters');
  const tags = allTags(v, ch);
  if (tags.reduce((n, t) => n + t.length + 1 + (t.includes(' ') ? 2 : 0), 0) > 500) out.push('tags are over 500 characters');
  if (v.publish_at) out.push(...dateProblems(v.publish_at, now));
  return out;
}

export function dateProblems(at, now = Date.now()) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(at) || Number.isNaN(Date.parse(at))) return ['the publish date needs a time zone, like 2027-01-12T09:00:00-08:00'];
  return Date.parse(at) < now + 15 * 60e3 ? ['the publish date must be at least 15 minutes from now'] : [];
}

export function videoBody(v, ch) {
  return {
    snippet: {
      title: v.title,
      description: description(v, ch),
      tags: allTags(v, ch),
      categoryId: ch.category_id,
      defaultLanguage: ch.language,
      defaultAudioLanguage: ch.language,
    },
    status: status(ch),
  };
}

// Always the full set: a YouTube status update resets embedding and public stats when they are left out.
const status = (ch, extra = {}) => ({
  privacyStatus: 'private', embeddable: true, publicStatsViewable: true, license: 'youtube',
  selfDeclaredMadeForKids: false, containsSyntheticMedia: ch.ai_made !== false, ...extra,
});

export async function loadVideo(path) {
  const v = JSON.parse(await readFile(path, 'utf8'));
  for (const k of ['file', 'thumbnail', 'captions']) if (v[k]) v[k] = resolve(dirname(path), v[k]);
  return v;
}

export async function accessToken({ clientId, clientSecret, refreshToken }, { fetchImpl = fetch, tokenUrl = 'https://oauth2.googleapis.com/token' } = {}) {
  const res = await fetchImpl(tokenUrl, { method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }) });
  const j = await res.json().catch(() => ({}));
  if (j.error === 'invalid_grant') throw new Error('Google no longer accepts the YouTube sign-in. Make a new refresh token (youtube/README.md, "Connect a channel").');
  if (!j.access_token) throw new Error(`Google sign-in failed: ${res.status} ${j.error || ''}`.trim());
  return j.access_token;
}

export function client(token, { fetchImpl = fetch, base = 'https://youtube.googleapis.com', sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), log = () => {} } = {}) {
  const auth = { authorization: `Bearer ${token}` };
  const fail = async (res, what) => {
    const j = await res.json().catch(() => ({}));
    const reason = j?.error?.errors?.[0]?.reason;
    return Object.assign(new Error(`${what}: ${res.status} ${j?.error?.message || ''}${reason ? ` (${reason})` : ''}`), { status: res.status, reason });
  };
  async function call(method, path, query, body) {
    const res = await fetchImpl(`${base}/youtube/v3/${path}?${new URLSearchParams(query)}`, { method, headers: { ...auth, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    if (!res.ok) throw await fail(res, `${method} ${path}`);
    return res.status === 204 ? null : res.json();
  }
  async function pages(path, query) {
    const items = [];
    for (let pageToken = ''; ;) {
      const j = await call('GET', path, { ...query, maxResults: 50, ...(pageToken ? { pageToken } : {}) });
      items.push(...(j.items || []));
      if (!(pageToken = j.nextPageToken)) return items;
    }
  }

  // The resumable protocol: a dropped connection carries on from the last byte YouTube kept.
  async function send(path, query, meta, file, type) {
    const { size } = await stat(file);
    const start = await fetchImpl(`${base}/resumable/upload/youtube/v3/${path}?${new URLSearchParams({ ...query, uploadType: 'resumable' })}`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size), 'x-upload-content-type': type },
      body: meta ? JSON.stringify(meta) : '',
    });
    if (!start.ok) throw await fail(start, `start ${path}`);
    const url = start.headers.get('location');
    if (!url) throw new Error(`start ${path}: YouTube gave no upload address`);
    const fh = await open(file);
    try {
      let from = 0;
      for (let tries = 0; ;) {
        let res;
        try {
          if (tries) { // ask how much arrived
            res = await fetchImpl(url, { method: 'PUT', headers: { ...auth, 'content-range': `bytes */${size}` } });
          } else {
            const buf = Buffer.alloc(Math.min(CHUNK, size - from));
            await fh.read(buf, 0, buf.length, from);
            res = await fetchImpl(url, { method: 'PUT', headers: { ...auth, 'content-type': type, 'content-range': `bytes ${from}-${from + buf.length - 1}/${size}` }, body: buf });
          }
        } catch (e) { res = { status: 599, ok: false, json: async () => ({ error: { message: e.message } }) }; }
        if (res.ok) return await res.json();
        if (res.status === 308) {
          const range = res.headers.get('range');
          const next = range ? Number(range.split('-')[1]) + 1 : 0;
          if (next > from) log(`${Math.round((next / size) * 100)}% sent`);
          from = next; tries = 0;
          continue;
        }
        if (res.status < 500 || ++tries > 5) throw await fail(res, `send ${path}`);
        await sleep(1000 * 2 ** tries);
      }
    } finally { await fh.close(); }
  }
  return { call, pages, send };
}

// Refuses to touch any channel but the one written in channels.json, so a video can't land on a personal channel.
export async function channel(yt, ch) {
  const [mine] = (await yt.call('GET', 'channels', { part: 'id,snippet,contentDetails', mine: 'true' })).items || [];
  if (!mine) throw new Error('This Google sign-in has no YouTube channel.');
  const found = { id: mine.id, name: mine.snippet.title, uploads: mine.contentDetails.relatedPlaylists.uploads };
  if (!ch.channel_id) throw Object.assign(new Error(`channel_id in channels.json is empty. The sign-in is for "${found.name}" (${found.id}). If that is the right channel, put that id there.`), { found });
  if (ch.channel_id !== found.id) throw Object.assign(new Error(`Stopped: the sign-in is for "${found.name}" (${found.id}), not the channel in channels.json (${ch.channel_id}).`), { found });
  return found;
}

// By title, or by id when two versions share a title. Never guesses between two, and only finds videos on this channel.
// `old` is the video a new cut replaces: it may have the same title, and is never taken for the new one. Nor is an unlisted one.
export async function findVideo(yt, me, title, id, old) {
  const all = (await yt.pages('playlistItems', { part: 'snippet', playlistId: me.uploads })).map((i) => ({ id: i.snippet.resourceId.videoId, title: i.snippet.title }));
  if (id) {
    if (!all.some((x) => x.id === id)) throw new Error(`Video ${id} is not on this channel.`);
    return id;
  }
  let hits = all.filter((x) => x.title === title && x.id !== old);
  if (old) { // earlier cuts are unlisted and share the title; a new cut is private, or public once published
    const was = await Promise.all(hits.map(async (x) => (await yt.call('GET', 'videos', { part: 'status', id: x.id })).items?.[0]?.status.privacyStatus));
    hits = hits.filter((x, i) => was[i] !== 'unlisted');
  }
  if (hits.length > 1) throw new Error(`Stopped: ${hits.length} videos on the channel are called "${title}" (${hits.map((x) => x.id).join(', ')}). Say which one with --id.`);
  return hits[0]?.id;
}

// The playlist is public, so a video joins it only once it has a publish date or is public.
// A new cut takes the place of the one it replaces; that one leaves the playlist, because an unlisted video would still show there.
export async function addToPlaylist(yt, ch, id, old) {
  let list = (await yt.pages('playlists', { part: 'snippet', mine: 'true' })).find((p) => p.snippet.title === ch.playlist);
  list ||= await yt.call('POST', 'playlists', { part: 'snippet,status' }, { snippet: { title: ch.playlist, description: ch.playlist_description || '' }, status: { privacyStatus: 'public' } });
  const items = await yt.pages('playlistItems', { part: 'snippet', playlistId: list.id });
  const item = (x) => x && items.find((i) => i.snippet.resourceId.videoId === x);
  const was = item(old);
  if (!item(id)) await yt.call('POST', 'playlistItems', { part: 'snippet' }, { snippet: { playlistId: list.id, resourceId: { kind: 'youtube#video', videoId: id }, ...(was ? { position: was.snippet.position } : {}) } });
  if (was) await yt.call('DELETE', 'playlistItems', { id: was.id });
}

export async function setDate(yt, ch, id, at) {
  const wrong = dateProblems(at);
  if (wrong.length) throw new Error(wrong[0]);
  const [now] = (await yt.call('GET', 'videos', { part: 'status', id })).items || [];
  if (!now) throw new Error(`No video ${id} on this channel.`);
  if (now.status.privacyStatus !== 'private') throw new Error(`Video ${id} is already ${now.status.privacyStatus}; only a private video can be given a publish date.`);
  const res = await yt.call('PUT', 'videos', { part: 'status' }, { id, status: status(ch, { publishAt: new Date(at).toISOString() }) });
  if (!res.status?.publishAt) throw new Error(`YouTube did not keep the publish date for ${id}. It is still private.`);
  return res.status.publishAt;
}

// Now, instead of on a date. A video that is already public only joins the playlist.
// With `old`, the video this one replaces, that one becomes unlisted once the new one is public: its links keep working.
export async function publish(yt, ch, id, old) {
  if (old === id) throw new Error(`Video ${id} cannot replace itself.`);
  const read = async (x) => {
    const [found] = (await yt.call('GET', 'videos', { part: 'status', id: x })).items || [];
    if (!found) throw new Error(`No video ${x} on this channel.`);
    return found;
  };
  const now = await read(id), was = old && await read(old);
  if (now.status.privacyStatus !== 'public') await yt.call('PUT', 'videos', { part: 'status' }, { id, status: status(ch, { privacyStatus: 'public' }) });
  if (ch.playlist) await addToPlaylist(yt, ch, id, old);
  if (was?.status.privacyStatus === 'public') await yt.call('PUT', 'videos', { part: 'status' }, { id: old, status: status(ch, { privacyStatus: 'unlisted' }) });
}

// For a video already up. A snippet update drops whatever is left out, so everything else is sent back as it was.
// With a plan, that line is set in the same change; without one it is left alone.
export async function setVersion(yt, ch, id, n, plan) {
  if (!goodVersion(n)) throw new Error('app_version must look like 0.26.0');
  if (plan && planProblem(ch, plan)) throw new Error(planProblem(ch, plan));
  const [now] = (await yt.call('GET', 'videos', { part: 'snippet', id })).items || [];
  if (!now) throw new Error(`No video ${id} on this channel.`);
  const { title, categoryId, defaultLanguage, defaultAudioLanguage } = now.snippet;
  const oldTag = (t) => t.startsWith(`${ch.name} `) && goodVersion(t.slice(ch.name.length + 1));
  const oldLine = (p) => p.startsWith(`Filmed in ${ch.name} `);
  const tags = [...(now.snippet.tags || []).filter((t) => !oldTag(t)), versionTag(ch, n)];
  let parts = now.snippet.description.split('\n\n').filter((p) => !oldLine(p));
  if (plan && ch.plans) {
    const tryIt = `Try ${ch.name}: `;
    parts = parts.filter((p) => !p.startsWith(`Plan: ${ch.name} `));
    const i = parts.findIndex((p) => p.startsWith(tryIt));
    if (i < 0) throw new Error(`${id} has no "${tryIt.trim()}" line, so there is no place for its plan.`);
    parts.splice(i + 1, 0, planLine(ch, plan));
  }
  const text = [...parts, versionLine(ch, n)].join('\n\n');
  if (text === now.snippet.description && now.snippet.tags?.includes(versionTag(ch, n))) return false;
  await yt.call('PUT', 'videos', { part: 'snippet' }, { id, snippet: { title, description: text, tags, categoryId, defaultLanguage, defaultAudioLanguage } });
  return true;
}

// Upload private, add the extras, and only then set the date: a video missing its thumbnail or captions never goes public.
// Safe to run again: a video already on the channel is not uploaded twice, and only what is missing is added.
export async function post(yt, ch, v, { log = () => {}, id: known } = {}) {
  const me = await channel(yt, ch);
  let id = await findVideo(yt, me, v.title, known, v.replaces);
  if (id) log(`already on the channel (${id}); adding what is missing`);
  else {
    const made = await yt.send('videos', { part: 'snippet,status' }, videoBody(v, ch), v.file, 'video/*');
    id = made.id;
    log(`uploaded, private: https://youtu.be/${id}`);
  }
  const failed = [];
  const step = async (name, fn) => { try { await fn(); log(`${name}: done`); } catch (e) { failed.push(`${name}: ${e.message}`); } };
  if (v.thumbnail) await step('thumbnail', () => yt.send('thumbnails/set', { videoId: id }, null, v.thumbnail, extname(v.thumbnail).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg'));
  if (v.captions) await step('captions', async () => {
    const has = ((await yt.call('GET', 'captions', { part: 'snippet', videoId: id })).items || []).some((c) => c.snippet.trackKind !== 'asr' && c.snippet.trackKind !== 'ASR');
    if (!has) await yt.send('captions', { part: 'snippet' }, { snippet: { videoId: id, language: ch.language, name: 'English' } }, v.captions, 'application/octet-stream');
  });
  if (ch.playlist && v.publish_at) await step(`playlist "${ch.playlist}"`, () => addToPlaylist(yt, ch, id));
  if (failed.length) return { id, failed, publishAt: null };
  if (!v.publish_at) return { id, failed, publishAt: null };
  try { return { id, failed, publishAt: await setDate(yt, ch, id, v.publish_at) }; }
  catch (e) { return { id, failed: [`publish date: ${e.message}`], publishAt: null }; }
}

export async function missingFiles(v) {
  const out = [];
  for (const k of ['file', 'thumbnail', 'captions']) if (v[k] && !(await stat(v[k]).catch(() => null))?.size) out.push(`${k} not found or empty: ${basename(v[k])}`);
  return out;
}

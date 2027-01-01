import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as yt from '../lib.mjs';

const ch = { ...JSON.parse(await readFile(new URL('../channels.json', import.meta.url))).golden, channel_id: 'UCgolden' };
const example = JSON.parse(await readFile(new URL('../example/video.json', import.meta.url)));
const NOW = Date.parse('2027-01-01T00:00:00Z');
const soon = () => new Date(Date.now() + 86400e3).toISOString().replace(/\.\d+Z/, 'Z');

// A small stand-in for YouTube that keeps what it is sent.
async function fake({ me = 'UCgolden', dropAt = 0, thumbFails = false } = {}) {
  const s = { videos: {}, uploads: [], playlists: [], items: [], captions: [], thumbs: 0, bytes: 0, inserts: 0, puts: 0, sessions: {} };
  let drop = dropAt;
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const json = (o, code = 200, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const p = u.pathname.replace('/youtube/v3/', '');
    if (u.pathname.startsWith('/resumable/upload/')) {
      const what = u.pathname.split('/youtube/v3/')[1];
      if (what === 'thumbnails/set' && thumbFails) return json({ error: { message: 'Not allowed', errors: [{ reason: 'forbidden' }] } }, 403);
      const sid = String(Object.keys(s.sessions).length + 1);
      s.sessions[sid] = { what, meta: raw.length ? JSON.parse(raw) : null, got: 0 };
      return json({}, 200, { location: `http://127.0.0.1:${server.address().port}/session/${sid}` });
    }
    if (u.pathname.startsWith('/session/')) {
      const ses = s.sessions[u.pathname.split('/')[2]];
      const m = /bytes (?:(\d+)-(\d+)|\*)\/(\d+)/.exec(req.headers['content-range']);
      const kept = () => json({}, 308, ses.got ? { range: `bytes=0-${ses.got - 1}` } : {});
      if (m[1] !== undefined) {
        assert.equal(Number(m[1]), ses.got);
        if (drop && ses.what === 'videos' && ses.got >= drop) { drop = 0; ses.got += 1024 * 1024; return json({}, 503); }
        ses.got += raw.length;
      }
      if (ses.got < Number(m[3])) return kept();
      if (ses.what === 'videos') {
        s.inserts++; s.bytes = ses.got; const id = `vid${s.inserts}`;
        s.videos[id] = { id, ...ses.meta }; s.uploads.push(id);
        return json(s.videos[id]);
      }
      if (ses.what === 'captions') s.captions.push(ses.meta); else s.thumbs++;
      return json({});
    }
    const body = raw.length ? JSON.parse(raw) : null;
    if (p === 'channels') return json({ items: [{ id: me, snippet: { title: 'Golden' }, contentDetails: { relatedPlaylists: { uploads: 'UU' } } }] });
    if (p === 'playlistItems' && req.method === 'GET') return json({ items: u.searchParams.get('playlistId') === 'UU' ? s.uploads.map((id) => ({ snippet: { title: s.videos[id].snippet.title, resourceId: { videoId: id } } })) : s.items });
    if (p === 'playlistItems' && req.method === 'DELETE') { s.items = s.items.filter((i) => i.id !== u.searchParams.get('id')); res.writeHead(204); return res.end(); }
    if (p === 'playlistItems') { const at = body.snippet.position ?? s.items.length; s.items.splice(at, 0, { id: `item-${body.snippet.resourceId.videoId}`, ...body }); s.items.forEach((i, n) => { i.snippet.position = n; }); return json(body); }
    if (p === 'playlists' && req.method === 'GET') return json({ items: s.playlists });
    if (p === 'playlists') { s.playlists.push({ id: 'PL1', ...body }); return json(s.playlists[0]); }
    if (p === 'captions') return json({ items: s.captions });
    if (p === 'videos' && req.method === 'GET') return json({ items: [s.videos[u.searchParams.get('id')]].filter(Boolean) });
    if (p === 'videos') { s.puts++; for (const part of u.searchParams.get('part').split(',')) s.videos[body.id][part] = body[part]; return json(s.videos[body.id]); }
    json({ error: { message: `no ${p}` } }, 404);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  s.yt = yt.client('t', { base: `http://127.0.0.1:${server.address().port}`, sleep: async () => {} });
  s.close = () => { server.closeAllConnections(); server.close(); };
  return s;
}

async function video(size = 2000, extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'yt-'));
  const v = { ...example, publish_at: soon(), file: join(dir, 'v.mp4'), thumbnail: join(dir, 't.png'), captions: join(dir, 'c.srt'), ...extra };
  await writeFile(v.file, Buffer.alloc(size, 1)); await writeFile(v.thumbnail, 'png!'); await writeFile(v.captions, '1\n');
  return v;
}

test('the example is valid, and its description has chapters, tagged links and the AI and advice lines', () => {
  assert.deepEqual(yt.problems(example, ch, { now: NOW }), []);
  const d = yt.description(example, ch);
  assert.match(d, /^00:00 What/m);
  assert.match(d, /goldenplan\.ai\/help\/first-statements\.html\?utm_source=youtube/);
  assert.match(d, /not financial, tax or legal advice/);
  assert.match(d, /AI-generated/);
});

test('mistakes are caught before anything is sent', () => {
  const bad = (x) => yt.problems({ ...example, ...x }, ch, { now: NOW }).join();
  assert.match(bad({ title: 'Add statements' }), /must include/);
  assert.match(bad({ title: `Golden finance app ${'x'.repeat(100)}` }), /allows 100/);
  assert.match(bad({ chapters: [['0:05', 'a'], ['0:20', 'b'], ['0:40', 'c']] }), /start at 0:00/);
  assert.match(bad({ chapters: [['0:00', 'a'], ['0:05', 'b'], ['0:40', 'c']] }), /10 seconds/);
  assert.match(bad({ publish_at: '2027-02-02T09:00:00' }), /time zone/);
  assert.match(bad({ publish_at: '2026-12-01T09:00:00Z' }), /15 minutes/);
  assert.match(bad({ summary: 'a < b' }), /cannot contain/);
});

test('posts private first, adds everything, then sets the date with embedding and the AI answer kept on', async () => {
  const s = await fake(); const v = await video();
  const r = await yt.post(s.yt, ch, v);
  assert.deepEqual(r.failed, []);
  assert.equal(s.sessions[1].meta.status.privacyStatus, 'private');
  assert.equal(s.sessions[1].meta.status.publishAt, undefined);
  const st = s.videos.vid1.status;
  assert.equal(Date.parse(st.publishAt), Date.parse(v.publish_at));
  assert.ok(st.privacyStatus === 'private' && st.embeddable && st.publicStatsViewable && st.containsSyntheticMedia && !st.selfDeclaredMadeForKids);
  assert.deepEqual([s.thumbs, s.captions.length, s.items.length, s.playlists.length], [1, 1, 1, 1]);
  s.close();
});

test('running again does not upload, caption or list twice', async () => {
  const s = await fake(); const v = await video();
  await yt.post(s.yt, ch, v); await yt.post(s.yt, ch, v);
  assert.deepEqual([s.inserts, s.captions.length, s.items.length, s.playlists.length], [1, 1, 1, 1]);
  s.close();
});

test('a dropped upload carries on from what YouTube kept', async () => {
  const s = await fake({ dropAt: 1 }); const size = 40 * 1024 * 1024;
  const r = await yt.post(s.yt, ch, await video(size));
  assert.deepEqual(r.failed, []);
  assert.deepEqual([s.bytes, s.inserts], [size, 1]);
  s.close();
});

test('stops before uploading when the sign-in is another channel, or none is set', async () => {
  const s = await fake({ me: 'UCpersonal' }); const v = await video();
  await assert.rejects(yt.post(s.yt, ch, v), /Stopped/);
  await assert.rejects(yt.post(s.yt, { ...ch, channel_id: '' }, v), /UCpersonal/);
  assert.equal(s.inserts, 0);
  s.close();
});

test('a failed thumbnail leaves the video private with no date', async () => {
  const s = await fake({ thumbFails: true });
  const r = await yt.post(s.yt, ch, await video());
  assert.match(r.failed.join(), /thumbnail/);
  assert.equal(r.publishAt, null);
  assert.equal(s.videos.vid1.status.publishAt, undefined);
  s.close();
});

test('a video already public is never pulled back to private by a new date', async () => {
  const s = await fake(); const v = await video();
  await yt.post(s.yt, ch, v); s.videos.vid1.status = { privacyStatus: 'public' };
  await assert.rejects(yt.setDate(s.yt, ch, 'vid1', soon()), /already public/);
  s.close();
});

test('a video with no date stays private and creates no public playlist', async () => {
  const s = await fake(); const r = await yt.post(s.yt, ch, await video(2000, { publish_at: undefined }));
  assert.deepEqual(r, { id: 'vid1', failed: [], publishAt: null });
  assert.deepEqual([s.playlists.length, s.items.length, s.thumbs, s.captions.length], [0, 0, 1, 1]);
  assert.equal(s.videos.vid1.status.privacyStatus, 'private');
  s.close();
});

test('two videos with one title: stops, unless told the id, and only takes ids on this channel', async () => {
  const s = await fake(); const v = await video(2000, { publish_at: undefined });
  await yt.post(s.yt, ch, v); s.videos.vid2 = { ...s.videos.vid1, id: 'vid2' }; s.uploads.push('vid2');
  const me = await yt.channel(s.yt, ch);
  await assert.rejects(yt.findVideo(s.yt, me, v.title), /vid1, vid2.*--id/);
  await assert.rejects(yt.post(s.yt, ch, v), /--id/);
  assert.equal(await yt.findVideo(s.yt, me, undefined, 'vid2'), 'vid2');
  await assert.rejects(yt.findVideo(s.yt, me, v.title, 'other'), /not on this channel/);
  assert.equal(s.inserts, 1);
  s.close();
});

test('the app version goes in the tags and on the last line of the description', () => {
  const { snippet } = yt.videoBody({ ...example, app_version: '0.26.1' }, ch);
  assert.ok(snippet.tags.includes('Golden 0.26.1'));
  assert.match(snippet.description, /\n\nFilmed in Golden 0\.26\.1\.$/);
});

test('a video without a proper app version is caught before anything is sent', () => {
  assert.match(yt.problems({ ...example, app_version: undefined }, ch, { now: NOW }).join(), /app_version/);
  assert.match(yt.problems({ ...example, app_version: 'latest' }, ch, { now: NOW }).join(), /app_version/);
});

test('setting the version on a video already up changes only its tags and description', async () => {
  const s = await fake(); const v = await video(); await yt.post(s.yt, ch, v);
  s.videos.vid1.snippet = { title: 'T', description: 'About it.\n\nThe end.', tags: ['a'], categoryId: '27', defaultLanguage: 'en-US', defaultAudioLanguage: 'en-US' };
  const status = { ...s.videos.vid1.status };
  await yt.setVersion(s.yt, ch, 'vid1', '0.26.1');
  assert.deepEqual(s.videos.vid1.snippet, { title: 'T', description: 'About it.\n\nThe end.\n\nFilmed in Golden 0.26.1.', tags: ['a', 'Golden 0.26.1'], categoryId: '27', defaultLanguage: 'en-US', defaultAudioLanguage: 'en-US' });
  assert.deepEqual(s.videos.vid1.status, status);
  s.close();
});

test('setting the version again replaces the old one, and the same one writes nothing', async () => {
  const s = await fake(); await yt.post(s.yt, ch, await video());
  await yt.setVersion(s.yt, ch, 'vid1', '0.26.1'); await yt.setVersion(s.yt, ch, 'vid1', '0.27.0');
  const { tags, description } = s.videos.vid1.snippet; const puts = s.puts;
  assert.deepEqual(tags.filter((t) => /^Golden \d/.test(t)), ['Golden 0.27.0']);
  assert.deepEqual(description.match(/Filmed in .*/g), ['Filmed in Golden 0.27.0.']);
  await yt.setVersion(s.yt, ch, 'vid1', '0.27.0');
  assert.equal(s.puts, puts);
  await assert.rejects(yt.setVersion(s.yt, ch, 'vid1', 'new'), /app_version/);
  s.close();
});

test('publish makes a private video public with its other settings kept, and adds it to the playlist', async () => {
  const s = await fake(); await yt.post(s.yt, ch, await video(2000, { publish_at: undefined }));
  await yt.publish(s.yt, ch, 'vid1');
  const st = s.videos.vid1.status;
  assert.ok(st.privacyStatus === 'public' && st.embeddable && st.publicStatsViewable && st.containsSyntheticMedia && !st.selfDeclaredMadeForKids);
  assert.deepEqual([s.playlists[0].snippet.title, s.items.map((i) => i.snippet.resourceId.videoId)], ['Learn Golden', ['vid1']]);
  s.close();
});

test('publishing a video that is already public only adds it to the playlist, once', async () => {
  const s = await fake(); await yt.post(s.yt, ch, await video(2000, { publish_at: undefined }));
  s.videos.vid1.status = { privacyStatus: 'public' };
  await yt.publish(s.yt, ch, 'vid1'); await yt.publish(s.yt, ch, 'vid1');
  assert.deepEqual([s.puts, s.items.length], [0, 1]);
  s.close();
});

test('the plan a video needs is named under the site link, with a link to the plans', () => {
  const d = yt.description({ ...example, plan: 'Basic' }, ch).split('\n\n');
  const i = d.findIndex((p) => p.startsWith('Try Golden: '));
  assert.equal(d[i + 1], 'Plan: Golden Basic. Compare the plans: https://goldenplan.ai/#pricing');
});

test('a video without one of the app\'s plans is caught before anything is sent', () => {
  assert.match(yt.problems({ ...example, plan: undefined }, ch, { now: NOW }).join(), /"plan" must be one of Basic, Pro, Investor/);
  assert.match(yt.problems({ ...example, plan: 'Free' }, ch, { now: NOW }).join(), /"plan"/);
  assert.deepEqual(yt.problems({ ...example, plan: undefined }, { ...ch, plans: undefined }, { now: NOW }), []);
});

test('setting the plan on a video already up adds or replaces one line, in the same change as the version', async () => {
  const s = await fake(); await yt.post(s.yt, ch, await video()); const before = s.puts;
  s.videos.vid1.snippet = { title: 'T', description: 'About it.\n\nTry Golden: https://goldenplan.ai/?utm_content=x\n\nChapters\n00:00 Hi', tags: ['a'] };
  await yt.setVersion(s.yt, ch, 'vid1', '0.26.1', 'Pro');
  await yt.setVersion(s.yt, ch, 'vid1', '0.26.1', 'Basic');
  const want = 'About it.\n\nTry Golden: https://goldenplan.ai/?utm_content=x\n\nPlan: Golden Basic. Compare the plans: https://goldenplan.ai/#pricing\n\nChapters\n00:00 Hi\n\nFilmed in Golden 0.26.1.';
  assert.equal(s.videos.vid1.snippet.description, want);
  await yt.setVersion(s.yt, ch, 'vid1', '0.26.1', 'Basic');
  await yt.setVersion(s.yt, ch, 'vid1', '0.26.1');
  assert.equal(s.videos.vid1.snippet.description, want);
  assert.equal(s.puts - before, 2);
  await assert.rejects(yt.setVersion(s.yt, ch, 'vid1', '0.26.1', 'Free'), /"plan"/);
  s.close();
});

// Three public videos in the playlist, and a new cut of the middle one with the same title.
async function recut() {
  const s = await fake();
  for (const title of ['A', 'B', 'C']) { const t = `${title} | Golden finance app`; await yt.post(s.yt, ch, await video(2000, { title: t, publish_at: undefined })); await yt.publish(s.yt, ch, `vid${s.inserts}`); }
  return { s, v: await video(2000, { title: 'B | Golden finance app', publish_at: undefined, replaces: 'vid2' }) };
}
const order = (s) => s.items.map((i) => i.snippet.resourceId.videoId);

test('a new cut with the old title is uploaded as its own video, once, and the old one is left alone until it is published', async () => {
  const { s, v } = await recut();
  assert.equal((await yt.post(s.yt, ch, v)).id, 'vid4');
  assert.equal((await yt.post(s.yt, ch, v)).id, 'vid4');
  assert.equal(s.inserts, 4);
  assert.equal(s.videos.vid2.status.privacyStatus, 'public');
  assert.deepEqual(order(s), ['vid1', 'vid2', 'vid3']);
  s.close();
});

test('publishing a new cut puts it in the old one\'s place in the playlist, and unlists the old one with its other settings kept', async () => {
  const { s, v } = await recut(); await yt.post(s.yt, ch, v);
  await yt.publish(s.yt, ch, 'vid4', 'vid2');
  assert.equal(s.videos.vid4.status.privacyStatus, 'public');
  const old = s.videos.vid2.status;
  assert.ok(old.privacyStatus === 'unlisted' && old.embeddable && old.publicStatsViewable && old.containsSyntheticMedia && !old.selfDeclaredMadeForKids);
  assert.deepEqual(order(s), ['vid1', 'vid4', 'vid3']);
  const puts = s.puts; await yt.publish(s.yt, ch, 'vid4', 'vid2');
  assert.deepEqual([s.puts, order(s)], [puts, ['vid1', 'vid4', 'vid3']]);
  s.close();
});

test('a third cut is not mistaken for an earlier one with the same title that is already unlisted', async () => {
  const { s, v } = await recut();
  s.videos.vid1.snippet.title = v.title; s.videos.vid1.status.privacyStatus = 'unlisted';
  assert.equal((await yt.post(s.yt, ch, v)).id, 'vid4');
  assert.equal((await yt.post(s.yt, ch, v)).id, 'vid4');
  assert.equal(s.inserts, 4);
  s.close();
});

test('if the new cut does not go public, the old one stays public and in the playlist', async () => {
  const { s, v } = await recut(); await yt.post(s.yt, ch, v);
  const call = s.yt.call; s.yt.call = (m, p, ...r) => (m === 'PUT' && p === 'videos' ? Promise.reject(new Error('no')) : call(m, p, ...r));
  await assert.rejects(yt.publish(s.yt, ch, 'vid4', 'vid2'), /no/);
  assert.equal(s.videos.vid2.status.privacyStatus, 'public');
  assert.deepEqual(order(s), ['vid1', 'vid2', 'vid3']);
  await assert.rejects(yt.publish(s.yt, ch, 'vid4', 'vid4'), /itself/);
  await assert.rejects(yt.publish(s.yt, ch, 'vid4', 'gone'), /gone/);
  s.close();
});

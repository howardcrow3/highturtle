#!/usr/bin/env node
// Usage (see README.md):
//   node youtube/post.mjs check    [--channel golden]                 who the sign-in is, changes nothing
//   node youtube/post.mjs preview  <video.json>                       what would be posted, sends nothing
//   node youtube/post.mjs post     <video.json>                       upload; public at "publish_at", private if there is none
//   node youtube/post.mjs schedule <video.json> --at <date and time>  set or move the date of an uploaded video
//   node youtube/post.mjs publish  <video.json>                       make an uploaded video public now, and add it to the playlist
//       add --replaces <old video id> for a new cut: the old video becomes unlisted and the new one takes its place in the playlist
//   node youtube/post.mjs version  --id <video id> --app-version 0.26.0 [--plan Basic]   write the app version and plan on a video already up
// If two videos share a title, add --id <video id>. With --id, schedule and publish need no video.json.

import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import * as yt from './lib.mjs';

// Node's fetch ignores HTTPS_PROXY unless told at startup, and Claude's cloud machines only reach Google through it.
if (process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) {
  process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' } }).status ?? 1);
}

const { values: opt, positionals: [cmd, path] } = parseArgs({ allowPositionals: true, options: { channel: { type: 'string' }, at: { type: 'string' }, id: { type: 'string' }, 'app-version': { type: 'string' }, plan: { type: 'string' }, replaces: { type: 'string' } } });

async function connect(app) {
  const need = { clientId: 'YOUTUBE_CLIENT_ID', clientSecret: 'YOUTUBE_CLIENT_SECRET', refreshToken: `YOUTUBE_REFRESH_TOKEN_${app.toUpperCase()}` };
  const missing = Object.values(need).filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Not connected yet. Missing: ${missing.join(', ')} (youtube/README.md, "Connect a channel").`);
  const token = await yt.accessToken(Object.fromEntries(Object.entries(need).map(([k, name]) => [k, process.env[name]])));
  return yt.client(token, { log: console.log });
}

async function main() {
  if (!['check', 'preview', 'post', 'schedule', 'publish', 'version'].includes(cmd) || (cmd !== 'check' && !path && !(['schedule', 'publish', 'version'].includes(cmd) && opt.id))) throw new Error('Use: check | preview <video.json> | post <video.json> | schedule <video.json> --at <date> | publish <video.json> | version --id <video id> --app-version 0.26.0');
  const channels = JSON.parse(await readFile(new URL('./channels.json', import.meta.url), 'utf8'));
  const v = path && await yt.loadVideo(path);
  const app = v?.channel || opt.channel || 'golden';
  const ch = channels[app];
  if (!ch) throw new Error(`No channel "${app}" in channels.json`);

  if (cmd === 'check') {
    const me = await yt.channel(await connect(app), ch);
    console.log(`Connected to "${me.name}" (${me.id}).`);
    return;
  }
  if (cmd === 'schedule') {
    if (!opt.at) throw new Error('Add --at, like --at 2027-01-12T09:00:00-08:00');
    const c = await connect(app);
    const id = await yt.findVideo(c, await yt.channel(c, ch), v?.title, opt.id, v?.replaces);
    if (!id) throw new Error(`"${v.title}" is not on the channel yet. Post it first.`);
    const at = await yt.setDate(c, ch, id, opt.at);
    console.log(`https://youtu.be/${id} goes public at ${at}`);
    if (ch.playlist) await yt.addToPlaylist(c, ch, id);
    return;
  }
  if (cmd === 'publish' || cmd === 'version') {
    const c = await connect(app), me = await yt.channel(c, ch), old = opt.replaces || v?.replaces;
    const id = await yt.findVideo(c, me, v?.title, opt.id, old);
    if (!id) throw new Error(`"${v.title}" is not on the channel yet. Post it first.`);
    if (cmd === 'publish') {
      if (old) await yt.findVideo(c, me, undefined, old);
      await yt.publish(c, ch, id, old);
      console.log(`https://youtu.be/${id} is public${ch.playlist ? ` and in the playlist "${ch.playlist}"` : ''}.${old ? ` https://youtu.be/${old} is unlisted.` : ''}`);
    } else {
      const n = opt['app-version'] || v?.app_version, plan = opt.plan || v?.plan;
      console.log(`https://youtu.be/${id} ${await yt.setVersion(c, ch, id, n, plan) ? 'now says' : 'already said'} ${ch.name} ${n}${plan ? `, plan ${plan}` : ''}.`);
    }
    return;
  }
  const wrong = [...yt.problems(v, ch), ...(cmd === 'post' ? await yt.missingFiles(v) : [])];
  if (wrong.length) throw new Error(`Not ready:\n- ${wrong.join('\n- ')}`);
  if (cmd === 'preview') {
    const { snippet, status } = yt.videoBody(v, ch);
    console.log(`${snippet.title}\n\n${snippet.description}\n\nTags: ${snippet.tags.join(', ')}\nPlaylist: ${v.publish_at ? ch.playlist : 'none until it has a date or is published'}\nMade with AI: ${status.containsSyntheticMedia ? 'Yes' : 'No'}\nGoes public: ${v.publish_at || 'no date, stays private'}`);
    return;
  }
  const r = await yt.post(await connect(app), ch, v, { log: console.log, id: opt.id });
  if (r.failed.length) throw new Error(`https://youtu.be/${r.id} is up but still private, with no publish date, because:\n- ${r.failed.join('\n- ')}\nFix that and run the same command again. It will not upload twice.`);
  console.log(r.publishAt ? `https://youtu.be/${r.id} goes public at ${r.publishAt}` : `https://youtu.be/${r.id} is up and private.`);
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });

// Builds the dashboard snapshot from each source. Every source is optional: if one fails, the others still show,
// and the snapshot's `status` says what went wrong. Read-only everywhere except the snapshot item itself.
import { readFileSync } from 'node:fs';
import {
  lastDays, priceIndex, makeSeries, addTransactions, addRefunds, countSubscriptions,
  addUsage, addFeedback, addDownloads, addSite,
  netCents, appOfTransaction, day, emptyDay,
} from './aggregate.mjs';
import { makeResolver, AttrTable, addAdPerf, addDownloadTags, addCheckoutTags, addVisitTags } from './attribution.mjs';
import { addVideoViews, videoHistory, viewsKey } from './youtube.mjs';
import { teamCustomerIds, dropTeamPaddle, teamSet, isTeamFeedback } from './team.mjs';

export const DAYS = 90;

export function loadCatalog(dir = new URL('.', import.meta.url)) {
  const read = (f, fallback) => { try { return JSON.parse(readFileSync(new URL(f, dir), 'utf8')); } catch { return fallback; } };
  const apps = read('apps.json', []).map((a) => ({ slug: a.slug, name: a.name, price_id: a.price_id, plans: a.plans }));
  const extra = read('prices-extra.json', {});
  const experiments = read('experiments.json', { tests: [] });
  const channels = read('youtube-channels.json', {}); // youtube/channels.json, copied in by the deploy
  return { apps, extra, experiments, channels };
}

async function paddleAll(fetchJson, path, max = 5000) {
  const out = [];
  let url = path;
  while (url && out.length < max) {
    const json = await fetchJson(url);
    out.push(...(json.data || []));
    url = json.meta?.pagination?.has_more ? json.meta.pagination.next : null;
  }
  return out;
}

export function paddleClient(key, base = 'https://api.paddle.com', fetchImpl = fetch) {
  return async (pathOrUrl) => {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : base + pathOrUrl;
    const res = await fetchImpl(url, { headers: { authorization: `Bearer ${key}` } });
    const json = await res.json();
    if (!res.ok) throw new Error(`Paddle ${new URL(url).pathname} -> ${res.status} ${json?.error?.code || ''}`);
    return json;
  };
}

// deps: { paddle (fetchJson) | null, usageItems(keys), feedbackRows(app, sinceIso), downloadItems(keys), siteRows(days) | null,
//         adPerfItems(keys) | undefined, attrVisitRows(days) | null, redditStatus (string) | undefined, now,
//         videoItems(keys) | undefined (stored YouTube counts), youtubeStatus (string) | undefined,
//         ga4Property (numeric id) | undefined,
//         teamEmails: [email] (dashboard owners and people; their own orders and feedback are left out, see team.mjs),
//         countFrom: "YYYY-MM-DD" | undefined (an owner's "Count from" date: the Funnel tab shows nothing before it, so
//         our own testing before launch drops out; the Experiments tab and ad spend keep the whole window) }
// Ad platforms with daily ads#perf items: Google (ads/run.py) keeps the original key, others add their name.
export const AD_CHANNELS = ['google', 'reddit'];
export const perfKey = (channel, day) => (channel === 'google' ? `ads#perf#${day}` : `ads#perf#${channel}#${day}`);

export async function buildSnapshot(deps, catalog = loadCatalog()) {
  const now = deps.now || new Date();
  const days = lastDays(DAYS, now);
  const since = days[0] + 'T00:00:00Z';
  const countFrom = /^\d{4}-\d{2}-\d{2}$/.test(deps.countFrom || '') ? deps.countFrom : '';
  const counted = (d) => !countFrom || (d && d >= countFrom);
  const appSlugs = [...catalog.apps.map((a) => a.slug), 'other'];
  const series = makeSeries(appSlugs, days);
  const sources = {};
  const status = {};
  const out = { generatedAt: now.toISOString(), days, apps: [...catalog.apps.map((a) => ({ slug: a.slug, name: a.name })), { slug: 'other', name: 'Other / unmatched' }], series, sources, status };
  const idx = priceIndex(catalog.apps, catalog.extra);
  const raw = {}; // rows kept from the sources above for the channel / test / variant table below

  try {
    if (!deps.paddle) throw new Error('no Paddle key');
    const teamIds = deps.teamEmails?.length ? await teamCustomerIds(deps.paddle, deps.teamEmails) : new Set();
    const allTxns = await paddleAll(deps.paddle, `/transactions?created_at[GTE]=${since}&per_page=200&order_by=created_at[ASC]`);
    const allRefunds = await paddleAll(deps.paddle, '/adjustments?action=refund&per_page=50');
    const allSubs = await paddleAll(deps.paddle, '/subscriptions?status=active,trialing,past_due&per_page=200');
    const kept = dropTeamPaddle({ txns: allTxns, refunds: allRefunds, subs: allSubs }, teamIds);
    const { txns, refunds } = kept;
    const appOf = addTransactions(series, sources, txns.filter((t) => counted(day(t.created_at))), idx);
    for (const t of txns) if (!appOf.has(t.id)) appOf.set(t.id, appOfTransaction(t, idx));
    raw.txns = txns;
    const missing = [...new Set(refunds.filter((r) => r.created_at >= since && !appOf.has(r.transaction_id)).map((r) => r.transaction_id))].slice(0, 50);
    for (const id of missing) {
      if (kept.droppedTxnIds.has(id)) continue;
      try { const t = (await deps.paddle(`/transactions/${id}`)).data; appOf.set(id, addTransactions(makeSeries([], []), {}, [t], idx).get(id)); } catch { /* counted as other */ }
    }
    addRefunds(series, refunds.filter((r) => counted(day(r.created_at))), (id) => appOf.get(id));
    out.subscriptions = countSubscriptions(kept.subs, idx);
    const ours = allTxns.length - txns.length;
    status.paddle = `ok: ${txns.length} transactions, ${refunds.length} refunds${ours ? `, ${ours} of our own left out` : ''}`;
  } catch (e) { status.paddle = 'error: ' + e.message; }

  try {
    const keys = catalog.apps.flatMap((a) => days.map((d) => `${a.slug}#${d}`));
    const items = (await deps.usageItems(keys)).filter((it) => counted(String(it.pk).split('#')[1]));
    Object.assign(out, addUsage(series, items));
    status.usage = `ok: ${items.length} app-days`;
  } catch (e) { status.usage = 'error: ' + e.message; }

  try {
    let n = 0, ours = 0;
    const team = teamSet(deps.teamEmails);
    for (const a of catalog.apps) {
      const all = await deps.feedbackRows(a.slug, since);
      // The email is read only to leave our own entries out; it never goes into the snapshot.
      const rows = all.filter((r) => !isTeamFeedback(r, team)).map(({ email, ...rest }) => rest);
      ours += all.length - rows.length;
      n += rows.length;
      addFeedback(series, rows.filter((r) => counted(day(r.createdAt))));
    }
    status.feedback = `ok: ${n} entries${ours ? `, ${ours} of our own left out` : ''}`;
  } catch (e) { status.feedback = 'error: ' + e.message; }

  try {
    const keys = catalog.apps.flatMap((a) => days.map((d) => `dl#${a.slug}#${d}`));
    const items = await deps.downloadItems(keys);
    addDownloads(series, sources, items.filter((it) => counted(String(it.pk).split('#')[2])));
    raw.downloads = items;
    status.downloads = `ok: ${items.length} app-days `;
  } catch (e) { status.downloads = 'error: ' + e.message; }

  try {
    if (!deps.siteRows) { status.site = 'not connected: add the GA4 reader key (see funnel/README.md)'; }
    else {
      const rows = await deps.siteRows(days);
      // Connected: a day with no rows is a real zero, not "not connected".
      for (const app of Object.keys(series)) for (const d of days) { series[app][d].visits = 0; series[app][d].ad_clicks = 0; }
      addSite(series, rows);
      status.site = `ok: ${rows.length} rows`;
    }
  } catch (e) { status.site = 'error: ' + e.message; }

  // Before the "Count from" date the Funnel tab shows empty days (renewals or installs that land there included).
  if (countFrom) {
    for (const app of Object.keys(series)) for (const d of days) {
      if (d >= countFrom) continue;
      const keepSite = series[app][d].visits === null ? null : 0; // 0 = GA4 connected, null = not
      series[app][d] = { ...emptyDay(), visits: keepSite, ad_clicks: keepSite };
    }
    out.countFrom = countFrom;
  }

  // Video views: the stored daily counts (youtube.mjs), one channel per app. One day more than the window, so its first
  // day has something to compare with.
  out.videos = [];
  try {
    const withChannel = catalog.apps.map((a) => a.slug).filter((slug) => catalog.channels?.[slug]);
    if (deps.videoItems && withChannel.length) {
      const items = (await deps.videoItems(withChannel.flatMap((a) => lastDays(DAYS + 1, now).map((d) => viewsKey(a, d))))).map((it) => JSON.parse(it.json));
      out.videos = withChannel.map((a) => videoHistory(items.filter((it) => it.app === a))).filter(Boolean);
      addVideoViews(series, out.videos, days, counted);
    }
  } catch (e) { status.youtube = 'error: ' + e.message; }
  if (deps.youtubeStatus && !status.youtube) status.youtube = deps.youtubeStatus;

  // Funnel by channel, test and variant (Experiments tab). Ad platform rows come first: they also teach the resolver
  // which experiment and variant each Google campaign id and ad id belongs to.
  let perf = [];
  try {
    if (!deps.adPerfItems) throw new Error('not connected');
    const got = await deps.adPerfItems(days.flatMap((d) => AD_CHANNELS.map((c) => perfKey(c, d))));
    perf = got.map((it) => (typeof it.json === 'string' ? JSON.parse(it.json) : it)).filter((it) => it && it.date);
    const parts = [];
    for (const ch of AD_CHANNELS) {
      const mine = perf.filter((it) => (it.channel || 'google') === ch);
      if (!mine.length) continue;
      const served = mine.reduce((n, it) => n + (it.rows || []).length, 0);
      parts.push(`${ch} ${served ? `${served} ad-days` : 'connected, nothing served yet'}`);
    }
    status.ads = parts.length ? `ok: ${parts.join(', ')}` : 'not connected: no ad performance yet (Google: the ads job writes it daily; Reddit: connect it on the Experiments tab)';
  } catch (e) { status.ads = e.message === 'not connected' ? 'not connected' : 'error: ' + e.message; }
  if (deps.redditStatus) status.reddit = deps.redditStatus;
  const experiments = catalog.experiments || { tests: [] };
  const table = new AttrTable(makeResolver(experiments, perf));
  addAdPerf(table, perf, days);
  if (raw.downloads) addDownloadTags(table, raw.downloads);
  if (raw.txns) addCheckoutTags(table, raw.txns, (t) => appOfTransaction(t, idx), day, netCents);
  try {
    if (deps.attrVisitRows) addVisitTags(table, await deps.attrVisitRows(days));
  } catch (e) { status.site_tags = 'error: ' + e.message; }
  if (/^\d+$/.test(deps.ga4Property || '')) out.ga4Property = deps.ga4Property; // for the dashboard's links into GA4
  out.attribution = table.list();
  out.experiments = experiments.tests || [];
  out.visitTags = !!deps.attrVisitRows && !status.site_tags;

  return out;
}

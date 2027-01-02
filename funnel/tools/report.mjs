#!/usr/bin/env node
// Prints the funnel dashboard's numbers for scripts and Claude sessions: per test, channel and variant (the
// Experiments tab) plus the app's daily funnel (the Funnel tab), from the same snapshot the dashboard shows.
//
//   HT_DASHBOARD_READ_TOKEN=... node funnel/tools/report.mjs [--app backer] [--since 2026-12-08] [--until ...] [--json]
//   node funnel/tools/report.mjs --file snapshot.json ...      (a snapshot saved from /api/dashboard/data)
//
// The token is the DASHBOARD_READ_TOKEN GitHub secret; it opens /api/dashboard/data only (see funnel/README.md).
// Days are UTC, as in the dashboard.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const URL_DATA = 'https://highturtle.com/api/dashboard/data';
const ATTR = ['impressions', 'clicks', 'cost_cents', 'visits', 'visits_mobile', 'visits_engaged', 'downloads', 'links', 'checkouts', 'paid', 'net_cents'];
const DAILY = ['video_views', 'visits', 'visits_mobile', 'visits_engaged', 'ad_clicks', 'downloads_requested', 'downloads_mobile', 'link_requests', 'link_requests_mobile', 'checkout_opened', 'checkout_details', 'paid_new', 'net_cents', 'trials_started', 'active_installs', 'trials', 'paid_installs'];
const LATEST = new Set(['active_installs', 'trials', 'paid_installs']); // standing counts: the newest day, not a sum

export function summarize(snap, { app = 'backer', since, until } = {}) {
  const days = (snap.days || []).filter((d) => (!since || d >= since) && (!until || d <= until));
  const inRange = new Set(days);
  const byTest = new Map();
  for (const r of snap.attribution || []) {
    if (r.app !== app || !inRange.has(r.date)) continue;
    const k = [r.test || '', r.channel || '', r.variant || ''].join('|');
    let t = byTest.get(k);
    if (!t) { t = { test: r.test || '', channel: r.channel || '', variant: r.variant || '' }; for (const f of ATTR) t[f] = 0; byTest.set(k, t); }
    for (const f of ATTR) t[f] += Number(r[f]) || 0;
  }
  const rows = [...byTest.values()].sort((a, b) => a.test.localeCompare(b.test) || a.channel.localeCompare(b.channel) || a.variant.localeCompare(b.variant));
  const series = snap.series?.[app] || {};
  const daily = days.map((d) => ({ date: d, ...Object.fromEntries(DAILY.map((f) => [f, series[d]?.[f] ?? null])) }));
  const totals = {};
  for (const f of DAILY) {
    const vals = daily.map((x) => x[f]).filter((v) => v != null);
    totals[f] = !vals.length ? null : LATEST.has(f) ? vals[vals.length - 1] : vals.reduce((a, b) => a + b, 0);
  }
  const tests = (snap.experiments || []).filter((t) => t.app === app).map(({ id, name, channel, metric, cap }) => ({ id, name, channel, metric, cap }));
  // Views in range: all of a video's views if it came out in the range, else what it gained on the days counted.
  const videos = (snap.videos || []).filter((c) => c.app === app).flatMap((c) => c.videos).map((v) => ({
    id: v.id, title: v.title, status: v.status, slug: v.slug, published: v.published, total: v.views,
    views: !until && days[0] && v.published.slice(0, 10) >= days[0] ? v.views : Object.entries(v.daily).reduce((n, [d, x]) => n + (inRange.has(d) ? x : 0), 0),
  })).sort((a, b) => b.views - a.views || b.total - a.total);
  return { videos, generatedAt: snap.generatedAt, app, since: days[0] || null, until: days[days.length - 1] || null, status: snap.status || {}, totals, daily, byTest: rows, tests };
}

const money = (c) => `$${((Number(c) || 0) / 100).toFixed(2)}`;
export function asText(s) {
  const L = [];
  L.push(`${s.app} ${s.since} to ${s.until} (UTC days), snapshot ${s.generatedAt}`);
  L.push('Sources: ' + Object.entries(s.status).map(([k, v]) => `${k}=${String(v).split(':')[0]}`).join(', '));
  const t = s.totals;
  L.push(`Totals: visits ${t.visits ?? 'n/a'} (${t.visits_mobile ?? 'n/a'} on phones, ${t.visits_engaged ?? 'n/a'} engaged), ad clicks ${t.ad_clicks ?? 'n/a'}, downloads ${t.downloads_requested} (${t.downloads_mobile ?? 0} on phones), links emailed ${t.link_requests ?? 0}, trials started ${t.trials_started ?? 'n/a'}, checkouts ${t.checkout_opened}, paid ${t.paid_new}, net ${money(t.net_cents)}`);
  L.push('', 'By test / channel / variant: impressions clicks cost visits (phone/engaged) downloads links checkouts paid net');
  if (!s.byTest.length) L.push('  (no tagged rows in this range)');
  for (const r of s.byTest) L.push(`  ${r.test || '-'} ${r.channel} ${r.variant || '-'}: ${r.impressions} ${r.clicks} ${money(r.cost_cents)} ${r.visits} (${r.visits_mobile}/${r.visits_engaged}) ${r.downloads} ${r.links} ${r.checkouts} ${r.paid} ${money(r.net_cents)}`);
  if (s.videos.length) {
    L.push('', 'Videos: views in range / all time, link tag, title');
    for (const v of s.videos) L.push(`  ${v.views} / ${v.total} ${v.slug || '-'} ${v.title}${v.status === 'public' ? '' : ` (${v.status})`}`);
  }
  L.push('', 'Daily: date visits downloads trials_started checkouts paid');
  for (const d of s.daily) L.push(`  ${d.date}: ${d.visits ?? '-'} ${d.downloads_requested} ${d.trials_started ?? '-'} ${d.checkout_opened} ${d.paid_new}`);
  return L.join('\n');
}

export async function fetchSnapshot(token, fetchImpl = fetch) {
  const res = await fetchImpl(URL_DATA, { headers: { 'x-ht-read-token': token } });
  if (res.status === 401) throw new Error('401: token missing, wrong, or not deployed yet (DASHBOARD_READ_TOKEN + Funnel dashboard deploy)');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i];
  }
  return o;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const o = args(process.argv.slice(2));
  const token = process.env.HT_DASHBOARD_READ_TOKEN;
  if (!o.file && !token) { console.error('Set HT_DASHBOARD_READ_TOKEN, or pass --file snapshot.json'); process.exit(2); }
  const snap = o.file ? JSON.parse(readFileSync(o.file, 'utf8')) : await fetchSnapshot(token);
  if (snap.empty) { console.error('No snapshot yet'); process.exit(1); }
  if (o.save) (await import('node:fs')).writeFileSync(o.save, JSON.stringify(snap));
  const s = summarize(snap, { app: o.app, since: o.since, until: o.until });
  console.log(o.json ? JSON.stringify(s, null, 2) : asText(s));
}

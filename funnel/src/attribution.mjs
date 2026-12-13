// Funnel by channel, test and variant: daily totals per app and per (channel, test, variant), joined from
//   ad platforms   impressions, clicks, cost      ads#perf#<day> items written by ads/run.py (Google) and
//                                                  ads#perf#reddit#<day> items written by reddit.mjs (Reddit)
//   GA4            visits                         session source, campaign and ad content
//   /api/dl        downloads                      "x:<channel>|<test>|<variant>" counters (lambda/downloads.py)
//   Paddle         checkouts opened, paid, net    transaction custom_data { channel, test, variant }
// Every row is a daily total. Nothing links a click, a download and a purchase to one person: each stage is
// counted on its own and only the tags they share (the link's utm_* values) line them up.

export const ATTR_FIELDS = ['impressions', 'clicks', 'cost_cents', 'visits', 'visits_mobile', 'visits_engaged', 'downloads', 'links', 'checkouts', 'paid', 'net_cents'];

// Same rule as tbAttr() in turtlebox/dlcount.py and attr_tag() in lambda/downloads.py.
export const tag = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

// Channel names that mean the same platform.
const CHANNEL_ALIASES = { 'google-ads': 'google', adwords: 'google', 'reddit-ads': 'reddit', 'reddit.com': 'reddit', 'www.reddit.com': 'reddit', yt: 'youtube', 'producthunt-com': 'producthunt', '(direct)': 'direct', 'direct-none': 'direct' };
export const channelOf = (s) => { const t = tag(s); return CHANNEL_ALIASES[t] || t || 'direct'; };

// Resolves raw link tags to the registry's experiment ids and variant names.
//   - utm_campaign=B3 or e1 (an alias) -> "B3" / "B1"
//   - Google's numeric {campaignid} and {creative} -> the ad's experiment and copy angle, from the ads perf rows
export function makeResolver(experiments, perfItems = []) {
  const ids = new Map();
  for (const t of experiments?.tests || []) {
    ids.set(tag(t.id), t.id);
    for (const a of t.aliases || []) ids.set(tag(a), t.id);
  }
  const ads = new Map(); // "<channel>|<ad id>" -> { test, variant }
  const campaigns = new Map(); // "<channel>|<campaign id or name>" -> test (when every ad in it shares one)
  for (const item of perfItems) {
    const ch = channelOf(item.channel);
    for (const r of item.rows || []) {
      const test = ids.get(tag(r.experiment)) || '';
      if (r.ad_id) ads.set(`${ch}|${tag(r.ad_id)}`, { test, variant: tag(r.variant) || tag(r.ad_id) });
      for (const c of [r.campaign_id, r.campaign]) {
        if (!c) continue;
        const k = `${ch}|${tag(c)}`;
        campaigns.set(k, campaigns.has(k) && campaigns.get(k) !== test ? null : test);
      }
    }
  }
  return ({ channel, test, variant }) => {
    const ch = channelOf(channel);
    const t = tag(test); const v = tag(variant);
    const ad = v && ads.get(`${ch}|${v}`);
    if (ad) return { channel: ch, test: ad.test || ids.get(t) || '', variant: ad.variant };
    const viaCampaign = campaigns.get(`${ch}|${t}`);
    return { channel: ch, test: ids.get(t) || viaCampaign || (t ? t.toUpperCase() : ''), variant: v };
  };
}

export class AttrTable {
  constructor(resolve) { this.resolve = resolve; this.rows = new Map(); }

  add(app, date, raw, field, n) {
    if (!app || !date || !n) return;
    const { channel, test, variant } = this.resolve(raw);
    const k = [app, date, channel, test, variant].join('|');
    let r = this.rows.get(k);
    if (!r) {
      r = { app, date, channel, test, variant };
      for (const f of ATTR_FIELDS) r[f] = 0;
      this.rows.set(k, r);
    }
    r[field] += Number(n) || 0;
  }

  list() { return [...this.rows.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)); }
}

// ads#perf#<day> items -> impressions, clicks, cost per ad.
export function addAdPerf(table, items, days) {
  const inRange = new Set(days);
  let n = 0;
  for (const item of items) {
    if (!inRange.has(item.date)) continue;
    for (const r of item.rows || []) {
      const raw = { channel: item.channel, test: r.campaign_id, variant: r.ad_id };
      const app = r.app || item.app || 'other'; // Reddit rows carry their own app (from the test they belong to)
      table.add(app, item.date, raw, 'impressions', r.impressions);
      table.add(app, item.date, raw, 'clicks', r.clicks);
      table.add(app, item.date, raw, 'cost_cents', r.cost_cents);
      n++;
    }
  }
  return n;
}

// Download counter items: { pk: "dl#backer#2026-12-14", "x:google|123|456": 2, "e:reddit|b3|nas-safety": 1, ... }.
// x: = Download clicks, e: = "email me a link for my computer" requests from phones (links).
export function addDownloadTags(table, items) {
  for (const it of items) {
    const [, app, d] = String(it.pk).split('#');
    for (const [k, v] of Object.entries(it)) {
      const m = /^([xe]):([^|]*)\|([^|]*)\|(.*)$/.exec(k);
      if (m) table.add(app, d, { channel: m[2], test: m[3], variant: m[4] }, m[1] === 'x' ? 'downloads' : 'links', v);
    }
  }
}

// Paddle transactions (not renewals). appOf(t) -> app slug. custom_data comes from the checkout pages.
export function addCheckoutTags(table, txns, appOf, day, netOf) {
  for (const t of txns) {
    if (t.origin === 'subscription_recurring') continue;
    const cd = t.custom_data || {};
    // Checkouts from before the tags (or opened from inside an app without any) show as "untagged".
    const raw = { channel: cd.channel || 'untagged', test: cd.test, variant: cd.variant };
    const app = appOf(t);
    table.add(app, day(t.created_at), raw, 'checkouts', 1);
    if (t.status === 'completed' || t.status === 'paid') {
      const d = day(t.billed_at || t.updated_at || t.created_at);
      table.add(app, d, raw, 'paid', 1);
      table.add(app, d, raw, 'net_cents', netOf(t));
    }
  }
}

// GA4 visit rows: { app, date, source, campaign, content, sessions, mobile, engaged }.
export function addVisitTags(table, rows) {
  for (const r of rows) {
    const none = (s) => (s === '(not set)' || s === '(none)' || s === '(direct)' || s === '(organic)' || s === '(referral)' ? '' : s);
    const raw = { channel: none(r.source) || 'direct', test: none(r.campaign), variant: none(r.content) };
    table.add(r.app, r.date, raw, 'visits', r.sessions);
    table.add(r.app, r.date, raw, 'visits_mobile', r.mobile);
    table.add(r.app, r.date, raw, 'visits_engaged', r.engaged);
  }
}

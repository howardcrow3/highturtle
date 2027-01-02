// Pure aggregation: turns raw rows from each source into one snapshot of per-app, per-UTC-day TOTALS.
// Nothing here keeps a person-level value. Customer ids, emails and transaction ids are read only to count and
// are dropped; the snapshot holds counts and money totals per app and day.

export const SOURCES = ['ad', 'community', 'direct', 'other'];
export const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

export function lastDays(n, now = new Date()) {
  const out = [];
  const t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let i = n - 1; i >= 0; i--) out.push(new Date(t - i * 86400000).toISOString().slice(0, 10));
  return out;
}

// Price id -> { app, plan } from the storefront catalog (turtlebox/apps.json). A new app or plan added there is
// picked up on the next deploy; `extra` covers prices sold outside that catalog (for example add-ons).
export function priceIndex(apps, extra = {}) {
  const idx = new Map();
  for (const a of apps) {
    if (a.price_id) idx.set(a.price_id, { app: a.slug, plan: 'license' });
    for (const p of a.plans || []) if (p.price_id) idx.set(p.price_id, { app: a.slug, plan: (p.label || 'plan').toLowerCase() });
  }
  for (const [price, v] of Object.entries(extra)) idx.set(price, v);
  return idx;
}

export const coarseSource = (s) => (SOURCES.includes(s) ? s : 'unknown');

function appOfItems(items, idx) {
  for (const i of items || []) {
    const hit = idx.get(i.price?.id ?? i.price_id);
    if (hit) return hit;
  }
  return { app: 'other', plan: 'other' };
}

const cents = (v) => (v == null || v === '' ? 0 : Math.round(Number(v)) || 0);

// What a paid transaction earns after tax and Paddle's fee, in cents.
export function netCents(t) {
  const pt = t.details?.payout_totals || t.details?.totals || {};
  return cents(pt.earnings ?? (cents(pt.total) - cents(pt.tax) - cents(pt.fee)));
}

export function appOfTransaction(t, idx) { return appOfItems(t.items, idx).app; }

export function emptyDay() {
  return {
    visits: null, ad_clicks: null, visits_mobile: null, visits_engaged: null, // GA4, filled once it is connected
    video_views: null, // YouTube, from the day after it is connected
    downloads_requested: 0, downloads_delivered: 0, downloads_untagged: 0, downloads_mobile: 0,
    link_requests: 0, link_requests_mobile: 0,
    checkout_opened: 0, checkout_details: 0, paid_new: 0, renewals: 0,
    gross_cents: 0, net_cents: 0, refunds: 0, refund_cents: 0,
    active_installs: null, trials: null, trials_started: null, paid_installs: null, errors: null,
    feedback: 0, rating_sum: 0, rating_n: 0, issues: 0,
  };
}

export function makeSeries(appSlugs, days) {
  const s = {};
  for (const a of appSlugs) { s[a] = {}; for (const d of days) s[a][d] = emptyDay(); }
  return s;
}

function cell(series, app, d) {
  if (!d || !series[app]) return null;
  return series[app][d] || null;
}

// Paddle transactions (API shape). A checkout opened by Paddle.js creates a "draft" transaction (origin "web");
// it gains a customer once the buyer enters an email, and becomes "completed" when paid.
export function addTransactions(series, sources, txns, idx) {
  const byId = new Map();
  for (const t of txns) {
    const { app } = appOfItems(t.items, idx);
    byId.set(t.id, app);
    const src = coarseSource(t.custom_data?.source);
    const recurring = t.origin === 'subscription_recurring';
    if (!recurring) {
      const c = cell(series, app, day(t.created_at));
      if (c) {
        c.checkout_opened++;
        if (t.customer_id) c.checkout_details++;
      }
      sources[app] ??= {};
      sources[app][src] ??= { opened: 0, paid: 0 };
      sources[app][src].opened++;
    }
    if (t.status === 'completed' || t.status === 'paid') {
      const c = cell(series, app, day(t.billed_at || t.updated_at || t.created_at));
      if (c) {
        if (recurring) c.renewals++; else c.paid_new++;
        const pt = t.details?.payout_totals || t.details?.totals || {};
        c.gross_cents += cents(pt.total) - cents(pt.tax);
        c.net_cents += netCents(t);
      }
      if (!recurring) sources[app][src].paid++;
    }
  }
  return byId;
}

export function addRefunds(series, adjustments, appOfTxn) {
  for (const a of adjustments) {
    if (a.action !== 'refund' || a.status !== 'approved') continue;
    const app = appOfTxn(a.transaction_id) || 'other';
    const c = cell(series, app, day(a.created_at));
    if (!c) continue;
    c.refunds++;
    const pt = a.payout_totals || a.totals || {};
    c.refund_cents += cents(pt.total) - cents(pt.tax);
  }
}

export function countSubscriptions(subs, idx) {
  const out = {};
  for (const s of subs) {
    const { app, plan } = appOfItems(s.items, idx);
    out[app] ??= {};
    out[app][plan] = (out[app][plan] || 0) + 1;
  }
  return out;
}

// highturtle-usage items: { pk: "backer#2026-12-05", n, "lic:trial", "f:<id>:used", "r30:<id>", "cohort:<week>|<lic>", "e:<code>" ... }
export function addUsage(series, items) {
  const latest = {};
  const features = {};
  for (const it of items) {
    const [app, d] = String(it.pk).split('#');
    const c = cell(series, app, d);
    if (!c) continue;
    c.active_installs = it.n || 0;
    c.trials = it['lic:trial'] || 0;
    c.trials_started = Number(it['trial_day:0']) || 0; // installs on the first day of their trial
    c.paid_installs = it['lic:paid'] || 0;
    let errs = 0;
    for (const [k, v] of Object.entries(it)) if (k.startsWith('e:')) errs += Number(v) || 0;
    c.errors = errs;
    if (!latest[app] || d > latest[app].d) latest[app] = { d, it };
  }
  // Feature activity over the last 7 days of data, and reach from the newest day.
  const days = Object.keys(Object.values(series)[0] || {}).slice(-7);
  for (const it of items) {
    const [app, d] = String(it.pk).split('#');
    if (!days.includes(d)) continue;
    features[app] ??= {};
    for (const [k, v] of Object.entries(it)) {
      const m = /^f:(.+):(opened|used|abandoned)$/.exec(k);
      if (!m) continue;
      features[app][m[1]] ??= { opened: 0, used: 0, abandoned: 0, reach: null };
      features[app][m[1]][m[2]] += Number(v) || 0;
    }
  }
  // Job boards people asked an app to follow (counters "b:<domain>|<method>"), over the last 30 days of data.
  const boardDays = Object.keys(Object.values(series)[0] || {}).slice(-30);
  const boardMap = {};
  for (const it of items) {
    const [app, d] = String(it.pk).split('#');
    if (!boardDays.includes(d)) continue;
    for (const [k, v] of Object.entries(it)) {
      const m = /^b:([^|]+)\|(direct|feed|email_alert|extension|unsupported)$/.exec(k);
      if (!m) continue;
      boardMap[app] ??= {};
      boardMap[app][m[1]] ??= { domain: m[1], direct: 0, feed: 0, email_alert: 0, extension: 0, unsupported: 0, total: 0 };
      boardMap[app][m[1]][m[2]] += Number(v) || 0;
      boardMap[app][m[1]].total += Number(v) || 0;
    }
  }
  const boards = {};
  for (const [app, b] of Object.entries(boardMap)) boards[app] = Object.values(b).sort((x, y) => y.total - x.total || x.domain.localeCompare(y.domain));
  // Files an app couldn't read (counters "e:E_IMPORT_<kind>_<reason>"), over the last 30 days of data.
  const unread = {};
  for (const it of items) {
    const [app, d] = String(it.pk).split('#');
    if (!boardDays.includes(d)) continue;
    for (const [k, v] of Object.entries(it)) {
      const m = /^e:E_IMPORT_([A-Z]+)_([A-Z_]+)$/.exec(k);
      if (!m || !(Number(v) > 0)) continue;
      unread[app] ??= {};
      const u = (unread[app][k] ??= { kind: m[1], reason: m[2], last7: 0, last30: 0, lastDay: d });
      u.last30 += Number(v);
      if (days.includes(d)) u.last7 += Number(v);
      if (d > u.lastDay) u.lastDay = d;
    }
  }
  for (const [app, u] of Object.entries(unread)) unread[app] = Object.values(u).sort((x, y) => y.last30 - x.last30 || (x.lastDay < y.lastDay ? 1 : -1));
  const cohorts = {};
  for (const [app, { it }] of Object.entries(latest)) {
    const n = it.n || 0;
    features[app] ??= {};
    for (const [k, v] of Object.entries(it)) {
      const r = /^r30:(.+)$/.exec(k);
      if (r) {
        features[app][r[1]] ??= { opened: 0, used: 0, abandoned: 0, reach: null };
        features[app][r[1]].reach = n ? Math.round((1000 * Number(v)) / n) / 10 : null;
      }
      const ch = /^cohort:([^|]+)\|(.+)$/.exec(k);
      if (ch) {
        cohorts[app] ??= {};
        cohorts[app][ch[1]] ??= {};
        cohorts[app][ch[1]][ch[2]] = Number(v) || 0;
      }
    }
  }
  const featureList = {};
  for (const [app, f] of Object.entries(features)) {
    featureList[app] = Object.entries(f).map(([id, v]) => ({ id, ...v }))
      .sort((a, b) => (b.reach ?? -1) - (a.reach ?? -1) || b.used - a.used);
  }
  return { features: featureList, boards, unread, cohorts, latestUsageDay: Object.fromEntries(Object.entries(latest).map(([a, v]) => [a, v.d])) };
}

// Feedback rows, read with a projection that never includes the message or email: { app, createdAt, rating, category }.
// Website forms use their own app ids; "backer-site" style ids are folded into the app they are about.
export function addFeedback(series, rows) {
  for (const r of rows) {
    const app = String(r.app || '').replace(/-site$/, '');
    const c = cell(series, app, day(r.createdAt));
    if (!c) continue;
    c.feedback++;
    if (r.rating) { c.rating_sum += Number(r.rating); c.rating_n++; }
    if (r.category === 'issue') c.issues++;
  }
}

// Download counters: { pk: "dl#backer#2026-12-05", clicked, requested, delivered, "src:ad": 3, "os:mac": 2,
// "dev:clicked:mobile": 1 }. clicked = Download button clicks on our pages (they carry c=1) = downloads_requested;
// requested = "email me a link" requests (the "on your phone?" form) = link_requests, kept apart from downloads;
// delivered = emailed links opened; dev:<field>:mobile|desktop = phone or computer, from the user agent (since Dec 13);
// untagged = /api/dl hits without a click (link checkers, previews, copied links; before this fix, link checkers that open
// the page like a browser were in clicked),
// bot = crawlers by user agent (not shown).
export function addDownloads(series, sources, items) {
  for (const it of items) {
    const [, app, d] = String(it.pk).split('#');
    const c = cell(series, app, d);
    if (!c) continue;
    c.downloads_requested += Number(it.clicked) || 0;
    c.link_requests += Number(it.requested) || 0;
    c.downloads_mobile += Number(it['dev:clicked:mobile']) || 0;
    c.link_requests_mobile += Number(it['dev:requested:mobile']) || 0;
    c.downloads_delivered += Number(it.delivered) || 0;
    c.downloads_untagged += Number(it.untagged) || 0;
    for (const [k, v] of Object.entries(it)) {
      const m = /^src:(.+)$/.exec(k);
      if (!m) continue;
      sources[app] ??= {};
      sources[app][m[1]] ??= { opened: 0, paid: 0 };
      sources[app][m[1]].downloads = (sources[app][m[1]].downloads || 0) + (Number(v) || 0);
    }
  }
}

// GA4 rows (once connected): { app, date: "2026-12-05", sessions, adClicks, mobile, engaged }. mobile = sessions on
// a phone or tablet; engaged = GA4 engaged sessions (10+ seconds, 2+ pages or a key event), to tell real visits from
// accidental taps.
export function addSite(series, rows) {
  for (const r of rows) {
    const c = cell(series, r.app, r.date);
    if (!c) continue;
    c.visits = (c.visits || 0) + (Number(r.sessions) || 0);
    if (r.adClicks != null) c.ad_clicks = (c.ad_clicks || 0) + (Number(r.adClicks) || 0);
    if (r.mobile != null) c.visits_mobile = (c.visits_mobile || 0) + (Number(r.mobile) || 0);
    if (r.engaged != null) c.visits_engaged = (c.visits_engaged || 0) + (Number(r.engaged) || 0);
  }
}

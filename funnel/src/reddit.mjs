// Reddit Ads (API v3): daily impressions, clicks and spend per ad, stored as ads#perf#reddit#<day> items in the
// same shape ads/perf.py writes for Google, so the Experiments tab lines Reddit up with downloads and sales.
//
// Auth: an OAuth app created in Reddit Ads Manager (Business > Developer Applications) with the redirect URI
// https://highturtle.com/api/dashboard/reddit/callback. An owner clicks "Connect Reddit Ads" on the dashboard once;
// the callback keeps the permanent refresh token (scope adsread, read-only) in Secrets Manager highturtle/reddit-ads.
// Nothing here can change campaigns, budgets or billing: adsread is a read-only scope.
//
// API shapes (https://ads-api.reddit.com/docs/v3/): POST /ad_accounts/{id}/reports with
// {data: {breakdowns, fields, starts_at, ends_at, time_zone_id}} -> {data: {metrics: [...]}, pagination: {next_url}};
// GET /ad_accounts/{id}/ads|ad_groups|campaigns -> {data: [...], pagination: {next_url}}. Spend is in micro-currency.

import { randomBytes } from 'node:crypto';
import { tag as norm } from './attribution.mjs';

export const AUTHORIZE_URL = 'https://www.reddit.com/api/v1/authorize';
export const TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
export const API = 'https://ads-api.reddit.com/api/v3';
export const SCOPE = 'adsread';
export const DAYS_BACK = 14; // re-read two weeks each run: Reddit restates recent spend
const UA_DEFAULT = 'web:com.highturtle.funnel:1.0';

export const newState = () => randomBytes(24).toString('base64url');

export function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', state, redirect_uri: redirectUri, duration: 'permanent', scope: SCOPE });
  return `${AUTHORIZE_URL}?${q}`;
}

async function tokenCall(cfg, form, fetchImpl) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${cfg.client_id}:${cfg.client_secret}`).toString('base64'),
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': cfg.user_agent || UA_DEFAULT,
    },
    body: new URLSearchParams(form),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error || !j.access_token) throw new Error(`Reddit token ${res.status} ${j.error || ''}`.trim());
  return j;
}

// Authorization code -> { access_token, refresh_token }. A code works once, for 10 minutes.
export async function exchangeCode(cfg, { code, redirectUri }, fetchImpl = fetch) {
  const j = await tokenCall(cfg, { grant_type: 'authorization_code', code: String(code).replace(/#_$/, ''), redirect_uri: redirectUri }, fetchImpl);
  if (!j.refresh_token) throw new Error('Reddit gave no refresh token (the app must ask for duration=permanent)');
  if (j.scope && !String(j.scope).split(/[ ,]/).includes(SCOPE)) throw new Error(`Reddit granted ${j.scope}, not ${SCOPE}`);
  return j;
}

// Refresh token -> { access_token, refresh_token (the new one, if Reddit rotated it) }.
export async function refreshAccess(cfg, fetchImpl = fetch) {
  const j = await tokenCall(cfg, { grant_type: 'refresh_token', refresh_token: cfg.refresh_token }, fetchImpl);
  return { access: j.access_token, refreshToken: j.refresh_token && j.refresh_token !== cfg.refresh_token ? j.refresh_token : null };
}

// A small API client: bearer token, user agent, follows pagination.next_url, retries 429 and 5xx a few times.
export function client(access, { userAgent = UA_DEFAULT, fetchImpl = fetch, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  async function call(url, init = {}) {
    for (let tries = 0; ; tries++) {
      const res = await fetchImpl(url, { ...init, headers: { authorization: `Bearer ${access}`, 'user-agent': userAgent, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) } });
      if ((res.status === 429 || res.status >= 500) && tries < 4) { await sleep(1000 * 2 ** tries); continue; }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const why = j?.error?.message || j?.message || '';
        throw new Error(`Reddit ${new URL(url).pathname.replace(/\/ad_accounts\/[^/]+/, '/ad_accounts/…')} -> ${res.status} ${String(why).slice(0, 120)}`.trim());
      }
      return j;
    }
  }
  async function all(url, init, pick) {
    const out = [];
    for (let next = url, pages = 0; next && pages < 50; pages++) {
      const j = await call(next, init);
      out.push(...(pick(j) || []));
      next = j?.pagination?.next_url || null;
    }
    return out;
  }
  return {
    call,
    list: (path) => all(`${API}${path}`, {}, (j) => j.data),
    report: (accountId, body) => all(`${API}/ad_accounts/${encodeURIComponent(accountId)}/reports`, { method: 'POST', body: JSON.stringify({ data: body }) }, (j) => j?.data?.metrics),
  };
}

// The ad account to read: the one set in the secret, else the only one the signed-in Reddit user can see.
export async function findAccount(api, cfg) {
  if (cfg.ad_account_id) return cfg.ad_account_id;
  const businesses = await api.list('/me/businesses');
  const accounts = [];
  for (const b of businesses.slice(0, 10)) accounts.push(...(await api.list(`/businesses/${encodeURIComponent(b.id)}/ad_accounts`)));
  if (accounts.length === 1) return accounts[0].id;
  throw new Error(accounts.length ? `${accounts.length} ad accounts: set ad_account_id (REDDIT_ADS_ACCOUNT_ID)` : 'no ad account found for this Reddit user');
}

export const dayList = (n, now = new Date()) => Array.from({ length: n }, (_, i) => new Date(now.getTime() - (n - 1 - i) * 86400000).toISOString().slice(0, 10));

// Report window: whole UTC days, ending at the current hour (Reddit refuses an end in the future).
export function reportBody(days, now = new Date()) {
  const end = new Date(Math.min(new Date(days.at(-1) + 'T00:00:00Z').getTime() + 86400000, Math.floor(now.getTime() / 3600000) * 3600000));
  return {
    breakdowns: ['AD_ID', 'CAMPAIGN_ID', 'DATE'],
    fields: ['IMPRESSIONS', 'CLICKS', 'SPEND'],
    starts_at: days[0] + 'T00:00:00Z',
    ends_at: end.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    time_zone_id: 'GMT',
  };
}

// utm_* values set on the ad's destination link. Reddit's {{MACROS}} are not values and are ignored.
export function utmOf(ad) {
  const out = {};
  const put = (k, v) => { if (/^utm_(source|campaign|content)$/.test(k) && v && !/[{}]/.test(v)) out[k.slice(4)] = String(v); };
  try { for (const [k, v] of new URL(ad.click_url || '').searchParams) put(k, v); } catch { /* no link */ }
  const extra = ad.click_url_query_parameters;
  if (Array.isArray(extra)) for (const p of extra) put(p?.name ?? p?.key, p?.value);
  else if (extra && typeof extra === 'object') for (const [k, v] of Object.entries(extra)) put(k, v);
  return out;
}

// Which registry test an ad belongs to: its link's utm_campaign, else a test id named in the campaign or ad group
// name (for example "B3 NAS owners").
export function testOf(experiments, utm, names) {
  const ids = new Map();
  for (const t of experiments?.tests || []) { ids.set(norm(t.id), t); for (const a of t.aliases || []) ids.set(norm(a), t); }
  if (utm.campaign && ids.has(norm(utm.campaign))) return ids.get(norm(utm.campaign));
  for (const n of names) for (const w of String(n || '').split(/[^A-Za-z0-9]+/)) if (ids.has(norm(w))) return ids.get(norm(w));
  return null;
}

// Pure: report rows + ad, ad group and campaign lists -> one ads#perf item per day (every day in `days`, so the
// dashboard can tell "connected, nothing served" from "not connected").
export function perfItems({ metrics, ads, adGroups, campaigns, experiments, days, defaultApp = '' }) {
  const adById = new Map(ads.map((a) => [String(a.id), a]));
  const groupById = new Map(adGroups.map((g) => [String(g.id), g]));
  const campaignById = new Map(campaigns.map((c) => [String(c.id), c]));
  const byDay = new Map(days.map((d) => [d, new Map()]));
  for (const m of metrics) {
    const date = String(m.date || '').slice(0, 10);
    if (!byDay.has(date)) continue;
    const adId = String(m.ad_id ?? '');
    const ad = adById.get(adId) || {};
    const campaignId = String(m.campaign_id ?? ad.campaign_id ?? '');
    const group = groupById.get(String(ad.ad_group_id ?? '')) || {};
    const campaign = campaignById.get(campaignId) || {};
    const utm = utmOf(ad);
    const test = testOf(experiments, utm, [campaign.name, group.name, ad.name]);
    const day = byDay.get(date);
    let row = day.get(adId);
    if (!row) {
      row = {
        campaign_id: campaignId, campaign: campaign.name || '', ad_group_id: String(ad.ad_group_id ?? ''), ad_group: group.name || '',
        ad_id: adId, ad: ad.name || '', experiment: test?.id || null, variant: norm(utm.content) || norm(ad.name) || adId,
        app: test?.app || '', impressions: 0, clicks: 0, cost_cents: 0,
      };
      day.set(adId, row);
    }
    row.impressions += Number(m.impressions) || 0;
    row.clicks += Number(m.clicks) || 0;
    row.cost_cents += Math.round((Number(m.spend) || 0) / 10000); // micro-currency -> cents
  }
  return [...byDay].map(([date, rows]) => ({
    date, channel: 'reddit', app: defaultApp,
    rows: [...rows.values()].filter((r) => r.impressions || r.clicks || r.cost_cents).sort((a, b) => (a.campaign_id + a.ad_id < b.campaign_id + b.ad_id ? -1 : 1)),
  }));
}

// One run: refresh the token, read the last DAYS_BACK days, return the items (the caller stores them).
// Returns { items, refreshToken (when Reddit rotated it), accountId }.
export async function pull(cfg, experiments, { fetchImpl = fetch, now = new Date(), sleep } = {}) {
  const { access, refreshToken } = await refreshAccess(cfg, fetchImpl);
  const api = client(access, { userAgent: cfg.user_agent || UA_DEFAULT, fetchImpl, sleep });
  const accountId = await findAccount(api, cfg);
  const acct = `/ad_accounts/${encodeURIComponent(accountId)}`;
  const days = dayList(DAYS_BACK, now);
  const [metrics, ads, adGroups, campaigns] = [
    await api.report(accountId, reportBody(days, now)),
    await api.list(`${acct}/ads`),
    await api.list(`${acct}/ad_groups`),
    await api.list(`${acct}/campaigns`),
  ];
  return { items: perfItems({ metrics, ads, adGroups, campaigns, experiments, days, defaultApp: cfg.app || '' }), refreshToken, accountId };
}

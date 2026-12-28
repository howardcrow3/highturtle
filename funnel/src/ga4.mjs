// Google Analytics 4 (property behind G-CGE32J3G3E on turtlebox.studio) -> daily site rows per app, for addSite().
// Reads with a service account that has Viewer on the property; its JSON key and the numeric property id live in
// Secrets Manager `highturtle/ga4` ({ "property_id": "123456789", "service_account": { ...key json... } }).
// GA4 already aggregates; we ask only for sessions and engaged sessions by day, host, landing page, channel group and
// device category (desktop, mobile, tablet; phones and tablets count as "mobile", which can't run the desktop apps).
import { createSign } from 'node:crypto';

const PAID = new Set(['Paid Search', 'Paid Social', 'Paid Shopping', 'Paid Video', 'Paid Other', 'Display', 'Cross-network']);

export async function googleToken(sa, fetchImpl = fetch, now = Date.now()) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(now / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Google token -> ${res.status} ${j.error || ''}`);
  return j.access_token;
}

// Which app a session is about: backer.live is Backer, ceevee.jobs is CeeVee, goldenplan.ai is Golden, timeboxai.co is TimeBox; on turtlebox.studio the landing page's first folder.
// Anything else (home page, checkout, legal pages) counts as "other".
export function appOfSession(host, landing, slugs) {
  if (/(^|\.)backer\.live$/.test(host || '')) return 'backer';
  if (/(^|\.)ceevee\.jobs$/.test(host || '')) return 'ceevee';
  if (/(^|\.)goldenplan\.ai$/.test(host || '')) return 'golden';
  if (/(^|\.)timeboxai\.co$/.test(host || '')) return 'timebox';
  const first = String(landing || '').split('?')[0].split('/').filter(Boolean)[0] || '';
  return slugs.includes(first) ? first : 'other';
}

const isMobile = (device) => device === 'mobile' || device === 'tablet';
const metric = (r, i) => Number(r.metricValues?.[i]?.value) || 0;

export function toSiteRows(report, slugs) {
  const out = new Map();
  for (const r of report.rows || []) {
    const [date, host, landing, channel, device] = r.dimensionValues.map((d) => d.value);
    const app = appOfSession(host, landing, slugs);
    const d = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    const k = `${app}|${d}`;
    const row = out.get(k) || { app, date: d, sessions: 0, adClicks: 0, mobile: 0, engaged: 0 };
    const n = metric(r, 0);
    row.sessions += n;
    row.engaged += metric(r, 1);
    if (isMobile(device)) row.mobile += n;
    if (PAID.has(channel)) row.adClicks += n;
    out.set(k, row);
  }
  return [...out.values()];
}

async function runReport({ property_id, service_account }, days, dimensions, fetchImpl, token) {
  const res = await fetchImpl(`https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(property_id)}:runReport`, {
    method: 'POST', headers: { authorization: `Bearer ${token || await googleToken(service_account, fetchImpl)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: days[0], endDate: days[days.length - 1] }],
      dimensions: dimensions.map((name) => ({ name })),
      metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }],
      limit: 100000,
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`GA4 runReport -> ${res.status} ${j.error?.status || ''}`);
  return j;
}

export async function ga4SiteRows(cfg, days, slugs, fetchImpl = fetch) {
  return toSiteRows(await runReport(cfg, days, ['date', 'hostName', 'landingPage', 'sessionDefaultChannelGroup', 'deviceCategory'], fetchImpl), slugs);
}

// Sessions by app, day and the visit's own tags: source (utm_source or the referring site), campaign (utm_campaign,
// or the Google Ads campaign name once the accounts are linked) and ad content (utm_content). For the Experiments tab.
export const ATTR_DIMENSIONS = ['date', 'hostName', 'landingPage', 'sessionSource', 'sessionCampaignName', 'sessionManualAdContent', 'deviceCategory'];

export function toAttrRows(report, slugs) {
  const out = new Map();
  for (const r of report.rows || []) {
    const [date, host, landing, source, campaign, content, device] = r.dimensionValues.map((d) => d.value);
    const app = appOfSession(host, landing, slugs);
    const d = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    const k = [app, d, source, campaign, content].join('|');
    const row = out.get(k) || { app, date: d, source, campaign, content, sessions: 0, mobile: 0, engaged: 0 };
    const n = metric(r, 0);
    row.sessions += n;
    row.engaged += metric(r, 1);
    if (isMobile(device)) row.mobile += n;
    out.set(k, row);
  }
  return [...out.values()];
}

export async function ga4AttrRows(cfg, days, slugs, fetchImpl = fetch) {
  return toAttrRows(await runReport(cfg, days, ATTR_DIMENSIONS, fetchImpl), slugs);
}

// highturtle-funnel Lambda. Two jobs:
//  1. On a schedule (and on "Refresh"), builds the funnel snapshot from Paddle, the usage, feedback and download
//     counters (and GA4 once connected) and stores it gzipped as one item.
//  2. Behind https://highturtle.com/api/dashboard/* (CloudFront -> function URL): sign-in by emailed link, the
//     snapshot for signed-in people, and the Access list for admins.
import { gzipSync, gunzipSync } from 'node:zlib';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, ScanCommand, BatchGetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SecretsManagerClient, GetSecretValueCommand, PutSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { SESv2Client, SendEmailCommand, ListContactsCommand, GetContactCommand } from '@aws-sdk/client-sesv2';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import * as auth from './auth.mjs';
import { buildSnapshot, paddleClient, loadCatalog, perfKey } from './collect.mjs';
import { ga4SiteRows, ga4AttrRows } from './ga4.mjs';
import { newsletterRows } from './newsletter.mjs';
import { authUrl, exchangeCode } from './google.mjs';
import * as reddit from './reddit.mjs';
import * as youtube from './youtube.mjs';
import { dashboardFile, pageResponse } from './pages.mjs';
import { publicRow, statusUpdate } from './support.mjs';
import { teamSet, isTeamFeedback } from './team.mjs';
import { spendKeys, spendSummary } from './ai-spend.mjs';

const env = process.env;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const T = env.FUNNEL_TABLE;

export const store = {
  async get(pk) { return (await db.send(new GetCommand({ TableName: T, Key: { pk } }))).Item || null; },
  async put(item) { await db.send(new PutCommand({ TableName: T, Item: item })); },
  async del(pk) { return (await db.send(new DeleteCommand({ TableName: T, Key: { pk }, ReturnValues: 'ALL_OLD' }))).Attributes || null; },
  async list(prefix) {
    const out = []; let start;
    do {
      const r = await db.send(new ScanCommand({ TableName: T, FilterExpression: 'begins_with(pk, :p)', ExpressionAttributeValues: { ':p': prefix }, ExclusiveStartKey: start, ProjectionExpression: 'pk, #r, email, addedBy, addedAt', ExpressionAttributeNames: { '#r': 'role' } }));
      out.push(...r.Items); start = r.LastEvaluatedKey;
    } while (start);
    return out;
  },
};

async function batchGet(table, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += 100) {
    let req = { [table]: { Keys: keys.slice(i, i + 100).map((pk) => ({ pk })) } };
    for (let tries = 0; req && Object.keys(req).length && tries < 6; tries++) {
      const r = await db.send(new BatchGetCommand({ RequestItems: req }));
      out.push(...(r.Responses?.[table] || []));
      req = r.UnprocessedKeys;
      if (req && Object.keys(req).length) await new Promise((ok) => setTimeout(ok, 200 * (tries + 1)));
    }
  }
  return out;
}

// Only these feedback fields are read: never the message or install key. The email is read only so collect can leave
// the team's own entries out (it never reaches the snapshot). Items marked spam are not counted.
async function feedbackRows(app, since) {
  const out = []; let start;
  do {
    const r = await db.send(new QueryCommand({
      TableName: env.FEEDBACK_TABLE, IndexName: 'app-createdAt',
      KeyConditionExpression: 'app = :a AND createdAt >= :s', ExpressionAttributeValues: { ':a': app, ':s': since },
      ProjectionExpression: 'app, createdAt, rating, category, email, #st', ExpressionAttributeNames: { '#st': 'status' }, ExclusiveStartKey: start,
    }));
    out.push(...r.Items.filter((i) => i.status !== 'spam').map(({ status, ...rest }) => rest)); start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

// Full feedback entries for signed-in people only (served on request, never stored in the snapshot or logged).
const FEEDBACK_SITE_APPS = ['highturtle-site', 'turtlebox-site'];
const FEEDBACK_FIELDS = ['id', 'app', 'createdAt', 'rating', 'category', 'subject', 'message', 'email', 'appVersion', 'platform', 'source', 'status'];
async function feedbackEntries(app, since) {
  const out = []; let start;
  do {
    const r = await db.send(new QueryCommand({
      TableName: env.FEEDBACK_TABLE, IndexName: 'app-createdAt', ScanIndexForward: false,
      KeyConditionExpression: 'app = :a AND createdAt >= :s', ExpressionAttributeValues: { ':a': app, ':s': since },
      ProjectionExpression: FEEDBACK_FIELDS.map((f) => '#' + f).join(', '),
      ExpressionAttributeNames: Object.fromEntries(FEEDBACK_FIELDS.map((f) => ['#' + f, f])),
      ExclusiveStartKey: start,
    }));
    out.push(...r.Items); start = r.LastEvaluatedKey;
  } while (start && out.length < 5000);
  return out;
}

// Newsletter: SES contact list plus signups still waiting for confirmation. Addresses never go to logs.
async function newsletter() {
  const ses = new SESv2Client({});
  const contacts = []; let next;
  do {
    const r = await ses.send(new ListContactsCommand({ ContactListName: env.CONTACT_LIST, PageSize: 1000, NextToken: next }));
    contacts.push(...(r.Contacts || [])); next = r.NextToken;
  } while (next && contacts.length < 20000);
  // Source and confirmation date live in each contact's attributes (one GetContact each, a few at a time).
  const todo = contacts.slice(0, 2000); let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < todo.length) {
      const c = todo[i++];
      try { c.AttributesData = (await ses.send(new GetContactCommand({ ContactListName: env.CONTACT_LIST, EmailAddress: c.EmailAddress }))).AttributesData; } catch { /* keep the row without attributes */ }
    }
  }));
  const pending = []; let start;
  do {
    const r = await db.send(new ScanCommand({
      TableName: env.SUBSCRIBE_TABLE, ExclusiveStartKey: start,
      FilterExpression: 'begins_with(pk, :p) OR begins_with(pk, :w)', ExpressionAttributeValues: { ':p': 'p#', ':w': 'w#' },
    }));
    pending.push(...(r.Items || [])); start = r.LastEvaluatedKey;
  } while (start);
  return newsletterRows(contacts, pending);
}

async function secret(id) {
  const s = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: id }));
  return JSON.parse(s.SecretString);
}
const paddleKey = async () => (await secret(env.BILLING_SECRET)).PADDLE_API_KEY;
const REDDIT_STATE_COOKIE = 'ht_dash_reddit';
const GOOGLE_REDIRECT = () => `${env.SITE}/api/dashboard/google/callback`;
let googleCache;
async function googleCfg() {
  if (googleCache !== undefined) return googleCache;
  try {
    const b = await secret(env.BILLING_SECRET);
    googleCache = b.GOOGLE_CLIENT_ID && b.GOOGLE_CLIENT_SECRET ? { id: b.GOOGLE_CLIENT_ID, secret: b.GOOGLE_CLIENT_SECRET } : null;
  } catch (e) { console.log(JSON.stringify({ googleCfg: e.message })); return null; }
  return googleCache;
}

// GA4 is optional: no secret (or an empty one) means "not connected" on the page.
async function ga4Reader(slugs) {
  try {
    const cfg = await secret(env.GA4_SECRET);
    if (!cfg?.property_id || !cfg?.service_account?.private_key) return null;
    return { property: String(cfg.property_id), site: (days) => ga4SiteRows(cfg, days, slugs), tags: (days) => ga4AttrRows(cfg, days, slugs) };
  } catch (e) {
    if (e.name === 'ResourceNotFoundException') return null;
    const fail = async () => { throw e; };
    return { site: fail, tags: fail };
  }
}

// Reddit Ads: Secrets Manager highturtle/reddit-ads holds { client_id, client_secret } (from the deploy workflow),
// plus refresh_token once an owner connects it on the dashboard, and optional ad_account_id, app, user_agent.
const REDDIT_REDIRECT = () => `${env.SITE}/api/dashboard/reddit/callback`;
async function redditCfg() {
  try { return await secret(env.REDDIT_SECRET); } catch (e) { if (e.name === 'ResourceNotFoundException') return {}; throw e; }
}
async function saveRedditCfg(cfg) {
  await new SecretsManagerClient({}).send(new PutSecretValueCommand({ SecretId: env.REDDIT_SECRET, SecretString: JSON.stringify(cfg) }));
}

// Reads the last two weeks from Reddit into ads#perf#reddit#<day> items. Returns the status line (never numbers
// that matter: logs are private, but the status shows on the dashboard only).
export async function redditPull(experiments) {
  let cfg;
  try { cfg = await redditCfg(); } catch (e) { return 'error: ' + e.message; }
  if (!cfg.client_id || !cfg.client_secret) return 'not connected: add the Reddit app secrets (see funnel/README.md, Reddit Ads)';
  if (!cfg.refresh_token) return 'not connected: an owner clicks "Connect Reddit Ads" on the Experiments tab';
  try {
    const { items, refreshToken, accountId } = await reddit.pull(cfg, experiments);
    if (refreshToken || (!cfg.ad_account_id && accountId)) await saveRedditCfg({ ...cfg, ...(refreshToken ? { refresh_token: refreshToken } : {}), ad_account_id: cfg.ad_account_id || accountId });
    for (const item of items) await store.put({ pk: perfKey('reddit', item.date), json: JSON.stringify(item) });
    const served = items.reduce((n, it) => n + it.rows.length, 0);
    return served ? `ok: ${items.length} days read` : 'ok: connected, nothing served in the last two weeks';
  } catch (e) {
    console.log(JSON.stringify({ reddit: e.message }));
    return 'error: ' + e.message;
  }
}

export async function collect() {
  const redditStatus = await redditPull(loadCatalog().experiments || { tests: [] });
  const youtubeStatus = await youtube.pull(loadCatalog(), { store, readSecret: () => secret(env.YOUTUBE_SECRET) });
  let paddle = null;
  try { const k = await paddleKey(); if (k) paddle = paddleClient(k); } catch (e) { console.log(JSON.stringify({ paddleKey: e.message })); }
  const ga4 = await ga4Reader(loadCatalog().apps.map((a) => a.slug));
  let teamEmails = auth.owners(env);
  try { teamEmails = (await auth.listPeople({ store, env })).map((p) => p.email); } catch (e) { console.log(JSON.stringify({ team: e.message })); }
  const countFrom = (await store.get('setting#countFrom').catch(() => null))?.value || '';
  const snap = await buildSnapshot({
    teamEmails,
    countFrom,
    paddle,
    usageItems: (keys) => batchGet(env.USAGE_TABLE, keys),
    feedbackRows,
    downloadItems: (keys) => batchGet(T, keys),
    ga4Property: ga4?.property,
    siteRows: ga4?.site || null,
    attrVisitRows: ga4?.tags || null,
    adPerfItems: (keys) => batchGet(T, keys),
    redditStatus,
    videoItems: (keys) => batchGet(T, keys),
    youtubeStatus,
  });
  const data = gzipSync(JSON.stringify(snap));
  await store.put({ pk: 'snapshot#latest', data, generatedAt: snap.generatedAt });
  console.log(JSON.stringify({ collected: snap.generatedAt, bytes: data.length, status: snap.status }));
  return snap.status;
}

async function sendMail(to, link) {
  const text = `Sign in to the High Turtle dashboard:\n\n${link}\n\nThe link works once, for ${auth.LINK_MINUTES} minutes. If you didn't ask for it, ignore this email.`;
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.6;color:#2e3033;max-width:32rem"><p>Sign in to the High Turtle dashboard.</p><p><a href="${link}" style="display:inline-block;background:#17181a;color:#f6f6f5;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:3px">Sign in</a></p><p style="color:#66686b;font-size:14px">The link works once, for ${auth.LINK_MINUTES} minutes. If you didn't ask for it, ignore this email.</p></div>`;
  await new SESv2Client({}).send(new SendEmailCommand({
    FromEmailAddress: env.FROM_ADDR, Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: 'Your High Turtle dashboard sign-in link' }, Body: { Text: { Data: text }, Html: { Data: html } } } },
  }));
}

const json = (status, body, headers = {}) => ({ statusCode: status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }, body: JSON.stringify(body) });
const html = (status, body, headers = {}) => ({ statusCode: status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", ...headers }, body });
const redirect = (to, headers = {}) => ({ statusCode: 303, headers: { location: to, 'cache-control': 'no-store', ...headers }, body: '' });

function body(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
  if ((event.headers?.['content-type'] || '').includes('application/json')) { try { return JSON.parse(raw); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(raw));
}

// Cross-site POSTs are refused (the cookie is SameSite=Lax too).
const sameOrigin = (event) => {
  const o = event.headers?.origin;
  return !o || env.SITE_ORIGINS.split(',').includes(o);
};

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const verifyPage = (t, next) => html(200, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Log in</title>
<body style="font-family:system-ui,sans-serif;max-width:28rem;margin:15vh auto;padding:0 1rem;color:#2e3033">
<h1 style="font-size:1.4rem">High Turtle</h1>
<form method="post" action="/api/dashboard/verify"><input type="hidden" name="t" value="${t.replace(/[^A-Za-z0-9_-]/g, '')}"><input type="hidden" name="next" value="${esc(auth.safeNext(next))}">
<button style="font:inherit;font-weight:600;background:#17181a;color:#f6f6f5;border:0;border-radius:3px;padding:12px 20px;cursor:pointer">Continue and log in</button></form>`);

// The site's log-in page (a static page on S3) with a message and where to return afterwards.
const loginPage = (why, next) => {
  const q = new URLSearchParams(why || {});
  q.set('next', auth.safeNext(next));
  return `/login.html?${q}`;
};
const signedIn = (to, s) => ({ ...redirect(to), cookies: [...auth.signInCookies(s), auth.hintCookie()] });

async function snapshotResponse() {
  const item = await store.get('snapshot#latest');
  if (!item) return json(200, { empty: true });
  return { statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: gunzipSync(Buffer.from(item.data)).toString() };
}

export async function http(event) {
  const method = event.requestContext?.http?.method || 'GET';
  // The dashboard pages themselves (/dashboard, /dashboard/, /dashboard/*): the page and its script only for people
  // signed in with access, the sign-in page for everyone else.
  if (/^\/dashboard(\/|$)/.test(event.rawPath || '')) {
    if (method !== 'GET' && method !== 'HEAD') return json(405, { ok: false });
    const who = await auth.sessionFrom(event.headers, event.cookies, { store, env });
    const name = dashboardFile(event.rawPath, !!who);
    // Signed out: the site's log-in page, coming back here afterwards.
    if (name === 'login') return redirect(loginPage(null, '/dashboard/'));
    return name ? pageResponse(name) : json(404, { ok: false, error: 'not_found' });
  }
  const path = (event.rawPath || '/').replace(/^\/api\/dashboard/, '') || '/';
  const ctx = { store, env };
  // 400, not 403: highturtle.com's CloudFront turns origin 403s into its 404 page.
  if (method === 'POST' && !sameOrigin(event)) return json(400, { ok: false, error: 'origin' });

  if (path === '/login' && method === 'POST') {
    const b = body(event);
    const r = await auth.startLogin(b.email, { ...ctx, sendMail, next: b.next });
    return json(r.ok ? 202 : 400, r);
  }
  // Sign in with Google (same OAuth client as turtlebox.studio accounts; its redirect URI list must include
  // https://highturtle.com/api/dashboard/google/callback).
  if (path === '/google/start' && method === 'GET') {
    const g = await googleCfg();
    const next = event.queryStringParameters?.next;
    if (!g) return redirect(loginPage({ google: 'off' }, next));
    const { state, nonce, cookie } = await auth.startGoogle(ctx);
    return { ...redirect(authUrl({ clientId: g.id, redirectUri: GOOGLE_REDIRECT(), state, nonce })), cookies: [cookie, auth.nextCookie(next)] };
  }
  if (path === '/google/callback' && method === 'GET') {
    const q = event.queryStringParameters || {};
    const g = await googleCfg();
    let s = null;
    try {
      s = g && !q.error ? await auth.finishGoogle({
        state: q.state, code: q.code, cookieState: auth.cookieNamed(auth.STATE_COOKIE, event.headers, event.cookies), ...ctx,
        exchange: ({ code, nonce }) => exchangeCode({ code, nonce, clientId: g.id, clientSecret: g.secret, redirectUri: GOOGLE_REDIRECT() }),
      }) : null;
    } catch (e) { console.log(JSON.stringify({ google: e.message })); }
    const next = auth.nextFromCookie(event.headers, event.cookies);
    if (s === 'denied') return redirect(loginPage({ denied: '1' }, next));
    return s ? signedIn(next, s) : redirect(loginPage({ link: 'expired' }, next));
  }
  // Connect Reddit Ads (owners and admins only): Reddit's consent page, then back here with a code that becomes the
  // read-only (adsread) refresh token kept in Secrets Manager. The state is one-time and tied to this browser.
  if (path === '/reddit/start' || path === '/reddit/callback') {
    const who = await auth.sessionFrom(event.headers, event.cookies, ctx);
    if (!who) return redirect(loginPage(null, '/dashboard/#experiments'));
    if (who.role !== 'owner' && who.role !== 'admin') return redirect('/dashboard/?reddit=denied#experiments');
    const cfg = await redditCfg().catch(() => ({}));
    if (!cfg.client_id || !cfg.client_secret) return redirect('/dashboard/?reddit=no-app#experiments');
    if (path === '/reddit/start') {
      const state = reddit.newState();
      await store.put({ pk: 'oauth#reddit#' + auth.sha(state), email: who.email, expiresAt: Math.floor(Date.now() / 1000) + 600 });
      return { ...redirect(reddit.authorizeUrl({ clientId: cfg.client_id, redirectUri: REDDIT_REDIRECT(), state })),
        cookies: [`${REDDIT_STATE_COOKIE}=${state}; Path=/api/dashboard/reddit; Max-Age=600; Secure; HttpOnly; SameSite=Lax`] };
    }
    const q = event.queryStringParameters || {};
    const clear = `${REDDIT_STATE_COOKIE}=; Path=/api/dashboard/reddit; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
    const cookieState = auth.cookieNamed(REDDIT_STATE_COOKIE, event.headers, event.cookies);
    const item = q.state && q.state === cookieState && q.state.length < 100 ? await store.del('oauth#reddit#' + auth.sha(q.state)) : null;
    if (!item || item.expiresAt * 1000 < Date.now() || item.email !== who.email) return { ...redirect('/dashboard/?reddit=expired#experiments'), cookies: [clear] };
    if (q.error || !q.code) return { ...redirect('/dashboard/?reddit=declined#experiments'), cookies: [clear] };
    try {
      const t = await reddit.exchangeCode(cfg, { code: q.code, redirectUri: REDDIT_REDIRECT() });
      await saveRedditCfg({ ...cfg, refresh_token: t.refresh_token, connected_by: who.email, connected_at: new Date().toISOString() });
    } catch (e) {
      console.log(JSON.stringify({ redditConnect: e.message }));
      return { ...redirect('/dashboard/?reddit=failed#experiments'), cookies: [clear] };
    }
    // Pull right away so the Experiments tab shows Reddit on the next load.
    await new LambdaClient({}).send(new InvokeCommand({ FunctionName: env.AWS_LAMBDA_FUNCTION_NAME, InvocationType: 'Event', Payload: JSON.stringify({ job: 'collect' }) }));
    return { ...redirect('/dashboard/?reddit=connected#experiments'), cookies: [clear] };
  }
  // GET only shows a button: mail scanners that open links must not use up the one-time token.
  if (path === '/verify' && method === 'GET') return verifyPage(event.queryStringParameters?.t || '', event.queryStringParameters?.next);
  if (path === '/verify' && method === 'POST') {
    const b = body(event);
    const s = await auth.finishLogin(b.t, ctx);
    const next = auth.safeNext(b.next);
    return s ? signedIn(next, s) : redirect(loginPage({ link: 'expired' }, next));
  }

  // Read-only token (scripts): the snapshot only, see auth.readTokenOk.
  if (path === '/data' && method === 'GET' && auth.readTokenOk(event.headers, env)) return snapshotResponse();

  const who = await auth.sessionFrom(event.headers, event.cookies, ctx);
  // Keeps the readable hint in step with the real session (see auth.HINT).
  if (path === '/me') return { ...json(200, who ? { signedIn: true, ...who } : { signedIn: false }), cookies: [who ? auth.hintCookie() : auth.clearHint()] };
  if (path === '/logout' && method === 'POST' && !who) return { ...json(200, { ok: true }), cookies: [...auth.clearCookies(), auth.clearHint()] };
  if (!who) return json(401, { ok: false, error: 'signed_out' });

  if (path === '/logout' && method === 'POST') {
    for (const raw of auth.cookiesNamed(auth.COOKIE, event.headers, event.cookies).slice(0, 4)) await store.del('sess#' + auth.sha(raw));
    // Clears the cookie at both paths it has been set at (/api/dashboard before the pages moved behind sign-in).
    return { ...json(200, { ok: true }), cookies: [...auth.clearCookies(), auth.clearHint()] };
  }
  if (path === '/data' && method === 'GET') return snapshotResponse();
  if (path === '/refresh' && method === 'POST') {
    await new LambdaClient({}).send(new InvokeCommand({ FunctionName: env.AWS_LAMBDA_FUNCTION_NAME, InvocationType: 'Event', Payload: JSON.stringify({ job: 'collect' }) }));
    return json(202, { ok: true });
  }
  if (path === '/feedback' && method === 'GET') {
    const q = event.queryStringParameters || {};
    // days=all (or anything past 10 years) means everything we have.
    const days = q.days === 'all' ? 3650 : Math.min(3650, Math.max(1, Number(q.days) || 30));
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const slugs = [...loadCatalog().apps.map((a) => a.slug), ...FEEDBACK_SITE_APPS];
    const apps = q.app && q.app !== 'all' ? slugs.filter((a) => a === q.app || a === `${q.app}-site`) : slugs;
    const items = [];
    for (const a of apps) items.push(...(await feedbackEntries(a, since)));
    // Our own entries (sent with a dashboard person's email) are marked; the tab hides them unless asked.
    const team = teamSet((await auth.listPeople(ctx)).map((p) => p.email));
    for (const it of items) if (isTeamFeedback(it, team)) it.team = true;
    items.sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
    // Keep the response well under the 6 MB Lambda limit (messages can be 5,000 characters).
    const out = []; let bytes = 0;
    for (const it of items) {
      bytes += JSON.stringify(it).length;
      if (out.length >= 5000 || bytes > 4_500_000) break;
      out.push(it);
    }
    return json(200, { items: out, truncated: out.length < items.length });
  }
  // Support inbox: mail from the support address, newest first. Message text is private to signed-in people.
  if (path === '/support' && method === 'GET') {
    const items = []; let start;
    do {
      const r = await db.send(new QueryCommand({ TableName: env.SUPPORT_TABLE, KeyConditionExpression: 'pk = :p', ExpressionAttributeValues: { ':p': 'mail' }, ScanIndexForward: false, ExclusiveStartKey: start }));
      items.push(...r.Items); start = r.LastEvaluatedKey;
    } while (start && items.length < 1000);
    return json(200, { items: items.map(publicRow), truncated: !!start });
  }
  if (path === '/support/status' && method === 'POST') {
    // Viewers read; owners and admins triage.
    if (who.role !== 'owner' && who.role !== 'admin') return json(403, { ok: false });
    const b = body(event);
    const u = statusUpdate(b.id, b.status, who.email);
    if (!u) return json(400, { ok: false, error: 'bad_request' });
    try { await db.send(new UpdateCommand({ TableName: env.SUPPORT_TABLE, ...u })); } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return json(404, { ok: false, error: 'not_found' });
      throw e;
    }
    return json(200, { ok: true });
  }
  // AI spend: the Turtle AI service's daily counters, last 30 days, in dollars. Counts and money only, no content.
  if (path === '/ai-spend' && method === 'GET') {
    const rows = await batchGet(env.AI_USAGE_TABLE, spendKeys(Date.now()));
    return json(200, spendSummary(rows, Date.now()));
  }
  if (path === '/newsletter' && method === 'GET') return json(200, { items: await newsletter() });
  const admin = who.role === 'owner' || who.role === 'admin';
  // "Count from" (Access panel): the Funnel tab ignores everything before this date. Empty clears it.
  if (path === '/settings' && method === 'GET') {
    const cf = await store.get('setting#countFrom');
    return json(200, { countFrom: cf?.value || '', setBy: cf?.by, setAt: cf?.at });
  }
  if (path === '/settings' && method === 'POST') {
    if (!admin) return json(403, { ok: false });
    const v = String(body(event).countFrom || '');
    const today = new Date().toISOString().slice(0, 10);
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > today)) return json(400, { ok: false, error: 'bad_date' });
    if (v) await store.put({ pk: 'setting#countFrom', value: v, by: who.email, at: new Date().toISOString() });
    else await store.del('setting#countFrom');
    await new LambdaClient({}).send(new InvokeCommand({ FunctionName: env.AWS_LAMBDA_FUNCTION_NAME, InvocationType: 'Event', Payload: JSON.stringify({ job: 'collect' }) }));
    return json(200, { ok: true, countFrom: v });
  }
  if (path === '/people' && method === 'GET') return admin ? json(200, { people: await auth.listPeople(ctx) }) : json(403, { ok: false });
  if (path === '/people' && method === 'POST') {
    if (!admin) return json(403, { ok: false });
    const b = body(event);
    const r = await auth.setPerson(b.email, b.role, who.email, ctx);
    return json(r.ok ? 200 : 400, r);
  }
  return json(404, { ok: false, error: 'not_found' });
}

export async function handler(event) {
  if (event?.job === 'collect' || event?.source === 'aws.events' || event?.['detail-type'] === 'Scheduled Event') return collect();
  try { return await http(event); } catch (e) {
    console.log(JSON.stringify({ error: e.message, stack: e.stack?.split('\n').slice(0, 3) }));
    return json(500, { ok: false, error: 'server' });
  }
}

// Sign-in for the private dashboard: emailed one-time link, then an HttpOnly session cookie.
// Who may sign in: OWNER_EMAILS (from the DASHBOARD_ADMINS GitHub secret, never in this public repo) are always
// admins; admins add or remove more people from the dashboard's Access panel (stored as "user#<email>" items).
// Tokens are random 32-byte values; only their SHA-256 is stored, so a table read can't be replayed as a login.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const LINK_MINUTES = 15;
export const SESSION_DAYS = 30;
export const COOKIE = 'ht_dash';
export const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/;

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const owners = (env) => (env.OWNER_EMAILS || '').split(',').map(normEmail).filter(Boolean);

// Where to go after signing in: a path on this site only (no other host, no scheme), else the dashboard.
export function safeNext(n) {
  const v = String(n ?? '');
  if (!/^\/(?![/\\])[A-Za-z0-9/._~%#?=&+-]{0,200}$/.test(v)) return '/dashboard/';
  return v;
}

// store: { get(pk), put(item), del(pk) -> old item or null, list(prefix) }
export async function roleOf(email, { store, env }) {
  const e = normEmail(email);
  if (!e) return null;
  if (owners(env).includes(e)) return 'owner';
  const u = await store.get('user#' + e);
  return u?.role === 'admin' || u?.role === 'viewer' ? u.role : null;
}

// Always answers the same way, so the form can't be used to learn who has access.
export async function startLogin(email, { store, env, sendMail, next, now = Date.now() }) {
  const e = normEmail(email);
  if (!EMAIL_RE.test(e)) return { ok: false, error: 'invalid_email' };
  const role = await roleOf(e, { store, env });
  if (!role) return { ok: true };
  const rate = await store.get('rate#' + sha(e));
  const recent = (rate?.times || []).filter((t) => now - t < 3600_000);
  if (recent.length >= 5) return { ok: true };
  await store.put({ pk: 'rate#' + sha(e), times: [...recent, now], expiresAt: Math.floor(now / 1000) + 3600 });
  const t = token();
  await store.put({ pk: 'login#' + sha(t), email: e, expiresAt: Math.floor(now / 1000) + LINK_MINUTES * 60 });
  const back = safeNext(next);
  await sendMail(e, `${env.SITE}/api/dashboard/verify?t=${t}` + (back === '/dashboard/' ? '' : `&next=${encodeURIComponent(back)}`));
  return { ok: true };
}

// Single use: the link item is deleted as it is read.
export async function finishLogin(t, { store, now = Date.now() }) {
  if (!t || t.length > 100) return null;
  const item = await store.del('login#' + sha(t));
  if (!item || item.expiresAt * 1000 < now) return null;
  return createSession(item.email, { store, now });
}

export async function createSession(email, { store, now = Date.now() }) {
  const s = token();
  await store.put({ pk: 'sess#' + sha(s), email: normEmail(email), expiresAt: Math.floor(now / 1000) + SESSION_DAYS * 86400 });
  return s;
}

// Google sign-in: state is bound to this browser by a short cookie and stored (hashed) with the nonce.
export const STATE_COOKIE = 'ht_dash_state';
export const NEXT_COOKIE = 'ht_dash_next';
// Where the Google sign-in returns to, kept beside the state for the same ten minutes.
export const nextCookie = (next) => `${NEXT_COOKIE}=${encodeURIComponent(safeNext(next))}; Path=/api/dashboard; Max-Age=600; Secure; HttpOnly; SameSite=Lax`;
export const nextFromCookie = (headers, cookies) => {
  const v = cookieNamed(NEXT_COOKIE, headers, cookies);
  try { return safeNext(v == null ? null : decodeURIComponent(v)); } catch { return '/dashboard/'; }
};
export async function startGoogle({ store, now = Date.now() }) {
  const state = token();
  const nonce = token();
  await store.put({ pk: 'oauth#' + sha(state), nonce, expiresAt: Math.floor(now / 1000) + 600 });
  return { state, nonce, cookie: `${STATE_COOKIE}=${state}; Path=/api/dashboard; Max-Age=600; Secure; HttpOnly; SameSite=Lax` };
}

// Returns a session token, 'denied' (signed in with Google but no access) or null (bad or expired attempt).
export async function finishGoogle({ state, cookieState, code, store, env, exchange, now = Date.now() }) {
  if (!state || !code || state !== cookieState || state.length > 100) return null;
  const item = await store.del('oauth#' + sha(state));
  if (!item || item.expiresAt * 1000 < now) return null;
  const { email } = await exchange({ code, nonce: item.nonce });
  if (!(await roleOf(email, { store, env }))) return 'denied';
  return createSession(email, { store, now });
}

// Every value sent under this name (a browser can hold one per path), in the order sent.
export function cookiesNamed(name, headers, cookies) {
  const all = [...(cookies || []), ...String(headers?.cookie || '').split(';')];
  const out = [];
  for (const c of all) {
    const [k, ...v] = c.trim().split('=');
    if (k === name && !out.includes(v.join('='))) out.push(v.join('='));
  }
  return out;
}
export const cookieNamed = (name, headers, cookies) => cookiesNamed(name, headers, cookies)[0] ?? null;
export const cookieValue = (headers, cookies) => cookieNamed(COOKIE, headers, cookies);

// The first live session among the session cookies sent (an old cookie at Path=/api/dashboard can outlive its session).
export async function sessionFrom(headers, cookies, ctx) {
  for (const raw of cookiesNamed(COOKIE, headers, cookies).slice(0, 4)) {
    const who = await sessionOf(raw, ctx);
    if (who) return who;
  }
  return null;
}

// Returns { email, role } for a live session whose person still has access, else null.
export async function sessionOf(raw, { store, env, now = Date.now() }) {
  if (!raw || raw.length > 100) return null;
  const s = await store.get('sess#' + sha(raw));
  if (!s || s.expiresAt * 1000 < now) return null;
  const role = await roleOf(s.email, { store, env });
  return role ? { email: s.email, role } : null;
}

// Path=/ so the browser sends it both to /api/dashboard/* and to the gated /dashboard pages.
export const setCookie = (v) => `${COOKIE}=${v}; Path=/; Max-Age=${SESSION_DAYS * 86400}; Secure; HttpOnly; SameSite=Lax`;
const LEGACY_PATH = '/api/dashboard';
// On sign-in: the new cookie, and the old one at the API path removed so it can't shadow the new one.
export const signInCookies = (v) => [setCookie(v), `${COOKIE}=; Path=${LEGACY_PATH}; Max-Age=0; Secure; HttpOnly; SameSite=Lax`];
export const clearCookies = () => ['/', LEGACY_PATH].map((p) => `${COOKIE}=; Path=${p}; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
// A readable "signed in here" hint (no secret in it), so site pages only ask /me when someone may be signed in and
// anonymous visitors cost no function call. The session itself stays in the HttpOnly cookie.
export const HINT = 'ht_in';
export const hintCookie = () => `${HINT}=1; Path=/; Max-Age=${SESSION_DAYS * 86400}; Secure; SameSite=Lax`;
export const clearHint = () => `${HINT}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;

export async function listPeople({ store, env }) {
  const people = owners(env).map((email) => ({ email, role: 'owner' }));
  for (const u of await store.list('user#')) {
    const email = u.pk.slice(5);
    if (!people.some((p) => p.email === email)) people.push({ email, role: u.role, addedBy: u.addedBy, addedAt: u.addedAt });
  }
  return people;
}

export async function setPerson(email, role, by, { store, env, now = Date.now() }) {
  const e = normEmail(email);
  if (!EMAIL_RE.test(e)) return { ok: false, error: 'invalid_email' };
  if (owners(env).includes(e)) return { ok: false, error: 'owner_fixed' };
  if (role === 'none') {
    await store.del('user#' + e);
    for (const s of await store.list('sess#')) if (s.email === e) await store.del(s.pk);
    return { ok: true };
  }
  if (role !== 'admin' && role !== 'viewer') return { ok: false, error: 'invalid_role' };
  await store.put({ pk: 'user#' + e, role, addedBy: by, addedAt: new Date(now).toISOString() });
  return { ok: true };
}

// Read-only access for scripts (Claude sessions reporting results): GET /api/dashboard/data with the header
// "x-ht-read-token: <token>". Only the token's SHA-256 is deployed (READ_TOKEN_SHA256, from the DASHBOARD_READ_TOKEN
// GitHub secret); no token set means the header opens nothing. It reads the snapshot (daily totals, no person-level
// data) and nothing else: not feedback, newsletter, people or refresh. A custom header, not Authorization, because
// CloudFront's AllViewerExceptHostHeader policy forwards custom headers to the function but not Authorization.
export const READ_HEADER = 'x-ht-read-token';
export function readTokenOk(headers, env) {
  const want = String(env.READ_TOKEN_SHA256 || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) return false;
  const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const got = String(h[READ_HEADER] || '').trim();
  if (got.length < 32 || got.length > 200) return false;
  return timingSafeEqual(Buffer.from(sha(got), 'hex'), Buffer.from(want, 'hex'));
}

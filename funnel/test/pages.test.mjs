import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardFile, pageResponse, readPage, FILES } from '../src/pages.mjs';
import * as auth from '../src/auth.mjs';

const repoDashboard = new URL('../../dashboard/', import.meta.url);

test('signed out: every dashboard address goes to the log-in page, and the dashboard script is not served', () => {
  for (const p of ['/dashboard', '/dashboard/', '/dashboard/index.html']) assert.equal(dashboardFile(p, false), 'login', p);
  assert.equal(dashboardFile('/dashboard/dashboard.js', false), null);
  assert.equal(dashboardFile('/dashboard/signin.js', false), null);
  assert.equal(dashboardFile('/dashboard/dashboard.css', false), 'dashboard.css');
});

test('signed in: /dashboard and /dashboard/ open index.html, and the script loads', () => {
  for (const p of ['/dashboard', '/dashboard/', '/dashboard/index.html']) assert.equal(dashboardFile(p, true), 'index.html', p);
  assert.equal(dashboardFile('/dashboard/dashboard.js', true), 'dashboard.js');
});

test('nothing else is served from the function', () => {
  for (const p of ['/dashboardx', '/dashboard/../src/handler.mjs', '/dashboard/site/index.html', '/dashboard//index.html', '/dashboard/x.json', '/dashboard/constructor', '/dashboard/__proto__', '/', '/api/dashboard/me']) {
    assert.equal(dashboardFile(p, true), null, p);
  }
});

test('every page file exists in dashboard/, and the site log-in page holds no dashboard markup or script', () => {
  for (const name of Object.keys(FILES)) assert.ok(readPage(name, repoDashboard).length > 0, name);
  const login = readPage('login.html', new URL('../../', import.meta.url)).toString();
  assert.match(login, /id="signin-form"/);
  assert.doesNotMatch(login, /dashboard\.js|id="app"|id="access"/);
  const index = readPage('index.html', repoDashboard).toString();
  assert.doesNotMatch(index, /id="signin-form"/);
});

test('pages are never cached and carry their content type', () => {
  const r = pageResponse('index.html', () => Buffer.from('<p>hi</p>'));
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(Buffer.from(r.body, 'base64').toString(), '<p>hi</p>');
});

test('the session cookie covers the whole site so it reaches the /dashboard pages', () => {
  assert.match(auth.setCookie('abc'), /^ht_dash=abc; Path=\/;.*HttpOnly/);
  const [set, clearOld] = auth.signInCookies('abc');
  assert.match(set, /Path=\/;/);
  assert.match(clearOld, /^ht_dash=; Path=\/api\/dashboard; Max-Age=0/);
  assert.equal(auth.clearCookies().length, 2);
});

test('a stale cookie at the old path does not hide a live session', async () => {
  const m = new Map();
  const store = { async get(pk) { return m.get(pk) || null; }, async put(i) { m.set(i.pk, i); }, async del(pk) { const o = m.get(pk); m.delete(pk); return o || null; }, async list() { return []; } };
  const env = { OWNER_EMAILS: 'owner@example.com' };
  const live = await auth.createSession('owner@example.com', { store });
  const headers = { cookie: `ht_dash=stale-token; ht_dash=${live}` };
  assert.deepEqual(await auth.sessionFrom(headers, undefined, { store, env }), { email: 'owner@example.com', role: 'owner' });
  assert.equal(await auth.sessionFrom({ cookie: 'ht_dash=stale-token' }, undefined, { store, env }), null);
  assert.equal(await auth.sessionFrom({}, undefined, { store, env }), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as auth from '../src/auth.mjs';

function memStore() {
  const m = new Map();
  return {
    m,
    async get(pk) { return m.get(pk) || null; },
    async put(i) { m.set(i.pk, { ...i }); },
    async del(pk) { const o = m.get(pk) || null; m.delete(pk); return o; },
    async list(p) { return [...m.values()].filter((i) => i.pk.startsWith(p)); },
  };
}
const env = { OWNER_EMAILS: 'Owner@Example.com', SITE: 'https://highturtle.com' };

test('only people with access get a link, and the answer never says who has access', async () => {
  const store = memStore(); const sent = [];
  const sendMail = async (to, link) => sent.push({ to, link });
  assert.deepEqual(await auth.startLogin('stranger@example.com', { store, env, sendMail }), { ok: true });
  assert.equal(sent.length, 0);
  assert.deepEqual(await auth.startLogin(' owner@example.com ', { store, env, sendMail }), { ok: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.match(sent[0].link, /^https:\/\/highturtle\.com\/api\/dashboard\/verify\?t=/);
  assert.equal((await auth.startLogin('nope', { store, env, sendMail })).ok, false);
});

test('a link works once, and only its hash is stored', async () => {
  const store = memStore(); let link;
  await auth.startLogin('owner@example.com', { store, env, sendMail: async (_, l) => { link = l; } });
  const t = new URL(link).searchParams.get('t');
  assert.ok(![...store.m.keys()].some((k) => k.includes(t)));
  const s = await auth.finishLogin(t, { store });
  assert.ok(s);
  assert.equal(await auth.finishLogin(t, { store }), null);
  assert.deepEqual(await auth.sessionOf(s, { store, env }), { email: 'owner@example.com', role: 'owner' });
});

test('expired links fail', async () => {
  const store = memStore(); let link;
  await auth.startLogin('owner@example.com', { store, env, sendMail: async (_, l) => { link = l; }, now: Date.now() - 20 * 60_000 });
  assert.equal(await auth.finishLogin(new URL(link).searchParams.get('t'), { store }), null);
});

test('admins add and remove people; removal ends their sessions; owners are fixed', async () => {
  const store = memStore(); let link;
  assert.deepEqual(await auth.setPerson('viewer@example.com', 'viewer', 'owner@example.com', { store, env }), { ok: true });
  await auth.startLogin('viewer@example.com', { store, env, sendMail: async (_, l) => { link = l; } });
  const s = await auth.finishLogin(new URL(link).searchParams.get('t'), { store });
  assert.equal((await auth.sessionOf(s, { store, env })).role, 'viewer');
  const people = await auth.listPeople({ store, env });
  assert.deepEqual(people.map((p) => [p.email, p.role]), [['owner@example.com', 'owner'], ['viewer@example.com', 'viewer']]);
  assert.equal((await auth.setPerson('owner@example.com', 'none', 'x', { store, env })).error, 'owner_fixed');
  assert.equal((await auth.setPerson('v2@example.com', 'god', 'x', { store, env })).error, 'invalid_role');
  await auth.setPerson('viewer@example.com', 'none', 'owner@example.com', { store, env });
  assert.equal(await auth.sessionOf(s, { store, env }), null);
});

test('rate limit: at most 5 links an hour', async () => {
  const store = memStore(); let n = 0;
  for (let i = 0; i < 8; i++) await auth.startLogin('owner@example.com', { store, env, sendMail: async () => { n++; } });
  assert.equal(n, 5);
});

test('cookie parsing', () => {
  assert.equal(auth.cookieValue({}, ['a=b', 'ht_dash=xyz']), 'xyz');
  assert.equal(auth.cookieValue({ cookie: 'a=1; ht_dash=q' }), 'q');
  assert.equal(auth.cookieValue({}), null);
});

test('Google sign-in: state must match the browser cookie, is single use, and only people with access get a session', async () => {
  const store = memStore();
  const ok = async () => ({ email: 'Owner@Example.com' });
  let g = await auth.startGoogle({ store });
  assert.ok(![...store.m.keys()].some((k) => k.includes(g.state)));
  assert.equal(await auth.finishGoogle({ state: g.state, cookieState: 'other', code: 'c', store, env, exchange: ok }), null);
  let nonceSeen;
  const s = await auth.finishGoogle({ state: g.state, cookieState: g.state, code: 'c', store, env, exchange: async ({ nonce }) => { nonceSeen = nonce; return ok(); } });
  assert.ok(s && s !== 'denied');
  assert.ok(nonceSeen);
  assert.deepEqual(await auth.sessionOf(s, { store, env }), { email: 'owner@example.com', role: 'owner' });
  assert.equal(await auth.finishGoogle({ state: g.state, cookieState: g.state, code: 'c', store, env, exchange: ok }), null);
  g = await auth.startGoogle({ store });
  assert.equal(await auth.finishGoogle({ state: g.state, cookieState: g.state, code: 'c', store, env, exchange: async () => ({ email: 'someone@example.com' }) }), 'denied');
  g = await auth.startGoogle({ store, now: Date.now() - 11 * 60_000 });
  assert.equal(await auth.finishGoogle({ state: g.state, cookieState: g.state, code: 'c', store, env, exchange: ok }), null);
});

test('after logging in, people go back only to a page on this site', () => {
  for (const ok of ['/', '/contact.html', '/dashboard/', '/dashboard/#feedback', '/privacy.html?x=1']) assert.equal(auth.safeNext(ok), ok);
  for (const bad of [null, undefined, '', 'https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/a b', '/"><script>', '/' + 'a'.repeat(300)]) {
    assert.equal(auth.safeNext(bad), '/dashboard/', String(bad));
  }
});

test('the emailed link carries the page to return to; the dashboard is the default', async () => {
  const store = memStore(); const sent = [];
  const sendMail = async (_, link) => sent.push(link);
  await auth.startLogin('owner@example.com', { store, env, sendMail, next: '/contact.html' });
  await auth.startLogin('owner@example.com', { store, env, sendMail });
  await auth.startLogin('owner@example.com', { store, env, sendMail, next: '//evil.example' });
  assert.equal(new URL(sent[0]).searchParams.get('next'), '/contact.html');
  assert.equal(new URL(sent[1]).searchParams.get('next'), null);
  assert.equal(new URL(sent[2]).searchParams.get('next'), null);
});

test('Google sign-in remembers the page to return to in a short cookie', () => {
  const c = auth.nextCookie('/dashboard/#feedback');
  assert.match(c, /^ht_dash_next=[^;]+; Path=\/api\/dashboard; Max-Age=600; Secure; HttpOnly/);
  const value = c.split(';')[0];
  assert.equal(auth.nextFromCookie({ cookie: value }), '/dashboard/#feedback');
  assert.equal(auth.nextFromCookie({ cookie: 'ht_dash_next=%2F%2Fevil.example' }), '/dashboard/');
  assert.equal(auth.nextFromCookie({ cookie: 'ht_dash_next=%E0%A4%A' }), '/dashboard/');
  assert.equal(auth.nextFromCookie({}), '/dashboard/');
});

test('the readable signed-in hint holds no secret and is cleared the same way it is set', () => {
  assert.equal(auth.hintCookie().split(';')[0], 'ht_in=1');
  assert.doesNotMatch(auth.hintCookie(), /HttpOnly/);
  assert.match(auth.clearHint(), /^ht_in=; Path=\/; Max-Age=0/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign as edSign, createPrivateKey, createPublicKey } from 'node:crypto';
import { makeApp } from '../src/core.mjs';
import { makeNotice, hashEmail, weekKey } from '../src/notice.mjs';
import { confirmEmail, readyEmail } from '../src/notice-email.mjs';

const NOW = Date.UTC(2026, 11, 14, 9, 0, 0); // a Monday
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const installKey = (seedByte = 3) => {
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, Buffer.alloc(32, seedByte)]), format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(priv).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  return { priv, pub };
};

function setup() {
  let clock = NOW;
  const rows = new Map();
  const counters = new Map();
  const claimed = new Set();
  const sent = [];
  let n = 0;
  const store = {
    async get(pk) { return rows.get(pk); },
    async put(item) { rows.set(item.pk, { ...item }); },
    async del(pk) { rows.delete(pk); },
    async hit(key) { const c = (counters.get(key) || 0) + 1; counters.set(key, c); return c; },
    async claim(key) { if (claimed.has(key)) return false; claimed.add(key); return true; },
  };
  const notice = makeNotice({
    store, sendEmail: async (m) => { sent.push(m); }, isEmail: (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s),
    baseUrl: 'https://feedback.example', now: () => clock, newToken: () => `${String(++n).padStart(16, 'a')}`,
  });
  const app = makeApp({ store, notice, now: () => clock });
  let ts = 0;
  const call = (body, { k = installKey(), name = 'golden' } = {}) => {
    const raw = JSON.stringify(body);
    const t = Math.floor(clock / 1000) + (ts++ % 5); // distinct signatures for identical bodies
    const sig = edSign(null, Buffer.from(`${name}.${k.pub}.${t}.${raw}`), k.priv).toString('hex');
    return app({
      rawPath: '/v1/notice', requestContext: { http: { method: 'POST', sourceIp: '1.2.3.4' } }, body: raw,
      headers: { 'x-ht-app': name, 'x-ht-install': k.pub, 'x-ht-timestamp': String(t), 'x-ht-signature': sig },
    });
  };
  const link = (path, t, method = 'GET') => app({ rawPath: path, requestContext: { http: { method } }, headers: {}, queryStringParameters: { t } });
  const tokenIn = (m) => /t=([0-9a-f]+)/.exec(m.text)[1];
  return { call, link, sent, rows, tokenIn, setClock: (ms) => { clock = ms; } };
}

const status = (res) => JSON.parse(res.body).status;
const EMAIL = 'Pat@Example.com';

test('subscribe sends one confirmation; repeat requests the same day send nothing more', async () => {
  const s = setup();
  const r = await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  assert.equal(r.statusCode, 202);
  assert.equal(status(r), 'pending');
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].subject, /Confirm Golden/);
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' })), 'pending');
  assert.equal(s.sent.length, 1);
});

test('unconfirmed addresses get no notice', async () => {
  const s = setup();
  await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send' })), 'unconfirmed');
  assert.equal(s.sent.length, 1);
});

test('after confirming, a notice goes out once a week with a stop link and no figures', async () => {
  const s = setup();
  await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  const page = await s.link('/v1/notice/confirm', s.tokenIn(s.sent[0]));
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Confirmed/);
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' })), 'confirmed');

  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send' })), 'sent');
  assert.equal(s.sent.length, 2);
  const m = s.sent[1];
  assert.equal(m.to, EMAIL);
  assert.match(m.subject, /weekly recap is ready/);
  assert.doesNotMatch(m.text, /\$|\d{2,}\.\d\d/);
  assert.ok(m.headers.some((h) => h.Name === 'List-Unsubscribe-Post'));
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send' })), 'already');

  s.setClock(NOW + 7 * 86_400_000);
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send' })), 'sent');
  assert.equal(s.sent.length, 3);
});

test('the stop link (GET or one-click POST) removes the address', async () => {
  const s = setup();
  await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  await s.link('/v1/notice/confirm', s.tokenIn(s.sent[0]));
  await s.call({ app: 'golden', email: EMAIL, action: 'send' });
  const stop = s.tokenIn(s.sent[1]);
  const res = await s.link('/v1/notice/stop', stop, 'POST');
  assert.equal(res.statusCode, 200);
  assert.equal(s.rows.has(`sub#golden#${hashEmail(EMAIL)}`), false);
  assert.equal(s.rows.has(`tok#${stop}`), false);
  s.setClock(NOW + 7 * 86_400_000);
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send' })), 'unconfirmed');
  // An unknown token answers the same page, revealing nothing.
  assert.equal((await s.link('/v1/notice/stop', 'ffffffffffffffff')).statusCode, 200);
});

test('the app can stop notices itself', async () => {
  const s = setup();
  await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  await s.link('/v1/notice/confirm', s.tokenIn(s.sent[0]));
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'stop' })), 'stopped');
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send' })), 'unconfirmed');
});

test('an expired or reused confirm link is refused', async () => {
  const s = setup();
  await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  const t = s.tokenIn(s.sent[0]);
  s.setClock(NOW + 8 * 86_400_000);
  assert.equal((await s.link('/v1/notice/confirm', t)).statusCode, 404);
  assert.equal((await s.link('/v1/notice/confirm', 'nothex')).statusCode, 404);
});

test('requests must be signed, for a known app, with a valid address', async () => {
  const s = setup();
  const unsigned = await s.link('/v1/notice', undefined, 'POST');
  assert.equal(unsigned.statusCode, 401);
  assert.equal((await s.call({ app: 'ceevee', email: EMAIL, action: 'subscribe' })).statusCode, 403);
  assert.equal((await s.call({ app: 'golden', email: 'not an email', action: 'subscribe' })).statusCode, 400);
  assert.equal((await s.call({ app: 'golden', email: EMAIL, action: 'shout' })).statusCode, 400);
  assert.equal(s.sent.length, 0);
});

test('an install can subscribe at most 3 addresses a day', async () => {
  const s = setup();
  for (let i = 0; i < 3; i++) assert.equal((await s.call({ app: 'golden', email: `a${i}@example.com`, action: 'subscribe' })).statusCode, 202);
  assert.equal((await s.call({ app: 'golden', email: 'a9@example.com', action: 'subscribe' })).statusCode, 429);
});

test('weekKey is the Monday of the UTC week', () => {
  assert.equal(weekKey(Date.UTC(2026, 11, 14)), '2026-12-14');
  assert.equal(weekKey(Date.UTC(2026, 11, 20, 23)), '2026-12-14');
  assert.equal(weekKey(Date.UTC(2026, 11, 21)), '2026-12-21');
  assert.match(readyEmail('Golden', 'https://x/stop').text, /https:\/\/x\/stop/);
});

test('the app may name its own local week, but only a Monday within a week of now', async () => {
  const s = setup();
  await s.call({ app: 'golden', email: EMAIL, action: 'subscribe' });
  await s.link('/v1/notice/confirm', s.tokenIn(s.sent[0]));
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send', week: '2026-12-14' })), 'sent');
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send', week: '2026-12-14' })), 'already');
  // Far-off or non-Monday weeks fall back to the server's own week, which is already used.
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send', week: '2027-03-01' })), 'already');
  assert.equal(status(await s.call({ app: 'golden', email: EMAIL, action: 'send', week: '2026-12-15' }, { k: installKey(5) })), 'already');
});

test('both emails are branded HTML with a plain-text version carrying the same link, and no tracking', () => {
  const link = 'https://feedback.example/v1/notice/confirm?t=abc123';
  for (const m of [confirmEmail('Golden', link), readyEmail('Golden', link)]) {
    assert.ok(m.html.includes(`href="${link}"`));
    assert.ok(m.text.includes(link));
    assert.match(m.html, /golden-144\.png/);
    assert.match(m.html, /alt="Turtlebox"/);
    // Images are the two shared files on turtlebox.studio, never a per-person address.
    const imgs = [...m.html.matchAll(/<img src="([^"]+)"/g)].map((x) => x[1]);
    assert.equal(imgs.length, 2);
    for (const src of imgs) assert.match(src, /^https:\/\/turtlebox\.studio\/assets\/icons\/[a-z0-9-]+\.png$/);
    assert.doesNotMatch(m.text + m.html, /\$\d/);
  }
});

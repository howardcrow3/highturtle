import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/core.mjs';
import { PROBLEM_LIMITS } from '../src/problem.mjs';

function setup() {
  const counts = new Map();
  const lines = [];
  const store = { async hit(key) { counts.set(key, (counts.get(key) || 0) + 1); return counts.get(key); } };
  return { app: makeApp({ store, now: () => Date.UTC(2026, 11, 31), log: (l) => lines.push(l) }), lines, counts };
}
const post = (body, sourceIp = '1.2.3.4') => ({ rawPath: '/v1/problem', requestContext: { http: { method: 'POST', sourceIp } }, headers: {}, body: JSON.stringify(body) });
const one = (extra = {}) => ({ app: 'timebox', version: '0.1.7', os: 'macos', code: 'connect_google.no_mail_permission', ...extra });

test('a problem is logged with nothing but its four fields', async () => {
  const { app, lines, counts } = setup();
  assert.equal((await app(post(one()))).statusCode, 202);
  assert.deepEqual(lines, [`{"problem":${JSON.stringify(one())}}`]);
  assert.ok(![...counts.keys()].some((k) => k.includes('1.2.3.4')));
});

test('there is nowhere to put a message, an address or an id', async () => {
  const { app, lines } = setup();
  for (const bad of [{ message: 'x' }, { install: 'x' }, { code: 'ann@example.com' }, { code: 'Not a code' }, { code: 'a.b.c.d' }, { code: `a${'b'.repeat(60)}` },
    { version: '0.1.7 of Ann' }, { os: 'macOS 26' }, { app: 'golden' }, { code: 7 }, { code: 'a\n{"problem":1}' }]) {
    assert.equal((await app(post(one(bad)))).statusCode, 400, JSON.stringify(bad));
  }
  assert.deepEqual(lines, []);
});

test('one address cannot flood it', async () => {
  const { app, lines } = setup();
  for (let i = 0; i < PROBLEM_LIMITS.perIpPerHour; i++) await app(post(one()));
  assert.equal((await app(post(one()))).statusCode, 429);
  assert.equal((await app(post(one(), '5.6.7.8'))).statusCode, 202);
  assert.equal(lines.length, PROBLEM_LIMITS.perIpPerHour + 1);
});

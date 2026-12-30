import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/core.mjs';
import { validateUsage, usageCounters, isoWeek } from '../src/usage.mjs';

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);

function setup(opts = {}) {
  const days = new Map();
  const counters = new Map();
  const store = {
    async put() { throw new Error('usage must not store items'); },
    async hit(key) { const c = (counters.get(key) || 0) + 1; counters.set(key, c); return c; },
    async claim() { return true; },
    async addCounters(pk, c) {
      const d = days.get(pk) || {};
      for (const [k, n] of Object.entries(c)) d[k] = (d[k] || 0) + n;
      days.set(pk, d);
    },
  };
  return { app: makeApp({ store, now: () => NOW, ...opts }), days };
}

const post = (body, headers = {}, ip = '1.2.3.4') => ({
  rawPath: '/v1/usage',
  requestContext: { http: { method: 'POST', sourceIp: ip } },
  headers,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const summary = (extra = {}) => ({
  app: 'backer', version: '1.4.0', os: 'windows', os_version: '11', arch: 'x64', license: 'trial', trial_day: 9,
  install_week: '2026-W48',
  features: { 'backer.job.create': { opened: 2, used: 1 }, 'backer.restore.test': { opened: 1, used: 0, abandoned: 1 } },
  used_7d: ['backer.job.create'], used_30d: ['backer.job.create', 'backer.schedule.set'],
  settings: { schedule: 'daily', verify: true },
  errors: { E_DEST_FULL: 1 },
  ...extra,
});

test('a summary is added to that app-day\'s counters and nothing else is stored', async () => {
  const { app, days } = setup();
  const res = await app(post(summary()));
  assert.equal(res.statusCode, 202);
  assert.deepEqual(days.get('backer#2026-12-05'), {
    n: 1, 'v:1.4.0|windows|x64|trial': 1, 'lic:trial': 1, 'osv:windows 11': 1, 'cohort:2026-W48|trial': 1, 'trial_day:9': 1,
    'f:backer.job.create:opened': 2, 'f:backer.job.create:used': 1, 'f:backer.restore.test:opened': 1, 'f:backer.restore.test:abandoned': 1,
    'r7:backer.job.create': 1, 'r30:backer.job.create': 1, 'r30:backer.schedule.set': 1,
    's:schedule=daily': 1, 's:verify=on': 1, 'e:E_DEST_FULL': 1,
  });
});

test('two summaries add up', async () => {
  const { app, days } = setup();
  await app(post(summary()));
  await app(post(summary({ license: 'paid', trial_day: undefined })));
  const d = days.get('backer#2026-12-05');
  assert.equal(d.n, 2);
  assert.equal(d['f:backer.job.create:used'], 2);
  assert.equal(d['lic:paid'], 1);
});

test('identifying or unknown fields are refused', async () => {
  for (const extra of [{ install_id: 'abc' }, { email: 'a@b.co' }, { license_key: 'X' }, { path: 'C:\\Users' }]) {
    assert.equal(validateUsage(summary(extra), NOW).ok, false, JSON.stringify(extra));
  }
});

test('free text cannot hide in ids, settings or error codes', () => {
  const bad = [
    { features: { 'backer.C:\\Users\\bob': { used: 1 } } },
    { features: { 'ceevee.search.run': { used: 1 } } }, // another app's id
    { used_30d: ['backer.job create'] },
    { settings: { dest: 'D:/Photos/Bob' } },
    { settings: { 'Folder Name': 'x' } },
    { errors: { 'could not open file bob.txt': 1 } },
    { version: 'bob@example.com' },
    { os_version: 'Microsoft Windows 11 Home build 22631 user bob' },
    { features: { 'backer.job.create': { used: 1.5 } } },
    { features: { 'backer.job.create': { used: -1 } } },
    { trial_day: 3, license: 'paid' },
    { install_week: '2027-W40' },
  ];
  for (const extra of bad) assert.equal(validateUsage(summary(extra), NOW).ok, false, JSON.stringify(extra));
});

test('a minimal summary is accepted', () => {
  const v = validateUsage({ app: 'golden', version: '0.9.6', os: 'macos', license: 'none' }, NOW);
  assert.equal(v.ok, true);
  assert.deepEqual(usageCounters(v.summary), { n: 1, 'v:0.9.6|macos|-|none': 1, 'lic:none': 1 });
});

test('the per-IP limit applies', async () => {
  const { app } = setup({ usagePerIpPerHour: 2 });
  assert.equal((await app(post(summary()))).statusCode, 202);
  assert.equal((await app(post(summary()))).statusCode, 202);
  assert.equal((await app(post(summary()))).statusCode, 429);
});

test('bad JSON and oversized bodies are refused', async () => {
  const { app } = setup();
  assert.equal((await app(post('{'))).statusCode, 400);
  assert.equal((await app(post('x'.repeat(40 * 1024)))).statusCode, 413);
});

test('isoWeek', () => {
  assert.equal(isoWeek(NOW), '2026-W49');
  assert.equal(isoWeek(Date.UTC(2027, 0, 1)), '2026-W53');
});

test('requested job boards are counted by domain and method only', () => {
  const ok = validateUsage(summary({ app: 'ceevee', features: {}, used_7d: [], used_30d: [], boards: { 'indeed.com': { email_alert: 2, extension: 1 }, 'acme.co.uk': { unsupported: 1 } } }), NOW);
  assert.equal(ok.ok, true);
  const c = usageCounters(ok.summary);
  assert.equal(c['b:indeed.com|email_alert'], 2);
  assert.equal(c['b:indeed.com|extension'], 1);
  assert.equal(c['b:acme.co.uk|unsupported'], 1);
});

test('board keys that are not plain site domains are refused', () => {
  for (const bad of ['https://indeed.com/jobs?q=nurse', 'indeed.com/jobs', 'INDEED.com', '10.0.0.1', 'localhost', 'me@indeed.com', 'indeed.com:8080', 'a b.com', '']) {
    const r = validateUsage(summary({ boards: { [bad]: { direct: 1 } } }), NOW);
    assert.equal(r.ok, false, `${bad} should be refused`);
  }
  assert.equal(validateUsage(summary({ boards: { 'indeed.com': { sneaky: 1 } } }), NOW).ok, false);
  assert.equal(validateUsage(summary({ boards: { 'indeed.com': { direct: -1 } } }), NOW).ok, false);
  assert.equal(validateUsage(summary({ boards: [] }), NOW).ok, false);
});

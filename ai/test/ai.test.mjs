import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  makeApp, creditsFor, MODELS, planFor, bucketFor, nextMonthStart, readGoldenLicence, readCeeveeLicence, LIMITS,
} from '../src/core.mjs';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const raw32 = (pub) => pub.export({ format: 'der', type: 'spki' }).subarray(12);

// App licence signers (stand-ins for the billing service).
const goldenKeys = generateKeyPairSync('ed25519');
const ceeveeKeys = generateKeyPairSync('ed25519');
const signToken = (priv, obj) => {
  const body = Buffer.from(JSON.stringify(obj));
  return `${body.toString('base64url')}.${sign(null, body, priv).toString('base64url')}`;
};
const goldenLicence = (buyer = 'ctm_gold1') => signToken(goldenKeys.privateKey, { product: 'golden', major: 1, issued: '2026-11-20', plaid_until: null, buyer });
const ceeveeLicence = (key = 'CEEV-AAAAA') => signToken(ceeveeKeys.privateKey, { kind: 'license', key, machine: 'm1', issued_at: '2026-11-20T00:00:00Z', major: 1, seats: 2 });

// One install key per test app.
const install = generateKeyPairSync('ed25519');
const installHex = raw32(install.publicKey).toString('hex');

function memDeps(over = {}) {
  const limitRows = new Map();
  const usageRows = new Map();
  const deps = {
    now: () => NOW,
    mode: async () => 'on',
    keys: async () => ({ session: 'test-session-key', origin: 'origin-secret' }),
    licenceKeys: { golden: raw32(goldenKeys.publicKey).toString('base64url'), ceevee: raw32(ceeveeKeys.publicKey).toString('hex') },
    prices: { golden: new Set(['pri_gold_m', 'pri_gold_y']), ceevee: new Set(['pri_cv_m']) },
    subs: { ctm_gold1: [{ status: 'active', price_id: 'pri_core', items: [{ price_id: 'pri_gold_m' }] }] },
    billing: {
      async subscriptions(c) { return deps.subs[c] || []; },
      async ceeveeLicence(k) { return k === 'CEEV-AAAAA' ? { license_key: k, status: 'active', transaction_id: 'txn_1' } : null; },
      async transaction(id) { return id === 'txn_1' ? { transaction_id: id, customer_id: 'ctm_cv1' } : null; },
    },
    limits: {
      async hit(k) { const n = (limitRows.get(k) || 0) + 1; limitRows.set(k, n); return n; },
      async add(k, d) { const n = (limitRows.get(k) || 0) + d; limitRows.set(k, n); return n; },
      async claim(k) { if (limitRows.has(k)) return false; limitRows.set(k, 1); return true; },
    },
    usage: {
      async reserve(k, n, limit) { const u = usageRows.get(k) || 0; if (u + n > limit) return null; usageRows.set(k, u + n); return u + n; },
      async adjust(k, d) { const u = (usageRows.get(k) || 0) + d; usageRows.set(k, u); return Math.max(0, u); },
      async get(k) { return usageRows.get(k) || 0; },
    },
    calls: [],
    bedrock: {
      async converse(req) { deps.calls.push(req); return { text: '{"category":"Dining"}', inputTokens: 800, outputTokens: 90 }; },
      async* stream(req) { deps.calls.push(req); yield { text: 'Restaurants came to ' }; yield { text: '$612' }; yield { inputTokens: 4000, outputTokens: 120 }; },
    },
    log: () => {},
    limitRows,
    usageRows,
    ...over,
  };
  return deps;
}

let tsBump = 0;
function req(method, path, body, { app = 'golden', token, origin = 'origin-secret', priv = install.privateKey, hex = installHex, ts } = {}) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  // Distinct timestamps keep signatures unique between requests in one test.
  const stamp = String(ts ?? Math.floor(NOW / 1000) - (tsBump++ % 200));
  const sig = sign(null, Buffer.from(`${app}.${hex}.${stamp}.${raw}`), priv).toString('hex');
  return {
    rawPath: path,
    requestContext: { http: { method } },
    headers: {
      'x-ht-app': app, 'x-ht-install': hex, 'x-ht-timestamp': stamp, 'x-ht-signature': sig,
      ...(origin ? { 'x-ht-origin': origin } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: raw,
  };
}
const parse = (res) => JSON.parse(res.body);
async function collect(res) { let s = ''; for await (const c of res.stream) s += c; return s.trim().split('\n').map((l) => JSON.parse(l)); }

async function startSession(handle, opts = {}) {
  const licence = opts.app === 'ceevee' ? ceeveeLicence() : goldenLicence(opts.buyer);
  const res = await handle(req('POST', '/v1/session', { licence, appVersion: '1.4.0', platform: 'macos' }, opts));
  return { res, body: parse(res) };
}

test('health needs no auth and reports the mode', async () => {
  const handle = makeApp(memDeps({ mode: async () => 'paid-only' }));
  const res = await handle({ rawPath: '/v1/health', requestContext: { http: { method: 'GET' } }, headers: { 'x-ht-origin': 'origin-secret' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(parse(res), { ok: true, mode: 'paid-only' });
});

test('requests that bypass CloudFront are refused', async () => {
  const handle = makeApp(memDeps());
  const res = await handle({ rawPath: '/v1/health', requestContext: { http: { method: 'GET' } }, headers: {} });
  assert.equal(res.statusCode, 403);
});

test('golden session with a Turtle AI subscription', async () => {
  const handle = makeApp(memDeps());
  const { res, body } = await startSession(handle);
  assert.equal(res.statusCode, 200);
  assert.equal(body.plan, 'turtle-ai');
  assert.deepEqual(body.credits, { used: 0, limit: 1000, resetsAt: '2026-12-01T00:00:00Z' });
  assert.equal(body.expiresAt, '2026-11-28T13:00:00Z');
});

test('ceevee session goes licence key -> transaction -> customer', async () => {
  const deps = memDeps();
  deps.subs.ctm_cv1 = [{ status: 'active', price_id: 'pri_cv_m', items: [{ price_id: 'pri_cv_m' }] }];
  const { body } = await startSession(makeApp(deps), { app: 'ceevee' });
  assert.equal(body.plan, 'turtle-ai-ceevee');
});

test('CeeVee-only plan does not cover Golden; no plan falls to the trial', async () => {
  const deps = memDeps();
  deps.subs.ctm_gold1 = [{ status: 'active', items: [{ price_id: 'pri_cv_m' }] }];
  const { body } = await startSession(makeApp(deps));
  assert.equal(body.plan, 'trial');
  assert.equal(body.credits.limit, 100);
  assert.equal(body.credits.resetsAt, null);
});

test('canceled subscription gives no paid plan; used-up trial is NO_PLAN', async () => {
  const deps = memDeps();
  deps.subs.ctm_gold1 = [{ status: 'canceled', items: [{ price_id: 'pri_gold_m' }] }];
  deps.usageRows.set('ctm_gold1#trial', 100);
  const { res, body } = await startSession(makeApp(deps));
  assert.equal(res.statusCode, 402);
  assert.equal(body.error_code, 'NO_PLAN');
});

test('bad signature, replay, old timestamp and forged licence are refused', async () => {
  const handle = makeApp(memDeps());
  const other = generateKeyPairSync('ed25519');
  let r = await handle(req('POST', '/v1/session', { licence: goldenLicence() }, { priv: other.privateKey }));
  assert.equal(parse(r).error_code, 'SIGNATURE');

  const once = req('POST', '/v1/session', { licence: goldenLicence() });
  assert.equal((await handle(once)).statusCode, 200);
  r = await handle(once);
  assert.equal(r.statusCode, 401);

  r = await handle(req('POST', '/v1/session', { licence: goldenLicence() }, { ts: Math.floor(NOW / 1000) - 600 }));
  assert.equal(r.statusCode, 401);

  const forged = signToken(other.privateKey, { product: 'golden', major: 1, buyer: 'ctm_gold1' });
  r = await handle(req('POST', '/v1/session', { licence: forged }));
  assert.equal(r.statusCode, 403);
  assert.equal(parse(r).error_code, 'LICENCE');

  r = await handle(req('POST', '/v1/session', { licence: goldenLicence() }, { app: 'ceevee' }));
  assert.equal(parse(r).error_code, 'LICENCE', 'a Golden licence is not a CeeVee one');
});

test('task: reserves the worst case, charges actual use, returns credits', async () => {
  const deps = memDeps();
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const res = await handle(req('POST', '/v1/task', { task: 'golden.categorize', prompt: 'Merchant: Blue Bottle, $6.50', schema: { type: 'object' } }, { token: s.token }));
  assert.equal(res.statusCode, 200);
  const b = parse(res);
  assert.equal(b.model, 'nova');
  assert.equal(b.text, '{"category":"Dining"}');
  assert.equal(b.usage.credits, 1);
  assert.equal(b.credits.used, 1);
  assert.match(deps.calls[0].system, /JSON Schema/);
  assert.equal(deps.calls[0].modelId, MODELS.nova.id);
  assert.equal(deps.calls[0].maxTokens, 1500);
  assert.equal(deps.limitRows.get(`busy#${installHex}#${Math.floor(NOW / 300_000)}`), 0, 'concurrency slot released');
});

test('quality best picks Sonnet where the task allows it', async () => {
  const deps = memDeps();
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  await handle(req('POST', '/v1/task', { task: 'golden.explain', prompt: 'why', quality: 'best' }, { token: s.token }));
  assert.equal(deps.calls[0].modelId, MODELS.sonnet.id);
});

test('chat streams deltas then a done line with usage', async () => {
  const deps = memDeps();
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const res = await handle(req('POST', '/v1/chat', { task: 'golden.chat', messages: [{ role: 'user', content: 'Restaurants in October?' }], system: 'Household summary' }, { token: s.token }));
  assert.equal(res.headers['content-type'], 'application/x-ndjson');
  const lines = await collect(res);
  assert.deepEqual(lines.slice(0, 2), [{ type: 'delta', text: 'Restaurants came to ' }, { type: 'delta', text: '$612' }]);
  const done = lines[2];
  assert.equal(done.type, 'done');
  assert.equal(done.usage.credits, creditsFor(MODELS.haiku, 4000, 120));
  assert.equal(done.credits.used, done.usage.credits);
});

test('chat error mid-stream refunds and ends with an error line', async () => {
  const deps = memDeps({
    bedrock: { async* stream() { yield { text: 'Hel' }; throw Object.assign(new Error('x'), { name: 'ThrottlingException' }); } },
  });
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const lines = await collect(await handle(req('POST', '/v1/chat', { task: 'golden.chat', messages: [{ role: 'user', content: 'hi' }] }, { token: s.token })));
  assert.equal(lines.at(-1).type, 'error');
  const used = deps.usageRows.get('ctm_gold1#2026-11');
  assert.ok(used >= 1 && used < creditsFor(MODELS.haiku, 10, 1200) + 1, 'charged for what was sent, not the reservation');
  assert.equal(deps.limitRows.get(`busy#${installHex}#${Math.floor(NOW / 300_000)}`), 0);
});

test('chat: model failing before any text is a plain 502 with a full refund', async () => {
  const deps = memDeps({ bedrock: { stream() { return { [Symbol.asyncIterator]: () => ({ next: async () => { throw Object.assign(new Error('x'), { name: 'AccessDeniedException' }); } }) }; } } });
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const res = await handle(req('POST', '/v1/chat', { task: 'golden.chat', messages: [{ role: 'user', content: 'hi' }] }, { token: s.token }));
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).error_code, 'MODEL');
  assert.equal(deps.usageRows.get('ctm_gold1#2026-11'), 0);
});

test('chat: app disconnecting mid-reply is charged for what was sent, not the worst case', async () => {
  const deps = memDeps({ bedrock: { async* stream() { yield { text: 'Hello there' }; yield { text: ' more' }; yield { inputTokens: 10, outputTokens: 5 }; } } });
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle, {});
  const res = await handle(req('POST', '/v1/chat', { task: 'golden.chat', messages: [{ role: 'user', content: 'hi' }], quality: 'best' }, { token: s.token }));
  const it = res.stream[Symbol.asyncIterator]();
  await it.next();
  await it.return();
  assert.equal(deps.usageRows.get('ctm_gold1#2026-11'), 1);
  assert.equal(deps.limitRows.get(`busy#${installHex}#${Math.floor(NOW / 300_000)}`), 0);
});

test('a usage count left by crashed calls clears in the next window', async () => {
  let t = NOW;
  const deps = memDeps({ now: () => t });
  deps.limitRows.set(`busy#${installHex}#${Math.floor(NOW / 300_000)}`, 3);
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  let res = await handle(req('POST', '/v1/task', { task: 'golden.categorize', prompt: 'p' }, { token: s.token }));
  assert.equal(res.statusCode, 429);
  t = NOW + 300_000;
  res = await handle(req('POST', '/v1/task', { task: 'golden.categorize', prompt: 'p2' }, { token: s.token, ts: Math.floor(t / 1000) }));
  assert.equal(res.statusCode, 200);
});

test('real usage above the reservation is still charged', async () => {
  const deps = memDeps({ bedrock: { async converse() { return { text: '{}', inputTokens: 900_000, outputTokens: 100 }; } } });
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const b = parse(await handle(req('POST', '/v1/task', { task: 'golden.categorize', prompt: 'x' }, { token: s.token })));
  assert.equal(b.usage.credits, creditsFor(MODELS.nova, 900_000, 100));
  assert.equal(b.credits.used, b.usage.credits);
});

test('task with a failing model refunds and returns 502', async () => {
  const deps = memDeps({ bedrock: { async converse() { throw new Error('boom'); } } });
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const res = await handle(req('POST', '/v1/task', { task: 'golden.explain', prompt: 'x' }, { token: s.token }));
  assert.equal(res.statusCode, 502);
  assert.equal(deps.usageRows.get('ctm_gold1#2026-11'), 0);
});

test('credits run out: 402 CREDITS', async () => {
  const deps = memDeps();
  deps.usageRows.set('ctm_gold1#2026-11', 1000);
  const handle = makeApp(deps);
  const { body: s } = await startSession(handle);
  const res = await handle(req('POST', '/v1/task', { task: 'golden.explain', prompt: 'x' }, { token: s.token }));
  assert.equal(res.statusCode, 402);
  assert.equal(parse(res).error_code, 'CREDITS');
});

test('tasks: unknown, other app, and malformed chat are 400', async () => {
  const handle = makeApp(memDeps());
  const { body: s } = await startSession(handle);
  const t = (body) => handle(req('POST', body.messages ? '/v1/chat' : '/v1/task', body, { token: s.token })).then(parse);
  assert.equal((await t({ task: 'golden.nope', prompt: 'x' })).error_code, 'TASK');
  assert.equal((await t({ task: ['golden.explain'], prompt: 'x' })).error_code, 'TASK');
  assert.equal((await t({ task: 'constructor', prompt: 'x' })).error_code, 'TASK');
  assert.equal((await t({ task: 'ceevee.tailor_resume', prompt: 'x' })).error_code, 'TASK');
  assert.equal((await t({ task: 'golden.chat', messages: [{ role: 'assistant', content: 'x' }] })).error_code, 'BAD_REQUEST');
  assert.equal((await t({ task: 'golden.chat', messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }] })).error_code, 'BAD_REQUEST');
});

test('too large prompt is 413', async () => {
  const handle = makeApp(memDeps());
  const { body: s } = await startSession(handle);
  const res = await handle(req('POST', '/v1/task', { task: 'golden.explain', prompt: 'x'.repeat(120_000) }, { token: s.token }));
  assert.equal(res.statusCode, 413);
});

test('token is bound to the install and app', async () => {
  const handle = makeApp(memDeps());
  const { body: s } = await startSession(handle);
  const other = generateKeyPairSync('ed25519');
  const res = await handle(req('GET', '/v1/usage', undefined, { token: s.token, priv: other.privateKey, hex: raw32(other.publicKey).toString('hex') }));
  assert.equal(parse(res).error_code, 'TOKEN');
  const ok = await handle(req('GET', '/v1/usage', undefined, { token: s.token }));
  assert.deepEqual(parse(ok), { plan: 'turtle-ai', credits: { used: 0, limit: 1000, resetsAt: '2026-12-01T00:00:00Z' } });
});

test('rate limit: 10 a minute per install', async () => {
  const handle = makeApp(memDeps());
  const { body: s } = await startSession(handle);
  let last;
  for (let i = 0; i < LIMITS.perInstallPerMinute + 1; i++) {
    last = await handle(req('POST', '/v1/task', { task: 'golden.categorize', prompt: `p${i}` }, { token: s.token }));
  }
  assert.equal(last.statusCode, 429);
  assert.equal(parse(last).error_code, 'RATE');
});

test('mode off and paid-only', async () => {
  let mode = 'off';
  const deps = memDeps({ mode: async () => mode });
  const handle = makeApp(deps);
  assert.equal(parse((await startSession(handle)).res).error_code, 'PAUSED');
  mode = 'paid-only';
  assert.equal((await startSession(handle)).body.plan, 'turtle-ai');
  deps.subs.ctm_gold1 = [];
  assert.equal((await startSession(handle)).res.statusCode, 503, 'trial paused');
});

// CeeVee trial installs (no licence yet): 100 credits per install key, and all trials share a monthly pool.
const trialSession = (handle, opts = {}) => handle(req('POST', '/v1/session', { appVersion: '0.2.16', platform: 'macos' }, { app: 'ceevee', ...opts }));
const ceeveeChat = (handle, token, opts = {}) => handle(req('POST', '/v1/task', { task: 'ceevee.import_resume', prompt: 'x' }, { app: 'ceevee', token, ...opts }));

test('ceevee install with no licence gets a trial of its own', async () => {
  const deps = memDeps();
  const handle = makeApp(deps);
  const res = await trialSession(handle);
  const body = parse(res);
  assert.equal(res.statusCode, 200);
  assert.equal(body.plan, 'trial-install');
  assert.deepEqual(body.credits, { used: 0, limit: 100, resetsAt: null });
  const out = await ceeveeChat(handle, body.token);
  assert.equal(out.statusCode, 200);
  assert.equal(deps.usageRows.get(`ceevee-install#${installHex}#trial`), parse(out).usage.credits);
  assert.equal(deps.usageRows.get('trial-pool#2026-11'), parse(out).usage.credits, 'trial use also counts against the monthly pool');
});

test('golden still needs its licence; ceevee trial is used up per install', async () => {
  const deps = memDeps();
  const handle = makeApp(deps);
  const golden = await handle(req('POST', '/v1/session', { appVersion: '1', platform: 'macos' }, { app: 'golden' }));
  assert.equal(golden.statusCode, 403);
  deps.usageRows.set(`ceevee-install#${installHex}#trial`, 100);
  const res = await trialSession(handle);
  assert.equal(res.statusCode, 402);
  assert.equal(parse(res).error_code, 'NO_PLAN');
});

test('the monthly trial pool caps all trials together and leaves no stray reservation', async () => {
  const deps = memDeps({ trialMonthlyCredits: 10 });
  const handle = makeApp(deps);
  const { token } = parse(await trialSession(handle));
  deps.usageRows.set('trial-pool#2026-11', 9);
  const out = await ceeveeChat(handle, token);
  assert.equal(out.statusCode, 402);
  assert.equal(parse(out).error_code, 'CREDITS');
  assert.equal(deps.usageRows.get(`ceevee-install#${installHex}#trial`) || 0, 0);
  assert.equal(deps.usageRows.get('trial-pool#2026-11'), 9);
  deps.usageRows.set('trial-pool#2026-11', 10);
  assert.equal((await trialSession(handle)).statusCode, 402, 'a full pool refuses new sessions too');
});

test('spend is recorded per day, app and kind, and the pool remembers nothing else', async () => {
  const rows = [];
  const deps = memDeps({ spend: async (r) => { rows.push(r); } });
  const handle = makeApp(deps);
  const { token } = parse(await trialSession(handle));
  const out = await ceeveeChat(handle, token);
  assert.deepEqual(rows, [{ day: '2026-11-28', app: 'ceevee', kind: 'trial', credits: parse(out).usage.credits }]);
  const { body } = await startSession(handle);
  await handle(req('POST', '/v1/task', { task: 'golden.categorize', prompt: 'p' }, { token: body.token }));
  assert.equal(rows[1].kind, 'paid');
  assert.equal(rows[1].app, 'golden');
});

test('paid-only mode pauses install trials', async () => {
  const handle = makeApp(memDeps({ mode: async () => 'paid-only' }));
  assert.equal((await trialSession(handle)).statusCode, 503);
});

test('pure helpers', () => {
  assert.equal(creditsFor(MODELS.haiku, 812, 94), 1);
  assert.equal(creditsFor(MODELS.sonnet, 6000, 2500), 37); // $0.012 + $0.025
  assert.equal(nextMonthStart(Date.parse('2026-12-15T00:00:00Z')), '2027-01-01T00:00:00Z');
  assert.equal(bucketFor('turtle-ai', 'c', NOW).key, 'c#2026-11');
  assert.equal(planFor('golden', [{ status: 'past_due', items: [{ price_id: 'g' }] }], { golden: new Set(['g']), ceevee: new Set() }), 'turtle-ai');
  assert.equal(planFor('golden', [{ status: 'paused', items: [{ price_id: 'g' }] }], { golden: new Set(['g']), ceevee: new Set() }), null);
  // Each app has its own add-on: Golden's does not cover CeeVee, and each has its own credits.
  const both = { golden: new Set(['g']), ceevee: new Set(['c']) };
  assert.equal(planFor('ceevee', [{ status: 'active', items: [{ price_id: 'g' }] }], both), null);
  assert.equal(planFor('ceevee', [{ status: 'active', items: [{ price_id: 'g' }] }, { status: 'active', items: [{ price_id: 'c' }] }], both), 'turtle-ai-ceevee');
  assert.equal(planFor('golden', [{ status: 'active', items: [{ price_id: 'g' }] }, { status: 'active', items: [{ price_id: 'c' }] }], both), 'turtle-ai');
  assert.equal(bucketFor('turtle-ai-ceevee', 'c', NOW).key, 'c#ceevee#2026-11');
  assert.equal(readGoldenLicence('nope', 'x'), null);
  assert.equal(readCeeveeLicence(goldenLicence(), raw32(ceeveeKeys.publicKey).toString('hex')), null);
});

test('small-order install keys are refused (they verify forged signatures)', async () => {
  const { verifyInstall, isWeakInstallKey } = await import('../src/core.mjs');
  const z64 = '0'.repeat(64); const z128 = '0'.repeat(128);
  // This all-zero key and signature pass a plain Ed25519 check for some messages.
  assert.equal(verifyInstall('golden', z64, '1764379000', '{"licence":"x"}', z128), false);
  for (const k of [
    '0000000000000000000000000000000000000000000000000000000000000000', '0000000000000000000000000000000000000000000000000000000000000080',
    '0100000000000000000000000000000000000000000000000000000000000000', '0100000000000000000000000000000000000000000000000000000000000080',
    'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
    'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  ]) assert.equal(isWeakInstallKey(k), true, k);
  assert.equal(isWeakInstallKey(installHex), false);
});

test('Golden Investor gets 2,000 credits on the same monthly row as Golden Pro', () => {
  const prices = { golden: new Set(['g']), goldenInvestor: new Set(['i']), ceevee: new Set(['c']) };
  assert.equal(planFor('golden', [{ status: 'active', items: [{ price_id: 'i' }] }], prices), 'golden-investor');
  assert.equal(planFor('golden', [{ status: 'active', items: [{ price_id: 'g' }] }, { status: 'active', items: [{ price_id: 'i' }] }], prices), 'golden-investor');
  assert.equal(planFor('ceevee', [{ status: 'active', items: [{ price_id: 'i' }] }], prices), null);
  assert.equal(planFor('golden', [{ status: 'active', items: [{ price_id: 'g' }] }], { golden: new Set(['g']), ceevee: new Set() }), 'turtle-ai');
  const b = bucketFor('golden-investor', 'c', NOW);
  assert.equal(b.key, bucketFor('turtle-ai', 'c', NOW).key);
  assert.equal(b.limit, 2000);
  assert.equal(bucketFor('turtle-ai', 'c', NOW).limit, 1000);
});

// ---------- company news ----------

const NEWS_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const newsBody = { request_id: NEWS_ID, name: ' Orbit Labs ', website: 'https://orbitlabs.com/careers?ref=dana', months: 12 };
const newsAnswer = {
  status: 'ready', as_of: '2026-11-28T12:00:00Z', secret: 'x', company: { name: 'Orbit Labs', website: 'https://orbitlabs.com/', press_page: 'javascript:alert(1)' },
  stories: [
    { headline: 'New office', summary: 'They opened one.', date: '2026-11-04', kind: 'odd', sources: [{ title: 'T', outlet: 'Post', url: 'https://post.test/a', date: '2026-11-04', from: 'search', raw: 1 }] },
    { headline: 'No link', summary: 'x', date: '2026-11-04', kind: 'growth', sources: [{ title: 'T', url: 'javascript:alert(1)' }] },
  ],
  note: '',
};
const askNews = (handle, body = newsBody, opts = {}) => handle(req('POST', '/v1/company-news', body, { app: 'ceevee', ...opts }));

test('company news passes on only the company, and only known fields come back', async () => {
  const sent = [];
  const logs = [];
  const handle = makeApp(memDeps({ news: async (app, body) => { sent.push([app, body]); return { status: 200, body: newsAnswer }; }, log: (o) => logs.push(o) }));
  const res = await askNews(handle);
  assert.equal(res.statusCode, 200);
  const [app, body] = sent[0];
  assert.equal(app, 'ceevee');
  assert.deepEqual({ ...body, request_id: 0 }, { request_id: 0, name: 'Orbit Labs', website: 'https://orbitlabs.com/', months: 12 });
  assert.notEqual(body.request_id, NEWS_ID);
  const out = parse(res);
  assert.equal(out.secret, undefined);
  assert.equal(out.company.press_page, '');
  assert.equal(out.stories.length, 1);
  assert.equal(out.stories[0].kind, 'other');
  assert.equal(out.stories[0].sources[0].raw, undefined);
  assert.ok(logs.length && !JSON.stringify(logs).includes('Orbit'));
});

test('company news refuses anything about the person, bad addresses and other apps', async () => {
  let called = 0;
  const handle = makeApp(memDeps({ news: async () => { called += 1; return { status: 200, body: newsAnswer }; } }));
  for (const extra of [{ email: 'a@b.c' }, { job_title: 'Analyst' }, { name: '' }, { name: 'x'.repeat(121) }, { request_id: 'abc' }, { website: 'file:///etc/passwd' }, { website: 'https://a:b@c.test/' }, { months: 13 }, { max_stories: 1.5 }]) {
    const res = await askNews(handle, { ...newsBody, ...extra });
    assert.equal(res.statusCode, 400, JSON.stringify(extra));
  }
  assert.equal((await askNews(handle, newsBody, { app: 'golden' })).statusCode, 403);
  const other = generateKeyPairSync('ed25519');
  assert.equal((await askNews(handle, newsBody, { priv: other.privateKey })).statusCode, 401);
  assert.equal(called, 0);
});

test('asking again for the same lookup is free; an eleventh new one in a day is refused', async () => {
  let called = 0;
  const handle = makeApp(memDeps({ news: async () => { called += 1; return { status: 202, body: { retry_after: 900 } }; } }));
  const id = (n) => ({ ...newsBody, request_id: `0f8fad5b-d9cb-469f-a165-7086772895${10 + n}` });
  for (let i = 0; i < 3; i += 1) assert.deepEqual(parse(await askNews(handle, id(0))), { status: 'working', retry_after: 30 });
  for (let n = 1; n < 10; n += 1) assert.equal((await askNews(handle, id(n))).statusCode, 202);
  for (let i = 0; i < 2; i += 1) assert.equal(parse(await askNews(handle, id(10))).error_code, 'NEWS_LIMIT');
  assert.equal((await askNews(handle, id(9))).statusCode, 202);
  assert.equal(called, 13);
});

test('company news stops at the daily total, and two installs never share a lookup', async () => {
  const ids = [];
  const deps = memDeps({ news: async (_, body) => { ids.push(body.request_id); return { status: 202, body: {} }; } });
  const handle = makeApp(deps);
  const other = generateKeyPairSync('ed25519');
  const them = { priv: other.privateKey, hex: raw32(other.publicKey).toString('hex') };
  await askNews(handle);
  await askNews(handle, newsBody, them);
  assert.notEqual(ids[0], ids[1]);
  deps.limitRows.set('news-all#2026-11-28', LIMITS.newsPerDay);
  assert.equal(parse(await askNews(handle, { ...newsBody, request_id: NEWS_ID.replace('0f', '1f') })).error_code, 'NEWS_LIMIT');
});

test('company news that is off, paused, used up or broken says so', async () => {
  const code = async (over) => { const r = await askNews(makeApp(memDeps(over))); return [r.statusCode, parse(r).error_code]; };
  assert.deepEqual(await code({}), [503, 'NEWS_OFF']);
  assert.deepEqual(await code({ news: async () => null }), [503, 'NEWS_OFF']);
  assert.deepEqual(await code({ mode: async () => 'off' }), [503, 'PAUSED']);
  assert.deepEqual(await code({ news: async () => ({ status: 429, body: {} }) }), [429, 'NEWS_LIMIT']);
  assert.deepEqual(await code({ news: async () => ({ status: 401, body: {} }) }), [502, 'NEWS']);
  assert.deepEqual(await code({ news: async () => { throw new Error('timeout'); } }), [502, 'NEWS']);
});

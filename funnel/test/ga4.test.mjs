import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { toSiteRows, appOfSession, ga4SiteRows } from '../src/ga4.mjs';

const slugs = ['backer', 'ceevee', 'golden'];
const row = (date, host, landing, channel, n) => ({ dimensionValues: [date, host, landing, channel].map((value) => ({ value })), metricValues: [{ value: String(n) }] });

test('sessions map to apps by host and landing page; paid channels count as ad clicks', () => {
  assert.equal(appOfSession('backer.live', '/', slugs), 'backer');
  assert.equal(appOfSession('www.ceevee.jobs', '/', slugs), 'ceevee');
  assert.equal(appOfSession('turtlebox.studio', '/golden/?x=1', slugs), 'golden');
  assert.equal(appOfSession('turtlebox.studio', '/checkout/', slugs), 'other');
  const rows = toSiteRows({ rows: [
    row('20261204', 'turtlebox.studio', '/backer/', 'Paid Search', 3),
    row('20261204', 'backer.live', '/', 'Organic Search', 5),
    row('20261204', 'turtlebox.studio', '/', 'Direct', 2),
  ] }, slugs);
  assert.deepEqual(rows.find((r) => r.app === 'backer'), { app: 'backer', date: '2026-12-04', sessions: 8, adClicks: 3 });
  assert.deepEqual(rows.find((r) => r.app === 'other'), { app: 'other', date: '2026-12-04', sessions: 2, adClicks: 0 });
});

test('signs a service-account JWT and asks GA4 for the date range', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { client_email: 'reader@x.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('oauth2')) {
      const jwt = new URLSearchParams(opts.body.toString()).get('assertion').split('.');
      assert.ok(createVerify('RSA-SHA256').update(`${jwt[0]}.${jwt[1]}`).verify(publicKey, Buffer.from(jwt[2], 'base64url')));
      return { ok: true, json: async () => ({ access_token: 'tok' }) };
    }
    return { ok: true, json: async () => ({ rows: [row('20261205', 'backer.live', '/', 'Direct', 4)] }) };
  };
  const rows = await ga4SiteRows({ property_id: '123', service_account: sa }, ['2026-11-06', '2026-12-05'], slugs, fetchImpl);
  assert.deepEqual(rows, [{ app: 'backer', date: '2026-12-05', sessions: 4, adClicks: 0 }]);
  assert.match(calls[1].url, /properties\/123:runReport$/);
  assert.equal(JSON.parse(calls[1].opts.body).dateRanges[0].startDate, '2026-11-06');
});

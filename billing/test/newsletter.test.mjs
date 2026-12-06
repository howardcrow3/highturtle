import test from 'node:test';
import assert from 'node:assert/strict';
import { joinSig, newsUrl, newsFooter, appOf, makeCheckoutConsent, JOIN_BASE } from '../src/newsletter.mjs';
import { backerEmail } from '../src/backer-email.mjs';
import { ceeveeEmail } from '../src/ceevee-email.mjs';
import { goldenEmail } from '../src/golden-email.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;');

test('signature matches the subscribe function (python: hmac sha256 of "join:"+email, first 32 hex)', () => {
  // python3 -c "import hmac,hashlib;print(hmac.new(b'k',b'join:a@b.co',hashlib.sha256).hexdigest()[:32])"
  assert.equal(joinSig('k', 'a@b.co'), '4a2cb8de34237c52c5873fe570245992');
});

test('newsUrl is empty without a secret, and lower-cases the address', () => {
  assert.equal(newsUrl('', 'a@b.co', 'backer'), '');
  const u = new URL(newsUrl('k', ' A@B.co ', 'backer'));
  assert.equal(u.origin + u.pathname, JOIN_BASE);
  assert.equal(u.searchParams.get('e'), 'a@b.co');
  assert.equal(u.searchParams.get('s'), joinSig('k', 'a@b.co'));
  assert.equal(u.searchParams.get('a'), 'backer');
});

test('license emails carry the opt-in link only when given one', () => {
  const url = newsUrl('k', 'a@b.co', 'x');
  for (const make of [
    (n) => backerEmail({ keys: ['KEY'], email: 'a@b.co', site: 'https://turtlebox.studio', order: 'o1', newsUrl: n }),
    (n) => ceeveeEmail({ keys: ['KEY'], site: 'https://turtlebox.studio', order: 'o1', newsUrl: n }),
    (n) => goldenEmail({ token: 'T', site: 'https://turtlebox.studio', core: 1, order: 'o1', newsUrl: n }),
  ]) {
    const without = make('');
    assert.ok(!without.text.includes('product news') && !without.html.includes('product news'));
    const withIt = make(url);
    assert.ok(withIt.text.includes(url));
    assert.ok(withIt.html.includes('Send me product news'));
    assert.ok(withIt.html.includes(esc(url)));
  }
  assert.deepEqual(newsFooter('', esc, '#000'), { text: [], html: '' });
});

test('appOf maps price ids to the app', () => {
  const cfg = { backerPriceIds: ['pb'], ceeveePriceIds: ['pc'], goldenPriceId: 'pg', goldenPlaidPriceId: 'pp' };
  assert.equal(appOf({ items: [{ price: { id: 'pb' } }] }, cfg), 'backer');
  assert.equal(appOf({ items: [{ price: { id: 'pc' } }] }, cfg), 'ceevee');
  assert.equal(appOf({ items: [{ price: { id: 'pp' } }] }, cfg), 'golden');
  assert.equal(appOf({ items: [{ price: { id: 'zz' } }] }, cfg), '');
});

function setup({ consent, secret = 'k', fail = false }) {
  const calls = [];
  const logs = [];
  const paddle = { customers: { get: async () => { if (fail) throw new Error('down'); return { email: 'Buyer@Ex.com', marketingConsent: consent }; } } };
  const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body), headers: init.headers }); return { status: 200, json: async () => ({ ok: true, result: 'added' }) }; };
  const hook = makeCheckoutConsent({ cfg: { newsletterSecret: secret, backerPriceIds: ['pb'] }, paddle, log: (x) => logs.push(x), fetchImpl });
  return { hook, calls, logs };
}
const txn = { id: 'txn_1', customerId: 'ctm_1', items: [{ price: { id: 'pb' } }] };

test('checkout consent ticked: reported to the subscribe function, signed', async () => {
  const { hook, calls } = setup({ consent: true });
  await hook(txn);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, JOIN_BASE);
  assert.deepEqual(calls[0].body, { email: 'buyer@ex.com', sig: joinSig('k', 'buyer@ex.com'), app: 'backer' });
  assert.equal(calls[0].headers.accept, 'application/json');
});

test('no consent, no secret or a Paddle error: nothing sent and nothing thrown', async () => {
  for (const opts of [{ consent: false }, { consent: true, secret: '' }, { consent: true, fail: true }]) {
    const { hook, calls } = setup(opts);
    await hook(txn);
    assert.equal(calls.length, 0);
  }
});

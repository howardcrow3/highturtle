import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicRow, statusUpdate, ID_RE } from '../src/support.mjs';

test('the browser only gets known fields, never the stored object key', () => {
  const r = publicRow({ pk: 'mail', sk: 'x', id: 'x', subject: 'Hi', s3Key: 'in/secret', text: 't', expiresAt: 1 });
  assert.deepEqual(r, { id: 'x', subject: 'Hi', text: 't' });
});

test('status changes need a real message id and a known status', () => {
  const id = '2026-12-14T07:00:00.000Z#0123456789ab';
  assert.ok(ID_RE.test(id));
  assert.equal(statusUpdate('nope', 'handled', 'a@b.co'), null);
  assert.equal(statusUpdate(id, 'deleted', 'a@b.co'), null);
  const u = statusUpdate(id, 'handled', 'a@b.co', new Date('2026-12-14T08:00:00Z'));
  assert.deepEqual(u.Key, { pk: 'mail', sk: id });
  assert.equal(u.ExpressionAttributeValues[':by'], 'a@b.co');
  assert.match(u.UpdateExpression, /REMOVE expiresAt/);
  assert.equal(u.ConditionExpression, 'attribute_exists(pk)');
  assert.doesNotMatch(statusUpdate(id, 'spam', 'a@b.co').UpdateExpression, /REMOVE/);
  assert.match(statusUpdate(id, 'new', 'a@b.co').UpdateExpression, /REMOVE handledBy/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newsletterRows, PENDING_TTL } from '../src/newsletter.mjs';

test('newsletter rows: contacts, pending, expired, waiting, dedupe', () => {
  const now = 1_800_000_000;
  const rows = newsletterRows([
    { EmailAddress: 'A@x.com', UnsubscribeAll: false, LastUpdatedTimestamp: new Date('2026-12-01T00:00:00Z'), AttributesData: '{"source":"website","confirmedAt":"2026-11-30T10:00:00Z"}' },
    { EmailAddress: 'b@x.com', UnsubscribeAll: true, LastUpdatedTimestamp: new Date('2026-12-02T00:00:00Z'), AttributesData: '{"source":"turtlebox:backer","joinedAt":"2026-11-20T10:00:00Z"}' },
  ], [
    { pk: 'p#1', email: 'a@x.com', ttl: now + 100 },            // already subscribed: dropped
    { pk: 'p#2', email: 'c@x.com', ttl: now + 100 },
    { pk: 'p#3', email: 'c@x.com', ttl: now + 50 },             // older duplicate: dropped
    { pk: 'p#4', email: 'd@x.com', ttl: now - 10 },
    { pk: 'w#5', email: 'e@x.com', ttl: now + 999, queuedAt: now - 3600 },
    { pk: 'i#6', ttl: now },                                     // rate-limit slot: ignored
  ], now);
  const by = Object.fromEntries(rows.map((r) => [r.email, r]));
  assert.equal(rows.length, 5);
  assert.equal(by['a@x.com'].status, 'subscribed');
  assert.equal(by['a@x.com'].date, '2026-11-30T10:00:00Z');
  assert.equal(by['b@x.com'].status, 'unsubscribed');
  assert.equal(by['b@x.com'].source, 'download (backer)');
  assert.equal(by['c@x.com'].status, 'pending');
  assert.equal(by['c@x.com'].date, new Date((now + 100 - PENDING_TTL) * 1000).toISOString());
  assert.equal(by['d@x.com'].status, 'expired');
  assert.equal(by['e@x.com'].status, 'waiting');
});

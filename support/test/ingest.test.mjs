import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildItem } from '../src/ingest.mjs';

const msg = (extra = '') => `From: Pat <pat@example.com>\nTo: support@in.turtlebox.studio\nSubject: Hi\nMessage-ID: <m1@x>\n${extra}\nBody here`;
const opts = { receivedAt: '2026-12-14T07:00:00Z', s3Key: 'in/abc' };

test('a normal message becomes a new item with a stable id (a retry writes the same item)', () => {
  const a = buildItem(msg(), opts); const b = buildItem(msg(), opts);
  assert.equal(a.item.status, 'new');
  assert.equal(a.item.id, b.item.id);
  assert.match(a.item.id, /^2026-12-14T07:00:00\.000Z#[0-9a-f]{12}$/);
  assert.equal(a.item.expiresAt, undefined);
  assert.equal(a.item.text, 'Body here');
});

test('SES virus FAIL is dropped; spam FAIL is kept as spam and expires; bounces count as spam', () => {
  assert.deepEqual(buildItem(msg('X-SES-Virus-Verdict: FAIL\n'), opts), { drop: 'virus' });
  const s = buildItem(msg('X-SES-Spam-Verdict: FAIL\n'), opts);
  assert.equal(s.item.status, 'spam');
  assert.ok(s.item.expiresAt > 1_700_000_000);
  const bounce = buildItem('From: MAILER-DAEMON@amazonses.com\nTo: support@in.turtlebox.studio\nSubject: Undelivered\n\nx', opts);
  assert.equal(bounce.item.status, 'spam');
});

test('mail addressed to the group (not to the inbox address) is kept: the To header is not checked', () => {
  const m = buildItem('From: "Pat via Turtlebox" <turtlebox@googlegroups.com>\nX-Google-Group-Id: 1\nTo: turtlebox@googlegroups.com\nSubject: Hi\n\nBody', opts);
  assert.equal(m.item.status, 'new');
});

test('mail the Google group forwards is not spam-flagged even when SES scores it down; the virus check still applies', () => {
  const g = (v) => `From: "Pat via Turtlebox" <turtlebox@googlegroups.com>\nX-Original-Sender: pat@example.com\nX-Google-Group-Id: 123\nList-Id: <turtlebox.googlegroups.com>\nAuto-Submitted: auto-generated\nTo: support@in.turtlebox.studio\nSubject: Hi\n${v}\nBody`;
  assert.equal(buildItem(g('X-SES-Spam-Verdict: FAIL\n'), opts).item.status, 'new');
  assert.deepEqual(buildItem(g('X-SES-Virus-Verdict: FAIL\n'), opts), { drop: 'virus' });
});

test('the group page comes from List-Archive, and only a Google Groups address counts', () => {
  const g = (arch) => `From: "Pat via Turtlebox" <turtlebox@googlegroups.com>\nX-Google-Group-Id: 1\nList-Archive: ${arch}\nTo: support@in.turtlebox.studio\nSubject: Hi\n\nBody`;
  assert.equal(buildItem(g('<https://groups.google.com/group/turtlebox>'), opts).item.groupSlug, 'turtlebox');
  assert.equal(buildItem(g('<https://groups.google.com/g/turtlebox>'), opts).item.groupSlug, 'turtlebox');
  assert.equal(buildItem(g('<https://evil.example/group/turtlebox>'), opts).item.groupSlug, undefined);
  assert.equal(buildItem(g('<https://groups.google.com.evil.example/g/x>'), opts).item.groupSlug, undefined);
});

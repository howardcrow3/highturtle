import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMail, decodeWords, htmlToText } from '../src/mime.mjs';

// The Lambda reads messages as binary (latin1); tests do the same.
const bin = (s) => Buffer.from(s, 'utf8').toString('latin1');

test('a plain message from a Google Group: the reply address is the person, not the group', () => {
  const m = parseMail(bin([
    'From: "Dana Lee via Turtlebox" <turtlebox@googlegroups.com>',
    'X-Original-Sender: Dana@Example.com',
    'Reply-To: turtlebox@googlegroups.com',
    'To: turtlebox@googlegroups.com',
    'X-Original-To: support@in.turtlebox.studio',
    'Subject: CeeVee will not start',
    'Message-ID: <abc123@mail.gmail.com>',
    'Content-Type: text/plain; charset=UTF-8',
    '', 'Hello,', 'it crashes on launch.', ''].join('\r\n')));
  assert.equal(m.fromEmail, 'dana@example.com');
  assert.equal(m.replyTo, 'dana@example.com');
  assert.equal(m.fromName, 'Dana Lee');
  assert.equal(m.subject, 'CeeVee will not start');
  assert.equal(m.messageId, 'abc123@mail.gmail.com');
  assert.equal(m.toList, 'support@in.turtlebox.studio');
  assert.equal(m.text, 'Hello,\nit crashes on launch.');
});

test('multipart/alternative prefers plain text; html-only is reduced to text with no tags or scripts', () => {
  const alt = parseMail(bin([
    'From: a@b.co', 'Subject: x', 'Content-Type: multipart/alternative; boundary="B1"', '',
    '--B1', 'Content-Type: text/plain', '', 'plain version', '--B1', 'Content-Type: text/html', '', '<b>html version</b>', '--B1--', ''].join('\n')));
  assert.equal(alt.text, 'plain version');
  const only = parseMail(bin([
    'From: a@b.co', 'Subject: x', 'Content-Type: text/html', '',
    '<style>p{}</style><p>Hi <a href="http://evil.example">click</a></p><script>alert(1)</script><div>Bye &amp; thanks</div>'].join('\n')));
  assert.equal(only.text, 'Hi click\nBye & thanks');
});

test('attachments are listed by name and size and never read as text', () => {
  const m = parseMail(bin([
    'From: a@b.co', 'Subject: log', 'Content-Type: multipart/mixed; boundary=XX', '',
    '--XX', 'Content-Type: text/plain', '', 'see attached', '--XX',
    'Content-Type: application/pdf; name="crash.pdf"', 'Content-Disposition: attachment; filename="crash.pdf"', 'Content-Transfer-Encoding: base64', '',
    'JVBERi0xLjQKJcOkw7zDtsOf', '--XX--', ''].join('\n')));
  assert.equal(m.text, 'see attached');
  assert.deepEqual(m.attachments.map((a) => [a.name, a.type]), [['crash.pdf', 'application/pdf']]);
  assert.ok(m.attachments[0].size > 10);
});

test('encoded words, base64 and quoted-printable bodies decode with their charset', () => {
  assert.equal(decodeWords('=?UTF-8?B?SGVsbG8g8J+Qog==?='), 'Hello 🐢');
  assert.equal(decodeWords('=?utf-8?Q?Caf=C3=A9_menu?='), 'Café menu');
  const qp = parseMail(bin(['From: a@b.co', 'Subject: s', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'caf=C3=A9 and a long=', ' line'].join('\n')));
  assert.equal(qp.text, 'café and a long line');
  const b64 = parseMail(bin(['From: a@b.co', 'Subject: s', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from('héllo').toString('base64')].join('\n')));
  assert.equal(b64.text, 'héllo');
  const raw8 = parseMail(bin(['From: a@b.co', 'Subject: s', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', 'héllo 🐢'].join('\n')));
  assert.equal(raw8.text, 'héllo 🐢');
});

test('hostile input: huge text is cut, control characters removed, depth and part counts capped', () => {
  const big = parseMail(bin(['From: a@b.co', 'Subject: s', '', 'x'.repeat(50000)].join('\n')));
  assert.equal(big.text.length, 20000);
  assert.equal(big.truncated, true);
  const ctl = parseMail(bin(['From: a@b.co', 'Subject: a\u0007b', '', 'one\u0000two\u001bthree'].join('\n')));
  assert.equal(ctl.text, 'onetwothree');
  assert.equal(ctl.subject, 'a b');
  let nested = 'deep';
  for (let i = 0; i < 20; i++) nested = `--b${i}\nContent-Type: multipart/mixed; boundary=b${i + 1}\n\n${nested}\n--b${i}--`;
  assert.doesNotThrow(() => parseMail(bin('From: a@b.co\nSubject: s\nContent-Type: multipart/mixed; boundary=b0\n\n' + nested)));
  assert.equal(parseMail(bin('')).subject, '(no subject)');
});

test('htmlToText drops tags', () => assert.equal(htmlToText('<p>a</p><p>b<br>c</p>'), 'a\nb\nc'));

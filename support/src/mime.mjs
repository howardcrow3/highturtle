// A small, defensive email reader. It only ever produces PLAIN TEXT and a list of attachment names: HTML is turned
// into text with every tag dropped and nothing is ever rendered, fetched, opened or run. No dependencies.

const MAX_PARTS = 40;
const MAX_DEPTH = 6;

export function splitMessage(raw) {
  const s = String(raw).replace(/\r\n/g, '\n');
  const i = s.indexOf('\n\n');
  return i < 0 ? { head: s, body: '' } : { head: s.slice(0, i), body: s.slice(i + 2) };
}

// Header names are lower-cased; a repeated header keeps its first value (the one nearest the top was added last).
export function parseHeaders(head) {
  const out = {};
  for (const line of head.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const m = /^([!-9;-~]+):\s*(.*)$/.exec(line);
    if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

const param = (value, name) => {
  const m = new RegExp(`(?:^|;)\\s*${name}\\*?=\\s*(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(value || '');
  return m ? (m[1] ?? m[2]) : '';
};

function charsetDecode(buf, charset) {
  try { return new TextDecoder((charset || 'utf-8').toLowerCase()).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

// RFC 2047 words in subjects and names: =?utf-8?B?...?= and =?utf-8?Q?...?=
export function decodeWords(v) {
  return String(v || '').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, enc, text) => {
    const bytes = enc.toLowerCase() === 'b'
      ? Buffer.from(text, 'base64')
      : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (__, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    return charsetDecode(bytes, cs);
  }).replace(/\?=\s+=\?/g, '');
}

function decodeBody(body, encoding, charset) {
  const enc = (encoding || '').toLowerCase();
  let buf;
  if (enc === 'base64') buf = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  else if (enc === 'quoted-printable') {
    const s = body.replace(/=\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    buf = Buffer.from(s, 'latin1');
  } else buf = Buffer.from(body, 'latin1'); // the message is read as binary (latin1), so 8-bit text keeps its bytes
  return charsetDecode(buf, charset);
}

export function htmlToText(h) {
  return h.replace(/<(script|style|head)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}

// Walks the MIME tree. Returns { text, html, attachments: [{name, type, size}] }.
export function walk(head, body, acc = { text: '', html: '', attachments: [] }, state = { parts: 0 }, depth = 0) {
  const h = parseHeaders(head);
  const type = (h['content-type'] || 'text/plain').split(';')[0].trim().toLowerCase();
  if (++state.parts > MAX_PARTS || depth > MAX_DEPTH) return acc;
  const disp = h['content-disposition'] || '';
  if (type.startsWith('multipart/')) {
    const b = param(h['content-type'], 'boundary');
    if (!b) return acc;
    const parts = ('\n' + body).split('\n--' + b);
    for (const p of parts.slice(1)) {
      if (p.startsWith('--')) break;
      const { head: ph, body: pb } = splitMessage(p.replace(/^[ \t]*\n/, ''));
      walk(ph, pb, acc, state, depth + 1);
    }
    return acc;
  }
  const name = decodeWords(param(disp, 'filename') || param(h['content-type'], 'name'));
  const isAttachment = /^attachment/i.test(disp) || !!name || !/^text\/(plain|html)$/.test(type);
  if (isAttachment) {
    const size = (h['content-transfer-encoding'] || '').toLowerCase() === 'base64' ? Math.floor(body.replace(/\s+/g, '').length * 0.75) : body.length;
    if (type !== 'message/delivery-status') acc.attachments.push({ name: name || '(unnamed)', type, size });
    return acc;
  }
  const text = decodeBody(body, h['content-transfer-encoding'], param(h['content-type'], 'charset'));
  if (type === 'text/html') acc.html += (acc.html ? '\n' : '') + text; else acc.text += (acc.text ? '\n' : '') + text;
  return acc;
}

const addr = (v) => {
  const s = decodeWords(v || '');
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s) || /([^\s<>",;]+@[^\s<>",;]+)/.exec(s);
  const email = (m ? m[1] : '').toLowerCase();
  const name = s.replace(/<[^>]*>/, '').replace(/["']/g, '').trim();
  return { email, name: name && name.toLowerCase() !== email ? name.slice(0, 120) : '' };
};

// raw: the whole message as a string. Returns the fields we keep. The reply address is where the PERSON is, not the
// group: Google Groups put the original sender in X-Original-Sender and rewrite From to "Name via group".
export function parseMail(raw, { maxText = 20000 } = {}) {
  const { head, body } = splitMessage(raw);
  const h = parseHeaders(head);
  const acc = walk(head, body);
  let text = acc.text.trim() || (acc.html ? htmlToText(acc.html) : '');
  // Controls other than newline and tab never reach the dashboard.
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  const truncated = text.length > maxText;
  const from = addr(h['from']);
  const original = addr(h['x-original-sender']);
  const replyTo = addr(h['reply-to']);
  const reply = original.email || (replyTo.email && !/googlegroups\.com$/.test(replyTo.email) ? replyTo.email : '') || from.email;
  const spam = (h['x-ses-spam-verdict'] || '').toUpperCase();
  const virus = (h['x-ses-virus-verdict'] || '').toUpperCase();
  return {
    messageId: (h['message-id'] || '').replace(/[<>\s]/g, '').slice(0, 300),
    date: h['date'] || '',
    subject: decodeWords(h['subject'] || '(no subject)').replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 300),
    fromName: from.name.replace(/\s+via\s+.*$/i, ''),
    fromEmail: original.email || from.email,
    replyTo: reply,
    toList: addr(h['x-original-to'] || h['to']).email,
    text: truncated ? text.slice(0, maxText) : text,
    truncated,
    attachments: acc.attachments.slice(0, 20),
    spamVerdict: spam,
    virusVerdict: virus,
    // Mail the group forwards (and Google's own group notices) carries Google Groups headers. SES's spam verdict often fails
    // on such mail because the group re-sends it, and Google already filters the group, so only the virus scan applies.
    // The group's own page, from List-Archive (a Google Groups address only). Google puts no per-thread id in the headers,
    // so the dashboard links to the group and a search for the subject.
    groupSlug: (/^<?https:\/\/groups\.google\.com\/(?:g|group)\/([A-Za-z0-9._-]{1,60})\/?>?/.exec(h['list-archive'] || '') || [])[1] || '',
    viaGroup: !!h['x-google-group-id'] || /googlegroups\.com/i.test(h['list-id'] || '') || /googlegroups\.com/i.test(h['x-original-sender'] ? '' : (h['sender'] || '')) || /@googlegroups\.com$/.test(from.email),
    isBounce: /^(mailer-daemon|postmaster)@/.test(from.email) || /^auto-(generated|replied)/i.test(h['auto-submitted'] || ''),
  };
}

// Newsletter signups for the dashboard's Newsletter tab.
// Sources: the SES contact list (confirmed subscribers, people who unsubscribed, and download-email
// contacts from turtlebox.studio) and the subscribe flow's DynamoDB table (signups not confirmed yet).
// Addresses are only returned to signed-in dashboard users; nothing here is logged.

export const PENDING_TTL = 48 * 3600; // lambda/handler.py PENDING_TTL

const iso = (s) => (s ? new Date(Number(s) * 1000).toISOString() : undefined);
const parseAttrs = (a) => { try { return a ? JSON.parse(a) : {}; } catch { return {}; } };

// contacts: [{ EmailAddress, UnsubscribeAll, LastUpdatedTimestamp, AttributesData? }]
// pending: raw DynamoDB items from highturtle-pending with pk "p#<token>" (awaiting confirmation)
//          or "w#<hash>" (waiting list kept while SES could only send to verified addresses).
export function newsletterRows(contacts, pending, nowSec = Math.floor(Date.now() / 1000)) {
  const rows = [];
  const listed = new Set();
  for (const c of contacts) {
    const email = String(c.EmailAddress || '').toLowerCase();
    if (!email) continue;
    listed.add(email);
    const a = parseAttrs(c.AttributesData);
    const src = String(a.source || '');
    rows.push({
      email,
      status: c.UnsubscribeAll ? 'unsubscribed' : 'subscribed',
      source: src.startsWith('turtlebox:') ? `download (${src.slice(10)})` : src || 'website',
      date: a.confirmedAt || a.joinedAt || (c.LastUpdatedTimestamp ? new Date(c.LastUpdatedTimestamp).toISOString() : undefined),
      updated: c.LastUpdatedTimestamp ? new Date(c.LastUpdatedTimestamp).toISOString() : undefined,
    });
  }
  const seen = new Set();
  for (const it of pending) {
    const pk = String(it.pk || '');
    const email = String(it.email || '').toLowerCase();
    if (!email || listed.has(email)) continue;
    const ttl = Number(it.ttl) || 0;
    let row;
    if (pk.startsWith('p#')) {
      row = { email, status: ttl && ttl < nowSec ? 'expired' : 'pending', source: 'website', date: iso(ttl - PENDING_TTL), expires: iso(ttl) };
    } else if (pk.startsWith('w#')) {
      row = { email, status: 'waiting', source: 'website', date: iso(it.queuedAt), expires: iso(ttl) };
    } else continue;
    // One row per address: keep the newest signup.
    if (seen.has(email)) {
      const prev = rows.find((r) => r.email === email && !listed.has(email));
      if (prev && (prev.date || '') >= (row.date || '')) continue;
      rows.splice(rows.indexOf(prev), 1);
    }
    seen.add(email);
    rows.push(row);
  }
  rows.sort((x, y) => ((x.date || '') < (y.date || '') ? 1 : -1));
  return rows;
}

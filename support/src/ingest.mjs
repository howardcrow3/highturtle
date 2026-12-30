// Turns one stored raw email into the dashboard item (or says to drop it). Pure: no AWS calls, so it is unit tested.
import { createHash } from 'node:crypto';
import { parseMail } from './mime.mjs';

const SPAM_TTL_DAYS = 30;

// receivedAt: the object's stored time (stable if the event is delivered twice, so a retry writes the same item).
export function buildItem(raw, { receivedAt, s3Key }) {
  const m = parseMail(raw);
  if (m.virusVerdict === 'FAIL') return { drop: 'virus' };
  // The SES receiving rule already keeps only mail for the support address. The To header is NOT checked: group mail is
  // addressed to the group (turtlebox@googlegroups.com), not to this inbox address.
  const at = new Date(receivedAt).toISOString();
  const id = `${at}#${createHash('sha256').update(m.messageId || s3Key).digest('hex').slice(0, 12)}`;
  const spam = !m.viaGroup && (m.spamVerdict === 'FAIL' || m.isBounce);
  return {
    item: {
      pk: 'mail', sk: id, id, receivedAt: at,
      status: spam ? 'spam' : 'new',
      subject: m.subject, fromName: m.fromName, fromEmail: m.fromEmail, replyTo: m.replyTo,
      text: m.text, truncated: m.truncated, attachments: m.attachments, sentAt: m.date,
      s3Key,
      ...(m.groupSlug ? { groupSlug: m.groupSlug } : {}),
      ...(spam ? { expiresAt: Math.floor(new Date(at).getTime() / 1000) + SPAM_TTL_DAYS * 86400 } : {}),
    },
  };
}

// Support inbox rows (written by the highturtle-support stack, see support/). Served only to signed-in people.
export const STATUSES = ['new', 'handled', 'spam'];
const FIELDS = ['id', 'receivedAt', 'status', 'subject', 'fromName', 'fromEmail', 'replyTo', 'text', 'truncated', 'attachments', 'sentAt', 'groupSlug', 'handledBy', 'handledAt'];

// What the browser gets: known fields only (never the S3 key or anything else on the row).
export function publicRow(item) {
  const o = {};
  for (const f of FIELDS) if (item[f] !== undefined) o[f] = item[f];
  return o;
}

// A message id as the stack makes it: "<ISO time>#<12 hex>". Anything else is refused before it touches the table.
export const ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z#[0-9a-f]{12}$/;

export function statusUpdate(id, status, email, now = new Date()) {
  if (!ID_RE.test(String(id)) || !STATUSES.includes(status)) return null;
  const sets = ['#s = :s', 'handledBy = :by', 'handledAt = :at'];
  const values = { ':s': status, ':by': email, ':at': now.toISOString() };
  // Moving a message out of spam keeps it (spam rows expire on their own); moving to "new" clears who handled it.
  let expr = 'SET ' + sets.join(', ');
  if (status !== 'spam') expr += ' REMOVE expiresAt';
  if (status === 'new') expr = 'SET #s = :s REMOVE handledBy, handledAt, expiresAt';
  const v = status === 'new' ? { ':s': 'new' } : values;
  return { Key: { pk: 'mail', sk: id }, UpdateExpression: expr, ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: v, ConditionExpression: 'attribute_exists(pk)' };
}

// Our own activity stays out of the dashboard. "The team" is everyone with dashboard access: the owners
// (DASHBOARD_ADMINS secret) and the people on the Access list. Their emails never appear in this public repo.
//  - Paddle: checkouts, orders, renewals, refunds and subscriptions of the team's Paddle customers are dropped, and so
//    are checkouts opened in a browser marked internal (custom_data.internal = "1", see turtlebox/gtag.py), which
//    covers checkouts closed before an email was entered.
//  - Feedback: entries sent with a team email are left out of the counts and hidden in the Feedback tab by default.
//  - Downloads and website visits: a marked browser is never counted (lambda/downloads.py, turtlebox/gtag.py).
//  - Anonymous in-app usage can't be told apart (nothing in it says whose computer it is).
import { normEmail } from './auth.mjs';

export const isInternalTxn = (t) => String(t?.custom_data?.internal || '') === '1';

// Paddle customer ids for the team's emails (exact match, 50 at a time).
export async function teamCustomerIds(paddle, emails) {
  const ids = new Set();
  const list = [...new Set(emails.map(normEmail).filter(Boolean))];
  for (let i = 0; i < list.length; i += 50) {
    let url = `/customers?email=${encodeURIComponent(list.slice(i, i + 50).join(','))}&per_page=200`;
    while (url) {
      const json = await paddle(url);
      for (const c of json.data || []) ids.add(c.id);
      url = json.meta?.pagination?.has_more ? json.meta.pagination.next : null;
    }
  }
  return ids;
}

// Removes the team's Paddle records. Returns the kept lists and how many transactions were dropped.
export function dropTeamPaddle({ txns = [], refunds = [], subs = [] }, teamIds = new Set()) {
  const dropped = new Set();
  const keptTxns = txns.filter((t) => {
    const ours = teamIds.has(t.customer_id) || isInternalTxn(t);
    if (ours) dropped.add(t.id);
    return !ours;
  });
  return {
    txns: keptTxns,
    refunds: refunds.filter((r) => !teamIds.has(r.customer_id) && !dropped.has(r.transaction_id)),
    subs: subs.filter((s) => !teamIds.has(s.customer_id)),
    droppedTxnIds: dropped,
  };
}

export const teamSet = (emails) => new Set((emails || []).map(normEmail).filter(Boolean));
export const isTeamFeedback = (row, team) => !!row?.email && team.has(normEmail(row.email));

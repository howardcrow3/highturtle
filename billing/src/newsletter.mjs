// Newsletter opt-in for buyers. A purchase never puts anyone on the High Turtle list. A buyer joins only by their
// own act: the "Send me product news" link in their license email (which leads to a page with a button), or
// Paddle's unchecked marketing-consent box at checkout. Both go to the subscribe function on highturtle.com
// (lambda/handler.py, /api/join), which tags the contact source "purchase".
//
// Links and calls are signed with NEWSLETTER_SECRET, the subscribe function's SECRET, copied into the billing secret by
// infra/setup-billing.sh. Without it the link is left out of emails and checkout consent is not passed on.

import { createHmac } from 'node:crypto';

export const JOIN_BASE = 'https://highturtle.com/api/join';

export function joinSig(secret, email) {
  return createHmac('sha256', secret).update(`join:${email}`).digest('hex').slice(0, 32);
}

const norm = (email) => String(email || '').trim().toLowerCase();

export function newsUrl(secret, email, app) {
  const e = norm(email);
  if (!secret || !e) return '';
  return `${JOIN_BASE}?e=${encodeURIComponent(e)}&s=${joinSig(secret, e)}${app ? `&a=${encodeURIComponent(app)}` : ''}`;
}

// Footer lines for the license emails. Plain wording, no pre-ticked anything: the buyer has to click.
export function newsFooter(url, esc, color) {
  if (!url) return { text: [], html: '' };
  return {
    text: ['', `Want occasional product news from High Turtle? Only if you ask: ${url}`],
    html: `<br><br>Want occasional product news from High Turtle? <a href="${esc(url)}" style="color:${color};">Send me product news</a>. You are not added to any list unless you click.`,
  };
}

// Which app a transaction was for, for the contact's "app" tag.
export function appOf(txn, cfg) {
  const ids = (txn.items || []).map((i) => i.price?.id).filter(Boolean);
  const has = (list) => ids.some((id) => list.includes(id));
  if (has(cfg.backerPriceIds || [])) return 'backer';
  if (has(cfg.ceeveePriceIds || [])) return 'ceevee';
  if (has([cfg.goldenPriceId, cfg.goldenPlaidPriceId, cfg.goldenPlaidYearlyPriceId, cfg.goldenInvestorPriceId, cfg.goldenInvestorYearlyPriceId].filter(Boolean))) return 'golden';
  return '';
}

// transaction.completed hook: if the buyer ticked Paddle's marketing-consent box, tell the subscribe function.
// Never throws: a newsletter problem must not hold up a license email or make Paddle retry the webhook.
export function makeCheckoutConsent({ cfg, paddle, log, fetchImpl = fetch }) {
  return async function onPurchase(txn) {
    if (!cfg.newsletterSecret || !txn.customerId) return;
    try {
      const customer = await paddle.customers.get(txn.customerId);
      if (!customer?.marketingConsent) return;
      const email = norm(customer.email);
      if (!email) return;
      const res = await fetchImpl(JOIN_BASE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email, sig: joinSig(cfg.newsletterSecret, email), app: appOf(txn, cfg) }),
      });
      const out = await res.json().catch(() => ({}));
      log({ newsletter: 'checkout-consent', transaction: txn.id, status: res.status, result: out.result || null });
    } catch (e) {
      log({ newsletter: 'checkout-consent-failed', transaction: txn.id, error: String(e?.message || e).slice(0, 200) });
    }
  };
}

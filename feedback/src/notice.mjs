// Email notices for desktop apps: "your weekly recap is ready", nothing more.
//
// Golden keeps every figure on the person's computer. When they opt in, the app asks this service to email them a
// plain notice on Mondays. The email never carries a figure, a name or anything from their data: only that a recap
// is ready to open in the app.
//
// Double opt-in: the first request for an address sends one confirmation email, and notices go only to confirmed
// addresses. Every notice carries a one-click stop link (and List-Unsubscribe headers). No AWS imports here, so the
// logic can be tested with in-memory stand-ins (see test/notice.test.mjs); handler.mjs wires in DynamoDB and SES.

import { createHash, randomBytes } from 'node:crypto';

export const NOTICE_APPS = ['golden'];
export const NOTICE_KINDS = ['weekly-recap'];
export const NOTICE_LIMITS = {
  confirmTtlSec: 7 * 86400, // an unconfirmed address is forgotten after a week
  confirmEmailsPerAddressPerDay: 1,
  subscribesPerInstallPerDay: 3,
  sendsPerInstallPerDay: 3,
  sentPerDay: 2000, // ceiling across everyone, so a flood can't run up the SES bill
};

const APP_NAMES = { golden: 'Golden' };

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const page = (statusCode, title, text) => ({
  statusCode,
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>`
    + '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#222}</style>'
    + `</head><body><h1>${title}</h1><p>${text}</p></body></html>`,
});

export const hashEmail = (email) => createHash('sha256').update(`notice:${email.trim().toLowerCase()}`).digest('hex').slice(0, 40);

// Monday of the UTC week holding `ms`, as YYYY-MM-DD: one notice per address per week.
export function weekKey(ms) {
  const d = new Date(ms);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}

export function confirmEmail(appName, link) {
  return {
    subject: `Confirm ${appName}'s Monday email`,
    text: `Someone, hopefully you, asked ${appName} to email this address on Mondays when a weekly recap is ready.\n\n`
      + 'That email says only that the recap is ready. It never includes any figures, and everything stays on your computer.\n\n'
      + `Confirm here: ${link}\n\nIf you didn't ask for this, ignore this email and nothing more will be sent.\n\nHigh Turtle LLC`,
  };
}

export function readyEmail(appName, stopLink) {
  return {
    subject: `Your ${appName} weekly recap is ready`,
    text: `Open ${appName} to see last week's spending, bills due this week and any savings found.\n\n`
      + `This email has no figures in it on purpose: your numbers stay on your computer.\n\n`
      + `Stop these emails: ${stopLink}\n\nHigh Turtle LLC`,
    headers: [
      { Name: 'List-Unsubscribe', Value: `<${stopLink}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ],
  };
}

// deps: { store: { get(pk) -> item|undefined, put(item), del(pk), hit(key, ttlSec) -> count, claim(key, ttlSec) -> bool },
//         sendEmail({ to, subject, text, headers? }), baseUrl: 'https://feedback.turtlebox.studio',
//         now: () => ms, newToken: () => string }
export function makeNotice(deps) {
  const now = deps.now || (() => Date.now());
  const newToken = deps.newToken || (() => randomBytes(24).toString('hex'));
  const base = deps.baseUrl || 'https://feedback.turtlebox.studio';
  const exp = (sec) => Math.floor(now() / 1000) + sec;
  const day = () => Math.floor(now() / 86_400_000);
  const busy = () => json(429, { error: 'too many requests, try again later' });

  async function stopLinkFor(pk, sub) {
    if (sub.stopToken) return `${base}/v1/notice/stop?t=${sub.stopToken}`;
    const t = newToken();
    await deps.store.put({ ...sub, pk, stopToken: t });
    await deps.store.put({ pk: `tok#${t}`, sub: pk, kind: 'stop' });
    return `${base}/v1/notice/stop?t=${t}`;
  }

  // A signed request from an app (the caller has checked the signature): { app, email, action, kind?, week? }.
  async function request(input, installId) {
    if (!input || typeof input !== 'object') return json(400, { error: 'body must be a JSON object' });
    const { app, email, action } = input;
    if (!NOTICE_APPS.includes(app)) return json(400, { error: `app must be one of ${NOTICE_APPS.join(', ')}` });
    if (typeof email !== 'string' || !deps.isEmail(email.trim())) return json(400, { error: 'email is not a valid address' });
    const addr = email.trim();
    const pk = `sub#${app}#${hashEmail(addr)}`;
    const sub = await deps.store.get(pk);
    const name = APP_NAMES[app];

    if (action === 'subscribe') {
      if (sub?.confirmed) return json(200, { status: 'confirmed' });
      if ((await deps.store.hit(`nsubi#${installId}#d${day()}`, 2 * 86400)) > NOTICE_LIMITS.subscribesPerInstallPerDay) return busy();
      if (!(await deps.store.claim(`nconf#${hashEmail(addr)}#d${day()}`, 2 * 86400))) return json(200, { status: 'pending' });
      if ((await deps.store.hit(`nday#${day()}`, 2 * 86400)) > NOTICE_LIMITS.sentPerDay) return busy();
      const t = newToken();
      await deps.store.put({ pk, app, email: addr, confirmed: 0, installId, expiresAt: exp(NOTICE_LIMITS.confirmTtlSec) });
      await deps.store.put({ pk: `tok#${t}`, sub: pk, kind: 'confirm', expiresAt: exp(NOTICE_LIMITS.confirmTtlSec) });
      const m = confirmEmail(name, `${base}/v1/notice/confirm?t=${t}`);
      await deps.sendEmail({ to: addr, ...m });
      return json(202, { status: 'pending' });
    }

    if (action === 'send') {
      const kind = input.kind ?? 'weekly-recap';
      if (!NOTICE_KINDS.includes(kind)) return json(400, { error: `kind must be one of ${NOTICE_KINDS.join(', ')}` });
      if (!sub?.confirmed) return json(200, { status: 'unconfirmed' });
      if ((await deps.store.hit(`nsendi#${installId}#d${day()}`, 2 * 86400)) > NOTICE_LIMITS.sendsPerInstallPerDay) return busy();
      // The app names its own local week (time zones differ from UTC); any Monday within a week of now is accepted.
      const own = typeof input.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.week) ? Date.parse(`${input.week}T00:00:00Z`) : NaN;
      const week = own && new Date(own).getUTCDay() === 1 && Math.abs(own - Date.parse(`${weekKey(now())}T00:00:00Z`)) <= 7 * 86_400_000
        ? input.week : weekKey(now());
      if (!(await deps.store.claim(`nsent#${pk}#${kind}#${week}`, 8 * 86400))) return json(200, { status: 'already' });
      if ((await deps.store.hit(`nday#${day()}`, 2 * 86400)) > NOTICE_LIMITS.sentPerDay) return busy();
      const m = readyEmail(name, await stopLinkFor(pk, sub));
      await deps.sendEmail({ to: sub.email, ...m });
      return json(202, { status: 'sent' });
    }

    if (action === 'stop') {
      if (sub) await forget(pk, sub);
      return json(200, { status: 'stopped' });
    }
    return json(400, { error: 'action must be subscribe, send or stop' });
  }

  async function forget(pk, sub) {
    if (sub.stopToken) await deps.store.del(`tok#${sub.stopToken}`);
    await deps.store.del(pk);
  }

  async function confirm(token) {
    const tok = typeof token === 'string' && /^[0-9a-f]{16,128}$/.test(token) ? await deps.store.get(`tok#${token}`) : undefined;
    if (!tok || tok.kind !== 'confirm' || (tok.expiresAt && tok.expiresAt < now() / 1000)) {
      return page(404, 'This link has expired', 'Turn the Monday email on again in the app to get a new link.');
    }
    const sub = await deps.store.get(tok.sub);
    await deps.store.del(`tok#${token}`);
    if (!sub) return page(404, 'This link has expired', 'Turn the Monday email on again in the app to get a new link.');
    const { expiresAt, ...kept } = sub;
    await deps.store.put({ ...kept, confirmed: 1 });
    await stopLinkFor(sub.pk, { ...kept, confirmed: 1 });
    return page(200, 'Confirmed', `You'll get an email on Mondays when your ${APP_NAMES[sub.app] || ''} weekly recap is ready. Every email has a link to stop them.`);
  }

  async function stop(token) {
    const tok = typeof token === 'string' && /^[0-9a-f]{16,128}$/.test(token) ? await deps.store.get(`tok#${token}`) : undefined;
    if (tok?.kind === 'stop') {
      const sub = await deps.store.get(tok.sub);
      if (sub) await forget(tok.sub, sub);
      else await deps.store.del(`tok#${token}`);
    }
    // The same answer either way, so the link reveals nothing about which addresses are on the list.
    return page(200, 'Emails stopped', 'You won\'t get these emails any more. You can turn them on again in the app.');
  }

  return { request, confirm, stop };
}

// The look of the Monday emails and of the pages their links open: HTML (table layout, inline styles, so it holds up in
// Gmail, Outlook and Apple Mail) plus a plain-text version. It matches the Golden licence email
// (billing/src/golden-email.mjs) and follows the Turtlebox design system. The two images are static files on
// turtlebox.studio, the same for everyone, so they say nothing about who opened the email.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const INK = '#1c1c1c', BODY = '#3a3530', PAPER = '#f5f0e7', CARD = '#fbf8f2', LINE = '#d9d2c5', GOLD = '#d4a853', ASH = '#6f675e';
const SANS = "Inter, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const SITE = 'https://turtlebox.studio';
const LOGO = `${SITE}/assets/icons/turtlebox-logo-396.png`;
const SUPPORT = 'info@turtlebox.studio';

const icon = (app) => `${SITE}/assets/icons/${app.toLowerCase()}-144.png`;
const p = (html, style = '') => `<p style="margin:0 0 20px 0;font-size:16px;line-height:1.6;color:${BODY};${style}">${html}</p>`;

// Golden's icon and name on the left, the Turtlebox logo on the right, a gold rule on top of the card.
function shell({ app, subject, preview, body, foot }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${PAPER};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAPER}" style="background:${PAPER};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
  <tr><td style="padding:0 0 20px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td width="48" style="vertical-align:middle;"><img src="${icon(app)}" width="48" height="48" alt="" style="display:block;border:0;border-radius:11px;"></td>
      <td style="vertical-align:middle;padding-left:14px;font-family:${SANS};font-size:20px;letter-spacing:-0.01em;color:${INK};font-weight:600;">${esc(app)}</td>
      <td align="right" style="vertical-align:middle;"><a href="${SITE}/" style="color:${INK};text-decoration:none;font-family:${SANS};font-size:14px;"><img src="${LOGO}" width="132" height="22" alt="Turtlebox" style="display:inline-block;border:0;vertical-align:middle;"></a></td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="${CARD}" style="background:${CARD};border:1px solid ${LINE};border-top:4px solid ${GOLD};padding:36px 32px 16px 32px;font-family:${SANS};color:${BODY};">
${body}
  </td></tr>
  <tr><td style="padding:20px 4px 0 4px;font-family:${SANS};font-size:12px;line-height:1.6;color:${ASH};">
    ${foot}<br><br>${esc(app)} is made by Turtlebox, a trading name of High Turtle LLC.<br><a href="${SITE}/golden/" style="color:${ASH};">turtlebox.studio/golden</a> &middot; <a href="mailto:${SUPPORT}" style="color:${ASH};">${SUPPORT}</a>
  </td></tr>
</table></td></tr></table></body></html>`;
}

const h1 = (s) => `<h1 style="margin:0 0 12px 0;font-family:${SANS};font-size:26px;line-height:1.2;font-weight:600;letter-spacing:-0.02em;color:${INK};">${esc(s)}</h1>`;

const signOff = (app) => `${app} is made by Turtlebox, a trading name of High Turtle LLC.\n${SITE}/golden/ | ${SUPPORT}`;

export function confirmEmail(app, link) {
  const subject = `Confirm ${app}'s Monday email`;
  const lede = `You asked ${app} to email you on Mondays when your weekly recap is ready. Confirm this address and the emails start.`;
  const privacy = 'The email says only that your recap is ready. It never includes your figures, which stay on your computer.';
  const ignore = "If you didn't ask for this, ignore this email and nothing more will be sent.";
  return {
    subject,
    text: `${lede}\n\nConfirm Monday emails: ${link}\n\nThe link works for 7 days.\n\n${privacy}\n\n${ignore}\n\n${signOff(app)}`,
    html: shell({
      app, subject, preview: lede,
      body: `${h1('Confirm your Monday email')}
${p(esc(lede), 'margin-bottom:28px;')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 28px 0;"><tr>
  <td align="center" bgcolor="${GOLD}" style="background:${GOLD};"><a href="${esc(link)}" style="display:inline-block;padding:16px 32px;font-family:${SANS};font-size:15px;line-height:1;font-weight:600;color:${INK};text-decoration:none;">Confirm Monday emails</a></td>
</tr></table>
${p(esc(privacy), 'font-size:14px;')}
${p(`The button works for 7 days. If it does not open, use this link:<br><a href="${esc(link)}" style="color:${ASH};word-break:break-all;overflow-wrap:anywhere;">${esc(link)}</a>`, `font-size:12px;color:${ASH};`)}`,
      foot: esc(ignore),
    }),
  };
}

export function readyEmail(app, stopLink) {
  const subject = `Your ${app} weekly recap is ready`;
  const lede = `Open ${app} on your computer. The recap is on the Overview screen and covers:`;
  const items = ["Last week's spending", 'Bills due in the next 7 days', 'Any savings found'];
  const privacy = 'This email has no figures in it on purpose. Your numbers stay on your computer.';
  return {
    subject,
    text: `Your weekly recap is ready. ${lede}\n\n${items.map((i) => `- ${i}`).join('\n')}\n\n${privacy}\n\nStop these emails: ${stopLink}\n\n${signOff(app)}`,
    html: shell({
      app, subject, preview: `Open ${app} on your computer to see it.`,
      body: `${h1('Your weekly recap is ready')}
${p(esc(lede))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;border-bottom:1px solid ${LINE};">
${items.map((i) => `<tr><td style="padding:12px 0;border-top:1px solid ${LINE};font-family:${SANS};font-size:15px;line-height:1.4;color:${INK};">${esc(i)}</td></tr>`).join('\n')}
</table>
${p(esc(privacy), 'font-size:14px;')}`,
      foot: `You turned on Monday emails in ${esc(app)}. <a href="${esc(stopLink)}" style="color:${ASH};">Stop these emails</a>`,
    }),
    headers: [
      { Name: 'List-Unsubscribe', Value: `<${stopLink}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ],
  };
}

// The page a confirm or stop link opens.
export function noticePage(title, text) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(title)} | Golden</title>`
    + `<style>body{margin:0;background:${PAPER};color:${BODY};font:16px/1.6 ${SANS}}main{max-width:35rem;margin:0 auto;padding:12vh 1rem 2rem}`
    + `header{display:flex;align-items:center;gap:14px;margin-bottom:20px;color:${INK};font-size:20px;font-weight:600}header a{margin-left:auto;line-height:0}`
    + `section{background:${CARD};border:1px solid ${LINE};border-top:4px solid ${GOLD};padding:36px 32px}h1{margin:0 0 12px;font-size:26px;line-height:1.2;letter-spacing:-.02em;color:${INK}}p{margin:0}`
    + `footer{padding:20px 4px;font-size:12px;color:${ASH}}footer a{color:inherit}</style></head><body><main>`
    + `<header><img src="${icon('golden')}" width="48" height="48" alt="" style="border-radius:11px">Golden<a href="${SITE}/"><img src="${LOGO}" width="132" height="22" alt="Turtlebox"></a></header>`
    + `<section><h1>${esc(title)}</h1><p>${esc(text)}</p></section>`
    + `<footer>Golden is made by Turtlebox, a trading name of High Turtle LLC.<br><a href="${SITE}/golden/">turtlebox.studio/golden</a></footer></main></body></html>`;
}

// The dashboard pages are served by this function (CloudFront routes /dashboard and /dashboard/* here), not from S3,
// so nobody who isn't signed in can load the dashboard page or its script. Signed-out visitors are sent to the site's
// log-in page (/login.html, a plain static page) and come back here afterwards.
// The files come from the repo's dashboard/ folder, copied into src/site/ by the deploy (see funnel-deploy.yml).
import { readFileSync } from 'node:fs';

// file -> [content type, needs sign-in]
export const FILES = {
  'index.html': ['text/html; charset=utf-8', true],
  'dashboard.js': ['text/javascript; charset=utf-8', true],
  'dashboard.css': ['text/css; charset=utf-8', false],
};

// Which file a /dashboard path shows, given whether the visitor is signed in. null means "not found", 'login' means
// "send them to the log-in page".
export function dashboardFile(rawPath, signedIn) {
  const p = String(rawPath || '');
  if (!p.startsWith('/dashboard')) return null;
  let name = p.slice('/dashboard'.length).replace(/^\//, '');
  if (name === '' || name === 'index.html') name = 'index.html';
  const f = Object.hasOwn(FILES, name) ? FILES[name] : null;
  if (!f) return null;
  if (f[1] && !signedIn) return name === 'index.html' ? 'login' : null;
  return name;
}

const cache = new Map();
export function readPage(name, dir = new URL('./site/', import.meta.url)) {
  if (!cache.has(name)) cache.set(name, readFileSync(new URL(name, dir)));
  return cache.get(name);
}

export function pageResponse(name, read = readPage) {
  return {
    statusCode: 200,
    headers: {
      'content-type': FILES[name][0],
      // Never cached by CloudFront or the browser: what a visitor sees depends on their session.
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'x-frame-options': 'DENY',
    },
    body: read(name).toString('base64'),
    isBase64Encoded: true,
  };
}

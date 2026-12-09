// Log in / Log out in the header of every High Turtle page, and the log-in form on /login.html.
// The session is an HttpOnly cookie set by /api/dashboard (funnel/src/handler.mjs). A readable "ht_in" hint cookie
// says someone may be signed in, so anonymous visitors never call the server. Signed in, the header shows
// Dashboard and Log out. Everyone who can log in has dashboard access (owners, admins and viewers).
(function () {
  'use strict';
  var PRIMARY = 'highturtle.com';
  var API = '/api/dashboard';
  var host = location.hostname;
  var local = host === 'localhost' || host === '127.0.0.1';
  // Log-in works on the primary domain only (the Google redirect and the session cookie belong to it), so on
  // highturtle.ai and www the button goes there.
  var away = !local && host !== PRIMARY;
  var base = away ? 'https://' + PRIMARY : '';
  var here = location.pathname + location.search + location.hash;
  var onLogin = location.pathname === '/login.html';

  function safeNext(n) {
    return typeof n === 'string' && /^\/(?![\/\\])[A-Za-z0-9\/._~%#?=&+-]{0,200}$/.test(n) ? n : '/dashboard/';
  }
  function loginHref(next) { return base + '/login.html?next=' + encodeURIComponent(safeNext(next)); }
  function hinted() { return /(?:^|;\s*)ht_in=1(?:;|$)/.test(document.cookie); }
  function me() {
    return fetch(API + '/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { signedIn: false }; })
      .catch(function () { return { signedIn: false }; });
  }

  // ---------- header ----------
  var link = document.querySelector('[data-auth]');
  if (link) {
    link.href = onLogin ? '/login.html' + location.search : loginHref(here);
    if (onLogin) link.setAttribute('aria-current', 'page');
    if (!away && hinted()) {
      link.style.visibility = 'hidden';
      me().then(function (who) {
        link.style.visibility = '';
        if (who.signedIn) showSignedIn(who);
      });
    }
  }

  function showSignedIn(who) {
    var nav = link.parentNode;
    var dash = document.createElement('a');
    dash.href = '/dashboard/';
    dash.textContent = 'Dashboard';
    if (location.pathname.indexOf('/dashboard') === 0) dash.setAttribute('aria-current', 'page');
    nav.insertBefore(dash, link);
    var out = document.createElement('button');
    out.type = 'button';
    out.className = link.className;
    out.textContent = 'Log out';
    out.title = 'Logged in as ' + who.email;
    out.addEventListener('click', function () {
      out.disabled = true;
      fetch(API + '/logout', { method: 'POST', credentials: 'same-origin' })
        .catch(function () {})
        .then(function () { location.replace(onLogin ? '/' : here); });
    });
    nav.replaceChild(out, link);
    var header = nav.closest('.site-header');
    if (header) header.classList.add('signed-in');
  }

  // ---------- log-in page ----------
  var form = document.getElementById('signin-form');
  if (!form) return;
  var q = new URLSearchParams(location.search);
  var next = safeNext(q.get('next'));
  if (away) { location.replace(loginHref(next)); return; }
  var msg = document.getElementById('signin-msg');
  var google = document.getElementById('google');
  google.href = API + '/google/start?next=' + encodeURIComponent(next);
  if (q.get('link') === 'expired') msg.textContent = 'That log-in link expired or was already used. Please try again.';
  if (q.get('denied')) msg.textContent = "That Google account doesn't have access. Use the account an admin added, or ask an admin to add it.";
  if (q.get('google') === 'off') msg.textContent = 'Google log-in is not set up yet. Use the email link below.';
  // Already logged in: go straight on.
  me().then(function (who) { if (who.signedIn) location.replace(next); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = form.querySelector('button');
    btn.disabled = true;
    msg.className = 'form-status';
    msg.textContent = 'Sending…';
    fetch(API + '/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: document.getElementById('email').value, next: next })
    }).then(function (r) { return r.status; }, function () { return 0; }).then(function (status) {
      btn.disabled = false;
      if (status === 202) {
        msg.textContent = 'If that email has access, a log-in link is on its way. It works once, for 15 minutes.';
      } else {
        msg.className = 'form-status is-error';
        msg.textContent = status === 400 ? 'Please enter a valid email address.' : 'Something went wrong. Please try again.';
      }
    });
  });
})();

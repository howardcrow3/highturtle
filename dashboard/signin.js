// Sign-in page for the private dashboard. Shown at /dashboard/ to anyone without a live session (the server decides,
// see funnel/src/pages.mjs). After signing in, the same address shows the dashboard.
(() => {
  const $ = (id) => document.getElementById(id);
  const msg = $('signin-msg');
  const q = new URLSearchParams(location.search);
  if (q.get('link') === 'expired') msg.textContent = 'That sign-in expired or was already used. Please try again.';
  if (q.get('denied')) msg.textContent = "That Google account doesn't have access. Sign in with the account an admin added, or ask an admin to add it.";
  if (q.get('google') === 'off') msg.textContent = 'Google sign-in is not set up yet. Use the email link below.';

  $('signin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    let status = 0;
    try {
      const res = await fetch('/api/dashboard/login', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: $('email').value }),
      });
      status = res.status;
    } catch { /* shown below */ }
    btn.disabled = false;
    msg.textContent = status === 202
      ? 'If that email has access, a sign-in link is on its way. It works once, for 15 minutes.'
      : status === 400 ? 'Please enter a valid email address.' : 'Something went wrong. Please try again.';
  });
})();

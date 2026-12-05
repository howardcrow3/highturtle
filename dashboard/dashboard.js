// Private funnel dashboard. Data comes from /api/dashboard/* (sign-in by emailed link, HttpOnly cookie).
(() => {
  const API = '/api/dashboard';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-US');
  const num = (v) => (v == null ? '–' : nf.format(v));
  const money = (c) => (c == null ? '–' : '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }));
  const pct = (a, b) => (b ? (Math.round((1000 * a) / b) / 10).toLocaleString('en-US') + '%' : '–');
  const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  let snap = null; let me = null;

  async function api(path, opts = {}) {
    const res = await fetch(API + path, { credentials: 'same-origin', ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  // ---------- sign in ----------
  async function start() {
    const q = new URLSearchParams(location.search);
    if (q.get('link') === 'expired') $('signin-msg').textContent = 'That sign-in expired or was already used. Please try again.';
    if (q.get('denied')) $('signin-msg').textContent = "That Google account doesn't have access. Sign in with the account an admin added, or ask an admin to add it.";
    if (q.get('google') === 'off') $('signin-msg').textContent = 'Google sign-in is not set up yet. Use the email link below.';
    const r = await api('/me');
    me = r.body;
    if (!me.signedIn) { $('signin').hidden = false; return; }
    $('who').textContent = me.email; $('who').hidden = false; $('logout').hidden = false;
    if (me.role === 'owner' || me.role === 'admin') $('access-btn').hidden = false;
    await load();
  }

  $('signin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    const r = await api('/login', { method: 'POST', body: JSON.stringify({ email: $('email').value }) });
    btn.disabled = false;
    $('signin-msg').textContent = r.status === 202
      ? 'If that email has access, a sign-in link is on its way. It works once, for 15 minutes.'
      : 'Please enter a valid email address.';
  });
  $('logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }); location.href = '/dashboard/index.html'; });

  // ---------- data ----------
  async function load() {
    const r = await api('/data');
    if (r.status === 401) { location.reload(); return; }
    snap = r.body;
    $('app').hidden = false;
    if (snap.empty) { $('updated').textContent = 'No data yet. Press Refresh data.'; return; }
    const sel = $('f-app');
    sel.innerHTML = '<option value="all">All apps</option>' + snap.apps.map((a) => `<option value="${esc(a.slug)}">${esc(a.name)}</option>`).join('');
    const m = $('f-metric');
    m.innerHTML = METRICS.map((x, i) => `<option value="${i}">${esc(x.label)}</option>`).join('');
    m.value = '3';
    $('updated').textContent = 'Updated ' + new Date(snap.generatedAt).toLocaleString();
    render();
  }

  $('refresh').addEventListener('click', async () => {
    const b = $('refresh'); b.disabled = true; b.textContent = 'Refreshing…';
    const before = snap?.generatedAt;
    await api('/refresh', { method: 'POST' });
    for (let i = 0; i < 20; i++) {
      await new Promise((ok) => setTimeout(ok, 4000));
      const r = await api('/data');
      if (r.body.generatedAt && r.body.generatedAt !== before) { snap = r.body; break; }
    }
    b.disabled = false; b.textContent = 'Refresh data';
    $('updated').textContent = 'Updated ' + new Date(snap.generatedAt).toLocaleString();
    render();
  });
  for (const id of ['f-app', 'f-range', 'f-metric']) $(id).addEventListener('change', render);

  const METRICS = [
    { key: 'visits', label: 'Site visits' },
    { key: 'downloads_requested', label: 'Downloads' },
    { key: 'checkout_opened', label: 'Checkouts opened' },
    { key: 'paid_new', label: 'Paid orders' },
    { key: 'net_cents', label: 'Net revenue', money: true },
    { key: 'refunds', label: 'Refunds' },
    { key: 'active_installs', label: 'Active installs' },
    { key: 'trials', label: 'Active trials' },
    { key: 'feedback', label: 'Feedback received' },
  ];

  const apps = () => { const a = $('f-app').value; return a === 'all' ? snap.apps.map((x) => x.slug) : [a]; };
  const days = () => snap.days.slice(-Number($('f-range').value));
  const SNAPSHOT_FIELDS = ['visits', 'ad_clicks', 'active_installs', 'trials', 'paid_installs', 'errors'];

  // Sum a field over apps and days. null means "no data at all" (source not connected yet).
  function total(field, appList = apps(), dayList = days()) {
    let t = null;
    for (const a of appList) for (const d of dayList) {
      const v = snap.series[a]?.[d]?.[field];
      if (v != null) t = (t || 0) + v;
    }
    return t;
  }
  // Point-in-time fields (installs) use the newest day that has data, not a sum.
  function latest(field, appList = apps()) {
    let t = null;
    for (const a of appList) {
      const ds = snap.days.filter((d) => snap.series[a]?.[d]?.[field] != null);
      if (ds.length) t = (t || 0) + snap.series[a][ds[ds.length - 1]][field];
    }
    return t;
  }

  // Feedback entries are fetched on demand for the chosen app and range (they are not in the snapshot).
  let fbItems = []; let fbKey = '';
  async function loadFeedback() {
    const key = $('f-app').value + '|' + $('f-range').value;
    if (key !== fbKey) {
      fbKey = key;
      $('feedback-list').innerHTML = '<p class="dash-empty">Loading…</p>';
      const r = await api(`/feedback?app=${encodeURIComponent($('f-app').value)}&days=${$('f-range').value}`);
      if (key !== fbKey) return;
      fbItems = r.body.items || [];
    }
    renderFeedback();
  }
  $('f-fbtype').addEventListener('change', renderFeedback);

  function renderFeedback() {
    const t = $('f-fbtype').value;
    const list = fbItems.filter((f) => t === 'all' || (t === 'rating' ? !f.message && !f.subject : f.category === t));
    const appName = (a) => snap?.apps?.find((x) => x.slug === a)?.name || ({ 'turtlebox-site': 'turtlebox.studio', 'highturtle-site': 'highturtle.com' }[a] || a);
    $('fb-count').textContent = `${list.length} in this range`;
    if (!list.length) { $('feedback-list').innerHTML = '<p class="dash-empty">No feedback in this range.</p>'; return; }
    $('feedback-list').innerHTML = '<div class="fb-list">' + list.map((f) => {
      const r = Math.max(0, Math.min(5, Number(f.rating) || 0));
      const stars = r ? `<span class="fb-stars" aria-label="${r} out of 5">${'★'.repeat(r)}${'☆'.repeat(5 - r)}</span>` : '';
      const when = new Date(f.createdAt).toLocaleString();
      const ver = [f.appVersion, f.platform].filter(Boolean).map(esc).join(' · ');
      return `<div class="fb-item"><div class="fb-meta"><b>${esc(appName(f.app))}</b>${f.category ? `<span class="fb-tag ${f.category === 'issue' ? 'issue' : ''}">${esc(f.category)}</span>` : ''}${stars}<span>${esc(when)}</span>${ver ? `<span>${ver}</span>` : ''}</div>`
        + (f.subject ? `<div class="fb-subject">${esc(f.subject)}</div>` : '')
        + (f.message ? `<div class="fb-msg">${esc(f.message)}</div>` : '')
        + (f.email ? `<div class="fb-mail">Reply to <a href="mailto:${encodeURIComponent(f.email).replace(/%40/g, '@')}">${esc(f.email)}</a></div>` : '<div class="fb-mail dash-note">No reply address</div>')
        + '</div>';
    }).join('') + '</div>';
  }

  function render() {
    loadFeedback();
    renderTiles(); renderFunnel(); renderTrend(); renderByApp(); renderSources(); renderFeatures(); renderCohorts(); renderSubs(); renderStatus();
  }

  function tile(k, v, s, off) {
    return `<div class="dash-tile${off ? ' off' : ''}"><div class="k">${esc(k)}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  }

  function renderTiles() {
    const visits = total('visits');
    const ratingN = total('rating_n'); const ratingSum = total('rating_sum');
    const net = total('net_cents'); const refundC = total('refund_cents');
    $('tiles').innerHTML = [
      visits == null ? tile('Site visits', 'Not connected', 'Waiting on Google Analytics', true) : tile('Site visits', num(visits)),
      tile('Downloads', num(total('downloads_requested')), 'Download button clicks'),
      tile('Checkouts opened', num(total('checkout_opened'))),
      tile('Paid orders', num(total('paid_new')), `${num(total('renewals'))} renewals`),
      tile('Net revenue', money(net), `after Paddle fees, ${money(refundC)} refunded`),
      tile('Refunds', num(total('refunds')), pct(total('refunds') || 0, total('paid_new')) + ' of orders'),
      tile('Active installs', num(latest('active_installs')), `${num(latest('trials'))} trial · ${num(latest('paid_installs'))} paid · latest day`),
      tile('Avg rating', ratingN ? (ratingSum / ratingN).toFixed(1) + ' / 5' : '–', `${num(total('feedback'))} feedback · ${num(total('issues'))} issues`),
    ].join('');
  }

  function renderFunnel() {
    const steps = [
      { label: 'Site visits', v: total('visits') },
      { label: 'Downloads', v: total('downloads_requested') },
      { label: 'Checkout opened', v: total('checkout_opened') },
      { label: 'Entered details', v: total('checkout_details') },
      { label: 'Paid', v: total('paid_new') },
      { label: 'Kept (not refunded)', v: total('paid_new') == null ? null : Math.max(0, total('paid_new') - (total('refunds') || 0)) },
    ];
    const max = Math.max(1, ...steps.map((s) => s.v || 0));
    let html = ''; let prev = null;
    for (const s of steps) {
      if (prev && prev.v && s.v != null) html += `<div class="fn-conv">↓ ${pct(s.v, prev.v)} of ${esc(prev.label.toLowerCase())}</div>`;
      const off = s.v == null;
      html += `<div class="fn-step"><span class="fn-label">${esc(s.label)}</span><div class="fn-track"><div class="fn-bar${off ? ' off' : ''}" style="width:${off ? 100 : Math.max(0.4, (100 * s.v) / max)}%"></div></div><span class="fn-val">${off ? 'not connected' : num(s.v)}</span></div>`;
      if (!off) prev = s;
    }
    $('funnel').innerHTML = html;
    $('funnel-note').textContent = 'Each step is a separate daily total. Visitors can buy without downloading, so steps are not one path.';
  }

  // Line chart: one line per app (fixed color per app), shared crosshair tooltip.
  let showTable = false;
  $('trend-table-btn').addEventListener('click', () => { showTable = !showTable; $('trend-table-btn').setAttribute('aria-pressed', showTable); renderTrend(); });

  function renderTrend() {
    const metric = METRICS[Number($('f-metric').value)];
    const ds = days(); const list = apps();
    const colorOf = (slug) => SERIES[snap.apps.findIndex((a) => a.slug === slug) % SERIES.length];
    const name = (slug) => snap.apps.find((a) => a.slug === slug)?.name || slug;
    const lines = list.map((a) => ({ a, vals: ds.map((d) => snap.series[a]?.[d]?.[metric.key] ?? null) }))
      .filter((l) => l.vals.some((v) => v != null && v !== 0) || list.length === 1);
    const fmt = (v) => (v == null ? '–' : metric.money ? money(v) : num(v));
    if (showTable) {
      $('trend').innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Day (UTC)</th>${lines.map((l) => `<th class="n">${esc(name(l.a))}</th>`).join('')}</tr></thead><tbody>${ds.map((d, i) => `<tr><td>${d}</td>${lines.map((l) => `<td class="n">${fmt(l.vals[i])}</td>`).join('')}</tr>`).reverse().join('')}</tbody></table></div>`;
      return;
    }
    if (!lines.length || lines.every((l) => l.vals.every((v) => v == null))) { $('trend').innerHTML = `<p class="dash-empty">No ${esc(metric.label.toLowerCase())} data in this range yet.</p>`; return; }
    const W = 1000, H = 260, L = 48, R = 12, T = 10, B = 26;
    const max = Math.max(1, ...lines.flatMap((l) => l.vals.map((v) => v || 0)));
    const step = niceStep(max / 4, !metric.money);
    const nice = step * Math.ceil(max / step);
    const x = (i) => L + (ds.length === 1 ? 0 : (i * (W - L - R)) / (ds.length - 1));
    const y = (v) => T + (H - T - B) * (1 - v / nice);
    const ticks = []; for (let t = 0; t <= nice + 1e-9; t += step) ticks.push(t);
    const every = Math.ceil(ds.length / 8);
    let svg = `<svg class="tr-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(metric.label)} per day">`;
    svg += `<g class="tr-grid">${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`).join('')}</g>`;
    svg += `<g class="tr-axis">${ticks.map((t) => `<text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${metric.money ? money(t) : num(Math.round(t))}</text>`).join('')}`;
    svg += ds.map((d, i) => ((i % every === 0 && ds.length - 1 - i >= every / 2) || i === ds.length - 1 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${d.slice(5)}</text>` : '')).join('') + '</g>';
    for (const l of lines) {
      let dPath = ''; let pen = false;
      l.vals.forEach((v, i) => { if (v == null) { pen = false; return; } dPath += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
      svg += `<path class="tr-line" d="${dPath}" stroke="${colorOf(l.a)}" vector-effect="non-scaling-stroke"/>`;
    }
    svg += `<line class="tr-cross" id="cross" y1="${T}" y2="${H - B}" x1="0" x2="0" visibility="hidden" vector-effect="non-scaling-stroke"/>`;
    svg += `<rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" id="hit"/></svg>`;
    const legend = lines.length > 1 ? `<div class="tr-legend">${lines.map((l) => `<span><i style="background:${colorOf(l.a)}"></i>${esc(name(l.a))}</span>`).join('')}</div>` : '';
    $('trend').innerHTML = svg + legend;
    const svgEl = $('trend').querySelector('svg'); const tip = $('tip');
    $('hit').addEventListener('pointermove', (e) => {
      const r = svgEl.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(ds.length - 1, Math.round(((px - L) / (W - L - R)) * (ds.length - 1))));
      $('cross').setAttribute('x1', x(i)); $('cross').setAttribute('x2', x(i)); $('cross').setAttribute('visibility', 'visible');
      tip.innerHTML = `<b>${ds[i]}</b><br>` + lines.map((l) => `<i style="background:${colorOf(l.a)}"></i>${esc(name(l.a))}: ${fmt(l.vals[i])}`).join('<br>');
      tip.hidden = false;
      tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px';
      tip.style.top = e.clientY + 14 + 'px';
    });
    $('hit').addEventListener('pointerleave', () => { tip.hidden = true; $('cross').setAttribute('visibility', 'hidden'); });
  }
  // Tick step of 1, 2 or 5 x 10^n (whole numbers for counts), so labels never round to repeats.
  function niceStep(raw, whole) { const v = Math.max(raw, whole ? 1 : 0.01); const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }

  function renderByApp() {
    const rows = snap.apps.map((a) => {
      const L = [a.slug];
      return { name: a.name, dl: total('downloads_requested', L), co: total('checkout_opened', L), paid: total('paid_new', L), net: total('net_cents', L), ref: total('refunds', L), act: latest('active_installs', L) };
    }).filter((r) => r.dl || r.co || r.paid || r.act || r.ref);
    $('by-app').innerHTML = rows.length ? `<table class="dash-table"><thead><tr><th>App</th><th class="n">Downloads</th><th class="n">Checkouts</th><th class="n">Paid</th><th class="n">Conv.</th><th class="n">Net</th><th class="n">Refunds</th><th class="n">Active</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="n">${num(r.dl)}</td><td class="n">${num(r.co)}</td><td class="n">${num(r.paid)}</td><td class="n">${pct(r.paid || 0, r.co)}</td><td class="n">${money(r.net)}</td><td class="n">${num(r.ref)}</td><td class="n">${num(r.act)}</td></tr>`).join('')}</tbody></table>` : '<p class="dash-empty">No activity in this range yet.</p>';
  }

  function renderSources() {
    // Source totals cover the whole 90-day window (they are kept per app, not per day).
    const agg = {};
    for (const a of apps()) for (const [s, v] of Object.entries(snap.sources?.[a] || {})) {
      agg[s] ??= { downloads: 0, opened: 0, paid: 0 };
      agg[s].downloads += v.downloads || 0; agg[s].opened += v.opened || 0; agg[s].paid += v.paid || 0;
    }
    const order = ['ad', 'community', 'direct', 'other', 'unknown'];
    const rows = order.filter((s) => agg[s]);
    $('by-source').innerHTML = rows.length ? `<table class="dash-table"><thead><tr><th>Source</th><th class="n">Downloads</th><th class="n">Checkouts</th><th class="n">Paid</th><th class="n">Conv.</th></tr></thead><tbody>${rows.map((s) => `<tr><td>${s === 'unknown' ? 'not tagged' : esc(s)}</td><td class="n">${num(agg[s].downloads)}</td><td class="n">${num(agg[s].opened)}</td><td class="n">${num(agg[s].paid)}</td><td class="n">${pct(agg[s].paid, agg[s].opened)}</td></tr>`).join('')}</tbody></table><p class="dash-note">Last 90 days. Checkouts are tagged once the checkout page passes a coarse source to Paddle.</p>` : '<p class="dash-empty">No source data yet.</p>';
  }

  function renderFeatures() {
    const list = apps();
    const rows = list.flatMap((a) => (snap.features?.[a] || []).map((f) => ({ ...f, app: a })));
    const days = list.map((a) => snap.latestUsageDay?.[a]).filter(Boolean).sort().pop();
    $('features-note').textContent = days ? `Reach = installs that used it in the last 30 days, as of ${days}. Counts are the last 7 days.` : '';
    if (!rows.length) { $('features').innerHTML = '<p class="dash-empty">No in-app usage yet. It appears once app builds with anonymous usage statistics ship.</p>'; return; }
    $('features').innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Feature</th><th>Reach (30 days)</th><th class="n">Opened</th><th class="n">Used</th><th class="n">Abandoned</th><th class="n">Abandon rate</th></tr></thead><tbody>${rows.map((f) => `<tr><td class="mono">${esc(f.id)}</td><td>${f.reach == null ? '–' : `<span class="reach" style="width:${Math.max(2, f.reach * 1.2)}px"></span>${f.reach}%`}</td><td class="n">${num(f.opened)}</td><td class="n">${num(f.used)}</td><td class="n">${num(f.abandoned)}</td><td class="n">${pct(f.abandoned, f.used + f.abandoned)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function renderCohorts() {
    const agg = {};
    for (const a of apps()) for (const [w, lic] of Object.entries(snap.cohorts?.[a] || {})) {
      agg[w] ??= {}; for (const [k, v] of Object.entries(lic)) agg[w][k] = (agg[w][k] || 0) + v;
    }
    const weeks = Object.keys(agg).sort().reverse();
    const lics = [...new Set(weeks.flatMap((w) => Object.keys(agg[w])))].sort();
    $('cohorts').innerHTML = weeks.length ? `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Install week</th>${lics.map((l) => `<th class="n">${esc(l)}</th>`).join('')}</tr></thead><tbody>${weeks.map((w) => `<tr><td>${esc(w)}</td>${lics.map((l) => `<td class="n">${num(agg[w][l] || 0)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="dash-note">Installs still active on the latest day, by the week they were first run.</p>` : '<p class="dash-empty">No in-app usage yet.</p>';
  }

  function renderSubs() {
    const rows = [];
    for (const a of apps()) for (const [plan, n] of Object.entries(snap.subscriptions?.[a] || {})) rows.push({ app: snap.apps.find((x) => x.slug === a)?.name || a, plan, n });
    $('subs').innerHTML = rows.length ? `<table class="dash-table"><thead><tr><th>App</th><th>Plan</th><th class="n">Active now</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.app)}</td><td>${esc(r.plan)}</td><td class="n">${num(r.n)}</td></tr>`).join('')}</tbody></table>` : '<p class="dash-empty">No active subscriptions.</p>';
  }

  function renderStatus() {
    const names = { paddle: 'Paddle', usage: 'App usage', feedback: 'Feedback', downloads: 'Downloads', site: 'Website (GA4)' };
    $('status').innerHTML = Object.entries(snap.status || {}).map(([k, v]) => {
      const cls = v.startsWith('ok') ? 'st-ok' : v.startsWith('not connected') ? 'st-off' : 'st-bad';
      return `<li class="${cls}"><b>${esc(names[k] || k)}</b>${esc(v.replace(/^ok: /, ''))}</li>`;
    }).join('');
  }

  // ---------- access ----------
  async function loadPeople() {
    const r = await api('/people');
    const people = r.body.people || [];
    $('people').innerHTML = people.map((p) => `<tr><td>${esc(p.email)}</td><td>${esc(p.role)}</td><td class="n">${p.role === 'owner' || p.email === me.email ? '' : `<button class="dash-btn ghost small" data-remove="${esc(p.email)}" type="button">Remove</button>`}</td></tr>`).join('');
  }
  $('access-btn').addEventListener('click', async () => { $('access-msg').textContent = ''; await loadPeople(); $('access').showModal(); });
  $('people').addEventListener('click', async (e) => {
    const email = e.target.dataset?.remove; if (!email) return;
    await api('/people', { method: 'POST', body: JSON.stringify({ email, role: 'none' }) });
    $('access-msg').textContent = `Removed ${email}.`; loadPeople();
  });
  $('add-person').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const r = await api('/people', { method: 'POST', body: JSON.stringify({ email: f.get('email'), role: f.get('role') }) });
    $('access-msg').textContent = r.body.ok ? `Added ${f.get('email')}. They can now sign in at highturtle.com/dashboard/index.html.` : r.body.error === 'owner_fixed' ? 'That person is an owner already.' : 'Please enter a valid email address.';
    if (r.body.ok) { e.target.reset(); loadPeople(); }
  });

  start();
})();

// Private funnel dashboard, served only to people signed in (see funnel/src/pages.mjs). Data comes from
// /api/dashboard/* (HttpOnly session cookie).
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

  // ---------- session ----------
  // Signed-out visitors are sent to /login.html instead of this page, so /me is signed in here unless the session
  // ended a moment ago; then load the address again and the server sends them to log in.
  async function start() {
    const r = await api('/me');
    me = r.body;
    if (!me.signedIn) { location.replace('/dashboard/'); return; }
    $('who').textContent = me.email; $('who').hidden = false; $('logout').hidden = false;
    if (me.role === 'owner' || me.role === 'admin') $('access-btn').hidden = false;
    $('tabs').hidden = false;
    await load();
    showTab();
    // Back from "Exclude this browser" / "Count it again" (Access panel): say what changed, once.
    const ex = new URLSearchParams(location.search).get('excluded');
    if (ex === '1' || ex === '0') {
      history.replaceState(null, '', location.pathname + location.hash);
      const n = document.createElement('p');
      n.className = 'dash-note'; n.setAttribute('role', 'status');
      n.textContent = ex === '1' ? 'This browser is now left out of visits, downloads and checkouts on turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co.'
        : 'This browser is counted again on turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co.';
      $('app').prepend(n);
    }
  }

  $('logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }); location.replace('/'); });

  // ---------- data ----------
  async function load() {
    const r = await api('/data');
    if (r.status === 401) { location.replace('/dashboard/'); return; }
    snap = r.body;
    $('app').hidden = false;
    if (snap.empty) { $('updated').textContent = 'No data yet. Press Refresh data.'; return; }
    const sel = $('f-app');
    sel.innerHTML = '<option value="all">All apps</option>' + snap.apps.map((a) => `<option value="${esc(a.slug)}">${esc(a.name)}</option>`).join('');
    const m = $('f-metric');
    m.innerHTML = METRICS.map((x, i) => `<option value="${i}">${esc(x.label)}</option>`).join('');
    m.value = '3';
    $('updated').textContent = 'Updated ' + new Date(snap.generatedAt).toLocaleString() + (snap.countFrom ? ` · counting from ${snap.countFrom}` : '');
    $('ex-app').innerHTML = sel.innerHTML;
    $('vd-app').innerHTML = sel.innerHTML;
    const tests = snap.experiments || [];
    $('ex-test').innerHTML = '<option value="all">All tests and traffic</option>' + tests.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.name)}</option>`).join('') + '<option value="none">Not in a test</option>';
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
    $('updated').textContent = 'Updated ' + new Date(snap.generatedAt).toLocaleString() + (snap.countFrom ? ` · counting from ${snap.countFrom}` : '');
    render();
  });
  for (const id of ['f-app', 'f-range', 'f-metric']) $(id).addEventListener('change', render);

  const METRICS = [
    { key: 'visits', label: 'Site visits' },
    { key: 'visits_mobile', label: 'Site visits on phones' },
    { key: 'video_views', label: 'Video views' },
    { key: 'downloads_requested', label: 'Downloads' },
    { key: 'link_requests', label: 'Links emailed (phones)' },
    { key: 'checkout_opened', label: 'Checkouts opened' },
    { key: 'paid_new', label: 'Paid orders' },
    { key: 'net_cents', label: 'Net revenue', money: true },
    { key: 'refunds', label: 'Refunds' },
    { key: 'active_installs', label: 'Active installs' },
    { key: 'trials', label: 'Active trials' },
    { key: 'trials_started', label: 'Trials started' },
    { key: 'feedback', label: 'Feedback received' },
  ];

  const apps = () => { const a = $('f-app').value; return a === 'all' ? snap.apps.map((x) => x.slug) : [a]; };
  const days = () => snap.days.slice(-Number($('f-range').value));
  const SNAPSHOT_FIELDS = ['visits', 'ad_clicks', 'visits_mobile', 'visits_engaged', 'active_installs', 'trials', 'paid_installs', 'errors'];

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

  // ---------- where each number comes from ----------
  // A number links to the page it comes from. Google Ads, Reddit Ads and Paddle open on the account last used there.
  const YT = 'https://studio.youtube.com';
  const SOURCES = {
    ga4: { name: 'Google Analytics', url: () => `https://analytics.google.com/analytics/web/${snap.ga4Property ? `#/p${snap.ga4Property}/reports/intelligenthome` : ''}` },
    google: { name: 'Google Ads', url: () => 'https://ads.google.com/aw/campaigns' },
    reddit: { name: 'Reddit Ads', url: () => 'https://ads.reddit.com/' },
    paddle: { name: 'Paddle', url: () => 'https://vendors.paddle.com/transactions-v2' },
    subs: { name: 'Paddle', url: () => 'https://vendors.paddle.com/subscriptions-v2' },
  };
  const out = (url, text, title, cls = 'src') => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(title)} (opens in a new tab)">${text}</a>`;
  const from = (key, text) => (text === '–' ? text : out(SOURCES[key].url(), text, `From ${SOURCES[key].name}`));
  const openSource = (key) => out(SOURCES[key].url(), `${SOURCES[key].name} ↗`, `Open ${SOURCES[key].name}`);
  // Downloads are our own count: the closest page is their split by channel and link tag on the Experiments tab.
  const byTag = (text, app, range) => `<a class="src" href="#experiments" data-app="${esc(app)}" data-range="${esc(range)}" title="Counted by our own download links. Shows them by channel and test.">${text}</a>`;
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[data-range]');
    if (!a) return;
    $('ex-app').value = a.dataset.app; $('ex-range').value = a.dataset.range; $('ex-test').value = 'all'; $('ex-group').value = 'all';
  });

  // ---------- tabs ----------
  function showTab() {
    const tab = { '#feedback': 'feedback', '#newsletter': 'newsletter', '#experiments': 'experiments', '#support': 'support', '#aispend': 'aispend', '#videos': 'videos' }[location.hash] || 'funnel';
    $('view-funnel').hidden = tab !== 'funnel';
    $('view-experiments').hidden = tab !== 'experiments';
    $('view-videos').hidden = tab !== 'videos';
    $('view-feedback').hidden = tab !== 'feedback';
    $('view-newsletter').hidden = tab !== 'newsletter';
    $('view-support').hidden = tab !== 'support';
    $('view-aispend').hidden = tab !== 'aispend';
    for (const a of document.querySelectorAll('#tabs a')) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    document.title = { feedback: 'Feedback', support: 'Support', aispend: 'AI spend', newsletter: 'Newsletter', funnel: 'Funnel', experiments: 'Experiments', videos: 'Videos' }[tab] + ' dashboard · High Turtle';
    if (tab === 'experiments' && snap && !snap.empty) renderExperiments();
    if (tab === 'videos' && snap && !snap.empty) renderVideos();
    if (tab === 'feedback') loadFeedback();
    if (tab === 'newsletter') loadNewsletter();
    if (tab === 'support') loadSupport();
    if (tab === 'aispend') loadAiSpend();
  }
  window.addEventListener('hashchange', showTab);

  // ---------- feedback ----------
  // All feedback is fetched once (it is not in the snapshot), then filtered and sorted here.
  let fbItems = null; let fbTruncated = false; let fbLoading = false;
  const fbSort = { key: 'date', dir: -1 };
  const SITE_NAMES = { 'turtlebox-site': 'turtlebox.studio', 'highturtle-site': 'highturtle.com' };
  const appName = (a) => snap?.apps?.find((x) => x.slug === a)?.name || SITE_NAMES[a] || a;
  const fbType = (f) => f.category || (f.message || f.subject ? 'other' : 'rating');
  const FB_TYPES = { failed_file: 'Failed statement' };
  const fbTypeName = (f) => FB_TYPES[fbType(f)] || fbType(f);
  const fbRating = (f) => { const r = Number(f.rating); return r >= 1 && r <= 5 ? Math.round(r) : 0; };
  const fbText = (f) => [f.subject, f.message].filter(Boolean).join(' — ');
  // A failed-file report is one "label: value" a line under a fixed first line: shown as a list of its details.
  const fbDetails = (f) => {
    if (f.category !== 'failed_file') return null;
    const rows = []; const lines = String(f.message || '').split('\n').slice(1);
    for (const l of lines) {
      const m = /^(Where it's from|What went wrong|Kind of file|Pages|Lines|Headings are on line|Headings Golden knows|Other headings|Words Golden knows): (.*)$/.exec(l);
      if (m) rows.push([m[1], m[2]]); else if (rows.length) rows[rows.length - 1][1] += `\n${l}`; else return null;
    }
    return rows.length ? rows : null;
  };
  const dayOf = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  async function loadFeedback(force) {
    if ((fbItems && !force) || fbLoading) return;
    fbLoading = true;
    $('fb-table').innerHTML = '<p class="dash-empty">Loading…</p>';
    const r = await api('/feedback?app=all&days=all');
    fbLoading = false;
    if (r.status === 401) { location.replace('/dashboard/'); return; }
    if (r.status !== 200) { $('fb-table').innerHTML = '<p class="dash-empty">Could not load feedback. Try Reload.</p>'; return; }
    fbItems = r.body.items || []; fbTruncated = !!r.body.truncated;
    const sel = $('fb-app'); const keep = sel.value || 'all';
    const slugs = [...new Set([...(snap?.apps || []).map((x) => x.slug), ...fbItems.map((f) => f.app)])];
    sel.innerHTML = '<option value="all">All apps and sites</option>' + slugs.map((a) => `<option value="${esc(a)}">${esc(appName(a))}</option>`).join('');
    sel.value = slugs.includes(keep) ? keep : 'all';
    fillVersions();
    renderFeedback();
  }

  // Versions offered are the ones seen for the chosen app, newest first.
  const verKey = (v) => String(v).split(/[.\-+]/).map((p) => (/^\d+$/.test(p) ? p.padStart(6, '0') : p)).join('.');
  function fillVersions() {
    const app = $('fb-app').value; const sel = $('fb-version'); const keep = sel.value || 'all';
    const vs = [...new Set(fbItems.filter((f) => app === 'all' || f.app === app).map((f) => f.appVersion).filter(Boolean))]
      .sort((a, b) => (verKey(a) < verKey(b) ? 1 : -1));
    const label = (v) => (app === 'all' ? `${v} (${[...new Set(fbItems.filter((f) => f.appVersion === v).map((f) => appName(f.app)))].join(', ')})` : v);
    sel.innerHTML = '<option value="all">All versions</option>' + vs.map((v) => `<option value="${esc(v)}">${esc(label(v))}</option>`).join('') + '<option value="none">No version</option>';
    sel.value = vs.includes(keep) || keep === 'none' ? keep : 'all';
  }

  function fbFiltered() {
    const app = $('fb-app').value; const version = $('fb-version').value; const type = $('fb-type').value; const rating = $('fb-rating').value;
    const range = $('fb-range').value; const q = $('fb-q').value.trim().toLowerCase(); const needEmail = $('fb-email').checked;
    const showSpam = $('fb-spam').checked; const showTeam = $('fb-team').checked;
    let from = ''; let to = '';
    if (range === 'custom') { from = $('fb-from').value; to = $('fb-to').value; }
    else if (range !== 'all') from = dayOf(new Date(Date.now() - (Number(range) - 1) * 86400000).toISOString());
    return fbItems.filter((f) => {
      if (!showSpam && f.status === 'spam') return false; // link-heavy website messages the service marked as spam
      if (!showTeam && f.team) return false; // sent with the email of someone on the Access list
      if (app !== 'all' && f.app !== app) return false;
      if (version !== 'all' && (version === 'none' ? f.appVersion : f.appVersion !== version)) return false;
      if (type !== 'all' && fbType(f) !== type) return false;
      const r = fbRating(f);
      if (rating === 'none' ? r : rating === 'low' ? !(r >= 1 && r <= 2) : rating === 'high' ? r < 4 : rating !== 'all' && r !== Number(rating)) return false;
      const d = dayOf(f.createdAt);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (needEmail && !f.email) return false;
      if (q && !`${f.subject || ''} ${f.message || ''} ${f.email || ''} ${f.appVersion || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  const FB_COLS = [
    { key: 'date', label: 'Date', val: (f) => f.createdAt },
    { key: 'app', label: 'App', val: (f) => appName(f.app).toLowerCase() },
    { key: 'type', label: 'Type', val: (f) => fbTypeName(f).toLowerCase() },
    { key: 'rating', label: 'Rating', val: fbRating },
    { key: 'text', label: 'Feedback', val: (f) => fbText(f).toLowerCase() },
    { key: 'email', label: 'Reply email', val: (f) => (f.email || '').toLowerCase() },
    { key: 'version', label: 'Version', val: (f) => `${f.appVersion || ''} ${f.platform || ''}`.trim() },
  ];

  // Daily counts of files an app couldn't read, by kind and reason. The words match the ones in the app.
  const FILE_KINDS = { PDF: 'PDF', PICTURE: 'Picture', CSV: 'CSV spreadsheet', OFX: 'OFX or QFX bank download', FILE: 'Another kind' };
  const FILE_REASONS = {
    NO_DATE_COLUMN: 'No date column found', NO_AMOUNT_COLUMN: 'No amount column found', BAD_DATE: "A date couldn't be read",
    BAD_AMOUNT: "An amount couldn't be read", NOT_TRANSACTIONS: 'Not read as a list of transactions', SEVERAL_ACCOUNTS: 'Several accounts in one file',
    NOT_OFX: 'Not read as a bank download', EMPTY: 'Empty file', TOO_BIG: 'Over 25 MB', CANNOT_OPEN: "Couldn't be opened", DAMAGED: 'Looks damaged',
    LOCKED: 'Locked with a password', NO_TEXT: 'No text found', NOT_RECOGNIZED: 'Not recognized as a statement or form',
    NO_LINES: 'A statement with no transactions read', OTHER: 'Another reason',
  };
  function renderUnread() {
    const app = $('fb-app').value || 'all';
    const rows = Object.entries(snap?.unread || {}).filter(([a]) => app === 'all' || a === app)
      .flatMap(([a, list]) => list.map((u) => ({ ...u, app: a }))).sort((x, y) => y.last30 - x.last30);
    if (!rows.length) { $('unread').innerHTML = '<p class="dash-empty">No failed files counted in the last 30 days. Counts start with the Golden version that sends them.</p>'; return; }
    $('unread').innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>App</th><th>Kind of file</th><th>What went wrong</th><th class="n">Last 7 days</th><th class="n">Last 30 days</th><th class="n">Last day</th></tr></thead><tbody>${rows.map((u) => `<tr><td>${esc(appName(u.app))}</td><td>${esc(FILE_KINDS[u.kind] || u.kind)}</td><td>${esc(FILE_REASONS[u.reason] || u.reason)}</td><td class="n">${num(u.last7)}</td><td class="n">${num(u.last30)}</td><td class="n">${esc(u.lastDay)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function renderFeedback() {
    renderUnread();
    if (!fbItems) return;
    const list = fbFiltered();
    const col = FB_COLS.find((c) => c.key === fbSort.key);
    list.sort((x, y) => {
      const a = col.val(x); const b = col.val(y);
      const c = (a === b ? 0 : a < b ? -1 : 1) * fbSort.dir;
      return c || (x.createdAt < y.createdAt ? 1 : -1);
    });
    const rated = list.filter(fbRating);
    const avg = rated.length ? (rated.reduce((n, f) => n + fbRating(f), 0) / rated.length).toFixed(1) : null;
    const issues = list.filter((f) => fbType(f) === 'issue').length;
    $('fb-count').textContent = `${num(list.length)} of ${num(fbItems.length)}${fbTruncated ? ' (oldest not loaded)' : ''}`;
    const dist = [5, 4, 3, 2, 1].map((n) => {
      const c = rated.filter((f) => fbRating(f) === n).length;
      const w = rated.length ? Math.round((100 * c) / rated.length) : 0;
      return `<button type="button" class="fbx-dist" data-rating="${n}" title="Show ${n}-star feedback"><span>${n}★</span><span class="fbx-bar"><i style="width:${w}%"></i></span><span class="n">${num(c)}</span></button>`;
    }).join('');
    $('fb-summary').innerHTML = `<div class="fbx-stats"><div><div class="k">Shown</div><div class="v">${num(list.length)}</div></div><div><div class="k">Average rating</div><div class="v">${avg ? avg + ' / 5' : '–'}</div><div class="s">${num(rated.length)} rated</div></div><div><div class="k">Issue reports</div><div class="v">${num(issues)}</div></div></div><div class="fbx-dists">${dist}</div>`;
    if (!list.length) { $('fb-table').innerHTML = `<p class="dash-empty">${fbItems.length ? 'No feedback matches these filters.' : 'No feedback yet.'}</p>`; return; }
    const head = FB_COLS.map((c) => {
      const on = fbSort.key === c.key;
      const aria = on ? ` aria-sort="${fbSort.dir > 0 ? 'ascending' : 'descending'}"` : '';
      return `<th scope="col"${aria} class="fbx-${c.key}"><button type="button" data-sort="${c.key}">${esc(c.label)}<span class="fbx-arrow" aria-hidden="true">${on ? (fbSort.dir > 0 ? '▲' : '▼') : ''}</span></button></th>`;
    }).join('');
    const rows = list.map((f) => {
      const r = fbRating(f);
      const t = fbType(f);
      const details = fbDetails(f);
      const d = new Date(f.createdAt);
      const mail = f.email ? `<a href="mailto:${encodeURIComponent(f.email).replace(/%40/g, '@')}?subject=${encodeURIComponent('Re: your ' + appName(f.app) + ' feedback')}">${esc(f.email)}</a>` : '<span class="dash-note">–</span>';
      const text = (f.subject ? `<div class="fb-subject">${esc(f.subject)}</div>` : '') + (details ? `<dl class="fb-details">${details.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : f.message ? `<div class="fb-msg">${esc(f.message)}</div>` : '') || '<span class="dash-note">Rating only</span>';
      return `<tr><td class="fbx-date"><span title="${esc(d.toLocaleString())}">${esc(d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))}</span><div class="dash-note">${esc(d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</div></td>`
        + `<td>${esc(appName(f.app))}</td>`
        + `<td><span class="fb-tag ${t === 'issue' || t === 'failed_file' ? 'issue' : ''}">${esc(fbTypeName(f))}</span></td>`
        + `<td class="fbx-rating">${r ? `<span class="fb-stars" aria-label="${r} out of 5">${'★'.repeat(r)}<span class="fbx-dim">${'★'.repeat(5 - r)}</span></span>` : '<span class="dash-note">–</span>'}</td>`
        + `<td class="fbx-text">${text}</td>`
        + `<td class="fbx-email">${mail}</td>`
        + `<td class="dash-note">${[f.appVersion, f.platform].filter(Boolean).map(esc).join('<br>') || '–'}</td></tr>`;
    }).join('');
    $('fb-table').innerHTML = `<table class="dash-table fbx-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  $('fb-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sort]'); if (!b) return;
    const k = b.dataset.sort;
    if (fbSort.key === k) fbSort.dir = -fbSort.dir; else { fbSort.key = k; fbSort.dir = k === 'date' || k === 'rating' ? -1 : 1; }
    renderFeedback();
  });
  $('fb-summary').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-rating]'); if (!b) return;
    $('fb-rating').value = $('fb-rating').value === b.dataset.rating ? 'all' : b.dataset.rating; renderFeedback();
  });
  $('fb-app').addEventListener('change', fillVersions);
  for (const id of ['fb-app', 'fb-version', 'fb-type', 'fb-rating', 'fb-email', 'fb-spam', 'fb-team', 'fb-from', 'fb-to']) $(id).addEventListener('change', renderFeedback);
  $('fb-q').addEventListener('input', renderFeedback);
  $('fb-range').addEventListener('change', () => { $('fb-custom').hidden = $('fb-range').value !== 'custom'; renderFeedback(); });
  $('fb-reset').addEventListener('click', () => {
    $('fb-app').value = 'all'; fillVersions(); $('fb-version').value = 'all'; $('fb-type').value = 'all'; $('fb-rating').value = 'all'; $('fb-range').value = 'all';
    $('fb-from').value = ''; $('fb-to').value = ''; $('fb-q').value = ''; $('fb-email').checked = false; $('fb-spam').checked = false; $('fb-team').checked = false; $('fb-custom').hidden = true;
    renderFeedback();
  });
  $('fb-failed').addEventListener('click', () => { $('fb-type').value = 'failed_file'; renderFeedback(); $('fb-table').scrollIntoView({ block: 'nearest' }); });
  $('fb-reload').addEventListener('click', () => loadFeedback(true));
  $('fb-csv').addEventListener('click', () => {
    if (!fbItems) return;
    const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const cols = ['createdAt', 'app', 'type', 'rating', 'subject', 'message', 'email', 'appVersion', 'platform', 'source', 'id'];
    const lines = [cols.join(',')].concat(fbFiltered().map((f) => cols.map((c) => cell(c === 'type' ? fbTypeName(f) : c === 'app' ? appName(f.app) : c === 'rating' ? fbRating(f) || '' : f[c])).join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `feedback-${dayOf(new Date().toISOString())}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // ---------- AI spend ----------
  let aiData = null; let aiLoading = false;
  const usd = (v) => '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  async function loadAiSpend(force) {
    if ((aiData && !force) || aiLoading) return;
    aiLoading = true;
    $('ai-table').innerHTML = '<p class="dash-empty">Loading…</p>';
    const r = await api('/ai-spend');
    aiLoading = false;
    if (r.status === 401) { location.replace('/dashboard/'); return; }
    if (r.status !== 200) { $('ai-table').innerHTML = '<p class="dash-empty">Could not load AI spend. Try Reload.</p>'; return; }
    aiData = r.body;
    renderAiSpend();
  }
  function renderAiSpend() {
    const d = aiData; const m = d.month;
    const pool = d.pool ? `${usd(d.pool.usedUsd)}${d.pool.capUsd ? ` of ${usd(d.pool.capUsd)}` : ''} used this month` : 'none used yet this month';
    $('ai-summary').innerHTML = `<div class="dash-tiles">${[[usd(d.today),'Today'],[usd(m.usd),'This month'],[usd(m.byKind.trial),'Free trials, this month'],[usd(m.byKind.paid),'Subscribers, this month']].map(([v, k]) => `<div class="dash-tile"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div><p class="dash-note">Free trial pool: ${esc(pool)}. CeeVee ${usd(m.byApp.ceevee)}, Golden ${usd(m.byApp.golden)} this month.</p>`;
    $('ai-count').textContent = 'Last 30 days';
    const rows = d.days.filter((x) => x.credits > 0);
    if (!rows.length) { $('ai-table').innerHTML = '<p class="dash-empty">No AI use yet.</p>'; return; }
    const c = (x, k) => `<td class="n">${x.cells[k].calls ? usd(x.cells[k].usd) : '–'}</td>`;
    $('ai-table').innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Day</th><th class="n">CeeVee trial</th><th class="n">CeeVee paid</th><th class="n">Golden trial</th><th class="n">Golden paid</th><th class="n">Calls</th><th class="n">Total</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${esc(x.day)}</td>${c(x, 'ceevee_trial')}${c(x, 'ceevee_paid')}${c(x, 'golden_trial')}${c(x, 'golden_paid')}<td class="n">${num(x.calls)}</td><td class="n">${usd(x.usd)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  document.addEventListener('click', (e) => { if (e.target?.id === 'ai-reload') loadAiSpend(true); });

  // ---------- support ----------
  // Mail from the support address (see support/). Text is escaped everywhere it is shown; nothing in a message is opened.
  let spItems = null; let spLoading = false; let spOpen = null;
  async function loadSupport(force) {
    if ((spItems && !force) || spLoading) return;
    spLoading = true;
    $('sp-table').innerHTML = '<p class="dash-empty">Loading…</p>';
    const r = await api('/support');
    spLoading = false;
    if (r.status === 401) { location.replace('/dashboard/'); return; }
    if (r.status !== 200) { $('sp-table').innerHTML = '<p class="dash-empty">Could not load support mail. Try Reload.</p>'; return; }
    spItems = r.body.items || [];
    renderSupport();
  }
  // Message text with web addresses made clickable. Only http and https, never an address with a user name or password in
  // it (a phishing trick), always opened in a new tab without referrer, and the real host is shown next to the link.
  function linkify(text) {
    return String(text ?? '').split(/(https?:\/\/[^\s<>"'`]+)/gi).map((part, i) => {
      if (i % 2 === 0) return esc(part);
      const m = /^(.*?)([.,;:!?)\]}]*)$/.exec(part);
      let u; try { u = new URL(m[1]); } catch { return esc(part); }
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return esc(part);
      const shown = m[1].length > 90 ? m[1].slice(0, 87) + '…' : m[1];
      return `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer nofollow">${esc(shown)}</a> <span class="sp-host">[${esc(u.hostname)}]</span>${esc(m[2])}`;
    }).join('');
  }
  function groupLink(m) {
    // Messages stored before the group name was recorded come from the one support group.
    const slug = m.groupSlug || 'turtlebox';
    if (!/^[A-Za-z0-9._-]{1,60}$/.test(slug)) return '';
    const base = `https://groups.google.com/g/${slug}`;
    return `<a class="dash-btn ghost small" href="${base}/search?q=${encodeURIComponent('"' + m.subject.replace(/^(re|fwd?):\s*/i, '').slice(0, 100) + '"')}" target="_blank" rel="noopener noreferrer">Find in the group</a>`;
  }
  function spFiltered() {
    const st = $('sp-status').value; const q = $('sp-q').value.trim().toLowerCase();
    return spItems.filter((m) => (st === 'all' ? true : st === 'open' ? m.status !== 'handled' : m.status === st)
      && (!q || [m.subject, m.text, m.fromName, m.fromEmail].join(' ').toLowerCase().includes(q)));
  }
  function renderSupport() {
    if (!spItems) return;
    const fresh = spItems.filter((m) => m.status === 'new').length;
    $('sp-badge').hidden = !fresh; $('sp-badge').textContent = fresh;
    const cnt = (st) => spItems.filter((m) => m.status === st).length;
    for (const [v, label, n] of [['open', 'Needs attention', spItems.length - cnt('handled')], ['handled', 'Handled', cnt('handled')], ['spam', 'Spam', cnt('spam')], ['all', 'All', spItems.length]]) {
      const o = $('sp-status').querySelector(`option[value="${v}"]`); if (o) o.textContent = `${label} (${n})`;
    }
    const list = spFiltered();
    $('sp-count').textContent = `${num(list.length)} of ${num(spItems.length)}`;
    if (!list.length) { $('sp-table').innerHTML = `<p class="dash-empty">${spItems.length ? 'Nothing matches.' : 'No support mail yet.'}</p>`; return; }
    const canEdit = me && (me.role === 'owner' || me.role === 'admin');
    const rows = list.map((m) => {
      const d = new Date(m.receivedAt); const open = spOpen === m.id;
      const who = esc(m.fromName || m.fromEmail || '(unknown)');
      let detail = '';
      if (open) {
        const to = m.replyTo || m.fromEmail;
        const reply = to ? `<a class="dash-btn small" href="mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(/^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject)}">Reply</a>` : '';
        const att = (m.attachments || []).length ? `<p class="dash-note">Attachments (not opened): ${m.attachments.map((a) => esc(a.name) + ' (' + Math.max(1, Math.round(a.size / 1024)) + ' KB)').join(', ')}</p>` : '';
        const btn = (st, label) => canEdit ? `<button class="dash-btn ghost small" type="button" data-set="${esc(m.id)}" data-status="${st}">${label}</button>` : '';
        detail = `<tr class="sp-detail"><td colspan="4"><div class="dash-note">From ${esc(m.fromName)} &lt;${esc(m.fromEmail)}&gt;${m.sentAt ? ' · sent ' + esc(m.sentAt) : ''}${m.handledBy ? ' · handled by ' + esc(m.handledBy) : ''}</div><pre class="sp-text">${m.text ? linkify(m.text) : '(no text)'}${m.truncated ? '\n… (cut)' : ''}</pre>${att}<div class="sp-actions">${reply}${groupLink(m)}${m.status === 'handled' ? btn('new', 'Reopen') : btn('handled', 'Mark handled')}${m.status === 'spam' ? btn('new', 'Not spam') : btn('spam', 'Mark spam')}</div></td></tr>`;
      }
      return `<tr class="sp-row${m.status === 'new' ? ' sp-new' : ''}" data-open="${esc(m.id)}" tabindex="0"><td class="fbx-date">${esc(d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}<div class="dash-note">${esc(d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</div></td><td>${who}</td><td class="fbx-text"><div class="fb-subject">${esc(m.subject)}</div>${open ? '' : `<div class="fb-msg">${esc((m.text || '').slice(0, 160))}</div>`}</td><td><span class="fb-tag ${m.status === 'new' ? 'issue' : ''}">${esc(m.status)}</span></td></tr>${detail}`;
    }).join('');
    $('sp-table').innerHTML = `<table class="dash-table fbx-table"><thead><tr><th>Received</th><th>From</th><th>Subject</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  $('sp-table').addEventListener('click', async (e) => {
    const set = e.target.closest('button[data-set]');
    if (set) {
      set.disabled = true;
      const r = await api('/support/status', { method: 'POST', body: JSON.stringify({ id: set.dataset.set, status: set.dataset.status }) });
      if (r.status === 200) { const m = spItems.find((x) => x.id === set.dataset.set); if (m) m.status = set.dataset.status; renderSupport(); } else { set.disabled = false; set.textContent = 'Failed, retry'; }
      return;
    }
    if (e.target.closest('a,pre,.sp-detail')) return;
    const row = e.target.closest('tr[data-open]'); if (!row) return;
    spOpen = spOpen === row.dataset.open ? null : row.dataset.open; renderSupport();
  });
  $('sp-table').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-open]')) { e.preventDefault(); e.target.click(); } });
  $('sp-status').addEventListener('change', renderSupport);
  $('sp-q').addEventListener('input', renderSupport);
  $('sp-reload').addEventListener('click', () => loadSupport(true));

  // ---------- newsletter ----------
  let nlItems = null; let nlLoading = false;
  const nlSort = { key: 'date', dir: -1 };
  const NL_STATUS = { subscribed: 'Subscribed', pending: 'Waiting for confirmation', unsubscribed: 'Unsubscribed', expired: 'Never confirmed', waiting: 'Waiting list' };
  async function loadNewsletter(force) {
    if ((nlItems && !force) || nlLoading) return;
    nlLoading = true;
    $('nl-table').innerHTML = '<p class="dash-empty">Loading…</p>';
    const r = await api('/newsletter');
    nlLoading = false;
    if (r.status === 401) { location.replace('/dashboard/'); return; }
    if (r.status !== 200) { $('nl-table').innerHTML = '<p class="dash-empty">Could not load the list. Try Reload.</p>'; return; }
    nlItems = r.body.items || [];
    const sel = $('nl-source'); const keep = sel.value;
    const srcs = [...new Set(nlItems.map((x) => x.source).filter(Boolean))].sort();
    sel.innerHTML = '<option value="all">All sources</option>' + srcs.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
    sel.value = srcs.includes(keep) ? keep : 'all';
    renderNewsletter();
  }
  function nlFiltered() {
    const st = $('nl-status').value; const src = $('nl-source').value; const range = $('nl-range').value; const q = $('nl-q').value.trim().toLowerCase();
    const from = range === 'all' ? '' : new Date(Date.now() - Number(range) * 86400000).toISOString();
    return nlItems.filter((x) => (st === 'all' || x.status === st) && (src === 'all' || x.source === src)
      && (!from || (x.date || '') >= from) && (!q || x.email.includes(q)));
  }
  const NL_COLS = [
    { key: 'email', label: 'Email', val: (x) => x.email },
    { key: 'status', label: 'Status', val: (x) => x.status },
    { key: 'source', label: 'Source', val: (x) => x.source || '' },
    { key: 'date', label: 'Signed up', val: (x) => x.date || '' },
  ];
  function renderNewsletter() {
    if (!nlItems) return;
    const list = nlFiltered();
    const col = NL_COLS.find((c) => c.key === nlSort.key);
    list.sort((x, y) => { const a = col.val(x); const b = col.val(y); return ((a === b ? 0 : a < b ? -1 : 1) * nlSort.dir) || (x.email < y.email ? -1 : 1); });
    const n = (st) => nlItems.filter((x) => x.status === st).length;
    $('nl-summary').innerHTML = ['subscribed', 'pending', 'unsubscribed', 'expired'].map((st) =>
      `<button type="button" class="nl-stat" data-status="${st}"><div class="k">${esc(NL_STATUS[st])}</div><div class="v">${num(n(st))}</div></button>`).join('');
    $('nl-count').textContent = `${num(list.length)} shown`;
    if (!list.length) { $('nl-table').innerHTML = `<p class="dash-empty">${nlItems.length ? 'Nobody matches these filters.' : 'No signups yet.'}</p>`; return; }
    const head = NL_COLS.map((c) => {
      const on = nlSort.key === c.key;
      return `<th scope="col"${on ? ` aria-sort="${nlSort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${c.key}">${esc(c.label)}<span class="fbx-arrow" aria-hidden="true">${on ? (nlSort.dir > 0 ? '▲' : '▼') : ''}</span></button></th>`;
    }).join('');
    const rows = list.map((x) => {
      const d = x.date ? new Date(x.date) : null;
      return `<tr><td class="fbx-email">${esc(x.email)}</td><td><span class="fb-tag nl-${esc(x.status)}">${esc(NL_STATUS[x.status] || x.status)}</span></td><td>${esc(x.source || '')}</td>`
        + `<td class="fbx-date">${d ? `<span title="${esc(d.toLocaleString())}">${esc(d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))}</span>` : '–'}</td></tr>`;
    }).join('');
    $('nl-table').innerHTML = `<table class="dash-table fbx-table nl-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
  }
  $('nl-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sort]'); if (!b) return;
    const k = b.dataset.sort;
    if (nlSort.key === k) nlSort.dir = -nlSort.dir; else { nlSort.key = k; nlSort.dir = k === 'date' ? -1 : 1; }
    renderNewsletter();
  });
  $('nl-summary').addEventListener('click', (e) => { const b = e.target.closest('button[data-status]'); if (b) { $('nl-status').value = b.dataset.status; renderNewsletter(); } });
  for (const id of ['nl-status', 'nl-source', 'nl-range']) $(id).addEventListener('change', renderNewsletter);
  $('nl-q').addEventListener('input', renderNewsletter);
  $('nl-reload').addEventListener('click', () => loadNewsletter(true));
  $('nl-copy').addEventListener('click', async () => {
    if (!nlItems) return;
    const b = $('nl-copy');
    try { await navigator.clipboard.writeText(nlFiltered().map((x) => x.email).join('\n')); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed'; }
    setTimeout(() => { b.textContent = 'Copy addresses'; }, 1500);
  });
  $('nl-csv').addEventListener('click', () => {
    if (!nlItems) return;
    const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const lines = ['email,status,source,signed_up'].concat(nlFiltered().map((x) => [x.email, x.status, x.source, x.date].map(cell).join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `newsletter-${dayOf(new Date().toISOString())}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function render() {
    renderTiles(); renderFunnel(); renderTrend(); renderByApp(); renderSources(); renderFeatures(); renderBoards(); renderUnread(); renderCohorts(); renderSubs(); renderStatus();
    if (!$('view-experiments').hidden) renderExperiments();
    if (!$('view-videos').hidden) renderVideos();
  }

  // ---------- experiments: funnel by channel, test and variant ----------
  const AF = ['impressions', 'clicks', 'cost_cents', 'visits', 'visits_mobile', 'visits_engaged', 'downloads', 'links', 'checkouts', 'paid', 'net_cents'];
  // Sum attribution rows for the given apps and days (and an optional row filter) into groups by key(row).
  function attrGroups(appList, dayList, key, keep = () => true) {
    const ds = new Set(dayList); const as = new Set(appList); const out = new Map();
    for (const r of snap.attribution || []) {
      if (!as.has(r.app) || !ds.has(r.date) || !keep(r)) continue;
      const k = key(r);
      let g = out.get(k);
      if (!g) { g = { key: k, channel: r.channel, test: r.test, variant: r.variant }; for (const f of AF) g[f] = 0; out.set(k, g); }
      for (const f of AF) g[f] += r[f] || 0;
    }
    return [...out.values()];
  }
  // Rates for one group. Download rate uses visits when GA4 has them, else ad clicks.
  function rates(g) {
    const base = g.visits || g.clicks;
    return {
      ctr: g.impressions ? g.clicks / g.impressions : null,
      download_per_impression: g.impressions ? g.downloads / g.impressions : null,
      download_rate: base ? g.downloads / base : null,
      cost_per_download: g.cost_cents && g.downloads ? g.cost_cents / g.downloads : null,
      sale_rate: g.downloads ? g.paid / g.downloads : null,
      cost_per_sale: g.cost_cents && g.paid ? g.cost_cents / g.paid : null,
    };
  }
  const rate = (v, digits = 1) => (v == null ? '–' : (Math.round(v * 100 * 10 ** digits) / 10 ** digits).toLocaleString('en-US') + '%');
  const METRIC_INFO = {
    ctr: { label: 'Click-through', fmt: (g) => rate(rates(g).ctr, 2), val: (g) => rates(g).ctr, better: 1 },
    download_per_impression: { label: 'Downloads per 1,000 impressions', fmt: (g) => (rates(g).download_per_impression == null ? '–' : (rates(g).download_per_impression * 1000).toFixed(1)), val: (g) => rates(g).download_per_impression, better: 1 },
    download_rate: { label: 'Download rate', fmt: (g) => rate(rates(g).download_rate), val: (g) => rates(g).download_rate, better: 1 },
    cost_per_download: { label: 'Cost per download', fmt: (g) => money(rates(g).cost_per_download == null ? null : Math.round(rates(g).cost_per_download)), val: (g) => rates(g).cost_per_download, better: -1 },
    trial_to_paid: { label: 'Sales per download', fmt: (g) => rate(rates(g).sale_rate), val: (g) => rates(g).sale_rate, better: 1 },
    downloads: { label: 'Downloads', fmt: (g) => num(g.downloads), val: (g) => g.downloads, better: 1 },
    sales: { label: 'Sales', fmt: (g) => num(g.paid), val: (g) => g.paid, better: 1 },
  };

  const exApps = () => { const a = $('ex-app').value; return a === 'all' ? snap.apps.map((x) => x.slug) : [a]; };
  const exDays = () => snap.days.slice(-Number($('ex-range').value));
  function exKeep() {
    const t = $('ex-test').value;
    return t === 'all' ? () => true : t === 'none' ? (r) => !(snap.experiments || []).some((x) => x.id === r.test) : (r) => r.test === t;
  }
  // An ad platform's name opens it; other channels are plain text.
  const chan = (c) => (c === 'google' || c === 'reddit' ? from(c, esc(c)) : label(c, 'direct'));
  const label = (s, none) => (s ? esc(s) : `<span class="dash-note">${none}</span>`);
  let exRows = [];

  function renderExperiments() {
    const group = $('ex-group').value;
    const key = { test: (r) => `${r.test}|${r.variant}`, channel: (r) => r.channel, 'channel-test': (r) => `${r.channel}|${r.test}`, all: (r) => `${r.channel}|${r.test}|${r.variant}` }[group];
    const rows = attrGroups(exApps(), exDays(), key, exKeep()).sort((a, b) => b.downloads - a.downloads || b.clicks - a.clicks || b.visits - a.visits);
    exRows = rows.map((g) => ({ ...g, channel: group === 'test' ? '' : g.channel, test: group === 'channel' ? '' : g.test, variant: group === 'channel' || group === 'channel-test' ? '' : g.variant }));
    const tot = attrGroups(exApps(), exDays(), () => 'all', exKeep())[0];
    const rt = tot ? rates(tot) : {};
    $('ex-tiles').innerHTML = [
      tile('Ad spend', money(tot?.cost_cents ?? null), `${num(tot?.impressions ?? null)} impressions · ${num(tot?.clicks ?? null)} clicks · ${openSource('google')} ${openSource('reddit')}`, !tot?.impressions),
      tile('Tagged visits', snap.visitTags ? from('ga4', num(tot?.visits ?? 0)) : 'Not connected', snap.visitTags ? `${pct(tot?.visits_mobile || 0, tot?.visits)} on phones · ${pct(tot?.visits_engaged || 0, tot?.visits)} engaged` : 'Waiting on Google Analytics', !snap.visitTags),
      tile('Downloads', num(tot?.downloads ?? 0), `${rate(rt.download_rate)} of ${tot?.visits ? 'visits' : 'ad clicks'} · ${money(rt.cost_per_download == null ? null : Math.round(rt.cost_per_download))} each · ${num(tot?.links ?? 0)} links emailed from phones`),
      tile('Sales', from('paddle', num(tot?.paid ?? 0)), `${num(tot?.checkouts ?? 0)} checkouts · ${money(tot?.net_cents ?? 0)} net · ${money(rt.cost_per_sale == null ? null : Math.round(rt.cost_per_sale))} ad cost each`),
    ].join('');
    $('ex-note').textContent = `${exDays()[0]} to ${exDays().slice(-1)[0]} (UTC)`;
    const head = (group === 'test' ? ['Test', 'Variant'] : group === 'channel' ? ['Channel'] : group === 'channel-test' ? ['Channel', 'Test'] : ['Channel', 'Test', 'Variant']);
    const cols = ['Impr.', 'Clicks', 'CTR', 'Cost', 'Visits', 'On phones', 'Engaged', 'Downloads', 'Links emailed', 'Dl rate', 'Cost / dl', 'Checkouts', 'Paid', 'Paid / dl', 'Net', 'Cost / sale'];
    if (!exRows.length) {
      $('ex-table').innerHTML = '<p class="dash-empty">No tagged traffic in this range yet. Links need utm_source, utm_campaign (the test, such as B3) and utm_content (the variant).</p>';
    } else {
      $('ex-table').innerHTML = `<table class="dash-table ex-table"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}${cols.map((c) => `<th class="n">${c}</th>`).join('')}</tr></thead><tbody>${exRows.map((g) => {
        const r = rates(g);
        const names = (group === 'test' ? [label(g.test, 'no test'), label(g.variant, '–')] : group === 'channel' ? [chan(g.channel)] : group === 'channel-test' ? [chan(g.channel), label(g.test, 'no test')] : [chan(g.channel), label(g.test, 'no test'), label(g.variant, '–')]);
        return `<tr>${names.map((n) => `<td>${n}</td>`).join('')}<td class="n">${num(g.impressions)}</td><td class="n">${num(g.clicks)}</td><td class="n">${rate(r.ctr, 2)}</td><td class="n">${money(g.cost_cents)}</td><td class="n">${num(g.visits)}</td><td class="n">${pct(g.visits_mobile, g.visits)}</td><td class="n">${pct(g.visits_engaged, g.visits)}</td><td class="n"><b>${num(g.downloads)}</b></td><td class="n">${num(g.links)}</td><td class="n">${rate(r.download_rate)}</td><td class="n">${money(r.cost_per_download == null ? null : Math.round(r.cost_per_download))}</td><td class="n">${num(g.checkouts)}</td><td class="n"><b>${num(g.paid)}</b></td><td class="n">${rate(r.sale_rate)}</td><td class="n">${money(g.net_cents)}</td><td class="n">${money(r.cost_per_sale == null ? null : Math.round(r.cost_per_sale))}</td></tr>`;
      }).join('')}</tbody></table>`;
    }
    renderExperimentCards();
    renderRedditConnect();
  }

  // Reddit Ads connection: a line above the tiles until it is connected (the button is for owners and admins).
  const REDDIT_RESULT = {
    connected: 'Reddit Ads connected. Its spend shows here within a minute; press Refresh data if it does not.',
    declined: 'Reddit Ads was not connected: the request was declined on Reddit.',
    expired: 'That Reddit connection attempt expired. Try again.',
    failed: 'Reddit did not accept the connection. Check the app\'s redirect URI and try again.',
    denied: 'Only owners and admins can connect Reddit Ads.',
    'no-app': 'Add the Reddit app secrets first (funnel/README.md, Reddit Ads), then connect.',
  };
  function renderRedditConnect() {
    const el = $('ex-reddit');
    const st = String(snap.status?.reddit || '');
    const result = new URLSearchParams(location.search).get('reddit');
    const admin = me && (me.role === 'owner' || me.role === 'admin');
    const msg = REDDIT_RESULT[result] || '';
    const offer = admin && (st.startsWith('not connected: an owner') || st.startsWith('error: Reddit token') || (result && result !== 'connected' && result !== 'no-app' && result !== 'denied'));
    el.hidden = !msg && !offer && !st.startsWith('error');
    el.innerHTML = [msg ? esc(msg) : st.startsWith('error') ? `Reddit Ads: ${esc(st)}` : 'Reddit Ads is not connected yet.',
      offer ? ' <a class="dash-btn small" href="/api/dashboard/reddit/start">Connect Reddit Ads</a>' : ''].join('');
  }

  function renderExperimentCards() {
    const apps = exApps(); const ds = exDays();
    const tests = (snap.experiments || []).filter((t) => apps.includes(t.app) && ($('ex-test').value === 'all' || $('ex-test').value === t.id));
    if (!tests.length) { $('ex-cards').innerHTML = '<p class="dash-empty">No experiments listed for this app. Add them to funnel/src/experiments.json.</p>'; return; }
    const all = snap.days; // spend against the cap counts the whole 90-day window
    $('ex-cards').innerHTML = tests.map((t) => {
      const m = METRIC_INFO[t.metric] || METRIC_INFO.downloads;
      const vars = attrGroups(apps, ds, (r) => r.variant, (r) => r.test === t.id).sort((a, b) => (a.variant < b.variant ? -1 : 1));
      const spent = attrGroups(apps, all, () => 'x', (r) => r.test === t.id)[0]?.cost_cents || 0;
      // Only tagged variants compete; the star needs at least two with a value.
      const vals = vars.filter((g) => g.variant).map((g) => m.val(g)).filter((v) => v != null && v > 0);
      const best = vals.length > 1 ? (m.better > 0 ? Math.max(...vals) : Math.min(...vals)) : null;
      const capBar = t.cap ? `<div class="ex-cap" title="${money(spent)} of the $${t.cap} cap"><i style="width:${Math.min(100, (100 * spent) / (t.cap * 100))}%"></i></div><span class="dash-note">${money(spent)} of $${num(t.cap)} cap</span>` : '<span class="dash-note">No paid cap</span>';
      const body = vars.length ? `<table class="dash-table"><thead><tr><th>Variant</th><th class="n">Impr.</th><th class="n">Clicks</th><th class="n">Visits</th><th class="n">Downloads</th><th class="n">Paid</th><th class="n">${esc(m.label)}</th></tr></thead><tbody>${vars.map((g) => {
        const lead = best != null && g.variant && m.val(g) === best;
        return `<tr${lead ? ' class="ex-lead"' : ''}><td>${lead ? '★ ' : ''}${label(g.variant, 'no variant tag')}</td><td class="n">${num(g.impressions)}</td><td class="n">${num(g.clicks)}</td><td class="n">${num(g.visits)}</td><td class="n">${num(g.downloads)}</td><td class="n">${num(g.paid)}</td><td class="n"><b>${m.fmt(g)}</b></td></tr>`;
      }).join('')}</tbody></table>` : `<p class="dash-empty">No traffic tagged ${esc(t.id)} in this range.</p>`;
      return `<article class="ex-card"><div class="ex-card-head"><b class="ex-id">${esc(t.id)}</b><span class="ex-name">${esc(t.name)}</span><span class="fb-tag">${chan(t.channel)}</span><span class="dash-note">weeks ${esc(t.weeks || '–')}</span><span class="dash-spacer"></span>${capBar}</div>`
        + `<p class="dash-note ex-rule">Judged on ${esc(m.label.toLowerCase())}. ${esc(t.decide || '')}</p>${body}</article>`;
    }).join('');
  }

  for (const id of ['ex-app', 'ex-range', 'ex-test', 'ex-group']) $(id).addEventListener('change', renderExperiments);
  $('ex-csv').addEventListener('click', () => {
    const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const ds = exDays();
    const rows = (snap.attribution || []).filter((r) => exApps().includes(r.app) && ds.includes(r.date) && exKeep()(r));
    const lines = [['date', 'app', 'channel', 'test', 'variant', ...AF].join(',')].concat(rows.map((r) => [r.date, r.app, r.channel, r.test, r.variant, ...AF.map((f) => r[f])].map(cell).join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `funnel-by-test-${ds[0]}-${ds[ds.length - 1]}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function tile(k, v, s, off) {
    return `<div class="dash-tile${off ? ' off' : ''}"><div class="k">${esc(k)}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  }

  function renderTiles() {
    const visits = total('visits');
    const ratingN = total('rating_n'); const ratingSum = total('rating_sum');
    const net = total('net_cents'); const refundC = total('refund_cents');
    $('tiles').innerHTML = [
      visits == null ? tile('Site visits', 'Not connected', 'Waiting on Google Analytics', true)
        : tile('Site visits', from('ga4', num(visits)), total('visits_mobile') == null ? '' : `${pct(total('visits_mobile'), visits)} on phones · ${pct(total('visits_engaged') || 0, visits)} engaged`),
      ...(snap.videos?.some((c) => apps().includes(c.app)) ? [tile('Video views', `<a class="src" href="#videos" title="From YouTube. Shows them by video.">${num(videoTotals(apps(), days(), snap.countFrom).views)}</a>`, 'On YouTube and goldenplan.ai')] : []),
      tile('Downloads', byTag(num(total('downloads_requested')), $('f-app').value, $('f-range').value), `Download button clicks · ${num(total('downloads_mobile'))} from phones` + (total('downloads_untagged') ? ` · ${num(total('downloads_untagged'))} link hits that weren't clicks not counted` : '')),
      tile('Links emailed', num(total('link_requests')), `Visitors on a phone who asked for a link to open on their computer · ${num(total('downloads_delivered'))} opened`),
      tile('Checkouts opened', from('paddle', num(total('checkout_opened')))),
      tile('Paid orders', from('paddle', num(total('paid_new'))), `${num(total('renewals'))} renewals`),
      tile('Net revenue', from('paddle', money(net)), `after Paddle fees, ${money(refundC)} refunded`),
      tile('Refunds', from('paddle', num(total('refunds'))), pct(total('refunds') || 0, total('paid_new')) + ' of orders'),
      tile('Active installs', num(latest('active_installs')), `${num(latest('trials'))} trial · ${num(latest('paid_installs'))} paid · latest day`),
      tile('Avg rating', ratingN ? (ratingSum / ratingN).toFixed(1) + ' / 5' : '–', `<a class="src" href="#feedback">${num(total('feedback'))} feedback</a> · ${num(total('issues'))} issues`),
    ].join('');
  }

  function renderFunnel() {
    const ads = attrGroups(apps(), days(), () => 'all')[0];
    // Connected ad platforms with nothing served yet show 0, not "not connected".
    const adsOn = String(snap.status?.ads || '').startsWith('ok');
    const adV = (f) => (ads && ads[f]) || (adsOn ? 0 : null);
    const steps = [
      { label: 'Ad impressions', v: adV('impressions') },
      { label: 'Ad clicks', v: adV('clicks'), more: `From ${openSource('google')} and ${openSource('reddit')}` },
      { label: 'Site visits', v: total('visits'), fresh: true, src: 'ga4' }, // includes unpaid visits, so no rate from ad clicks
      { label: 'Downloads', v: total('downloads_requested'), tags: true },
      { label: 'Trials started', v: total('trials_started') },
      { label: 'Checkout opened', v: total('checkout_opened'), src: 'paddle' },
      { label: 'Entered details', v: total('checkout_details'), src: 'paddle' },
      { label: 'Paid', v: total('paid_new'), src: 'paddle' },
      { label: 'Kept (not refunded)', v: total('paid_new') == null ? null : Math.max(0, total('paid_new') - (total('refunds') || 0)) },
    ];
    const max = Math.max(1, ...steps.map((s) => s.v || 0));
    let html = ''; let prev = null;
    for (const s of steps) {
      const off = s.v == null;
      html += `<div class="fn-step"><span class="fn-label">${esc(s.label)}</span><div class="fn-track"><div class="fn-bar${off ? ' off' : ''}" style="width:${off ? 100 : Math.max(0.4, (100 * s.v) / max)}%"></div></div><span class="fn-val">${off ? 'not connected' : s.src ? from(s.src, num(s.v)) : s.tags ? byTag(num(s.v), $('f-app').value, $('f-range').value) : num(s.v)}</span></div>`;
      // The rate sits under the step it describes: "Downloads 79" then "29.2% of site visits".
      if (prev && prev.v && s.v != null && !s.fresh) html += `<div class="fn-conv">${pct(s.v, prev.v)} of ${esc(prev.label.toLowerCase())}</div>`;
      if (s.more) html += `<div class="fn-conv">${s.more}</div>`;
      if (!off) prev = s;
    }
    $('funnel').innerHTML = html;
    $('funnel-note').textContent = (adsOn && !adV('impressions') ? 'Ad platforms are connected but no ad has run yet in this range. ' : '') + 'Each step is a separate daily total. Visitors can buy without downloading, so steps are not one path. Ad steps are paid ads only; trials started are installs on their first trial day. By test and channel: Experiments tab.';
  }

  // Line chart: one line per app (fixed color per app), shared crosshair tooltip.
  let showTable = false;
  $('trend-table-btn').addEventListener('click', () => { showTable = !showTable; $('trend-table-btn').setAttribute('aria-pressed', showTable); renderTrend(); });

  const renderTrend = () => drawTrend($('trend'), METRICS[Number($('f-metric').value)], days(), apps(), showTable);
  function drawTrend(el, metric, ds, list, asTable) {
    const colorOf = (slug) => SERIES[snap.apps.findIndex((a) => a.slug === slug) % SERIES.length];
    const name = (slug) => snap.apps.find((a) => a.slug === slug)?.name || slug;
    const lines = list.map((a) => ({ a, vals: ds.map((d) => snap.series[a]?.[d]?.[metric.key] ?? null) }))
      .filter((l) => l.vals.some((v) => v != null && v !== 0) || list.length === 1);
    const fmt = (v) => (v == null ? '–' : metric.money ? money(v) : num(v));
    if (asTable) {
      el.innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Day (UTC)</th>${lines.map((l) => `<th class="n">${esc(name(l.a))}</th>`).join('')}</tr></thead><tbody>${ds.map((d, i) => `<tr><td>${d}</td>${lines.map((l) => `<td class="n">${fmt(l.vals[i])}</td>`).join('')}</tr>`).reverse().join('')}</tbody></table></div>`;
      return;
    }
    if (!lines.length || lines.every((l) => l.vals.every((v) => v == null))) { el.innerHTML = `<p class="dash-empty">No ${esc(metric.label.toLowerCase())} data in this range yet.</p>`; return; }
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
    svg += `<line class="tr-cross" data-cross y1="${T}" y2="${H - B}" x1="0" x2="0" visibility="hidden" vector-effect="non-scaling-stroke"/>`;
    svg += `<rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" data-hit/></svg>`;
    const legend = lines.length > 1 ? `<div class="tr-legend">${lines.map((l) => `<span><i style="background:${colorOf(l.a)}"></i>${esc(name(l.a))}</span>`).join('')}</div>` : '';
    el.innerHTML = svg + legend;
    const svgEl = el.querySelector('svg'); const cross = el.querySelector('[data-cross]'); const hit = el.querySelector('[data-hit]'); const tip = $('tip');
    hit.addEventListener('pointermove', (e) => {
      const r = svgEl.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(ds.length - 1, Math.round(((px - L) / (W - L - R)) * (ds.length - 1))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      tip.innerHTML = `<b>${ds[i]}</b><br>` + lines.map((l) => `<i style="background:${colorOf(l.a)}"></i>${esc(name(l.a))}: ${fmt(l.vals[i])}`).join('<br>');
      tip.hidden = false;
      tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px';
      tip.style.top = e.clientY + 14 + 'px';
    });
    hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  }
  // Tick step of 1, 2 or 5 x 10^n (whole numbers for counts), so labels never round to repeats.
  function niceStep(raw, whole) { const v = Math.max(raw, whole ? 1 : 0.01); const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }

  // ---------- videos ----------
  // A video that came out in the range counts in full; an older one counts what it gained on the days we have.
  const viewsSince = (v, start) => (v.published.slice(0, 10) >= start ? v.views : Object.entries(v.daily).reduce((n, [d, x]) => n + (d >= start ? x : 0), 0));
  function videoTotals(appList, dayList, countFrom = '') {
    const start = [dayList[0], countFrom || ''].sort().pop();
    const channels = (snap.videos || []).filter((c) => appList.includes(c.app));
    const videos = channels.flatMap((c) => c.videos.map((v) => ({ ...v, app: c.app, range: viewsSince(v, start) })));
    // Older videos have no daily numbers before the first stored day, so a range that starts earlier misses some views.
    const since = channels.filter((c) => c.since > start && c.videos.some((v) => v.published.slice(0, 10) < start)).map((c) => c.since).sort().pop();
    return { channels, videos, since, views: videos.reduce((n, v) => n + v.range, 0) };
  }
  function renderVideos() {
    const a = $('vd-app').value; const list = a === 'all' ? snap.apps.map((x) => x.slug) : [a];
    const ds = snap.days.slice(-Number($('vd-range').value));
    const { channels, videos, since, views } = videoTotals(list, ds);
    $('vd-note').textContent = `${ds[0]} to ${ds[ds.length - 1]} (UTC)`;
    if (!channels.length) {
      const st = String(snap.status?.youtube || '');
      $('vd-tiles').innerHTML = ''; $('vd-trend').innerHTML = '';
      $('vd-table').innerHTML = `<p class="dash-empty">${!st || st.startsWith('ok') ? 'No YouTube channel for this app yet.' : `YouTube: ${esc(st)}`}</p>`;
      return;
    }
    // Site visits and downloads from each video's description links, matched by its utm_content.
    const tags = new Map(attrGroups(list, ds, (r) => `${r.app}|${r.variant}`, (r) => r.channel === 'youtube').map((g) => [g.key, g]));
    const sum = (rows, f) => rows.reduce((n, x) => n + (x[f] || 0), 0);
    const all = [...tags.values()]; const pub = videos.filter((v) => v.status === 'public');
    $('vd-tiles').innerHTML = [
      tile('Video views', num(views), `${num(sum(videos, 'views'))} all time${since ? ` · older videos counted from ${since}` : ''}`),
      tile('Public videos', num(pub.length), channels.map((c) => `${out(`${YT}/channel/${c.channel}/analytics`, 'YouTube Studio ↗', 'Open YouTube Studio')} · ${num(c.subscribers)} subscribers`).join('<br>')),
      tile('Site visits from videos', from('ga4', num(sum(all, 'visits'))), `${pct(sum(all, 'visits_engaged'), sum(all, 'visits'))} engaged`),
      tile('Downloads from videos', num(sum(all, 'downloads')), 'Counted by our own download links'),
    ].join('');
    const tracked = channels.map((c) => c.app);
    if (ds.some((d) => tracked.some((x) => snap.series[x]?.[d]?.video_views != null))) drawTrend($('vd-trend'), { key: 'video_views', label: 'Video views' }, ds, tracked);
    else $('vd-trend').innerHTML = '<p class="dash-empty">YouTube gives only the count so far, so views per day start the day after it is connected.</p>';
    // One row per lesson: cuts with the same title go together, under the public one.
    const rows = new Map();
    for (const v of videos) { const k = `${v.app}|${v.title}`; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(v); }
    const lessons = [...rows.values()].map((cuts) => {
      cuts.sort((x, y) => (y.status === 'public') - (x.status === 'public') || (x.published < y.published ? 1 : -1));
      const mine = cuts.map((v) => v.slug && tags.get(`${v.app}|${v.slug}`)).filter(Boolean);
      return { v: cuts[0], cuts: cuts.length, range: sum(cuts, 'range'), views: sum(cuts, 'views'), likes: sum(cuts, 'likes'), comments: sum(cuts, 'comments'), visits: sum(mine, 'visits'), downloads: sum(mine, 'downloads') };
    }).sort((x, y) => y.range - x.range || y.views - x.views || (x.v.published < y.v.published ? 1 : -1));
    const many = tracked.length > 1;
    $('vd-table').innerHTML = `<table class="dash-table vd-table"><thead><tr><th>Video</th>${many ? '<th>App</th>' : ''}<th>Published</th><th class="n">Views</th><th class="n">All time</th><th class="n">Likes</th><th class="n">Comments</th><th class="n">Site visits</th><th class="n">Downloads</th></tr></thead><tbody>${lessons.map((l) => {
      const extra = [l.v.status === 'public' ? '' : l.v.status, l.cuts > 1 ? `with ${l.cuts - 1} earlier cut${l.cuts > 2 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
      return `<tr><td>${out(`https://youtu.be/${l.v.id}`, esc(l.v.title.replace(/ \| [^|]*$/, '')), 'Watch on YouTube')}${extra ? `<div class="dash-note">${esc(extra)}</div>` : ''}</td>${many ? `<td>${esc(appName(l.v.app))}</td>` : ''}<td class="fbx-date">${l.v.published.slice(0, 10)}</td><td class="n"><b>${out(`${YT}/video/${l.v.id}/analytics`, num(l.range), 'From YouTube. Opens this video in YouTube Studio')}</b></td><td class="n">${num(l.views)}</td><td class="n">${num(l.likes)}</td><td class="n">${num(l.comments)}</td><td class="n">${num(l.visits)}</td><td class="n">${num(l.downloads)}</td></tr>`;
    }).join('')}</tbody></table>`;
  }
  for (const id of ['vd-app', 'vd-range']) $(id).addEventListener('change', renderVideos);

  function renderByApp() {
    const rows = snap.apps.map((a) => {
      const L = [a.slug];
      return { slug: a.slug, name: a.name, vis: total('visits', L), dl: total('downloads_requested', L), co: total('checkout_opened', L), paid: total('paid_new', L), net: total('net_cents', L), ref: total('refunds', L), act: latest('active_installs', L) };
    }).filter((r) => r.slug !== 'other' || r.vis || r.dl || r.co || r.paid || r.act || r.ref); // every app in the catalog has a row, a new one included
    $('by-app').innerHTML = rows.length ? `<table class="dash-table"><thead><tr><th>App</th><th class="n">Visits</th><th class="n">Downloads</th><th class="n">Checkouts</th><th class="n">Paid</th><th class="n">Conv.</th><th class="n">Net</th><th class="n">Refunds</th><th class="n">Active</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="n">${from('ga4', num(r.vis))}</td><td class="n">${byTag(num(r.dl), r.slug, $('f-range').value)}</td><td class="n">${from('paddle', num(r.co))}</td><td class="n">${from('paddle', num(r.paid))}</td><td class="n">${pct(r.paid || 0, r.co)}</td><td class="n">${from('paddle', money(r.net))}</td><td class="n">${from('paddle', num(r.ref))}</td><td class="n" title="From the anonymous usage counts the apps send">${num(r.act)}</td></tr>`).join('')}</tbody></table>` : '<p class="dash-empty">No activity in this range yet.</p>';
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
    $('by-source').innerHTML = rows.length ? `<table class="dash-table"><thead><tr><th>Source</th><th class="n">Downloads</th><th class="n">Checkouts</th><th class="n">Paid</th><th class="n">Conv.</th></tr></thead><tbody>${rows.map((s) => `<tr><td>${s === 'unknown' ? 'not tagged' : esc(s)}</td><td class="n">${byTag(num(agg[s].downloads), $('f-app').value, 90)}</td><td class="n">${from('paddle', num(agg[s].opened))}</td><td class="n">${from('paddle', num(agg[s].paid))}</td><td class="n">${pct(agg[s].paid, agg[s].opened)}</td></tr>`).join('')}</tbody></table><p class="dash-note">Last 90 days. Checkouts are tagged once the checkout page passes a coarse source to Paddle.</p>` : '<p class="dash-empty">No source data yet.</p>';
  }

  function renderFeatures() {
    const list = apps();
    const rows = list.flatMap((a) => (snap.features?.[a] || []).map((f) => ({ ...f, app: a })));
    const days = list.map((a) => snap.latestUsageDay?.[a]).filter(Boolean).sort().pop();
    $('features-note').textContent = days ? `Reach = installs that used it in the last 30 days, as of ${days}. Counts are the last 7 days.` : '';
    if (!rows.length) { $('features').innerHTML = '<p class="dash-empty">No in-app usage yet. It appears once app builds with anonymous usage statistics ship.</p>'; return; }
    $('features').innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Feature</th><th>Reach (30 days)</th><th class="n">Opened</th><th class="n">Used</th><th class="n">Abandoned</th><th class="n">Abandon rate</th></tr></thead><tbody>${rows.map((f) => `<tr><td class="mono">${esc(f.id)}</td><td>${f.reach == null ? '–' : `<span class="reach" style="width:${Math.max(2, f.reach * 1.2)}px"></span>${f.reach}%`}</td><td class="n">${num(f.opened)}</td><td class="n">${num(f.used)}</td><td class="n">${num(f.abandoned)}</td><td class="n">${pct(f.abandoned, f.used + f.abandoned)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  // Sites people pasted into "Add a job board", with how each was handled. Domains only; no addresses or searches.
  function renderBoards() {
    const rows = apps().flatMap((a) => (snap.boards?.[a] || []).map((b) => ({ ...b, app: a })));
    $('boards-note').textContent = 'Last 30 days. Unsupported = CeeVee could not follow the site; these are what to build next.';
    if (!rows.length) { $('boards').innerHTML = '<p class="dash-empty">No job board requests yet.</p>'; return; }
    $('boards').innerHTML = `<div class="dash-scroll"><table class="dash-table"><thead><tr><th>Site</th><th class="n">Requests</th><th class="n">Read directly</th><th class="n">Open feed</th><th class="n">Email alert</th><th class="n">Browser capture</th><th class="n">Unsupported</th></tr></thead><tbody>${rows.map((b) => `<tr><td class="mono">${esc(b.domain)}</td><td class="n">${num(b.total)}</td><td class="n">${num(b.direct)}</td><td class="n">${num(b.feed)}</td><td class="n">${num(b.email_alert)}</td><td class="n">${num(b.extension)}</td><td class="n">${num(b.unsupported)}</td></tr>`).join('')}</tbody></table></div>`;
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
    $('subs').innerHTML = rows.length ? `<table class="dash-table"><thead><tr><th>App</th><th>Plan</th><th class="n">Active now</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.app)}</td><td>${esc(r.plan)}</td><td class="n">${from('subs', num(r.n))}</td></tr>`).join('')}</tbody></table>` : '<p class="dash-empty">No active subscriptions.</p>';
  }

  function renderStatus() {
    const names = { paddle: 'Paddle', usage: 'App usage', feedback: 'Feedback', downloads: 'Downloads', site: 'Website (GA4)', site_tags: 'GA4 campaign tags', ads: 'Ad platforms', reddit: 'Reddit Ads', youtube: 'YouTube' };
    const open = { paddle: ['paddle'], site: ['ga4'], site_tags: ['ga4'], ads: ['google', 'reddit'], reddit: ['reddit'] };
    $('status').innerHTML = Object.entries(snap.status || {}).map(([k, v]) => {
      const cls = v.startsWith('ok') ? 'st-ok' : v.startsWith('not connected') ? 'st-off' : 'st-bad';
      return `<li class="${cls}"><b>${esc(names[k] || k)}</b>${esc(v.replace(/^ok: /, ''))}${(open[k] || []).map((x) => ` · ${openSource(x)}`).join('')}${k === 'youtube' ? (snap.videos || []).map((c) => ` · ${out(`${YT}/channel/${c.channel}/analytics`, 'YouTube Studio ↗', 'Open YouTube Studio')}`).join('') : ''}</li>`;
    }).join('');
  }

  // ---------- access ----------
  async function loadPeople() {
    const r = await api('/people');
    const people = r.body.people || [];
    $('people').innerHTML = people.map((p) => `<tr><td>${esc(p.email)}</td><td>${esc(p.role)}</td><td class="n">${p.role === 'owner' || p.email === me.email ? '' : `<button class="dash-btn ghost small" data-remove="${esc(p.email)}" type="button">Remove</button>`}</td></tr>`).join('');
  }
  $('access-btn').addEventListener('click', async () => {
    $('access-msg').textContent = ''; $('count-from-msg').textContent = '';
    await loadPeople();
    const r = await api('/settings');
    $('count-from-date').value = r.body?.countFrom || '';
    $('count-from-date').max = new Date().toISOString().slice(0, 10);
    $('access').showModal();
  });
  async function saveCountFrom(v) {
    const r = await api('/settings', { method: 'POST', body: JSON.stringify({ countFrom: v }) });
    $('count-from-msg').textContent = r.status === 200
      ? `${v ? `The Funnel tab now counts from ${v}.` : 'The Funnel tab counts everything again.'} The numbers update in a minute: close this and click Refresh data.`
      : 'Could not save that date.';
  }
  $('count-from').addEventListener('submit', (e) => { e.preventDefault(); saveCountFrom($('count-from-date').value); });
  $('count-from-clear').addEventListener('click', () => { $('count-from-date').value = ''; saveCountFrom(''); });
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

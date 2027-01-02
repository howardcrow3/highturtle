"""Download buttons go through https://turtlebox.studio/api/dl, which adds one to an anonymous per-app, per-day
counter (no email, IP or id) for the funnel dashboard and redirects to the installer. The downloads function only
redirects to our own hosts (dl.turtlebox.studio and github.com/howardcrow3/), so this is not an open redirect.

ATTR_JS works out where this visit came from, from this page's own address and referrer at click time; nothing is
stored in the browser. It gives four short tags, the same for every app and site:

  src  coarse source: ad, community, direct or other
  ch   channel: utm_source, else the ad platform of a click id (gclid -> google), else the referring site
       (reddit.com -> reddit), else "direct"
  t    test: utm_campaign (an experiment id such as B3, or Google's numeric campaign id, which the dashboard maps
       back to its experiment through the ads autopilot's daily performance rows)
  v    variant: utm_content (for example "synology-safety", or Google's numeric ad id)
  c    "1" only on a download link someone clicked; the counter needs it (see onClick below)
  i    "1" in a browser our team marked as internal (see turtlebox/gtag.py); left out of every count

SRC_JS adds them to every counted download link and to every Buy link that goes to the shared turtlebox.studio
checkout page, and sends trial_download to GA4. Pages that open Paddle in place call
window.tbAttr() and pass the result to Paddle as customData (see paddle_custom_data in the checkout pages)."""
from urllib.parse import quote

COUNT_URL = "https://turtlebox.studio/api/dl"


def dl_url(app, os_name, url):
    return f"{COUNT_URL}?app={quote(app)}&os={quote(os_name)}&to={quote(url, safe='')}"


# window.tbAttr(): { src, ch, t, v }, each a short lower-case tag ("" when unknown). Kept in step with
# attr_tag() in lambda/downloads.py and tag() in funnel/src/attribution.mjs.
ATTR_JS = """<script>
(function () {
  if (window.tbAttr) return;
  function param(k) { var m = location.search.match(new RegExp('[?&]' + k + '=([^&#]*)')); try { return m ? decodeURIComponent(m[1].replace(/\\+/g, ' ')) : ''; } catch (e) { return ''; } }
  function tag(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
  function host() { try { return new URL(document.referrer).hostname.replace(/^www\\./, ''); } catch (e) { return ''; } }
  window.tbAttr = function () {
    var q = location.search, r = document.referrer || '', m = param('utm_medium'), h = host(), src, ch;
    if (/[?&](gclid|gbraid|wbraid|msclkid|fbclid|rdt_cid)=/.test(q) || /^(cpc|ppc|paid|display|paidsocial)$/i.test(m)) src = 'ad';
    else if (/^(social|community|forum|referral)$/i.test(m) || /reddit\\.|news\\.ycombinator|facebook\\.|twitter\\.|x\\.com|t\\.co\\/|linkedin\\.|youtube\\.|discord|mastodon|bsky\\./.test(r)) src = 'community';
    else if (!r || r.indexOf(location.origin) === 0 || /turtlebox\\.studio|backer\\.live|ceevee\\.jobs|goldenplan\\.ai|timeboxai\\.co|highturtle\\./.test(r)) src = m ? 'other' : 'direct';
    else src = 'other';
    ch = param('utm_source');
    if (!ch) ch = /[?&](gclid|gbraid|wbraid)=/.test(q) ? 'google' : /[?&]msclkid=/.test(q) ? 'bing' : /[?&]fbclid=/.test(q) ? 'facebook' : /[?&]rdt_cid=/.test(q) ? 'reddit' : '';
    if (!ch && h && !/(^|\\.)(turtlebox\\.studio|backer\\.live|ceevee\\.jobs|goldenplan\\.ai|timeboxai\\.co|highturtle\\.(com|ai))$/.test(h)) ch = h.replace(/^(old|new|m|l|lm)\\./, '').replace(/\\.(com|org|net|io|co|studio|live|ai)$/, '').replace(/^t$/, 'twitter').replace(/^news\\.ycombinator$/, 'hackernews');
    /* i: "1" in our own browsers (marked by the Google tag snippet, turtlebox/gtag.py): the downloads counter and the
       dashboard leave those clicks and checkouts out. */
    var i = ''; try { if (localStorage.getItem('tb_internal') === '1') i = '1'; } catch (e) {}
    return { src: src, ch: tag(ch || 'direct'), t: tag(param('utm_campaign')), v: tag(param('utm_content')), i: i };
  };
  /* The same tags as query parameters, for links to /api/dl and the shared checkout page. */
  window.tbAttrQuery = function () {
    var a = window.tbAttr(), out = '';
    for (var k in a) if (a[k]) out += '&' + k + '=' + encodeURIComponent(a[k]);
    return out;
  };
})();
</script>"""

SRC_JS = ATTR_JS + """
<script>
(function () {
  /* Keeps the visit's tags across links within the site, so a Download click on another page still knows its ad.
     "/#download" on the page you are on becomes "#download" (a full load of "/" would drop ?utm_...), and a link to
     another page of this site carries the utm_* and click-id parameters the visit arrived with. Nothing is stored. */
  var CARRY = /^(utm_(source|medium|campaign|content|term)|gclid|gbraid|wbraid|msclkid|fbclid|rdt_cid)$/;
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target === '_blank' || e.defaultPrevented) return;
    var u; try { u = new URL(a.href); } catch (x) { return; }
    if (u.origin !== location.origin || !location.search) return;
    if (u.pathname === location.pathname && u.search === '' && u.hash) { a.setAttribute('href', u.hash); return; }
    if (/[?&]utm_/.test(u.search)) return;
    var cur = new URLSearchParams(location.search), keep = [];
    cur.forEach(function (v, k) { if (CARRY.test(k)) keep.push([k, v]); });
    if (!keep.length) return;
    keep.forEach(function (p) { u.searchParams.set(p[0], p[1]); });
    a.setAttribute('href', u.pathname + u.search + u.hash);
  }, true);
  var SEL = 'a[href^="https://turtlebox.studio/api/dl?"], a[href^="https://turtlebox.studio/checkout/?buy="]';
  /* Tags on the links from the start too, so a middle click, "open in new tab" or a copied link keeps them. */
  var tagAll = function () { document.querySelectorAll(SEL).forEach(function (a) { if (a.href.indexOf('&src=') < 0) a.href += window.tbAttrQuery(); }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tagAll); else tagAll();
  var onClick = function (e) {
    var a = e.target.closest && e.target.closest(SEL);
    if (!a) return;
    if (a.href.indexOf('&src=') < 0) a.href += window.tbAttrQuery();
    if (a.href.indexOf('/api/dl?') < 0) return;
    /* c=1: a click. The other tags are on the link from page load, so a link checker that opens the page and then
       fetches every address on it carries them too; only this tells a person from it. */
    if (!navigator.webdriver && a.href.indexOf('&c=1') < 0) a.href += '&c=1';
    /* trial_download straight to GA4 (key event, imported into Google Ads). Sent as a beacon so it survives the download. */
    var q = function (k) { return (a.href.match(new RegExp('[?&]' + k + '=([^&]*)')) || [])[1] || ''; };
    if (window.gtag) gtag('event', 'trial_download', { app: q('app'), os: q('os'), test: decodeURIComponent(q('t')), variant: decodeURIComponent(q('v')), transport_type: 'beacon' });
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onClick, true);
})();
</script>"""

# For pages that open Paddle in place: the attribution tags as Paddle customData (needs ATTR_JS on the page).
PADDLE_CUSTOM_DATA = "(function () { var a = window.tbAttr ? window.tbAttr() : {}, d = { source: a.src || '', channel: a.ch || '', test: a.t || '', variant: a.v || '' }; if (a.i) d.internal = '1'; return d; })()"

# GA4 purchase (and from there Google Ads) on Paddle checkout.completed, for the shared checkout page and for pages
# that open Paddle in place. Call window.tbPurchase(ev.data, app, successUrl): it sends the event, then goes to
# successUrl (if any) once the event is sent or after 2 seconds, so Paddle must not redirect by itself.
PURCHASE_JS = """<script>
(function () {
  if (window.tbPurchase) return;
  window.tbPurchase = function (d, app, url) {
    d = d || {}; var t = d.totals || {}, cd = d.custom_data || {}, gone = false;
    var go = function () { if (url && !gone) { gone = true; location.href = url; } };
    if (window.gtag) gtag('event', 'purchase', {
      transaction_id: d.transaction_id || '', value: Number(t.total) || 0, currency: d.currency_code || 'USD',
      app: app || '', test: cd.test || '', variant: cd.variant || '',
      items: (d.items || []).map(function (x) { return { item_id: x.price_id, item_name: (x.product && x.product.name) || app, price: Number(x.totals && x.totals.total) || 0, quantity: x.quantity || 1 }; }),
      event_callback: go, event_timeout: 2000
    });
    setTimeout(go, 2500);
  };
})();
</script>"""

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

SRC_JS adds them to every counted download link and to every Buy link that goes to the shared turtlebox.studio
checkout page, and pushes trial_download for the GTM container. Pages that open Paddle in place call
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
    else if (!r || r.indexOf(location.origin) === 0 || /turtlebox\\.studio|backer\\.live|ceevee\\.jobs|highturtle\\./.test(r)) src = m ? 'other' : 'direct';
    else src = 'other';
    ch = param('utm_source');
    if (!ch) ch = /[?&](gclid|gbraid|wbraid)=/.test(q) ? 'google' : /[?&]msclkid=/.test(q) ? 'bing' : /[?&]fbclid=/.test(q) ? 'facebook' : /[?&]rdt_cid=/.test(q) ? 'reddit' : '';
    if (!ch && h && !/(^|\\.)(turtlebox\\.studio|backer\\.live|ceevee\\.jobs|highturtle\\.(com|ai))$/.test(h)) ch = h.replace(/^(old|new|m|l|lm)\\./, '').replace(/\\.(com|org|net|io|co|studio|live|ai)$/, '').replace(/^t$/, 'twitter').replace(/^news\\.ycombinator$/, 'hackernews');
    return { src: src, ch: tag(ch || 'direct'), t: tag(param('utm_campaign')), v: tag(param('utm_content')) };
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
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="https://turtlebox.studio/api/dl?"], a[href^="https://turtlebox.studio/checkout/?buy="]');
    if (!a) return;
    if (a.href.indexOf('&src=') < 0) a.href += window.tbAttrQuery();
    if (a.href.indexOf('/api/dl?') < 0) return;
    /* trial_download for the GTM container (GA4 key event, imported into Google Ads). */
    var q = function (k) { return (a.href.match(new RegExp('[?&]' + k + '=([^&]*)')) || [])[1] || ''; };
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: 'trial_download', app: q('app'), os: q('os'), test: decodeURIComponent(q('t')), variant: decodeURIComponent(q('v')) });
  }, true);
})();
</script>"""

# For pages that open Paddle in place: the attribution tags as Paddle customData (needs ATTR_JS on the page).
PADDLE_CUSTOM_DATA = "(function () { var a = window.tbAttr ? window.tbAttr() : {}; return { source: a.src || '', channel: a.ch || '', test: a.t || '', variant: a.v || '' }; })()"

# GA4 purchase for the GTM container (and from there Google Ads), for pages that open Paddle in place. The same event
# and format as the shared checkout page. Call window.tbPurchase(ev.data, app, successUrl) on checkout.completed: it
# sends the event, then goes to successUrl once the event is sent or after 2 seconds, so Paddle must not redirect.
PURCHASE_JS = """<script>
(function () {
  if (window.tbPurchase) return;
  window.tbPurchase = function (d, app, url) {
    d = d || {}; var t = d.totals || {}, gone = false;
    var go = function () { if (url && !gone) { gone = true; location.href = url; } };
    window.dataLayer = window.dataLayer || [];
    dataLayer.push({ ecommerce: null });
    dataLayer.push({ event: 'purchase', app: app || '', ecommerce: {
      transaction_id: d.transaction_id || '', value: Number(t.total) || 0, currency: d.currency_code || 'USD',
      items: (d.items || []).map(function (x) { return { item_id: x.price_id, item_name: (x.product && x.product.name) || app, price: Number(x.totals && x.totals.total) || 0, quantity: x.quantity || 1 }; })
    }, eventCallback: go, eventTimeout: 2000 });
    setTimeout(go, 2500);
  };
})();
</script>"""

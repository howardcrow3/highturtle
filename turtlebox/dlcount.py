"""Download buttons go through https://turtlebox.studio/api/dl, which adds one to an anonymous per-app, per-day
counter (no email, IP or id) for the funnel dashboard and redirects to the installer. The downloads function only
redirects to our own hosts (dl.turtlebox.studio and github.com/howardcrow3/), so this is not an open redirect.
SRC_JS adds a coarse source (ad, community, direct, other) worked out from this page's own address and referrer at
click time; nothing is stored in the browser."""
from urllib.parse import quote

COUNT_URL = "https://turtlebox.studio/api/dl"


def dl_url(app, os_name, url):
    return f"{COUNT_URL}?app={quote(app)}&os={quote(os_name)}&to={quote(url, safe='')}"


SRC_JS = """<script>
(function () {
  function src() {
    var q = location.search, r = document.referrer || '', m = (q.match(/[?&]utm_medium=([^&]*)/) || [])[1] || '';
    if (/[?&](gclid|gbraid|wbraid|msclkid|fbclid)=/.test(q) || /^(cpc|ppc|paid|display|paidsocial)$/i.test(m)) return 'ad';
    if (/^(social|community|forum|referral)$/i.test(m) || /reddit\\.|news\\.ycombinator|facebook\\.|twitter\\.|x\\.com|t\\.co\\/|linkedin\\.|youtube\\.|discord|mastodon|bsky\\./.test(r)) return 'community';
    if (!r || r.indexOf(location.origin) === 0 || /turtlebox\\.studio|backer\\.live|highturtle\\./.test(r)) return m ? 'other' : 'direct';
    return 'other';
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="https://turtlebox.studio/api/dl?"]');
    if (!a) return;
    if (a.href.indexOf('&src=') < 0) a.href += '&src=' + src();
    /* trial_download for the GTM container (GA4 key event, imported into Google Ads). */
    var q = function (k) { return (a.href.match(new RegExp('[?&]' + k + '=([^&]*)')) || [])[1] || ''; };
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: 'trial_download', app: q('app'), os: q('os') });
  }, true);
})();
</script>"""

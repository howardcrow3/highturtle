"""Google tag for turtlebox.studio and backer.live, with Google Consent Mode v2. Every page carries it first in <head>:
turtlebox/build.py, backer/build.py, backerlive/build.py and legal/build.py add it through add_tag(); hand-written pages
are refreshed by retag().

It loads gtag.js for the GA4 property directly (GA_ID; no Tag Manager container), which sends one page_view per page.

Consent: visitors in the EEA, UK and Switzerland start with every Google storage DENIED and see a small banner
(Accept / Reject, equal weight). Everyone else starts with analytics and ad measurement granted. Ad personalization
(remarketing) is denied for everyone: we only measure our own ads. The choice is kept in localStorage
("tb_consent") and can be changed from the "Cookie choices" link the script adds to the footer's policy links.

Events the pages send with gtag('event', ...) (mark both as key events in GA4 and import them into Google Ads):
  purchase        on Paddle checkout.completed (shared /checkout/ page and in-page Buy buttons), GA4 ecommerce format
                  plus "app", "test" and "variant"
  trial_download  when a counted download link is clicked, plus "app", "os", "test" and "variant"
"""
import re

GA_ID = "G-CGE32J3G3E"  # GA4 web stream (property 564968252)
OLD_GTM_ID = "GTM-TZCX2QL8"  # the Tag Manager container the pages used before; retag() swaps it out

# Google's consent-mode regions: EEA countries, the UK and Switzerland.
CONSENT_REGIONS = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT",
                   "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH"]

GTAG = """<!-- gtag -->
<script>
  /* Our own browsers (High Turtle team) stay out of the numbers: ?tb_internal=1 marks this browser (kept in
     localStorage "tb_internal"), ?tb_internal=0 unmarks it. A marked browser sends nothing to Google Analytics, and
     tbAttr() (turtlebox/dlcount.py) tags its downloads and checkouts as internal so the dashboard leaves them out.
     tb_chain=<host>,<host> carries the mark across our other sites (allowlisted hosts only), so one click from the
     dashboard's "Exclude this browser" button marks every site. */
  (function () { try {
    var q = location.search, m = /[?&]tb_internal=([01])(&|$)/.exec(q);
    if (m) { if (m[1] === '1') localStorage.setItem('tb_internal', '1'); else localStorage.removeItem('tb_internal'); }
    if (localStorage.getItem('tb_internal') === '1') window['ga-disable-%s'] = true;
    var c = /[?&]tb_chain=([a-z.,]{1,200})(&|$)/.exec(q);
    if (m && c) {
      var hosts = c[1].split(','), next = hosts.shift();
      var ok = ['turtlebox.studio', 'backer.live', 'ceevee.jobs', 'goldenplan.ai', 'timeboxai.co'];
      if (next === 'highturtle.com') location.replace('https://highturtle.com/dashboard/?excluded=' + m[1]);
      else if (ok.indexOf(next) >= 0) location.replace('https://' + next + '/?tb_internal=' + m[1] + (hosts.length ? '&tb_chain=' + hosts.join(',') : ''));
    }
  } catch (e) {} })();
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('consent', 'default', {ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', region: %s, wait_for_update: 500});
  gtag('consent', 'default', {ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'denied'});
  (function () { var c = null; try { c = localStorage.getItem('tb_consent'); } catch (e) {}
    if (c === 'granted' || c === 'denied') gtag('consent', 'update', {ad_storage: c, analytics_storage: c, ad_user_data: c}); })();
  gtag('set', 'ads_data_redaction', true);
  gtag('js', new Date());
  gtag('config', '%s');
</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=%s"></script>
<script>
/* Cookie banner for the EEA, UK and Switzerland (guessed from the time zone; Google's own region check backs it up),
   and a "Cookie choices" link in the footer for everyone. */
(function () {
  var KEY = 'tb_consent';
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function inRegion() {
    try { var z = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      return /^Europe\\//.test(z) || /^(Atlantic\\/(Canary|Madeira|Azores|Reykjavik|Faroe)|Arctic\\/Longyearbyen)$/.test(z);
    } catch (e) { return false; }
  }
  function choose(c) {
    try { localStorage.setItem(KEY, c); } catch (e) {}
    gtag('consent', 'update', {ad_storage: c, analytics_storage: c, ad_user_data: c});
    var b = document.getElementById('tb-consent'); if (b) b.remove();
  }
  function banner() {
    if (document.getElementById('tb-consent')) return;
    var b = document.createElement('div');
    b.id = 'tb-consent'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', 'Cookie choices');
    b.style.cssText = 'position:fixed;left:1rem;right:1rem;bottom:1rem;max-width:34rem;margin:0 auto;z-index:1000;padding:1rem 1.25rem;'
      + 'background:var(--surface,#fff);color:var(--ink,#111);border:1px solid var(--line,#ccc);border-radius:12px;'
      + 'box-shadow:0 8px 30px rgba(0,0,0,.12);font:inherit;font-size:.9375rem;line-height:1.5';
    b.innerHTML = '<p style="margin:0">We use Google Analytics and Google Ads cookies to count visits and see which of our ads work. '
      + 'Nothing is set unless you accept. <a href="/privacy.html#website">Privacy notice</a></p>'
      + '<p style="margin:.75rem 0 0;display:flex;gap:.5rem;flex-wrap:wrap">'
      + '<button type="button" class="btn" data-c="granted">Accept</button>'
      + '<button type="button" class="btn" data-c="denied">Reject</button></p>';
    b.addEventListener('click', function (e) { var c = e.target && e.target.getAttribute('data-c'); if (c) choose(c); });
    document.body.appendChild(b);
  }
  function ready() {
    var links = document.querySelector('.legal-links');
    if (links && !document.getElementById('tb-cookie-link')) {
      var a = document.createElement('a'); a.id = 'tb-cookie-link'; a.href = '#'; a.textContent = 'Cookie choices';
      a.addEventListener('click', function (e) { e.preventDefault(); banner(); });
      links.appendChild(document.createTextNode(' \\u00b7 ')); links.appendChild(a);
    }
    if (!stored() && inRegion()) banner();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
</script>
<!-- /gtag -->""" % (GA_ID, str(CONSENT_REGIONS).replace(" ", ""), GA_ID, GA_ID)

_OLD = re.compile(r"<!-- gtag -->.*?<!-- /gtag -->\n?|<script>\s*window\.dataLayer = window\.dataLayer \|\| \[\];.*?"
                  r"<script async src=\"https://www\.googletagmanager\.com/gtm\.js\?id=GTM-TZCX2QL8\"></script>\n?"
                  r"|<script async src=\"https://www\.googletagmanager\.com/gtm\.js\?id=GTM-TZCX2QL8\"></script>\s*<script>.*?</script>\n?", re.S)


def add_tag(html):
    """Put the Google tag first in <head>, once."""
    if "<!-- gtag -->" in html or GA_ID in html or OLD_GTM_ID in html or "<head>" not in html:
        return html
    return html.replace("<head>", "<head>\n" + GTAG, 1)


def retag(html):
    """Swap whatever version of the tag a page carries for the current one (for hand-written pages)."""
    if "<!-- gtag -->" not in html and OLD_GTM_ID not in html:
        return add_tag(html)
    return _OLD.sub(lambda m: GTAG + "\n", html, count=1)

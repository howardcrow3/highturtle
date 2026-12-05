"""Google tag for turtlebox.studio, exactly as Google Analytics gives it. Every Turtlebox page carries it
first in <head>: turtlebox/build.py, backer/build.py and legal/build.py add it through add_tag()."""

# Google Tag Manager's standard snippet. The gtm.start / "gtm.js" push is what fires the container's page-view
# triggers (and so the GA4 tag G-CGE32J3G3E inside it); loading gtm.js without it records no visits.
GTAG = """<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  dataLayer.push({'gtm.start': new Date().getTime(), event: 'gtm.js'});
</script>
<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-TZCX2QL8"></script>"""


def add_tag(html):
    """Put the Google tag first in <head>, once."""
    if "GTM-TZCX2QL8" in html or "<head>" not in html:
        return html
    return html.replace("<head>", "<head>\n" + GTAG, 1)

#!/usr/bin/env python3
"""Builds timeboxai.co, TimeBox's own website, into timeboxai/site/ (not committed; the deploy builds it).

  python3 timeboxai/build.py           writes timeboxai/site/

Made the same way as backer.live, ceevee.jobs and goldenplan.ai: the Turtlebox UI web layer in dark mode, with
backerlive/site.css, ceeveejobs/site.css (served as app.css) and the few additions in timeboxai/site.css.

The words come from the same places as turtlebox.studio/timebox/: APP_PAGES["timebox"] in turtlebox/build.py,
turtlebox/apps.json, the chapters in turtlebox/motion.py, and the policy text in legal/build.py (site key "timebox").
The TimeBox privacy notice (app-privacy.html) is legal/timebox_notice.py. Google's review of the app's Gmail access reads the home
page and that notice, so keep both true to what the app does.

TimeBox is a free trial with no price yet, so there are downloads but no Buy button. README.md says what to change with each
release, and when it has a price.
"""
import ast, html, importlib.util, json, os, re, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, "site")
TB = os.path.join(ROOT, "turtlebox")
V = "tx1"  # cache tag for this site's CSS

DOMAIN = "https://timeboxai.co"
BUY = "https://turtlebox.studio/checkout/?buy=timebox"
SUPPORT = "info@turtlebox.studio"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bl = load("backerlive_build", os.path.join(ROOT, "backerlive", "build.py"))  # dark stylesheet, reveal script
lp = bl.lp                                                                   # legal/build.py (policy text)
import release_notes  # noqa: E402  (turtlebox/)
import motion                                   # noqa: E402  (turtlebox/, on sys.path via backer/build.py)
from site_legal import footer_block, PADDLE_FOOTNOTE  # noqa: E402
from timebox_notice import NOTICE  # noqa: E402  legal/, the same notice as turtlebox.studio/timebox/privacy/
from gtag import add_tag  # noqa: E402  Google tag and consent banner, the same as the sibling sites
from showcase import feature_groups  # noqa: E402
from dlcount import dl_url, SRC_JS  # noqa: E402

# Read without running turtlebox/build.py (running it rewrites turtlebox.studio's pages).
APP = next(ast.literal_eval(n.value) for n in ast.parse(open(os.path.join(TB, "build.py")).read()).body
           if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "APP_PAGES")["timebox"]
A = next(a for a in json.load(open(os.path.join(TB, "apps.json"))) if a["slug"] == "timebox")
ON_SALE = bool(A.get("on_sale"))
PRICE = A["price"]
TRIAL = APP.get("trial") or {}
READY = bool(TRIAL.get("ready"))
P = motion.PAGES["timebox"]
e = lambda s: html.escape(s, quote=True)
assert not ON_SALE or PRICE, "TimeBox is on sale but has no price in turtlebox/apps.json"

ICON = '<img class="brand-icon" src="/assets/icons/timebox.svg" width="30" height="30" alt="">'
GET = ("Download TimeBox", "#download") if READY else ("Tell me when it&rsquo;s out", "#download")


# ---------- shared page parts ----------
def header(current=""):
    def a(href, label, key, cls=""):
        cur = ' aria-current="page"' if key == current else ""
        return f'<a{cls} href="{href}"{cur}>{label}</a>'
    btn = (f'<a class="btn btn-small nav-buy" href="{BUY}">Buy<span class="nav-price">&middot; {e(PRICE)}</span></a>' if ON_SALE else
           f'<a class="btn btn-small nav-buy" href="/#download">{"Download" if READY else "Coming soon"}</a>')
    return f'''<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="TimeBox home">{ICON}<span class="brand-name">TimeBox</span></a>
    <nav aria-label="Main">
      {a("/#features", "Features", "features", ' class="nav-wide"')}
      {a("/#gmail", "Gmail", "gmail", ' class="nav-wide"')}
      {a("/app-privacy.html", "Privacy", "privacy")}
      {a("/support.html", "Support", "support")}
      {btn}
    </nav>
  </div>
</header>'''


def footer():
    return f'''<footer class="site-footer">
  <div class="wrap">
    <p class="bk-privacy"><strong>Privacy.</strong> TimeBox runs on your computer. Your email and voice are never sent to us. Your tasks stay on your computer too, unless you turn on sync, which encrypts them so that only your devices can read them. If you connect Claude on the web, our service also opens the tasks you share with it, while it answers Claude. This website uses Google Analytics to count visits and see which of our ads work; in the EEA, the UK and Switzerland only if you accept. <a href="/app-privacy.html">TimeBox privacy notice</a> &middot; <a href="/privacy.html#website">Website privacy</a></p>
    {PADDLE_FOOTNOTE if ON_SALE else ""}
    <div class="foot" style="margin-top:var(--space-sm)">
      <p><a href="/support.html">Support</a> &middot; <a href="/notes.html">Release notes</a> &middot; <a href="/report.html">Report an issue</a> &middot; <a href="/app-privacy.html">TimeBox privacy notice</a> &middot; <a href="https://turtlebox.studio">Turtlebox</a></p>
      {footer_block("timebox")}
    </div>
  </div>
</footer>'''


def page(path, title, desc, body, current="", noindex=False, extra=""):
    canonical = DOMAIN + path
    meta = f'<meta name="description" content="{e(desc)}">\n' if desc else ""
    if noindex:
        meta += '<meta name="robots" content="noindex">\n'
    css = "\n".join(f'<link rel="stylesheet" href="/assets/{f}?v={V}">' for f in ("styles.css", "store.css", "backer.css", "site.css", "app.css", "timebox.css"))
    return f'''<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#1e1d1b">
<title>{e(title)}</title>
{meta}<link rel="canonical" href="{canonical}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc or title)}">
<meta property="og:type" content="website">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{DOMAIN}/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin>
{bl.DETECT}
{css}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
{header(current)}
{body}
{footer()}
{extra}
</body>
</html>
'''


def shot(name, alt, eager=False):
    w, h = motion.SIZES[name]
    lazy = "" if eager else ' loading="lazy" decoding="async"'
    return f'<img src="/assets/motion/{name}.webp" width="{w}" height="{h}" alt="{e(alt)}"{lazy}>'


def feature_rows():
    rows = []
    for i, ch in enumerate(P["chapters"]):
        bens = "".join(f"<h3>{e(h)}</h3><p>{e(t)}</p>" for h, t in ch["benefits"])
        name, alt = ch["a"]
        tall = " bl-tall" if motion.ar(name) < 1.6 else ""
        rows.append(f'''
      <article class="bl-row{" bl-flip" if i % 2 else ""} reveal">
        <div class="bl-copy"><p class="bl-eyebrow"><span class="num">{i + 1:02d}</span> {e(ch["eyebrow"])}</p>{bens}</div>
        <figure class="bl-fig{tall}">{shot(name, alt)}</figure>
      </article>''')
    return "".join(rows)


# ---------- the end of the page: the installers once TimeBox is out, release news until then ----------
def downloads():
    if READY:
        card = lambda os_, name, req, key: f'''
        <div class="dl dl-{os_}">
          <h2>{name} <span class="rec">For this computer</span></h2>
          <p class="req">{e(TRIAL[req])}</p>
          <p class="note">{e(TRIAL[os_ + "_note"])}</p>
          <a class="btn" data-dl="{os_}" href="{e(dl_url("timebox", os_, TRIAL[os_ + "_url"]))}">Download for {name}</a>
          <p class="file">{e(TRIAL[os_ + "_file"])}</p>
        </div>'''
        return f'''      <h2 id="download-h">Download TimeBox</h2>
      <div class="downloads downloads-trial">{card("mac", "macOS", "macos", "mac")}{card("win", "Windows", "windows", "win")}
      </div>
      <div class="meta"><p>{e(TRIAL["lede"])} <a href="/notes.html">What&rsquo;s new</a></p><p>{e(TRIAL["note"])}</p></div>
{SRC_JS}'''
    return '''      <h2 id="download-h">Coming soon</h2>
      <div class="cv-soon">
        <div>
          <h3>Hear the day TimeBox is out</h3>
          <p>It will be here for Mac (Apple silicon, macOS 13 or newer) and Windows (64-bit). The price will be here too.</p>
        </div>
        <form class="notify-form" action="https://highturtle.com/api/subscribe" method="POST">
          <label for="n-dl">Email me when TimeBox is out</label>
          <div class="notify-row">
            <input id="n-dl" name="email" type="email" autocomplete="email" required placeholder="you@example.com">
            <button class="btn btn-small" type="submit">Email me</button>
          </div>
          <p class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></p>
          <p class="fine">You join the High Turtle list for release news. We confirm your address first, and you can unsubscribe any time. <a href="/privacy.html">Privacy</a></p>
        </form>
      </div>'''


def pricing():
    if not ON_SALE:
        return ""
    return f'''
    <section class="section" id="pricing" aria-labelledby="pricing-h"><div class="wrap">
      <h2 id="pricing-h">Pricing</h2>
      <div class="price">
        <div><p class="amount"><strong>{e(PRICE)}</strong> {e(A["price_note"])}</p><p>In US dollars. Any sales tax or VAT is added at checkout.</p></div>
        <a class="btn btn-buy" href="{BUY}">Buy now</a>
      </div>
    </div></section>
'''


MAIN_CTA = (f'<a class="btn btn-buy" href="{BUY}">Buy TimeBox &middot; {e(PRICE)}</a><a class="btn btn-quiet btn-lg" href="{GET[1]}">{GET[0]}</a>' if ON_SALE else
            f'<a class="btn btn-buy" href="{GET[1]}">{GET[0]}</a>')
FACTS = "\n".join(f'        <div><dt>{e(k)}</dt><dd>{e(v)}</dd></div>' for k, v in APP["facts"])

INDEX = f'''
  <main id="main" class="bl cv tx">
    <section class="bl-hero" aria-labelledby="bl-h1"><div class="wrap">
      <div class="bl-hero-copy">
        <p class="bl-app"><img src="/assets/icons/timebox.svg" width="56" height="56" alt=""><span>TimeBox</span></p>
        <h1 id="bl-h1">{e(APP["h1"])}</h1>
        <p class="lede">{e(P["intro"])}</p>
        <div class="bl-cta">
          {MAIN_CTA}{"" if ON_SALE else '<a class="btn btn-quiet btn-lg" href="#features">See what it does</a>'}
        </div>
        <p class="bl-note">{"" if READY else "<strong>Coming soon</strong> for Mac and Windows. "}{"<strong>Free for 14 days</strong> on Mac and Windows. " if READY and not ON_SALE else ""}Works by itself as a to-do list. Gmail, Claude and the AI are yours to turn on.</p>
      </div>
      <figure class="bl-hero-shot">{shot(P["collage"]["center"][0], P["collage"]["center"][1], eager=True)}</figure>
    </div></section>

    <section class="bl-facts" aria-label="At a glance"><div class="wrap">
      <ul>
        <li><b>One list</b><span>Your tasks, starred emails and Claude&rsquo;s questions, sorted by what to do first</span></li>
        <li><b>Done from the task</b><span>Reply to the email or answer the question right there</span></li>
        <li><b>AI on your computer</b><span>It finds tasks in new email and drafts replies, without the cloud</span></li>
        <li><b>Nothing sent without you</b><span>An email goes out only when you press Send</span></li>
      </ul>
    </div></section>

    <section class="section bl-features" id="features" aria-labelledby="features-h"><div class="wrap">
      <h2 id="features-h">What TimeBox does</h2>{feature_rows()}
    </div></section>

    <section class="section tx-gmail" id="gmail" aria-labelledby="gmail-h"><div class="wrap">
      <div class="tx-gmail-top">
        <div>
          <h2 id="gmail-h">What TimeBox does with your Gmail</h2>
          <p class="lede">Connecting Gmail is optional. If you do, TimeBox uses it for two things: turning email that needs you into tasks, and sending the replies you write.</p>
        </div>
        <figure>{shot("timebox-gmail", "The Mail section of Connections, with a Gmail account connected.")}</figure>
      </div>
      <ul class="tx-points">
        <li><h3>Reading, when you sign in</h3><p>TimeBox reads the conversations you star, so each one can be a task with the whole conversation in it. If you turn on the AI on your computer, it also reads the last week of your inbox and each new email, to find what needs you.</p></li>
        <li><h3>Sending, only if you reply</h3><p>Google asks you for this separately, the first time you send a reply. An email goes out only when you press Send, after TimeBox shows who it goes to.</p></li>
        <li><h3>Between your computer and Google</h3><p>Your email does not pass through us, and we can&rsquo;t see it. It is not used for ads or to train AI, and it is never sold.</p></li>
        <li><h3>Yours to stop</h3><p>TimeBox never changes or deletes an email. Sign out under Connections and its access to your Google account ends.</p></li>
      </ul>
      <p class="tx-more"><a href="/app-privacy.html">Read the TimeBox privacy notice</a></p>
    </div></section>

    <section class="section" id="everything" aria-labelledby="everything-h"><div class="wrap">
      <h2 id="everything-h">Everything in TimeBox</h2>
      <details class="cv-all">
        <summary>See all {sum(len(items) for _, items in APP["features"])} features</summary>
        {feature_groups(APP["features"], indent="        ")}
      </details>
    </div></section>
{pricing()}
    <section class="section bl-download" id="download" aria-labelledby="download-h"><div class="wrap">
{downloads()}
    </div></section>

    <section class="section" id="facts" aria-labelledby="facts-h"><div class="wrap">
      <h2 id="facts-h">Good to know</h2>
      <dl class="facts">
{FACTS}
      </dl>
      <p class="fine facts-fine"><a href="/support.html">Support</a> &middot; <a href="/app-privacy.html">TimeBox privacy notice</a> &middot; <a href="/terms.html">Terms</a></p>
    </div></section>

    <section class="bl-end" aria-labelledby="end-h"><div class="wrap">
      <img src="/assets/icons/timebox.svg" width="72" height="72" alt="">
      <h2 id="end-h">{e(P["collage"]["head"])}.</h2>
      <p>{e(P["finale"])}</p>
      <div class="bl-cta">{MAIN_CTA}</div>
    </div></section>
  </main>'''


# ---------- support ----------
SUPPORT_BODY = f'''
  <main id="main" class="bk-simple wrap support">
    <h1>TimeBox support</h1>
    <p class="lede">{"" if READY else 'TimeBox is not out yet. <a href="/#download">Leave your email</a> and we will tell you when it is. '}Here is how it works, and how to reach us.</p>

    <nav class="support-jump" aria-label="On this page">
      <a href="#start">First steps</a><a href="#gmail">Gmail</a><a href="#ai">AI on your computer</a><a href="#claude">Claude</a><a href="#sync">Sync</a><a href="#reminders">Reminders</a><a href="#data">Your data</a><a href="#help">Get help</a>
    </nav>

    <section id="start" class="prose">
      <h2>First steps</h2>
      <p><a href="/#download">Download TimeBox</a>. On a Mac, open the file and drag TimeBox to Applications. On Windows, run the installer.</p>
      <p>Open TimeBox and add a task. You do not need an account, and nothing has to be connected. TimeBox needs a Mac with Apple silicon and macOS 13 or newer, or 64-bit Windows.</p>
      <p><strong>For you</strong> shows what needs you, in three groups: Do first, This week and When you have time. Open a task to give it a due date, steps, notes or a list.</p>
    </section>

    <section id="gmail" class="prose">
      <h2>Gmail</h2>
      <ol class="steps">
        <li>Open <span class="kbd">Connections</span> and choose <span class="kbd">Sign in with Google</span>. Your browser opens, and Google asks if TimeBox may read your mail.</li>
        <li>Star an email in Gmail. It becomes a task with the whole conversation. To look right away, press <span class="kbd">Check now</span>.</li>
        <li>Write your reply in the task and press <span class="kbd">Send</span>. The first time, Google asks if TimeBox may send email for you.</li>
      </ol>
      <p>Google has not finished reviewing TimeBox, so it may warn you or stop you when you sign in. Everything else in TimeBox works without Gmail.</p>
      <p>To disconnect, choose <span class="kbd">Sign out</span> in the same place. The tasks stay until you delete them. You can also remove TimeBox at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
    </section>

    <section id="ai" class="prose">
      <h2>AI on your computer</h2>
      <p>Under <span class="kbd">Connections</span>, <strong>On this computer</strong> finds things to do in new email and drafts replies. It needs additional components of 2.5 GB, or 5 GB on a computer with 16 GB of memory or more. <strong>Voice</strong> writes down what you say and needs 1 GB. Each installs once and is shared with your other Turtlebox apps.</p>
      <p>The AI can miss something or get it wrong. Check a draft before you send it.</p>
    </section>

    <section id="claude" class="prose">
      <h2>Claude</h2>
      <p>TimeBox works with Claude Desktop and Claude Code on the same computer.</p>
      <ul>
        <li><strong>Claude Desktop:</strong> under <span class="kbd">Connections</span>, choose <span class="kbd">Turn on in Claude Desktop</span>, then restart Claude.</li>
        <li><strong>Claude Code:</strong> choose <span class="kbd">Turn on in Claude Code</span>, then start a new session there. This needs version 0.1.7.</li>
      </ul>
      <p>From version 0.1.2, Claude on the web and your phone works too, through <a href="#sync">sync</a>. It sees only the tasks an AI added and the ones you share with it, and never one about an email.</p>
      <p>Then ask Claude to put its questions in TimeBox. It reads your answers when you ask it to, or on a schedule you give it. On the same computer, Claude can see your tasks and notes, but not the text of your emails. It can&rsquo;t delete anything or send email.</p>
    </section>

    <section id="sync" class="prose">
      <h2>Sync</h2>
      <p>From version 0.1.2, TimeBox can keep the same tasks on all your computers. Under <span class="kbd">Connections</span>, choose <span class="kbd">Turn on sync</span> and keep the recovery code it shows: it is the only way back to your tasks if you lose all your devices. On the other computer, choose <span class="kbd">Link to my other device</span>.</p>
      <p>Your tasks are encrypted before they leave your computer, and what your emails say is never sent. To delete what our sync service has, choose <span class="kbd">Turn off everywhere</span>.</p>
    </section>

    <section id="reminders" class="prose">
      <h2>Reminders</h2>
      <p>TimeBox reminds you when a task is due: at its time, or at 8 in the morning when it has none. It keeps running in the menu bar (Mac) or tray (Windows) after you close the window; quit it from there. You can turn off reminders, or start TimeBox when you log in, under <span class="kbd">Connections</span>, <strong>This computer</strong>.</p>
    </section>

    <section id="data" class="prose">
      <h2>Your data</h2>
      <p>Everything TimeBox keeps is in one folder on your computer. Mac: <code>~/Library/Application Support/studio.turtlebox.timebox</code>. Windows: <code>%APPDATA%\\studio.turtlebox.timebox</code>.</p>
      <p>To back it up, quit TimeBox and copy that folder. To remove everything, turn sync off and sign out of Google in TimeBox first, quit it, uninstall it, and delete the folder. The <a href="/app-privacy.html">TimeBox privacy notice</a> has the details.</p>
    </section>

    <section id="help" class="prose">
      <h2>Get help</h2>
      <p><a href="/report.html">Report an issue</a> and it comes straight to the people who make TimeBox. Add your email if you want a reply. Or write to <a href="mailto:{SUPPORT}">{SUPPORT}</a>. We usually reply within two business days.</p>
      <p>Tell us your TimeBox version (at the bottom of <span class="kbd">Connections</span>) and whether you use a Mac or Windows. Please don&rsquo;t send the text of your emails.</p>
    </section>
  </main>'''


# ---------- the TimeBox privacy notice: what the app itself keeps and sends (legal/timebox_notice.py) ----------
APP_PRIVACY = f'<main id="main" class="cv-notice">\n{NOTICE}\n</main>'


# ---------- report an issue: Backer's form (backer/build.py), for TimeBox, without the NAS field ----------
def report():
    s = bl.bp.REPORT
    s = re.sub(r'\n      <div class="field">\n        <label for="nas">.*?\n      </div>', "", s, flags=re.S)
    for a, b in (("'nas', ", ""), ("    if (d.nas) msg += '\\n\\nNAS: ' + d.nas;\n", ""), ("app: 'backer'", "app: 'timebox'"),
                 ("&ldquo;Backup stops at 40%&rdquo;", "&ldquo;A starred email did not show up&rdquo;"),
                 ('placeholder="1.0.0"', 'placeholder="0.1.1"'), ('href="/backer/"', 'href="/"'), ("Backer", "TimeBox"),
                 ("Please do not include passwords or license keys.", "Please do not include passwords or the text of your emails.")):
        assert a in s, a
        s = s.replace(a, b)
    assert "nas" not in s.lower() and "backer" not in s.lower()
    return bl.bp.turnstile(s, bl.CFG, "dark").replace("{{SUPPORT_EMAIL}}", SUPPORT)


def notes():
    """Every shipped TimeBox version and what changed, from turtlebox/release-notes/timebox.json (shared with turtlebox.studio)."""
    latest = release_notes.versions("timebox")[0]["version"]
    inner = release_notes.body("timebox", download=lambda v: "/#download" if READY and v == latest else None, back=("/", "Back to TimeBox"))
    return f'<main id="main" class="rn-page wrap">\n{inner}\n</main>'


SENT = '''
  <main id="main" class="bk-simple wrap">
    <h1>Thanks, we have your report.</h1>
    <p class="lede">The people who make TimeBox will read it.</p>
    <a class="btn" href="/">Back to TimeBox</a>
  </main>'''

NOT_FOUND = '''
  <main id="main" class="bk-simple wrap">
    <h1>That page isn&rsquo;t here.</h1>
    <p class="lede">The link may be old or mistyped.</p>
    <a class="btn" href="/">Go to TimeBox</a>
  </main>'''


def legal(fn):
    return f'{lp.STYLE}\n<main id="main" class="legal wrap">\n{fn("timebox")}\n</main>'


DESC = ("TimeBox is a to-do app for Mac and Windows. Your own tasks, the emails you star in Gmail and the questions Claude has "
        "for you, in one list on your computer.")

PAGES = [  # path, file, title, description, body, current nav, noindex
    ("/", "index.html", "TimeBox: everything that needs you, in one list", DESC, INDEX, "", False),
    ("/support.html", "support.html", "TimeBox support", "How to use TimeBox with Gmail, the AI on your computer and Claude, where your data is, and how to get help.", SUPPORT_BODY, "support", False),
    ("/report.html", "report.html", "Report an issue with TimeBox", "Tell us what went wrong with TimeBox.", report(), "support", False),
    ("/notes.html", "notes.html", "TimeBox release notes", "Every version of TimeBox and what is new, better or fixed in each.", notes(), "support", False),
    ("/report-sent.html", "report-sent.html", "Report received", "", SENT, "", True),
    ("/app-privacy.html", "app-privacy.html", "TimeBox privacy notice", "What TimeBox keeps on your computer, what it sends, and how it uses your Gmail if you connect it.", APP_PRIVACY, "privacy", False),
    ("/terms.html", "terms.html", "Terms of service | TimeBox", "The terms for using timeboxai.co and TimeBox.", legal(lp.terms), "", False),
    ("/refund.html", "refund.html", "Refund policy | TimeBox", "How refunds work for Turtlebox apps.", legal(lp.refund), "", False),
    ("/privacy.html", "privacy.html", "Privacy notice | TimeBox", "What personal data timeboxai.co and Turtlebox collect and how it is used.", legal(lp.privacy), "", False),
    ("/contact.html", "contact.html", "Contact | TimeBox", "How to reach the people who make TimeBox.", legal(lp.contact), "", False),
    ("/404.html", "404.html", "Page not found | TimeBox", "", NOT_FOUND, "", True),
]

MOTION_SHOTS = sorted({ch["a"][0] for ch in P["chapters"]} | {P["collage"]["center"][0], "timebox-gmail"})


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    A_ = os.path.join(OUT, "assets")
    os.makedirs(A_)
    for path, fname, title, desc, body, cur, noindex in PAGES:
        text = add_tag(page(path, title, desc, body, cur, noindex, extra=bl.REVEAL if fname == "index.html" else ""))
        if "{{" in text or (fname not in ("privacy.html", "terms.html") and re.search(r"Backer|/backer/|CeeVee", text)):
            raise SystemExit(f"{fname}: unfilled placeholder or a leftover from another app")
        open(os.path.join(OUT, fname), "w").write(text)
    open(os.path.join(A_, "styles.css"), "w").write(bl.dark_css())
    for src, name in ((os.path.join(TB, "assets", "store.css"), "store.css"), (os.path.join(ROOT, "backer", "backer.css"), "backer.css"),
                      (os.path.join(ROOT, "backerlive", "site.css"), "site.css"), (os.path.join(ROOT, "ceeveejobs", "site.css"), "app.css"),
                      (os.path.join(HERE, "site.css"), "timebox.css")):
        copy(src, os.path.join(A_, name))
    for f in os.listdir(os.path.join(TB, "assets", "fonts")):
        copy(os.path.join(TB, "assets", "fonts", f), os.path.join(A_, "fonts", f))
    icon = os.path.join(TB, "assets", "icons", "timebox.svg")
    copy(icon, os.path.join(A_, "icons", "timebox.svg"))
    copy(icon, os.path.join(OUT, "favicon.svg"))
    for n in MOTION_SHOTS:  # a dark site gets the light-theme screens (the dark ones are for the light turtlebox.studio)
        copy(os.path.join(TB, "assets", "motion", n + "-light.webp"), os.path.join(A_, "motion", n + ".webp"))
    shutil.copytree(os.path.join(HERE, "static"), OUT, dirs_exist_ok=True)

    urls = [p for p, _, _, _, _, _, noindex in PAGES if not noindex]
    open(os.path.join(OUT, "sitemap.xml"), "w").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{DOMAIN}{u}</loc></url>\n" for u in urls) + "</urlset>\n")
    open(os.path.join(OUT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\n\nSitemap: {DOMAIN}/sitemap.xml\n")
    print(f"timeboxai.co built into {os.path.relpath(OUT, ROOT)}/ ({len(PAGES)} pages, downloads {'on' if READY else 'not out yet'}, {'on sale' if ON_SALE else 'no price yet'})")


if __name__ == "__main__":
    main()

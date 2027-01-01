#!/usr/bin/env python3
"""Builds goldenplan.ai, Golden's own website, into goldenplan/site/ (not committed; the deploy builds it).

  python3 goldenplan/build.py           writes goldenplan/site/

Made the same way as backer.live and ceevee.jobs (backerlive/build.py, ceeveejobs/build.py): everything about Golden lives
on goldenplan.ai (the one-page product page, downloads, support, issue reports, the thank-you page and the policy pages
Paddle asks for). Only payment happens on turtlebox.studio, whose shared checkout page opens the Paddle checkout and sends
the buyer back to goldenplan.ai/thanks.html:

  ?buy=golden                         Golden, $39.99 once
  ?buy=goldenaimonth / goldenaiyear   Golden Pro, which includes Golden itself while subscribed
  ?buy=goldeninvestormonth / goldeninvestoryear   Golden Investor, the same with more in it
  (?buy=goldenplusmonth / goldenplusyear, Basic and Pro in one checkout, is not linked any more; old links still work)

Orders and keys are in the Turtlebox account (turtlebox.studio/account/).

The words come from the same places as turtlebox.studio/golden/: APP_PAGES["golden"] in turtlebox/build.py, turtlebox/apps.json
(prices), the chapters in turtlebox/motion.py, and the policy text in legal/build.py (site key "golden"). The look is
backer.live's: the Turtlebox UI web layer in DARK mode, with backer.live's stylesheet (backerlive/site.css), ceevee.jobs'
additions (ceeveejobs/site.css) and a few Golden ones in goldenplan/site.css.
"""
import ast, html, importlib.util, json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, "site")
TB = os.path.join(ROOT, "turtlebox")
V = "gp6"  # cache tag for this site's CSS

DOMAIN = "https://goldenplan.ai"
CHECKOUT = "https://turtlebox.studio/checkout/?buy="
BUY = "/#pricing"  # every general Buy button goes to the plans; only a plan's own button opens checkout
ACCOUNT = "https://turtlebox.studio/account/"
SUPPORT = "info@turtlebox.studio"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bl = load("backerlive_build", os.path.join(ROOT, "backerlive", "build.py"))  # dark stylesheet, copy blocks, reveal script
lp = bl.lp                                                                   # legal/build.py (policy text)
import motion                                   # noqa: E402  (turtlebox/, on sys.path via backer/build.py)
from site_legal import footer_block, PADDLE_FOOTNOTE  # noqa: E402
from gtag import add_tag  # noqa: E402  Google tag and consent banner, the same as turtlebox.studio, backer.live and ceevee.jobs
from showcase import feature_groups  # noqa: E402
from dlcount import dl_url, SRC_JS  # noqa: E402  counted downloads and checkout attribution for the funnel dashboard


def tb_values(*names):
    """Plain values from turtlebox/build.py, read without running it (running it rewrites turtlebox.studio's pages)."""
    tree = ast.parse(open(os.path.join(TB, "build.py")).read())
    found = {n.targets[0].id: ast.literal_eval(n.value) for n in tree.body
             if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id in names}
    return [found[n] for n in names]


(APP_PAGES,) = tb_values("APP_PAGES")
G = APP_PAGES["golden"]
A = next(a for a in json.load(open(os.path.join(TB, "apps.json"))) if a["slug"] == "golden")
PRICE = A["price"]
PLANS = [p for p in A["plans"] if p.get("price_id")]
assert [p["label"] for p in PLANS] == ["Monthly", "Yearly"], "Golden Pro's plans changed: update the checkout keys"
TIERS = json.load(open(os.path.join(HERE, "tiers.json")))
INVESTOR = next(p for p in TIERS["plans"] if p["key"] == "investor")
INVESTOR_ON = all(os.environ.get(v, "").strip() for v in INVESTOR["price_id_vars"])  # buttons only once Paddle has the prices
INVESTOR_COUPON = os.environ.get(INVESTOR["coupon_var"], "").strip()
TRIAL = G["trial"]
READY = bool(TRIAL.get("ready"))
P = motion.PAGES["golden"]
e = lambda s: html.escape(s, quote=True)
WIN_NOTE = TRIAL.get("win_note") or "The installer isn't code-signed yet, so Windows may warn you. Choose More info, then Run anyway."
MAC_NOTE = "If your Mac says it can't check the app, right-click it and choose Open."


# ---------- shared page parts ----------
ICON = '<img class="brand-icon" src="/assets/icons/golden.svg" width="30" height="30" alt="">'


def header(current=""):
    def a(href, label, key, cls=""):
        cur = ' aria-current="page"' if key == current else ""
        return f'<a{cls} href="{href}"{cur}>{label}</a>'
    return f'''<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="Golden home">{ICON}<span class="brand-name">Golden</span></a>
    <nav aria-label="Main">
      {a("/#features", "Features", "features", ' class="nav-wide"')}
      {a("/#privacy", "Privacy", "privacy", ' class="nav-wide"')}
      {a("/#banks", "Bank linking", "banks", ' class="nav-wide"')}
      {a("/#pricing", "Pricing", "pricing", ' class="nav-wide"')}
      {a("/#download", "Download", "download")}
      {a("/help.html", "Help", "help")}
      {a("/support.html", "Support", "support", ' class="nav-wide"')}
      <a class="btn btn-small nav-buy" href="{BUY}">See plans</a>
    </nav>
  </div>
</header>'''


def footer():
    return f'''<footer class="site-footer">
  <div class="wrap">
    <p class="bk-privacy"><strong>Privacy.</strong> Golden runs on your computer: your statements, books and plan stay there, in an encrypted database, and are not sent to us. Golden checks its license and updates, and sends anonymous counts of which features are used (never amounts, names, files or anything you type). This website uses Google Analytics to count visits and see which of our ads work; in the EEA, the UK and Switzerland only if you accept. <a href="/privacy.html">Privacy notice</a></p>
    {PADDLE_FOOTNOTE}
    <div class="foot" style="margin-top:var(--space-sm)">
      <p><a href="/#download">Download</a> &middot; <a href="/help.html">Help</a> &middot; <a href="/support.html">Support</a> &middot; <a href="/notes.html">Release notes</a> &middot; <a href="/report.html">Report an issue</a> &middot; <a href="{ACCOUNT}">Your orders and keys</a> &middot; <a href="https://turtlebox.studio">Turtlebox</a></p>
      {footer_block("golden")}
    </div>
  </div>
</footer>'''


def page(path, title, desc, body, current="", noindex=False, extra=""):
    canonical = DOMAIN + path
    meta = f'<meta name="description" content="{e(desc)}">\n' if desc else ""
    if noindex:
        meta += '<meta name="robots" content="noindex">\n'
    css = "\n".join(f'<link rel="stylesheet" href="/assets/{f}?v={V}">' for f in ("styles.css", "store.css", "backer.css", "site.css", "app.css", "golden.css"))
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


# ---------- downloads: the latest stable installers at dl.turtlebox.studio/golden/latest/ ----------
def downloads():
    if not READY:
        return f'''      <div class="cv-soon">
        <div>
          <h3>Downloads are being updated</h3>
          <p>Golden for {e(TRIAL["macos"])} and {e(TRIAL["windows"])} will be back here shortly. Leave your email and we&rsquo;ll tell you when a new version is out.</p>
        </div>
        <form class="notify-form" action="https://highturtle.com/api/subscribe" method="POST">
          <label for="n-dl">Email me about Golden releases</label>
          <div class="notify-row">
            <input id="n-dl" name="email" type="email" autocomplete="email" required placeholder="you@example.com">
            <button class="btn btn-small" type="submit">Email me</button>
          </div>
          <p class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></p>
          <p class="fine">You join the High Turtle list for release news. We confirm your address first, and you can unsubscribe any time. <a href="/privacy.html">Privacy</a></p>
        </form>
      </div>'''
    return f'''      <div class="downloads downloads-trial">
        <div class="dl dl-mac">
          <h2>macOS <span class="rec">For this computer</span></h2>
          <p class="req">{e(TRIAL["macos"])}</p>
          <p class="note">Open the DMG and drag Golden to Applications. Not available for Intel Macs. {e(MAC_NOTE)}</p>
          <a class="btn" data-dl="mac" href="{e(dl_url("golden", "mac", TRIAL["mac_url"]))}">Download for macOS</a>
          <p class="file">{e(TRIAL["mac_file"])}</p>
        </div>
        <div class="dl dl-win">
          <h2>Windows <span class="rec">For this computer</span></h2>
          <p class="req">{e(TRIAL["windows"])}</p>
          <p class="note">{e(WIN_NOTE)}</p>
          <a class="btn" data-dl="win" href="{e(dl_url("golden", "win", TRIAL["win_url"]))}">Download for Windows</a>
          <p class="file">{e(TRIAL["win_file"])}</p>
        </div>
      </div>
      <div class="meta"><span>The trial has every feature. After 14 days Golden turns read-only until you add a key; you can still view and export everything. {e(TRIAL.get("note", ""))} <a href="/notes.html">What&rsquo;s new</a></span></div>
{SRC_JS}'''


# The privacy panel. Every line has to match the app's own list of outside services (connections.rs in the golden repo, shown
# in Settings, Privacy) and the help articles private-mode, where-data-is-kept and what-ai-can-see.
PRIVACY_WHY = [
    ("Not stored in the cloud", "There is no Golden account and no online copy of your finances with us. Your accounts, transactions and plan are in a database on your own computer."),
    ("Nothing here for hackers", "Break into our servers and you would not find your balances, because we don't have them. The database on your computer is encrypted, and the key stays in your Mac's keychain or Windows Credential Manager."),
    ("AI answers to you", "Golden's own AI runs on your computer, even with the internet off. Nothing you ask it is sent out or used to train anyone's AI. Cloud AI stays off unless you choose it."),
]
PRIVACY_ALL = [
    ("Private mode from the start", "Bank linking, cloud AI, assistants and sharing are all off until you turn them on."),
    ("Every connection listed", "One screen shows each outside service, what it is sent and whether it's in use."),
    ("No AI, if you prefer", "Pick AI on your computer, in the cloud, or none. Golden does the math itself either way."),
    ("Names masked for cloud AI", "If you choose cloud AI, names, emails and phone numbers are swapped out first by default. Account numbers are never sent."),
    ("Assistants ask first", "An assistant you connect can suggest changes, never make them. Golden has no way to move your money."),
    ("Encrypted backups", "A backup every week, to a folder you pick. It stays encrypted wherever you keep it."),
    ("Share, and still keep some private", "Changes you share with a partner are sealed with a key only your two computers have."),
    ("Delete everything", "Clear all your data from Golden in one step, whenever you like."),
]


def privacy():
    why = "".join(f"<li><h3>{e(h)}</h3><p>{e(t)}</p></li>" for h, t in PRIVACY_WHY)
    every = "".join(f"<div><dt>{e(h)}</dt><dd>{e(t)}</dd></div>" for h, t in PRIVACY_ALL)
    return f"""<div class="gp-priv-head">
        <h2 id="privacy-h">Completely private, completely secure.</h2>
        <p class="lede">Many money apps keep your finances on their servers. Golden keeps them on your computer, out of reach of hackers who go after big online databases and AI companies that want your data.</p>
      </div>
      <div class="gp-priv-main">
        <ul class="gp-priv-why">{why}</ul>
        <figure><img src="/assets/privacy.webp" width="1828" height="1180" alt="The Privacy screen in Golden's settings. It says your data stays on this computer, and lists outside services, each one off." loading="lazy" decoding="async"></figure>
      </div>
      <h3 class="gp-priv-h">Every privacy feature, in every plan</h3>
      <dl class="gp-priv-all">{every}</dl>
      <p class="fine gp-priv-fine">Two things still go online in Private mode: a check for updates, which you can turn off, and an anonymous daily summary of which features are used, with basics such as your Golden version, type of computer and type of license. Neither includes your name, amounts, files or anything you type. <a href="/help/private-mode.html">See everything that can go online</a></p>"""


def banks():
    """Linking banks and cards through Plaid (APP_PAGES["golden"]["banks"] in turtlebox/build.py), with a signup while it's on its way."""
    b = G["banks"]
    chip = f'<p class="gp-soon">{e(b["soon"])}</p>' if b["soon"] else ""
    steps = "".join(f'<li><span class="num">{i}</span><h3>{e(h)}</h3><p>{e(t)}</p></li>' for i, (h, t) in enumerate(b["steps"], 1))
    points = "".join(f"<li><h3>{e(h)}</h3><p>{e(t)}</p></li>" for h, t in b["points"])
    signup = f"""<form class="notify-form gp-tell" action="https://highturtle.com/api/subscribe" method="POST">
        <label for="n-banks">Email me when bank linking opens</label>
        <div class="notify-row">
          <input id="n-banks" name="email" type="email" autocomplete="email" required placeholder="you@example.com">
          <button class="btn btn-small" type="submit">Email me</button>
        </div>
        <p class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></p>
        <p class="fine">You join the High Turtle list for release news. We confirm your address first, and you can unsubscribe any time. <a href="/privacy.html">Privacy</a></p>
      </form>""" if b["soon"] else ""
    return f"""<div class="gp-banks-top">
        <div>{chip}
          <h2 id="banks-h">{e(b["h"])}</h2>
          <p class="lede">{e(b["lede"])}</p>
          <div class="bl-cta"><a class="btn btn-quiet btn-lg" href="{BUY}">See Pro and Investor</a></div>
        </div>
        <figure><img src="/assets/banks.webp" width="1568" height="1040" alt="{e(b["alt"])}" loading="lazy" decoding="async"></figure>
      </div>
      <h3 class="gp-banks-h">How it works</h3>
      <ol class="gp-steps">{steps}</ol>
      <ul class="gp-points">{points}</ul>
      <div class="gp-banks-end"><p>{e(b["now"])}</p>{signup}</div>"""


def tier_cards():
    """Basic, Pro and Investor side by side. Buttons go to turtlebox.studio's checkout; Investor waits for its prices."""
    cards = []
    for p in TIERS["plans"]:
        on = p["key"] != "investor" or INVESTOR_ON
        alt = f' <a class="alt" href="{CHECKOUT}{p["buy_alt"]}">{e(p["alt"])}</a>' if p.get("alt") and on else (f' <span class="alt">{e(p["alt"])}</span>' if p.get("alt") else "")
        btn = (f'<a class="btn {"btn-buy" if p.get("featured") else "btn-quiet"}" href="{CHECKOUT}{p["buy"]}">Get {e(p["name"])}</a>' if on
               else '<p class="soon">Coming soon</p>')
        offer = (f'<p class="fine">Launch offer: 25% off your first year with code <strong>{e(INVESTOR_COUPON)}</strong>.</p>'
                 if p["key"] == "investor" and on and INVESTOR_COUPON else "")
        cls = "tier tier-featured" if p.get("featured") else "tier"
        cards.append(f'<div class="{cls}" data-tier="{e(p["key"])}"><h3>{e(p["name"])}</h3>'
                     f'<p class="amount"><strong>{e(p["price"])}</strong> {e(p["per"])}{alt}</p>'
                     f'<p>{e(p["blurb"])}</p>{btn}{offer}</div>')
    return '<div class="tiers">' + "".join(cards) + "</div>"


def cell(v):
    if v is True:
        return '<td class="yes"><span aria-hidden="true">&#10003;</span><span class="sr">Included</span></td>'
    if v is False:
        return '<td class="no"><span aria-hidden="true">&ndash;</span><span class="sr">Not included</span></td>'
    return f"<td>{e(v)}</td>"


def tier_matrix():
    heads = "".join(f'<th scope="col">{e(p["name"].replace("Golden ", ""))}</th>' for p in TIERS["plans"])
    rows, last = [], None
    for area, feature, *vals in TIERS["matrix"]:
        if area != last:
            rows.append(f'<tr class="area"><th scope="rowgroup" colspan="{1 + len(vals)}">{e(area)}</th></tr>')
            last = area
        rows.append(f'<tr><th scope="row">{e(feature)}</th>{"".join(cell(v) for v in vals)}</tr>')
    return (f'<div class="matrix-wrap"><table class="matrix"><caption class="sr">What each Golden plan includes</caption>'
            f'<thead><tr><th scope="col">Feature</th>{heads}</tr></thead><tbody>{"".join(rows)}</tbody></table></div>')


TRY = ("Try free for 14 days", "#download") if READY else ("See what it does", "#features")
FACTS = "\n".join(f'        <div><dt>{e(k)}</dt><dd>{e(v)}</dd></div>' for k, v in G["facts"])
N_FEATURES = sum(len(items) for _, items in G["features"])

INDEX = f'''
  <main id="main" class="bl cv gp">
    <section class="bl-hero" aria-labelledby="bl-h1"><div class="wrap">
      <div class="bl-hero-copy">
        <p class="bl-app"><img src="/assets/icons/golden.svg" width="56" height="56" alt=""><span>Golden</span></p>
        <h1 id="bl-h1">{e(G["h1"])}</h1>
        <p class="lede">{e(P["intro"])}</p>
        <div class="bl-cta">
          <a class="btn btn-buy" href="{BUY}">See plans and prices</a>
          <a class="btn btn-quiet btn-lg" href="{TRY[1]}">{TRY[0]}</a>
        </div>
        <p class="bl-note"><strong>14-day free trial</strong>, every feature, no account and no card. Then {e(PRICE)} once, or a plan from {e(TIERS["plans"][1]["price"])} a month with more in it. For up to two of your computers, Mac or Windows.</p>
      </div>
      <figure class="bl-hero-shot">{shot(P["collage"]["center"][0], P["collage"]["center"][1], eager=True)}</figure>
    </div></section>

    <section class="bl-facts" aria-label="At a glance"><div class="wrap">
      <ul>
        <li><b>When you could retire</b><span>The month each of you can stop, and what would move it</span></li>
        <li><b>From your own statements</b><span>CSV, OFX or PDF, each line counted once, never twice</span></li>
        <li><b>Encrypted on your computer</b><span>Your books and plan are never sent to us</span></li>
        <li><b>{e(PRICE)} once</b><span>No subscription needed; the AI runs on your computer</span></li>
      </ul>
    </div></section>

    <section class="section gp-priv" id="privacy" aria-labelledby="privacy-h"><div class="wrap">
      {privacy()}
    </div></section>

    <section class="section gp-banks" id="banks" aria-labelledby="banks-h"><div class="wrap">
      {banks()}
    </div></section>

    <section class="section bl-features" id="features" aria-labelledby="features-h"><div class="wrap">
      <h2 id="features-h">What Golden does</h2>{feature_rows()}
    </div></section>

    <section class="section" id="everything" aria-labelledby="everything-h"><div class="wrap">
      <h2 id="everything-h">Everything in Golden</h2>
      <details class="cv-all">
        <summary>See all {N_FEATURES} features, from your books to taxes and big decisions</summary>
        {feature_groups(G["features"], indent="        ")}
      </details>
    </div></section>

    <section class="section bl-download" id="download" aria-labelledby="download-h"><div class="wrap">
      <h2 id="download-h">Try it free for 14 days</h2>
      <p class="lede">Every feature, no sign-up and no card. When you are ready, one key unlocks it.</p>
{downloads()}
    </div></section>

    <section class="section" id="pricing" aria-labelledby="pricing-h"><div class="wrap">
      <h2 id="pricing-h">Pricing</h2>
      <p class="lede">Every plan starts with a 14-day free trial of everything in Investor. Prices in US dollars; any sales tax or VAT is added at checkout. Each license is for up to two of your computers, any mix of Mac and Windows.</p>
      {tier_cards()}
      <p class="fine">Basic is yours once you buy it. Pro and Investor include Golden itself while you subscribe and renew until you cancel. Already own Basic? Subscribe with the same email and Golden stays yours if you ever stop. After a trial with no plan, Golden turns read-only: you can still view and export everything.</p>
      <h3 class="matrix-h" id="compare">Compare plans</h3>
      {tier_matrix()}
    </div></section>

    <section class="section" id="facts" aria-labelledby="facts-h"><div class="wrap">
      <h2 id="facts-h">Price and requirements</h2>
      <dl class="facts">
{FACTS}
      </dl>
      <p class="fine facts-fine"><a href="/support.html">Support</a> &middot; <a href="/support.html#uninstall">Uninstalling</a> &middot; <a href="/privacy.html">Privacy notice</a> &middot; <a href="/refund.html">Refund policy</a> &middot; <a href="/terms.html">Terms</a></p>
    </div></section>

    <section class="bl-end" aria-labelledby="end-h"><div class="wrap">
      <img src="/assets/icons/golden.svg" width="72" height="72" alt="">
      <h2 id="end-h">{e(P["collage"]["head"])}.</h2>
      <p>{e(P["finale"])}</p>
      <div class="bl-cta"><a class="btn btn-buy" href="{BUY}">See plans and prices</a><a class="btn btn-quiet btn-lg" href="{TRY[1]}">{TRY[0]}</a></div>
    </div></section>
  </main>'''


# ---------- support ----------
ASSIST_PROMPT = ("Help me connect the Golden household finance app to you, so you can read my books and retirement plan and answer questions about them.\n\n"
 "Golden has a local MCP server on my computer. It is off until I turn it on in Golden under Settings, Assistants "
 "(\"Let AI assistants read my Golden data\"). For the Claude desktop app, that screen has a button, Add Golden to Claude Desktop, "
 "that adds Golden to Claude's settings for me. Golden answers on my computer and opens no network port. Assistants can only read; "
 "anything they suggest waits in Golden for my approval.\n\n"
 "Please:\n"
 "1. Ask whether I use a Mac or Windows, and which app I want to connect, if you can't tell.\n"
 "2. Tell me to turn on assistant access in Golden's Settings, Assistants, and, for the Claude desktop app, to press Add Golden to Claude Desktop.\n"
 "3. Remind me to quit this app fully (from its menu bar or tray icon) and open it again, then try asking what we spent on groceries last month.\n"
 "4. If something doesn't work, help me find what's wrong one step at a time.")

SUPPORT_BODY = f'''
  <main id="main" class="bk-simple wrap support">
    <h1>Golden support</h1>
    <p class="lede">Looking for how to do something? <a href="/help.html">Read Golden&rsquo;s help</a>. Here you&rsquo;ll find installing, licenses and orders, and how to reach us when they are not enough. We usually reply within two business days.</p>

    <nav class="support-jump" aria-label="On this page">
      <a href="#install">Install</a><a href="#start">First steps</a><a href="#statements">Statements</a><a href="#license">License key</a><a href="#trial">Trial</a><a href="#turtle-ai">Pro, Investor and Turtle AI</a><a href="#assistants">Claude and other AI apps</a><a href="#data">Your data</a><a href="#problems">Problems</a><a href="#orders">Orders and refunds</a><a href="#help">Get help</a>
    </nav>

    <section id="install" class="prose">
      <h2>Install</h2>
      <h3>macOS</h3>
      <p>Golden needs macOS 13 or newer on Apple silicon. Open the Golden DMG and drag <strong>Golden</strong> to <strong>Applications</strong>. {e(MAC_NOTE)}</p>
      <h3>Windows</h3>
      <p>Golden needs Windows 10 or 11, 64-bit. Run the Golden setup file. {e(WIN_NOTE)}</p>
      <p><a href="/#download">Download Golden</a></p>
      <p>Golden tells you when a new version is ready. Nothing installs until you press <span class="kbd">Install</span>, and each update is checked against our signature first. Golden runs only while it is open and does not start at login.</p>
      <h3 id="uninstall">Uninstalling</h3>
      <p><strong>Mac:</strong> quit Golden, then drag it from Applications to the Trash. To remove your data too, delete <code>~/Library/Application Support/com.highturtle.golden</code>.</p>
      <p><strong>Windows:</strong> open <span class="kbd">Settings</span>, <span class="kbd">Apps</span>, <span class="kbd">Installed apps</span>, find Golden and choose <span class="kbd">Uninstall</span>. Tick <span class="kbd">Delete the application data</span> to remove your data too.</p>
      <p>Back up your plan first if you want to keep it.</p>
    </section>

    <section id="start" class="prose">
      <h2>First steps</h2>
      <ol class="steps">
        <li>Open Golden and read the terms of use. Your 14-day trial starts by itself.</li>
        <li>Import a statement file or two from your bank and card companies (CSV, OFX or a text PDF), or point Golden at a folder of them.</li>
        <li>Follow the guided setup, <span class="kbd">Set up Golden</span>. It has three short stages: add your accounts, tidy what came in, and your household. Golden fills in what it can from your statements, and you can skip any part and come back to it.</li>
        <li>Open <span class="kbd">Retirement</span>. Every value Golden assumed for you is marked Assumed, to keep or change.</li>
        <li>Look at the age each of you could retire, then try a &ldquo;what if&rdquo;, such as &ldquo;what if we both retire at 62&rdquo;.</li>
      </ol>
      <p>Golden is an educational planning tool, not tax, legal or investment advice. Check anything important with a qualified professional.</p>
    </section>

    <section id="statements" class="prose">
      <h2>Statements and your books</h2>
      <ul>
        <li>Most banks and card companies let you download statements or transactions as CSV or OFX (sometimes called QFX, Quicken or Money). Text PDFs work too; scanned PDFs and phone photos are read by your computer&rsquo;s own text recognition.</li>
        <li>A CSV with unfamiliar columns shows its first rows so you can pick which column is which.</li>
        <li>Importing the same month twice, or as CSV and OFX, is fine: each line counts once. Transfers between your accounts and card payments are never counted as spending.</li>
        <li>Fix a category once and Golden remembers that merchant, with Undo if it guessed wrong.</li>
      </ul>
    </section>

    <section id="license" class="prose">
      <h2>Your license key</h2>
      <p>After you buy, your key arrives by email from Turtlebox, usually within a few minutes, with a button that activates it in Golden. If the button does nothing:</p>
      <ol class="steps">
        <li>In Golden, open <span class="kbd">Settings</span>, then <span class="kbd">License</span>.</li>
        <li>Paste the key and choose <span class="kbd">Activate</span>.</li>
      </ol>
      <p>One key is for up to two of your computers, any mix of Mac and Windows.</p>
      <p>Lost the email? Sign in to <a href="{ACCOUNT}">your Turtlebox account</a> with Google, using the email address you bought with, to see your orders and keys.</p>
    </section>

    <section id="trial" class="prose">
      <h2>The free trial</h2>
      <p>Golden is free for 14 days with every feature. You do not need an account or a card. After the trial without a license, Golden turns read-only: your data is safe, and you can still look at and export everything, but not import or edit.</p>
    </section>

    <section id="turtle-ai" class="prose">
      <h2>Golden Pro, Golden Investor and Turtle AI</h2>
      <p>Golden Basic is {e(PRICE)} once, and its AI model runs on your computer with no account. Golden Pro and Golden Investor are subscriptions that include Golden itself, so you don&rsquo;t need to buy Basic first. <a href="/#compare">Compare the plans</a>.</p>
      <ul>
        <li><b>Golden Pro</b> is {" or ".join(f"{e(p['price'])} {e(p['per'])}" for p in PLANS)}. It adds Turtle AI, a faster cloud AI you can choose in place of the built-in model, with 1,000 credits a month. If the cloud isn&rsquo;t available, Golden goes back to the model on your computer.</li>
        <li><b>Golden Investor</b> is {e(INVESTOR["price"])} {e(INVESTOR["per"])} {e(INVESTOR["alt"])}{"" if INVESTOR_ON else ", coming soon"}. It adds a side for your business, more than one home and rebalancing for your investments to everything in Pro, with 2,000 credits a month.</li>
        <li>Both also include automatic bank and card updates through Plaid when they arrive in Golden. Until then you import statements as usual.</li>
        <li>Already own Basic? Subscribe with the same email address, and Golden stays yours if you ever stop.</li>
        <li>To cancel, use the link in your Paddle receipt, or write to us. The plan runs to the end of the period you paid for. If you never bought Basic, Golden turns read-only after that: you can still look at and export everything.</li>
        <li>CeeVee&rsquo;s Turtle AI add-on is separate and does not include Golden.</li>
      </ul>
    </section>

    <section id="assistants" class="prose">
      <h2>Connect Claude or another AI app</h2>
      <p>Golden can answer an AI assistant on your computer, such as the Claude desktop app, so you can ask &ldquo;how much did we spend on dining this year?&rdquo; or &ldquo;does our plan still work if I retire at 62?&rdquo;. Access is off until you turn it on. Golden starts only when the assistant asks, answers on your computer and opens no network port. Assistants can only read: they can&rsquo;t import, change or delete anything, and anything they suggest waits for you to press <span class="kbd">Approve</span> in Golden.</p>
      <p>While access is on, Golden is not in Private mode: a cloud assistant sends what it reads to its own AI service. Turn access off to stop every assistant at once.</p>

      <h3>The quick way: let the assistant walk you through it</h3>
      <p>Copy this and paste it into a new chat in the Claude desktop app, or another AI app that can use local MCP servers.</p>
      {bl.copyblock(ASSIST_PROMPT, "Message to paste into Claude or another AI app", "copy-prompt")}

      <h3>Or set it up yourself</h3>
      <ol class="steps">
        <li>Install the Claude desktop app and open it once.</li>
        <li>In Golden, open <span class="kbd">Settings</span>, then <span class="kbd">Assistants</span>, and turn on <span class="kbd">Let AI assistants read my Golden data</span>.</li>
        <li>Press <span class="kbd">Add Golden to Claude Desktop</span>. Golden adds itself to Claude&rsquo;s settings and keeps everything else there, with a copy of the old file beside it.</li>
        <li>Quit Claude fully (from its menu bar or tray icon, not just closing the window) and open it again. Golden appears in its list of connectors.</li>
      </ol>
      <p>To let an assistant suggest changes, such as a category, a budget or a what-if to save, also turn on <span class="kbd">Let assistants suggest changes</span>. Suggestions wait in the same screen for your OK.</p>
    </section>

    <section id="data" class="prose">
      <h2>Your data</h2>
      <p>Everything Golden keeps is in an encrypted database on your computer, with the key in your computer&rsquo;s keychain. Private mode is the default: the <span class="kbd">Privacy</span> page in Settings lists every outside service and what it would send.</p>
      <ul>
        <li>Golden makes encrypted backups on a schedule, every Sunday at 2 AM unless you pick another time, keeping the last 10 in the folder you choose. <span class="kbd">Settings</span>, <span class="kbd">Backups</span> shows when the last one ran.</li>
        <li>Export a full backup to move to another computer and restore it there, or save an Excel workbook of your household.</li>
        <li>Delete everything in one step whenever you like.</li>
      </ul>
    </section>

    <section id="problems" class="prose">
      <h2>Common problems</h2>
      <ul>
        <li><strong>A statement won&rsquo;t import.</strong> Try the CSV or OFX download instead of a PDF, and check the columns Golden shows for a CSV. Scanned PDFs need to be clear enough for your computer&rsquo;s text recognition.</li>
        <li><strong>The balance doesn&rsquo;t match the statement.</strong> Golden checks each import against the closing balance the statement prints and says when they differ. A missing month is the usual cause. A transaction&rsquo;s category never changes a balance.</li>
        <li><strong>The activation button does nothing.</strong> Paste the key into <span class="kbd">Settings</span>, <span class="kbd">License</span> instead.</li>
        <li><strong>Something else went wrong.</strong> Open <span class="kbd">Settings</span>, <span class="kbd">About</span> for the version, build number and log folder, and <a href="/report.html">report an issue</a> or send them to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</li>
      </ul>
    </section>

    <section id="orders" class="prose">
      <h2>Orders, receipts and refunds</h2>
      <p>Our orders are processed by Paddle.com, our online reseller and Merchant of Record, which handles payment, sales tax, receipts and refunds. Checkout opens on turtlebox.studio, the Turtlebox store, and brings you back here when you are done.</p>
      <p>Not happy with Golden? You can have a full refund within 14 days of buying it, for any reason. Find your order at <a href="https://paddle.net">paddle.net</a>, or write to us with your order number. See the <a href="/refund.html">refund policy</a>.</p>
    </section>

    <section id="help" class="prose">
      <h2>Still stuck?</h2>
      <p><a href="/report.html">Report an issue</a> with Golden. It comes straight to the people who make Golden, and you can add your email if you want a reply. Or write to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</p>
      <p>When you write, include your Golden version and build number (<span class="kbd">Settings</span>, then <span class="kbd">About</span>) and whether you use a Mac or Windows. Please don&rsquo;t send statements, account numbers or your license key.</p>
    </section>
  </main>'''


# ---------- report an issue: Backer's form (backer/build.py), for Golden, without the NAS field ----------
LATEST = json.load(open(os.path.join(TB, "release-notes", "golden.json")))["versions"][0]["version"]


def report():
    s = bl.bp.REPORT
    s = re.sub(r'\n      <div class="field">\n        <label for="nas">.*?\n      </div>', "", s, flags=re.S)
    for a, b in (("'nas', ", ""), ("    if (d.nas) msg += '\\n\\nNAS: ' + d.nas;\n", ""), ("app: 'backer'", "app: 'golden'"),
                 ("&ldquo;Backup stops at 40%&rdquo;", "&ldquo;A statement imports twice&rdquo;"),
                 ('placeholder="1.0.0"', f'placeholder="{LATEST}"'), ('href="/backer/"', 'href="/"'), ("Backer", "Golden"),
                 ("Please do not include passwords or license keys.", "Please do not include passwords, license keys, account numbers or statements.")):
        assert a in s, a
        s = s.replace(a, b)
    assert "nas" not in s.lower() and "backer" not in s.lower()
    s = bl.bp.turnstile(s, bl.CFG, "dark")
    # Help links here with the question already typed (?about=...).
    s += """<script>(function () { var m = new URLSearchParams(location.search).get('about'), f = document.getElementById('summary'); if (m && f && !f.value) f.value = m.slice(0, 120); })();</script>"""
    return s.replace("{{SUPPORT_EMAIL}}", SUPPORT)


# ---------- help: the same articles the app shows ----------
# help/articles.json and help/shots/ come from the golden repo: `npm run help:site -- <this folder>/help`, after each release.
# Don't edit them here; the app and the website would disagree.
HELP = json.load(open(os.path.join(HERE, "help", "articles.json")))
released = tuple(int(x) for x in LATEST.split(".")[:2])
number = lambda v: tuple(int(x) for x in v.split("."))
# An article about something not released yet waits for that version.
ARTICLES = [a for a in HELP["articles"] if not a["since"] or number(a["since"]) <= released]
BY_SLUG = {a["slug"]: a for a in ARTICLES}


def help_parts(parts):
    out = []
    for p in parts:
        t = e(p["text"])
        if p["kind"] == "bold":
            t = f"<strong>{t}</strong>"
        elif p["kind"] == "link" and p["link"]["to"] == "screen":
            t = f'<strong class="scr">{t}</strong>'  # a screen in the app: there is nothing to open here
        elif p["kind"] == "link" and p["link"]["slug"] in BY_SLUG:
            t = f'<a href="/help/{p["link"]["slug"]}.html">{t}</a>'
        out.append(t)
    return "".join(out)


def help_block(b):
    if b["kind"] == "heading":
        return f'<h2 id="{re.sub(r"[^a-z0-9]+", "-", b["text"].lower()).strip("-")}">{e(b["text"])}</h2>'
    if b["kind"] == "text":
        return f'<p>{help_parts(b["parts"])}</p>'
    if b["kind"] == "list":
        tag = "ol" if b["ordered"] else "ul"
        return f"<{tag}>" + "".join(f"<li>{help_parts(i)}</li>" for i in b["items"]) + f"</{tag}>"
    row = lambda cells, tag: "<tr>" + "".join(f"<{tag}>{help_parts(c)}</{tag}>" for c in cells) + "</tr>"
    return f'<div class="help-table"><table><thead>{row(b["head"], "th")}</thead><tbody>{"".join(row(r, "td") for r in b["rows"])}</tbody></table></div>'


def is_new(a):
    return ' <span class="help-new">New in ' + a["since"] + "</span>" if a["since"] and number(a["since"]) == released else ""


# ---------- tutorial videos (videos.json, pictures in videos/) ----------
# One line per video, in the order to watch them. "published" is the day it went public on YouTube: a video without one is left
# out, so leave it empty until the video is public. "golden" is the version it was filmed in: a video also waits until that
# version is in the release notes, so it never shows something people can't download. "articles" are the help articles that show it, the main one first.
# "replaces" (optional) names an older cut, which shows until this one does.
# "note" (optional) is said under the title everywhere the video shows, for something people must know before they watch.
# Nothing is loaded from YouTube until someone presses play: the picture is ours, and VIDEO_JS swaps it for YouTube's player.
VIDEOS = [v for v in json.load(open(os.path.join(HERE, "videos.json"))) if v["published"] and number(v["golden"]) <= number(LATEST)]
VIDEOS = [v for v in VIDEOS if v["name"] not in {x.get("replaces") for x in VIDEOS}]
for v in VIDEOS:
    for gone in [s for s in v["articles"] if s not in BY_SLUG]:
        print(f"videos.json: {v['name']} names the help article {gone}, which is not on the site")
    v["articles"] = [s for s in v["articles"] if s in BY_SLUG]
VIDEO_NOTE = ('Videos play from YouTube, and nothing loads from YouTube until you press play. <a href="/privacy.html#videos">Privacy</a>. '
              "The people in them are made up, and the presenter and voice are AI-generated.")
clock = lambda s: f"{s // 60}:{s % 60:02d}"


def video(v, h="", steps=False):
    """The picture is a plain link to the video, so it works without JavaScript. h: heading tag for the title, if it is not above."""
    title, m, s = e(v["title"]), v["seconds"] // 60, v["seconds"] % 60
    note = f'<span class="hv-say">{e(v["note"])}</span>' if v.get("note") else ""
    more = f'<a href="/help/{v["articles"][0]}.html">Read the steps</a>' if steps and v["articles"] else ""
    return (f'<figure class="help-video"><a class="hv-play" href="https://www.youtube.com/watch?v={v["youtube"]}" data-yt="{v["youtube"]}" data-title="{title}" '
            f'aria-label="Play video: {title}, {m} min {s} sec"><img src="/assets/videos/{v["name"]}.webp" width="1280" height="720" alt="" loading="lazy" decoding="async">'
            f'<span class="hv-btn" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>Play {clock(v["seconds"])}</span></a>'
            f'<figcaption>{f"<{h}>{title}</{h}>" if h else f"<strong>{title}</strong>"}{note}{more}</figcaption></figure>')


def video_data(videos):
    """What search engines read, so a page can show up as a video result."""
    data = [{"@context": "https://schema.org", "@type": "VideoObject", "name": v["title"], "description": " ".join(filter(None, [v["summary"], v.get("note")])),
             "thumbnailUrl": f"{DOMAIN}/assets/videos/{v['name']}.webp", "uploadDate": v["published"],
             "duration": f"PT{v['seconds'] // 60}M{v['seconds'] % 60}S", "embedUrl": f"https://www.youtube-nocookie.com/embed/{v['youtube']}"} for v in videos]
    return f'<script type="application/ld+json">{json.dumps(data).replace("<", chr(92) + "u003c")}</script>' if data else ""


VIDEO_JS = '''<script>
(function () {
  var open = null;
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('.hv-play');
    if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    if (open) { open.frame.replaceWith(open.link); open.link.closest('.help-video').classList.remove('is-on'); }
    var f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + a.dataset.yt + '?autoplay=1&rel=0&playsinline=1';
    f.title = a.dataset.title;
    f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';  // YouTube refuses to play without the site's address (error 153)
    var box = a.closest('.help-video');
    box.classList.add('is-on');
    a.replaceWith(f);
    open = { frame: f, link: a };
    f.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'nearest' });
  });
})();
</script>'''


def help_videos():
    return f'''
  <main id="main" class="wrap help-page help-home">
    <p class="help-crumb"><a href="/help.html">Help</a></p>
    <h1>Golden tutorial videos</h1>
    <p class="lede">Short videos, most under three minutes. Follow the Riveras, a made-up household, as they sort out their money in Golden.</p>
    <div class="hv-grid">{"".join(video(v, "h2", steps=True) for v in VIDEOS)}</div>
    <p class="hv-note">{VIDEO_NOTE}</p>
  </main>{video_data(VIDEOS)}'''


def help_article(a):
    # One video per article: the one that names it earliest in its list.
    vids = sorted((v for v in VIDEOS if a["slug"] in v["articles"]), key=lambda v: v["articles"].index(a["slug"]))[:1]
    lead, rest = a["blocks"][0], a["blocks"][1:]
    pic = ""
    if a["picture"]:
        w, h = HELP["size"]["width"], HELP["size"]["height"]
        place = a["picture"].replace(" > ", ", ")
        pic = (f'<figure class="help-shot"><a href="/assets/help/{a["slug"]}.webp"><img src="/assets/help/{a["slug"]}.webp" width="{w}" height="{h}" '
               f'alt="{e(place)} in Golden, with a made-up household" loading="lazy"></a><figcaption>{e(place)} in Golden, with a made-up household.</figcaption></figure>')
    same = [x for x in ARTICLES if x["section"] == a["section"]]
    at = same.index(a)
    more = [x for x in same[at + 1:] + same[:at]][:4]
    related = "".join(f'<li><a href="/help/{x["slug"]}.html">{e(x["title"])}</a></li>' for x in more)
    return f'''
  <main id="main" class="wrap help-page">
    <p class="help-crumb"><a href="/help.html">Help</a> <span aria-hidden="true">/</span> <a href="/help.html#{a["section"]}">{e(HELP["sections"][a["section"]])}</a></p>
    <article>
      <h1>{e(a["title"])}{is_new(a)}</h1>
      {help_block(lead)}
      {"".join(video(v) for v in vids)}{f'<p class="hv-note">{VIDEO_NOTE}</p>' if vids else ""}
      {pic}
      {"".join(help_block(b) for b in rest)}
    </article>
    <div class="help-vote" data-article="{a["slug"]}">
      <p id="vote-q">Did this answer your question?</p>
      <div class="vote-btns" role="group" aria-labelledby="vote-q"><button class="btn btn-quiet btn-small" type="button" data-v="yes">Yes</button> <button class="btn btn-quiet btn-small" type="button" data-v="no">No</button></div>
      <p class="vote-said" role="status"></p>
    </div>
    <nav class="help-more" aria-labelledby="more-h">
      <h2 id="more-h">More in {e(HELP["sections"][a["section"]])}</h2>
      <ul>{related}</ul>
    </nav>
  </main>{video_data(vids)}'''


VOTE_JS = '''<script>
document.querySelectorAll('.help-vote').forEach(function (box) {
  box.querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () {
      var yes = b.dataset.v === 'yes', said = box.querySelector('.vote-said');
      if (window.gtag) gtag('event', 'help_vote', { article: box.dataset.article, answer: b.dataset.v });
      box.querySelector('.vote-btns').remove();
      box.querySelector('#vote-q').remove();
      said.textContent = yes ? 'Great, thanks for telling us.' : 'Sorry about that. ';
      if (!yes) {
        var a = document.createElement('a');
        a.href = '/report.html?about=' + encodeURIComponent('Help: ' + document.querySelector('h1').firstChild.textContent);
        a.textContent = 'Tell us what was missing';
        said.appendChild(a);
      }
    });
  });
});
</script>'''


def help_words(a):
    """Everything an article says, for the search on the help page."""
    def cells(b):
        if b["kind"] == "heading":
            return [b["text"]]
        rows = {"text": lambda: [b["parts"]], "list": lambda: b["items"], "table": lambda: b["head"] + [c for r in b["rows"] for c in r]}[b["kind"]]()
        return ["".join(p["text"] for p in r) for r in rows]
    return " ".join(t for b in a["blocks"] for t in cells(b)).lower()


def help_index():
    has_video = {s for v in VIDEOS for s in v["articles"]}
    tag = lambda a: ' <span class="help-tag">Video</span>' if a["slug"] in has_video else ""
    watch = (f'''<section class="help-watch" aria-labelledby="watch-h">
      <div class="help-watch-top"><h2 id="watch-h">Watch how it works</h2><a href="/help/videos.html">See all {len(VIDEOS)} videos</a></div>
      <div class="hv-grid">{"".join(video(v, "h3", steps=True) for v in VIDEOS[:3])}</div>
      <p class="hv-note">{VIDEO_NOTE}</p></section>''' if VIDEOS else "")
    groups = ""
    for sid, name in HELP["sections"].items():
        mine = [a for a in ARTICLES if a["section"] == sid]
        if mine:
            rows = "".join(f'<li data-t="{e(a["title"].lower())}" data-w="{e(a["summary"].lower() + " " + help_words(a))}"><a href="/help/{a["slug"]}.html"><b>{e(a["title"])}{is_new(a)}{tag(a)}</b><span>{e(a["summary"])}</span></a></li>' for a in mine)
            groups += f'<section class="help-group" id="{sid}"><h2>{e(name)}</h2><ul class="help-list">{rows}</ul></section>'
    return f'''
  <main id="main" class="wrap help-page help-home">
    <h1>How can we help?</h1>
    <p class="lede">Short, plain answers for getting the most out of Golden.</p>
    <form class="help-search" role="search" onsubmit="return false"><label class="sr" for="q">Search help</label><input id="q" type="search" placeholder="Try &ldquo;import a statement&rdquo;" autocomplete="off"></form>
    <p class="help-none" role="status"></p>
    <ul class="help-list help-found" hidden></ul>
    {watch}<div class="help-groups">{groups}</div>
    <p class="help-end">Can&rsquo;t find it? <a href="/support.html">Golden support</a> covers orders and license keys, or <a href="/report.html">write to us</a>.</p>
  </main>'''


# Matches the app's own search (searchHelp in golden's help/articles.ts): every word that matters must be there, titles first.
SEARCH_JS = '''<script>
(function () {
  var q = document.getElementById('q'), found = document.querySelector('.help-found'), groups = document.querySelector('.help-groups'), none = document.querySelector('.help-none'), watch = document.querySelector('.help-watch');
  var rows = [].slice.call(groups.querySelectorAll('li'));
  var filler = ' a an and are can do does for from get how i in is it my of on or the this to what when where which why with you your '.split(' ');
  function stem(w) { return w.length > 5 ? w.replace(/(?:ing|ed|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w; }
  function run() {
    var text = q.value.trim(), words = (text.toLowerCase().match(/[a-z0-9]+(?:'[a-z]+)?/g) || []).filter(function (w) { return filler.indexOf(w) < 0; }).map(stem);
    found.textContent = ''; none.textContent = '';
    groups.hidden = !!text; if (watch) watch.hidden = !!text; found.hidden = !text;
    if (!text) return;
    var hits = !words.length ? [] : rows.map(function (li) {
      var score = 0;
      for (var i = 0; i < words.length; i++) {
        var at = new RegExp('(?:^|[^a-z0-9])' + words[i]);
        var s = at.test(li.dataset.t) ? 8 : at.test(li.dataset.w) ? 1 : 0;
        if (!s) return { li: li, score: 0 };
        score += s;
      }
      return { li: li, score: score };
    }).filter(function (x) { return x.score; }).sort(function (a, b) { return b.score - a.score; });
    hits.forEach(function (x) { found.appendChild(x.li.cloneNode(true)); });
    none.textContent = hits.length ? hits.length + (hits.length === 1 ? ' article' : ' articles') : 'No article matches that yet. Try fewer words, or ';
    if (!hits.length) {
      var a = document.createElement('a');
      a.href = '/report.html?about=' + encodeURIComponent(text);
      a.textContent = 'ask us';
      none.appendChild(a); none.appendChild(document.createTextNode('.'));
    }
  }
  q.addEventListener('input', run);
  if (q.value) run();
})();
</script>'''


SENT = '''
  <main id="main" class="bk-simple wrap">
    <h1>Thanks, we have your report.</h1>
    <p class="lede">The people who make Golden will read it.</p>
    <a class="btn" href="/">Back to Golden</a>
  </main>'''

THANKS = f'''
  <main id="main" class="bk-simple wrap">
    <div id="t-app">
      <h1>Thanks for buying Golden.</h1>
      <p class="lede">Your license key is on its way by email from Turtlebox, usually within a few minutes, with a button that activates it in Golden. Paddle, our Merchant of Record, sends the receipt separately.</p>
      <p id="t-plus" hidden>Golden Pro is on the same key. To use its cloud AI, choose Turtle AI in Golden&rsquo;s <span class="kbd">Settings</span>, <span class="kbd">AI</span> once the key is in.</p>
      <p>If the button does nothing:</p>
      <ol class="steps">
        <li>Open Golden, then go to <span class="kbd">Settings</span> and <span class="kbd">License</span>.</li>
        <li>Paste the key and choose <span class="kbd">Activate</span>.</li>
      </ol>
      <p class="lede">One key is for up to two of your computers.</p>
    </div>
    <div id="t-addon" hidden>
      <h1>Thanks for subscribing to <span id="t-plan">Golden Pro</span>.</h1>
      <p class="lede">Your key is on its way by email from Turtlebox, usually within a few minutes, with a button that activates it in Golden. It includes Golden itself while you subscribe, so there is nothing else to buy. Paddle, our Merchant of Record, sends the receipt separately.</p>
      <p>If you already have a Golden key, use the new one in its place. If the button does nothing:</p>
      <ol class="steps">
        <li>Open Golden, then go to <span class="kbd">Settings</span> and <span class="kbd">License</span>.</li>
        <li>Paste the new key and choose <span class="kbd">Activate</span>.</li>
      </ol>
      <p>To use the cloud AI, choose Turtle AI in <span class="kbd">Settings</span>, <span class="kbd">AI</span>. One key is for up to two of your computers.</p>
    </div>
    <p>See your purchases and invoices any time in <a href="{ACCOUNT}">your Turtlebox account</a> (sign in with Google).</p>
    <p>{'<a class="btn" href="/#download">Download Golden</a>' if READY else ''}</p>
    <p>Need help? Read <a href="/support.html">Golden support</a>, <a href="/report.html">report an issue</a> or write to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</p>
  </main>
<script>
if (/[?&]investor=1/.test(location.search)) document.getElementById('t-plan').textContent = 'Golden Investor';
if (/[?&](addon|investor)=1/.test(location.search)) {{ document.getElementById('t-app').hidden = true; document.getElementById('t-addon').hidden = false; }}
if (/[?&]plus=1/.test(location.search)) document.getElementById('t-plus').hidden = false;
</script>'''

NOT_FOUND = '''
  <main id="main" class="bk-simple wrap">
    <h1>That page isn&rsquo;t here.</h1>
    <p class="lede">The link may be old or mistyped.</p>
    <a class="btn" href="/">Go to Golden</a>
  </main>'''


def legal(fname):
    fn = {"terms.html": lp.terms, "refund.html": lp.refund, "privacy.html": lp.privacy, "contact.html": lp.contact}[fname]
    return f'{lp.STYLE}\n<main id="main" class="legal wrap">\n{fn("golden")}\n</main>'


def notes():
    """Every shipped Golden version and what changed, from turtlebox/release-notes/golden.json (shared with turtlebox.studio)."""
    import release_notes
    latest = release_notes.versions("golden")[0]["version"]
    inner = release_notes.body("golden", download=lambda v: "/#download" if READY and v == latest else None, back=("/", "Back to Golden"))
    return f'<main id="main" class="rn-page wrap">{inner}</main>'


DESC = ("Budget for your dream retirement. A private budgeting app, portfolio tracker and retirement planner for Mac "
        f"and Windows. {PRICE} once, 14-day free trial.")

PAGES = [  # path, file, title, description, body, current nav, noindex
    ("/", "index.html", "Golden: budgeting app and retirement planner for Mac and Windows", DESC, INDEX, "", False),
    ("/support.html", "support.html", "Golden support", "Install Golden, import statements, activate your license key, compare plans, connecting Claude, your data and getting help.", SUPPORT_BODY, "support", False),
    ("/help.html", "help.html", "Golden help", "Short, plain answers for Golden: setting up, importing statements, reading your numbers, planning retirement and fixing problems.", help_index(), "help", False),
    *([("/help/videos.html", "help/videos.html", "Golden tutorial videos | Golden help", "Short videos that show Golden step by step: your net worth, spending, budget, goals, debts, investments, retirement and taxes.", help_videos(), "help", False)] if VIDEOS else []),
    *((f"/help/{a['slug']}.html", f"help/{a['slug']}.html", f"{a['title']} | Golden help", a["summary"], help_article(a), "help", False) for a in ARTICLES),
    ("/notes.html", "notes.html", "Golden release notes", "Every version of Golden and what is new, better or fixed in each.", notes(), "support", False),
    ("/report.html", "report.html", "Report an issue with Golden", "Tell us what went wrong with Golden.", report(), "support", False),
    ("/report-sent.html", "report-sent.html", "Report received", "", SENT, "", True),
    ("/thanks.html", "thanks.html", "Thanks for buying Golden", "", THANKS, "", True),
    ("/terms.html", "terms.html", "Terms of service | Golden", "The terms for using goldenplan.ai and buying Golden.", legal("terms.html"), "", False),
    ("/refund.html", "refund.html", "Refund policy | Golden", "How to get a refund for a Golden purchase.", legal("refund.html"), "", False),
    ("/privacy.html", "privacy.html", "Privacy notice | Golden", "What personal data goldenplan.ai and Turtlebox collect and how it is used.", legal("privacy.html"), "", False),
    ("/contact.html", "contact.html", "Contact | Golden", "How to reach the people who make Golden.", legal("contact.html"), "", False),
    ("/404.html", "404.html", "Page not found | Golden", "", NOT_FOUND, "", True),
]

MOTION_SHOTS = sorted({ch["a"][0] for ch in P["chapters"]} | {P["collage"]["center"][0]})


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    for path, fname, title, desc, body, cur, noindex in PAGES:
        extra = bl.REVEAL if fname == "index.html" else {"support.html": bl.COPY_JS, "help.html": SEARCH_JS}.get(fname, VOTE_JS if fname.startswith("help/") else "")
        if 'class="hv-play"' in body:
            extra += VIDEO_JS
        html_ = add_tag(page(path, title, desc, body, cur, noindex, extra=extra))
        os.makedirs(os.path.dirname(os.path.join(OUT, fname)), exist_ok=True)
        open(os.path.join(OUT, fname), "w").write(html_)
    A_ = os.path.join(OUT, "assets")
    os.makedirs(A_)
    open(os.path.join(A_, "styles.css"), "w").write(bl.dark_css())
    copy(os.path.join(TB, "assets", "store.css"), os.path.join(A_, "store.css"))
    copy(os.path.join(ROOT, "backer", "backer.css"), os.path.join(A_, "backer.css"))
    copy(os.path.join(ROOT, "backerlive", "site.css"), os.path.join(A_, "site.css"))
    copy(os.path.join(ROOT, "ceeveejobs", "site.css"), os.path.join(A_, "app.css"))
    copy(os.path.join(HERE, "site.css"), os.path.join(A_, "golden.css"))
    for f in os.listdir(os.path.join(TB, "assets", "fonts")):
        copy(os.path.join(TB, "assets", "fonts", f), os.path.join(A_, "fonts", f))
    copy(os.path.join(TB, "assets", "icons", "golden.svg"), os.path.join(A_, "icons", "golden.svg"))
    for n in MOTION_SHOTS:
        copy(os.path.join(TB, "assets", "motion", n + ".webp"), os.path.join(A_, "motion", n + ".webp"))
    for a in ARTICLES:
        if a["picture"]:
            copy(os.path.join(HERE, "help", "shots", a["slug"] + ".webp"), os.path.join(A_, "help", a["slug"] + ".webp"))
    for v in VIDEOS:
        copy(os.path.join(HERE, "videos", v["name"] + ".webp"), os.path.join(A_, "videos", v["name"] + ".webp"))
    static = os.path.join(HERE, "static")
    for dirpath, _, files in os.walk(static):
        for f in files:
            rel = os.path.relpath(os.path.join(dirpath, f), static)
            copy(os.path.join(dirpath, f), os.path.join(OUT, rel))
    copy(os.path.join(TB, "assets", "icons", "golden.svg"), os.path.join(OUT, "favicon.svg"))

    urls = [p for p, _, _, _, _, _, noindex in PAGES if not noindex]
    open(os.path.join(OUT, "sitemap.xml"), "w").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{DOMAIN}{u}</loc></url>\n" for u in urls) + "</urlset>\n")
    open(os.path.join(OUT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\n\nSitemap: {DOMAIN}/sitemap.xml\n")
    for f in os.listdir(OUT):
        if f.endswith(".html"):
            t = open(os.path.join(OUT, f)).read()
            # Release notes may name the other Turtlebox apps (shared AI components), so only links to Backer count there.
            backer = "/backer/" in t if f == "notes.html" else ("Backer" in t or "/backer/" in t)
            if "{{" in t or (f not in ("privacy.html", "terms.html") and backer):
                raise SystemExit(f"{f}: unfilled placeholder or a Backer leftover")
    print(f"goldenplan.ai built into {os.path.relpath(OUT, ROOT)}/ ({len(PAGES)} pages, {len(MOTION_SHOTS)} screenshots, downloads {'on' if READY else 'off'})")


if __name__ == "__main__":
    main()

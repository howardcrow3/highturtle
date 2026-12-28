#!/usr/bin/env python3
"""Builds ceevee.jobs, CeeVee's own website, into ceeveejobs/site/ (not committed; the deploy builds it).

  python3 ceeveejobs/build.py           writes ceeveejobs/site/

Made the same way as backer.live (backerlive/build.py): everything about CeeVee lives on ceevee.jobs (the one-page
product page, downloads, support, issue reports, the thank-you page and the policy pages Paddle asks for). Only payment
happens on turtlebox.studio, whose shared checkout page opens the Paddle checkout (turtlebox.studio/checkout/?buy=ceevee,
or ?buy=ceeveeaimonth / ?buy=ceeveeaiyear for the Turtle AI add-on) and sends the buyer back to ceevee.jobs/thanks.html.
Orders and keys are in the Turtlebox account (turtlebox.studio/account/).

The words come from the same places as turtlebox.studio/ceevee/: APP_PAGES["ceevee"] and the CeeVee privacy notice and
terms in turtlebox/build.py, turtlebox/apps.json (price and add-on), the chapters in turtlebox/motion.py, and the policy
text in legal/build.py (site key "ceevee"). The look is backer.live's: the Turtlebox UI web layer in DARK mode, with
backer.live's stylesheet (backerlive/site.css) and a few CeeVee additions in ceeveejobs/site.css.

Downloads: CeeVee's first public release isn't out yet. While APP_PAGES["ceevee"]["trial"]["ready"] is False the
download section offers release news instead; set it to True (one place, for both sites) when
dl.turtlebox.studio/ceevee/latest/ has the installers.
"""
import ast, html, importlib.util, json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, "site")
TB = os.path.join(ROOT, "turtlebox")
V = "cv3"  # cache tag for this site's CSS

DOMAIN = "https://ceevee.jobs"
CHECKOUT = "https://turtlebox.studio/checkout/?buy="
BUY = CHECKOUT + "ceevee"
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
from gtag import add_tag  # noqa: E402  Google tag and consent banner, the same as turtlebox.studio and backer.live
from showcase import feature_groups, extension_section, CEEVEE_EXTENSION_URL  # noqa: E402
from dlcount import dl_url, SRC_JS  # noqa: E402  counted downloads and checkout attribution for the funnel dashboard


def tb_values(*names):
    """Plain values from turtlebox/build.py, read without running it (running it rewrites turtlebox.studio's pages)."""
    tree = ast.parse(open(os.path.join(TB, "build.py")).read())
    found = {n.targets[0].id: ast.literal_eval(n.value) for n in tree.body
             if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id in names}
    return [found[n] for n in names]


APP_PAGES, APP_PRIVACY, APP_TERMS = tb_values("APP_PAGES", "ceevee_privacy", "ceevee_terms")
CV = APP_PAGES["ceevee"]
A = next(a for a in json.load(open(os.path.join(TB, "apps.json"))) if a["slug"] == "ceevee")
PRICE = A["price"]
PLANS = A["plans"]
assert [p["label"] for p in PLANS] == ["Monthly", "Yearly"]
ADDON_BUY = {"Monthly": CHECKOUT + "ceeveeaimonth", "Yearly": CHECKOUT + "ceeveeaiyear"}
TRIAL = CV["trial"]
READY = bool(TRIAL.get("ready"))
P = motion.PAGES["ceevee"]
e = lambda s: html.escape(s, quote=True)


# ---------- shared page parts ----------
ICON = '<img class="brand-icon" src="/assets/icons/ceevee.svg" width="30" height="30" alt="">'


def header(current=""):
    def a(href, label, key, cls=""):
        cur = ' aria-current="page"' if key == current else ""
        return f'<a{cls} href="{href}"{cur}>{label}</a>'
    return f'''<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="CeeVee home">{ICON}<span class="brand-name">CeeVee</span></a>
    <nav aria-label="Main">
      {a("/#features", "Features", "features", ' class="nav-wide"')}
      {a("/#pricing", "Pricing", "pricing", ' class="nav-wide"')}
      {a("/#download", "Download", "download")}
      {a("/support.html", "Support", "support")}
      <a class="btn btn-small nav-buy" href="{BUY}">Buy<span class="nav-price">&middot; {e(PRICE)}</span></a>
    </nav>
  </div>
</header>'''


def footer():
    return f'''<footer class="site-footer">
  <div class="wrap">
    <p class="bk-privacy"><strong>Privacy.</strong> CeeVee runs on your computer: your resume, jobs, documents and mail stay there and are not sent to us. CeeVee checks its license and updates, and sends one anonymous daily count of which features were used (no identifier, and no text apart from the name of a job site you ask CeeVee to follow, such as indeed.com). This website uses Google Analytics to count visits and see which of our ads work; in the EEA, the UK and Switzerland only if you accept. <a href="/app-privacy.html">CeeVee privacy notice</a> &middot; <a href="/privacy.html#website">Website privacy</a></p>
    {PADDLE_FOOTNOTE}
    <div class="foot" style="margin-top:var(--space-sm)">
      <p><a href="/#download">Download</a> &middot; <a href="/support.html">Support</a> &middot; <a href="/notes.html">Release notes</a> &middot; <a href="/report.html">Report an issue</a> &middot; <a href="/app-terms.html">CeeVee terms of use</a> &middot; <a href="{ACCOUNT}">Your orders and keys</a> &middot; <a href="https://turtlebox.studio">Turtlebox</a></p>
      {footer_block("ceevee")}
    </div>
  </div>
</footer>'''


def page(path, title, desc, body, current="", noindex=False, extra=""):
    canonical = DOMAIN + path
    meta = f'<meta name="description" content="{e(desc)}">\n' if desc else ""
    if noindex:
        meta += '<meta name="robots" content="noindex">\n'
    css = "\n".join(f'<link rel="stylesheet" href="/assets/{f}?v={V}">' for f in ("styles.css", "store.css", "backer.css", "site.css", "ceevee.css"))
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


# ---------- downloads: the installers once CeeVee's first release is out, release news until then ----------
def downloads():
    if READY:
        return f'''      <div class="downloads downloads-trial">
        <div class="dl dl-mac">
          <h2>macOS <span class="rec">For this computer</span></h2>
          <p class="req">{e(TRIAL["macos"])}</p>
          <p class="note">Open the DMG and drag CeeVee to Applications. Not available for Intel Macs.</p>
          <a class="btn" data-dl="mac" href="{e(dl_url("ceevee", "mac", TRIAL["mac_url"]))}">Download for macOS</a>
          <p class="file">{e(TRIAL["mac_file"])}</p>
        </div>
        <div class="dl dl-win">
          <h2>Windows <span class="rec">For this computer</span></h2>
          <p class="req">{e(TRIAL["windows"])}</p>
          <p class="note">{e(TRIAL["win_note"])} It installs for your user account, with no administrator password.</p>
          <a class="btn" data-dl="win" href="{e(dl_url("ceevee", "win", TRIAL["win_url"]))}">Download for Windows</a>
          <p class="file">{e(TRIAL["win_file"])}</p>
        </div>
      </div>
      <div class="meta"><span>The trial has every feature. After 14 days CeeVee turns read-only until you add a key; you can still view and export everything. <a href="/notes.html">What&rsquo;s new</a></span></div>
{SRC_JS}'''
    return f'''      <div class="cv-soon">
        <div>
          <h3>Downloads open with CeeVee&rsquo;s first public release</h3>
          <p>It will be here for {e(TRIAL["macos"])} and {e(TRIAL["windows"])}. Leave your email and we&rsquo;ll tell you the day it&rsquo;s out.</p>
        </div>
        <form class="notify-form" action="https://highturtle.com/api/subscribe" method="POST">
          <label for="n-dl">Email me when CeeVee is out</label>
          <div class="notify-row">
            <input id="n-dl" name="email" type="email" autocomplete="email" required placeholder="you@example.com">
            <button class="btn btn-small" type="submit">Email me</button>
          </div>
          <p class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></p>
          <p class="fine">You join the High Turtle list for release news. We confirm your address first, and you can unsubscribe any time. <a href="/privacy.html">Privacy</a></p>
        </form>
      </div>'''


def addon_buttons():
    return "".join(f'<a class="btn btn-quiet btn-plan" href="{ADDON_BUY[p["label"]]}">{e(p["price"])} {e(p["per"])}</a>' for p in PLANS)


TRY = ("Try free for 14 days", "#download") if READY else ("See what it does", "#features")
FACTS = "\n".join(f'        <div><dt>{e(k)}</dt><dd>{e(v)}</dd></div>' for k, v in CV["facts"])

INDEX = f'''
  <main id="main" class="bl cv">
    <section class="bl-hero" aria-labelledby="bl-h1"><div class="wrap">
      <div class="bl-hero-copy">
        <p class="bl-app"><img src="/assets/icons/ceevee.svg" width="56" height="56" alt=""><span>CeeVee</span></p>
        <h1 id="bl-h1">{e(CV["h1"])}</h1>
        <p class="lede">{e(P["intro"])}</p>
        <div class="bl-cta">
          <a class="btn btn-buy" href="{BUY}">Buy CeeVee &middot; {e(PRICE)}</a>
          <a class="btn btn-quiet btn-lg" href="{TRY[1]}">{TRY[0]}</a>
        </div>
        <p class="bl-note"><strong>14-day free trial</strong>, every feature, no card. Then {e(PRICE)} once: two computers, Mac or Windows, every 1.x update included.</p>
      </div>
      <figure class="bl-hero-shot">{shot(P["collage"]["center"][0], P["collage"]["center"][1], eager=True)}</figure>
    </div></section>

    <section class="bl-facts" aria-label="At a glance"><div class="wrap">
      <ul>
        <li><b>Every job explained</b><span>Strong, Possible or Skip, with a one-line reason</span></li>
        <li><b>Never invents experience</b><span>Gaps are flagged and asked about, never filled in</span></li>
        <li><b>Applies for you</b><span>It asks before it submits, or does it all by itself if you switch that on</span></li>
        <li><b>{e(PRICE)} once</b><span>The AI runs on your computer, with no AI account</span></li>
      </ul>
    </div></section>

    <section class="section bl-features" id="features" aria-labelledby="features-h"><div class="wrap">
      <h2 id="features-h">What CeeVee does</h2>{feature_rows()}
    </div></section>

{extension_section()}

    <section class="section" id="everything" aria-labelledby="everything-h"><div class="wrap">
      <h2 id="everything-h">Everything in CeeVee</h2>
      <details class="cv-all">
        <summary>See all {sum(len(items) for _, items in CV["features"])} features, from getting started to your network</summary>
        {feature_groups(CV["features"], indent="        ")}
      </details>
    </div></section>

    <section class="section bl-download" id="download" aria-labelledby="download-h"><div class="wrap">
      <h2 id="download-h">Try it free for 14 days</h2>
      <p class="lede">Every feature, no sign-up and no card. When you are ready, one key unlocks it.</p>
{downloads()}
    </div></section>

    <section class="section" id="pricing" aria-labelledby="pricing-h"><div class="wrap">
      <h2 id="pricing-h">Pricing</h2>
      <div class="price">
        <div>
          <h3>One-time purchase</h3>
          <p class="amount"><strong>{e(PRICE)}</strong> once, in US dollars. Any sales tax or VAT is added at checkout.</p>
          <ul>
            <li><strong>One key covers all 1.x versions.</strong> No subscription needed.</li>
            <li><strong>Use it on two computers,</strong> any mix of Mac and Windows.</li>
            <li><strong>14-day free trial</strong> with every feature.</li>
            <li>After the trial, CeeVee turns read-only. You can still view and export everything.</li>
          </ul>
          <h3 style="margin-top:var(--space-md)">What you get</h3>
          <ul>
            <li>A license key by email, a few minutes after you buy, with a link that activates it</li>
            <li>CeeVee for macOS (Apple silicon) and Windows 11 (64-bit)</li>
            <li>The AI model that runs on your computer, a one-time download of about 2.5 GB</li>
            <li>Every 1.x update, delivered in the app, and email support at {e(SUPPORT)}</li>
          </ul>
        </div>
        <a class="btn btn-buy" href="{BUY}">Buy now</a>
      </div>

      <div class="cv-addon" id="turtle-ai">
        <div>
          <h3>{e(A["plans_title"])}</h3>
          <p>{e(A["plans_note"])}</p>
          <p class="fine">Tailoring a resume or writing a cover letter takes about 40 credits, scoring a job about 1. Only what a request needs, usually your resume and the job listing, goes to Turtle AI, and nothing is kept or used to train AI models. Check out with the same email you bought CeeVee with. New to Turtle AI? Choose Turtle AI cloud in CeeVee&rsquo;s <span class="kbd">Settings</span>, <span class="kbd">AI</span> for 100 free credits, enough for one application first.</p>
        </div>
        <div class="plans-row">{addon_buttons()}</div>
      </div>
    </div></section>

    <section class="section" id="facts" aria-labelledby="facts-h"><div class="wrap">
      <h2 id="facts-h">Price and requirements</h2>
      <dl class="facts">
{FACTS}
      </dl>
      <p class="fine facts-fine"><a href="/support.html">Support</a> &middot; <a href="/app-privacy.html">CeeVee privacy notice</a> &middot; <a href="/refund.html">Refund policy</a> &middot; <a href="/terms.html">Terms</a></p>
    </div></section>

    <section class="bl-end" aria-labelledby="end-h"><div class="wrap">
      <img src="/assets/icons/ceevee.svg" width="72" height="72" alt="">
      <h2 id="end-h">{e(P["collage"]["head"])}.</h2>
      <p>{e(P["finale"])}</p>
      <div class="bl-cta"><a class="btn btn-buy" href="{BUY}">Buy CeeVee &middot; {e(PRICE)}</a><a class="btn btn-quiet btn-lg" href="{TRY[1]}">{TRY[0]}</a></div>
    </div></section>
  </main>'''


# ---------- support ----------
ASSIST_PROMPT = ("Help me connect the CeeVee job search app to you, so you can read my jobs and applications and suggest changes.\n\n"
 "CeeVee has a local MCP server on my computer. It is on by default, and the switch is in CeeVee under Settings, Claude & ChatGPT. "
 "That screen shows a command that adds CeeVee to Claude Code, and the settings for the Claude desktop app's config file "
 "(a command, plus two arguments: --mcp-stdio and the path of a connection file), each with a Copy button. It needs a secret, which CeeVee includes, and never leaves my computer.\n\n"
 "Please:\n"
 "1. Ask whether I use a Mac or Windows, and which app I want to connect, if you can't tell.\n"
 "2. Tell me to open CeeVee's Settings, Claude & ChatGPT, check the switch is on, and which of the settings shown there to copy.\n"
 "3. Tell me exactly where to paste it in this app, one step at a time. If you can make the change yourself, do it.\n"
 "4. Remind me to quit and reopen this app afterwards, then try listing my CeeVee jobs.\n"
 "Anything you ask CeeVee to change waits in CeeVee for my approval.")

SUPPORT_BODY = f'''
  <main id="main" class="bk-simple wrap support">
    <h1>CeeVee support</h1>
    <p class="lede">Answers to the common questions, and how to reach us when they are not enough. We usually reply within two business days.</p>

    <nav class="support-jump" aria-label="On this page">
      <a href="#install">Install</a><a href="#start">First steps</a><a href="#extension">Browser extension</a><a href="#license">License key</a><a href="#trial">Trial</a><a href="#turtle-ai">Turtle AI</a><a href="#email">Email and Google</a><a href="#assistants">Claude and other AI apps</a><a href="#data">Your data</a><a href="#problems">Problems</a><a href="#orders">Orders and refunds</a><a href="#help">Get help</a>
    </nav>

    <section id="install" class="prose">
      <h2>Install</h2>
      <h3>macOS</h3>
      <p>CeeVee needs macOS 13 or newer on Apple silicon. Open <code>CeeVee.dmg</code> and drag <strong>CeeVee</strong> to <strong>Applications</strong>.</p>
      <h3>Windows</h3>
      <p>CeeVee needs Windows 11, 64-bit. Run <code>CeeVee-setup.exe</code>. It installs for your user account and needs no administrator password. {e(TRIAL["win_note"])}</p>
      <p><a href="/#download">Download CeeVee</a></p>
      <p>CeeVee updates itself. To check now, open <span class="kbd">Settings</span>, then <span class="kbd">General</span>, and choose <span class="kbd">Check for updates</span>. It keeps running in the menu bar (Mac) or system tray (Windows) when you close the window; quit from there.</p>
      <h3 id="uninstall">What it installs, and uninstalling</h3>
      <p>CeeVee installs one app. It opens at login and stays in the menu bar or system tray, where you can pause it or quit. It installs no other software.</p>
      <p><strong>Mac:</strong> quit CeeVee from the menu bar, then drag it from Applications to the Trash. To remove your data too, delete <code>~/Library/Application Support/studio.turtlebox.ceevee</code>.</p>
      <p><strong>Windows:</strong> quit CeeVee from the system tray, then open <span class="kbd">Settings</span>, <span class="kbd">Apps</span>, <span class="kbd">Installed apps</span>, find CeeVee and choose <span class="kbd">Uninstall</span>. Tick <span class="kbd">Delete the application data</span> to remove your data too.</p>
    </section>

    <section id="start" class="prose">
      <h2>First steps</h2>
      <ol class="steps">
        <li>Open CeeVee. Your 14-day trial starts by itself.</li>
        <li>Sign in with Gmail if you like, and CeeVee shows the jobs and companies it already found in your mail.</li>
        <li>Choose where CeeVee writes and scores. On your own computer, the additional components are about 2.5 GB and install once, in the background.</li>
        <li>Add your resume. CeeVee shows what it found, and you pick what goes into your profile.</li>
        <li>Add the kinds of jobs you want and the companies you like, or just tell the chat: &ldquo;product manager jobs in Denver or remote, at least 120k&rdquo;.</li>
      </ol>
    </section>

    <section id="extension" class="prose">
      <h2>The browser extension</h2>
      <p>With the free CeeVee extension, CeeVee fills out job applications for you in your own browser, from your CeeVee profile. It works in Chrome, Edge and Brave.</p>
      <ol class="steps">
        <li>Open <a href="{CEEVEE_EXTENSION_URL}">CeeVee in the Chrome Web Store</a> and choose <span class="kbd">Add to Chrome</span>.</li>
        <li>With CeeVee running, click the CeeVee icon in your browser&rsquo;s toolbar (the puzzle piece menu lists it) and choose <span class="kbd">Connect to CeeVee</span>.</li>
        <li>In CeeVee, open <span class="kbd">Settings</span>, <span class="kbd">Browser</span> and choose <span class="kbd">Connect</span> to approve that browser.</li>
        <li>On a job application page, press <span class="kbd">Fill with CeeVee</span> at the bottom right. Check the form, then press Submit yourself.</li>
      </ol>
      <p>If the button is not there, click the CeeVee icon and choose <span class="kbd">Fill this page</span>. If you loaded the extension from a folder before, remove that copy on your browser&rsquo;s extensions page first.</p>
    </section>

    <section id="license" class="prose">
      <h2>Your license key</h2>
      <p>After you buy, your key arrives by email from Turtlebox, usually within a few minutes, with a link that activates it in CeeVee. If the link does nothing:</p>
      <ol class="steps">
        <li>In CeeVee, open <span class="kbd">Settings</span>, then <span class="kbd">General</span>.</li>
        <li>Paste the key and activate it.</li>
      </ol>
      <p>One key covers every 1.x version on two computers, any mix of Mac and Windows. To move CeeVee to a new computer, choose <span class="kbd">Remove from this computer</span> in <span class="kbd">Settings</span>, <span class="kbd">General</span>, then activate on the new one.</p>
      <p>Lost the email? Sign in to <a href="{ACCOUNT}">your Turtlebox account</a> with Google, using the email address you bought with, to see your orders and keys.</p>
    </section>

    <section id="trial" class="prose">
      <h2>The free trial</h2>
      <p>CeeVee is free for 14 days with every feature. You do not need to sign up or give a card. After the trial without a license, CeeVee turns read-only: you can still look at and export everything. CeeVee notices clock changes, so if it says the trial ended too early, set your computer&rsquo;s clock to the right time.</p>
    </section>

    <section id="turtle-ai" class="prose">
      <h2>Turtle AI</h2>
      <p>CeeVee&rsquo;s own AI model runs on your computer and needs no account. Turtle AI is an optional add-on that writes stronger resumes and cover letters in seconds: {" or ".join(f"{e(p['price'])} {e(p['per'])}" for p in PLANS)}, on top of the {e(PRICE)} purchase, with 1,000 credits a month. When credits run out, CeeVee switches back to the built-in model until the month resets.</p>
      <ul>
        <li>Try it first: choose <span class="kbd">Turtle AI cloud</span> in <span class="kbd">Settings</span>, <span class="kbd">AI</span> for 100 free credits, enough for one application.</li>
        <li>Buy it with the same email you bought CeeVee with, so it reaches your license: <a href="{ADDON_BUY["Monthly"]}">monthly</a> or <a href="{ADDON_BUY["Yearly"]}">yearly</a>. It is CeeVee&rsquo;s own add-on: Golden&rsquo;s Turtle AI add-on does not include CeeVee.</li>
        <li>You choose which features use it, see what is sent before it is, and can hide your phone number and home address. Nothing is kept after the reply or used to train AI models.</li>
        <li>To cancel, use the link in your Paddle receipt, or write to us. It runs to the end of the period you paid for.</li>
      </ul>
    </section>

    <section id="email" class="prose">
      <h2>Email and Google sign-in</h2>
      <p>CeeVee can read replies from employers and recruiters so it can keep your applications up to date. Connect Gmail with Google sign-in, or Outlook, Yahoo, iCloud or any other mailbox.</p>
      <ul>
        <li>Google sign-in is read-only. CeeVee cannot send, change or delete your mail.</li>
        <li>Your mail is read and stored on your computer only. It is not sent to us or anyone else.</li>
        <li>Sign out any time in <span class="kbd">Settings</span>, and revoke access at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</li>
      </ul>
      <p>The <a href="/app-privacy.html">CeeVee privacy notice</a> has the details.</p>
    </section>

    <section id="assistants" class="prose">
      <h2>Connect Claude or another AI app</h2>
      <p>CeeVee can run a local <abbr title="Model Context Protocol">MCP</abbr> server, so Claude Desktop, Claude Code or another AI app on your computer can read your jobs, applications, companies, documents and profile. It is on by default, needs a secret, and never leaves your computer. You can turn it off. An AI app can only ask for changes, such as adding a job or running a search, and each request waits for your approval in CeeVee.</p>

      <h3>The quick way: let the assistant walk you through it</h3>
      <p>Copy this and paste it into a new chat in the Claude desktop app, or another AI app that can use local MCP servers.</p>
      {bl.copyblock(ASSIST_PROMPT, "Message to paste into Claude or another AI app", "copy-prompt")}

      <h3>Or set it up yourself</h3>
      <p>In CeeVee, open <span class="kbd">Settings</span>, then <span class="kbd">Claude &amp; ChatGPT</span>, and check that the switch is on. CeeVee shows the exact settings for this computer, each with a <span class="kbd">Copy</span> button.</p>
      <ul>
        <li><strong>Claude Code:</strong> copy the <code>claude mcp add</code> command and run it in a terminal.</li>
        <li><strong>Claude desktop app:</strong> in Claude, open <span class="kbd">Settings</span>, <span class="kbd">Developer</span>, <span class="kbd">Edit Config</span>. Paste CeeVee&rsquo;s settings into <code>claude_desktop_config.json</code> (if it already has <code>"mcpServers"</code>, add just the <code>"ceevee"</code> entry inside it), save, then quit Claude completely and open it again.</li>
        <li><strong>Other AI apps</strong> that run local (STDIO) MCP servers: use the command and the two arguments from the same settings.</li>
      </ul>
      <p>Reset the secret in the same place to disconnect every AI app at once. Then ask &ldquo;What jobs does CeeVee have for me this week?&rdquo;</p>
    </section>

    <section id="data" class="prose">
      <h2>Your data</h2>
      <p>Everything CeeVee keeps is in one folder on your computer. Windows: <code>%APPDATA%\\studio.turtlebox.ceevee</code>. Mac: <code>~/Library/Application Support/studio.turtlebox.ceevee</code>.</p>
      <ul>
        <li>CeeVee can back up that data on a schedule, to a folder you pick. Or copy the folder yourself while CeeVee is closed.</li>
        <li>Save your applications as a spreadsheet (Applications, <span class="kbd">Export CSV</span>) and any document as a PDF. To delete everything, quit CeeVee and delete that folder.</li>
      </ul>
    </section>

    <section id="problems" class="prose">
      <h2>Common problems</h2>
      <ul>
        <li><strong>The additional components will not install.</strong> Check your connection and that you have about 3 GB free, then try again. Downloads resume where they stopped, and the Downloads button shows progress.</li>
        <li><strong>No jobs appear.</strong> Add a job type and some companies, or ask the chat to, then wait for the next search.</li>
        <li><strong>CeeVee closed unexpectedly.</strong> It says so on the next start. Open <span class="kbd">Settings</span>, <span class="kbd">Privacy and about</span>, <span class="kbd">Open log folder</span>, and <a href="/report.html">report an issue</a> or send the files to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</li>
        <li><strong>The activation link does nothing.</strong> Paste the key into <span class="kbd">Settings</span>, <span class="kbd">General</span> instead.</li>
      </ul>
    </section>

    <section id="orders" class="prose">
      <h2>Orders, receipts and refunds</h2>
      <p>Our orders are processed by Paddle.com, our online reseller and Merchant of Record, which handles payment, sales tax, receipts and refunds. Checkout opens on turtlebox.studio, the Turtlebox store, and brings you back here when you are done.</p>
      <p>Not happy with CeeVee? You can have a full refund within 14 days of buying it, for any reason. Find your order at <a href="https://paddle.net">paddle.net</a>, or write to us with your order number. See the <a href="/refund.html">refund policy</a>.</p>
    </section>

    <section id="help" class="prose">
      <h2>Still stuck?</h2>
      <p><a href="/report.html">Report an issue</a> with CeeVee. It comes straight to the people who make CeeVee, and you can add your email if you want a reply. Or write to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</p>
      <p>When you write, include your CeeVee version (<span class="kbd">Settings</span>, then <span class="kbd">General</span>) and whether you use a Mac or Windows. Please don&rsquo;t send your resume or license key.</p>
    </section>
  </main>'''


# ---------- report an issue: Backer's form (backer/build.py), for CeeVee, without the NAS field ----------
def report():
    s = bl.bp.REPORT
    s = re.sub(r'\n      <div class="field">\n        <label for="nas">.*?\n      </div>', "", s, flags=re.S)
    for a, b in (("'nas', ", ""), ("    if (d.nas) msg += '\\n\\nNAS: ' + d.nas;\n", ""), ("app: 'backer'", "app: 'ceevee'"),
                 ("&ldquo;Backup stops at 40%&rdquo;", "&ldquo;No jobs after the first search&rdquo;"),
                 ('placeholder="1.0.0"', 'placeholder="0.1.0"'), ('href="/backer/"', 'href="/"'), ("Backer", "CeeVee"),
                 ("Please do not include passwords or license keys.", "Please do not include passwords, license keys or your resume.")):
        assert a in s, a
        s = s.replace(a, b)
    assert "nas" not in s.lower() and "backer" not in s.lower()
    s = bl.bp.turnstile(s, bl.CFG, "dark")
    return s.replace("{{SUPPORT_EMAIL}}", SUPPORT)


SENT = '''
  <main id="main" class="bk-simple wrap">
    <h1>Thanks, we have your report.</h1>
    <p class="lede">The people who make CeeVee will read it.</p>
    <a class="btn" href="/">Back to CeeVee</a>
  </main>'''

THANKS = f'''
  <main id="main" class="bk-simple wrap">
    <div id="t-app">
      <h1>Thanks for buying CeeVee.</h1>
      <p class="lede">Your license key is on its way by email from Turtlebox, usually within a few minutes, with a link that activates it in CeeVee. Paddle, our Merchant of Record, sends the receipt separately.</p>
      <p>If the link does nothing:</p>
      <ol class="steps">
        <li>Open CeeVee, then go to <span class="kbd">Settings</span> and <span class="kbd">General</span>.</li>
        <li>Paste the key and activate it.</li>
      </ol>
      <p class="lede">One key covers all 1.x versions on two computers.</p>
    </div>
    <div id="t-addon" hidden>
      <h1>Turtle AI is on its way.</h1>
      <p class="lede">The add-on reaches the CeeVee license bought with the same email address, usually within a few minutes. Paddle, our Merchant of Record, sends the receipt.</p>
      <ol class="steps">
        <li>In CeeVee, open <span class="kbd">Settings</span>, then <span class="kbd">AI</span>.</li>
        <li>Choose <span class="kbd">Turtle AI cloud</span>, and pick which features use it.</li>
      </ol>
    </div>
    <p>See your purchases and invoices any time in <a href="{ACCOUNT}">your Turtlebox account</a> (sign in with Google).</p>
    <p>{'<a class="btn" href="/#download">Download CeeVee</a>' if READY else ''}</p>
    <p>Let CeeVee fill out job applications for you: <a href="{CEEVEE_EXTENSION_URL}">add the free extension</a> to Chrome, Edge or Brave.</p>
    <p>Need help? Read <a href="/support.html">CeeVee support</a>, <a href="/report.html">report an issue</a> or write to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</p>
  </main>
<script>if (/[?&]addon=1/.test(location.search)) {{ document.getElementById('t-app').hidden = true; document.getElementById('t-addon').hidden = false; }}</script>'''

NOT_FOUND = '''
  <main id="main" class="bk-simple wrap">
    <h1>That page isn&rsquo;t here.</h1>
    <p class="lede">The link may be old or mistyped.</p>
    <a class="btn" href="/">Go to CeeVee</a>
  </main>'''


def app_notice(s):
    """The CeeVee privacy notice and terms of use from turtlebox.studio/ceevee/, pointed at this site's pages."""
    for a, b in (('href="/ceevee/license/"', f'href="{ACCOUNT}"'), ("turtlebox.studio/ceevee/license", "your Turtlebox account"),
                 ('href="/ceevee/privacy/"', 'href="/app-privacy.html"'), ("See also the <a href=\"/terms.html\">Turtlebox site terms</a>",
                  "See also the <a href=\"/terms.html\">terms of service</a>")):
        s = s.replace(a, b)
    return f'<main id="main" class="cv-notice">\n{s}\n</main>'


def legal(fname):
    fn = {"terms.html": lp.terms, "refund.html": lp.refund, "privacy.html": lp.privacy, "contact.html": lp.contact}[fname]
    return f'{lp.STYLE}\n<main id="main" class="legal wrap">\n{fn("ceevee")}\n</main>'


def notes():
    """Every shipped CeeVee version and what changed, from turtlebox/release-notes/ceevee.json (shared with turtlebox.studio)."""
    import release_notes
    latest = release_notes.versions("ceevee")[0]["version"]
    inner = release_notes.body("ceevee", download=lambda v: "/#download" if READY and v == latest else None, back=("/", "Back to CeeVee"))
    return f'<main id="main" class="rn-page wrap">{inner}</main>'


DESC = ("CeeVee runs your whole job search from your own computer. It finds and scores jobs, writes a tailored resume and "
        f"cover letter for each, fills in applications for you to check and tracks replies. {PRICE} once, no subscription.")

PAGES = [  # path, file, title, description, body, current nav, noindex
    ("/", "index.html", "CeeVee: the job search app that runs on your computer", DESC, INDEX, "", False),
    ("/support.html", "support.html", "CeeVee support", "Install CeeVee, activate your license key, Turtle AI, email, connecting Claude, your data and getting help.", SUPPORT_BODY, "support", False),
    ("/notes.html", "notes.html", "CeeVee release notes", "Every version of CeeVee and what is new, better or fixed in each.", notes(), "support", False),
    ("/report.html", "report.html", "Report an issue with CeeVee", "Tell us what went wrong with CeeVee.", report(), "support", False),
    ("/report-sent.html", "report-sent.html", "Report received", "", SENT, "", True),
    ("/thanks.html", "thanks.html", "Thanks for buying CeeVee", "", THANKS, "", True),
    ("/app-privacy.html", "app-privacy.html", "CeeVee privacy notice", "What CeeVee keeps on your computer, what it sends, and how its optional Google sign-in uses your Gmail.", app_notice(APP_PRIVACY), "", False),
    ("/app-terms.html", "app-terms.html", "CeeVee terms of use", "Terms for using the CeeVee app.", app_notice(APP_TERMS), "", False),
    ("/terms.html", "terms.html", "Terms of service | CeeVee", "The terms for using ceevee.jobs and buying CeeVee.", legal("terms.html"), "", False),
    ("/refund.html", "refund.html", "Refund policy | CeeVee", "How to get a refund for a CeeVee purchase.", legal("refund.html"), "", False),
    ("/privacy.html", "privacy.html", "Privacy notice | CeeVee", "What personal data ceevee.jobs and Turtlebox collect and how it is used.", legal("privacy.html"), "", False),
    ("/contact.html", "contact.html", "Contact | CeeVee", "How to reach the people who make CeeVee.", legal("contact.html"), "", False),
    ("/404.html", "404.html", "Page not found | CeeVee", "", NOT_FOUND, "", True),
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
        extra = bl.REVEAL if fname == "index.html" else (bl.COPY_JS if fname == "support.html" else "")
        html_ = add_tag(page(path, title, desc, body, cur, noindex, extra=extra))
        open(os.path.join(OUT, fname), "w").write(html_)
    A_ = os.path.join(OUT, "assets")
    os.makedirs(A_)
    open(os.path.join(A_, "styles.css"), "w").write(bl.dark_css())
    copy(os.path.join(TB, "assets", "store.css"), os.path.join(A_, "store.css"))
    copy(os.path.join(ROOT, "backer", "backer.css"), os.path.join(A_, "backer.css"))
    copy(os.path.join(ROOT, "backerlive", "site.css"), os.path.join(A_, "site.css"))
    copy(os.path.join(HERE, "site.css"), os.path.join(A_, "ceevee.css"))
    for f in os.listdir(os.path.join(TB, "assets", "fonts")):
        copy(os.path.join(TB, "assets", "fonts", f), os.path.join(A_, "fonts", f))
    copy(os.path.join(TB, "assets", "icons", "ceevee.svg"), os.path.join(A_, "icons", "ceevee.svg"))
    copy(os.path.join(TB, "assets", "screens", "ceevee-extension.webp"), os.path.join(A_, "screens", "ceevee-extension.webp"))
    for n in MOTION_SHOTS:
        # ceevee.jobs is a dark site, so it gets the light-theme screens (the dark ones are for the light turtlebox.studio)
        copy(os.path.join(TB, "assets", "motion", n + "-light.webp"), os.path.join(A_, "motion", n + ".webp"))
    static = os.path.join(HERE, "static")
    for dirpath, _, files in os.walk(static):
        for f in files:
            rel = os.path.relpath(os.path.join(dirpath, f), static)
            copy(os.path.join(dirpath, f), os.path.join(OUT, rel))
    copy(os.path.join(TB, "assets", "icons", "ceevee.svg"), os.path.join(OUT, "favicon.svg"))

    urls = [p for p, _, _, _, _, _, noindex in PAGES if not noindex]
    open(os.path.join(OUT, "sitemap.xml"), "w").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{DOMAIN}{u}</loc></url>\n" for u in urls) + "</urlset>\n")
    open(os.path.join(OUT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\n\nSitemap: {DOMAIN}/sitemap.xml\n")
    for f in os.listdir(OUT):
        if f.endswith(".html"):
            t = open(os.path.join(OUT, f)).read()
            if "{{" in t or (f not in ("privacy.html", "terms.html") and ("Backer" in t or "/backer/" in t)):
                raise SystemExit(f"{f}: unfilled placeholder or a Backer leftover")
    print(f"ceevee.jobs built into {os.path.relpath(OUT, ROOT)}/ ({len(PAGES)} pages, {len(MOTION_SHOTS)} screenshots, downloads {'on' if READY else 'not out yet'})")


if __name__ == "__main__":
    main()

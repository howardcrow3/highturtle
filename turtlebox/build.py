#!/usr/bin/env python3
"""Generates the Turtlebox store pages from apps.json. Run from the repo root: python3 turtlebox/build.py

turtlebox.studio is the store for the desktop apps: Backer, CeeVee, Golden and TimeBox (not out yet). This script writes the home page (the store),
/apps/, the CeeVee, Golden and TimeBox pages (plus the /ceevee/buy, /ceevee/license and /ceevee/help pages the CeeVee app links to),
404 and the download confirmation pages. The Backer pages come from backer/build.py and the policy pages from legal/build.py.

apps.json fields: slug, name, status, kind, tagline, description, price, price_note, platforms, url, on_sale, buy_url.
An app with "on_sale": true shows a Buy button that goes to buy_url (its page's checkout). An app that is not on sale shows
its price (or "Coming soon" when price is empty), a "Not on sale yet" note and a form to hear when it goes on sale.
"""
import html, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "legal"))
sys.path.insert(0, HERE)
from timebox_notice import NOTICE as timebox_privacy  # the same notice as timeboxai.co/app-privacy.html
from site_legal import footer_block, PADDLE_FOOTNOTE  # policy links and legal name (Paddle requirements)
from nav import nav_links
from gtag import add_tag  # Google tag on every page
from showcase import gallery, feature_groups, extension_section, CEEVEE_EXTENSION_URL
import motion  # scroll scenes at the top of the home page and the app pages
import release_notes  # plain-language release notes (turtlebox/release-notes/*.json)
from dlcount import dl_url, SRC_JS, ATTR_JS, PADDLE_CUSTOM_DATA, PURCHASE_JS  # counted downloads and checkout attribution for the funnel dashboard
mark = open(os.path.join(HERE, "..", "assets", "mark.svg")).read()
mark_path = re.search(r'<path[^>]*/>', mark).group(0)
mark_vb = re.search(r'viewBox="([^"]+)"', mark).group(1)
V = "tb22"
e = html.escape


PADDLE_TOKEN = json.load(open(os.path.join(HERE, "..", "backer", "config.json")))["paddle_client_token"]
# Buy buttons: open Paddle's overlay checkout for the button's price ID (or several, space-separated, bought together). The token and price IDs are public by design.
# Without Paddle.js the button falls back to the app page.
# Paddle does not redirect: on checkout.completed the page sends the GA4 purchase event, then goes to data-success.
PADDLE_BUY = ATTR_JS + PURCHASE_JS + """
<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>
<script>
(function () {
  if (!window.Paddle) return;
  var APPS = %s, open = null;
  Paddle.Initialize({ token: '%s', eventCallback: function (ev) {
    if (!ev || ev.name !== 'checkout.completed' || !open) return;
    var it = ((ev.data || {}).items || [])[0] || {};
    window.tbPurchase(ev.data, APPS[it.price_id] || '', open.getAttribute('data-success'));
  } });
  document.querySelectorAll('[data-paddle-price]').forEach(function (b) {
    b.addEventListener('click', function (ev) {
      ev.preventDefault();
      open = b;
      Paddle.Checkout.open({
        items: b.getAttribute('data-paddle-price').split(' ').filter(Boolean).map(function (id) { return { priceId: id, quantity: 1 }; }),
        settings: { displayMode: 'overlay', theme: 'light' },
        customData: %s
      });
    });
  });
})();
</script>""" % (json.dumps({a["price_id"]: a["slug"] for a in json.load(open(os.path.join(HERE, "apps.json"))) if a.get("price_id")}), PADDLE_TOKEN, PADDLE_CUSTOM_DATA)


def page(title, desc, body, path, robots=True, nav_current=""):
    return f"""<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#F7F3EA">
  {'' if robots else '<meta name="robots" content="noindex">'}
  <title>{e(title)}</title>
  <meta name="description" content="{e(desc)}">
  <link rel="canonical" href="https://turtlebox.studio{path}">
  <meta property="og:title" content="{e(title)}">
  <meta property="og:description" content="{e(desc)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://turtlebox.studio{path}">
  <meta property="og:image" content="https://turtlebox.studio/assets/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="preload" href="/assets/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/styles.css?v={V}">
  <link rel="stylesheet" href="/assets/store.css?v={V}">
{(motion.HEAD + chr(10)) if 'class="mo ' in body else ''}</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><symbol id="mark" viewBox="{mark_vb}">{mark_path}</symbol></svg>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="Turtlebox home">
      <svg class="brand-mark" viewBox="{mark_vb}" aria-hidden="true"><use href="#mark"/></svg>
      <span class="brand-name">Turtlebox</span>
    </a>
    <nav aria-label="Main">
      {nav_links(nav_current, V)}
    </nav>
  </div>
</header>
<main id="main">
{body}
</main>
<footer class="site-footer">
{('  <div class="wrap">' + PADDLE_FOOTNOTE + '</div>' + chr(10)) if 'data-paddle-price' in body else ''}  <div class="wrap foot">
    <p>Turtlebox makes Backer, CeeVee, Golden and TimeBox. Also from us: <a href="https://highturtle.com">High Turtle</a>.</p>
      {footer_block("turtlebox")}
  </div>
</footer>
  <script src="/assets/site.js?v={V}" defer></script>
{PADDLE_BUY if 'data-paddle-price' in body else ''}
{(motion.SCRIPT + chr(10)) if 'class="mo ' in body else ''}</body>
</html>
"""


def notify_form(a, hid):
    """Release news signup for an app that is not on sale. Posts to the High Turtle list (confirmation email, then a
    confirmation page on highturtle.com). Works without JavaScript."""
    return f"""<form class="notify-form" action="https://highturtle.com/api/subscribe" method="POST">
          <label for="n-{hid}">Email me when {e(a["name"])} is {"on sale" if a["price"] else "out"}</label>
          <div class="notify-row">
            <input id="n-{hid}" name="email" type="email" autocomplete="email" required placeholder="you@company.com">
            <button class="btn btn-small" type="submit">Email me</button>
          </div>
          <p class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></p>
          <p class="fine">You join the High Turtle list for release news, including when {e(a["name"])} {"goes on sale" if a["price"] else "is out"}. We confirm your address first, and you can unsubscribe any time. <a href="/privacy.html">Privacy</a></p>
        </form>"""


def buy_plate(a, hid, compact=False):
    """Price and the one action that matters: Buy when on sale, otherwise the date-free 'not on sale yet' and a signup."""
    price = '<p class="price-big">Coming soon</p>' if not a["price"] else f'<p class="price-big"><span class="num">{e(a["price"])}</span> <span class="price-note">{e(a["price_note"])}</span></p>'
    plats = f'<p class="plats">{e(a["platforms"])}</p>'
    if a.get("on_sale") and compact and a["slug"] == "golden":  # several plans: choose on the app's page, not at checkout
        action = (f'<a class="btn btn-buy" href="{e(a["url"])}#buy">See plans</a>'
                  f'<p class="fine"><a href="{e(a.get("try_url", a["url"] + "#try"))}">Try it free for 14 days</a>, with every feature.</p>')
    elif a.get("on_sale"):
        action = (f'<a class="btn btn-buy" href="{e(a["url"])}#buy" data-paddle-price="{e(a["price_id"])}" data-success="{e(a["success_url"])}">Buy {e(a.get("buy_name", a["name"]))}</a>'
                  f'<p class="fine"><a href="{e(a.get("try_url", a["url"] + "#try"))}">Try it free for 14 days</a>, with every feature.</p>')
    else:
        action = ('<p class="soon">Not on sale yet</p>' if a["price"] else "") + (
            f'<a class="btn btn-small btn-quiet" href="{e(a["url"])}#buy">Get notified</a>' if compact else notify_form(a, hid))
    plans = golden_plans(a, compact) if a["slug"] == "golden" else plans_block(a, compact)
    return f'<div class="buy-plate">{price}{plats}{action}{plans}</div>'


def golden_plans(a, compact=False):
    """Golden's subscriptions, Pro and Investor (goldenplan/tiers.json). Each includes the app, so neither is sold on top of the
    one-time price. Buttons open the shared checkout; Investor has none until Paddle has its prices."""
    subs = [p for p in TIERS["plans"] if p.get("alt")]
    if compact:
        line = ", or ".join(f'{e(p["name"])} at <span class="num">{e(p["price"])}</span> {e(p["per"])}' for p in subs)
        return f'<p class="plans-line">Or subscribe: {line}. Both include the app.</p>'
    rows = ""
    for p in subs:
        on = all(os.environ.get(v, "").strip() for v in p.get("price_id_vars", []))
        yearly = p["alt"].removeprefix("or ")
        btns = (f'<a class="btn btn-quiet btn-plan" href="/checkout/?buy={p["buy"]}" aria-label="{e(p["name"])}, {e(p["price"])} {e(p["per"])}">{e(p["price"])} {e(p["per"])}</a>'
                f'<a class="btn btn-quiet btn-plan" href="/checkout/?buy={p["buy_alt"]}" aria-label="{e(p["name"])}, {e(yearly)}">{e(yearly)}</a>') if on else '<p class="soon">Coming soon</p>'
        rows += f'<p class="plans-note"><strong>{e(p["name"])}.</strong> {e(p["blurb"])}</p><div class="plans-row">{btns}</div>'
    return (f'<div class="plans"><p class="plans-title">{e(a["plans_title"])}</p><p class="plans-note">{e(a["plans_note"])}</p>{rows}'
            f'<p class="fine">Pro and Investor renew until you cancel. <a href="https://goldenplan.ai/#compare">Compare the plans</a></p></div>')


def plans_block(a, compact=False):
    """CeeVee's subscription add-on (Turtle AI), sold on top of the one-time price and never instead of it.
    New buyers check out the app and the add-on together; owners can buy the add-on alone. A plan without a price_id yet
    is left out, so nothing shows until Paddle has the price."""
    plans = [p for p in a.get("plans", []) if p.get("price_id")]
    if not plans or not a.get("on_sale"):
        return ""
    prices = " or ".join(f'<span class="num">{e(p["price"])}</span> {e(p["per"])}' for p in plans)
    if compact:
        return (f'<p class="plans-line">{e(a["plans_line"])}: {prices}, on top of the {e(a["price"])} purchase. '
                f'<a href="{e(a["url"])}#buy">About the add-on</a></p>')
    btns = "".join(
        f'<a class="btn btn-quiet btn-plan" href="{e(a["url"])}#buy" data-paddle-price="{e(a["price_id"])} {e(p["price_id"])}" data-success="{e(p["success_url"])}">'
        f'{e(a["name"])} {e(a["price"])} + add-on <span class="num">{e(p["price"])}</span> {e(p["per"])}</a>' for p in plans)
    alone = " or ".join(
        f'<a href="{e(a["url"])}#buy" data-paddle-price="{e(p["price_id"])}" data-success="{e(p["success_url"])}">{e(p["price"])} {e(p["per"])}</a>' for p in plans)
    return (f'<div class="plans"><p class="plans-title">{e(a["plans_title"])}</p>'
            f'<p class="plans-note">{e(a["plans_note"])}</p><div class="plans-row">{btns}</div>'
            f'<p class="fine">You pay {e(a["price"])} for {e(a["name"])} once, plus the add-on, which renews until you cancel. '
            f'Already own {e(a["name"])}? Add it on its own: {alone}.</p></div>')


def status_chip(a):
    cls = "status status-live" if a.get("on_sale") else "status status-testing"
    return f'<p class="{cls}">{e(a["status"])}</p>'


def store_row(a, level="h2"):
    more = f'<a class="link" href="{e(a["url"])}">About {e(a["name"])}</a>'
    return f"""      <li class="app-row" id="{e(a["slug"])}">
        <div class="app-row-text">
          <img class="app-icon" src="/assets/icons/{e(a["slug"])}.svg" width="56" height="56" alt="">
          <{level} class="app-name"><a href="{e(a["url"])}">{e(a["name"])}</a></{level}>
          <p class="app-tagline">{e(a["tagline"])}</p>
          <p class="app-desc">{e(a["description"])}</p>
          <div class="app-row-meta">{status_chip(a)}<p class="app-kind">{e(a["kind"])}</p>{more}</div>
        </div>
        {buy_plate(a, a["slug"] + "-row", compact=True)}
      </li>"""


apps = json.load(open(os.path.join(HERE, "apps.json")))
TIERS = json.load(open(os.path.join(os.path.dirname(HERE), "goldenplan", "tiers.json")))  # Golden Basic, Pro and Investor
for _a in apps:  # a plan's Paddle price can come from a GitHub Actions variable named in price_id_var (set in the deploy)
    for _p in _a.get("plans", []):
        if not _p.get("price_id") and _p.get("price_id_var"):
            _p["price_id"] = os.environ.get(_p["price_id_var"], "").strip()
by_slug = {a["slug"]: a for a in apps}
store = '<ul class="store">\n' + "\n".join(store_row(a) for a in apps) + "\n    </ul>"

HOW_TO_BUY = """  <section class="section" aria-labelledby="buying-h">
    <div class="wrap">
      <h2 id="buying-h">How buying works</h2>
      <ul class="points">
        <li><h3>Try free, then pay once</h3><p>Backer, CeeVee and Golden are each free for 14 days with every feature. After that, each has a one-time price. CeeVee has an optional Turtle AI add-on, $4.97 a month or $49.97 a year on top of the app. Golden also comes as a subscription that includes the app: Golden Pro, $9.97 a month or $99.97 a year, and Golden Investor, $19.97 a month or $199.97 a year.</p></li>
        <li><h3>Key by email</h3><p>Your license key arrives by email a few minutes after checkout. It is also in <a href="/account/">your account</a> when you sign in with Google.</p></li>
        <li><h3>14 days to change your mind</h3><p>Paddle, our Merchant of Record, takes payment and adds any tax. Ask for a refund within 14 days. <a href="/refund.html">Refund policy</a></p></li>
      </ul>
    </div>
  </section>"""

home = motion.scenes("home", [("See the apps", "#c1", ""), ("Try an app free", "#store", "")],
                     [("See Backer", "/backer/", ""), ("See CeeVee", "/ceevee/", ""), ("See Golden", "/golden/", ""), ("See TimeBox", "/timebox/", "")], "#store") + f"""  <section class="hero store-hero" id="store">
    <div class="wrap">
      <h2 class="display">Desktop apps that keep your files on your computer.</h2>
      <p class="lede">Turtlebox makes apps for Mac and Windows. Backer backs up your photos and videos, CeeVee runs your job search and Golden plans your retirement. Each of those is a single purchase, and your files stay with you. TimeBox, a to-do list for everything that needs you, is coming soon.</p>
    </div>
  </section>
  <section class="section store-section" aria-label="The apps">
    <div class="wrap">
    {store}
    </div>
  </section>
{HOW_TO_BUY}"""

apps_page = f"""  <div class="wrap page-head">
    <h1>Apps</h1>
    <p>Desktop apps for Mac and Windows that keep your files on your computer. Backer, CeeVee and Golden are each a single purchase. TimeBox is coming soon.</p>
  </div>
  <section class="section store-section" aria-label="The apps">
    <div class="wrap">
    {store}
    </div>
  </section>
{HOW_TO_BUY}"""


# ---------- App pages (CeeVee, Golden). Backer has its own generator in backer/build.py. ----------

APP_PAGES = {
    "ceevee": {
        "title": "CeeVee job search app",
        "h1": "Run your job search from your own computer.",
        "lede": "CeeVee keeps your resume, the jobs you are tracking and your applications in one place on your computer. It finds jobs, writes a resume and cover letter for each, tracks replies in your email and helps you reach the people who can help. Its AI model runs on your computer too, so there is no AI account or key to set up.",
        "features": [
            ("Getting started", [
                ("Three steps, each with a payoff", "Sign in with Gmail and CeeVee shows the jobs and companies it already found in your mail. Download the AI model to turn on chat. Upload your resume and get feedback on it."),
                ("Your profile from your resume", "Upload a PDF, Word, text or Markdown resume, or your LinkedIn profile PDF or data export. CeeVee builds your profile and shows what it found before saving anything."),
                ("Optional Google sign-in", "Signing in with Google lets CeeVee read recruiter and employer replies in Gmail. It is read-only: it cannot send, change or delete anything, and you can use another mailbox instead."),
            ]),
            ("Chat first", [
                ("CeeVee opens to a chat", "Ask about your jobs and applications and the AI answers from what CeeVee has found. It can also act: ask it to add a job type, switch one off or watch a company, and it tells you what it changed. An Ask CeeVee button opens the same chat beside Jobs or Applications, and it knows which job you have open."),
                ("Add anything by chatting", "Say “product manager jobs in Denver or remote, at least 120k” or “I applied to Acme as a product manager” and the form fills in beside the chat. Fix anything in the chat or by typing in the form, and the two stay in step. Nothing is added until you press the button to add it."),
                ("Add a job from a link", "Paste a link to any job posting. CeeVee reads it, fills in the company, title, place and pay, and can write a cover letter and tailored resume and open the application form for you to check and submit."),
            ]),
            ("Finding jobs", [
                ("Job types", "Each job type is a saved search with titles, keywords and places. Switch them on and off, add rules such as remote only or a lowest yearly pay, or ask the chat to add one."),
                ("Explained matches", "CeeVee scores every job as Strong, Possible or Skip and says why in one sentence. A job that breaks a hard rule is always Skip."),
                ("Companies you care about", "Add a company by name or by pasting its careers link, and CeeVee finds its Greenhouse, Lever, Ashby or Workday job board. Their jobs are marked Watching and listed first at the same match. The built-in list of well-known companies is optional."),
                ("When each job was found", "Jobs show a Found date, and you can sort by best fit or newest found, or show only jobs found today, this week or this month."),
                ("Searches while you are away", "CeeVee searches the job boards of the companies you follow and tells you from the menu bar or system tray when something new turns up. A first search works right away, because it also looks at about 30 well-known companies."),
                ("Jobs found in your email", "CeeVee notices job updates and recruiter messages in your mail, starts tracking those jobs for you to keep or dismiss, and follows the company of any job you keep."),
                ("Quick to scan", "A compact list with a detail panel, filters by job type, and keyboard shortcuts. Dismiss several jobs at once. Applications are a board with a column for each stage: drag a card to move it."),
            ]),
            ("Applying", [
                ("A tailored resume for each job", "CeeVee lists what the job asks for, shows where you match and where you don't, and drafts a resume and cover letter. Changes are highlighted, anything it could not find in your profile or the posting is flagged, and it never invents experience."),
                ("Resume check", "See which skills and tools a posting asks for and whether your resume already shows them. Skills you do not have are shown as questions and never added for you."),
                ("Edit in plain words", "Change a document yourself, or ask for a change such as “make the opening shorter”. Every version is kept, with undo and redo. Save as a PDF when it's ready."),
                ("It applies for you", "When a strong match turns up, CeeVee fills in the application from your profile, attaches your tailored resume and cover letter and submits it in its own browser window. By default it asks before it submits. Turn on the switch in Settings, Job search, and it fills in and submits by itself. Applying early to every strong match is how you get seen."),
                ("Fills out applications automagically in your browser", "Add the free CeeVee extension to Chrome, Edge or Brave, open a job application and press Fill with CeeVee. CeeVee fills out the form for you from your profile and attaches your tailored resume. You look it over and press Submit."),
                ("It stops when it should", "If an answer is missing, a job site asks you to sign in or a CAPTCHA appears, CeeVee stops and tells you what it needs. Nothing it can't answer is guessed."),
                ("A record of every application", "CeeVee keeps the answers it used, the resume and cover letter it attached and the job post as it was that day."),
            ]),
            ("Following up", [
                ("Approve in one place", "Anything that would go out in your name waits on one list for you to approve or skip, unless you have switched on applying by itself. Replies to employers are drafted for you to edit and send."),
                ("Replies matched to applications", "Connect Gmail, Outlook, Yahoo, iCloud or any mailbox. CeeVee links each reply from an employer to its application, updates the status and drafts an answer for you to edit and send."),
                ("Interviews", "Interview invitations show on the application with the time and an Add to calendar button. Practice for a job with five likely questions and coaching on your answers."),
                ("Switching trackers", "Import a CSV from Simplify, a spreadsheet or any job tracker in one step. Nothing is changed or doubled up."),
            ]),
            ("Your network", [
                ("People you know at each company", "Import LinkedIn connections or contacts from Google, Outlook or your phone. Jobs show who you know there, including people who used to work there, and CeeVee writes a short message to start from."),
                ("Keep in touch", "Reminders to get back in touch, a weekly goal, a 30 day summary of introductions asked and answered, and a list of people who just changed jobs to congratulate."),
                ("Meetings", "Plan a meeting, read a short prep note, add it to any calendar and log it when it is done."),
            ]),
            ("Your AI, your choice", [
                ("The AI runs on your computer", "A one-time model download of about 2.5 GB. There is no AI account or key, and your resume never leaves your computer."),
                ("Optional Turtle AI", "An optional add-on that writes stronger resumes and cover letters in seconds. You choose which features use it, see what is sent before it is, can hide your phone number and home address, and CeeVee falls back to your computer if the cloud is busy or out of credits."),
                ("Yours to keep", "Your data is one folder on your computer. Save applications as a spreadsheet and documents as PDFs, any time. CeeVee also backs up your data on a schedule you choose, to a folder you pick, and catches up if your computer was off."),
                ("Downloads in one place", "A Downloads button shows progress, size, speed and time left for the AI model, with pause, cancel and retry."),
                ("Works with your other AI apps", "Let Claude Desktop, Claude Code or another AI app on your computer read your jobs, applications, companies, documents and profile through a connection that needs a secret and never leaves your computer. Turn it off any time in Settings, Claude & ChatGPT. An AI app can only ask for changes, such as adding a job or running a search, and each request waits for your approval in CeeVee."),
            ]),
        ],
        "facts": [
            ("Price", "$19.99 once. One license works on 2 computers."),
            ("Trial", "14 days with every feature. After that, CeeVee turns read-only until you add a license: you can still view and export everything."),
            ("Computers", "Windows 11 (64-bit) or a Mac with Apple silicon running macOS 13 or newer."),
            ("AI model", "A one-time download of about 2.5 GB that runs on your computer. You need about 3 GB of free space."),
            ("What goes over the internet", "License and update checks, the one-time model download, and the mailbox and job sites you choose to connect. If you turn on Turtle AI, only what a request needs, usually your resume and the job listing. Once a day, one anonymous summary of which features were used (counts only, no identifier, and no text apart from the name of a job site you ask CeeVee to follow, such as indeed.com)."),
            ("What it installs", "The CeeVee app and nothing else. It opens at login and stays in the menu bar or system tray, where you can pause it or quit."),
            ("Uninstall", "Mac: quit CeeVee from the menu bar and drag it from Applications to the Trash; to remove your data too, delete ~/Library/Application Support/studio.turtlebox.ceevee. Windows: quit it from the system tray, then Settings, Apps, Installed apps, CeeVee, Uninstall, and tick Delete the application data to remove your data too."),
        ],
        "help": "/ceevee/help/",
        # The CeeVee release workflow puts the stable copies at these addresses (live since 2026-12-09).
        "trial": {"ready": True, "macos": "macOS 13 or newer, Apple silicon", "windows": "Windows 11, 64-bit",
                  "mac_url": "https://dl.turtlebox.studio/ceevee/latest/CeeVee.dmg", "win_url": "https://dl.turtlebox.studio/ceevee/latest/CeeVee-setup.exe",
                  "mac_file": "CeeVee.dmg", "win_file": "CeeVee-setup.exe", "github": "", "note": "",
                  "win_note": "Windows may warn you about an unrecognized app. If it does, choose More info, then Run anyway. CeeVee 0.2.1 and later are code-signed; earlier versions are not."},
    },
    "golden": {
        # Bank linking, shown on both sites. When it opens to customers: set "soon" to "", put the text in the present tense, and
        # change the bank rows in goldenplan/tiers.json.
        "banks": {
            "soon": "Coming to Golden Pro and Golden Investor",
            "h": "Link your banks. Skip the downloads.",
            "lede": "Connect your bank and card accounts through Plaid, and your balances and transactions will arrive in Golden on their own. No more signing in to every bank to download statements.",
            "steps": [
                ("Pick your bank", "Press Link a bank in Golden. Plaid opens in your browser, and you find your bank there."),
                ("Sign in with your bank", "You sign in through Plaid, never in Golden. Golden doesn't see your password."),
                ("Get on with your day", "Golden checks for new transactions about once a day, or whenever you press Sync now, and sorts them into your categories."),
            ],
            "points": [
                ("Your books stay on your computer", "Transactions pass through our sync service on their way to you. It keeps no copy, and Golden saves them in the encrypted database on your computer. Plaid makes the connection under its own privacy policy."),
                ("Nothing counted twice", "Use linked banks and statement files together. When a statement covers the same month, it replaces the bank's lines."),
                ("You're in charge", "Pause or unlink any bank whenever you like. Unlinking takes out the lines it brought in and leaves your statements alone."),
                ("Always optional", "Golden starts in Private mode and sends no bank data until you link a bank. Statement files work in every plan."),
            ],
            "alt": "Linked banks in Golden: three made-up banks, each syncing, with buttons to pause or unlink.",
            "now": "Until it opens, you can import statements in any plan. Pro and Investor include bank linking at no extra cost when it arrives.",
        },
        "title": "Golden household finance and retirement app",
        "h1": "Budget for your dream retirement.",
        "lede": "Your spending, investments and retirement plan in one place, private on your computer.",
        "features": [
            ("Your books", [
                ("Statements in, books out", "Import CSV, OFX or text PDF statements one at a time, a whole folder at once, or from a folder Golden watches. A CSV with unfamiliar columns shows its first rows so you can pick which column is which. Each import is checked against the closing balance the statement prints."),
                ("Scan, name and file", "Scan a stack of bills and statements from your scanner or phone camera, or drop files in an Inbox folder. Golden splits the stack, names each one by company and date, files it in a Golden folder in Documents, brings in its transactions once, and matches each bill to its payment. A transaction you add by hand gives way to the bank's copy when it arrives."),
                ("Counted once, never twice", "Import the same month as CSV and OFX, or a statement that overlaps the last one, and each line still counts once. Transfers between your accounts, card payments, refunds and trades inside an investment account are never counted as spending or income."),
                ("Categories that learn", "Fix a category once and Golden remembers that merchant, with Undo if it guessed wrong. The built-in model suggests categories for lines it hasn't seen."),
                ("Rules you can check first", "Build a rule from the merchant, amount, account or whose it is, then rename, file, tag, set personal or business, or hide the line. Golden shows every line a rule would change before it changes anything."),
                ("Every change on record", "Each line shows when it came in and every later change, and who made it: you, a rule, bank sync or Ask. Undo puts back the newest change, and deleted lines wait 30 days in Recently deleted."),
                ("Tidy names and categories", "Golden groups look-alike merchants, such as AMZN and Amazon, so you can merge them into one name. Add, rename, merge and hide categories, put them under a parent such as Food or Home (totals and budgets roll up), drag them into order, and a change follows into budgets, rules and Schedule C lines. Save a search as a view to open again."),
                ("Splits, notes and tags", "Split one purchase across categories, add a note or tag to any line, and fix many lines at once in the list or on a board. A refund is paired with its purchase and marked Refunded."),
                ("Ask in plain words", "Ask “what did we spend on groceries last quarter?” and get an answer taken only from your own books."),
                ("Month close", "Check a finished month, read a short summary, and lock it so nothing changes by accident. Reopen it if you need to."),
                ("Paystubs and withholding", "Paste a paystub to add pay to the plan, and check whether enough tax is being taken out of each paycheck."),
                ("Social Security and investments", "Open your Social Security Statement and Golden sets that person's benefit from it. Add a brokerage statement and Golden fills in each account's owner, value, holdings and activity, with Undo. Import a positions file, or type in holdings by hand."),
            ]),
            ("Spending and saving", [
                ("Where the money goes", "Cash flow by week, month, quarter or year, Spending and Income reports, and a map of money in and out with a slider for each year."),
                ("A Monday recap", "Each week on Overview: last week's spending, how budgets are pacing, bills due soon, and the share of income you kept. Ask can suggest one batch of rule, category and budget changes for you to approve."),
                ("Budgets that roll over", "A monthly budget for each category, with unspent money carried into next month and what's left to assign from the income you expect. Fill it from your average spending, group it into fixed, flexible and non-monthly, and export it as a spreadsheet."),
                ("A budget grid", "Cash flow by category, month by month, year by year or by decade: what happened behind today and what you plan ahead, typed straight into future months."),
                ("Safe to spend", "How much is safe to spend today, a bills calendar, and every dated paycheck and bill for the next 13 weeks."),
                ("What repeats", "Golden finds your subscriptions, bills and paychecks, adds up what they cost in a year, shows when the next one is due, and keeps a list of the ones you mean to cancel."),
                ("What stands out", "Plain-language notes on last month: what went up, what went down, and anything unusual. Keep watch lists for the categories and merchants you want to keep an eye on."),
                ("Debts and goals", "Compare paying debts off by highest rate or smallest balance, see what extra money saves, see what a mortgage offset account saves in interest, and set goals to save up or pay down a debt, each with its pace and the date you'll reach it."),
                ("Net worth over time", "A chart of everything you own and owe by kind, with your plan's likely path after today, a detail panel for any month or year, and account groups you can fold and reorder. Add an account, asset or debt from a picker, including ones you type in by hand."),
            ]),
            ("Personal and business", [
                ("One set of books, two sides", "Run a small business from the same accounts? Turn on the business side, mark a business account or a single line, and switch Overview, Budgets, Safe to spend, Ask and exports between Personal, Business and All. Personal plus Business always adds up to All."),
                ("Mixed spending, sorted", "Golden remembers which side each merchant belongs on, asks about lines that look like business, and splits one purchase across both sides by amount or by a share you save. Owner draws count as transfers, not income."),
                ("Schedule C summary", "Business income and expenses by Schedule C line, with business meals at 50%, ready for you or your tax preparer."),
                ("Quarterly estimated tax", "The next 1040-ES payment and its due date, using the safe harbor from last year's tax, the withholding on your paystubs and the payments you've already made."),
                ("Your books feed the plan", "Use your real business profit and personal spending as the starting point for the retirement plan, in one click."),
            ]),
            ("Your retirement", [
                ("Guided setup", "Six short steps (people, income, savings, spending, home and goals), filled in from your statements where Golden can, with the answer updating as you go. Then a Refine list shows every value Golden assumed for you, to keep or change."),
                ("When you could retire", "The earliest age that meets the success target you choose, for each of you, with milestones such as your FI number, Coast FI, Social Security, Medicare and required withdrawals."),
                ("The chance it lasts", "Thousands of market paths drawn from historical returns, with a fan chart of good and rough outcomes. Backtest the plan against real past markets and compare stock mixes side by side."),
                ("Safe spending", "The most you can spend each year at the comfort level you pick, with spending rules and the order to draw from your accounts."),
                ("Progress against the plan", "See how your real net worth is tracking against what the plan expected, with check-ins along the way."),
                ("A score for your plan", "Your plan in one sentence, plan health ratings, and a checklist of what's missing with a button that jumps to the fix. Golden lets you know with a notification when something new needs a look."),
                ("Bad luck, tested", "Run the plan through a crash the year you retire, two bad years in a row, a lost decade and lower returns, next to real past markets."),
                ("Life events", "One-off costs and windfalls you can switch on and off, a move to another state, a rental property check, savings targets, needs a spending rule never cuts below, and this year's 401(k), IRA and HSA limits."),
            ]),
            ("Taxes", [
                ("Federal, state and local income tax", "Every state, with its own rules for pensions, military retired pay, Social Security and extra deductions at 65, plus city and county taxes such as every Maryland and Indiana county, New York City and Yonkers."),
                ("The federal details", "The alternative minimum tax, the SALT cap, investment income tax, the senior deductions, and Social Security taxed by the IRS rules."),
                ("Roth conversions", "Compare fixed or bracket-filling conversions side by side, including ones sized to stay under the first Medicare surcharge. Find a better tax plan tries withdrawal orders and conversions together and ranks what's left."),
                ("Medicare and required withdrawals", "Medicare premiums with the two-year income lookback, required minimum distributions, and giving straight from an IRA."),
                ("Gains and subsidies", "How much gain you can take at 0% tax, and where the health insurance subsidy cliff sits."),
                ("Self-employed", "Self-employment tax, the QBI deduction, and how much you can put in a Solo 401(k) or SEP IRA."),
                ("Stock pay", "Calculators for RSU vests and ESPP purchases, and stock option grants (ISO and NSO) with vesting, the spread, how much ISO spread fits under the AMT this year, and future vests added to your plan."),
            ]),
            ("Big decisions", [
                ("Ask “what if”", "Type “what if we both retire at 62” and see the plan with and without the change. Save scenarios and compare up to three."),
                ("Alternate plans", "Keep a Base plan and make alternates that hold only what is different, such as another retirement year or a move. Choose which income, children and events are in each one, and compare them against Base."),
                ("Explore the plan", "Build a chart from any yearly figure, open any year in detail, see each person's life map and a heatmap of income by tax rate, look through the simulated futures from worst to best, and compare your real savings with what the plan expected."),
                ("Costs that come back, and the surviving partner", "Plan for a new car, roof or furnace every so many years, and see how the plan holds up for each of you if the other dies, with the life insurance that would keep it whole."),
                ("Your estate", "An estate report of what your heirs and causes would receive after taxes and costs, and a checklist of the documents your family needs, worked out from your household, with a will worksheet to get started. It is not legal advice."),
                ("When to claim Social Security", "Outcomes for each claiming age, and the age where waiting pays off."),
                ("Home and family", "Rent or buy, paying off the mortgage, downsizing, and children's childcare, college and tax credit."),
                ("Health care", "Estimates for health care and long-term care costs that you can adjust, with long-term care prices for your state."),
                ("Investments and estate", "A check-up of your mix, fees and concentration, plus estate tax, the inherited IRA ten-year rule, early-withdrawal plans and donor-advised fund bunching."),
            ]),
            ("Your AI, your choice", [
                ("AI that stays home", "The built-in AI model runs on your computer. It suggests categories, names and files your statements, explains plan results and answers your what-if questions, and an activity log shows what it did."),
                ("Optional Turtle AI", "A faster cloud model, included in Golden Pro and Golden Investor and used only after you choose it. If the cloud isn't available, Golden goes back to the model on your computer."),
                ("Works with your AI assistant", "Turn on assistant access and Claude Desktop, or any assistant app that supports MCP, can look at your books and plan, try a what-if and check your tax estimate, all read from Golden on your computer. One click adds Golden to Claude Desktop. Access is off until you turn it on, every request is logged, and the Privacy page shows that your assistant app can now send what it reads to its own service."),
                ("Suggestions you approve", "Let an assistant suggest changes too, and it can propose a category, a note, a budget, a goal, a scenario or a subscription to cancel. Nothing changes until you press Approve in Golden."),
            ]),
            ("Your data", [
                ("Encrypted on your computer", "The database is encrypted, with the key in your computer's keychain. Private mode is the default: a Privacy page lists every outside service and what it would send, and your statements and plan stay on your computer unless you turn something on. Delete everything in one step whenever you like."),
                ("Scheduled backups", "Encrypted backups of your database on a schedule, every Sunday at 2 AM unless you pick another time, keeping the last 10 in the folder you choose. Settings shows when the last one ran and whether it worked. Export a full backup to move to another computer and restore it there."),
                ("Excel workbook", "Save a formatted Excel workbook of your household: accounts, transactions, spending by category, mine, yours and ours, budgets, the plan, the projection and your scenarios. Transactions also export as CSV."),
                ("Mine, yours and ours", "Every account, line and split part belongs to one of you or to both, and each person's pensions, employer match and HSA count in the plan."),
                ("Two computers, one household", "Share one household with your partner, each on your own computer, through a shared folder. Changes are encrypted and signed, and either of you can keep an account or a line private."),
                ("A document vault that reads", "Keep tax forms, statements and receipts in the encrypted vault, including scans and phone photos. Golden reads them with your computer's own text recognition, so nothing is sent anywhere, and matches each receipt to the charge it paid for, tip included."),
                ("Hide amounts", "One click hides dollar amounts when you share your screen."),
                ("Reports and plan files", "Save the plan report or a month close straight to PDF, with CSV and JSON data, or share your plan as a file. Group accounts (Kids, Rental, Emergency) for subtotals, and compare your yearly returns with the S&P 500."),
                ("Updates you control", "Golden tells you when a new version is ready. Nothing installs until you press Install, and each update is checked against our signature first."),
            ]),
        ],
        "facts": [
            ("Golden Basic", "$39.99 once. One license, of any kind, is for up to 2 of your computers."),
            ("Golden Pro", "$9.97 a month or $99.97 a year, renewing until you cancel. It includes Golden itself and adds Turtle AI, a faster cloud AI, with 1,000 credits a month and, when they arrive, automatic bank and card updates through Plaid."),
            ("Golden Investor", "$19.97 a month or $199.97 a year, renewing until you cancel. Everything in Pro, plus a side for your business, more than one home, rebalancing for your investments, and 2,000 credits a month."),
            ("Trial", "14 days with every feature, no account and no card."),
            ("Computers", "A Mac with Apple silicon running macOS 13 or newer, or Windows 10 or 11 (64-bit)."),
            ("Where it works", "United States households. Five states' income tax (AR, MD, MN, NY and VT) is approximate for now."),
            ("What goes over the internet", "Update and license checks, and anonymous counts of which features are used (never amounts, names, files or anything you type). Anything more, such as Turtle AI or a backup folder in cloud storage, only after you turn it on. Your statements and plan never leave your computer on their own."),
            ("What it installs", "The Golden app and nothing else. It runs only while it is open and does not start at login."),
            ("Before you rely on it", "Golden is an educational planning tool, not tax, legal or investment advice. You accept its terms when you first open it."),
        ],
        "help": "",
        # Golden's installers are served from our own domain (Google Ads wants software downloadable from the
        # advertiser's site). Golden's version-release job copies the latest stable release (never the nightly)
        # to these fixed names at dl.turtlebox.studio/golden/latest/.
        "trial": {"ready": True, "macos": "macOS 13 or newer, Apple silicon", "windows": "Windows 10 or 11, 64-bit",
                  "mac_url": "https://dl.turtlebox.studio/golden/latest/Golden-macOS-arm64.dmg", "win_url": "https://dl.turtlebox.studio/golden/latest/Golden-Windows-x64-setup.exe",
                  "mac_file": "Golden for Mac (.dmg)", "win_file": "Golden for Windows (setup .exe)",
                  "note": "This is the latest release of Golden. Once it's installed, Golden offers each new release from inside the app."},
    },
    "timebox": {
        # Not out yet. When the first release is at dl.turtlebox.studio/timebox/, add "trial" (see CeeVee's), and when it has a
        # price, set price, price_note, on_sale, price_id and success_url in apps.json. See timeboxai/README.md.
        "h1": "Everything that needs you, in one list.",
        "lede": "Your own tasks, the emails you starred and the questions Claude is waiting on, sorted by what to do first. TimeBox works by itself as a to-do list. Connect Gmail or Claude if you want to, and their tasks join yours. Your tasks are kept on your computer, not in an account with us.",
        "features": [
            ("Your list", [
                ("Sorted by what to do first", "For you shows what needs you in three groups: Do first, This week and When you have time. Mark a task important and it moves up."),
                ("Details when you need them", "Give a task a due date and time, steps, notes and a list. Repeat it every day, weekday, week, month or year."),
                ("Out of sight until later", "Snooze a task until tomorrow, for three days or for a week, and it comes back at 8 in the morning."),
                ("Reminders", "Get a notification when a task is due. TimeBox keeps running in the menu bar or tray after you close its window, and can start when you log in."),
            ]),
            ("Email", [
                ("Star an email, get a task", "Sign in with Google and the emails you star in Gmail become tasks, with the whole conversation. If someone writes again after you finish, the task comes back."),
                ("Reply from the task", "Write your reply where you read the email. TimeBox shows who it goes to before it sends, and then marks the task done."),
                ("Asks before it can send", "Signing in lets TimeBox read your mail and nothing else. Google asks you again the first time you send a reply. TimeBox never changes or deletes an email."),
            ]),
            ("AI on your computer", [
                ("Finds things to do in new email", "Turn on the local model and TimeBox looks through the last week of your inbox and each new email, and adds a task when something needs you."),
                ("Drafts replies", "Say what you want in a few words and it writes the reply for you to change and send. It never sends by itself."),
                ("Speak instead of typing", "Say a task, a note or a reply and it is written down, on your computer. You can change the words before you save them."),
            ]),
            ("Claude", [
                ("Claude asks, you answer", "Claude Desktop and Claude Code on the same computer can add tasks, ask you a question with answers to press, and read what you said."),
                ("With limits", "Claude sees your tasks and notes, but not the text of your emails. It can't delete anything or send email. You turn it on, and off, under Connections."),
            ]),
        ],
        "facts": [
            ("Price", "Not announced yet. Leave your email and we will tell you when TimeBox is out."),
            ("Computers", "A Mac with Apple silicon running macOS 13 or newer, or Windows (64-bit)."),
            ("Local AI", "Optional. Reading email and drafting replies needs additional components of 2.5 GB, or 5 GB on a computer with 16 GB of memory or more, and voice needs 1 GB. They are shared with your other Turtlebox apps, so you may have them already."),
            ("What goes over the internet", "Update checks. If you turn them on: Gmail, directly between your computer and Google, and a one-time download for the local AI. If you connect Claude, it reads your tasks and notes when you ask it to. If you turn on sync, your tasks, encrypted on your computer first."),
            ("Account", "None needed. TimeBox works without connecting anything."),
        ],
        "help": "",
    },
}


TRIAL_JS = """<script>
(function () {
  var ua = navigator.userAgent || '';
  document.documentElement.setAttribute('data-os', /Windows/.test(ua) ? 'win' : (/Mac/.test(ua) ? 'mac' : ''));
  document.querySelectorAll('[data-gh-release]').forEach(function (box) {
    var r = box.getAttribute('data-gh-release').split('@');
    fetch('https://api.github.com/repos/' + r[0] + (r[1] === 'latest' ? '/releases/latest' : '/releases/tags/' + r[1]), { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (rel) {
        if (!rel || !rel.assets) return;
        [['mac', /_aarch64\\.dmg$/], ['win', /-setup\\.exe$/]].forEach(function (k) {
          var a = rel.assets.filter(function (x) { return k[1].test(x.name); })[0];
          var link = box.querySelector('[data-dl=' + k[0] + ']'), file = box.querySelector('[data-file=' + k[0] + ']');
          if (a && link) { link.href = 'https://turtlebox.studio/api/dl?app=' + encodeURIComponent(box.getAttribute('data-app')) + '&os=' + k[0] + '&to=' + encodeURIComponent(a.browser_download_url); if (file) file.textContent = a.name + ' \\u00b7 ' + Math.round(a.size / 1048576) + ' MB'; }
        });
      }).catch(function () {});
  });
})();
</script>"""


def trial_section(a, t):
    """Free 14-day trial downloads for Mac and Windows. The card for this computer is listed first."""
    if not t or not t.get("ready"):
        return ""
    name = e(a["name"])
    gh = (f' data-gh-release="{e(t["github"])}"' if t.get("github") else "") + f' data-app="{e(a["slug"])}"'
    note = f'<p class="fine trial-note">{e(t["note"])}</p>' if t.get("note") else ""
    return f"""  <section class="section trial" id="try" aria-labelledby="try-h">
    <div class="wrap"{gh}>
      <h2 id="try-h">Try {name} free for 14 days</h2>
      <p class="trial-lede">Every feature, no account and no card. When the trial ends, buy a license to keep going.</p>
      <div class="trial-dls">
        <div class="trial-dl trial-dl-mac">
          <h3>Mac <span class="rec">For this computer</span></h3>
          <p class="req">{e(t["macos"])}</p>
          <a class="btn" data-dl="mac" href="{e(dl_url(a["slug"], "mac", t["mac_url"]))}">Download for Mac</a>
          <p class="file" data-file="mac">{e(t["mac_file"])}</p>
          <p class="fine">If your Mac says it can't check the app, right-click it and choose Open.</p>
        </div>
        <div class="trial-dl trial-dl-win">
          <h3>Windows <span class="rec">For this computer</span></h3>
          <p class="req">{e(t["windows"])}</p>
          <a class="btn" data-dl="win" href="{e(dl_url(a["slug"], "win", t["win_url"]))}">Download for Windows</a>
          <p class="file" data-file="win">{e(t["win_file"])}</p>
          <p class="fine">{e(t["win_note"]) if t.get("win_note") else "The installer isn't code-signed yet, so Windows may warn you. Choose More info, then Run anyway."}</p>
        </div>
      </div>
      {note}
      <p class="fine trial-note"><a href="/{e(a["slug"])}/notes/">What&rsquo;s new in each version</a></p>
    </div>
  </section>
{TRIAL_JS}
{SRC_JS}
"""


def banks_section(b):
    """Golden's bank linking: what it does, how it works and who sees what (the same words as goldenplan.ai)."""
    if not b:
        return ""
    soon = f'<p class="soon">{e(b["soon"])}</p>' if b["soon"] else ""
    steps = "".join(f"<li><h3>{e(h)}</h3><p>{e(t)}</p></li>" for h, t in b["steps"])
    points = "".join(f"<li><h3>{e(h)}</h3><p>{e(t)}</p></li>" for h, t in b["points"])
    return f"""  <section class="section" id="banks" aria-labelledby="banks-h">
    <div class="wrap">
      {soon}
      <h2 id="banks-h">{e(b["h"])}</h2>
      <p class="lede">{e(b["lede"])}</p>
      <ol class="points bank-steps">{steps}</ol>
      <figure class="bank-shot"><img src="/assets/screens/golden-banks.webp" width="1568" height="1040" alt="{e(b["alt"])}" loading="lazy" decoding="async"></figure>
      <ul class="points bank-points">{points}</ul>
      <p class="fine">{e(b["now"])} <a href="#buy">See plans</a></p>
    </div>
  </section>"""


def app_page(slug):
    a, p = by_slug[slug], APP_PAGES[slug]
    facts = "\n".join(f'        <div><dt>{e(k)}</dt><dd>{e(v)}</dd></div>' for k, v in p["facts"])
    help_link = f' &middot; <a href="{p["help"]}">Help</a>' if p["help"] else ""
    if slug == "golden":
        help_link += ' &middot; <a href="https://goldenplan.ai/help.html">Help</a> &middot; <a href="https://goldenplan.ai/support.html#uninstall">Uninstalling</a>'
    if slug == "timebox":
        help_link += ' &middot; <a href="/timebox/privacy/">TimeBox privacy notice</a> &middot; <a href="https://timeboxai.co/support.html">Support</a>'
    else:  # TimeBox gets its notes with its first release
        help_link += f' &middot; <a href="/{slug}/notes/">Release notes</a>'
    trial = p.get("trial") or {}
    paddle = f' data-paddle-price="{e(a["price_id"])}" data-success="{e(a["success_url"])}"' if a.get("on_sale") else ""
    buy = (f"Buy {a['name']}", a["url"] + "#buy", paddle) if a.get("on_sale") else (f"Tell me when {a['name']} is out", "#buy", "")
    if slug == "golden":  # three plans: the buttons go to them, and only a plan's own button opens checkout
        buy = ("See plans and prices", "#buy", "")
    cta = [buy, ("Try free for 14 days", "#try", "") if trial.get("ready") else ("See how it works", "#c1", "")]
    fin = [(f"{buy[0]} · {a['price']}", buy[1], buy[2]) if a.get("on_sale") and slug != "golden" else buy]
    if trial.get("ready"):
        fin += [("Download for macOS", "#try", ""), ("Download for Windows", "#try", "")]
    if slug == "ceevee":
        fin.append(("Add Turtle AI", "/ceevee/turtle-ai/", ""))
    return motion.scenes(slug, cta, fin, "#buy") + f"""  <section class="app-hero" id="buy">
    <div class="wrap app-hero-grid">
      <div>
        <img class="app-icon app-icon-lg" src="/assets/icons/{e(slug)}.svg" width="88" height="88" alt="">
        <h2 class="app-title">{e(a["name"])}</h2>
        <p class="app-headline">{e(p["h1"])}</p>
        <p class="lede">{e(p["lede"])}</p>
        <div class="app-row-meta">{status_chip(a)}<p class="app-kind">{e(a["kind"])} &middot; a Turtlebox app</p></div>
      </div>
      {buy_plate(a, slug + "-hero")}
    </div>
  </section>
{trial_section(a, p.get("trial"))}
{extension_section() if slug == "ceevee" else ""}{banks_section(p.get("banks"))}
  <section class="section" aria-labelledby="what-h">
    <div class="wrap">
      <h2 id="what-h">What {e(a["name"])} does</h2>
      {feature_groups(p["features"])}
    </div>
  </section>
{gallery(slug, a["name"])}
  <section class="section" aria-labelledby="facts-h">
    <div class="wrap">
      <h2 id="facts-h">Price and requirements</h2>
      <dl class="facts">
{facts}
      </dl>
      <p class="fine facts-fine"><a href="/refund.html">Refund policy</a> &middot; <a href="/terms.html">Terms</a> &middot; <a href="/privacy.html">Privacy</a>{help_link}</p>
    </div>
  </section>"""


def notes_page(slug):
    """Every shipped version of CeeVee or Golden and what changed (Backer's is /backer/notes.html, from backer/build.py)."""
    latest = release_notes.versions(slug)[0]["version"]
    dl = f"/{slug}/#try" if (APP_PAGES[slug].get("trial") or {}).get("ready") else None
    inner = release_notes.body(slug, download=lambda v: dl if v == latest else None,
                               back=(f"/{slug}/", f"Back to {by_slug[slug]['name']}"))
    return f'  <div class="rn-page wrap">\n{inner}\n  </div>'


def ceevee_simple(h1, body_html):
    return f"""  <div class="simple wrap">
    <h1>{h1}</h1>
{body_html}
  </div>"""


ceevee = by_slug["ceevee"]
ceevee_buy = ceevee_simple("Buy CeeVee", f"""    <p>{e(ceevee["price"])} once. One license works on 2 computers and covers every 1.x version. Your license key arrives by email a few minutes after checkout, with a link that activates it in CeeVee.</p>
    <a class="btn btn-buy" href="/ceevee/" data-paddle-price="{e(ceevee["price_id"])}" data-success="{e(ceevee["success_url"])}">Buy CeeVee</a>
    <script>
    /* Opened from the app (?from=app): start the checkout straight away. */
    if (/[?&]from=app/.test(location.search)) window.addEventListener('load', function () {{ var b = document.querySelector('[data-paddle-price]'); if (b && window.Paddle) b.click(); }});
    </script>""")
ceevee_turtle_ai = ceevee_simple("Turtle AI for CeeVee", f"""    <p>Turtle AI is optional cloud AI for CeeVee. It writes stronger resumes and cover letters, in seconds, in place of the built-in model on your computer. You get 1,000 credits a month: tailoring a resume or writing a cover letter takes about 40, scoring a job about 1. When credits run out, CeeVee switches back to the built-in model until the month resets.</p>
    <p>It is an add-on to CeeVee, not included in the {e(ceevee["price"])} purchase, and renews until you cancel. Check out with the same email you bought CeeVee with, so the add-on reaches your license.</p>
    <div class="plans-row">{"".join(f'<a class="btn btn-buy btn-plan" href="/ceevee/turtle-ai/" data-paddle-price="{e(p["price_id"])}" data-success="{e(p["success_url"])}">{e(p["price"])} {e(p["per"])}</a>' for p in ceevee["plans"])}</div>
    <p class="fine">This add-on is for CeeVee only. Golden Pro and Golden Investor have Turtle AI for Golden, and do not include CeeVee. New to Turtle AI? Choose Turtle AI cloud in CeeVee&rsquo;s Settings, AI, and you get 100 free credits to try it first, enough for one application.</p>
    <h2 style="margin-top:2.5rem">What is sent</h2>
    <p>Only what a request needs, usually your resume and the job listing, goes to ai.turtlebox.studio and Amazon Bedrock in the US. Nothing is kept after the reply, and nothing is used to train AI models. You can hide your phone number and home address from anything sent. See the <a href="/ceevee/privacy/">CeeVee privacy notice</a>.</p>""")
ceevee_license = ceevee_simple("Your CeeVee license", """    <p>Sign in with Google using the email address you bought with. Your account page shows your license key and your orders.</p>
    <p>To move CeeVee to another computer, open Settings, then General, and choose &ldquo;Remove from this computer&rdquo;. Then activate on the new one with the same key. One license works on 2 computers.</p>
    <a class="btn" href="/account/">Go to your account</a>""")
ceevee_help = f"""  <div class="wrap page-head">
    <h1>CeeVee help</h1>
    <p>Installing CeeVee, getting started, your license and fixes for common problems.</p>
  </div>
  <section class="section" aria-label="Help">
    <div class="wrap prose-help">
      <h2>Install</h2>
      <p><strong>Windows 11:</strong> run <code>CeeVee-setup.exe</code>. It installs for your user account and needs no administrator password. The installer is code-signed.</p>
      <p><strong>Mac (Apple silicon):</strong> open <code>CeeVee.dmg</code> and drag CeeVee to Applications.</p>
      <p>CeeVee updates itself. To check now, open Settings, then General, and choose Check for updates.</p>
      <h2>Uninstall</h2>
      <p><strong>Mac:</strong> quit CeeVee from the menu bar, then drag it from Applications to the Trash. To remove your data too, delete <code>~/Library/Application Support/studio.turtlebox.ceevee</code>.</p>
      <p><strong>Windows:</strong> quit CeeVee from the system tray, then open Settings, Apps, Installed apps, find CeeVee and choose Uninstall. Tick Delete the application data to remove your data too.</p>
      <h2>First steps</h2>
      <ol>
        <li>Open CeeVee. Your 14-day trial starts automatically.</li>
        <li>Follow Setup, at the top of the list on the left. It asks where CeeVee should write and score. If you pick your own computer, the additional components are about 2.5 GB and install once, in the background.</li>
        <li>Add your resume in Setup. CeeVee shows what it found, and you pick what goes into your profile.</li>
        <li>Say what you want on the Job types page, and add companies you like on the Companies page. Or tell the chat: &ldquo;product manager jobs in Denver or remote, at least 120k&rdquo;.</li>
        <li>Add the <a href="{CEEVEE_EXTENSION_URL}">CeeVee extension</a> to Chrome, Edge or Brave, and CeeVee fills out job applications for you with one click.</li>
        <li>CeeVee searches in the background and shows new jobs under Jobs. It keeps running in the system tray (Windows) or menu bar (Mac) when you close the window. Quit from there.</li>
      </ol>
      <h2 id="extension">The browser extension</h2>
      <ol>
        <li>Open <a href="{CEEVEE_EXTENSION_URL}">CeeVee in the Chrome Web Store</a> and choose Add to Chrome. It works in Edge and Brave too.</li>
        <li>With CeeVee running, click the CeeVee icon in your browser&rsquo;s toolbar (the puzzle piece menu lists it) and choose Connect to CeeVee.</li>
        <li>In CeeVee, open Settings, Browser and choose Connect to approve that browser.</li>
        <li>On a job application page, press Fill with CeeVee at the bottom right. Check the form, then press Submit yourself.</li>
      </ol>
      <p>If you loaded the extension from a folder before, remove that copy on your browser&rsquo;s extensions page first.</p>
      <h2>Buying and your license</h2>
      <ul>
        <li>CeeVee costs {e(ceevee["price"])} once, and one license works on 2 computers. Buy it from Settings, General, or on this site.</li>
        <li>Your key arrives by email. Click the activation link in the email, or paste the key into Settings, General.</li>
        <li>To move to a new computer, open Settings, General and choose Remove from this computer, then activate on the new one.</li>
        <li>After the trial without a license, CeeVee turns read-only. You can still look at everything, and save your applications and documents.</li>
      </ul>
      <h2>Problems</h2>
      <ul>
        <li><strong>The additional components will not install.</strong> Check your connection and that you have about 3 GB free, then try again. Downloads resume where they stopped.</li>
        <li><strong>CeeVee closed unexpectedly.</strong> It says so on the next start. Open Settings, Privacy and about, Open log folder, and send the files to {e("info@turtlebox.studio")}.</li>
        <li><strong>No jobs appear.</strong> Jobs only show when they fit a job type. Check that you have one switched on in Job types, and add some companies on the Companies page. Then choose Run searches now from the menu bar or system tray.</li>
        <li><strong>The activation link does nothing.</strong> Paste the key into Settings, General instead.</li>
        <li><strong>CeeVee says the trial is over too early.</strong> CeeVee notices clock changes. Set your computer's clock to the right time.</li>
      </ul>
      <h2>Where your data is</h2>
      <p>Windows: <code>%APPDATA%\\studio.turtlebox.ceevee</code>. Mac: <code>~/Library/Application Support/studio.turtlebox.ceevee</code>. To back it up, copy that folder while CeeVee is closed.</p>
      <p>Still stuck? Write to <a href="mailto:info@turtlebox.studio">info@turtlebox.studio</a>.</p>
    </div>
  </section>"""

# Shared checkout page: Paddle's default payment link for every app (Paddle > Checkout > Checkout settings).
# Paddle sends buyers here with ?_ptxn=txn_...; Paddle.js opens the checkout for that transaction by itself.
# Sites outside turtlebox.studio that are not approved in Paddle (backer.live, ceevee.jobs, goldenplan.ai) send buyers here with ?buy=<slug>
# instead, and this page opens the checkout for that app's price, returning to the app's own site afterwards.
CHECKOUT_BUY = {"backer": {"price": next(a["price_id"] for a in apps if a["slug"] == "backer"), "app": "backer",
                           "success": "https://backer.live/thanks.html", "back": "https://backer.live/"},
                # ceevee.jobs, CeeVee's own site (ceeveejobs/build.py): the app, and the optional Turtle AI add-on
                "ceevee": {"price": by_slug["ceevee"]["price_id"], "app": "ceevee",
                           "success": "https://ceevee.jobs/thanks.html", "back": "https://ceevee.jobs/"},
                "ceeveeaimonth": {"price": by_slug["ceevee"]["plans"][0]["price_id"], "app": "ceevee",
                                  "success": "https://ceevee.jobs/thanks.html?addon=1", "back": "https://ceevee.jobs/#turtle-ai"},
                "ceeveeaiyear": {"price": by_slug["ceevee"]["plans"][1]["price_id"], "app": "ceevee",
                                 "success": "https://ceevee.jobs/thanks.html?addon=1", "back": "https://ceevee.jobs/#turtle-ai"}}
assert [p["label"] for p in by_slug["ceevee"]["plans"]] == ["Monthly", "Yearly"]
# goldenplan.ai, Golden's own site (goldenplan/build.py): Golden Basic, and Golden Pro ("goldenai", which includes the app).
# "goldenplus" (Basic and Pro in one checkout) is not linked any more, but old links still work.
_g = by_slug["golden"]
assert [p["label"] for p in _g["plans"]] == ["Monthly", "Yearly"]
CHECKOUT_BUY["golden"] = {"price": _g["price_id"], "app": "golden", "success": "https://goldenplan.ai/thanks.html", "back": "https://goldenplan.ai/#pricing"}
for _k, _p in zip(("month", "year"), _g["plans"]):
    if _p.get("price_id"):
        CHECKOUT_BUY["goldenplus" + _k] = {"price": _g["price_id"], "prices": [_g["price_id"], _p["price_id"]], "app": "golden",
                                           "success": "https://goldenplan.ai/thanks.html?plus=1", "back": "https://goldenplan.ai/#pricing"}
        CHECKOUT_BUY["goldenai" + _k] = {"price": _p["price_id"], "app": "golden",
                                         "success": "https://goldenplan.ai/thanks.html?addon=1", "back": "https://goldenplan.ai/#pricing"}
# Golden Investor (goldenplan/tiers.json): monthly and yearly, from repository variables, with the launch coupon when set.
_inv = next(p for p in TIERS["plans"] if p["key"] == "investor")
_coupon = os.environ.get(_inv["coupon_var"], "").strip()
for _k, _var in zip(("month", "year"), _inv["price_id_vars"]):
    _pid = os.environ.get(_var, "").strip()
    if _pid:
        CHECKOUT_BUY["goldeninvestor" + _k] = {"price": _pid, "app": "golden", "success": "https://goldenplan.ai/thanks.html?investor=1",
                                                "back": "https://goldenplan.ai/#pricing", **({"discount": _coupon} if _coupon else {})}
PRICE_APP = {a["price_id"]: a["slug"] for a in apps if a.get("price_id")}  # price id -> app, for the purchase event
checkout_body = """  <div class="simple wrap">
    <div id="co-wait">
      <h1>Opening checkout.</h1>
      <p>The secure Paddle checkout opens on this page. If nothing appears, check that your link is complete, or go back to the app you are buying and press Buy again.</p>
    </div>
    <div id="co-none" hidden>
      <h1>There is nothing to pay here.</h1>
      <p>This page opens checkouts started from a Turtlebox app or link. To buy an app, choose it from the store.</p>
      <a class="btn" href="/apps/">See the apps</a>
    </div>
    <div id="co-done" hidden>
      <h1>Thanks for your order.</h1>
      <p>Your license key is on its way by email from Turtlebox, usually within a few minutes. Paddle, our Merchant of Record, sends the receipt separately. Your keys and orders are also in <a href="/account/">your account</a> when you sign in with Google.</p>
      <a class="btn" href="/account/">Go to your account</a>
    </div>
    <p class="fine" style="margin-top:var(--space-xl)">Orders are processed by Paddle.com, our online reseller and Merchant of Record. <a href="/refund.html">Refund policy</a> &middot; <a href="/terms.html">Terms</a></p>
  </div>
<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>
<script>
(function () {
  var has = /[?&]_ptxn=txn_/.test(location.search);
  var BUY = %s, APPS = %s;
  var m = /[?&]buy=([a-z]+)/.exec(location.search), buy = m && Object.prototype.hasOwnProperty.call(BUY, m[1]) ? BUY[m[1]] : null;
  function show(id) { ['co-wait', 'co-none', 'co-done'].forEach(function (x) { document.getElementById(x).hidden = x !== id; }); }
  if (/[?&]done=/.test(location.search)) { show('co-done'); return; }
  if (!has && !buy) { show('co-none'); return; }
  if (!window.Paddle) return;
  Paddle.Initialize({
    token: '%s',
    checkout: { settings: { displayMode: 'overlay', theme: 'light' } },
    eventCallback: function (ev) {
      if (ev && ev.name === 'checkout.completed') {
        if (buy) buy.done = true;
        show('co-done');
        /* GA4 purchase (and from there Google Ads). This page, not Paddle, goes on to the thanks page, after the
           event is sent or 2 seconds, whichever comes first. */
        var it = ((ev.data || {}).items || [])[0] || {};
        window.tbPurchase(ev.data, (buy && buy.app) || (APPS[it.price_id] || ''), buy ? buy.success : '');
      }
      if (ev && ev.name === 'checkout.closed' && buy && !buy.done) location.href = buy.back;
    }
  });
  /* Attribution for the funnel dashboard: the tags the app's own site added to the Buy link (src, ch, t, v), else
     this page's own utm_* tags (a link from inside an app, such as the trial-end reminder). Campaign tags only. */
  var own = window.tbAttr ? window.tbAttr() : {};
  function qp(k) { var x = new RegExp('[?&]' + k + '=([a-z0-9._-]{1,40})(&|$)').exec(location.search); return x ? x[1] : ''; }
  var tagged = qp('src') || qp('ch') || qp('t') || qp('v');
  var custom = tagged ? { source: qp('src'), channel: qp('ch'), test: qp('t'), variant: qp('v') }
                      : { source: own.src || '', channel: own.ch || '', test: own.t || '', variant: own.v || '' };
  if (own.i) custom.internal = '1'; /* our own browser (turtlebox/gtag.py): the dashboard leaves this checkout out */
  if (buy) Paddle.Checkout.open(Object.assign({ items: (buy.prices || [buy.price]).map(function (p) { return { priceId: p, quantity: 1 }; }), customData: custom }, buy.discount ? { discountCode: buy.discount } : {}));
})();
</script>""" % (json.dumps(CHECKOUT_BUY), json.dumps(PRICE_APP), PADDLE_TOKEN)
checkout_body = ATTR_JS + "\n" + PURCHASE_JS + "\n" + checkout_body

nf = """  <div class="simple wrap">
    <h1>That page isn't here.</h1>
    <p>The link may be old or mistyped. The apps page lists everything Turtlebox makes.</p>
    <a class="btn" href="/apps/">See the apps</a>
  </div>"""

sent = """  <div class="simple wrap">
    <h1>Check your inbox.</h1>
    <p>We sent your download link. It works for 7 days. If it does not arrive in a few minutes, check your spam folder.</p>
    <a class="btn" href="/apps/">Back to the apps</a>
  </div>"""
prob = """  <div class="simple wrap">
    <h1>That did not go through.</h1>
    <p>The link may have expired, or the address may not look right. Request the download again from the apps page.</p>
    <a class="btn" href="/apps/">Go to the apps</a>
  </div>"""
root = os.path.join(HERE)
def w(rel, content):
    if rel.endswith(".html"):
        content = add_tag(content)
    p = os.path.join(root, rel); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w").write(content)


ceevee_privacy = """  <div class="wrap page-head">
    <h1>CeeVee privacy notice</h1>
    <p>Last updated 7 December 2026. CeeVee is sold by High Turtle LLC under the Turtlebox name.</p>
  </div>
  <section class="section" aria-label="Privacy">
    <div class="wrap prose-help">
      <p>CeeVee runs on your computer. Your resume, profile, jobs, documents, mail and chats are stored on your computer and are not sent to us.</p>
      <h2>What stays on your computer</h2>
      <ul>
        <li>Your resume, profile, job list, applications, documents and notes, in CeeVee&rsquo;s data folder.</li>
        <li>The built-in AI model and everything you ask it. When CeeVee uses its built-in model, nothing you write to it leaves your computer.</li>
        <li>Your LinkedIn connections file, if you import one.</li>
        <li>A small log file and crash reports, to help fix problems. They hold no resume, job or email text. They leave your computer only if you send them to support yourself.</li>
      </ul>
      <h2>What CeeVee sends over the internet</h2>
      <ul>
        <li><strong>License and trial checks</strong> go to turtlebox.studio: a random machine identifier (a one-way hash, not your name or computer name), the app version, and your license key when you activate or remove it.</li>
        <li><strong>Update checks</strong> go to dl.turtlebox.studio: a request for the update file list. No account or personal data.</li>
        <li><strong>Downloading the AI model</strong> goes to Hugging Face, a model host. A normal file download; they see your IP address, as any website would.</li>
        <li><strong>Anonymous usage statistics</strong> go to feedback.turtlebox.studio, at most once a day, after you accept the terms when you first open CeeVee. One summary holds the app version, operating system, processor type, license type, trial day, the week you first opened CeeVee, how many times each feature was used, and error codes. It has no text of any kind (no resume, job, email or chat), apart from one thing: if you ask CeeVee to follow a job site, it holds that site&rsquo;s name, such as indeed.com, and how CeeVee handled it, never the full link or your searches. It has no name, email address, license key, machine identifier or other ID, so it cannot be tied to you.</li>
        <li><strong>Searching for jobs</strong> goes to the job boards and company career pages you choose, with the same requests your browser would make to read public job lists.</li>
        <li><strong>Applying for a job</strong> goes to the employer&rsquo;s application site, through Chrome or Edge on your computer. It sends what you submit, the same as if you typed it yourself.</li>
        <li><strong>Turtle AI cloud, only if you turn it on</strong> in Settings, AI: for each request, the text that feature needs (for example your resume and the job listing) goes to ai.turtlebox.studio and on to Amazon Bedrock in the US for an answer. Nothing is kept after the reply: no prompts, replies or files are stored or logged, and they are not used to train AI models. We keep only a count of credits used. You can choose to hide your phone number and home address from anything sent.</li>
        <li><strong>Buying</strong> is handled by Paddle.com, our online reseller and Merchant of Record. Your payment details go to Paddle, not to CeeVee.</li>
      </ul>
      <p>CeeVee has no advertising trackers.</p>
      <h2>The CeeVee browser extension</h2>
      <p>The optional CeeVee extension for Chrome, Edge and Brave fills in job application forms in your own browser. It is a thin helper: everything it uses comes from the CeeVee app on the same computer.</p>
      <ul>
        <li><strong>What it talks to.</strong> Only the CeeVee app on your computer, over a local connection (127.0.0.1). It makes no requests to turtlebox.studio, High Turtle LLC or any other server, and it has no analytics.</li>
        <li><strong>What it reads.</strong> On the job application sites it supports, it reads the labels and fields of the form on the page, so it knows what to fill. The page contents stay in your browser and the CeeVee app on your computer. They are not sent anywhere else.</li>
        <li><strong>Saving jobs you find.</strong> On Indeed, LinkedIn Jobs and the careers pages of company job systems, a button can send the job listings shown on the page (title, company, location and link) to the CeeVee app on your computer. It reads only the page you opened, and sends only when you click the button.</li>
        <li><strong>What it stores.</strong> One pairing token that you approved in the CeeVee app, kept in your browser&rsquo;s extension storage. It does not store your profile, resume or answers; it asks the app each time.</li>
        <li><strong>What it never does.</strong> It never presses Submit, never sells or shares data, and never uses data for advertising or for anything other than filling the form you are looking at.</li>
        <li>Remove it any time from your browser&rsquo;s extensions page, or choose &ldquo;Disconnect all browsers&rdquo; in CeeVee under Settings, Browser.</li>
      </ul>
      <h2>Optional: Sign in with Google</h2>
      <p>If you choose to sign in with Google, CeeVee asks for read-only access to your Gmail (the gmail.readonly permission), plus your email address and basic profile. CeeVee uses it for one purpose: to notice replies from employers and recruiters so it can keep your job applications up to date.</p>
      <ul>
        <li>Mail is read by CeeVee on your computer and stored only on your computer. It is not sent to turtlebox.studio, High Turtle LLC or any other server, and no person at High Turtle LLC can see it.</li>
        <li>CeeVee does not use your mail for advertising, does not sell it, and does not use it to train AI models.</li>
        <li>CeeVee&rsquo;s built-in AI model reads your mail on your computer to sort replies. If you turn on Turtle AI cloud for email labels, the subject and text of an employer&rsquo;s reply are sent for that one request and not kept; otherwise nothing is shared with another AI service.</li>
        <li>You can sign out at any time in Settings, and revoke access at myaccount.google.com/permissions. Deleting CeeVee&rsquo;s data folder removes the stored mail.</li>
      </ul>
      <p>CeeVee&rsquo;s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
      <h2>Your choices</h2>
      <ul>
        <li>Delete all your CeeVee data: quit CeeVee and delete its data folder. Windows: <code>%APPDATA%\\studio.turtlebox.ceevee</code>. Mac: <code>~/Library/Application Support/studio.turtlebox.ceevee</code>.</li>
        <li>Free a license seat: Settings, General, &ldquo;Remove from this computer&rdquo;, or <a href="/ceevee/license/">turtlebox.studio/ceevee/license</a>.</li>
        <li>Questions: <a href="/contact.html">contact us</a>. See also the <a href="/privacy.html">Turtlebox site privacy policy</a>.</li>
      </ul>
    </div>
  </section>"""
ceevee_terms = """  <div class="wrap page-head">
    <h1>CeeVee terms of use</h1>
    <p>Last updated 21 November 2026. CeeVee is sold by High Turtle LLC under the Turtlebox name.</p>
  </div>
  <section class="section" aria-label="Terms">
    <div class="wrap prose-help">
      <ol>
        <li><strong>What you get.</strong> A license to run CeeVee on up to 2 of your own computers. The price is paid once. After the 14-day trial, CeeVee is read-only (you can view and export your data) until a license is activated.</li>
        <li><strong>Your data is yours.</strong> It lives on your computer. We do not receive or sell it.</li>
        <li><strong>You are in charge of applications.</strong> CeeVee drafts documents and fills in application forms. You choose how much it may do without asking. You are responsible for what is sent in your name and for following each job site&rsquo;s rules.</li>
        <li><strong>AI can be wrong.</strong> CeeVee&rsquo;s drafts and suggestions come from a small AI model running on your computer and can contain mistakes. Read them before you rely on them.</li>
        <li><strong>Not advice.</strong> CeeVee does not give career, legal or financial advice and does not promise you a job or an interview.</li>
        <li><strong>Fair use.</strong> Do not copy, resell or share your license key, or reverse engineer CeeVee to remove the license check.</li>
        <li><strong>Third-party services.</strong> Job boards, employers, Google and others have their own terms. CeeVee does not control them.</li>
        <li><strong>Updates.</strong> CeeVee updates itself with signed files from turtlebox.studio. Updates are not tied to license status.</li>
        <li><strong>No warranty; limit of liability.</strong> CeeVee is provided as is. To the extent the law allows, our liability is limited to the price you paid.</li>
        <li><strong>Refunds.</strong> See the <a href="/refund.html">refund policy</a>.</li>
        <li><strong>Contact.</strong> <a href="/contact.html">Contact us</a>. See also the <a href="/terms.html">Turtlebox site terms</a>.</li>
      </ol>
    </div>
  </section>"""

desc_home = "Turtlebox makes Backer, CeeVee, Golden and TimeBox: desktop apps for Mac and Windows that keep your files on your computer."
w("index.html", page("Turtlebox | Backer, CeeVee, Golden and TimeBox", desc_home, home, "/"))
w("apps/index.html", page("Apps | Turtlebox", "Backer, CeeVee, Golden and TimeBox: desktop apps for Mac and Windows from Turtlebox.", apps_page, "/apps/", nav_current="apps"))
w("ceevee/index.html", page("CeeVee job search app | Turtlebox", by_slug["ceevee"]["tagline"] + " " + by_slug["ceevee"]["description"], app_page("ceevee"), "/ceevee/", nav_current="ceevee"))
w("golden/index.html", page("Golden: budgeting app and retirement planner | Turtlebox", f"Budget for your dream retirement. A private budgeting app, portfolio tracker and retirement planner for Mac and Windows. {by_slug['golden']['price']} once, 14-day free trial.", app_page("golden"), "/golden/", nav_current="golden"))
w("timebox/index.html", page("TimeBox to-do app | Turtlebox", by_slug["timebox"]["tagline"] + " " + by_slug["timebox"]["description"], app_page("timebox"), "/timebox/", nav_current="timebox"))
w("ceevee/notes/index.html", page("CeeVee release notes | Turtlebox", "Every version of CeeVee and what is new, better or fixed in each.", notes_page("ceevee"), "/ceevee/notes/", nav_current="ceevee"))
w("golden/notes/index.html", page("Golden release notes | Turtlebox", "Every version of Golden and what is new, better or fixed in each.", notes_page("golden"), "/golden/notes/", nav_current="golden"))
w("ceevee/buy/index.html", page("Buy CeeVee | Turtlebox", "Buy CeeVee: $19.99 once for 2 computers.", ceevee_buy, "/ceevee/buy/", robots=False, nav_current="ceevee"))
w("ceevee/turtle-ai/index.html", page("Turtle AI for CeeVee | Turtlebox", "Turtle AI for CeeVee: optional cloud AI for stronger resumes and cover letters, $4.97 a month or $49.97 a year on top of the CeeVee purchase.", ceevee_turtle_ai, "/ceevee/turtle-ai/", nav_current="ceevee"))
w("ceevee/license/index.html", page("Your CeeVee license | Turtlebox", "Find your CeeVee license key and move it to another computer.", ceevee_license, "/ceevee/license/", robots=False, nav_current="ceevee"))
w("ceevee/help/index.html", page("CeeVee help | Turtlebox", "Install CeeVee, get started, manage your license and fix common problems.", ceevee_help, "/ceevee/help/", nav_current="ceevee"))
w("ceevee/privacy/index.html", page("CeeVee privacy notice | Turtlebox", "What CeeVee keeps on your computer, what it sends, and how its optional Google sign-in uses your Gmail.", ceevee_privacy, "/ceevee/privacy/", nav_current="ceevee"))
w("ceevee/terms/index.html", page("CeeVee terms of use | Turtlebox", "Terms for using CeeVee.", ceevee_terms, "/ceevee/terms/", nav_current="ceevee"))
w("timebox/privacy/index.html", page("TimeBox privacy notice | Turtlebox", "What TimeBox keeps on your computer, what sync and Claude receive, and how it uses your Gmail if you connect it.", timebox_privacy, "/timebox/privacy/", nav_current="timebox"))
w("checkout/index.html", page("Checkout | Turtlebox", "Paddle checkout for Turtlebox apps.", checkout_body, "/checkout/", robots=False))
w("download-sent.html", page("Check your inbox | Turtlebox", "Download link sent.", sent, "/download-sent.html", robots=False))
w("download-problem.html", page("Download problem | Turtlebox", "Download problem.", prob, "/download-problem.html", robots=False))
w("404.html", page("Page not found | Turtlebox", "Page not found.", nf, "/404.html", robots=False))
w("robots.txt", "User-agent: *\nAllow: /\n\nSitemap: https://turtlebox.studio/sitemap.xml\n")
urls = ["/", "/apps/", "/backer/", "/backer/releases.html", "/backer/notes.html", "/ceevee/", "/ceevee/notes/", "/golden/notes/", "/ceevee/turtle-ai/", "/ceevee/help/", "/ceevee/privacy/", "/ceevee/terms/", "/golden/", "/timebox/", "/timebox/privacy/",
        "/terms.html", "/refund.html", "/privacy.html", "/contact.html"]
w("sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + "".join(f"  <url><loc>https://turtlebox.studio{u}</loc></url>\n" for u in urls) + "</urlset>\n")
fav = open(os.path.join(HERE, "design-system", "assets", "Icons", "favicon.svg")).read()
w("favicon.svg", fav)
print("built")

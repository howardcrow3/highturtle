#!/usr/bin/env python3
"""Builds the policy pages Paddle asks for on both sites, and the footer that links to them.

  python3 legal/build.py           write terms, refund, privacy and contact pages for highturtle.com (repo root)
                                   and turtlebox.studio (turtlebox/), refresh the footers on the static High Turtle
                                   pages, then rebuild the Turtlebox and Backer pages so their footers match
  python3 legal/build.py --check   list every [placeholder] still showing on either site; exits 1 if any remain

Business details live in legal/config.json. See legal/README.md for what Paddle checks.
"""
import glob, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from site_legal import CFG, SITES, v, email, footer_block, replace_footer_block  # noqa: E402

mark_svg = open(os.path.join(ROOT, "assets", "mark.svg")).read()
MARK_PATH = re.search(r"<path[^>]*/>", mark_svg).group(0)
MARK_VB = re.search(r'viewBox="([^"]+)"', mark_svg).group(1)
sys.path.insert(0, os.path.join(ROOT, "turtlebox"))
from nav import nav_links  # same menu as the other Turtlebox pages
TB_V = re.search(r'V = "(\w+)"', open(os.path.join(ROOT, "turtlebox", "build.py")).read()).group(1)

PADDLE_BUYER_TERMS = "https://www.paddle.com/legal/checkout-buyer-terms"
PADDLE_PRIVACY = "https://www.paddle.com/legal/privacy"
PLAID_PRIVACY = "https://plaid.com/legal/#end-user-privacy-policy"

# Cloudflare Turnstile guards the issue report forms once backer/config.json has a site key (see backer/build.py turnstile()).
import json  # noqa: E402
TURNSTILE_ON = bool((json.load(open(os.path.join(ROOT, "backer", "config.json"))).get("turnstile_site_key") or "").strip())
TURNSTILE_REPORT = (" To keep out spam, the form runs Cloudflare Turnstile, which checks your browser for signs of a"
                    " person rather than a script; Cloudflare receives your IP address and browser details for that check"
                    " only and does not set tracking cookies.") if TURNSTILE_ON else ""
TURNSTILE_SHARE = ('<li><strong>Cloudflare</strong>, which checks that an issue report comes from a person (Turnstile), as described'
                   ' above, under <a href="https://www.cloudflare.com/turnstile-privacy-policy/">its Turnstile privacy addendum</a>.</li>\n') if TURNSTILE_ON else ""

from gtag import GTAG  # Google tag for turtlebox.studio (turtlebox/gtag.py); High Turtle pages don't carry it

STYLE = """<style>
  .legal { padding-block: 4rem; max-width: 46rem; }
  .legal h1 { font-size: clamp(2.25rem, 5vw, 3.25rem); font-weight: 600; letter-spacing: -0.03em; line-height: 1.1; }
  .legal .updated { margin-top: 0.75rem; font-size: 0.875rem; }
  .legal h2 { font-size: 1.375rem; line-height: 1.3; margin-top: 2.5rem; }
  .legal p, .legal li { margin-top: 0.75rem; line-height: 1.65; }
  .legal ul { padding-left: 1.25rem; list-style: disc; }
  .legal .box { margin-top: 1.5rem; padding: 1rem 1.25rem; border: 1px solid var(--line); }
  .legal-links a { white-space: nowrap; }
</style>"""


def shell(site, title, desc, path, body):
    s = SITES[site]
    if site == "highturtle":
        html_open, scheme = '<html lang="en" data-theme="light">', '<meta name="color-scheme" content="light">'
        css = '<link rel="stylesheet" href="/assets/styles.css?v=hc6">'
        nav = ('<a href="/#portfolio">Portfolio</a>\n'
                              '        <a href="/contact.html">Contact</a>\n'
                              '        <a class="nav-auth" href="/login.html" data-auth>Log in</a>')
        tail = '  <script src="/assets/auth.js?v=1" defer></script>\n'
        foot_intro = "<p>High Turtle LLC is a holding company for AI companies.</p>"
        gtm_head = ""
    else:
        gtm_head = "\n" + GTAG
        html_open, scheme = ('<html lang="en" data-theme="light">',
                             '<meta name="color-scheme" content="light">\n  <meta name="theme-color" content="#F7F3EA">')
        css = f'<link rel="stylesheet" href="/assets/styles.css?v={TB_V}">'
        nav = nav_links("", TB_V, indent="        ")
        css += f'\n  <link rel="stylesheet" href="/assets/store.css?v={TB_V}">'
        foot_intro = "<p>Turtlebox makes Backer, CeeVee, Golden and TimeBox.</p>"
        tail = ""
    return f"""<!doctype html>
{html_open}
<head>{gtm_head}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  {scheme}
  <title>{title} | {s["brand"]}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="https://{s["domain"]}{path}">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="/assets/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin>
  {css}
  {STYLE}
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><symbol id="mark" viewBox="{MARK_VB}">{MARK_PATH}</symbol></svg>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="{s["brand"]} home">
      <svg class="brand-mark" viewBox="{MARK_VB}" aria-hidden="true"><use href="#mark"/></svg>
      <span class="brand-name">{s["brand"]}</span>
    </a>
    <nav aria-label="Main">
        {nav}
    </nav>
  </div>
</header>
<main id="main" class="legal wrap">
{body}
</main>
<footer class="site-footer">
  <div class="wrap foot">
      {foot_intro}
      {footer_block(site)}
  </div>
</footer>
{tail}</body>
</html>
"""


MOR = ("Our order process is conducted by our online reseller Paddle.com. Paddle.com is the Merchant of Record "
       "for all our orders. Paddle provides all customer service inquiries and handles returns.")


def products(site):
    if site == "backer":
        return f"""<h2>3. What you buy</h2>
<p>Backer is a desktop app for Mac and Windows that backs up photos, videos and other folders to a NAS or shared folder you own. It is made by Turtlebox. The <a href="/">Backer page</a> says what it does, what it costs and what is included. We do not sell consulting or other services.</p>
<p><strong>Backer licenses.</strong> Backer is free to try for 14 days. A purchase gives you a license key, sent by email and shown on your order confirmation, that unlocks Backer on two computers and covers all 1.x versions. The license is personal, non-exclusive and non-transferable. You may not share your key publicly, resell it, or try to get around the license check.</p>
<p><strong>Your data and backups.</strong> Backer copies files you choose to storage you own. It never deletes files on your NAS without asking, but no backup tool can rule out every failure, so keep more than one copy of anything you cannot replace and use Verify to check your backups."""
    if site == "ceevee":
        return f"""<h2>3. What you buy</h2>
<p>CeeVee is a desktop app for Mac and Windows for running a job search: it finds and scores jobs, drafts resumes and cover letters, fills in applications for you to check, and tracks replies. It is made by Turtlebox. The <a href="/">CeeVee page</a> says what it does, what it costs and what is included. We do not sell consulting, recruiting or other services.</p>
<p><strong>CeeVee licenses.</strong> CeeVee is free to try for 14 days. A purchase gives you a license key, sent by email, that unlocks CeeVee on two computers and covers all 1.x versions. The license is personal, non-exclusive and non-transferable. You may not share your key publicly, resell it, or try to get around the license check. After the trial without a license, CeeVee is read-only: you can still view and export your data.</p>
<p><strong>Turtle AI add-on.</strong> Turtle AI is an optional subscription on top of the CeeVee purchase, billed monthly or yearly until you cancel. It gives a monthly allowance of credits for cloud AI; unused credits do not carry over. You can cancel at any time from your Paddle receipt or by writing to us, and it ends at the close of the period you have paid for.</p>
<p><strong>Your applications.</strong> You decide what CeeVee sends in your name, and you are responsible for it and for following each job site's rules. CeeVee does not promise you a job or an interview. The <a href="/app-terms.html">CeeVee terms of use</a> cover the app itself."""
    if site == "golden":
        return f"""<h2>3. What you buy</h2>
<p>Golden is a desktop app for Mac and Windows for household finance and retirement planning: it keeps your household&rsquo;s books from the statement files your bank and card companies provide, and runs a retirement plan that shows when you could retire and what would move the date. It is made by Turtlebox. The <a href="/">Golden page</a> says what it does, what it costs and what is included. We do not sell financial advice, tax preparation, consulting or other services.</p>
<p><strong>Golden licenses.</strong> Golden is free to try for 14 days. A purchase gives you a license key, sent by email, that unlocks Golden on up to two of your computers. The license is personal, non-exclusive and non-transferable. You may not share your key publicly, resell it, or try to get around the license check. After the trial without a license, Golden is read-only: you can still view and export your data.</p>
<p><strong>Golden Basic, Pro and Investor.</strong> Golden Basic is a one-time purchase. Golden Pro and Golden Investor are subscriptions, billed monthly or yearly until you cancel, and include Golden itself while you subscribe. They give a monthly allowance of Turtle AI credits for cloud AI, and automatic bank and card updates through Plaid once they arrive in Golden; unused credits do not carry over. You can cancel at any time from your Paddle receipt or by writing to us, and the subscription ends at the close of the period you have paid for. If you also own Golden Basic, Golden stays yours; if not, it becomes read-only 30 days later.</p>
<p><strong>Not advice.</strong> Golden is an educational planning tool. Its plans, projections and tax estimates are estimates, not financial, investment, tax or legal advice. Check anything important with a qualified professional. You accept Golden&rsquo;s terms of use when you first open it."""
    if site == "timebox":
        return f"""<h2>3. What we offer</h2>
<p>TimeBox is a desktop app for Mac and Windows: a to-do list that can also turn starred emails and questions from AI apps into tasks. It is made by Turtlebox. You can try it free for 14 days. After that it is view only: you can still look at your tasks and export them. TimeBox is not on sale yet. When it is, the <a href="/">TimeBox page</a> will say what it costs and what is included. We do not sell consulting or other services.</p>
<p><strong>Your license.</strong> TimeBox is licensed to you, not sold. The license is personal, non-exclusive and non-transferable, and lets you use TimeBox on your own computers. You may not resell it.</p>
<p><strong>Your email and tasks.</strong> You decide what TimeBox connects to, and you are responsible for the replies you send with it. The AI in TimeBox can miss a task or get one wrong, so do not rely on it alone for anything important. The <a href="/app-privacy.html">TimeBox privacy notice</a> says what the app keeps and sends."""
    if site == "highturtle":
        return f"""<h2>3. Our companies and their products</h2>
<p>High Turtle LLC is a holding company. It owns and operates AI companies that trade under their own names, such as <a href="https://turtlebox.studio">Turtlebox</a>. Nothing is sold on highturtle.com. Each company sells its products on its own website, and the terms, refund policy and prices on that website apply to those products. High Turtle does not sell consulting or other services.</p>
<p>If High Turtle itself ever sells a product, its page will say what is included and the price, and you will get a personal, non-exclusive, non-transferable license to use it in your own work. You may not resell, sublicense, share publicly or redistribute it."""
    return f"""<h2>3. What you buy</h2>
<p>Turtlebox makes desktop apps for Mac and Windows: <a href="/backer/">Backer</a>, which backs up photos and videos from a Mac or PC to a NAS; <a href="/ceevee/">CeeVee</a>, for managing a job search; <a href="/golden/">Golden</a>, for household finance and retirement planning; and <a href="/timebox/">TimeBox</a>, a to-do list. Each app's page says what it does, what it costs and what is included. Turtlebox does not sell consulting or other services.</p>
<p><strong>Backer licenses.</strong> Backer is free to try for 14 days. A purchase gives you a license key, sent by email and shown on your order confirmation, that unlocks Backer and covers all 1.x versions. The license is personal, non-exclusive and non-transferable. You may not share your key publicly, resell it, or try to get around the license check.</p>
<p><strong>Your data and backups.</strong> Backer copies files you choose to storage you own. It never deletes files on your NAS without asking, but no backup tool can rule out every failure, so keep more than one copy of anything you cannot replace and use Verify to check your backups."""


def ai_section(site):
    what = "companies' products use AI models to produce results" if site == "highturtle" else "apps use AI models to produce results"
    return f"""<h2>5. AI features and outputs</h2>
<p>Some of our {what}. If you use them:</p>
<ul>
<li>You are responsible for what you put in (your prompts, files and data), for having the rights to use it, and for how you use what comes out.</li>
<li>AI output can be wrong, incomplete or out of date. Check it before you rely on it. It is not legal, medical, financial or other professional advice, and should not be used for decisions in those areas without review by a qualified person.</li>
<li>You must not use them to create or share illegal content, sexual content involving anyone without their consent (including deepfakes), hate speech or harassment, malware, content that reveals someone's private information (doxxing), or content meant to deceive people, and you must not try to get around the safety rules of the AI models they use (jailbreaking).</li>
<li>Where we host content, we may remove anything that breaks these rules. To report content that infringes your rights, write to {email(site)} and we will review it promptly.</li>
</ul>"""


def terms(site):
    s = SITES[site]
    return f"""<h1>Terms of service</h1>
<p class="updated">Last updated {CFG["effective_date"]}</p>

<h2>1. Who we are</h2>
<p>{s["domain"]} and the {s["brand"]} products are provided by {v("legal_name")} ("we", "us"), trading as {s.get("trading", s["brand"])}, of {v("address")}. When you buy or use a {s["brand"]} product, your contract is with {v("legal_name")}.</p>
<p>You can reach us at {email(site)}.</p>

<h2>2. Accepting these terms</h2>
<p>By using this website or our products, you agree to these terms. If you do not agree, do not use them. If you use our products for an organization, you confirm you can accept these terms on its behalf.</p>

{products(site)}</p>

<h2>4. Ordering and payment</h2>
<p class="box">{MOR}</p>
<p>Prices are shown on each product page. Paddle calculates any sales tax or VAT at checkout and takes payment. Billing, taxes, cancellations and refunds are covered by <a href="{PADDLE_BUYER_TERMS}">Paddle's buyer terms</a>, which you accept at checkout. Our <a href="/refund.html">refund policy</a> explains how to get your money back.</p>

{ai_section(site)}

<h2>6. Using the site and products properly</h2>
<p>You must not use this website or our products:</p>
<ul>
<li>for anything unlawful, or to commit fraud or send spam;</li>
<li>to infringe anyone's intellectual property or other rights;</li>
<li>to interfere with their security, including uploading malware, probing or scanning for weaknesses, scraping, overloading them, or trying to get around access or license controls.</li>
</ul>

<h2>7. Ownership</h2>
<p>We own the website, our products and everything in them, including software, text, designs and the {s["brand"]} name and logo. Buying a product gives you a license to use it as described above, not ownership of it.</p>

<h2>8. No guarantee of availability</h2>
<p>We work to keep the website and products running well, but we do not promise they will always be available, uninterrupted or error-free. We may change or stop offering a product. If we stop a product you have paid for and cannot use any more, contact us.</p>

<h2>9. Suspension and termination</h2>
<p>We may suspend or end your access to a product, or cancel a license, if you materially break these terms, if a payment is not made or is reversed, if your use creates a security or fraud risk, or for repeated or serious violations. You can stop using our products at any time.</p>

<h2>10. Warranties and liability</h2>
<p>Apart from what these terms say and what the law requires, our products are provided "as is", without warranties of any kind. To the extent the law allows, we are not liable for indirect or consequential loss, or for loss of data, profits or business, and our total liability for any claim is limited to the amount you paid us for the product in the 12 months before the claim. Nothing in these terms limits rights you have under consumer law that cannot be excluded.</p>

<h2>11. Governing law</h2>
<p>These terms are governed by the laws of {v("governing_law")}. If you are a consumer, you also keep the protection of the laws of the country where you live.</p>

<h2>12. Changes</h2>
<p>We may update these terms. The date at the top shows the latest version. Changes do not affect purchases already made.</p>

<h2>13. Contact</h2>
<p>Questions about these terms: {email(site)}. For help with an order or a payment, visit <a href="https://paddle.net">paddle.net</a>.</p>"""


def refund(site):
    s = SITES[site]
    key = (" If you bought Backer, its license key stops working after the refund." if site in ("turtlebox", "backer") else
           " Your CeeVee license key stops working after the refund." if site == "ceevee" else
           " Your Golden license key stops working after the refund." if site == "golden" else "")
    return f"""<h1>Refund policy</h1>
<p class="updated">Last updated {CFG["effective_date"]}</p>

<p class="box">If you are not happy with a {s["brand"]} purchase, you can have a full refund within <strong>{v("refund_days")} days</strong> of buying it, for any reason. No questions asked.</p>

<h2>How to ask for a refund</h2>
<p>Our orders are processed by Paddle.com, our online reseller and Merchant of Record, so Paddle handles refunds.</p>
<ul>
<li>Go to <a href="https://paddle.net">paddle.net</a>, look up your order with the email address you used, and follow the steps to request a refund; or</li>
<li>write to us at {email(site)} with your order number, and we will arrange it with Paddle.</li>
</ul>
<p>The refund goes back to the payment method you used.{key}</p>

<h2>More detail</h2>
<p>Refunds are also covered by <a href="{PADDLE_BUYER_TERMS}">Paddle's buyer terms</a>. This policy does not affect any rights you have under consumer law.</p>"""


def privacy(site):
    return f"""<h1>Privacy notice</h1>
<p class="updated">Last updated {CFG["privacy_updated"]}</p>

<p>This notice covers highturtle.com, turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai, timeboxai.co, and the High Turtle and Turtlebox products, including the Backer app. The CeeVee and TimeBox apps also have notices of their own that say what they keep on your computer and send. We collect as little as we can.</p>

<h2>Who is responsible</h2>
<p>{v("legal_name")}, trading as High Turtle and Turtlebox, of {v("address")}, is the controller of your personal data. Privacy questions and requests: <a href="mailto:{CFG["highturtle_email"]}">{CFG["highturtle_email"]}</a> or <a href="mailto:{CFG["turtlebox_email"]}">{CFG["turtlebox_email"]}</a>.</p>

<h2>What we collect, why, and for how long</h2>
<ul>
<li><strong>Email list.</strong> Your email address and when you confirmed it, so we can send news about High Turtle and Turtlebox releases. Legal basis: your consent. Buying an app does not put you on the list. As a buyer you can join only by ticking the box at checkout (it starts unticked) or by pressing "Yes, send me product news" on the page linked from your license email; we then note that you joined through a purchase and which app it was. Kept until you unsubscribe. A signup you never confirm is deleted after 48 hours. After you unsubscribe, your address stays on a suppression list only so we never email you again.</li>
<li><strong>App downloads.</strong> Your email address and the app you asked for, so we can email you a download link. Asking for a download also adds you to the email list, as the form says. Legal basis: your consent.</li>
<li><strong>Purchases.</strong> Paddle, our Merchant of Record, collects your name, email, billing address, country and payment details at checkout and shares the order details with us (name, email, country, what you bought, your license key, and whether you ticked the box to get our news). We use them to deliver your purchase, give support and keep business records. Legal basis: to perform our contract with you, and our legal obligations for tax and accounting. Kept for as long as tax and accounting law requires. We never see your full card details. If you reach the checkout from one of our ads, posts or links, the order also carries that link's campaign tags (the source, campaign and ad or post it names, never anything about you), so we can count which of them lead to purchases.</li>
<li><strong>Issue reports.</strong> What you type into the Backer, CeeVee, Golden or TimeBox report form: a summary, details, your computer type, the app version, for Backer your NAS model, and your email if you add one so we can reply. We use it to fix problems and answer you. Legal basis: our legitimate interest in supporting and improving our products. Stored in our own database at Amazon Web Services. Kept while the issue is open and for up to 2 years after, so we can spot repeat problems.{TURNSTILE_REPORT}</li>
<li><strong>Emails you send us.</strong> Your message and address, to answer you. Legal basis: our legitimate interest in replying. Kept for up to 2 years after the conversation ends.</li>
<li><strong>The Backer app.</strong> Backer contacts our servers for three things. Update checks send your IP address and the app&rsquo;s version, like any web request. When you enter a license key, Backer sends the key, the app version, your system type and a one-way fingerprint of this computer (a hash, never its name or serial number), so we can hold the two computers a key allows. We keep the fingerprint with your key&rsquo;s record while the key is active; Deactivate this computer in Backer&rsquo;s Settings removes it. Once a day Backer sends anonymous usage statistics: the app version, system type, license type and counts of which features were used. They contain no install ID, license key, email, file or folder names or anything else that identifies you or your computer, and we keep only daily totals per app, not the summaries or IP addresses. They are part of the terms you accept the first time you open Backer, and nothing is sent before that. Your files, folder names and backups never leave your computer and NAS. Legal basis: to perform our contract with you (updates and licensing) and our legitimate interest in keeping Backer working well (usage statistics).</li>
<li><strong>The CeeVee app.</strong> CeeVee checks its license (with a one-way hash of this computer, never its name) and updates, downloads its AI model once from Hugging Face, and sends one anonymous daily count of which features were used, with no text and no identifier. If you ask CeeVee to follow a job site, the count also holds that site&rsquo;s name, such as indeed.com, and how CeeVee handled it, never the full link or your searches. Your resume, jobs, documents and mail stay on your computer unless you turn on Turtle AI, which sends only what a request needs. The <a href="https://turtlebox.studio/ceevee/privacy/">CeeVee privacy notice</a> has the details.</li>
<li><strong>The Golden app.</strong> Golden checks for updates and licenses and once a day sends an anonymous summary: which features were used, the app version, system and processor type, license type, whether the license includes bank connections, the day of the trial if you are on one, and the week Golden was installed. It has no install ID, license key, email, amounts, names, files or anything you type, and we keep only daily totals. Anything more, such as Turtle AI, a backup folder in cloud storage or, once it opens, <a href="#banks">linking a bank</a>, happens only after you turn it on, and Golden&rsquo;s Privacy page lists every outside service and what it would send. Your statements and plan never leave your computer on their own.</li>
<li id="banks"><strong>Linking banks in Golden (Plaid).</strong> Bank linking is not open to customers yet. This is how it will work when it opens. It is optional, part of Golden Pro and Golden Investor, and off until you link a bank. We use Plaid Inc. to connect to your bank. You sign in through Plaid or on your bank&rsquo;s own page, so Golden and High Turtle never see your bank password. With your permission, Plaid collects data from the bank about the accounts you choose, and Golden asks it for their names, types, last digits and balances, their transactions, the holdings in investment accounts, and the terms of cards and loans, such as the rate, payment and due date. Each time it updates, Golden sends your license key, a random ID made for your copy of Golden and that bank&rsquo;s access token to our sync service at Amazon Web Services in the United States. The service passes the request to Plaid and the answer back to your computer, and it does not store or log either. Golden keeps the data in the encrypted database on your computer, and the access token in your computer&rsquo;s own password store. We do not sell this data or use it for advertising. You can unlink a bank in Golden at any time, which deletes the access token from your computer, asks Plaid to end its access and removes the transactions that link brought in. You can also see and end connections at <a href="https://my.plaid.com">my.plaid.com</a>. What Plaid collects, keeps and does with your data is covered by <a href="{PLAID_PRIVACY}">Plaid&rsquo;s End User Privacy Policy</a>. Legal basis: to perform our contract with you, at your request.</li>
<li><strong>The TimeBox app.</strong> TimeBox checks for updates and downloads its optional AI components from Hugging Face. When something in it fails, it sends us a short code that says what, with its version and the kind of device, unless you turn that off. The code says nothing about you or your tasks, and is deleted after 30 days. Your email and voice stay on your computer: if you connect Gmail, TimeBox talks to Google directly and no email passes through us. Your tasks and notes stay there too, unless you turn on sync. Sync stores them at Amazon Web Services in the United States, encrypted so that only your devices can read them, until you turn it off. If you sign in with Apple or Google to link your devices, it keeps a scrambled form of your account number there, but not your name or email address. The service sees how many devices you have, your time zone, and when and from which IP address they connect. If you connect Claude on the web, the service opens the tasks you share with it only while it answers Claude, and they go to Anthropic. Legal basis: to perform our contract with you, and for failure codes our legitimate interest in fixing problems. The <a href="https://timeboxai.co/app-privacy.html">TimeBox privacy notice</a> has the details.</li>
<li><strong>Your account.</strong> If you sign in on turtlebox.studio with Google, Google tells us your email address, name and profile picture. We use them to show your orders and license keys and let you manage billing. Legal basis: to perform our contract with you. They are kept only in a sign-in cookie on your device, which expires after 7 days or when you sign out.</li>
<li id="website"><strong>Website visits.</strong> highturtle.com uses no analytics or tracking scripts. Download buttons on turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co go through our own counter, which adds one to a daily total per app, operating system and campaign tag, and stores no IP address, email or identifier. Our hosting provider handles your IP address to deliver pages and may keep short-lived logs for security.</li>
<li><strong>Analytics and ad measurement on turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co.</strong> turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co use Google Analytics to count visits, app downloads and purchases, and Google Ads to see which of our ads lead to them. Google receives your IP address, browser and device type, the pages you view, where you came from, the ad you clicked if you came from one, and for a purchase the order number, app and amount (not your name, email or payment details). These tools set cookies. In the EEA, the UK and Switzerland they set no cookies and identify no one until you choose Accept in the cookie banner; everywhere else they are on unless you choose Reject under "Cookie choices" at the bottom of any turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai or timeboxai.co page. We do not use remarketing or ad personalization. Legal basis: your consent where the law requires it, otherwise our legitimate interest in knowing whether our website and ads work. Google Analytics keeps this data for up to 14 months.</li>
<li id="videos"><strong>Videos on goldenplan.ai.</strong> The tutorial videos play from YouTube, a Google service, in its privacy-enhanced player. Nothing is loaded from YouTube until you press play. Then YouTube receives your IP address, browser and device type, and that you are playing the video on goldenplan.ai, and it may keep information in your browser. We see only the totals YouTube gives every channel, never who watched. Legal basis: your choice to play the video.</li>
</ul>

<h2>Who we share it with</h2>
<p>We do not sell or rent your personal data. We share it only with:</p>
<ul>
<li><strong>Paddle.com</strong>, our online reseller and Merchant of Record, which processes orders, payments, taxes and refunds. Paddle uses your data as described in <a href="{PADDLE_PRIVACY}">its privacy notice</a>.</li>
<li><strong>Google</strong>, if you choose to sign in with Google, which confirms who you are, and for Google Analytics and Google Ads on turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co and videos you play from YouTube on goldenplan.ai, as described above, under <a href="https://policies.google.com/privacy">its privacy policy</a> and <a href="https://policies.google.com/technologies/partner-sites">how Google uses information from sites that use its services</a>.</li>
<li><strong>Plaid Inc.</strong>, only if you link a bank in Golden once linking opens, to connect to your bank as <a href="#banks">described above</a>, under <a href="{PLAID_PRIVACY}">its End User Privacy Policy</a>.</li>
{TURNSTILE_SHARE}<li><strong>Service providers</strong> that run things for us: Amazon Web Services (hosting, email sending and storage, including issue reports and feedback, in the United States) and MXroute (our email inbox).</li>
<li><strong>Professional advisers</strong>, such as accountants and lawyers, when needed.</li>
<li><strong>Authorities</strong>, when the law requires it.</li>
</ul>

<h2>International transfers</h2>
<p>Our service providers store data in the United States. Where data from the UK or the European Economic Area is transferred, we rely on an adequacy decision or the standard contractual clauses (or the UK addendum) that these providers offer.</p>

<h2>Your rights</h2>
<p>Depending on where you live, you can ask us to give you a copy of your data, correct it, delete it, restrict or object to how we use it, or move it to another service. Where we rely on consent, you can withdraw it at any time, for example with the unsubscribe link in every email. Write to us to use any of these rights and we will answer within one month. You can also complain to your local data protection authority. California and other US state residents have similar rights, and we do not sell your personal data. We use Google Ads only to measure our own ads, not for remarketing or to build advertising profiles.</p>

<h2>Security</h2>
<p>We protect your data with encryption in transit, access controls and providers with strong security practices, and we keep only what we need.</p>

<h2>Cookies</h2>
<p>highturtle.com sets no cookies. On turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co, Google Analytics and Google Ads set cookies (such as _ga and _gcl_aw) to count visits and measure our ads, as described above; in the EEA, the UK and Switzerland only after you accept. If you play a video on goldenplan.ai, YouTube may keep information in your browser. Your choice is kept in your browser's storage so we don't ask again. Signing in to your Turtlebox account sets one strictly necessary cookie that keeps you signed in for up to 7 days; signing out removes it. Paddle's checkout may use cookies it needs to process your payment safely; those are covered by Paddle's privacy notice.</p>

<h2>Children</h2>
<p>Our products are not meant for children under 16, and we do not knowingly collect their data.</p>

<h2>Changes</h2>
<p>We may update this notice. The date at the top shows the latest version.</p>"""


def contact(site):
    s = SITES[site]
    extra = ('<p>Problem with Backer? You can also <a href="/report.html">report an issue</a>, or read <a href="/support.html">Backer support</a>.</p>'
             if site == "backer" else
             '<p>Problem with CeeVee? You can also <a href="/report.html">report an issue</a>, or read <a href="/support.html">CeeVee support</a>.</p>'
             if site == "ceevee" else
             '<p>Problem with Golden? You can also <a href="/report.html">report an issue</a>, or read <a href="/support.html">Golden support</a>.</p>'
             if site == "golden" else
             '<p>Problem with TimeBox? You can also <a href="/report.html">report an issue</a>, or read <a href="/support.html">TimeBox support</a>.</p>'
             if site == "timebox" else
             '<p>Problem with Backer? You can also <a href="/backer/report.html">report an issue</a>.</p>'
             if site == "turtlebox" else
             f'<p>Questions about a Turtlebox app or order: email {email("turtlebox")}.</p>')
    return f"""<h1>Contact</h1>
<p class="updated">We usually reply within two business days.</p>

<h2>Questions and support</h2>
<p>Email {email(site)}.</p>
{extra}
<h2>Orders, payments and refunds</h2>
<p>Our orders are processed by Paddle.com, our online reseller and Merchant of Record. To find an order, get a receipt or ask for a refund, visit <a href="https://paddle.net">paddle.net</a>, or write to us and we will help. See our <a href="/refund.html">refund policy</a>.</p>

<h2>Business details</h2>
<p>{f'{s["brand"]} is made by {s["trading"]}, a trading name of' if s.get("trading") else f'{s["brand"]} is a trading name of'} {v("legal_name")}.<br>{v("address")}</p>"""


PAGES = [
    ("terms.html", "Terms of service", "The terms for using {brand} and buying its products.", terms),
    ("refund.html", "Refund policy", "How to get a refund for a {brand} purchase.", refund),
    ("privacy.html", "Privacy notice", "What personal data {brand} collects and how it is used.", privacy),
    ("contact.html", "Contact", "How to reach {brand}.", contact),
]


def build():
    for site, out in (("highturtle", ROOT), ("turtlebox", os.path.join(ROOT, "turtlebox"))):
        for fname, title, desc, fn in PAGES:
            page = shell(site, title, desc.format(brand=SITES[site]["brand"]), "/" + fname, fn(site))
            open(os.path.join(out, fname), "w").write(page)
    # Static High Turtle pages carry a marked footer block; refresh it.
    for f in glob.glob(os.path.join(ROOT, "*.html")):
        t = open(f).read()
        n = replace_footer_block(t, "highturtle")
        if n != t:
            open(f, "w").write(n)
    subprocess.run([sys.executable, os.path.join(ROOT, "turtlebox", "build.py")], check=True)
    subprocess.run([sys.executable, os.path.join(ROOT, "backer", "build.py")], check=True)
    print("Policy pages and footers built for highturtle.com and turtlebox.studio")


def check():
    files = glob.glob(os.path.join(ROOT, "*.html")) + glob.glob(os.path.join(ROOT, "turtlebox", "**", "*.html"), recursive=True)
    found = {}
    for f in files:
        if "/design-system/" in f:
            continue
        for label in re.findall(r'class="todo"[^>]*>\[([^\]]+)\]', open(f).read()):
            found.setdefault(label, set()).add(os.path.relpath(f, ROOT))
    if not found:
        print("No placeholders left."); return 0
    print("Placeholders still showing:")
    for label, fs in sorted(found.items()):
        print(f"  [{label}]  in {len(fs)} page(s): {', '.join(sorted(fs)[:4])}{' …' if len(fs) > 4 else ''}")
    return 1


if __name__ == "__main__":
    sys.exit(check() if "--check" in sys.argv else build())

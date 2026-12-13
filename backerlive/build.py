#!/usr/bin/env python3
"""Builds backer.live, Backer's own website, into backerlive/site/ (not committed; the deploy builds it).

  python3 backer/fetch_releases.py      first, for the download links, releases and release notes
  python3 backerlive/build.py           writes backerlive/site/

Everything about Backer lives on backer.live: the one-page product page, downloads, releases, release
notes, support, issue reports, the thank-you page and the policy pages Paddle asks for. Only payment happens on
turtlebox.studio, whose shared checkout page opens the Paddle checkout for Backer (turtlebox.studio/checkout/?buy=backer)
and sends the buyer back to backer.live/thanks.html. Orders and keys are in the Turtlebox account (turtlebox.studio/account/).

The page text is shared with turtlebox.studio/backer/ (backer/build.py, turtlebox/motion.py, turtlebox/showcase.py) and
the policy text with the other sites (legal/build.py), so a wording change made there shows up here on the next build.
The look is the Turtlebox UI web layer in DARK mode, a trial for this site only: the web layer's light tokens are
swapped for the app framework's dark tokens (turtlebox-ui css/tokens.css), and site.css adds the few dark fixes.
"""
import html, importlib.util, json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, "site")
TB = os.path.join(ROOT, "turtlebox")
V = "bl6"  # cache tag for this site's CSS and JS

DOMAIN = "https://backer.live"
BUY = "https://turtlebox.studio/checkout/?buy=backer"
ACCOUNT = "https://turtlebox.studio/account/"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bp = load("backer_pages", os.path.join(ROOT, "backer", "build.py"))   # Backer page text (shared with turtlebox.studio/backer/)
lp = load("legal_pages", os.path.join(ROOT, "legal", "build.py"))     # policy text (shared with the other sites)
import motion                                   # noqa: E402  (turtlebox/, on sys.path via backer/build.py)
from site_legal import footer_block, PADDLE_FOOTNOTE  # noqa: E402
from gtag import add_tag  # noqa: E402  Google tag and consent banner, the same as turtlebox.studio

CFG = json.load(open(os.path.join(ROOT, "backer", "config.json")))
PRICE = CFG["price"]
SUPPORT = CFG["support_email"]
RELEASES = bp.load_releases()
LATEST = next((r for r in RELEASES if not r.get("prerelease")), None)
e = lambda s: html.escape(s, quote=True)

# ---------- dark stylesheet: the web layer with the app framework's dark tokens ----------
DARK_TOKENS = """  --paper:#1e1d1b;
  --sidebar:#171614;
  --surface:#262421;
  --hover:#2d2b27;
  --selected:#37342e;
  --line:#34312c;
  --ink:#f3eee4;
  --body:#c9c1b2;
  --muted:#968e80;
  --control:#8a8278;
  --accent:#d4a853;
  --accent-soft:#3d3320;
  --on-accent:#1c1c1c;
  --on-ink:#1c1c1c;
  --danger:#e58e80;
  --ok:#8fc29b;
  --scrim:rgba(0,0,0,.6);
  --shadow-pop:0 8px 28px rgba(0,0,0,.5),0 1px 3px rgba(0,0,0,.4);
  --s1:#338ced;
  --s2:#e76624;
  --s3:#00a888;
  --grid:#33302b;
  --axis:#4a463f;"""


def dark_css():
    light = open(os.path.join(TB, "design-system", "ui", "web-light.css")).read()
    start = light.index("  --paper:")
    end = light.index("  --space-xs:")
    css = light[:start] + DARK_TOKENS + "\n" + light[end:]
    css = css.replace("color-scheme: light;", "color-scheme: dark;", 1)
    css = css.replace("Turtlebox UI web layer, light mode.", "Turtlebox UI web layer, DARK mode (backer.live trial; tokens from turtlebox-ui css/tokens.css).", 1)
    assert "--paper:#1e1d1b" in css and "color-scheme: dark" in css
    return css + open(os.path.join(TB, "design-system", "compat.css")).read()


# ---------- shared page parts ----------
DETECT = bp.DETECT
ICON = '<img class="brand-icon" src="/assets/icons/backer.svg" width="30" height="30" alt="">'


def header(current=""):
    def a(href, label, key, cls=""):
        cur = ' aria-current="page"' if key == current else ""
        return f'<a{cls} href="{href}"{cur}>{label}</a>'
    return f'''<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="Backer home">{ICON}<span class="brand-name">Backer</span></a>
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
    <p class="bk-privacy"><strong>Privacy.</strong> Backer never sends your files, folder names or backups anywhere. It checks for updates, confirms your license key, and sends anonymous daily usage counts that never identify you or your computer (<a href="https://turtlebox.studio/privacy.html">details</a>). This website uses Google Analytics to count visits and see which of our ads work; in the EEA, the UK and Switzerland only if you accept. <a href="/privacy.html#website">Privacy notice</a></p>
    {PADDLE_FOOTNOTE}
    <div class="foot" style="margin-top:var(--space-sm)">
      <p><a href="/#download">Download</a> &middot; <a href="/releases.html">Releases</a> &middot; <a href="/notes.html">Release notes</a> &middot; <a href="/support.html">Support</a> &middot; <a href="/report.html">Report an issue</a> &middot; <a href="{ACCOUNT}">Your orders and keys</a> &middot; <a href="https://turtlebox.studio">Turtlebox</a></p>
      {footer_block("backer")}
    </div>
  </div>
</footer>'''


def page(path, title, desc, body, current="", noindex=False, extra=""):
    canonical = DOMAIN + path
    meta = f'<meta name="description" content="{e(desc)}">\n' if desc else ""
    if noindex:
        meta += '<meta name="robots" content="noindex">\n'
    css = (f'<link rel="stylesheet" href="/assets/styles.css?v={V}">\n'
           f'<link rel="stylesheet" href="/assets/store.css?v={V}">\n'
           f'<link rel="stylesheet" href="/assets/backer.css?v={V}">\n')
    css += f'<link rel="stylesheet" href="/assets/site.css?v={V}">'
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
{DETECT}
{css}
</head>
<body>
{bp.SPRITES}
<a class="skip" href="#main">Skip to content</a>
{header(current)}
{body}
{footer()}
{extra}
</body>
</html>
'''


def localize(s):
    """Point the shared Backer text at backer.live's own pages; orders and keys stay in the Turtlebox account."""
    s = s.replace(' data-paddle-buy', '')
    for a, b in (('/backer/report.html', '/report.html'), ('/backer/releases.html', '/releases.html'),
                 ('/backer/notes.html', '/notes.html'), ('href="/backer/"', 'href="/"'),
                 ('href="/account/"', f'href="{ACCOUNT}"'), ('href="/apps/"', 'href="https://turtlebox.studio/apps/"'),
                 ('<p class="fine">Included in the Mac and Windows downloads on this page.</p>',
                  '<p class="fine">Included in the Mac and Windows downloads on this page. '
                  '<a href="/support.html#assistants">How to connect Claude or ChatGPT</a>.</p>')):
        s = s.replace(a, b)
    return s


def fill(s):
    cfg = dict(CFG, checkout_url=BUY, paddle_client_token="", turnstile_theme="dark")  # checkout happens on turtlebox.studio, not here
    s = bp.fill(s, cfg)
    if LATEST:  # show the current version without a request
        s = s.replace('<span id="version-wrap" hidden>Version <span id="version"></span></span>',
                      f'<span id="version-wrap">Version <span id="version">{e(LATEST["tag"].lstrip("v"))}</span></span>')
    return localize(s)


# ---------- pages ----------
# The home page is a plain one-page site that scrolls normally (no pinned or 3D scroll scenes). Its words and
# screenshots come from the same sources as turtlebox.studio/backer/: the benefit chapters in turtlebox/motion.py,
# and the download, assistants, pricing, install and help sections of backer/build.py.
from brandmarks import CLAUDE, OPENAI  # noqa: E402  (turtlebox/)

P = motion.PAGES["backer"]


def section(sid):
    m = re.search(rf'    <section class="section" id="{sid}".*?</section>', bp.INDEX, re.S)
    assert m, sid
    return m.group(0)


def shot(name, alt, eager=False):
    w, h = motion.SIZES[name]
    lazy = "" if eager else ' loading="lazy" decoding="async"'
    return f'<img src="{motion.url(name)}" width="{w}" height="{h}" alt="{e(alt)}"{lazy}>'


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


DL = re.search(r'      <div class="downloads downloads-trial">.*?\n      <div class="meta">.*?</div>', bp.INDEX, re.S).group(0)

INDEX = f'''
  <main id="main" class="bl">
    <section class="bl-hero" aria-labelledby="bl-h1"><div class="wrap">
      <div class="bl-hero-copy">
        <p class="bl-app"><img src="/assets/icons/backer.svg" width="56" height="56" alt=""><span>Backer</span></p>
        <h1 id="bl-h1">Your backup says it worked. Did it?</h1>
        <p class="lede">{e(P["intro"])}</p>
        <div class="bl-cta">
          <a class="btn btn-buy" href="{BUY}">Buy Backer &middot; {e(PRICE)}</a>
          <a class="btn btn-quiet btn-lg" href="#download">Try free for 14 days</a>
        </div>
        <p class="bl-note">One-time purchase. Two computers, Mac or Windows. Every 1.x update included.</p>
        <div class="bl-works"><div class="ww-marks">{CLAUDE}{OPENAI}</div><p>{e(P["works_with"])}</p></div>
      </div>
      <figure class="bl-hero-shot">{shot(P["collage"]["center"][0], P["collage"]["center"][1], eager=True)}</figure>
    </div></section>

    <section class="bl-facts" aria-label="At a glance"><div class="wrap">
      <ul>
        <li><b>Alerts when a backup fails</b><span>Tries again, then tells you why</span></li>
        <li><b>Every skipped file listed</b><span>Grouped by cause, with the fix</span></li>
        <li><b>Every copy checked twice</b><span>As it&rsquo;s copied, and again every week</span></li>
        <li><b>Nothing deleted</b><span>Never removes files on the NAS without asking</span></li>
      </ul>
    </div></section>

    <section class="section bl-features" id="features" aria-labelledby="features-h"><div class="wrap">
      <h2 id="features-h">What Backer does</h2>{feature_rows()}
    </div></section>

    <section class="section bl-download" id="download" aria-labelledby="download-h"><div class="wrap">
      <h2 id="download-h">Try it free for 14 days</h2>
      <p class="lede">Every feature, no sign-up and no card. When you are ready, one key unlocks it.</p>
{DL}
    </div></section>

{section("assistants")}

{section("pricing")}

{section("install")}

{section("help")}

    <section class="bl-end" aria-labelledby="end-h"><div class="wrap">
      <img src="/assets/icons/backer.svg" width="72" height="72" alt="">
      <h2 id="end-h">Don&rsquo;t find out the day you need the file.</h2>
      <p>{e(P["finale"])}</p>
      <div class="bl-cta"><a class="btn btn-buy" href="{BUY}">Buy Backer &middot; {e(PRICE)}</a><a class="btn btn-quiet btn-lg" href="#download">Download the free trial</a></div>
    </div></section>
  </main>'''

REVEAL = """<script>
/* Sections fade in once as they come into view. Without scripting, or with reduced motion, everything just shows. */
(function () {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.documentElement.classList.add('js-reveal');
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } });
  }, { rootMargin: '0px 0px -10% 0px' });
  document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
})();
</script>"""


ASSIST_PROMPT = ("Help me connect the Backer backup app to you, so you can check on my backups and run them.\n\n"
 "Backer has a local MCP server. It is a program on my computer, started with one argument, mcp-bridge. No URL, account or password is needed.\n"
 "- Mac: /Applications/Backer.app/Contents/MacOS/backer-agent\n"
 "- Windows: C:\\Program Files\\Backer\\backer-agent.exe\n"
 "Backer shows the exact settings for this computer under Settings, Connect an assistant, with a Copy button.\n\n"
 "Please:\n"
 "1. Ask whether I use a Mac or Windows, if you can't tell.\n"
 "2. Tell me exactly where to add a local (STDIO) MCP server in this app, and what to paste or type, one step at a time. If you can make the change yourself, do it.\n"
 "3. Remind me to quit and reopen this app afterwards.\n"
 "4. Then try listing my Backer jobs. The first time, Backer holds the request until I open Backer, go to Settings, AI assistants, and click Allow next to this app. Tell me to do that, then try again.")

MAC_AGENT = "/Applications/Backer.app/Contents/MacOS/backer-agent"
WIN_AGENT = r"C:\Program Files\Backer\backer-agent.exe"
CLAUDE_MAC = json.dumps({"mcpServers": {"backer": {"command": MAC_AGENT, "args": ["mcp-bridge"]}}}, indent=2)
CLAUDE_WIN = json.dumps({"mcpServers": {"backer": {"command": WIN_AGENT, "args": ["mcp-bridge"]}}}, indent=2)
CODEX_MAC = f'[mcp_servers.backer]\ncommand = "{MAC_AGENT}"\nargs = ["mcp-bridge"]'
CODEX_WIN = f"[mcp_servers.backer]\ncommand = '{WIN_AGENT}'\nargs = [\"mcp-bridge\"]"

def copyblock(text, label, cls=""):
    """A block of text with a Copy button (the page script wires the buttons; without it the text can still be selected)."""
    return (f'<div class="copy{(" " + cls) if cls else ""}"><pre aria-label="{e(label)}"><code>{e(text)}</code></pre>'
            f'<button type="button" class="btn btn-quiet btn-small copy-btn" data-copy hidden>Copy</button></div>')

def os_pair(mac, win, label):
    return copyblock(mac, label + " (Mac)", "os-mac") + copyblock(win, label + " (Windows)", "os-win")

ASSIST_SECTION = f"""
    <section id="assistants" class="prose">
      <h2>Connect Backer to Claude or ChatGPT</h2>
      <p>Backer includes a local <abbr title="Model Context Protocol">MCP</abbr> server, so an AI assistant on your computer can check on your backups and run them for you. It runs on your computer, not in the cloud, so use the assistant&rsquo;s desktop app. Nothing gets an answer until you allow that app in Backer, and an assistant can never delete files from your NAS.</p>

      <h3>The quick way: let the assistant walk you through it</h3>
      <p>Copy this and paste it into a new chat in the Claude or ChatGPT desktop app. The assistant will tell you what to do, step by step.</p>
      {copyblock(ASSIST_PROMPT, "Message to paste into Claude or ChatGPT", "copy-prompt")}

      <h3>Or set it up yourself</h3>
      <div class="os-pick" role="radiogroup" aria-label="Your computer">
        <label><input type="radio" name="os" id="os-mac" value="mac" checked> Mac</label>
        <label><input type="radio" name="os" id="os-win" value="win"> Windows</label>
      </div>
      <p class="fine">The settings below assume Backer is in its usual place. Backer shows the exact settings for this computer under <span class="kbd">Settings</span>, then <span class="kbd">Connect an assistant</span>, with a <span class="kbd">Copy</span> button.</p>

      <h3>Claude desktop app</h3>
      <ol class="steps">
        <li>In Claude, open <span class="kbd">Settings</span>, then <span class="kbd">Developer</span>, and click <span class="kbd">Edit Config</span>. This opens the file <code class="os-mac-i">claude_desktop_config.json</code><span class="os-mac-i"> in <code>~/Library/Application Support/Claude</code></span><span class="os-win-i"><code>claude_desktop_config.json</code> in <code>%APPDATA%\\Claude</code></span>.</li>
        <li>If the file is empty or only has <code>{{}}</code>, replace everything with the text below. If it already has <code>"mcpServers"</code>, add just the <code>"backer"</code> entry inside it.</li>
        <li>Save the file, then quit Claude completely (<span class="os-mac-i">Claude menu, Quit</span><span class="os-win-i">right-click Claude in the system tray, Quit</span>) and open it again.</li>
        <li>Ask Claude &ldquo;What Backer jobs do I have?&rdquo; Then open Backer, go to <span class="kbd">Settings</span>, <span class="kbd">AI assistants</span>, and click <span class="kbd">Allow</span> next to Claude. Ask again.</li>
      </ol>
      {os_pair(CLAUDE_MAC, CLAUDE_WIN, "Claude config")}

      <h3>ChatGPT desktop app</h3>
      <p>ChatGPT on the web can&rsquo;t reach programs on your computer, so use the ChatGPT desktop app.</p>
      <ol class="steps">
        <li>In ChatGPT, open <span class="kbd">Settings</span>, then <span class="kbd">MCP servers</span>, and add a server.</li>
        <li>Name it <code>backer</code> and choose <span class="kbd">STDIO</span>.</li>
        <li>For the command, paste the path below. Add one argument: <code>mcp-bridge</code>. Save, then quit and reopen ChatGPT.</li>
        <li>Ask ChatGPT &ldquo;What Backer jobs do I have?&rdquo; Then open Backer, go to <span class="kbd">Settings</span>, <span class="kbd">AI assistants</span>, and click <span class="kbd">Allow</span> next to ChatGPT. Ask again.</li>
      </ol>
      {os_pair(MAC_AGENT, WIN_AGENT, "Command")}
      <p>The ChatGPT desktop app shares these settings with OpenAI&rsquo;s Codex. If you prefer a settings file, add this to <code>~/.codex/config.toml</code> instead, then restart ChatGPT or Codex:</p>
      {os_pair(CODEX_MAC, CODEX_WIN, "Codex config")}

      <h3>If it doesn&rsquo;t connect</h3>
      <ul>
        <li><strong>The assistant can&rsquo;t find Backer.</strong> Make sure Backer is running, and copy the exact settings from Backer&rsquo;s <span class="kbd">Settings</span>, <span class="kbd">Connect an assistant</span>, in case Backer is installed somewhere else.</li>
        <li><strong>The assistant waits or says it was refused.</strong> Open Backer&rsquo;s <span class="kbd">Settings</span>, <span class="kbd">AI assistants</span>. The app will be listed as <em>Waiting for you</em>: click <span class="kbd">Allow</span>. You can revoke it there any time.</li>
        <li><strong>On Windows</strong>, every assistant is listed as one &ldquo;unverified&rdquo; program, because Windows can&rsquo;t tell which program is on the other end. Allowing it allows any assistant on this computer that you have added Backer to.</li>
      </ul>
      <p>An approved assistant can list your jobs, read run summaries and logs, test the NAS connection, run, pause and resume jobs, change schedules, delete a whole job when you give its exact name (files on the NAS are never touched), and ask you to set up a new job. It can&rsquo;t delete files from your NAS or choose which folders are backed up or where they go.</p>
    </section>"""

COPY_JS = """<script>
(function () {
  var win = /Windows/i.test(navigator.userAgent), r = document.getElementById(win ? 'os-win' : 'os-mac'); if (r) r.checked = true;
  if (!navigator.clipboard) return;
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    b.hidden = false;
    b.addEventListener('click', function () {
      var t = b.parentNode.querySelector('code').textContent;
      navigator.clipboard.writeText(t).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); },
        function () { b.textContent = 'Select and copy'; });
    });
  });
})();
</script>"""

SUPPORT_BODY = f'''
  <main id="main" class="bk-simple wrap support">
    <h1>Backer support</h1>
    <p class="lede">Answers to the common questions, and how to reach us when they are not enough. We usually reply within two business days.</p>

    <nav class="support-jump" aria-label="On this page">
      <a href="#install">Install</a><a href="#license">License key</a><a href="#trial">Trial</a><a href="#nas">Connecting a NAS</a><a href="#assistants">Claude and ChatGPT</a><a href="#orders">Orders and refunds</a><a href="#help">Get help</a>
    </nav>

    <section id="install" class="prose">
      <h2>Install</h2>
      <h3>macOS</h3>
      <p>Backer needs macOS 13 or newer on Apple silicon. Open the DMG and drag <strong>Backer</strong> to <strong>Applications</strong>. The app is signed and notarized by Apple. It lives in the menu bar.</p>
      <h3>Windows</h3>
      <p>Backer needs Windows 10 or 11, 64-bit. Run the installer and follow its steps. The installer is code-signed. Backer lives in the system tray.</p>
      <p>Backer installs one app. It also runs a small background helper that carries out your scheduled backups and starts when you log in, and it shows an icon in the menu bar or system tray. You can turn off opening at login in Settings. Backer installs no other software.</p>
      <h3 id="uninstall">Uninstall</h3>
      <p><strong>macOS:</strong> choose <span class="kbd">Quit Backer and stop backups</span> from the menu bar icon, then drag Backer from Applications to the Trash. To remove its settings and background helper as well, delete <code>~/Library/Application Support/Backer</code>, <code>~/Library/LaunchAgents/com.backer.agent.plist</code> and <code>~/Library/LaunchAgents/studio.turtlebox.backer.login.plist</code>. Your backups on the NAS stay where they are.</p>
      <p><strong>Windows:</strong> choose <span class="kbd">Quit Backer and stop backups</span> from the tray icon, then open <span class="kbd">Settings</span>, <span class="kbd">Apps</span>, <span class="kbd">Installed apps</span>, find Backer and choose <span class="kbd">Uninstall</span>. To remove its settings and background helper as well, delete the folder <code>%LOCALAPPDATA%\Backer</code> and the task <code>BackerAgent</code> in Task Scheduler. Your backups on the NAS stay where they are.</p>
      <p><a href="/#download">Download Backer</a> &middot; <a href="/releases.html">Every release</a> &middot; <a href="/notes.html">What changed</a></p>
      <p>Backer updates itself: when a new 1.x version is out, the app offers it.</p>
    </section>

    <section id="license" class="prose">
      <h2>Your license key</h2>
      <p>After you buy, your key appears on the confirmation page and arrives by email from Turtlebox, usually within a few minutes. To turn it on:</p>
      <ol class="steps">
        <li>In Backer, open <span class="kbd">Settings</span>, then <span class="kbd">License</span>.</li>
        <li>Paste the key.</li>
        <li>Click <span class="kbd">Activate</span>.</li>
      </ol>
      <p>One key covers every 1.x version on two computers, any mix of Mac and Windows. Keys are tied to the email address you bought with.</p>
      <p>Lost the email? Sign in to <a href="{ACCOUNT}">your Turtlebox account</a> with Google, using that email address, to see your orders and keys.</p>
    </section>

    <section id="trial" class="prose">
      <h2>The free trial</h2>
      <p>Backer is free for 14 days with every feature. You do not need to sign up or give a card. After the trial, backups stop until you enter a key, but your history, Verify and Browse and restore keep working, so you can always get your files back.</p>
    </section>

    <section id="nas" class="prose">
      <h2>Connecting a NAS</h2>
      <p>Backer connects straight to a Synology or any other NAS over SMB, SFTP or NFS, or uses a shared folder you have already mounted. Use <span class="kbd">Test NAS</span> on a job to check the connection.</p>
      <ul>
        <li><strong>The NAS can&rsquo;t be reached.</strong> Check that the NAS is on and on the same network, and that the share name and user are right. Backer tries again and lets you know if a run could not finish.</li>
        <li><strong>Permission denied.</strong> The NAS user Backer signs in as needs read and write access to the shared folder.</li>
        <li><strong>Files are skipped.</strong> The run summary lists every file Backer could not copy, with the reason, such as a file over your size limit or one another app had locked.</li>
        <li><strong>Deleted files.</strong> When you delete something on your computer, Backer keeps it on the NAS and lists it under Deleted files. Nothing is removed from the NAS until you pick it and confirm.</li>
      </ul>
    </section>

{ASSIST_SECTION}

    <section id="orders" class="prose">
      <h2>Orders, receipts and refunds</h2>
      <p>Our orders are processed by Paddle.com, our online reseller and Merchant of Record, which handles payment, sales tax, receipts and refunds. Checkout opens on turtlebox.studio, the Turtlebox store, and brings you back here when you are done.</p>
      <p>Not happy with Backer? You can have a full refund within 14 days of buying it, for any reason. Find your order at <a href="https://paddle.net">paddle.net</a>, or write to us with your order number. See the <a href="/refund.html">refund policy</a>.</p>
    </section>

    <section id="help" class="prose">
      <h2>Still stuck?</h2>
      <p><a href="/report.html">Report an issue</a> with Backer. It comes straight to the people who make Backer, and you can add your email if you want a reply. Or write to <a href="mailto:{SUPPORT}">{SUPPORT}</a>.</p>
      <p>When you write, include your Backer version (Settings, then About), whether you use a Mac or Windows, and your NAS make and model.</p>
    </section>
  </main>'''

NOT_FOUND = '''
  <main id="main" class="bk-simple wrap">
    <h1>That page isn&rsquo;t here.</h1>
    <p class="lede">The link may be old or mistyped.</p>
    <a class="btn" href="/">Go to Backer</a>
  </main>'''

def legal(fname):
    fn = {"terms.html": lp.terms, "refund.html": lp.refund, "privacy.html": lp.privacy, "contact.html": lp.contact}[fname]
    return f'{lp.STYLE}\n<main id="main" class="legal wrap">\n{fn("backer")}\n</main>'


PAGES = [  # path, file, title, description, body, current nav, noindex
    ("/", "index.html", "Backer: backups that tell you when they fail",
     "Backups fail quietly. Backer backs up your photos and videos to a NAS you own, shows what every run copied and skipped, and alerts you when a backup fails. Never deletes without asking. One-time $4.99, no subscription.",
     INDEX, "", False),
    ("/support.html", "support.html", "Backer support", "Install Backer, activate your license key, connect your NAS, connect Claude or ChatGPT, and get help.", SUPPORT_BODY, "support", False),
    ("/releases.html", "releases.html", "Backer releases and downloads", "Every Backer release with download links for macOS and Windows.", bp.releases_body(RELEASES), "download", False),
    ("/notes.html", "notes.html", "Backer release notes", "Every version of Backer and what is new, better or fixed in each.", bp.notes_body(RELEASES), "", False),
    ("/report.html", "report.html", "Report an issue with Backer", "Tell us what went wrong with Backer.", bp.REPORT, "support", False),
    ("/report-sent.html", "report-sent.html", "Report received", "", bp.SENT, "", True),
    ("/thanks.html", "thanks.html", "Thanks for buying Backer", "", bp.THANKS, "", True),
    ("/terms.html", "terms.html", "Terms of service | Backer", "The terms for using backer.live and buying Backer.", legal("terms.html"), "", False),
    ("/refund.html", "refund.html", "Refund policy | Backer", "How to get a refund for a Backer purchase.", legal("refund.html"), "", False),
    ("/privacy.html", "privacy.html", "Privacy notice | Backer", "What personal data Backer and backer.live collect and how it is used.", legal("privacy.html"), "", False),
    ("/contact.html", "contact.html", "Contact | Backer", "How to reach the people who make Backer.", legal("contact.html"), "", False),
    ("/404.html", "404.html", "Page not found | Backer", "", NOT_FOUND, "", True),
]

MOTION_SHOTS = sorted({ch["a"][0] for ch in motion.PAGES["backer"]["chapters"]} | {motion.PAGES["backer"]["collage"]["center"][0]})


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    for path, fname, title, desc, body, cur, noindex in PAGES:
        is_index = fname == "index.html"
        html_ = page(path, title, desc, body, cur, noindex, extra=REVEAL if is_index else (COPY_JS if fname == "support.html" else ""))
        html_ = add_tag(fill(html_))
        open(os.path.join(OUT, fname), "w").write(html_)
    A = os.path.join(OUT, "assets")
    os.makedirs(A)
    open(os.path.join(A, "styles.css"), "w").write(dark_css())
    for f in ("store.css",):
        copy(os.path.join(TB, "assets", f), os.path.join(A, f))
    copy(os.path.join(ROOT, "backer", "backer.css"), os.path.join(A, "backer.css"))
    copy(os.path.join(HERE, "site.css"), os.path.join(A, "site.css"))
    for f in os.listdir(os.path.join(TB, "assets", "fonts")):
        copy(os.path.join(TB, "assets", "fonts", f), os.path.join(A, "fonts", f))
    copy(os.path.join(TB, "assets", "icons", "backer.svg"), os.path.join(A, "icons", "backer.svg"))
    for n in MOTION_SHOTS:
        copy(os.path.join(TB, "assets", "motion", n + ".webp"), os.path.join(A, "motion", n + ".webp"))
    static = os.path.join(HERE, "static")
    for dirpath, _, files in os.walk(static):
        for f in files:
            rel = os.path.relpath(os.path.join(dirpath, f), static)
            copy(os.path.join(dirpath, f), os.path.join(OUT, rel))
    copy(os.path.join(TB, "assets", "icons", "backer.svg"), os.path.join(OUT, "favicon.svg"))

    urls = [p for p, _, _, _, _, _, noindex in PAGES if not noindex]
    open(os.path.join(OUT, "sitemap.xml"), "w").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{DOMAIN}{u}</loc></url>\n" for u in urls) + "</urlset>\n")
    open(os.path.join(OUT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\n\nSitemap: {DOMAIN}/sitemap.xml\n")
    left = [f for f in os.listdir(OUT) if f.endswith(".html") and "{{" in open(os.path.join(OUT, f)).read()]
    if left:
        raise SystemExit(f"unfilled placeholders in {left}")
    print(f"backer.live built into {os.path.relpath(OUT, ROOT)}/ ({len(PAGES)} pages, {len(MOTION_SHOTS) } screenshots)")


if __name__ == "__main__":
    main()

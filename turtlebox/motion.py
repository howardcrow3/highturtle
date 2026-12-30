"""Motion design for the Turtlebox home page and the Backer, CeeVee, Golden and TimeBox pages. Not published (the deploy skips *.py).

Each page opens with pinned scroll scenes: a hero with the app's name as a giant word, one chapter per group of
benefits (each paired with a screenshot or, on CeeVee and Golden, an animated moment from moments.py), a collage of
the app, and a finale with the buy buttons. The page's full content (buying, downloads, every feature, prices and
requirements, legal links) follows below the scenes, unchanged.

  scenes(slug, cta, finale_buttons, badge_href)   the HTML for one page's scenes, wrapped in <div class="mo">
  HEAD                                             the stylesheet link, for <head>
  SCRIPT                                           the scroll script, for the end of <body>

Styles are in assets/motion.css and the scroll script in assets/motion.js. Screenshots are in assets/motion/, cut from
the full app screenshots in assets/screens/ (sample data with made-up names).
"""
import hashlib, html, os
from brandmarks import CLAUDE, OPENAI
from moments import MOMENTS

MV = "mo3"  # cache tag for motion.css and motion.js
HEAD = f'<link rel="stylesheet" href="/assets/motion.css?v={MV}">'
SCRIPT = f'<script src="/assets/motion.js?v={MV}" defer></script>'

e = lambda s: html.escape(s, quote=True)

# width, height of each file in assets/motion/, so the browser reserves space before it loads
SIZES = {'assistants': (1600, 370), 'by-folder': (1600, 249), 'ceevee-ask-change': (937, 200), 'ceevee-hero': (2708, 760), 'ceevee-board': (2636, 760), 'ceevee-chat-answer': (660, 630),
         'ceevee-chat-box': (904, 127), 'ceevee-doc-editor': (1326, 1160), 'ceevee-inbox-list': (427, 720), 'ceevee-inbox-msg': (1226, 1500), 'ceevee-job-detail': (375, 432),
         'ceevee-jobs-list': (2636, 504), 'ceevee-jobtypes': (2636, 790), 'ceevee-meeting': (954, 204), 'ceevee-people': (375, 155), 'ceevee-reach-out': (1520, 530),
         'ceevee-tailor': (1520, 660), 'ceevee-this-week': (1520, 440), 'ceevee-waiting': (2636, 370), 'deleted-banner': (1600, 198), 'folders-leftout': (1600, 530),
         'full-ceevee': (1600, 1000), 'full-golden-plan': (1600, 1000), 'full-golden': (1600, 1000), 'full-jobs': (1600, 1000), 'golden-goals': (1100, 866), 'golden-milestones': (1100, 358),
         'golden-overview-cards': (1100, 208), 'golden-plan-fan': (1100, 730), 'golden-plan-hist': (1100, 385), 'golden-quarterly': (1100, 438), 'golden-retire-age': (1100, 474),
         'golden-roth': (1100, 792), 'golden-safe-spend': (1100, 404), 'golden-sankey': (1100, 855), 'golden-schedule-c': (1100, 543), 'golden-ss': (1100, 972),
         'golden-transactions': (1100, 393), 'golden-whatif-ask': (1100, 76), 'golden-whatif-result': (1100, 445), 'integrity': (1600, 358), 'job-actions': (1600, 74),
         'jobs-table': (1600, 342), 'last-backup': (1600, 182), 'nas-dialog': (1192, 820), 'needs-attention': (1600, 336), 'run-stats': (1600, 487),
         'nas-down': (1600, 539), 'skipped-why': (1600, 651), 'failed-nights': (1600, 705),
         'health-problems': (1600, 479), 'health-ok': (1600, 514), 'stalled': (1600, 410), 'icloud': (1600, 267),
         'full-timebox': (1600, 1000), 'timebox-hero': (2528, 840), 'timebox-list': (1208, 1188), 'timebox-mail': (1280, 1188), 'timebox-draft': (1224, 520), 'timebox-claude': (1280, 1140), 'timebox-steps': (1280, 870), 'timebox-ai': (990, 1160), 'timebox-gmail': (990, 542), 'timebox-remind': (990, 374)}


def ar(name):
    w, h = SIZES[name]
    return w / h


def url(name):
    """URL of a cut screenshot with a short hash of its contents, so a replaced image is fetched again instead of served
    from a browser or CDN cache."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "motion", name + ".webp")
    try:
        return f"/assets/motion/{name}.webp?v={hashlib.sha256(open(path, 'rb').read()).hexdigest()[:8]}"
    except OSError:
        return f"/assets/motion/{name}.webp"


def img(name, alt, lazy=True):
    w, h = SIZES[name]
    return f'<img src="{url(name)}" width="{w}" height="{h}" alt="{e(alt)}"{" loading=lazy decoding=async" if lazy else ""}>'


# ---------- icons: a tile, a static part, a moving glyph (#g-<app>) and the gold dot ----------
GLYPHS = {
    "backer": '<path d="M295.9 433.3A230 230 0 0 1 711.2 397" fill="none" stroke="currentColor" stroke-width="64" stroke-linecap="round"/>'
              '<polygon points="746.2,457.6 764.9,366 657.5,428" fill="currentColor" stroke="currentColor" stroke-width="14" stroke-linejoin="round"/>'
              '<path d="M728.1 590.7A230 230 0 0 1 312.8 627" fill="none" stroke="currentColor" stroke-width="64" stroke-linecap="round"/>'
              '<polygon points="277.8,566.4 259.1,658 366.5,596" fill="currentColor" stroke="currentColor" stroke-width="14" stroke-linejoin="round"/>',
    "ceevee": '<path d="M712.2 385.8A220 220 0 1 0 712.2 638.2" fill="none" stroke="currentColor" stroke-width="64" stroke-linecap="round"/>',
    "golden": '<path d="M312 560A200 200 0 0 1 712 560" fill="none" stroke="currentColor" stroke-width="64" stroke-linecap="round"/>'
              '<circle cx="512" cy="516" r="46" style="fill:var(--sun,#F0E8D8)"/>',
    # the hourglass turns over as the page scrolls, with its gold dot inside
    "timebox": '<path d="M312 272H712M312 752H712M362 372A150 140 0 0 0 662 372M362 652A150 140 0 0 1 662 652" fill="none" stroke="currentColor" stroke-width="64" stroke-linecap="round" stroke-linejoin="round"/>'
               '<circle cx="512" cy="382" r="46" fill="#D4A853"/>',
}
TILE = {"backer": ('#F0E8D8', ' stroke="#D9D2C5" stroke-width="6"'), "ceevee": ("#1C1C1C", ""), "golden": ("#D4A853", ""), "timebox": ("#F0E8D8", ' stroke="#D9D2C5" stroke-width="6"')}
STATIC = {"golden": '<path d="M252 660H772" fill="none" stroke="#1C1C1C" stroke-width="64" stroke-linecap="round"/>'}
DOT = {"backer": (512, 512), "ceevee": (532, 512)}  # golden's dot is the sun, inside the moving glyph
SPRITES = ('<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>'
           + "".join(f'<g id="g-{a}">{g}</g>' for a, g in GLYPHS.items()) + '</defs></svg>')


def icon(app, cls=""):
    fill, stroke = TILE[app]
    dot = f'<circle class="dot" cx="{DOT[app][0]}" cy="{DOT[app][1]}" r="46" fill="#D4A853"/>' if app in DOT else ""
    return (f'<svg class="bk-icon {cls} ic-{app}" viewBox="100 100 824 824" aria-hidden="true"><rect x="103" y="103" width="818" height="818" rx="182" fill="{fill}"{stroke}/>'
            f'{STATIC.get(app, "")}<g class="arrows"><use href="#g-{app}"/></g>{dot}</svg>')


def mini(app):
    static = STATIC.get(app, "").replace("#1C1C1C", "currentColor")
    dot = f'<circle cx="{DOT[app][0]}" cy="{DOT[app][1]}" r="46" fill="#D4A853"/>' if app in DOT else ""
    return f'<svg class="mini mini-{app}" viewBox="180 180 664 664" aria-hidden="true">{static}<g><use href="#g-{app}"/></g>{dot}</svg>'


def button(label, href, primary=False, attrs=""):
    arr = ' <span class="arr" aria-hidden="true">→</span>' if primary else ""
    return f'<a class="btn{"" if primary else " btn-quiet"}" href="{e(href)}"{attrs}>{e(label)}{arr}</a>'


def chapter(i, ch, app):
    flip = " flip" if i % 2 else ""
    bens = []
    for j, (h3, p) in enumerate(ch["benefits"]):
        at = [0, .3, .5][j] if j < 3 else .6
        hid = f' id="c{i+1}"' if j == 0 else ""
        bens.append(f'        <div class="benefit" data-at="{at}"><h3{hid}>{e(h3)}</h3><p>{e(p)}</p></div>')
    if ch.get("price"):
        bens.append(f'        <div class="benefit" data-at=".45"><p class="price-tag">{e(ch["price"][0])} <span>{e(ch["price"][1])}</span></p>'
                    f'<a class="app-link" href="{ch["link"][1]}">{e(ch["link"][0])} <span class="arr" aria-hidden="true">→</span></a>'
                    + (f'<a class="app-link app-try" href="{ch["try"]}">Try free for 14 days</a>' if ch.get("try") else "") + '</div>')
    a_name, a_alt = ch["a"]
    if ch.get("moment"):
        stage = (f'      <div class="stage">\n        <div class="card a moment m-{ch["moment"]}" role="img" aria-label="{e(a_alt)}">{MOMENTS[ch["moment"]]}</div>\n'
                 f'        <div class="proof">{img(a_name, "")}</div>\n      </div>')
    else:
        narrow = " narrow" if ar(a_name) < 1.45 else ""
        full = " full" if a_name.startswith("full-") else ""
        b = ""
        if ch.get("b"):
            bar = ar(ch["b"][0])
            bw = "34%" if bar < 0.8 else "46%" if bar < 1.3 else "60%" if bar < 2.2 else "72%"
            if narrow:
                bw = {"34%": "52%", "46%": "70%"}.get(bw, "110%")
            b = f'\n        <div class="card b" style="width:{bw}">{img(ch["b"][0], ch["b"][1])}</div>'
        stage = f'      <div class="stage{narrow}">\n        <div class="card a{full}">{img(a_name, a_alt)}</div>{b}\n      </div>'
    return f'''
  <section class="chapter{flip}" data-scene="ch" aria-labelledby="c{i+1}">
    <div class="stick">
      <div class="copy">
        <p class="eyebrow">{mini(ch.get("icon", app))}<b>{i+1:02d}</b> {e(ch["eyebrow"])}</p>
{chr(10).join(bens)}
      </div>
{stage}
      <p class="word" aria-hidden="true">{e(ch["word"])}</p>
    </div>
  </section>'''


def works_with(P):
    """The bottom-right note on the first screen: the Claude and OpenAI marks and a line on working with agents."""
    if not P.get("works_with"):
        return ""
    return f'''
      <aside class="works-with" aria-label="Works with AI agents">
        <div class="ww-marks">{CLAUDE}{OPENAI}</div>
        <p>{e(P["works_with"])}</p>
      </aside>'''


def scenes(slug, cta, finale_buttons, badge_href):
    """cta and finale_buttons are lists of (label, href, extra attributes); the first one is the main action."""
    P = PAGES[slug]
    app = P.get("app", slug)
    word = P["word"]
    spans = "".join(f"<span>{c}</span>" for c in word)
    if slug == "home":
        lock = '<svg class="hero-mark" viewBox="0 0 426 225" aria-hidden="true"><use href="#mark"/></svg>'
        band = '<div class="trio">' + "".join(icon(a) for a in ("backer", "ceevee", "golden", "timebox")) + "</div>"
        fin_icon = band
        badge_icon = '<svg class="bk-icon" viewBox="-60 -150 546 525" aria-hidden="true" style="color:var(--ink)"><use href="#mark"/></svg>'
    else:
        lock = icon(app, "hero-icon")
        f = P["float"]
        band = f'<div class="float f2" style="--ar:{ar(f[0]):.3f}"><div class="card">{img(f[0], f[1], lazy=False)}</div></div>'
        fin_icon = icon(app, "icon fin-icon")
        badge_icon = icon(app)
    cta_html = "".join(button(t, h, k == 0, x) for k, (t, h, x) in enumerate(cta))
    fin_html = "".join(button(t, h, k == 0, x) for k, (t, h, x) in enumerate(finale_buttons))
    chapters = "".join(chapter(i, c, app) for i, c in enumerate(P["chapters"]))
    C = P["collage"]
    tiles = "".join(f'\n      <div class="tile t{n} card">{img(c, "")}</div>' for n, c in zip((1, 3, 4, 5), C["corners"]))
    pitch = f'<p class="mo-pitch">{e(P["pitch"])}</p>' if P.get("pitch") else ""
    style = f'--hw:{P.get("hw", "23vw")};--hwm:{P.get("hwm", "21vw")};--fw:{P.get("fw", "26vw")}'
    return f'''{SPRITES}
<div class="mo app-{app}" style="{style}">
  <section class="hero" data-scene="hero" aria-labelledby="mo-h1">
    <div class="stick">
      <h1 class="word" id="mo-h1" aria-label="{e(P["name"])}">{lock}{spans}</h1>
      <div class="hero-band">
      {band}
      </div>
      <div class="intro">
        <p class="mo-price">{P["hero_price"]}<span class="mo-trial">{e(P.get("trial_note", "Free for 14 days"))}</span></p>
        <div>{pitch}<p>{e(P["intro"])}</p></div>
        <div class="cta">{cta_html}</div>
      </div>{works_with(P)}
    </div>
  </section>
{chapters}

  <section class="collage" data-scene="collage" aria-label="{e(C["head"])}">
    <div class="stick">
      <p class="head">{e(C["head"])}</p>{tiles}
      <div class="tile t2 card">{img(C["center"][0], C["center"][1])}</div>
      <p class="line">{C["line"]}</p>
    </div>
  </section>

  <section class="finale" data-scene="finale" aria-labelledby="mo-fin">
    <div class="stick">
      {fin_icon}
      <h2 class="word" id="mo-fin" aria-label="{e(P["name"])}">{e(word)}</h2>
      <div class="fin-buy">
        <p>{e(P["finale"])}</p>
        <div class="row">{fin_html}</div>
      </div>
    </div>
  </section>
  <a class="badge" id="mo-badge" href="{badge_href}" aria-label="Jump to buying">{badge_icon}<span class="lbl"><b id="mo-badge-n">01</b> / {len(P["chapters"]):02d} · <span id="mo-badge-t">{e(P["chapters"][0]["eyebrow"])}</span></span></a>
</div>
'''


MOMENT_ORDER = {"golden": ["g-books", "g-counted", None, "g-last", "g-retire", "g-whatif", "g-ss", "g-tax", "g-flow", "g-biz"],
                "ceevee": ["c-fit", "c-search", "c-tailor", "c-words", "c-approve", "c-replies", "c-network", "c-local"]}

PAGES = {
    "backer": {
        "name": "Backer", "word": "backer",
        "float": ("nas-down", "A run that failed: Backup didn't run, your NAS wasn't reachable."),
        "hero_price": "<sup>$</sup>4.99",
        "works_with": "Backer works with Claude, OpenAI and any of your agents.",
        "intro": "Backups fail quietly. The NAS falls asleep, macOS blocks a folder, a video is too big, and you find out the day you need the file. Backer shows you after every run exactly what it copied, what it skipped and why, and alerts you when a backup fails. Your photos and videos go to a NAS you own as plain files, each one checked as it's copied and again every week. No cloud, no subscription.",
        "chapters": [
            {"eyebrow": "It speaks up", "word": "heads up",
             "benefits": [("When a backup fails, you hear about it", "The NAS is asleep, unplugged or off the network? Backer tries 3 more times over 15 minutes, then sends a notification that says why. A failed night never passes for a good one."),
                          ("Stuck halfway? Stopped and reported", "If a backup makes no progress for 15 minutes, Backer stops it, tells you which file it was on, and tries again at the next scheduled time."),
                          ("Never quietly falls behind", "New jobs alert you after 3 days without a successful backup. Every failed night stays in the last 15 runs, in red.")],
             "a": ("nas-down", "Backup didn't run: your NAS wasn't reachable. Can't reach your NAS, with a Test NAS button."),
             "b": ("stalled", "Backup stalled, so Backer stopped it: no progress for 15 minutes while copying one video.")},
            {"eyebrow": "Nothing skipped in silence", "word": "and why",
             "benefits": [("Every skipped file, and why", "After each run Backer lists every file and folder it couldn't copy, grouped by cause: a folder macOS won't open, a video over the size limit, a file it can't read. Each one comes with the fix."),
                          ("Your full-size photos, not just the previews", "With iCloud Photos set to Optimize Mac Storage, the Mac keeps smaller copies and the originals stay in iCloud. Backer counts the originals that aren't on your Mac, warns you, and names the setting that fixes it.")],
             "a": ("skipped-why", "Needs attention: a folder macOS won't open, 19 files larger than the size limit, 3 files with permission denied."),
             "b": ("icloud", "Needs attention: 21,406 originals are only in iCloud and weren't backed up, with how to fix it.")},
            {"eyebrow": "Every copy checked twice", "word": "checked",
             "benefits": [("Checked as it copies", "Each file is written to a temporary name, checked against your original, and only then given its real name. A half-copied file never counts as backed up."),
                          ("Checked again every week", "Every week, by default, Backer reads every copy back from your NAS and compares it with the checksum it saved. If a disk starts to rot, you hear about it.")],
             "a": ("health-problems", "Backup health: 3 copies on your NAS have a problem, found in Video projects."),
             "b": ("integrity", "Backup integrity: all intact, 148,196 files read back and matched.")},
            {"eyebrow": "Restores that work", "word": "tested",
             "benefits": [("A restore test every month", "Every month Backer restores a random sample of up to 50 files into a temporary folder and checks each one, so you know a restore works before you need it."),
                          ("A weekly report", "Every Sunday, one line: whether every job is protected, how many files are backed up, when they were last checked, and anything skipped.")],
             "a": ("health-ok", "Weekly report: all 3 jobs protected. Backup health: all 3 backups intact, restore test passed.")},
            {"eyebrow": "Nothing lost", "word": "still there",
             "benefits": [("Never deletes without asking", "When you delete something on your computer, it stays on the NAS and appears under Deleted files. Nothing is removed until you pick it and confirm.")],
             "a": ("deleted-banner", "Notice: 3 files were deleted from your Mac. They are still on the NAS. Review.")},
            {"eyebrow": "What it copies", "word": "only new",
             "benefits": [("Built for big libraries", "Handles 100,000+ files and copies only what is new or changed, so later runs are quick."),
                          ("Only what you want", "Leave out files with patterns such as *.tmp or node_modules/, and skip files over a size limit. System junk such as .DS_Store is left out for you.")],
             "a": ("run-stats", "Run summary: 412 copied, 147,781 unchanged, 16 excluded."),
             "b": ("folders-leftout", "A job's folders and its left-out patterns, *.tmp and .cache/.")},
            {"eyebrow": "When it runs", "word": "on time",
             "benefits": [("On your schedule", "Every few minutes or hours, daily, on the weekdays you pick, or monthly. If your computer was asleep, Backer catches up when it wakes."),
                          ("Or as you work", "Backer can watch your folders and back up a couple of minutes after changes stop, with a full check once a day in case anything was missed.")],
             "a": ("jobs-table", "Backer's jobs: daily, when files change, every 30 minutes, monthly and weekly.")},
            {"eyebrow": "Where it goes", "word": "your nas",
             "benefits": [("To any shared folder or online", "Connects straight to a Synology or any other NAS over SMB, SFTP or NFS, or uses a share you've already mounted.")],
             "a": ("nas-dialog", "The NAS step of the new-job wizard, with SMB, SFTP and NFS choices.")},
            {"eyebrow": "Getting files back", "word": "restore",
             "benefits": [("Browse and restore", "Find files in your backup and copy them back to where they came from or to another folder. Restore keeps working after the trial ends.")],
             "a": ("job-actions", "Job actions: Test NAS, Verify backup, Browse and restore, Run now.")},
            {"eyebrow": "Optional", "word": "your call",
             "benefits": [("AI assistants, only if you allow them", "Let an assistant such as Claude check on jobs or set one up for you. Nothing connects until you approve it, and it can never delete files from the NAS.")],
             "a": ("assistants", "AI assistants: Claude approved, Notes Helper waiting for approval.")},
        ],
        "collage": {"head": "Quiet when it works. Loud when it doesn't.", "center": ("full-jobs", "The whole Backer window: the Jobs screen with the weekly report, Backup health showing all 5 backups intact, and five backup jobs."),
                    "corners": ["skipped-why", "health-ok", "failed-nights", "nas-down"],
                    "line": "Lives in the menu bar or system tray · <b>Free for 14 days, then $4.99 once</b> · Two computers, Mac or Windows"},
        "finale": "One-time purchase. One license key covers every 1.x version on two computers. Try every feature free for 14 days.",
    },
    "ceevee": {
        "name": "CeeVee", "word": "ceevee",
        "float": ("ceevee-hero", "CeeVee's Home with a chat saying it applied to three strong matches overnight, above counts of new jobs, applications going and items waiting for you."),
        "hero_price": "<sup>$</sup>19.99",
        "intro": "CeeVee runs your whole job search from your own computer, and it applies for you. It finds and scores jobs, writes a tailored resume and cover letter for each, fills in the application and sends it, and tracks replies in your email. You choose how automatic it is. Its AI runs on your computer, so there's no AI account to set up.",
        "chapters": [
            {"eyebrow": "Finding jobs", "word": "strong fit",
             "benefits": [("Explained matches", "CeeVee scores every job as Strong, Possible or Skip and says why in one sentence. A job that breaks a hard rule is always Skip."),
                          ("Quick to scan", "A compact list with a detail panel, filters by job type and keyboard shortcuts. Dismiss several jobs at once.")],
             "a": ("ceevee-jobs-list", "New jobs, each with a Strong, Possible or Skip fit and a one-line reason.")},
            {"eyebrow": "Saved searches", "word": "your search",
             "benefits": [("Job types", "Each job type is a saved search with titles, keywords and places. Switch them on and off, and add rules such as remote only or a lowest yearly pay."),
                          ("Searches while you're away", "CeeVee searches the job boards of the companies you follow and tells you from the menu bar or system tray when something new turns up.")],
             "a": ("ceevee-jobtypes", "Saved job types switching on, with a notice of three new jobs at companies you follow.")},
            {"eyebrow": "Applying", "word": "tailored",
             "benefits": [("A tailored resume for each job", "CeeVee shows where you match and where you don't, and drafts a resume and cover letter. Every change is highlighted."),
                          ("It never invents experience", "Anything it couldn't find in your profile or the posting is flagged. Skills you don't have are asked about, never added for you.")],
             "a": ("ceevee-tailor", "A tailored resume with removed lines struck through and new lines highlighted.")},
            {"eyebrow": "Your documents", "word": "your words",
             "benefits": [("Edit in plain words", "Change a document yourself, or ask for a change such as “make the opening shorter”. Every version is kept, with undo and redo."),
                          ("Ready to send", "Save any resume or cover letter as a PDF when it's ready.")],
             "a": ("ceevee-doc-editor", "A cover letter being rewritten after asking for a change, with Undo and Save as PDF.")},
            {"eyebrow": "Applying for you", "word": "applied",
             "benefits": [("It applies for you", "When a strong match turns up, CeeVee fills in the application from your profile, attaches the tailored resume and cover letter, and submits it in its own browser window. By default it asks before it submits. Turn on the switch in Settings, Job search, and it fills in and submits by itself."),
                          ("More good applications, sooner", "Applying early to every strong match is how you get seen. A good job never sits in a list waiting for you to find the time, and each application is as careful as the one before it."),
                          ("It stops when it should", "If an answer is missing, a job site asks you to sign in or a CAPTCHA appears, CeeVee stops and tells you. Every application is recorded, with the answers it used and the files it attached.")],
             "a": ("ceevee-board", "The Applications board, with each job moving from Draft to Applied, Interview and Offer.")},
            {"eyebrow": "Following up", "word": "replies",
             "benefits": [("Replies matched to applications", "Connect Gmail, Outlook, Yahoo, iCloud or any mailbox. CeeVee links each reply to its application and drafts an answer for you to edit."),
                          ("Interviews", "Invitations show the time and an Add to calendar button. Practise with five likely questions and coaching on your answers.")],
             "a": ("ceevee-inbox-msg", "An interview invitation moving its application to Interview, with a reply being drafted.")},
            {"eyebrow": "Your network", "word": "who you know",
             "benefits": [("People you know at each company", "Import LinkedIn connections or contacts. Jobs show who you know there, and CeeVee writes a short message to start from."),
                          ("Keep in touch", "Reminders to get back in touch, a weekly goal and people who just changed jobs to congratulate."),
                          ("Meetings", "Plan a meeting, read a short prep note and add it to any calendar.")],
             "a": ("ceevee-reach-out", "The people you know at a company, with a short message being written.")},
            {"eyebrow": "Your AI", "word": "on device",
             "benefits": [("The AI runs on your computer", "A one-time model download of about 2.5 GB. There's no AI account or key, and your resume never leaves your computer."),
                          ("Optional Turtle AI", "An optional add-on for stronger resumes and cover letters in seconds. You see what's sent before it is."),
                          ("Yours to keep", "Your data is one folder on your computer. Save applications as a spreadsheet and documents as PDFs, any time.")],
             "a": ("ceevee-chat-answer", "CeeVee's chat answering which jobs match best, running on this computer.")},
        ],
        "collage": {"head": "Your whole job search in one place", "center": ("full-ceevee", "The whole CeeVee window: the Jobs screen with fits and a resume check."),
                    "corners": ["ceevee-tailor", "ceevee-waiting", "ceevee-this-week", "ceevee-chat-answer"],
                    "line": "Mac or Windows 11 · <b>Free for 14 days, then $19.99 once</b> · Two computers"},
        "finale": "One-time purchase for two computers. Try every feature free for 14 days. The AI runs on your computer, with an optional Turtle AI add-on for stronger drafts.",
    },
    "golden": {
        "name": "Golden", "word": "golden",
        "float": ("golden-plan-fan", "A 94% chance the money lasts to 95, with a fan chart of outcomes."),
        "hero_price": "<sup>$</sup>39.99",
        "pitch": "Budget for your dream retirement.",
        "intro": "Your spending, investments and retirement plan in one place, private on your computer.",
        "chapters": [
            {"eyebrow": "Your books", "word": "your books",
             "benefits": [("Statements in, books out", "Import CSV, OFX or PDF statements, a whole folder at once, or from a folder Golden watches. Each import is checked against the statement's closing balance."),
                          ("What stands out", "Plain-language notes on last month: what went up, what went down, and anything unusual.")],
             "a": ("golden-overview-cards", "Net worth, this month's cash in and out, spending so far and the chance your plan works.")},
            {"eyebrow": "Every line", "word": "counted once",
             "benefits": [("Counted once, never twice", "Overlapping statements, transfers between your accounts, card payments and refunds are never counted as spending or income."),
                          ("Categories that learn", "Fix a category once and Golden remembers that merchant.")],
             "a": ("golden-transactions", "Lines from the joint account and the Visa card, each with a clean merchant name and a category.")},
            {"eyebrow": "Goals", "word": "save up",
             "benefits": [("Save up, pay down", "Set goals for an emergency fund, a trip or a car, or to pay off a card or a loan, with a target and a date."),
                          ("Ahead or behind", "Each goal shows whether it's ahead, on track or at risk, how much to set aside each month and when you'll get there.")],
             "a": ("golden-goals", "Golden's Goals screen: $24,460 saved toward four example goals, each marked ahead, at risk, no date or reached.")},
            {"eyebrow": "Your retirement", "word": "will it last",
             "benefits": [("The chance it lasts", "Thousands of market paths drawn from historical returns, with a fan chart of good and rough outcomes."),
                          ("Backtested", "Replay the plan against every real market since 1928.")],
             "a": ("golden-plan-fan", "A 94% chance the money lasts to 95, with a fan chart.")},
            {"eyebrow": "When you can stop", "word": "retire at 60",
             "benefits": [("When you could retire", "The earliest age that meets the success target you choose, for each of you."),
                          ("Safe spending", "The most you can spend each year at the comfort level you pick.")],
             "a": ("golden-retire-age", "You could retire at 60, with the chance of success at each age.")},
            {"eyebrow": "Big decisions", "word": "what if",
             "benefits": [("Ask “what if”", "Type “what if we both retire at 62” and see the plan with and without the change."),
                          ("Save and compare", "Keep the scenarios you like and compare up to three side by side.")],
             "a": ("golden-whatif-result", "The plan moving from 94% to 82% if Sam retires at 57.")},
            {"eyebrow": "Social Security", "word": "claim at 69",
             "benefits": [("When to claim", "Outcomes for each claiming age from 62 to 70, and the age where waiting pays off.")],
             "a": ("golden-ss", "Social Security claiming ages 62 to 70 compared.")},
            {"eyebrow": "Taxes", "word": "less tax",
             "benefits": [("Roth conversions", "Compare fixed or bracket-filling conversions side by side, including ones sized to stay under the first Medicare surcharge."),
                          ("Every state, and the federal details", "Federal, state and local income tax, the alternative minimum tax, the SALT cap and required withdrawals.")],
             "a": ("golden-roth", "Roth conversion strategies compared by what's left for heirs.")},
            {"eyebrow": "The year ahead", "word": "milestones",
             "benefits": [("Where the money goes", "A flow chart of money in and out for each year of the plan, with a slider for the year."),
                          ("Milestones", "Savings passing $1 million, Coast FI, financial independence, Medicare and Social Security, in order.")],
             "a": ("golden-sankey", "Where the money goes: wages in, living costs, taxes and savings out.")},
            {"eyebrow": "Personal and business", "word": "business",
             "benefits": [("One set of books, two sides", "Mark a business account or a single line and switch every view between Personal, Business and All."),
                          ("Schedule C and quarterly tax", "Business income and expenses by Schedule C line, and the next 1040-ES payment with what you've already paid.")],
             "a": ("golden-quarterly", "The next quarterly estimated tax payment and a Schedule C summary.")},
        ],
        "collage": {"head": "Your household and your plan in one place", "center": ("full-golden", "The whole Golden window: the Overview with net worth, this month's cash, spending and the plan."),
                    "corners": ["golden-plan-fan", "golden-ss", "golden-roth", "golden-transactions"],
                    "line": "Encrypted on your computer · <b>Free for 14 days, then $39.99 once</b> · Mac or Windows"},
        "finale": "Golden Basic is a one-time purchase. Your statements and plan stay on your computer. Try every feature free for 14 days.",
    },
    "timebox": {
        "name": "TimeBox", "word": "timebox",
        "hw": "19vw", "hwm": "17vw", "fw": "22vw",
        "float": ("timebox-hero", "The TimeBox window: a list of tasks sorted by what to do first, beside an email that needs a reply."),
        "hero_price": "Free for 14 days",
        "trial_note": "For Mac and Windows",
        "intro": "Your to-dos are in one app, your email is in another and your AI is waiting for an answer in a third. TimeBox puts everything that needs you in one list, on your own computer, and lets you deal with each thing right there.",
        "chapters": [
            {"eyebrow": "One list", "word": "for you",
             "benefits": [("Know what to do first", "Your own tasks, starred emails and questions from Claude, together and sorted: Do first, This week and When you have time."),
                          ("Nothing to connect", "TimeBox is a complete to-do list by itself. Add Gmail or Claude only if you want them.")],
             "a": ("timebox-list", "The For you list with tasks under Do first, This week and When you have time.")},
            {"eyebrow": "Email", "word": "starred",
             "benefits": [("Star an email and it is a task", "The whole conversation comes with it, and one line on top says what needs you."),
                          ("Reply right there", "Write the reply yourself, or have the AI on your computer draft it. You see who it goes to before it sends, and then the task is done.")],
             "a": ("timebox-mail", "An email from Priya Raman about a kitchen walkthrough, what needs you, and a reply ready to send.")},
            {"eyebrow": "Claude", "word": "answered",
             "benefits": [("Claude asks, you answer", "When Claude is stuck on a question, it lands in your list with answers you can press. Claude picks up your answer the next time it looks."),
                          ("It sees only what it should", "Claude can read your tasks and notes, not the text of your emails. It can't delete anything or send email.")],
             "a": ("timebox-claude", "A question from Claude about a newsletter headline, with three answers to press.")},
            {"eyebrow": "Your own tasks", "word": "step by step",
             "benefits": [("As much detail as the job needs", "Due dates and times, steps, notes, lists, and tasks that repeat. Snooze what can wait."),
                          ("A nudge when it is time", "TimeBox reminds you when a task is due, even with its window closed.")],
             "a": ("timebox-steps", "A task to plan an open studio day, with a due date, four steps and a note."),
             "b": ("timebox-remind", "Settings for reminders and for starting TimeBox at login.")},
            {"eyebrow": "On your computer", "word": "yours",
             "benefits": [("The AI runs here, not in the cloud", "A local model finds things to do in new email and drafts replies. Another writes down what you say. Your email and your voice are not sent anywhere for this."),
                          ("Off until you turn it on", "Mail, the local model, voice and Claude each have their own switch.")],
             "a": ("timebox-ai", "The AI services: On this computer, Voice and Claude, each switched on.")},
        ],
        "collage": {"head": "Everything that needs you, in one list", "center": ("full-timebox", "The whole TimeBox window: the list, an email and a reply being written."),
                    "corners": ["timebox-draft", "timebox-steps", "timebox-gmail", "timebox-remind"],
                    "line": "Kept on your computer · <b>Free for 14 days</b> · Mac and Windows"},
        "finale": "Try every feature free for 14 days, with no account and no card. Your tasks stay on your computer.",
    },
    "home": {
        "name": "Turtlebox", "word": "turtlebox", "app": "backer",
        "hw": "15vw", "hwm": "13.5vw", "fw": "17vw",
        "hero_price": "4 apps",
        "trial_note": "Each free to try for 14 days",
        "intro": "Small, calm apps that run on your own computer: backups to a NAS you own, a job search that stays private, a budget that leads to your retirement and one list for everything that needs you.",
        "chapters": [
            {"eyebrow": "Backer", "icon": "backer", "word": "backer",
             "benefits": [("Backups that tell you when they fail.", "Backer copies your photos and videos to a NAS you own, lists anything it skipped, checks every copy twice and never deletes anything without asking.")],
             "price": ("$4.99", "once · Mac and Windows"), "link": ("See Backer", "/backer/"), "try": "/backer/#download",
             "a": ("full-jobs", "The Backer window with five backup jobs."), "b": ("run-stats", "A Backer run summary.")},
            {"eyebrow": "CeeVee", "icon": "ceevee", "word": "ceevee",
             "benefits": [("Run your whole job search from your own computer.", "CeeVee finds and scores jobs, drafts a tailored resume and cover letter for each, applies for you, as automatically as you choose, and tracks replies. Its AI runs on your computer.")],
             "price": ("$19.99", "once · 2 computers"), "link": ("See CeeVee", "/ceevee/"), "try": "/ceevee/#try",
             "a": ("full-ceevee", "The CeeVee window with jobs and their fit."), "b": ("ceevee-tailor", "A tailored resume in CeeVee.")},
            {"eyebrow": "Golden", "icon": "golden", "word": "golden",
             "benefits": [("Budget for your dream retirement.", "Your spending, investments and retirement plan in one place, private on your computer.")],
             "price": ("$39.99", "once · Mac and Windows"), "link": ("See Golden", "/golden/"), "try": "/golden/#try",
             "a": ("full-golden-plan", "Golden's retirement plan with a 94% chance of success."), "b": ("golden-overview-cards", "Golden's monthly overview.")},
            {"eyebrow": "TimeBox", "icon": "timebox", "word": "timebox",
             "benefits": [("Everything that needs you, in one list.", "Your own tasks, the emails you star and the questions Claude has for you, sorted by what to do first and kept on your computer.")],
             "price": ("Free for 14 days", "Mac and Windows"), "link": ("See TimeBox", "/timebox/"), "try": "/timebox/#try",
             "a": ("full-timebox", "The TimeBox window with a list of tasks and an email being answered."), "b": ("timebox-draft", "A reply in TimeBox, ready to send.")},
        ],
        "collage": {"head": "Four apps, one way of working", "center": ("full-golden", "The Golden window."),
                    "corners": ["full-jobs", "full-ceevee", "golden-plan-fan", "full-timebox"],
                    "line": "Runs on your computer · <b>Free for 14 days, then one-time purchases</b> · No subscription needed"},
        "finale": "Try Backer, CeeVee or Golden free for 14 days, with every feature. Then it is a one-time purchase that runs on your computer, and your files stay with you.",
    },
}
for _slug, _order in MOMENT_ORDER.items():
    if _slug == "ceevee":
        continue
    for _c, _k in zip(PAGES[_slug]["chapters"], _order):
        _c["moment"] = _k

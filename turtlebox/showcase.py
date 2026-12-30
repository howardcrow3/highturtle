"""Screenshot galleries and grouped feature lists for the app pages, shared by turtlebox/build.py (CeeVee, Golden)
and backer/build.py (Backer). Not published (the deploy skips *.py).

Screenshots live in turtlebox/assets/screens/. They show sample data with made-up names, never a real person's data."""

import hashlib, html, os


def e(s):
    return html.escape(s, quote=True)


SIZES = {  # width, height of each file, so the browser can reserve space before the image loads
    "backer-health": (1200, 760), "backer-jobs": (1200, 760), "backer-run": (1200, 760), "backer-job": (1200, 760), "backer-nas": (1200, 760),
    "backer-assistants": (1200, 760),
}
for _k in ["ceevee-chat", "ceevee-jobs", "ceevee-tailor", "ceevee-jobtypes", "ceevee-documents", "ceevee-inbox", "ceevee-applications", "ceevee-network", "ceevee-light",
           "golden-overview", "golden-goals", "golden-business", "golden-plan", "golden-whatif", "golden-retirewhen", "golden-ss", "golden-sankey", "golden-roth",
           "golden-transactions", "timebox-mail", "timebox-claude", "timebox-steps", "timebox-light"]:
    SIZES[_k] = (1600, 1000)

SCREENS = {
    "backer": [
        ("backer-health", "Backer's Jobs screen with the weekly report, all 5 jobs protected, and the Backup health panel: all 5 backups intact and the last restore test passed.",
         "Backup health on the Jobs screen: every copy read back and checked, a restore test passed, and a weekly report."),
        ("backer-jobs", "Backer's Jobs screen listing five backup jobs with their status, schedule and next run, and a notice that three deleted files are waiting for review.",
         "Every backup job on one screen: what it copies, when it runs next, and whether it needs you."),
        ("backer-run", "A Backer run summary with counts of copied, unchanged, skipped, excluded and unreadable files, the items that need attention and per-folder numbers.",
         "After each run, a plain summary of what was copied and anything Backer couldn't copy, with the reason."),
        ("backer-job", "A Backer job page with its folders, exclude patterns, a weekly integrity check that found every file intact, and the run history.",
         "Each job shows what it leaves out, how its last integrity check went and how every run went."),
        ("backer-nas", "The NAS step of Backer's new-job wizard, connecting to a NAS over SMB with SFTP and NFS as the other choices.",
         "Connect straight to your NAS over SMB, SFTP or NFS, or use a share you've already mounted."),
        ("backer-assistants", "Backer's AI assistants settings with one approved assistant, one waiting for approval, the setup snippet and the About details.",
         "Optional AI assistant access: nothing connects until you allow it. About has the details support needs."),
    ],
    "ceevee": [
        ("ceevee-jobs", "CeeVee's Jobs list with a Strong, Possible or Skip fit for each job, and a panel with a resume check, two people who work at the company and buttons to write a cover letter or prepare the application.",
         "Each job says Strong, Possible or Skip and why, shows what its posting asks for that your resume lacks, and lists the people you know there."),
        ("ceevee-chat", "CeeVee's Home with a chat panel on the right: a question about which jobs match best and an answer from the local AI naming the three strongest matches.",
         "CeeVee opens to Home, with a chat panel beside every screen. Ask about your jobs and applications and the AI answers from what CeeVee has found."),
        ("ceevee-tailor", "CeeVee's one-screen review of a tailored resume, with removed lines struck through and new lines highlighted.",
         "A tailored resume for each job, with every change highlighted. Anything it could not find in your profile is flagged."),
        ("ceevee-jobtypes", "CeeVee's Job types screen listing four saved searches, each with titles, keywords, places, a lowest pay and an on and off switch.",
         "Job types are saved searches you switch on and off. Add a remote-only rule or a lowest yearly pay."),
        ("ceevee-documents", "A cover letter open in CeeVee's Documents screen, saved as you type, with undo, redo, export to PDF and a chat panel for asking for a change.",
         "Edit a resume or cover letter yourself, or ask for a change in plain words. Every version is kept."),
        ("ceevee-inbox", "CeeVee's Inbox showing an interview invitation linked to its application, with a reply already drafted.",
         "Replies from employers, linked to the right application, with an answer drafted for you."),
        ("ceevee-applications", "CeeVee's Applications board with columns from Draft to Closed, summary tiles and an interview coming up this week.",
         "Every application on a board, with anything that would go out in your name waiting for your approval."),
        ("ceevee-network", "CeeVee's Network screen with people to get back in touch with, a weekly goal, a person who changed jobs and a planned meeting.",
         "Keep in touch with the people who can help: reminders, a weekly goal and a note to prepare for each meeting."),
        ("ceevee-light", "CeeVee's Jobs screen in the light theme.",
         "Shown here in the dark theme, CeeVee also has a light theme. Every screen comes in both."),
    ],
    "timebox": [
        ("timebox-mail", "TimeBox with the For you list on the left and a starred email on the right: what needs you, and a reply ready to send.",
         "A starred email is a task: read the conversation, write the reply and send it without leaving the list."),
        ("timebox-claude", "A task from Claude asking which newsletter headline to use, with three answers to press.",
         "When Claude needs you, its question joins your list. Press an answer or write your own."),
        ("timebox-steps", "A task to plan an open studio day with a due date, two of four steps done and a note.",
         "Your own tasks can have dates, steps, notes, lists and repeats."),
        ("timebox-light", "TimeBox in the light theme.",
         "TimeBox follows your computer's light or dark theme."),
    ],
    "golden": [
        ("golden-overview", "Golden's Overview with net worth, this month's cash in and out, spending so far, the chance the retirement plan works, the week's bills, the budget and goals.",
         "Your household at a glance: what you're worth, what came in and went out this month, what's due, and whether you're on track."),
        ("golden-goals", "Golden's Goals screen with Save up and Pay down, $24,460 saved toward four example goals, and each goal's progress: ahead, at risk, no date or reached.",
         "Save up for what matters and pay down what you owe. Each goal shows whether it's ahead, on track or at risk, and when you'll reach it."),
        ("golden-business", "Golden's business taxes: the next quarterly estimated payment worked out from the year's business lines, the payments already made, and the start of the Schedule C summary.",
         "Run a small business from the same accounts? See its Schedule C and the next quarterly tax payment, with what you've already paid."),
        ("golden-plan", "Golden's retirement plan: a 94% chance the money lasts to 95, a fan chart of outcomes and a histogram of final balances.",
         "The chance your money lasts, with the range of good and rough outcomes."),
        ("golden-whatif", "Golden's What if screen: the plan moves from 94% to 82% if one partner retires at 57, and to 99% if the household spends $90,000 a year.",
         "Ask “what if” in plain words and see the plan before and after the change."),
        ("golden-retirewhen", "Golden's safe spending and earliest retirement age results, with the chance of success at each age.",
         "How much you could spend each year, and the earliest age you could retire."),
        ("golden-ss", "Golden's Social Security table comparing claiming at every age from 62 to 70, with what's left for heirs and the chance the plan works.",
         "Compare Social Security claiming ages, and see when waiting pays off."),
        ("golden-sankey", "Golden's flow chart of where a year's money goes, with money in and out and a plan health check below it.",
         "Where the money goes in each year of the plan, and a health check on the plan as a whole."),
        ("golden-roth", "Golden's Roth conversion table comparing no conversions with filling the 12%, 22% and 24% brackets and staying under the Medicare surcharge.",
         "Compare Roth conversion strategies by tax paid, what's left for heirs and the chance the plan works."),
        ("golden-transactions", "Golden's Transactions list with categories, notes, splits and a Personal or Business side for each line.",
         "Every transaction from your statements, sorted into categories and sides you can fix in one click."),
    ],
}

CAROUSEL_JS = """<script>
(function () {
  document.querySelectorAll('[data-carousel]').forEach(function (root) {
    var track = root.querySelector('.car-track'), slides = track.children, n = slides.length;
    var prev = root.querySelector('[data-car-prev]'), next = root.querySelector('[data-car-next]');
    var dots = root.querySelectorAll('[data-car-dot]'), count = root.querySelector('[data-car-count]');
    root.classList.add('car-js');
    function current() { return Math.round(track.scrollLeft / track.clientWidth); }
    function go(i) { i = Math.max(0, Math.min(n - 1, i)); track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' }); }
    function sync() {
      var i = current();
      prev.disabled = i === 0; next.disabled = i === n - 1;
      dots.forEach(function (d, k) { d.setAttribute('aria-current', k === i ? 'true' : 'false'); });
      if (count) count.textContent = (i + 1) + ' of ' + n;
      for (var k = 0; k < n; k++) slides[k].setAttribute('aria-hidden', k === i ? 'false' : 'true');
    }
    prev.addEventListener('click', function () { go(current() - 1); });
    next.addEventListener('click', function () { go(current() + 1); });
    dots.forEach(function (d, k) { d.addEventListener('click', function () { go(k); }); });
    track.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowRight') { ev.preventDefault(); go(current() + 1); }
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); go(current() - 1); }
    });
    var t; track.addEventListener('scroll', function () { clearTimeout(t); t = setTimeout(sync, 60); });
    window.addEventListener('resize', sync);
    sync();
  });
})();
</script>"""


SCREENS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "screens")


def shot_url(key):
    """URL of a screenshot with a short hash of its contents, so a replaced image is fetched again instead of served
    from a browser or CDN cache (assets are cached for an hour)."""
    path = os.path.join(SCREENS_DIR, key + ".webp")
    try:
        v = hashlib.sha256(open(path, "rb").read()).hexdigest()[:8]
    except OSError:
        return f"/assets/screens/{key}.webp"
    return f"/assets/screens/{key}.webp?v={v}"


def gallery(slug, name, heading_id="screens-h"):
    """A screenshot carousel: one screen at a time with its caption, big arrows on each side, dots and a count. Without JavaScript it
    is a row you can scroll sideways. Each image links to the full-size file."""
    shots = SCREENS[slug]
    slides = []
    for i, (key, alt, cap) in enumerate(shots):
        w, h = SIZES[key]
        lazy = "" if i == 0 else ' loading="lazy"'
        slides.append(
            f'<li class="car-slide"><figure class="shot">'
            f'<a class="shot-link" href="{shot_url(key)}">'
            f'<img src="{shot_url(key)}" width="{w}" height="{h}" alt="{e(alt)}"{lazy} decoding="async"></a>'
            f'<figcaption>{e(cap)}</figcaption></figure></li>')
    dots = "".join(f'<button type="button" class="car-dot" data-car-dot aria-label="Screen {i + 1}: {e(c)}"></button>'
                   for i, (_, _, c) in enumerate(shots))
    chev = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="{d}"/></svg>'
    prev = f'<button type="button" class="car-side car-side-prev" data-car-prev aria-label="Previous screen">{chev.format(d="M15 5l-7 7 7 7")}</button>'
    nxt = f'<button type="button" class="car-side car-side-next" data-car-next aria-label="Next screen">{chev.format(d="M9 5l7 7-7 7")}</button>'
    return f"""  <section class="section shots-section" aria-labelledby="{heading_id}">
    <div class="wrap">
      <div class="car" data-carousel role="region" aria-roledescription="carousel" aria-labelledby="{heading_id}">
        <div class="car-head">
          <h2 id="{heading_id}">See {e(name)}</h2>
          <p class="car-count num" data-car-count aria-live="polite">{len(shots)} screens</p>
        </div>
        <div class="car-stage">
          <ol class="car-track" tabindex="0" aria-label="{e(name)} screenshots">
            {"".join(slides)}
          </ol>
          {prev}{nxt}
        </div>
        <div class="car-foot"><div class="car-dots">{dots}</div><p class="fine">Screens shown with sample data.</p></div>
      </div>
    </div>
  </section>
{CAROUSEL_JS}"""


# CeeVee's browser extension in the Chrome Web Store (Edge and Brave install from it too).
CEEVEE_EXTENSION_URL = "https://chromewebstore.google.com/detail/ceevee/oahlgpbliolhollaehddaiiheipdafon"


def extension_section():
    """The CeeVee browser extension, on turtlebox.studio/ceevee/ and ceevee.jobs. Styles are in assets/store.css, which both load."""
    return f"""  <section class="section ext" id="extension" aria-labelledby="extension-h">
    <div class="wrap ext-grid">
      <div>
        <h2 id="extension-h">CeeVee fills out job applications for you, automagically</h2>
        <p class="lede">Add the free browser extension, open a job application and press one button. CeeVee fills out the form for you and attaches your tailored resume.</p>
        <ul class="ext-list">
          <li><strong>No more retyping.</strong> Your name, contact details, links and saved answers go into the right boxes, straight from your CeeVee profile.</li>
          <li><strong>Works where you apply.</strong> Greenhouse, Lever, Ashby, Workday, Workable, iCIMS and many more. On any other site, press &ldquo;Fill this page&rdquo; in the toolbar.</li>
          <li><strong>You get the final say.</strong> CeeVee points out anything it needs from you. Look it over and press Submit.</li>
          <li><strong>Private.</strong> The extension talks only to the CeeVee app on your computer.</li>
        </ul>
        <a class="btn" href="{CEEVEE_EXTENSION_URL}">Add the free extension</a>
        <p class="fine">In the Chrome Web Store, for Chrome, Edge and Brave. It needs the CeeVee app, which you can try free for 14 days.</p>
      </div>
      <figure class="ext-shot"><img src="{shot_url("ceevee-extension")}" width="1280" height="800" alt="A job application form filled in by the CeeVee extension, with a list showing eight answers filled, one to check and one that needs you." loading="lazy" decoding="async"></figure>
    </div>
  </section>"""


def feature_groups(groups, indent="      "):
    """groups: list of (group title, [(feature title, description), ...]). Text is plain and gets escaped."""
    out = []
    for title, items in groups:
        lis = "".join(f'<li><h4>{e(t)}</h4><p>{e(d)}</p></li>' for t, d in items)
        out.append(f'<div class="fgroup"><h3>{e(title)}</h3><ul>{lis}</ul></div>')
    return f'<div class="fgroups">\n{indent}  ' + f"\n{indent}  ".join(out) + f"\n{indent}</div>"


BACKER_FEATURES = [
    ("Speaks up when something's wrong", [
        ("Tells you when a backup fails", "If the NAS can't be reached, Backer tries 3 more times over 15 minutes, then sends a notification that says why."),
        ("Stops stalled backups", "If a backup makes no progress for 15 minutes, Backer stops it, says which file it was on, notifies you and tries again at the next scheduled time."),
        ("Never quietly falls behind", "New jobs alert you after 3 days without a successful backup. Every failed night stays in the run history."),
        ("A weekly report", "Every Sunday: whether every job is protected, how many files are backed up, when they were last checked, and anything skipped."),
        ("Every skipped file, and why", "Each run lists every file and folder it couldn't copy, grouped by cause, with the fix. Search the file log or export it as a CSV file."),
        ("Full-size photos, not just previews", "If iCloud Photos keeps your originals only in iCloud, Backer counts them, warns you and tells you how to download them so they get backed up."),
    ]),
    ("Keeping copies safe", [
        ("Checked as it copies", "Each file is written to a temporary name, checked against your original, and only then given its real name, so a half-copied file never counts as backed up."),
        ("Plain files", "Your backup is ordinary folders on your NAS, each file with its own checksum, not one archive that a single damaged block can ruin."),
        ("Checked again every week", "Every week by default, or monthly or whenever you ask, Backer reads every copy back from the NAS and compares it with the checksum saved at backup time, to catch damage the NAS didn't report. It only reads, so nothing on the NAS changes."),
        ("A restore test every month", "Backer restores a random sample of up to 50 files into a temporary folder and checks each one, so you know a restore works before you need it."),
        ("Never deletes without asking", "When you delete something on your computer, it stays on the NAS and appears under Deleted files. Nothing is removed until you pick it and confirm."),
        ("The right place every time", "Backer marks the backup folder on the NAS, so it won't write into the wrong place if a share isn't connected."),
    ]),
    ("Backing up", [
        ("To a NAS you own", "Connects straight to a Synology or any other NAS over SMB, SFTP or NFS, or uses a share you've already mounted. No cloud and no account."),
        ("On your schedule", "Every few minutes or hours, daily, on the weekdays you pick, or monthly. If your computer was asleep, Backer catches up when it wakes."),
        ("Or as you work", "Backer can watch your folders and back up a couple of minutes after changes stop, with a full check once a day in case anything was missed."),
        ("Big libraries", "Handles 100,000+ files and copies only what is new or changed, so later runs are quick."),
        ("Only what you want", "Leave out files with patterns such as *.tmp or node_modules/, and skip files over a size limit. System junk such as .DS_Store and Thumbs.db is left out for you."),
    ]),
    ("Day to day", [
        ("Browse and restore", "Find files in your backup and copy them back to where they came from or to another folder. Backer asks before replacing anything, and restore keeps working after the trial ends."),
        ("A calm, clear app", "A fresh Turtlebox design with light and dark themes, status you can read at a glance, and an About page in Settings with the details support needs."),
        ("Stays out of the way", "Lives in the menu bar on a Mac and in the system tray on Windows. Closing the window keeps backups running."),
    ]),
]

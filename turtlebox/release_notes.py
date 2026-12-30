#!/usr/bin/env python3
"""Release notes pages for Backer, CeeVee, Golden and TimeBox: every version we have shipped and what changed in it.

The words live in turtlebox/release-notes/<app>.json, written for the people who use the app (plain language, no
internal details). One file feeds every site that shows that app's notes:

  Backer   turtlebox.studio/backer/notes.html (backer/build.py) and backer.live/notes.html (backerlive/build.py)
  CeeVee   turtlebox.studio/ceevee/notes/ (turtlebox/build.py) and ceevee.jobs/notes.html (ceeveejobs/build.py)
  Golden   turtlebox.studio/golden/notes/ (turtlebox/build.py)
  TimeBox  turtlebox.studio/timebox/notes/ (turtlebox/build.py) and timeboxai.co/notes.html (timeboxai/build.py)

When an app ships a new version, add it at the top of its file and merge: the deploys rebuild the pages.
  {"version": "1.2.0", "date": "2026-12-20", "summary": "One line on the release (optional).",
   "note": "Anything to know before updating (optional).",
   "groups": [{"h": "New", "items": ["..."]}, {"h": "Improved", "items": [...]}, {"h": "Fixed", "items": [...]}]}
Start from the app's own notes: Backer's GitHub release (PR titles, so rewrite them for people), CeeVee's CHANGELOG.md,
Golden's docs/releases/v*.md. List only versions people could download (no drafts, nightlies or test builds).

  python3 turtlebox/release_notes.py --check    warns (GitHub annotation) about shipped versions with no notes yet

A Backer release that is published before its notes are written still shows on its page (from backer/releases.json),
with a line saying its notes are coming, so the page never hides a version.
"""
import datetime, html, json, os, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "release-notes")
e = html.escape


def load(app):
    return json.load(open(os.path.join(DATA, app + ".json")))


def _date(d):
    try:
        return datetime.date.fromisoformat(d).strftime("%B %-d, %Y")
    except ValueError:
        return d


def _vkey(v):
    return tuple(int(x) if x.isdigit() else 0 for x in v.lstrip("v").split("."))


def versions(app, published=()):
    """The app's versions, newest first. published: extra (version, date) pairs that have shipped, such as Backer's
    GitHub releases; any that have no notes yet are added with notes=None."""
    vs = list(load(app)["versions"])
    have = {v["version"] for v in vs}
    for ver, date in published:
        ver = ver.lstrip("v")
        if ver not in have:
            vs.append({"version": ver, "date": date, "groups": None})
            have.add(ver)
    return sorted(vs, key=lambda v: _vkey(v["version"]), reverse=True)


def body(app, download=None, back=("/", "Back"), published=()):
    """Inner HTML for a release notes page (callers wrap it in their own <main>).
    download: a URL, or a function of the version string giving a URL, for each version's Download link (None: no link).
    back: (href, label) for the button at the end."""
    d = load(app)
    name = d["name"]
    vs = versions(app, published)
    jump = " ".join(f'<a href="#v{e(v["version"])}">{e(v["version"])}</a>' for v in vs)
    out = [f'<header class="rn-head"><h1>{e(name)} release notes</h1>'
           f'<p class="lede">Every version of {e(name)} we have shipped, newest first, and what is new, better or fixed in each.</p>'
           + (f'<nav class="rn-jump" aria-label="Versions"><span>Jump to</span> {jump}</nav>' if len(vs) > 3 else "")
           + '</header>']
    for i, v in enumerate(vs):
        ver = v["version"]
        dl = download(ver) if callable(download) else download
        meta = _date(v["date"]) + (f' &middot; <a href="{e(dl)}">Download</a>' if dl else "")
        latest = ' <span class="rn-latest">Latest</span>' if i == 0 else ""
        parts = [f'<article class="rn" id="v{e(ver)}">',
                 f'<h2>{e(name)} {e(ver)}{latest}</h2>', f'<p class="rn-meta">{meta}</p>']
        if v.get("summary"):
            parts.append(f'<p class="rn-sum">{e(v["summary"])}</p>')
        if v.get("note"):
            parts.append(f'<p class="rn-note">{e(v["note"])}</p>')
        if v.get("groups") is None:
            parts.append('<p class="rn-sum">The notes for this version are on their way.</p>')
        for g in v.get("groups") or []:
            parts.append(f'<h3>{e(g["h"])}</h3><ul>' + "".join(f"<li>{e(x)}</li>" for x in g["items"]) + "</ul>")
        parts.append("</article>")
        out.append("".join(parts))
    if d.get("footnote"):
        out.append(f'<p class="fine rn-foot">{e(d["footnote"])}</p>')
    out.append(f'<p class="rn-back"><a class="btn" href="{e(back[0])}">{e(back[1])}</a></p>')
    return "\n".join(out)


# ---------- --check: shipped versions with no notes ----------

def _get(url):
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": "turtlebox-site"})
    if os.environ.get("GITHUB_TOKEN") and "api.github.com" in url:
        req.add_header("Authorization", "Bearer " + os.environ["GITHUB_TOKEN"])
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def shipped():
    """Versions people can download, by app, from where each app publishes them."""
    out = {}
    f = os.path.join(HERE, "..", "backer", "releases.json")
    if os.path.exists(f):
        out["backer"] = [r["tag"] for r in json.load(open(f)) if not r.get("prerelease")]
    try:
        out["golden"] = [r["tag_name"] for r in _get("https://api.github.com/repos/howardcrow3/golden/releases?per_page=100")
                         if not r.get("draft") and not r.get("prerelease")]
    except Exception as ex:  # a check only: never fail the deploy
        print(f"Golden releases not checked: {ex}")
    for app in ("ceevee", "timebox"):
        try:
            out[app] = [_get(f"https://dl.turtlebox.studio/{app}/updates/v1/stable.json")["version"]]
        except Exception as ex:
            print(f"{app} update feed not checked: {ex}")
    return out


def check():
    missing = []
    for app, tags in shipped().items():
        have = {v["version"] for v in load(app)["versions"]}
        missing += [(app, t.lstrip("v")) for t in tags if t.lstrip("v") not in have]
    for app, ver in missing:
        print(f"::warning title=Release notes missing::{app} {ver} has shipped but turtlebox/release-notes/{app}.json has no notes for it")
    if not missing:
        print("Every shipped version has release notes.")


if __name__ == "__main__":
    if "--check" in sys.argv:
        check()
    else:
        for a in ("backer", "ceevee", "golden", "timebox"):
            print(a, ", ".join(v["version"] for v in versions(a)))

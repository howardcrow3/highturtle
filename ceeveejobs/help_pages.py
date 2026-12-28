"""ceevee.jobs/help: one page per article in ceeveejobs/help/, plus the page that lists and searches them.

The articles are written in the CeeVee repo (docs/help) and copied here by sync_help.py. Their format is small on purpose:
headings, paragraphs, lists, tables, bold, italics, code and links, so this file can render them with no library.
"""
import html, os, re

HELP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "help")
GROUPS = ["Get started", "Profile and documents", "Find jobs", "Apply", "Track", "Your network", "Chat and AI", "License and your data", "Job search guides", "Fix a problem"]
e = lambda s: html.escape(s, quote=True)


def inline(s):
    def link(m):
        text, to = m.group(1), m.group(2)
        if to.endswith(".md"):
            to = f"/help/{to[:-3]}.html"
        return f'<a href="{to.removeprefix("https://ceevee.jobs")}">{text}</a>'
    out = []
    for i, part in enumerate(re.split(r"`([^`]+)`", s)):
        if i % 2:
            out.append(f"<code>{e(part)}</code>")
            continue
        part = html.escape(part, quote=False)
        part = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", link, part)
        part = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", part)
        out.append(re.sub(r"\*(.+?)\*", r"<em>\1</em>", part))
    return "".join(out)


def cells(line):
    return [inline(c.strip()) for c in line.strip().strip("|").split("|")]


def block(b):
    lines = b.split("\n")
    first = lines[0]
    if first.startswith("## "):
        t = first[3:]
        return f'<h2 id="{re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")}">{inline(t)}</h2>'
    if first.startswith("|"):
        head = "".join(f'<th scope="col">{c}</th>' for c in cells(first))
        rows = "".join(f"<tr>{''.join(f'<td>{c}</td>' for c in cells(l))}</tr>" for l in lines[2:])
        return f'<div class="help-table"><table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table></div>'
    for mark, tag in ((r"\d+\. ", "ol"), ("- ", "ul")):
        if all(re.match(mark, l) for l in lines):
            return f"<{tag}>{''.join(f'<li>{inline(re.sub(mark, '', l, count=1))}</li>' for l in lines)}</{tag}>"
    if len(lines) > 1 or re.match(r"[#>|]|- |\d+\. ", first):
        raise SystemExit(f"help: cannot render this block:\n{b}")
    return f"<p>{inline(first)}</p>"


def load():
    out = []
    for f in sorted(os.listdir(HELP)):
        head, body = open(os.path.join(HELP, f)).read().removeprefix("---\n").split("\n---\n", 1)
        a = dict(l.split(": ", 1) for l in head.split("\n"))
        if a["group"] not in GROUPS:
            raise SystemExit(f"help/{f}: unknown group {a['group']}")
        a.update(slug=f[:-3], order=int(a["order"]), body="\n".join(block(b) for b in re.split(r"\n\n+", body.strip())))
        out.append(a)
    return sorted(out, key=lambda a: (GROUPS.index(a["group"]), a["order"]))


def words(a):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", f'{a["title"]} {a["summary"]} {a["body"]}'))).lower()


SEARCH = '''<script>(function () {
  var q = document.getElementById('help-q'), none = document.getElementById('help-none');
  function run() {
    var want = q.value.toLowerCase().split(/\\s+/).filter(Boolean), shown = 0;
    document.querySelectorAll('.help-group').forEach(function (g) {
      var n = 0;
      g.querySelectorAll('li').forEach(function (li) {
        var ok = want.every(function (w) { return li.dataset.words.indexOf(w) >= 0; });
        li.hidden = !ok; if (ok) n++;
      });
      g.hidden = !n; shown += n;
    });
    none.hidden = shown > 0;
  }
  q.addEventListener('input', run); run();
})();</script>'''


def pages():
    """(path, file, title, description, body) for the list and for each article."""
    arts = load()
    groups = ""
    for g in GROUPS:
        items = "".join(f'<li data-words="{e(words(a))}"><a href="/help/{a["slug"]}.html"><strong>{e(a["title"])}</strong><span>{e(a["summary"])}</span></a></li>'
                        for a in arts if a["group"] == g)
        groups += f'<section class="help-group"{' id="fix"' if g == GROUPS[-1] else ""}><h2>{e(g)}</h2><ul>{items}</ul></section>'
    index = f'''
  <main id="main" class="wrap help">
    <h1>CeeVee help</h1>
    <p class="lede">New here? Start with <a href="/help/first-15-minutes.html">your first 15 minutes</a>.</p>
    <label class="help-search">Search help<input id="help-q" type="search" placeholder="Try resume, extension or license" autocomplete="off"></label>
    <p id="help-none" role="status" hidden>Nothing matches. Try one word, or <a href="/support.html#help">ask us</a>.</p>
    <div class="help-groups">{groups}</div>
  </main>
{SEARCH}'''
    out = [("/help", "help.html", "CeeVee help", "Set up CeeVee, find jobs that fit, write a resume and letter for each, apply, and fix common problems.", index)]
    for i, a in enumerate(arts):
        near = [("Previous", arts[i - 1])] if i else []
        near += [("Next", arts[i + 1])] if i + 1 < len(arts) else []
        nav = "".join(f'<a href="/help/{n["slug"]}.html"><span>{k}</span>{e(n["title"])}</a>' for k, n in near)
        body = f'''
  <main id="main" class="wrap help help-article">
    <p class="help-crumb"><a href="/help">Help</a> / {e(a["group"])}</p>
    <h1>{e(a["title"])}</h1>
    <p class="lede">{e(a["summary"])}</p>
    <article>
{a["body"]}
    </article>
    <nav class="help-near" aria-label="More help">{nav}</nav>
    <p class="help-stuck">Still stuck? <a href="/support.html#help">Ask us</a>.</p>
  </main>'''
        out.append((f'/help/{a["slug"]}.html', f'help/{a["slug"]}.html', f'{a["title"]} | CeeVee help', a["summary"], body))
    known = {p for p, *_ in out}
    for _, f, _, _, b in out:
        for l in re.findall(r'href="(/help[^"#]*)"', b):
            if l not in known:
                raise SystemExit(f"{f}: dead link {l}")
    return out

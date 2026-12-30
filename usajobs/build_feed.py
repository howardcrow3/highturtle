#!/usr/bin/env python3
"""Builds the USAJOBS feed CeeVee reads: every open public job, trimmed to what the app shows.

The USAJOBS API key is personal to Turtlebox and the terms forbid sharing it, so it never ships in an app.
This script runs in GitHub Actions with the key in a secret, and writes one JSON file that is served from
https://dl.turtlebox.studio/feeds/usajobs.json. The jobs themselves are public data the terms let us republish.

Usage: build_feed.py OUT.json        (env USAJOBS_API_KEY and USAJOBS_EMAIL; the email is the one the key was issued to)
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API = "https://data.usajobs.gov/api/Search"
PER_PAGE = 500          # the API's maximum
MAX_ROWS = 10000        # the API's cap on rows for one query
SUMMARY_CHARS = 700
MIN_JOBS = 200          # fewer than this means something went wrong; do not replace a good feed with it


def clip(text, n=SUMMARY_CHARS):
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text or "")).strip()
    return text if len(text) <= n else text[: n - 1].rstrip() + "\u2026"


def clean_url(url):
    """The API returns addresses like https://www.usajobs.gov:443/job/1; drop the needless port."""
    return re.sub(r"^(https://[^/:]+):443(?=/|$)", r"\1", url or "")


def trim(item):
    """One API item to one feed job, or None when it lacks the basics."""
    d = item.get("MatchedObjectDescriptor") or {}
    pid, title, url = d.get("PositionID"), d.get("PositionTitle"), d.get("PositionURI")
    if not (pid and title and url):
        return None
    pay = (d.get("PositionRemuneration") or [{}])[0]
    details = (d.get("UserArea") or {}).get("Details") or {}

    def num(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    return {
        "id": str(pid),
        "title": title.strip(),
        "org": (d.get("OrganizationName") or "").strip(),
        "dept": (d.get("DepartmentName") or "").strip(),
        "loc": (d.get("PositionLocationDisplay") or "").strip(),
        "url": clean_url(url),
        "apply": clean_url(next(iter(d.get("ApplyURI") or []), url)),
        "pay_min": num(pay.get("MinimumRange")),
        "pay_max": num(pay.get("MaximumRange")),
        "pay_per": (pay.get("Description") or pay.get("RateIntervalCode") or "").strip(),
        "posted": (d.get("PublicationStartDate") or "")[:10],
        "closes": (d.get("ApplicationCloseDate") or "")[:10],
        "cats": [c.get("Name") for c in d.get("JobCategory") or [] if c.get("Name")],
        "schedule": [s.get("Name") for s in d.get("PositionSchedule") or [] if s.get("Name")],
        "summary": clip(details.get("JobSummary") or d.get("QualificationSummary")),
    }


def fetch_page(params, key, email, tries=5):
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"Host": "data.usajobs.gov", "User-Agent": email, "Authorization-Key": key})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                time.sleep(5 * 2 ** attempt)
                continue
            raise
        except urllib.error.URLError:
            if attempt < tries - 1:
                time.sleep(5 * 2 ** attempt)
                continue
            raise


def fetch_all(key, email, extra=None, fetch=fetch_page, pause=1.0):
    """Every job for one query, page by page. Returns (jobs, total the API reports)."""
    jobs, page, total = [], 1, 0
    while True:
        params = {"ResultsPerPage": PER_PAGE, "Page": page, "Fields": "Full", **(extra or {})}
        res = fetch(params, key, email).get("SearchResult") or {}
        total = int(res.get("SearchResultCountAll") or 0)
        items = res.get("SearchResultItems") or []
        jobs += [j for j in map(trim, items) if j]
        if not items or page * PER_PAGE >= min(total, MAX_ROWS):
            return jobs, total
        page += 1
        time.sleep(pause)


def build(key, email, fetch=fetch_page, pause=1.0, now=None):
    jobs, total = fetch_all(key, email, fetch=fetch, pause=pause)
    if total >= MAX_ROWS:
        # One query returns at most 10,000 rows (and reports no more than that); split by remote and not remote to reach the rest.
        jobs = []
        for flag in ("True", "False"):
            part, _ = fetch_all(key, email, {"RemoteIndicator": flag}, fetch=fetch, pause=pause)
            jobs += part
    seen, unique = set(), []
    for j in jobs:
        if j["id"] not in seen:
            seen.add(j["id"])
            unique.append(j)
    now = now or datetime.now(timezone.utc)
    return {
        "source": "USAJOBS",
        "retrieved": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "total": total,
        "jobs": unique,
    }


def main(argv):
    key, email = os.environ.get("USAJOBS_API_KEY", ""), os.environ.get("USAJOBS_EMAIL", "")
    if not key or not email:
        sys.exit("USAJOBS_API_KEY and USAJOBS_EMAIL must both be set (the email is the one the key was issued to).")
    feed = build(key, email)
    if len(feed["jobs"]) < MIN_JOBS:
        sys.exit(f"Only {len(feed['jobs'])} jobs came back; keeping the feed that is already published.")
    with open(argv[1], "w", encoding="utf-8") as f:
        json.dump(feed, f, separators=(",", ":"), ensure_ascii=False)
    print(f"{len(feed['jobs'])} jobs of {feed['total']} written to {argv[1]}")


if __name__ == "__main__":
    main(sys.argv)

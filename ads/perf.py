"""Daily ad performance for the funnel dashboard (pure, no network; tested in test_perf.py).

run.py reads impressions, clicks and cost per ad and per day for the last 7 days and stores one item per day in
DynamoDB highturtle-funnel: pk "ads#perf#YYYY-MM-DD", json {"date", "channel", "app", "rows": [...]}. Each row names
the Google campaign id and ad id, which are what a click's landing page carries as utm_campaign={campaignid} and
utm_content={creative}, so the dashboard can map a download or purchase from that click back to its experiment
(E1, E2 ...) and variant (the copy angle). Re-writing the last 7 days each run picks up Google's late cost updates.

Any other ad channel (Reddit, Apple) can write the same item shape with its own "channel" to join the dashboard."""

MICRO = 1_000_000


def experiment_of(plan, ad_group_name):
    return next((ag.get("experiment") for c in plan["campaigns"] for ag in c["ad_groups"] if ag["name"] == ad_group_name), None)


def perf_items(plan, rows, variants, today=None):
    """rows: dicts {date, campaign_id, campaign (name), ad_group, ad_rn, ad_id, impressions, clicks, cost_micros};
    variants: run.py state "ad_variants" {ad resource name: {"variant": ...}}. Returns one item per date."""
    by_day = {}
    for r in rows:
        day = by_day.setdefault(r["date"], {})
        key = (str(r["campaign_id"]), str(r["ad_id"]))
        row = day.setdefault(key, {
            "campaign_id": key[0], "campaign": r.get("campaign", ""), "ad_id": key[1], "ad_group": r["ad_group"],
            "experiment": experiment_of(plan, r["ad_group"]),
            "variant": (variants.get(r["ad_rn"]) or {}).get("variant", ""),
            "impressions": 0, "clicks": 0, "cost_cents": 0})
        row["impressions"] += int(r["impressions"] or 0)
        row["clicks"] += int(r["clicks"] or 0)
        row["cost_cents"] += round((r["cost_micros"] or 0) / MICRO * 100)
    # today's item is written even with no rows, so the dashboard can tell "connected, nothing served" from "not connected"
    if today and today not in by_day:
        by_day[today] = {}
    return [{"date": d, "channel": "google", "app": plan.get("app", ""), "rows": sorted(v.values(), key=lambda x: (x["campaign_id"], x["ad_id"]))}
            for d, v in sorted(by_day.items())]

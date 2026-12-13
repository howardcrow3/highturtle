"""Decision rules for the Backer Google Ads experiments. Pure functions, no network, unit-tested in test_rules.py.

Inputs are plain dicts built by run.py from the Google Ads API. Every function returns a list of actions:
  {"op": "pause_keyword" | "pause_ad_group" | "pause_ad" | "new_ad" | "set_budget" | "pause_campaign" | "enable_campaign" | "pause_all",
   "id": ..., "reason": "..."}
Money is in account currency units (USD). "trials" are trial downloads, "purchases" are Backer purchases.
The caps (daily_cap, total_cap) are applied here AND again in run.py right before anything is sent to Google.
"""
import math
from datetime import date


def _score(m, plan):
    """Smoothed value per dollar for budget shifting: (value + prior) / (cost + prior cost)."""
    t = plan["targets"]
    value = m.get("trials", 0) * t["trial_value"] + m.get("purchases", 0) * t["purchase_value"]
    return (value + 1.0) / (m.get("cost", 0.0) + 5.0)


def stop_rules(plan, keywords, ad_groups):
    """Pause keywords and ad groups that spent their allowance without one trial download or purchase."""
    s = plan["stop_rules"]
    out = []
    for k in keywords:
        if k.get("status") != "ENABLED" or k.get("trials", 0) or k.get("purchases", 0):
            continue
        if k.get("cost", 0) >= s["keyword_spend_without_trial"]:
            out.append({"op": "pause_keyword", "id": k["id"], "reason": f"spent {k['cost']:.2f} with no trial download"})
        elif k.get("clicks", 0) >= s["keyword_clicks_without_trial"]:
            out.append({"op": "pause_keyword", "id": k["id"], "reason": f"{k['clicks']} clicks with no trial download"})
    for g in ad_groups:
        if g.get("status") == "ENABLED" and not g.get("trials", 0) and not g.get("purchases", 0) \
                and g.get("cost", 0) >= s["ad_group_spend_without_trial"]:
            out.append({"op": "pause_ad_group", "id": g["id"], "reason": f"spent {g['cost']:.2f} with no trial download"})
    return out


def account_rules(plan, total_spend, purchases, today, start, total_cap):
    """Whole-account stops: total cap, test length, no sales after a fair spend, or cost per sale far over target."""
    s, t = plan["stop_rules"], plan["targets"]
    if total_cap is None or total_cap <= 0:
        return [{"op": "pause_all", "reason": "no total spend cap is set"}]
    if total_spend >= total_cap:
        return [{"op": "pause_all", "reason": f"total spend reached the cap ({total_cap:.0f})"}]
    if start and (today - start).days >= plan["max_days"]:
        return [{"op": "pause_all", "reason": f"the {plan['max_days']}-day test is over"}]
    if total_spend >= s["account_spend_without_purchase"] and purchases == 0:
        return [{"op": "pause_all", "reason": f"spent {total_spend:.2f} with no purchase"}]
    if purchases and total_spend >= s["account_spend_without_purchase"] and total_spend / purchases > t["cost_per_purchase_stop"]:
        return [{"op": "pause_all", "reason": f"cost per purchase {total_spend / purchases:.2f} is over {t['cost_per_purchase_stop']:.0f}"}]
    return []


def _p_better(a_succ, a_n, b_succ, b_n):
    """P(rate_b > rate_a) with Beta(1,1) priors, normal approximation. Deterministic."""
    def mv(s, n):
        al, be = s + 1, n - s + 1
        return al / (al + be), al * be / ((al + be) ** 2 * (al + be + 1))
    ma, va = mv(a_succ, a_n)
    mb, vb = mv(b_succ, b_n)
    z = (mb - ma) / math.sqrt(va + vb)
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def ab_decide(plan, a, b, today):
    """Compare two ads in one ad group. Returns the loser's dict, or None to keep testing.

    Metric: trial downloads per impression once there are 10 or more downloads between them, else click-through rate.
    A winner needs min impressions each, min days running, and the configured confidence. At the end of the test the
    leader wins anyway, so every ad group ends with one ad."""
    r = plan["ab_rules"]
    if min(a["impressions"], b["impressions"]) < r["min_impressions_each"]:
        return None
    use_trials = a.get("trials", 0) + b.get("trials", 0) >= 10
    key = "trials" if use_trials else "clicks"
    p = _p_better(a[key], a["impressions"], b[key], b["impressions"])
    days = min((today - a["since"]).days, (today - b["since"]).days)
    if days >= r["min_days"] and p >= r["confidence"]:
        return a
    if days >= r["min_days"] and 1 - p >= r["confidence"]:
        return b
    if days >= plan["max_days"]:
        return a if p >= 0.5 else b
    return None


def copy_rules(plan, ad_groups, ads, today):
    """For each ad group with two live ads, pause the loser and queue the next variant of its experiment as challenger."""
    out = []
    for g in ad_groups:
        if g.get("status") != "ENABLED":
            continue
        live = [x for x in ads if x["ad_group"] == g["id"] and x["status"] == "ENABLED"]
        exp = plan["experiments"].get(g.get("experiment") or "", {"variants": []})
        if len(live) == 2:
            loser = ab_decide(plan, live[0], live[1], today)
            if loser:
                winner = live[1] if loser is live[0] else live[0]
                out.append({"op": "pause_ad", "id": loser["id"],
                            "reason": f"'{winner['variant']}' beat '{loser['variant']}' in {g['name']}"})
                tried = {x["variant"] for x in ads if x["ad_group"] == g["id"]}
                nxt = next((v for v in exp["variants"] if v not in tried), None)
                if nxt:
                    out.append({"op": "new_ad", "ad_group": g["id"], "variant": nxt,
                                "reason": f"next challenger '{nxt}' vs '{winner['variant']}' in {g['name']}"})
        elif len(live) == 1:
            tried = {x["variant"] for x in ads if x["ad_group"] == g["id"]}
            nxt = next((v for v in exp["variants"] if v not in tried), None)
            if nxt:
                out.append({"op": "new_ad", "ad_group": g["id"], "variant": nxt, "reason": f"challenger '{nxt}' in {g['name']}"})
        elif not live:
            vs = [v for v in exp["variants"] if v not in {x["variant"] for x in ads if x["ad_group"] == g["id"]}][:2]
            for v in vs:
                out.append({"op": "new_ad", "ad_group": g["id"], "variant": v, "reason": f"start '{v}' in {g['name']}"})
    return out


def budget_rules(plan, campaigns, daily_cap, today, last_shift):
    """Split the daily cap across enabled campaigns by value per dollar.

    Fixed-budget campaigns keep theirs. Others get at least min_campaign_daily, move at most max_step (50%) per change,
    and change at most every_days. The sum never exceeds daily_cap: when it would, everything is scaled down."""
    r = plan["budget_rules"]
    live = [c for c in campaigns if c["status"] == "ENABLED"]
    if not live or daily_cap is None or daily_cap <= 0:
        return []
    fixed = [c for c in live if c.get("fixed_budget")]
    flex = [c for c in live if not c.get("fixed_budget")]
    room = daily_cap - sum(c["budget"] for c in fixed)
    out = []
    if room < 0:  # cap was lowered below the fixed budgets: scale everything down
        f = daily_cap / sum(c["budget"] for c in live)
        return [{"op": "set_budget", "id": c["id"], "amount": round(max(0.01, c["budget"] * f), 2),
                 "reason": "daily cap was lowered"} for c in live]
    current = sum(c["budget"] for c in flex)
    due = last_shift is None or (today - last_shift).days >= r["every_days"]
    enough = sum(c.get("cost", 0) for c in flex) >= r["min_spend_before_shift"]
    if flex and current > room + 0.005:
        f = room / current
        for c in flex:
            out.append({"op": "set_budget", "id": c["id"], "amount": round(c["budget"] * f, 2), "reason": "keep the total under the daily cap"})
        return out
    if len(flex) < 2 or not due or not enough:
        return out
    scores = {c["id"]: _score(c, plan) for c in flex}
    total_score = sum(scores.values())
    want = {}
    for c in flex:
        target = room * scores[c["id"]] / total_score
        lo, hi = c["budget"] * (1 - r["max_step"]), c["budget"] * (1 + r["max_step"])
        want[c["id"]] = max(r["min_campaign_daily"], min(hi, max(lo, target)))
    s = sum(want.values())
    if s > room:  # shrink only the part above each floor, so no campaign drops under min_campaign_daily
        floor = r["min_campaign_daily"]
        over = sum(v - floor for v in want.values())
        f = max(0.0, (room - floor * len(want)) / over) if over else 0.0
        want = {k: floor + (v - floor) * f for k, v in want.items()}
    for c in flex:
        amt = math.floor(want[c["id"]] * 100) / 100
        if abs(amt - c["budget"]) >= 0.25:
            out.append({"op": "set_budget", "id": c["id"], "amount": amt,
                        "reason": f"shift by value per dollar ({c['name']})"})
    return out


def schedule_rules(plan, campaigns, today, start):
    """Turn on campaigns whose start_week has come (e.g. Alternatives in week 2)."""
    if not start:
        return []
    week = (today - start).days // 7 + 1
    out = []
    for c in campaigns:
        spec = next((s for s in plan["campaigns"] if s["name"] == c["name"]), None)
        if spec and c["status"] == "PAUSED" and not c.get("paused_by_rule") and spec.get("start_week", 1) <= week \
                and spec.get("start_week", 1) > 1 and not c.get("ever_enabled"):
            out.append({"op": "enable_campaign", "id": c["id"], "reason": f"week {week}: start {c['name']}"})
    return out


def cap_check(actions, campaigns, daily_cap):
    """Final guard: drop any budget change or campaign start that would push enabled budgets over daily_cap."""
    budgets = {c["id"]: c["budget"] for c in campaigns}
    enabled = {c["id"] for c in campaigns if c["status"] == "ENABLED"}
    kept, dropped = [], []
    for a in actions:
        nb, ne = dict(budgets), set(enabled)
        if a["op"] == "set_budget":
            nb[a["id"]] = a["amount"]
        elif a["op"] == "enable_campaign":
            ne.add(a["id"])
        elif a["op"] == "pause_campaign":
            ne.discard(a["id"])
        if a["op"] in ("set_budget", "enable_campaign") and sum(nb[i] for i in ne) > (daily_cap or 0) + 1e-6:
            dropped.append(a)
            continue
        budgets, enabled = nb, ne
        kept.append(a)
    return kept, dropped


def decide(plan, state, today=None):
    """All rules in order. state = {"keywords", "ad_groups", "ads", "campaigns", "total_spend", "purchases",
    "start", "last_shift", "daily_cap", "total_cap"}. Returns (actions, dropped_by_cap)."""
    today = today or date.today()
    acc = account_rules(plan, state["total_spend"], state["purchases"], today, state["start"], state["total_cap"])
    if acc:
        return acc, []
    actions = stop_rules(plan, state["keywords"], state["ad_groups"])
    paused_groups = {a["id"] for a in actions if a["op"] == "pause_ad_group"}
    groups = [g for g in state["ad_groups"] if g["id"] not in paused_groups]
    actions += copy_rules(plan, groups, state["ads"], today)
    actions += schedule_rules(plan, state["campaigns"], today, state["start"])
    actions += budget_rules(plan, state["campaigns"], state["daily_cap"], today, state["last_shift"])
    return cap_check(actions, state["campaigns"], state["daily_cap"])


def image_verdicts(plan, images):
    """Which images, and which kinds of image (by tag), get clicked more than the rest.

    images: [{"name", "impressions", "clicks"}]. Each image and each tag is compared with all the other images
    pooled together, by click-through rate, using the same confidence as the ad copy tests. Below the plan's
    min_impressions an image or tag is "too early". Report only: nothing is paused on this."""
    cfg = plan.get("image_assets", {})
    min_n = cfg.get("min_impressions", 200)
    conf = plan["ab_rules"]["confidence"]
    tags = {f["name"]: f.get("tags", []) for f in cfg.get("files", [])}
    tot_n = sum(i["impressions"] for i in images)
    tot_c = sum(i["clicks"] for i in images)

    def verdict(n, c):
        rest_n, rest_c = tot_n - n, tot_c - c
        if n < min_n or rest_n < min_n:
            return "too early"
        p = _p_better(rest_c, rest_n, c, n)
        if p >= conf:
            return "working"
        if 1 - p >= conf:
            return "not working"
        return "no clear difference yet"

    def row(label, n, c):
        return {"label": label, "impressions": n, "clicks": c,
                "ctr": c / n if n else None, "verdict": verdict(n, c)}

    by_image = sorted((row(i["name"], i["impressions"], i["clicks"]) for i in images),
                      key=lambda r: -(r["ctr"] or 0))
    groups = {}
    for i in images:
        for t in tags.get(i["name"], []):
            g = groups.setdefault(t, [0, 0])
            g[0] += i["impressions"]
            g[1] += i["clicks"]
    by_tag = sorted((row(t, n, c) for t, (n, c) in groups.items()), key=lambda r: -(r["ctr"] or 0))
    return by_image, by_tag

#!/usr/bin/env python3
"""Runs the Backer Google Ads experiments described in ads/plan.json. See ads/README.md.

  python3 ads/run.py daily      pull results, decide (rules.py), apply if live, email the report   (GitHub Actions, daily)
  python3 ads/run.py sync       create any missing campaigns, ad groups, keywords and first ads, all PAUSED; link the plan's images
  python3 ads/run.py check      connection and prerequisite check, policy limits and why each campaign/ad/keyword is or is not serving

Hard guardrails (also see README):
  * Spends nothing unless repository variables ADS_DAILY_CAP and ADS_TOTAL_CAP are set (Howard sets them; Claude cannot).
  * Changes nothing in Google Ads unless ADS_LIVE is "on"; otherwise it reports what it would do.
  * The sum of enabled campaign budgets can never exceed ADS_DAILY_CAP; total spend at ADS_TOTAL_CAP pauses everything.
  * Only touches campaigns whose name starts with plan.managed_prefix. Only targets countries in ADS_COUNTRIES.
  * Never calls billing, account budget, payments, user or account-link services (test_rules.py checks the source).
  * Public repo and logs: prints only ok / error lines, never money, counts or ids. Results go by email only.
"""
import json, os, sys, time
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import perf
import rules

HERE = os.path.dirname(os.path.abspath(__file__))
PLAN = json.load(open(os.path.join(HERE, "plan.json")))
API = "v26"
GEO = {"US": 2840, "CA": 2124, "GB": 2826, "AU": 2036, "NZ": 2554, "IE": 2372}
LANG = {"en": 1000}
MICRO = 1_000_000
ALLOWED_OPS = {"pause_keyword", "pause_ad_group", "pause_ad", "new_ad", "set_budget", "pause_campaign", "enable_campaign", "pause_all"}


def log(msg):
    print(msg, flush=True)


def env_money(name):
    v = os.environ.get(name, "").strip()
    try:
        return float(v) if v else None
    except ValueError:
        return None


APP = (PLAN.get("app") or "backer").upper()


def app_env(name):
    """Per-product value: NAME_BACKER (or NAME_GOLDEN, NAME_CEEVEE...) first, then the shared NAME."""
    return (os.environ.get(f"{name}_{APP}") or os.environ.get(name) or "").strip()


def phase():
    """Spending phase from ADS_PHASE_<APP> or ADS_PHASE (default 1). Campaigns with a higher "phase" in the plan are not created or launched."""
    try:
        return int(app_env("ADS_PHASE") or 1)
    except ValueError:
        return 1


def in_phase(spec):
    return spec.get("phase", 1) <= phase()


def settings():
    countries = [c.strip().upper() for c in os.environ.get("ADS_COUNTRIES", "US").split(",") if c.strip()]
    return {
        "live": os.environ.get("ADS_LIVE", "").strip().lower() == "on",
        "daily_cap": env_money(f"ADS_DAILY_CAP_{APP}") if os.environ.get(f"ADS_DAILY_CAP_{APP}") else env_money("ADS_DAILY_CAP"),
        "total_cap": env_money(f"ADS_TOTAL_CAP_{APP}") if os.environ.get(f"ADS_TOTAL_CAP_{APP}") else env_money("ADS_TOTAL_CAP"),
        "countries": countries,
        "customer_id": app_env("GOOGLE_ADS_CUSTOMER_ID").replace("-", ""),
        "login_customer_id": os.environ.get("GOOGLE_ADS_LOGIN_CUSTOMER_ID", "").replace("-", "").strip(),
    }


# ---------- state (DynamoDB highturtle-funnel, pk "ads#state"; optional) ----------

def _table():
    try:
        import boto3
        return boto3.resource("dynamodb", region_name=os.environ.get("AWS_REGION", "us-east-2")).Table(
            os.environ.get("ADS_STATE_TABLE", "highturtle-funnel"))
    except Exception:
        return None


def load_state():
    t = _table()
    if t is None:
        return {}
    try:
        item = t.get_item(Key={"pk": "ads#state"}).get("Item") or {}
        return json.loads(item.get("json", "{}"))
    except Exception:
        log("state: error reading (continuing with empty state)")
        return {}


def save_state(st, day_summary=None):
    t = _table()
    if t is None:
        return
    try:
        t.put_item(Item={"pk": "ads#state", "json": json.dumps(st)})
        if day_summary:
            t.put_item(Item={"pk": f"ads#day#{day_summary['date']}", "json": json.dumps(day_summary)})
    except Exception:
        log("state: error writing")


# ---------- Google Ads client ----------

def client_or_none(cfg):
    need = ["GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN"]
    if any(not os.environ.get(n) for n in need) or not cfg["customer_id"]:
        return None
    from google.ads.googleads.client import GoogleAdsClient
    conf = {
        "client_id": os.environ["GOOGLE_ADS_CLIENT_ID"],
        "client_secret": os.environ["GOOGLE_ADS_CLIENT_SECRET"],
        "refresh_token": os.environ["GOOGLE_ADS_REFRESH_TOKEN"],
        "use_proto_plus": True,
    }
    if os.environ.get("GOOGLE_ADS_DEVELOPER_TOKEN"):  # retired by Google in 2026 for Cloud-project access; still sent if set
        conf["developer_token"] = os.environ["GOOGLE_ADS_DEVELOPER_TOKEN"]
    if cfg["login_customer_id"]:
        conf["login_customer_id"] = cfg["login_customer_id"]
    return GoogleAdsClient.load_from_dict(conf, version=API)


def query(client, cid, gaql):
    svc = client.get_service("GoogleAdsService")
    out = []
    for batch in svc.search_stream(customer_id=cid, query=gaql):
        out.extend(batch.results)
    return out


def managed(name):
    return name.startswith(PLAN["managed_prefix"])


def conv_split(rows, get_id):
    """{id: {"trials": n, "purchases": n}} from rows segmented by conversion action name."""
    names = PLAN["conversion_actions"]
    out = {}
    for r in rows:
        d = out.setdefault(get_id(r), {"trials": 0.0, "purchases": 0.0})
        n = r.segments.conversion_action_name.lower()
        if names["trial"] in n:
            d["trials"] += r.metrics.all_conversions
        elif names["purchase"] in n:
            d["purchases"] += r.metrics.all_conversions
    return out


def read_account(client, cid, st, today):
    """Everything the rules need, for managed campaigns only, from the test start (or the last 30 days before launch)."""
    since = st.get("start") or (today - timedelta(days=30)).isoformat()
    rng = f"segments.date BETWEEN '{since}' AND '{today.isoformat()}'"
    pre = PLAN["managed_prefix"].replace("'", "")
    like = f"campaign.name LIKE '{pre}%'"

    camps = {}
    for r in query(client, cid, f"SELECT campaign.id, campaign.name, campaign.status, campaign.resource_name, campaign_budget.resource_name, "
                                f"campaign_budget.amount_micros FROM campaign WHERE {like} AND campaign.status != 'REMOVED'"):
        spec = next((s for s in PLAN["campaigns"] if s["name"] == r.campaign.name), {})
        camps[r.campaign.resource_name] = {
            "id": r.campaign.resource_name, "name": r.campaign.name, "status": r.campaign.status.name,
            "budget_rn": r.campaign_budget.resource_name, "budget": r.campaign_budget.amount_micros / MICRO,
            "fixed_budget": bool(spec.get("fixed_budget")), "cost": 0.0, "clicks": 0, "impressions": 0,
            "trials": 0.0, "purchases": 0.0, "ever_enabled": r.campaign.resource_name in st.get("ever_enabled", []),
            "paused_by_rule": r.campaign.resource_name in st.get("paused_by_rule", [])}
    for r in query(client, cid, f"SELECT campaign.resource_name, metrics.cost_micros, metrics.clicks, metrics.impressions "
                                f"FROM campaign WHERE {like} AND {rng}"):
        c = camps.get(r.campaign.resource_name)
        if c:
            c["cost"] += r.metrics.cost_micros / MICRO
            c["clicks"] += r.metrics.clicks
            c["impressions"] += r.metrics.impressions
    for k, v in conv_split(query(client, cid, f"SELECT campaign.resource_name, segments.conversion_action_name, metrics.all_conversions "
                                              f"FROM campaign WHERE {like} AND {rng}"), lambda r: r.campaign.resource_name).items():
        if k in camps:
            camps[k].update(v)

    groups = {}
    for r in query(client, cid, f"SELECT ad_group.resource_name, ad_group.name, ad_group.status, campaign.resource_name, "
                                f"metrics.cost_micros, metrics.clicks, metrics.impressions FROM ad_group WHERE {like} AND {rng}"):
        g = groups.setdefault(r.ad_group.resource_name, {
            "id": r.ad_group.resource_name, "name": r.ad_group.name, "status": r.ad_group.status.name,
            "campaign": r.campaign.resource_name, "cost": 0.0, "clicks": 0, "impressions": 0, "trials": 0.0, "purchases": 0.0,
            "experiment": next((ag.get("experiment") for s in PLAN["campaigns"] for ag in s["ad_groups"] if ag["name"] == r.ad_group.name), None)})
        g["cost"] += r.metrics.cost_micros / MICRO
        g["clicks"] += r.metrics.clicks
        g["impressions"] += r.metrics.impressions
    for r in query(client, cid, f"SELECT ad_group.resource_name, ad_group.name, ad_group.status, campaign.resource_name "
                                f"FROM ad_group WHERE {like} AND ad_group.status != 'REMOVED'"):
        groups.setdefault(r.ad_group.resource_name, {
            "id": r.ad_group.resource_name, "name": r.ad_group.name, "status": r.ad_group.status.name, "campaign": r.campaign.resource_name,
            "cost": 0.0, "clicks": 0, "impressions": 0, "trials": 0.0, "purchases": 0.0,
            "experiment": next((ag.get("experiment") for s in PLAN["campaigns"] for ag in s["ad_groups"] if ag["name"] == r.ad_group.name), None)})
    for k, v in conv_split(query(client, cid, f"SELECT ad_group.resource_name, segments.conversion_action_name, metrics.all_conversions "
                                              f"FROM ad_group WHERE {like} AND {rng}"), lambda r: r.ad_group.resource_name).items():
        if k in groups:
            groups[k].update(v)

    kws = {}
    for r in query(client, cid, f"SELECT ad_group_criterion.resource_name, ad_group_criterion.keyword.text, ad_group_criterion.status, "
                                f"metrics.cost_micros, metrics.clicks, metrics.impressions FROM keyword_view WHERE {like} AND {rng} "
                                f"AND ad_group_criterion.negative = FALSE"):
        k = kws.setdefault(r.ad_group_criterion.resource_name, {
            "id": r.ad_group_criterion.resource_name, "text": r.ad_group_criterion.keyword.text,
            "status": r.ad_group_criterion.status.name, "cost": 0.0, "clicks": 0, "impressions": 0, "trials": 0.0, "purchases": 0.0})
        k["cost"] += r.metrics.cost_micros / MICRO
        k["clicks"] += r.metrics.clicks
        k["impressions"] += r.metrics.impressions
    for k, v in conv_split(query(client, cid, f"SELECT ad_group_criterion.resource_name, segments.conversion_action_name, metrics.all_conversions "
                                              f"FROM keyword_view WHERE {like} AND {rng}"), lambda r: r.ad_group_criterion.resource_name).items():
        if k in kws:
            kws[k].update(v)

    variants = st.get("ad_variants", {})
    ads = {}
    for r in query(client, cid, f"SELECT ad_group_ad.resource_name, ad_group_ad.status, ad_group.resource_name "
                                f"FROM ad_group_ad WHERE {like} AND ad_group_ad.status != 'REMOVED'"):
        rn = r.ad_group_ad.resource_name
        v = variants.get(rn, {})
        ads[rn] = {"id": rn, "ad_group": r.ad_group.resource_name, "status": r.ad_group_ad.status.name,
                   "variant": v.get("variant", "unknown"), "since": date.fromisoformat(v.get("since", today.isoformat())),
                   "impressions": 0, "clicks": 0, "cost": 0.0, "trials": 0.0, "purchases": 0.0}
    for r in query(client, cid, f"SELECT ad_group_ad.resource_name, metrics.impressions, metrics.clicks, metrics.cost_micros "
                                f"FROM ad_group_ad WHERE {like} AND {rng}"):
        a = ads.get(r.ad_group_ad.resource_name)
        if a:
            a["impressions"] += r.metrics.impressions
            a["clicks"] += r.metrics.clicks
            a["cost"] += r.metrics.cost_micros / MICRO
    for k, v in conv_split(query(client, cid, f"SELECT ad_group_ad.resource_name, segments.conversion_action_name, metrics.all_conversions "
                                              f"FROM ad_group_ad WHERE {like} AND {rng}"), lambda r: r.ad_group_ad.resource_name).items():
        if k in ads:
            ads[k].update(v)

    terms = []
    for r in query(client, cid, f"SELECT search_term_view.search_term, metrics.clicks, metrics.cost_micros, metrics.all_conversions "
                                f"FROM search_term_view WHERE {like} AND segments.date DURING LAST_7_DAYS AND metrics.clicks > 0"):
        terms.append({"term": r.search_term_view.search_term, "clicks": r.metrics.clicks,
                      "cost": r.metrics.cost_micros / MICRO, "conv": r.metrics.all_conversions})
    terms.sort(key=lambda t: -t["cost"])
    return list(camps.values()), list(groups.values()), list(kws.values()), list(ads.values()), terms[:25]


def save_perf(client, cid, st, today):
    """Per-ad, per-day impressions, clicks and cost for the funnel dashboard (see perf.py). Best effort."""
    t = _table()
    if t is None:
        return
    try:
        pre = PLAN["managed_prefix"].replace("'", "")
        rows = [{"date": r.segments.date, "campaign_id": r.campaign.id, "campaign": r.campaign.name, "ad_group": r.ad_group.name,
                 "ad_rn": r.ad_group_ad.resource_name, "ad_id": r.ad_group_ad.ad.id, "impressions": r.metrics.impressions,
                 "clicks": r.metrics.clicks, "cost_micros": r.metrics.cost_micros}
                for r in query(client, cid, f"SELECT segments.date, campaign.id, campaign.name, ad_group.name, ad_group_ad.resource_name, ad_group_ad.ad.id, "
                                            f"metrics.impressions, metrics.clicks, metrics.cost_micros FROM ad_group_ad "
                                            f"WHERE campaign.name LIKE '{pre}%' AND segments.date DURING LAST_7_DAYS")]
        for item in perf.perf_items(PLAN, rows, st.get("ad_variants", {}), today.isoformat()):
            t.put_item(Item={"pk": f"ads#perf#{item['date']}", "json": json.dumps(item)})
        log("perf: ok")
    except Exception:
        log("perf: error (the dashboard misses ad impressions for now)")


def conversion_actions(client, cid):
    """{"trial": status, "purchase": status} for the enabled-or-not conversion actions whose names match the plan."""
    rows = query(client, cid, "SELECT conversion_action.name, conversion_action.status FROM conversion_action")
    out = {}
    for r in rows:
        n = r.conversion_action.name.lower()
        for k, token in PLAN["conversion_actions"].items():
            if not k.startswith("_") and token in n and out.get(k) != "ENABLED":
                out[k] = r.conversion_action.status.name
    return out


def tracking_ready(acts):
    return all(acts.get(k) == "ENABLED" for k in ("trial", "purchase"))


# ---------- building operations ----------

def rsa_op(client, ad_group_rn, variant):
    copy = PLAN["copy"][variant]
    op = client.get_type("MutateOperation")
    aga = op.ad_group_ad_operation.create
    aga.ad_group = ad_group_rn
    aga.status = client.enums.AdGroupAdStatusEnum.ENABLED
    aga.ad.final_urls.append(PLAN["landing"]["default"])
    aga.ad.responsive_search_ad.headlines.extend(headline_assets(client, copy["headlines"]))
    for d in copy["descriptions"]:
        a = client.get_type("AdTextAsset")
        a.text = d
        aga.ad.responsive_search_ad.descriptions.append(a)
    aga.ad.responsive_search_ad.path1 = "backer"
    aga.ad.responsive_search_ad.path2 = "nas-backup"
    return op


def name_headline(headlines):
    """The headline that names the software. Google's Free desktop software policy needs every ad to name it, so it is
    pinned to headline 1 and shows in every combination Google builds."""
    return next((h for h in headlines if h.startswith(PLAN["software_name"] + ":")), None)


def headline_assets(client, headlines):
    pin = name_headline(headlines)
    out = []
    for h in headlines:
        a = client.get_type("AdTextAsset")
        a.text = h
        if h == pin:
            a.pinned_field = client.enums.ServedAssetFieldTypeEnum.HEADLINE_1
        out.append(a)
    return out


def sync_name_pins(client, cfg):
    """Pin the software-name headline on managed ads made before pinning existed. Editing an ad sends it back to
    Google's review, which is what a Free desktop software certification needs once granted."""
    cid = cfg["customer_id"]
    pre = PLAN["managed_prefix"].replace("'", "")
    ops = []
    for r in query(client, cid, "SELECT ad_group_ad.ad.resource_name, ad_group_ad.ad.responsive_search_ad.headlines "
                                f"FROM ad_group_ad WHERE campaign.name LIKE '{pre}%' AND ad_group_ad.status != 'REMOVED' "
                                "AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'"):
        hs = r.ad_group_ad.ad.responsive_search_ad.headlines
        texts = [h.text for h in hs]
        pin = name_headline(texts)
        h1 = client.enums.ServedAssetFieldTypeEnum.HEADLINE_1
        if not pin or any(h.text == pin and h.pinned_field == h1 for h in hs):
            continue
        op = client.get_type("MutateOperation")
        ad = op.ad_operation.update
        ad.resource_name = r.ad_group_ad.ad.resource_name
        ad.responsive_search_ad.headlines.extend(headline_assets(client, texts))
        op.ad_operation.update_mask.paths.append("responsive_search_ad.headlines")
        ops.append(op)
    if not ops:
        log("name pin: all ads pinned")
        return
    mutate(client, cid, ops, validate_only=not cfg["live"])
    log("name pin: ads updated, back in review" if cfg["live"] else "name pin: validated (dry run)")


def status_op(client, kind, rn, status):
    from google.api_core import protobuf_helpers
    op = client.get_type("MutateOperation")
    sub = {"campaign": op.campaign_operation, "ad_group": op.ad_group_operation,
           "keyword": op.ad_group_criterion_operation, "ad": op.ad_group_ad_operation}[kind]
    obj = sub.update
    obj.resource_name = rn
    enum = {"campaign": client.enums.CampaignStatusEnum, "ad_group": client.enums.AdGroupStatusEnum,
            "keyword": client.enums.AdGroupCriterionStatusEnum, "ad": client.enums.AdGroupAdStatusEnum}[kind]
    obj.status = getattr(enum, status)
    client.copy_from(sub.update_mask, protobuf_helpers.field_mask(None, obj._pb))
    return op


def budget_op(client, budget_rn, amount):
    from google.api_core import protobuf_helpers
    op = client.get_type("MutateOperation")
    b = op.campaign_budget_operation.update
    b.resource_name = budget_rn
    b.amount_micros = int(round(amount * 100)) * 10_000
    client.copy_from(op.campaign_budget_operation.update_mask, protobuf_helpers.field_mask(None, b._pb))
    return op


def create_campaign_ops(client, cid, spec, countries, daily_cap, tmp):
    """Operations that create one campaign (PAUSED), its budget, targeting, negatives, ad groups, keywords and first two ads."""
    if spec["start_daily"] > daily_cap:
        raise SystemExit("refused: a campaign's starting budget is over the daily cap")
    for g in PLAN["geo"]:
        if g not in countries or g not in GEO:
            raise SystemExit("refused: plan targets a country that ADS_COUNTRIES does not allow")
    E = client.enums
    ops, new_ads = [], []
    budget_rn = f"customers/{cid}/campaignBudgets/{tmp()}"
    op = client.get_type("MutateOperation")
    b = op.campaign_budget_operation.create
    b.resource_name = budget_rn
    b.name = spec["name"] + " budget " + datetime.now(timezone.utc).strftime("%Y%m%d%H%M")
    b.amount_micros = int(spec["start_daily"] * MICRO)
    b.delivery_method = E.BudgetDeliveryMethodEnum.STANDARD
    b.explicitly_shared = False
    ops.append(op)

    camp_rn = f"customers/{cid}/campaigns/{tmp()}"
    op = client.get_type("MutateOperation")
    c = op.campaign_operation.create
    c.resource_name = camp_rn
    c.name = spec["name"]
    c.status = E.CampaignStatusEnum.PAUSED
    c.advertising_channel_type = E.AdvertisingChannelTypeEnum.SEARCH
    c.campaign_budget = budget_rn
    c.target_spend.cpc_bid_ceiling_micros = int(PLAN["bidding"]["max_cpc"] * MICRO)
    c.network_settings.target_google_search = True
    c.network_settings.target_search_network = False
    c.network_settings.target_content_network = False
    c.network_settings.target_partner_search_network = False
    c.geo_target_type_setting.positive_geo_target_type = E.PositiveGeoTargetTypeEnum.PRESENCE
    c.final_url_suffix = PLAN["landing"]["final_url_suffix"]
    c.contains_eu_political_advertising = E.EuPoliticalAdvertisingStatusEnum.DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING
    ops.append(op)

    def crit():
        o = client.get_type("MutateOperation")
        o.campaign_criterion_operation.create.campaign = camp_rn
        return o, o.campaign_criterion_operation.create
    for g in PLAN["geo"]:
        o, cc = crit()
        cc.location.geo_target_constant = f"geoTargetConstants/{GEO[g]}"
        ops.append(o)
    o, cc = crit()
    cc.language.language_constant = f"languageConstants/{LANG[PLAN['language']]}"
    ops.append(o)
    if PLAN.get("exclude_mobile"):
        o, cc = crit()
        cc.device.type_ = E.DeviceEnum.MOBILE
        cc.bid_modifier = 0.0  # -100%: Backer is a Mac/PC download
        ops.append(o)
    for n in PLAN["negatives"]:
        o, cc = crit()
        cc.negative = True
        cc.keyword.text = n
        cc.keyword.match_type = E.KeywordMatchTypeEnum.PHRASE if " " in n else E.KeywordMatchTypeEnum.BROAD
        ops.append(o)

    for ag in spec["ad_groups"]:
        ag_rn = f"customers/{cid}/adGroups/{tmp()}"
        o = client.get_type("MutateOperation")
        g = o.ad_group_operation.create
        g.resource_name = ag_rn
        g.campaign = camp_rn
        g.name = ag["name"]
        g.status = E.AdGroupStatusEnum.ENABLED
        g.type_ = E.AdGroupTypeEnum.SEARCH_STANDARD
        g.ad_rotation_mode = E.AdGroupAdRotationModeEnum.ROTATE_FOREVER  # fair A/B split; rules.py picks winners
        ops.append(o)
        for text, match in ag["keywords"]:
            o = client.get_type("MutateOperation")
            k = o.ad_group_criterion_operation.create
            k.ad_group = ag_rn
            k.status = E.AdGroupCriterionStatusEnum.ENABLED
            k.keyword.text = text
            k.keyword.match_type = getattr(E.KeywordMatchTypeEnum, match)
            ops.append(o)
        for v in PLAN["experiments"][ag["experiment"]]["variants"][:2]:
            ops.append(rsa_op(client, ag_rn, v))
            new_ads.append(v)
    return ops, new_ads


# ---------- image assets (Search) ----------

IMAGE_MAX_BYTES = 5120 * 1024


def image_size(data):
    """(width, height) of a JPEG or PNG from its bytes, without an image library."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data[:2] == b"\xff\xd8":
        i = 2
        while i < len(data) - 9:
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                return int.from_bytes(data[i + 7:i + 9], "big"), int.from_bytes(data[i + 5:i + 7], "big")
            i += 2 + int.from_bytes(data[i + 2:i + 4], "big")
    raise ValueError("not a JPEG or PNG")


def image_kind(w, h):
    """'square' or 'landscape' if the size meets Google's Search image rules (1:1 from 300px, 1.91:1 from 600x314), else None."""
    if w == h and w >= 300:
        return "square"
    if w >= 600 and h >= 314 and abs(w / h - 1.91) <= 0.02:
        return "landscape"
    return None


def plan_images():
    """[(name, bytes)] for the plan's image files, refusing any that break Google's size or ratio rules."""
    out = []
    for f in PLAN.get("image_assets", {}).get("files", []):
        data = open(os.path.join(HERE, f["file"]), "rb").read()
        if len(data) > IMAGE_MAX_BYTES or not image_kind(*image_size(data)):
            raise SystemExit("refused: an image in the plan breaks Google's size or ratio rules")
        out.append((f["name"], data))
    return out


def image_ops(client, cid, camp_rn, images, tmp):
    """Operations that upload each image as an asset and link it to one campaign as an ad image."""
    E = client.enums
    ops = []
    for name, data in images:
        asset_rn = f"customers/{cid}/assets/{tmp()}"
        op = client.get_type("MutateOperation")
        a = op.asset_operation.create
        a.resource_name = asset_rn
        a.name = name
        a.type_ = E.AssetTypeEnum.IMAGE
        a.image_asset.data = data
        ops.append(op)
        op = client.get_type("MutateOperation")
        ca = op.campaign_asset_operation.create
        ca.campaign = camp_rn
        ca.asset = asset_rn
        ca.field_type = E.AssetFieldTypeEnum.AD_IMAGE
        ops.append(op)
    return ops


def sync_images(client, cfg, tmp):
    """Link the plan's images to each managed campaign that lacks them. Never fails the run: Google refuses image
    assets until the account qualifies, and that is logged, not raised."""
    cid = cfg["customer_id"]
    images = plan_images()
    if not images:
        return
    pre = PLAN["managed_prefix"].replace("'", "")
    camps = {r.campaign.name: r.campaign.resource_name for r in query(
        client, cid, f"SELECT campaign.name, campaign.resource_name FROM campaign WHERE campaign.name LIKE '{pre}%' AND campaign.status != 'REMOVED'")}
    linked = {}
    for r in query(client, cid, f"SELECT campaign.name, asset.name FROM campaign_asset WHERE campaign.name LIKE '{pre}%' "
                                f"AND campaign_asset.field_type = 'AD_IMAGE' AND campaign_asset.status != 'REMOVED'"):
        linked.setdefault(r.campaign.name, set()).add(r.asset.name)
    for name, rn in camps.items():
        missing = [(n, d) for n, d in images if n not in linked.get(name, set())]
        if not missing:
            log("images: campaign has them all")
            continue
        try:
            mutate(client, cid, image_ops(client, cid, rn, missing, tmp), validate_only=not cfg["live"])
            log("images: linked to campaign" if cfg["live"] else "images: validated (dry run)")
        except Exception as e:
            failure = getattr(e, "failure", None)
            codes = [str(err.error_code).split("\n")[0] for err in failure.errors] if failure else [type(e).__name__]
            log(f"images: not added yet (Google needs a 60+ day account with Search spend): {' '.join(codes)[:200]}")


def read_images(client, cid, st, today):
    """Per-image impressions and clicks across managed campaigns since the test start, or None if Google refuses."""
    since = st.get("start") or (today - timedelta(days=30)).isoformat()
    pre = PLAN["managed_prefix"].replace("'", "")
    try:
        out = {f["name"]: {"name": f["name"], "impressions": 0, "clicks": 0, "linked": False}
               for f in PLAN.get("image_assets", {}).get("files", [])}
        for r in query(client, cid, f"SELECT asset.name FROM campaign_asset WHERE campaign.name LIKE '{pre}%' "
                                    f"AND campaign_asset.field_type = 'AD_IMAGE' AND campaign_asset.status != 'REMOVED'"):
            if r.asset.name in out:
                out[r.asset.name]["linked"] = True
        for r in query(client, cid, f"SELECT asset.name, metrics.impressions, metrics.clicks FROM campaign_asset "
                                    f"WHERE campaign.name LIKE '{pre}%' AND campaign_asset.field_type = 'AD_IMAGE' "
                                    f"AND segments.date BETWEEN '{since}' AND '{today.isoformat()}'"):
            if r.asset.name in out:
                out[r.asset.name]["impressions"] += r.metrics.impressions
                out[r.asset.name]["clicks"] += r.metrics.clicks
        return list(out.values())
    except Exception:
        log("images: error reading results")
        return None


def image_report(images):
    if images is None:
        return ["", "Images", "  Could not read image results today."]
    if not any(i["linked"] for i in images):
        return ["", "Images", "  Not added yet: Google only accepts Search image assets once the account is 60+ days old "
                "with Search spend. The daily run keeps trying."]
    by_image, by_tag = rules.image_verdicts(PLAN, images)
    short = lambda n: n[len(PLAN["managed_prefix"]):] if n.startswith(PLAN["managed_prefix"]) else n
    fmt = lambda r: (f"{r['impressions']} impr, {r['clicks']} clicks, CTR "
                     + (f"{100 * r['ctr']:.1f}%" if r["ctr"] is not None else "-") + f": {r['verdict']}")
    L = ["", "Images: what works (CTR vs all other images)"]
    L += [f"  {short(r['label'])}: {fmt(r)}" for r in by_image]
    L += ["  By kind:"] + [f"    {r['label']}: {fmt(r)}" for r in by_tag]
    missing = [short(i["name"]) for i in images if not i["linked"]]
    if missing:
        L.append("  Not linked yet: " + ", ".join(missing))
    return L


def mutate(client, cid, ops, validate_only):
    svc = client.get_service("GoogleAdsService")
    req = client.get_type("MutateGoogleAdsRequest")
    req.customer_id = cid
    req.mutate_operations.extend(ops)
    req.validate_only = validate_only
    return svc.mutate(request=req)


# ---------- report ----------

def money(x):
    return f"${x:,.2f}"


def report(today, cfg, camps, groups, kws, ads, terms, total_spend, purchases, trials, actions, dropped, applied, notes, images=None):
    L = [f"Backer Google Ads, {today.isoformat()}", ""]
    if applied:
        mode = "LIVE: changes below were made."
    elif cfg["live"]:
        mode = "LIVE: no changes were needed today."
    else:
        mode = "DRY RUN: nothing was changed. Set ADS_LIVE=on to let it act."
    L.append(mode)
    cap_d = money(cfg["daily_cap"]) if cfg["daily_cap"] else "not set"
    cap_t = money(cfg["total_cap"]) if cfg["total_cap"] else "not set"
    L.append(f"Caps: {cap_d}/day, {cap_t} total. Spent so far: {money(total_spend)}. Trial downloads: {trials:g}. Purchases: {purchases:g}.")
    if purchases:
        L.append(f"Cost per purchase: {money(total_spend / purchases)} (scale only under {money(PLAN['targets']['cost_per_purchase_scale'])}).")
    L += [""] + notes
    L += ["", "Campaigns"]
    for c in camps:
        ctr = f"{100 * c['clicks'] / c['impressions']:.1f}%" if c["impressions"] else "-"
        L.append(f"  {c['name'][len(PLAN['managed_prefix']):]}: {c['status'].lower()}, budget {money(c['budget'])}/day, spent {money(c['cost'])}, "
                 f"{c['impressions']} impr, {c['clicks']} clicks, CTR {ctr}, {c['trials']:g} trials, {c['purchases']:g} purchases")
    L += ["", "Ad copy tests"]
    for g in groups:
        live = [a for a in ads if a["ad_group"] == g["id"]]
        if not live:
            continue
        L.append(f"  {g['name']}:")
        for a in live:
            ctr = f"{100 * a['clicks'] / a['impressions']:.1f}%" if a["impressions"] else "-"
            L.append(f"    {a['variant']} ({a['status'].lower()}): {a['impressions']} impr, CTR {ctr}, {a['trials']:g} trials")
    if PLAN.get("image_assets", {}).get("files"):
        L += image_report(images)
    L += ["", "Decisions" + ("" if applied else " (not applied)")]
    L += [f"  {a['op']}: {a['reason']}" for a in actions] or ["  none"]
    if dropped:
        L += ["", "Blocked by the daily cap"] + [f"  {a['op']}: {a['reason']}" for a in dropped]
    top = sorted(kws, key=lambda k: -k["cost"])[:10]
    if top:
        L += ["", "Top keywords by spend"] + [f"  {k['text']}: {money(k['cost'])}, {k['clicks']} clicks, {k['trials']:g} trials ({k['status'].lower()})" for k in top]
    if terms:
        L += ["", "Search terms, last 7 days (for negatives)"] + [f"  {t['term']}: {money(t['cost'])}, {t['clicks']} clicks, {t['conv']:g} conv" for t in terms]
    return "\n".join(L)


def email(subject, body):
    to = [a.strip() for a in os.environ.get("ADS_REPORT_TO", "").split(",") if a.strip()]
    if not to:
        log("report: no ADS_REPORT_TO, skipped")
        return
    try:
        import boto3
        boto3.client("sesv2", region_name=os.environ.get("AWS_REGION", "us-east-2")).send_email(
            FromEmailAddress=os.environ.get("ADS_REPORT_FROM", "Turtlebox Ads <dashboard@turtlebox.studio>"),
            Destination={"ToAddresses": to},
            Content={"Simple": {"Subject": {"Data": subject}, "Body": {"Text": {"Data": body}}}})
        log("report: sent")
    except Exception:
        log("report: error sending")


# ---------- commands ----------

def cmd_check(client, cfg):
    cid = cfg["customer_id"]
    acts = conversion_actions(client, cid)
    for k in ("trial", "purchase"):
        log(f"conversion action {k}: " + ("ok" if acts.get(k) == "ENABLED" else "missing"))
    log("daily cap: " + ("ok" if cfg["daily_cap"] else "missing"))
    log("total cap: " + ("ok" if cfg["total_cap"] else "missing"))
    log("live: " + ("on" if cfg["live"] else "off"))
    for line in policy_lines(client, cid):
        log(line)
    for line in serving_lines(client, cid):
        log(line)
    try:
        sync_name_pins(client, {**cfg, "live": False})  # validate only: check never changes the account
    except Exception as e:
        failure = getattr(e, "failure", None)
        codes = [str(err.error_code).split("\n")[0] for err in failure.errors] if failure else [type(e).__name__]
        log(f"name pin: validation failed: {' '.join(codes)[:200]}")
    return tracking_ready(acts)


def _names(values):
    return ", ".join(sorted({getattr(v, "name", str(v)).lower() for v in values})) or "none"


def serving_lines(client, cid):
    """Why managed campaigns, ad groups, ads and keywords are or are not serving: Google's status names only, plus how
    many keywords share each keyword status (no ids, money or traffic numbers, since the log is public)."""
    pre = PLAN["managed_prefix"].replace("'", "")
    where = f"WHERE campaign.name LIKE '{pre}%' AND campaign.status = 'ENABLED'"
    checks = [
        ("account", "SELECT customer.status FROM customer",
         lambda r: f"account: {r.customer.status.name.lower()}"),
        ("campaign", f"SELECT campaign.name, campaign.serving_status, campaign.primary_status, campaign.primary_status_reasons, "
                     f"campaign.bidding_strategy_type, campaign.bidding_strategy_system_status FROM campaign {where}",
         lambda r: f"campaign {r.campaign.name}: serving {r.campaign.serving_status.name.lower()}, "
                   f"status {r.campaign.primary_status.name.lower()} ({_names(r.campaign.primary_status_reasons)}), "
                   f"bidding {r.campaign.bidding_strategy_type.name.lower()} {r.campaign.bidding_strategy_system_status.name.lower()}"),
        ("ad group", f"SELECT ad_group.name, ad_group.primary_status, ad_group.primary_status_reasons FROM ad_group "
                     f"{where} AND ad_group.status = 'ENABLED'",
         lambda r: f"ad group {r.ad_group.name}: {r.ad_group.primary_status.name.lower()} ({_names(r.ad_group.primary_status_reasons)})"),
        ("ad", f"SELECT ad_group.name, ad_group_ad.primary_status, ad_group_ad.primary_status_reasons FROM ad_group_ad "
               f"{where} AND ad_group_ad.status = 'ENABLED'",
         lambda r: f"ad in {r.ad_group.name}: {r.ad_group_ad.primary_status.name.lower()} ({_names(r.ad_group_ad.primary_status_reasons)})"),
    ]
    out = []
    for label, gaql, fmt in checks:
        try:
            out += sorted({fmt(r) for r in query(client, cid, gaql)}) or [f"{label}: none enabled"]
        except Exception as e:
            out.append(f"{label}: could not read ({type(e).__name__})")
    try:
        counts = {}
        for r in query(client, cid, "SELECT ad_group_criterion.system_serving_status, ad_group_criterion.approval_status, "
                                    "ad_group_criterion.primary_status, ad_group_criterion.primary_status_reasons "
                                    f"FROM ad_group_criterion {where} AND ad_group_criterion.type = 'KEYWORD' "
                                    "AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status = 'ENABLED'"):
            c = r.ad_group_criterion
            key = (f"{c.system_serving_status.name.lower()}, {c.approval_status.name.lower()}, "
                   f"{c.primary_status.name.lower()} ({_names(c.primary_status_reasons)})")
            counts[key] = counts.get(key, 0) + 1
        out += [f"keywords: {n} x {k}" for k, n in sorted(counts.items())] or ["keywords: none enabled"]
    except Exception as e:
        out.append(f"keywords: could not read ({type(e).__name__})")
    return out


def policy_lines(client, cid):
    """One line per enabled managed ad with a policy limit: its ad group, variant and the policy topics (no ids)."""
    pre = PLAN["managed_prefix"].replace("'", "")
    variants = load_state().get("ad_variants", {})
    out = []
    for r in query(client, cid, f"SELECT ad_group.name, ad_group_ad.resource_name, ad_group_ad.policy_summary.approval_status, "
                                f"ad_group_ad.policy_summary.policy_topic_entries FROM ad_group_ad "
                                f"WHERE campaign.name LIKE '{pre}%' AND ad_group_ad.status = 'ENABLED'"):
        ps = r.ad_group_ad.policy_summary
        topics = sorted({f"{e.topic} ({e.type_.name.lower()})" for e in ps.policy_topic_entries})
        if topics or ps.approval_status.name != "APPROVED":
            v = variants.get(r.ad_group_ad.resource_name, {}).get("variant", "unknown")
            out.append(f"policy: {r.ad_group.name} / {v}: {ps.approval_status.name.lower()}: {', '.join(topics) or 'no topic given'}")
    return out


def cmd_sync(client, cfg):
    cid = cfg["customer_id"]
    if not cfg["daily_cap"]:
        log("sync: no ADS_DAILY_CAP, nothing created")
        return
    st = load_state()
    have = {r.campaign.name for r in query(client, cid, "SELECT campaign.name FROM campaign WHERE campaign.status != 'REMOVED'")}
    counter = [0]

    def tmp():
        counter[0] -= 1
        return counter[0]
    for spec in PLAN["campaigns"]:
        if not in_phase(spec):
            log(f"sync: campaign waits for phase {spec['phase']}, skipped")
            continue
        if spec["name"] in have:
            log("sync: campaign exists, skipped")
            continue
        ops, new_ads = create_campaign_ops(client, cid, spec, cfg["countries"], cfg["daily_cap"], tmp)
        resp = mutate(client, cid, ops, validate_only=not cfg["live"])
        if cfg["live"]:
            ad_rns = [r.ad_group_ad_result.resource_name for r in resp.mutate_operation_responses if r.ad_group_ad_result.resource_name]
            for rn, v in zip(ad_rns, new_ads):
                st.setdefault("ad_variants", {})[rn] = {"variant": v, "since": date.today().isoformat()}
            log("sync: campaign created (paused)")
        else:
            log("sync: campaign validated (dry run)")
        counter[0] = 0
    save_state(st)
    sync_name_pins(client, cfg)
    sync_images(client, cfg, tmp)


def apply(client, cid, actions, camps, groups, ads, st, today):
    ops, new = [], []
    by_id = {c["id"]: c for c in camps}
    for a in actions:
        if a["op"] not in ALLOWED_OPS:
            raise SystemExit("refused: unknown action")
        if a["op"] == "pause_all":
            for c in camps:
                if c["status"] == "ENABLED":
                    ops.append(status_op(client, "campaign", c["id"], "PAUSED"))
                    st.setdefault("paused_by_rule", []).append(c["id"])
        elif a["op"] == "pause_campaign":
            ops.append(status_op(client, "campaign", a["id"], "PAUSED"))
            st.setdefault("paused_by_rule", []).append(a["id"])
        elif a["op"] == "enable_campaign":
            ops.append(status_op(client, "campaign", a["id"], "ENABLED"))
            st.setdefault("ever_enabled", []).append(a["id"])
        elif a["op"] == "pause_keyword":
            ops.append(status_op(client, "keyword", a["id"], "PAUSED"))
        elif a["op"] == "pause_ad_group":
            ops.append(status_op(client, "ad_group", a["id"], "PAUSED"))
        elif a["op"] == "pause_ad":
            ops.append(status_op(client, "ad", a["id"], "PAUSED"))
        elif a["op"] == "new_ad":
            ops.append(rsa_op(client, a["ad_group"], a["variant"]))
            new.append(a["variant"])
        elif a["op"] == "set_budget":
            ops.append(budget_op(client, by_id[a["id"]]["budget_rn"], a["amount"]))
            st["last_shift"] = today.isoformat()
    if not ops:
        return
    resp = mutate(client, cid, ops, validate_only=False)
    ad_rns = [r.ad_group_ad_result.resource_name for r in resp.mutate_operation_responses
              if r.ad_group_ad_result.resource_name and r.ad_group_ad_result.resource_name not in {x["id"] for x in ads}]
    for rn, v in zip(ad_rns, new):
        st.setdefault("ad_variants", {})[rn] = {"variant": v, "since": today.isoformat()}


def cmd_daily(client, cfg):
    cid = cfg["customer_id"]
    today = datetime.now(timezone.utc).date()
    st = load_state()
    notes = []
    acts = conversion_actions(client, cid)
    tracking_ok = tracking_ready(acts)
    if not tracking_ok:
        notes.append("Conversion tracking is not set up in Google Ads yet (GA4 purchase and trial_download imported as conversions), so nothing will be launched.")

    camps, groups, kws, ads, terms = read_account(client, cid, st, today)
    save_perf(client, cid, st, today)
    if not camps:
        notes.append("No Backer campaigns exist yet. The sync step creates them, paused.")

    # Launch: the first live run with caps and tracking turns on week-1 campaigns and starts the clock.
    launch = []
    if not st.get("start") and camps and tracking_ok and cfg["daily_cap"] and cfg["total_cap"]:
        for c in camps:
            spec = next((s for s in PLAN["campaigns"] if s["name"] == c["name"]), {})
            if c["status"] == "PAUSED" and spec.get("start_week", 1) == 1 and in_phase(spec):
                launch.append({"op": "enable_campaign", "id": c["id"], "reason": f"launch {c['name']}"})
        launch, dropped_launch = rules.cap_check(launch, camps, cfg["daily_cap"])
        if dropped_launch:
            notes.append("Some campaigns were not launched because their budgets would exceed the daily cap.")

    total_spend = sum(c["cost"] for c in camps) if st.get("start") else 0.0
    purchases = sum(c["purchases"] for c in camps)
    trials = sum(c["trials"] for c in camps)
    start = date.fromisoformat(st["start"]) if st.get("start") else None
    last_shift = date.fromisoformat(st["last_shift"]) if st.get("last_shift") else None
    if start:
        actions, dropped = rules.decide(PLAN, {
            "keywords": kws, "ad_groups": groups, "ads": ads, "campaigns": camps, "total_spend": total_spend,
            "purchases": purchases, "start": start, "last_shift": last_shift,
            "daily_cap": cfg["daily_cap"], "total_cap": cfg["total_cap"]}, today)
        # Belt and braces: any enabled campaign while a cap is missing gets paused.
        if (not cfg["daily_cap"] or not cfg["total_cap"]) and not any(a["op"] == "pause_all" for a in actions):
            actions, dropped = [{"op": "pause_all", "reason": "a spend cap is missing"}], []
    else:
        actions, dropped = launch, []

    applied = False
    if cfg["live"] and actions:
        apply(client, cid, actions, camps, groups, ads, st, today)
        applied = True
        if not st.get("start") and launch:
            st["start"] = today.isoformat()
            st.setdefault("ever_enabled", []).extend(a["id"] for a in launch)
    images = read_images(client, cid, st, today) if PLAN.get("image_assets", {}).get("files") else []
    body = report(today, cfg, camps, groups, kws, ads, terms, total_spend, purchases, trials, actions, dropped, applied, notes, images)
    subject = f"Backer ads {today.isoformat()}: {money(total_spend)} spent, {trials:g} trials, {purchases:g} sales" + ("" if cfg["live"] else " (dry run)")
    save_state(st, {"date": today.isoformat(), "spend": total_spend, "trials": trials, "purchases": purchases,
                    "actions": [a["op"] for a in actions], "applied": applied})
    if os.environ.get("ADS_PRINT_REPORT") == "1":  # local runs only; never set in public CI
        print(body)
    email(subject, body)
    log("daily: ok" + (" (live)" if applied else " (dry run)"))


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "daily"
    cfg = settings()
    client = client_or_none(cfg)
    if client is None:
        log("::warning title=Google Ads not connected::Add the GOOGLE_ADS_* secrets, including GOOGLE_ADS_CUSTOMER_ID_" + APP + " (see ads/README.md). Nothing was done.")
        return
    for attempt in range(3):
        try:
            if cmd == "check":
                cmd_check(client, cfg)
            elif cmd == "sync":
                cmd_sync(client, cfg)
            else:
                cmd_daily(client, cfg)
            return
        except SystemExit:
            raise
        except Exception as e:  # print the error type only; messages can include ids
            name = type(e).__name__
            if attempt == 2:
                failure = getattr(e, "failure", None)
                codes = [str(err.error_code).split("\n")[0] for err in failure.errors] if failure else []
                log(f"::error title=Google Ads run failed::{name} {' '.join(codes)[:300]}")
                sys.exit(1)
            time.sleep(20 * (attempt + 1))


if __name__ == "__main__":
    main()

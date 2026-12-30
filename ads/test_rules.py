"""python3 -m unittest discover -s ads  (offline: no Google or AWS calls)"""
import json, os, re, sys, unittest
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rules

PLAN = json.load(open(os.path.join(HERE, "plan.json")))
T = date(2027, 1, 20)
S = T - timedelta(days=10)


def camp(i, budget, cost=0, trials=0, purchases=0, status="ENABLED", fixed=False):
    return {"id": i, "name": i, "status": status, "budget": budget, "cost": cost, "trials": trials,
            "purchases": purchases, "fixed_budget": fixed, "clicks": 0, "impressions": 0}


class Plan(unittest.TestCase):
    def test_copy_limits(self):
        for name, c in PLAN["copy"].items():
            self.assertTrue(3 <= len(c["headlines"]) <= 15, name)
            self.assertTrue(2 <= len(c["descriptions"]) <= 4, name)
            for h in c["headlines"]:
                self.assertLessEqual(len(h), 30, h)
            for d in c["descriptions"]:
                self.assertLessEqual(len(d), 90, d)
            self.assertEqual(len(set(c["headlines"])), len(c["headlines"]))

    def test_every_ad_names_the_software(self):
        # Google's Free desktop software policy: every ad must name the software. run.py pins this headline first.
        for name, c in PLAN["copy"].items():
            self.assertEqual(sum(h.startswith(PLAN["software_name"] + ":") for h in c["headlines"]), 1, name)

    def test_experiments_and_names(self):
        for c in PLAN["campaigns"]:
            self.assertTrue(c["name"].startswith(PLAN["managed_prefix"]))
            for g in c["ad_groups"]:
                for v in PLAN["experiments"][g["experiment"]]["variants"]:
                    self.assertIn(v, PLAN["copy"])

    def test_phase_one_fits_three_a_day(self):
        self.assertLessEqual(sum(c["start_daily"] for c in PLAN["campaigns"] if c.get("phase", 1) == 1), 3)

    def test_start_budgets_fit_ten_a_day(self):
        self.assertLessEqual(sum(c["start_daily"] for c in PLAN["campaigns"]), 10)

    def test_images_meet_google_rules(self):
        import run
        imgs = run.plan_images()
        kinds = [run.image_kind(*run.image_size(d)) for _, d in imgs]
        self.assertIn("square", kinds)
        self.assertIn("landscape", kinds)
        self.assertLessEqual(len(imgs), 20)
        self.assertEqual(len({n for n, _ in imgs}), len(imgs))
        for n, _ in imgs:
            self.assertTrue(n.startswith(PLAN["managed_prefix"]), n)

    def test_image_kind(self):
        import run
        self.assertEqual(run.image_kind(1200, 1200), "square")
        self.assertEqual(run.image_kind(1200, 628), "landscape")
        self.assertIsNone(run.image_kind(200, 200))
        self.assertIsNone(run.image_kind(1200, 900))
        png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + (640).to_bytes(4, "big") + (335).to_bytes(4, "big")
        self.assertEqual(run.image_size(png), (640, 335))
        with self.assertRaises(ValueError):
            run.image_size(b"GIF89a")

    def test_image_verdicts(self):
        names = [f["name"] for f in PLAN["image_assets"]["files"]]
        imgs = [{"name": n, "impressions": 2000, "clicks": 20} for n in names]
        imgs[0]["clicks"] = 80
        imgs[1]["clicks"] = 0
        by_image, by_tag = rules.image_verdicts(PLAN, imgs)
        v = {r["label"]: r["verdict"] for r in by_image}
        self.assertEqual(v[names[0]], "working")
        self.assertEqual(v[names[1]], "not working")
        self.assertEqual(v[names[2]], "no clear difference yet")
        self.assertEqual(by_image[0]["label"], names[0])
        self.assertIn("man", {r["label"] for r in by_tag})
        early = rules.image_verdicts(PLAN, [{"name": n, "impressions": 10, "clicks": 1} for n in names])[0]
        self.assertTrue(all(r["verdict"] == "too early" for r in early))

    def test_image_report(self):
        import run
        names = [f["name"] for f in PLAN["image_assets"]["files"]]
        none_linked = [{"name": n, "impressions": 0, "clicks": 0, "linked": False} for n in names]
        self.assertIn("Not added yet", "\n".join(run.image_report(none_linked)))
        self.assertIn("Could not read", "\n".join(run.image_report(None)))
        linked = [dict(i, linked=True, impressions=500, clicks=5) for i in none_linked]
        text = "\n".join(run.image_report(linked))
        self.assertIn("By kind", text)
        self.assertIn("CTR 1.0%", text)

    def test_every_image_has_tags(self):
        for f in PLAN["image_assets"]["files"]:
            self.assertTrue(f.get("tags"), f["file"])

    def test_no_billing_or_account_services(self):
        src = open(os.path.join(HERE, "run.py")).read() + open(os.path.join(HERE, "rules.py")).read()
        code = "\n".join(l for l in src.splitlines() if not l.strip().startswith(("#", '"""', "*")))
        for bad in ["Billing", "AccountBudget", "PaymentsAccount", "CustomerUserAccess", "CustomerClientLink",
                    "CustomerManagerLink", "CreateCustomerClient", "Invoice", "customer_operation"]:
            self.assertNotIn(bad, code, bad)


class Stops(unittest.TestCase):
    def test_keyword_spend(self):
        k = [{"id": "k1", "status": "ENABLED", "cost": 5.2, "clicks": 4}, {"id": "k2", "status": "ENABLED", "cost": 9, "trials": 1},
             {"id": "k3", "status": "ENABLED", "cost": 1, "clicks": 30}, {"id": "k4", "status": "PAUSED", "cost": 50}]
        ids = [a["id"] for a in rules.stop_rules(PLAN, k, [])]
        self.assertEqual(ids, ["k1", "k3"])

    def test_account(self):
        self.assertEqual(rules.account_rules(PLAN, 300, 0, T, S, 300)[0]["op"], "pause_all")
        self.assertEqual(rules.account_rules(PLAN, 10, 0, T, S, None)[0]["op"], "pause_all")
        self.assertEqual(rules.account_rules(PLAN, 10, 0, S + timedelta(days=21), S, 300)[0]["op"], "pause_all")
        self.assertEqual(rules.account_rules(PLAN, 100, 0, T, S, 300)[0]["op"], "pause_all")
        self.assertEqual(rules.account_rules(PLAN, 120, 4, T, S, 300)[0]["op"], "pause_all")  # $30 per sale
        self.assertEqual(rules.account_rules(PLAN, 120, 10, T, S, 300), [])  # $12 per sale: keep learning
        self.assertEqual(rules.account_rules(PLAN, 50, 0, T, S, 300), [])


class AB(unittest.TestCase):
    def ad(self, i, impr, clicks, trials=0, since=S):
        return {"id": i, "ad_group": "g", "status": "ENABLED", "variant": i, "impressions": impr, "clicks": clicks, "trials": trials, "since": since}

    def test_needs_data(self):
        self.assertIsNone(rules.ab_decide(PLAN, self.ad("a", 200, 10), self.ad("b", 900, 90), T))

    def test_clear_winner(self):
        a, b = self.ad("a", 1000, 20), self.ad("b", 1000, 60)
        self.assertIs(rules.ab_decide(PLAN, a, b, T), a)

    def test_too_early(self):
        a, b = self.ad("a", 1000, 20, since=T - timedelta(days=3)), self.ad("b", 1000, 60)
        self.assertIsNone(rules.ab_decide(PLAN, a, b, T))

    def test_tie_keeps_testing(self):
        self.assertIsNone(rules.ab_decide(PLAN, self.ad("a", 1000, 30), self.ad("b", 1000, 31), T))

    def test_rotation_queues_next(self):
        g = [{"id": "g", "name": "G", "status": "ENABLED", "experiment": "E1"}]
        ads = [self.ad("safety", 1000, 20), self.ad("ownership", 1000, 60)]
        acts = rules.copy_rules(PLAN, g, ads, T)
        self.assertEqual([(a["op"], a.get("variant", a.get("id"))) for a in acts], [("pause_ad", "safety"), ("new_ad", "ai")])

    def test_empty_group_gets_two(self):
        g = [{"id": "g", "name": "G", "status": "ENABLED", "experiment": "E1"}]
        self.assertEqual([a["variant"] for a in rules.copy_rules(PLAN, g, [], T)], ["safety", "ownership"])


class Budgets(unittest.TestCase):
    def test_never_over_cap(self):
        cs = [camp("core", 7, cost=30, trials=10), camp("alt", 2, cost=30, trials=0), camp("brand", 1, fixed=True)]
        acts = rules.budget_rules(PLAN, cs, 10, T, None)
        nb = {c["id"]: c["budget"] for c in cs}
        nb.update({a["id"]: a["amount"] for a in acts})
        self.assertLessEqual(sum(nb.values()), 10.0001)
        self.assertGreater(nb["core"], 7)
        self.assertGreaterEqual(nb["alt"], 1)

    def test_lowered_cap_scales_down(self):
        cs = [camp("core", 7), camp("brand", 1, fixed=True)]
        acts = rules.budget_rules(PLAN, cs, 5, T, None)
        nb = {c["id"]: c["budget"] for c in cs}
        nb.update({a["id"]: a["amount"] for a in acts})
        self.assertLessEqual(sum(nb.values()), 5.0001)

    def test_waits_between_shifts(self):
        cs = [camp("core", 7, cost=30, trials=10), camp("alt", 2, cost=30)]
        self.assertEqual(rules.budget_rules(PLAN, cs, 10, T, T - timedelta(days=1)), [])

    def test_cap_check_blocks_enable(self):
        cs = [camp("core", 9), camp("alt", 2, status="PAUSED")]
        kept, dropped = rules.cap_check([{"op": "enable_campaign", "id": "alt", "reason": ""}], cs, 10)
        self.assertEqual(kept, [])
        self.assertEqual(len(dropped), 1)

    def test_cap_check_blocks_raise(self):
        cs = [camp("core", 7), camp("brand", 1)]
        kept, _ = rules.cap_check([{"op": "set_budget", "id": "core", "amount": 9.5, "reason": ""}], cs, 10)
        self.assertEqual(kept, [])


class Decide(unittest.TestCase):
    def test_missing_cap_pauses(self):
        st = {"keywords": [], "ad_groups": [], "ads": [], "campaigns": [camp("core", 7)], "total_spend": 1, "purchases": 0,
              "start": S, "last_shift": None, "daily_cap": 10, "total_cap": None}
        acts, _ = rules.decide(PLAN, st, T)
        self.assertEqual(acts[0]["op"], "pause_all")


class Operations(unittest.TestCase):
    """Builds every kind of mutate operation with the real client library, offline, to catch field-name mistakes."""
    def test_build_ops(self):
        try:
            from google.ads.googleads.client import GoogleAdsClient
        except ImportError:
            self.skipTest("google-ads not installed")
        import run
        from google.oauth2.credentials import Credentials
        client = GoogleAdsClient(credentials=Credentials("x"), version=run.API, use_proto_plus=True)
        n = [0]

        def tmp():
            n[0] -= 1
            return n[0]
        for spec in PLAN["campaigns"]:
            ops, ads = run.create_campaign_ops(client, "123", spec, ["US"], 10, tmp)
            self.assertTrue(ops)
        rsa = run.rsa_op(client, "customers/1/adGroups/1", "safety").ad_group_ad_operation.create.ad.responsive_search_ad
        pinned = [h.text for h in rsa.headlines if h.pinned_field == client.enums.ServedAssetFieldTypeEnum.HEADLINE_1]
        self.assertEqual(pinned, ["Backer: Photo Backup to NAS"])
        run.status_op(client, "keyword", "customers/1/adGroupCriteria/1~2", "PAUSED")
        run.status_op(client, "campaign", "customers/1/campaigns/1", "ENABLED")
        op = run.budget_op(client, "customers/1/campaignBudgets/1", 3.333)
        self.assertEqual(op.campaign_budget_operation.update.amount_micros, 3330000)
        img = run.image_ops(client, "123", "customers/123/campaigns/-1", run.plan_images(), tmp)
        self.assertEqual(len(img), 2 * len(PLAN["image_assets"]["files"]))
        self.assertEqual(img[1].campaign_asset_operation.create.asset, img[0].asset_operation.create.resource_name)
        with self.assertRaises(SystemExit):
            run.create_campaign_ops(client, "123", PLAN["campaigns"][0], ["CA"], 10, tmp)
        with self.assertRaises(SystemExit):
            run.create_campaign_ops(client, "123", PLAN["campaigns"][0], ["US"], PLAN["campaigns"][0]["start_daily"] - 1, tmp)


if __name__ == "__main__":
    unittest.main()


class PerProductEnv(unittest.TestCase):
    def test_app_value_wins_then_shared(self):
        import importlib, sys
        sys.path.insert(0, HERE)
        run = importlib.import_module("run")
        old = dict(os.environ)
        try:
            for k in ["GOOGLE_ADS_CUSTOMER_ID", "GOOGLE_ADS_CUSTOMER_ID_BACKER", "ADS_TOTAL_CAP", "ADS_TOTAL_CAP_BACKER"]:
                os.environ.pop(k, None)
            os.environ["GOOGLE_ADS_CUSTOMER_ID"] = "111-222-3333"
            os.environ["ADS_TOTAL_CAP"] = "40"
            self.assertEqual(run.settings()["customer_id"], "1112223333")
            self.assertEqual(run.settings()["total_cap"], 40.0)
            os.environ["GOOGLE_ADS_CUSTOMER_ID_BACKER"] = "444-555-6666"
            os.environ["ADS_TOTAL_CAP_BACKER"] = "25"
            self.assertEqual(run.settings()["customer_id"], "4445556666")
            self.assertEqual(run.settings()["total_cap"], 25.0)
        finally:
            os.environ.clear(); os.environ.update(old)

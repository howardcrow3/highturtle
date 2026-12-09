import json, os, sys, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import perf  # noqa: E402

PLAN = json.load(open(os.path.join(HERE, "plan.json")))


class Perf(unittest.TestCase):
    def test_rows_group_by_day_and_ad_with_experiment_and_variant(self):
        g = next(ag for c in PLAN["campaigns"] for ag in c["ad_groups"] if ag.get("experiment"))
        rows = [
            {"date": "2026-12-14", "campaign_id": 11, "ad_group": g["name"], "ad_rn": "customers/1/adGroupAds/2~3", "ad_id": 3, "impressions": 100, "clicks": 4, "cost_micros": 3_250_000},
            {"date": "2026-12-14", "campaign_id": 11, "ad_group": g["name"], "ad_rn": "customers/1/adGroupAds/2~3", "ad_id": 3, "impressions": 20, "clicks": 1, "cost_micros": 750_000},
            {"date": "2026-12-15", "campaign_id": 11, "ad_group": "Not in plan", "ad_rn": "x", "ad_id": 9, "impressions": 5, "clicks": 0, "cost_micros": 0},
        ]
        items = perf.perf_items(PLAN, rows, {"customers/1/adGroupAds/2~3": {"variant": "safety"}})
        self.assertEqual([i["date"] for i in items], ["2026-12-14", "2026-12-15"])
        r = items[0]["rows"][0]
        self.assertEqual((r["campaign_id"], r["ad_id"], r["experiment"], r["variant"]), ("11", "3", g["experiment"], "safety"))
        self.assertEqual((r["impressions"], r["clicks"], r["cost_cents"]), (120, 5, 400))
        self.assertEqual(items[0]["channel"], "google")
        self.assertIsNone(items[1]["rows"][0]["experiment"])


    def test_today_is_written_even_with_nothing_served(self):
        items = perf.perf_items(PLAN, [], {}, "2026-12-08")
        self.assertEqual(items, [{"date": "2026-12-08", "channel": "google", "app": PLAN.get("app", ""), "rows": []}])
        self.assertEqual(perf.perf_items(PLAN, [], {}), [])


if __name__ == "__main__":
    unittest.main()

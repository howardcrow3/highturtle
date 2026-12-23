import unittest

import build_feed as b


def item(i, **over):
    d = {
        "PositionID": f"ID-{i}", "PositionTitle": f"IT Specialist {i}", "PositionURI": f"https://www.usajobs.gov/job/{i}",
        "ApplyURI": [f"https://www.usajobs.gov/job/{i}/apply"], "PositionLocationDisplay": "Washington, DC",
        "OrganizationName": "Bureau", "DepartmentName": "Department of Things",
        "PositionRemuneration": [{"MinimumRange": "90000", "MaximumRange": "120000.5", "RateIntervalCode": "PA", "Description": "Per Year"}],
        "PublicationStartDate": "2026-12-01T00:00:00.000", "ApplicationCloseDate": "2026-12-31T23:59:59.000",
        "JobCategory": [{"Name": "Information Technology", "Code": "2210"}],
        "PositionSchedule": [{"Name": "Full-time", "Code": "1"}],
        "UserArea": {"Details": {"JobSummary": "<p>Do   the\n work.</p>"}},
    }
    d.update(over)
    return {"MatchedObjectId": str(i), "MatchedObjectDescriptor": d}


def page(items, total):
    return {"SearchResult": {"SearchResultCountAll": total, "SearchResultItems": items}}


class Feed(unittest.TestCase):
    def test_trim_keeps_the_basics(self):
        j = b.trim(item(1))
        self.assertEqual(j["id"], "ID-1")
        self.assertEqual(j["apply"], "https://www.usajobs.gov/job/1/apply")
        self.assertEqual((j["pay_min"], j["pay_max"], j["pay_per"]), (90000.0, 120000.5, "Per Year"))
        self.assertEqual(j["posted"], "2026-12-01")
        self.assertEqual(j["closes"], "2026-12-31")
        self.assertEqual(j["summary"], "Do the work.")
        self.assertEqual(j["cats"], ["Information Technology"])

    def test_port_443_is_dropped_from_links(self):
        j = b.trim(item(7, PositionURI="https://www.usajobs.gov:443/job/7", ApplyURI=["https://www.usajobs.gov:443/job/7/apply?x=1"]))
        self.assertEqual(j["url"], "https://www.usajobs.gov/job/7")
        self.assertEqual(j["apply"], "https://www.usajobs.gov/job/7/apply?x=1")

    def test_trim_drops_items_without_a_link(self):
        self.assertIsNone(b.trim(item(2, PositionURI="")))
        self.assertIsNone(b.trim({}))

    def test_summary_is_clipped(self):
        j = b.trim(item(3, UserArea={"Details": {"JobSummary": "x" * 5000}}))
        self.assertEqual(len(j["summary"]), b.SUMMARY_CHARS)

    def test_pages_until_done_and_dedupes(self):
        calls = []

        def fake(params, key, email):
            calls.append(params["Page"])
            return page([item(i) for i in range(5)] if params["Page"] == 1 else [item(4), item(9)], 505 if len(calls) < 5 else 0)

        old = b.PER_PAGE
        b.PER_PAGE = 5
        try:
            feed = b.build("k", "e@x.test", fetch=fake, pause=0)
        finally:
            b.PER_PAGE = old
        self.assertEqual(calls[0], 1)
        ids = [j["id"] for j in feed["jobs"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertIn("ID-9", ids)

    def test_key_and_email_go_in_headers_not_the_url(self):
        seen = {}

        class R:
            def __enter__(s): return s
            def __exit__(s, *a): return False
            def read(s, *a): return b"{}"

        def fake_open(req, timeout=0):
            seen["url"], seen["headers"] = req.full_url, dict(req.header_items())
            return R()

        old = b.urllib.request.urlopen
        b.urllib.request.urlopen = fake_open
        try:
            b.fetch_page({"Page": 1}, "SECRETKEY", "me@x.test")
        finally:
            b.urllib.request.urlopen = old
        self.assertNotIn("SECRETKEY", seen["url"])
        self.assertEqual(seen["headers"]["Authorization-key"], "SECRETKEY")
        self.assertEqual(seen["headers"]["User-agent"], "me@x.test")


if __name__ == "__main__":
    unittest.main()

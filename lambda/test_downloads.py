"""Offline tests for the download counter's campaign tags: python3 -m unittest discover -s lambda"""
import os
import sys
import types
import unittest

BROWSER = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15"}

# downloads.py talks to AWS at import time; stub boto3 and its settings so the pure helpers can be tested.
for k, v in {"AWS_REGION": "us-east-2", "TABLE": "t", "BUCKET": "b", "CONTACT_LIST": "l", "FROM_ADDR": "a@b.c",
             "SITE": "https://turtlebox.studio", "LIST_SITE": "https://highturtle.com", "SECRET": "x"}.items():
    os.environ.setdefault(k, v)
calls = []


class _Ddb:
    def update_item(self, **kw):
        calls.append(kw)


boto3 = types.ModuleType("boto3")
boto3.client = lambda name, **kw: _Ddb()
boto3.session = types.SimpleNamespace(Config=lambda **kw: None)
sys.modules.setdefault("boto3", boto3)
exc = types.ModuleType("botocore.exceptions")
exc.ClientError = Exception
sys.modules.setdefault("botocore", types.ModuleType("botocore"))
sys.modules.setdefault("botocore.exceptions", exc)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import downloads  # noqa: E402


class AttrTests(unittest.TestCase):
    def test_tags_are_short_lowercase_ids(self):
        self.assertEqual(downloads.attr_tag("Synology Safety!"), "synology-safety")
        self.assertEqual(downloads.attr_tag("B3"), "b3")
        self.assertEqual(downloads.attr_tag("<script>alert(1)</script>"), "script-alert-1-script")
        self.assertEqual(len(downloads.attr_tag("x" * 200)), 40)
        self.assertEqual(downloads.attr_tag(None), "")

    def test_key(self):
        self.assertEqual(downloads.attr_key("reddit", "B3", "nas-safety"), "x:reddit|b3|nas-safety")
        self.assertEqual(downloads.attr_key("", "b4", ""), "x:direct|b4|")
        self.assertIsNone(downloads.attr_key(None, "", None))

    def test_counted_redirect_adds_the_tag_counter(self):
        calls.clear()
        r = downloads.counted_redirect({"headers": BROWSER, "queryStringParameters": {
            "app": "backer", "os": "mac", "src": "ad", "ch": "google", "t": "123", "v": "456",
            "to": "https://github.com/howardcrow3/backer/releases/download/v1/Backer.dmg"}})
        self.assertEqual(r["statusCode"], 302)
        names = calls[0]["ExpressionAttributeNames"]
        self.assertEqual(names["#x"], "x:google|123|456")
        self.assertEqual(names["#s"], "src:ad")
        self.assertTrue(calls[0]["Key"]["pk"]["S"].startswith("dl#backer#"))

    def test_untagged_link_counts_apart_from_clicks(self):
        calls.clear()
        r = downloads.counted_redirect({"headers": BROWSER, "queryStringParameters": {"app": "backer", "os": "win", "to": "https://dl.turtlebox.studio/backer/x.exe"}})
        self.assertEqual(r["statusCode"], 302)
        self.assertEqual(calls[0]["ExpressionAttributeNames"]["#f"], "untagged")
        self.assertNotIn("#x", calls[0]["ExpressionAttributeNames"])

    def test_bots_and_head_requests_are_not_downloads(self):
        q = {"app": "backer", "os": "mac", "src": "ad", "ch": "reddit", "t": "b3", "v": "x", "to": "https://dl.turtlebox.studio/backer/x.dmg"}
        calls.clear()
        downloads.counted_redirect({"headers": {"User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)"}, "queryStringParameters": q})
        self.assertEqual(calls[0]["ExpressionAttributeNames"], {"#f": "bot"})
        calls.clear()
        downloads.counted_redirect({"queryStringParameters": q})  # no user agent: a script
        self.assertEqual(calls[0]["ExpressionAttributeNames"], {"#f": "bot"})
        calls.clear()
        r = downloads.counted_redirect({"headers": BROWSER, "requestContext": {"http": {"method": "HEAD"}}, "queryStringParameters": q})
        self.assertEqual(r["statusCode"], 302)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()

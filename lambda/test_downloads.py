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


sent, stored = [], {}


class _Ddb:  # stands in for every boto3 client (DynamoDB, SES, S3)
    def update_item(self, **kw):
        calls.append(kw)

    def put_item(self, **kw):
        stored[kw["Item"]["pk"]["S"]] = kw["Item"]

    def get_item(self, **kw):
        return {"Item": stored.get(kw["Key"]["pk"]["S"])}

    def send_email(self, **kw):
        sent.append(kw)

    def create_contact(self, **kw):
        pass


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
            "app": "backer", "os": "mac", "c": "1", "src": "ad", "ch": "google", "t": "123", "v": "456",
            "to": "https://github.com/howardcrow3/backer/releases/download/v1/Backer.dmg"}})
        self.assertEqual(r["statusCode"], 302)
        names = calls[0]["ExpressionAttributeNames"]
        self.assertEqual(names["#x"], "x:google|123|456")
        self.assertEqual(names["#s"], "src:ad")
        self.assertTrue(calls[0]["Key"]["pk"]["S"].startswith("dl#backer#"))

    def test_internal_browser_is_redirected_without_counting(self):
        calls.clear()
        r = downloads.counted_redirect({"headers": BROWSER, "queryStringParameters": {
            "app": "backer", "os": "mac", "src": "direct", "ch": "direct", "i": "1",
            "to": "https://dl.turtlebox.studio/backer/x.dmg"}})
        self.assertEqual(r["statusCode"], 302)
        self.assertEqual(calls, [])

    def test_untagged_link_counts_apart_from_clicks(self):
        calls.clear()
        r = downloads.counted_redirect({"headers": BROWSER, "queryStringParameters": {"app": "backer", "os": "win", "to": "https://dl.turtlebox.studio/backer/x.exe"}})
        self.assertEqual(r["statusCode"], 302)
        self.assertEqual(calls[0]["ExpressionAttributeNames"]["#f"], "untagged")
        self.assertNotIn("#x", calls[0]["ExpressionAttributeNames"])

    def test_tags_without_a_click_are_not_a_download(self):
        # What a link checker sends after opening a page from a video's description: every tag, but no c=1.
        calls.clear()
        downloads.counted_redirect({"headers": BROWSER, "queryStringParameters": {
            "app": "golden", "os": "mac", "src": "other", "ch": "youtube", "t": "learn-golden", "v": "build-a-budget",
            "to": "https://dl.turtlebox.studio/golden/x.dmg"}})
        self.assertEqual(calls[0]["ExpressionAttributeNames"]["#f"], "untagged")
        self.assertNotIn("#x", calls[0]["ExpressionAttributeNames"])

    def test_bots_and_head_requests_are_not_downloads(self):
        q = {"app": "backer", "os": "mac", "c": "1", "src": "ad", "ch": "reddit", "t": "b3", "v": "x", "to": "https://dl.turtlebox.studio/backer/x.dmg"}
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


PHONE = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"}


class ReminderTests(unittest.TestCase):
    def ask(self, body, headers=PHONE):
        from urllib.parse import urlencode
        return downloads.request_download({"headers": {**headers, "Accept": "application/json"}, "body": urlencode(body)})

    def test_phone_reminder_emails_a_link_back_to_the_tagged_page(self):
        calls.clear(); sent.clear(); stored.clear()
        r = self.ask({"email": "a@example.com", "app": "backer", "remind": "1", "source": "ad", "ch": "reddit", "t": "B3", "v": "nas-safety"})
        self.assertEqual(r["statusCode"], 200)
        self.assertEqual(len(sent), 1)
        self.assertIn("open this on your computer", sent[0]["Content"]["Simple"]["Subject"]["Data"])
        names = calls[0]["ExpressionAttributeNames"]
        self.assertEqual(names["#f"], "requested")
        self.assertEqual(names["#x"], "e:reddit|b3|nas-safety")
        self.assertEqual(names["#d"], "dev:requested:mobile")
        self.assertEqual(names["#s"], "src:ad")
        # The emailed link adds the address to the list (as the form says) and goes to the page with the tags.
        token = next(k for k in stored if k.startswith("d#"))[2:]
        calls.clear()
        g = downloads.get_download({"headers": BROWSER, "queryStringParameters": {"t": token}})
        self.assertEqual(g["statusCode"], 303)
        self.assertEqual(g["headers"]["location"], "https://turtlebox.studio/backer/?utm_source=reddit&utm_medium=reminder&utm_campaign=b3&utm_content=nas-safety#download")
        self.assertEqual(calls[0]["ExpressionAttributeNames"]["#d"], "dev:delivered:desktop")

    def test_reminder_only_for_apps_with_the_form_and_valid_email(self):
        calls.clear(); sent.clear()
        self.assertEqual(self.ask({"email": "a@example.com", "app": "nope", "remind": "1"})["statusCode"], 400)
        self.assertEqual(self.ask({"email": "not-an-email", "app": "backer", "remind": "1"})["statusCode"], 400)
        self.assertEqual(sent, [])

    def test_page_link_keeps_only_short_tags_on_our_site(self):
        link = downloads.page_link("backer", {"ch": "https://evil.example/x", "t": "", "v": None})
        self.assertTrue(link.startswith("https://turtlebox.studio/backer/?utm_source=https-evil.example-x&utm_medium=reminder"))
        self.assertTrue(link.endswith("#download"))

    def test_clicks_record_phone_or_computer(self):
        q = {"app": "backer", "os": "mac", "c": "1", "src": "ad", "to": "https://dl.turtlebox.studio/backer/x.dmg"}
        calls.clear()
        downloads.counted_redirect({"headers": PHONE, "queryStringParameters": q})
        self.assertEqual(calls[0]["ExpressionAttributeNames"]["#d"], "dev:clicked:mobile")
        calls.clear()
        downloads.counted_redirect({"headers": BROWSER, "queryStringParameters": q})
        self.assertEqual(calls[0]["ExpressionAttributeNames"]["#d"], "dev:clicked:desktop")


if __name__ == "__main__":
    unittest.main()

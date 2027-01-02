"""Turtlebox app downloads: email gate, emailed link, short-lived download URL, add to the shared list.

  POST /api/download   body: email, app. Sends an email with a download link.
                       With remind=1 (the "on your phone?" form on an app page; also ch, t, v campaign tags) the email
                       instead links back to the app's page, tags kept, to download it there on a computer.
  GET  /api/get?t=...  checks the link, adds the address to the High Turtle list, redirects to a 5-minute S3 URL
                       (or, for a reminder, to the app's page).

Apps live in a private S3 bucket as <app-slug>/<file>. The newest file under a slug is the one served.
Uses the same SES contact list as highturtle.com. Someone who unsubscribed earlier is not re-subscribed.
"""
import base64
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import time
from urllib.parse import parse_qs, quote, urlparse

import boto3
from botocore.exceptions import ClientError

REGION = os.environ["AWS_REGION"]
TABLE = os.environ["TABLE"]
BUCKET = os.environ["BUCKET"]
LIST_NAME = os.environ["CONTACT_LIST"]
FROM_ADDR = os.environ["FROM_ADDR"]
REPLY_TO = os.environ.get("REPLY_TO", "")
SITE = os.environ["SITE"].rstrip("/")
LIST_SITE = os.environ["LIST_SITE"].rstrip("/")   # where the unsubscribe page lives
SECRET = os.environ["SECRET"].encode()
CONFIG_SET = os.environ.get("CONFIG_SET", "")

ses = boto3.client("sesv2", region_name=REGION)
ddb = boto3.client("dynamodb", region_name=REGION)
s3 = boto3.client("s3", region_name=REGION, endpoint_url=f"https://s3.{REGION}.amazonaws.com",
                  config=boto3.session.Config(signature_version="s3v4", s3={"addressing_style": "virtual"}))

EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,60}$")
LINK_TTL = 7 * 24 * 3600
THROTTLE_SECONDS = 600
URL_SECONDS = 300
FUNNEL_TABLE = os.environ.get("FUNNEL_TABLE", "highturtle-funnel")
SOURCES = ("ad", "community", "direct", "other")
# Apps whose page has the "on your phone? email me a link" form, and the name the email uses.
REMIND_APPS = {"backer": "Backer"}


TAG_RE = re.compile(r"[^a-z0-9._-]+")
# Crawlers, link previews and scripts: never counted as a download.
BOT_RE = re.compile(r"bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|curl|wget|python|go-http|java/|headless|scan|monitor|^$", re.I)
# Phones and tablets, from the user agent only (nothing stored). iPads that ask for the desktop site count as desktop.
MOBILE_RE = re.compile(r"iPhone|iPod|iPad|Android|Mobile|Silk/|Kindle|BlackBerry|IEMobile|Opera Mini", re.I)


def device_of(event):
    """"mobile" or "desktop", for the dashboard's phone / computer split."""
    return "mobile" if MOBILE_RE.search(headers_of(event).get("user-agent", "")) else "desktop"


def attr_tag(value):
    """A campaign tag (channel, test or variant) as a short lower-case id; kept in step with tbAttr() in
    turtlebox/dlcount.py. Anything else is dropped, so a counter name can never carry free text."""
    return TAG_RE.sub("-", str(value or "").strip().lower()).strip("-")[:40]


def attr_key(channel, test, variant, prefix="x"):
    """Counter name for one channel / test / variant combination: "x:<channel>|<test>|<variant>" for a download click
    ("e:..." for a reminder email asked for on a phone), or None when the link carried no tags at all (older pages)."""
    ch, t, v = attr_tag(channel), attr_tag(test), attr_tag(variant)
    if not (ch or t or v):
        return None
    return f"{prefix}:{ch or 'direct'}|{t}|{v}"


def count_download(slug, field, source=None, os_name=None, attr=None, device=None):
    """Adds one to the anonymous per-app, per-UTC-day download counters the funnel dashboard reads
    (pk "dl#<app>#<YYYY-MM-DD>"). No email, token or IP is stored, only campaign tags from the page's own link.
    Never breaks a download if it fails."""
    try:
        names = {"#f": field}
        expr = "ADD #f :one"
        if source in SOURCES:
            names["#s"] = "src:" + source
            expr += ", #s :one"
        if os_name in ("mac", "win", "linux"):
            names["#o"] = "os:" + os_name
            expr += ", #o :one"
        if attr:
            names["#x"] = attr
            expr += ", #x :one"
        if device in ("mobile", "desktop"):
            names["#d"] = f"dev:{field}:{device}"
            expr += ", #d :one"
        ddb.update_item(
            TableName=FUNNEL_TABLE,
            Key={"pk": {"S": f"dl#{slug}#{time.strftime('%Y-%m-%d', time.gmtime())}"}},
            UpdateExpression=expr,
            ExpressionAttributeNames=names,
            ExpressionAttributeValues={":one": {"N": "1"}},
        )
    except Exception as e:  # noqa: BLE001 - counting is best effort
        print(json.dumps({"count_download": str(e)[:200]}))


def sign(email):
    return hmac.new(SECRET, ("unsub:" + email).encode(), hashlib.sha256).hexdigest()[:32]


def respond(status, body="", headers=None, ctype="application/json"):
    h = {"content-type": ctype, "cache-control": "no-store"}
    h.update(headers or {})
    return {"statusCode": status, "headers": h, "body": body}


def redirect(url):
    return respond(303, "", {"location": url})


def headers_of(event):
    return {k.lower(): v for k, v in (event.get("headers") or {}).items()}


def wants_json(event):
    return "application/json" in headers_of(event).get("accept", "")


def parse_body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    if "application/json" in headers_of(event).get("content-type", ""):
        try:
            return json.loads(raw)
        except ValueError:
            return {}
    return {k: v[0] for k, v in parse_qs(raw).items()}


def newest_object(slug):
    """Newest file under <slug>/, or None."""
    r = s3.list_objects_v2(Bucket=BUCKET, Prefix=slug + "/", MaxKeys=50)
    items = [o for o in r.get("Contents", []) if not o["Key"].endswith("/")]
    if not items:
        return None
    return max(items, key=lambda o: o["LastModified"])


def title_for(obj, slug):
    try:
        meta = s3.head_object(Bucket=BUCKET, Key=obj["Key"]).get("Metadata", {})
        if meta.get("title"):
            return meta["title"]
    except ClientError:
        pass
    return slug.replace("-", " ").capitalize()


def send_link(email, title, link, remind=False):
    unsub = f"{LIST_SITE}/api/unsubscribe?e={quote(email)}&s={sign(email)}"
    if remind:
        return send_reminder(email, title, link, unsub)
    text = (
        f"Here is your download: {title}\n\n{link}\n\n"
        "The link works for 7 days.\n\n"
        "You'll also get occasional news from High Turtle about new releases. "
        f"Unsubscribe any time: {unsub}\n\nTurtlebox\nhttps://turtlebox.studio\n"
    )
    body = f"""<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.6;color:#2e3033;max-width:32rem">
<p>Here is your download: <strong>{html.escape(title)}</strong></p>
<p><a href="{link}" style="display:inline-block;background:#17181a;color:#f6f6f5;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:3px">Download</a></p>
<p style="color:#66686b;font-size:14px">The link works for 7 days. If the button does not work, paste this into your browser:<br>{link}</p>
<p style="color:#66686b;font-size:14px">You'll also get occasional news from High Turtle about new releases. <a href="{unsub}" style="color:#2f5c8f">Unsubscribe</a> any time.</p></div>"""
    args = dict(
        FromEmailAddress=FROM_ADDR,
        Destination={"ToAddresses": [email]},
        Content={"Simple": {
            "Subject": {"Data": f"Your download: {title}", "Charset": "UTF-8"},
            "Body": {"Text": {"Data": text, "Charset": "UTF-8"}, "Html": {"Data": body, "Charset": "UTF-8"}},
            "Headers": [
                {"Name": "List-Unsubscribe", "Value": f"<{unsub}>"},
                {"Name": "List-Unsubscribe-Post", "Value": "List-Unsubscribe=One-Click"},
            ],
        }},
    )
    send(args)


def send(args):
    if REPLY_TO:
        args["ReplyToAddresses"] = [REPLY_TO]
    if CONFIG_SET:
        args["ConfigurationSetName"] = CONFIG_SET
    ses.send_email(**args)


def send_reminder(email, title, link, unsub):
    """The "on your phone?" email: a link back to the app's page, to open on the computer the app runs on."""
    text = (
        f"You asked us to send {title} to your computer.\n\n"
        f"Open this link on your Mac or Windows PC to download it and start the free trial:\n{link}\n\n"
        "The link works for 7 days.\n\n"
        "You'll also get occasional news from High Turtle about new releases. "
        f"Unsubscribe any time: {unsub}\n\nTurtlebox\nhttps://turtlebox.studio\n"
    )
    body = f"""<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.6;color:#2e3033;max-width:32rem">
<p>You asked us to send <strong>{html.escape(title)}</strong> to your computer.</p>
<p>Open this on your Mac or Windows PC to download it and start the free trial.</p>
<p><a href="{link}" style="display:inline-block;background:#17181a;color:#f6f6f5;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:3px">Get {html.escape(title)}</a></p>
<p style="color:#66686b;font-size:14px">The link works for 7 days. If the button does not work, paste this into your browser:<br>{link}</p>
<p style="color:#66686b;font-size:14px">You'll also get occasional news from High Turtle about new releases. <a href="{unsub}" style="color:#2f5c8f">Unsubscribe</a> any time.</p></div>"""
    send(dict(
        FromEmailAddress=FROM_ADDR,
        Destination={"ToAddresses": [email]},
        Content={"Simple": {
            "Subject": {"Data": f"{title}: open this on your computer", "Charset": "UTF-8"},
            "Body": {"Text": {"Data": text, "Charset": "UTF-8"}, "Html": {"Data": body, "Charset": "UTF-8"}},
            "Headers": [
                {"Name": "List-Unsubscribe", "Value": f"<{unsub}>"},
                {"Name": "List-Unsubscribe-Post", "Value": "List-Unsubscribe=One-Click"},
            ],
        }},
    ))


def page_link(slug, data):
    """The app's own page with the visit's campaign tags, so a download from the reminder email still counts for
    the ad or post that brought the visitor. Only our own site and short tag ids, so it can't point anywhere else."""
    q = [("utm_source", attr_tag(data.get("ch")) or "direct"), ("utm_medium", "reminder")]
    if attr_tag(data.get("t")):
        q.append(("utm_campaign", attr_tag(data.get("t"))))
    if attr_tag(data.get("v")):
        q.append(("utm_content", attr_tag(data.get("v"))))
    return f"{SITE}/{slug}/?" + "&".join(f"{k}={quote(v)}" for k, v in q) + "#download"


def request_download(event):
    data = parse_body(event)
    as_json = wants_json(event)
    ok = (lambda: respond(200, json.dumps({"ok": True}))) if as_json else (lambda: redirect(SITE + "/download-sent.html"))
    bad = lambda code: respond(400, json.dumps({"ok": False, "error": code})) if as_json else redirect(SITE + "/download-problem.html")
    if (data.get("_gotcha") or "").strip():
        return ok()
    email = (data.get("email") or "").strip().lower()
    slug = (data.get("app") or "").strip().lower()
    if len(email) > 254 or not EMAIL_RE.match(email):
        return bad("invalid_email")
    if not SLUG_RE.match(slug):
        return bad("unknown_app")
    remind = (data.get("remind") or "").strip() in ("1", "true")
    if remind:
        if slug not in REMIND_APPS:
            return bad("unknown_app")
        obj, title = None, REMIND_APPS[slug]
    else:
        obj = newest_object(slug)
        if not obj:
            return bad("unknown_app")
        title = None
    now = int(time.time())
    try:
        ddb.put_item(
            TableName=TABLE,
            Item={"pk": {"S": "dt#" + hashlib.sha256((email + "|" + slug).encode()).hexdigest()}, "ttl": {"N": str(now + THROTTLE_SECONDS)}},
            ConditionExpression="attribute_not_exists(pk) OR #t < :now",
            ExpressionAttributeNames={"#t": "ttl"},
            ExpressionAttributeValues={":now": {"N": str(now)}},
        )
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return ok()
        raise
    token = secrets.token_urlsafe(24)
    item = {"pk": {"S": "d#" + token}, "email": {"S": email}, "app": {"S": slug}, "ttl": {"N": str(now + LINK_TTL)}}
    if remind:
        item["page"] = {"S": page_link(slug, data)}
    ddb.put_item(TableName=TABLE, Item=item)
    send_link(email, title or title_for(obj, slug), f"{SITE}/api/get?t={token}", remind)
    count_download(slug, "requested", (data.get("source") or "").strip().lower(), None,
                   attr_key(data.get("ch"), data.get("t"), data.get("v"), "e") if remind else None, device_of(event))
    return ok()


def get_download(event):
    token = ((event.get("queryStringParameters") or {}).get("t") or "").strip()
    if not token or len(token) > 100:
        return redirect(SITE + "/download-problem.html")
    item = ddb.get_item(TableName=TABLE, Key={"pk": {"S": "d#" + token}}).get("Item")
    if not item or int(item["ttl"]["N"]) < int(time.time()):
        return redirect(SITE + "/download-problem.html")
    email, slug = item["email"]["S"], item["app"]["S"]
    page = item.get("page", {}).get("S", "")
    obj = None if page else newest_object(slug)
    if not page and not obj:
        return redirect(SITE + "/download-problem.html")
    attrs = json.dumps({"source": "turtlebox:" + slug, "joinedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    try:
        ses.create_contact(ContactListName=LIST_NAME, EmailAddress=email, UnsubscribeAll=False, AttributesData=attrs)
    except ClientError as e:
        if e.response["Error"]["Code"] != "AlreadyExistsException":
            raise
    count_download(slug, "delivered", None, None, None, device_of(event))
    if page:
        return redirect(page)  # the reminder: the app's page, where the visit's Download click is counted as usual
    filename = obj["Key"].split("/")[-1]
    url = s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": BUCKET, "Key": obj["Key"], "ResponseContentDisposition": f'attachment; filename="{filename}"'},
        ExpiresIn=URL_SECONDS,
    )
    return redirect(url)


def counted_redirect(event):
    """GET /api/dl?app=<slug>&os=mac|win&to=<installer URL>[&src=ad|community|direct|other][&ch=&t=&v=][&c=1]: count, then
    redirect. ch, t and v are the channel, test and variant tags from the page (see turtlebox/dlcount.py).
    Only our own download hosts are allowed as targets, so this can't be used as an open redirect."""
    q = event.get("queryStringParameters") or {}
    slug = (q.get("app") or "").strip().lower()
    to = (q.get("to") or "").strip()
    u = urlparse(to)
    ours = u.scheme == "https" and not u.username and not u.port and (
        u.hostname == "dl.turtlebox.studio" or (u.hostname == "github.com" and u.path.startswith("/howardcrow3/")))
    if not ours or not SLUG_RE.match(slug) or len(to) > 600:
        return redirect(SITE + "/")
    # Only a click on one of our pages has c=1 (added by SRC_JS in turtlebox/dlcount.py at click time). src and the
    # other tags are on the link from page load, so they don't show a click: a link checker that opens the page like a
    # browser sends them too. Hits without c=1 (those, link previews, copied links) are counted apart as "untagged".
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    if method == "GET":
        src = (q.get("src") or "").strip().lower()
        if q.get("i") == "1":
            pass  # our own browser (turtlebox/gtag.py marks it): redirect without counting
        elif BOT_RE.search(headers_of(event).get("user-agent", "")):
            count_download(slug, "bot")
        elif q.get("c") != "1" or src not in SOURCES:
            count_download(slug, "untagged", None, (q.get("os") or "").strip().lower())
        else:
            count_download(slug, "clicked", src, (q.get("os") or "").strip().lower(),
                           attr_key(q.get("ch"), q.get("t"), q.get("v")), device_of(event))
    return {"statusCode": 302, "headers": {"Location": to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}, "body": ""}


def lambda_handler(event, context):
    http = event.get("requestContext", {}).get("http", {})
    method = http.get("method", "GET")
    path = event.get("rawPath", "/")
    if path.startswith("/api"):
        path = path[4:]
    try:
        if path == "/download" and method == "POST":
            return request_download(event)
        if path == "/get" and method == "GET":
            return get_download(event)
        if path == "/dl" and method in ("GET", "HEAD"):
            return counted_redirect(event)
    except Exception as e:
        print("error", type(e).__name__, str(e)[:300])
        return respond(500, "Something went wrong. Please try again.", ctype="text/plain")
    return respond(400, "Not found", ctype="text/plain")

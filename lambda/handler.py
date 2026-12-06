"""High Turtle subscriptions: signup, double opt-in confirmation, unsubscribe.

One Lambda function behind a function URL, reached through CloudFront at /api/*.
  POST /api/subscribe     save a pending signup and send the confirmation email
  GET  /api/confirm       confirm the address and add it to the SES contact list
  GET  /api/unsubscribe   show an unsubscribe button (so link scanners do not unsubscribe people)
  POST /api/unsubscribe   unsubscribe (also the RFC 8058 one-click target)
  GET  /api/join          buyers only: the "Send me product news" link in a license email shows a button
  POST /api/join          the button (adds the buyer), or the billing function reporting that the buyer ticked
                          Paddle's unchecked marketing-consent box at checkout (JSON, signed)
Storage: DynamoDB table for pending signups (expire after 48 hours), SES contact list for subscribers.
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
from urllib.parse import parse_qs, quote

import boto3
from botocore.exceptions import ClientError

REGION = os.environ["AWS_REGION"]
TABLE = os.environ["TABLE"]
LIST_NAME = os.environ["CONTACT_LIST"]
FROM_ADDR = os.environ["FROM_ADDR"]
SITE = os.environ["SITE"].rstrip("/")
SECRET = os.environ["SECRET"].encode()
CONFIG_SET = os.environ.get("CONFIG_SET", "")

ses = boto3.client("sesv2", region_name=REGION)
ddb = boto3.client("dynamodb", region_name=REGION)

EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")
PENDING_TTL = 48 * 3600
THROTTLE_SECONDS = 24 * 3600   # one confirmation per address per day
IP_WINDOW = 3600               # at most IP_MAX signups per visitor IP per hour
IP_MAX = 3
MIN_FILL_SECONDS = 2           # people take longer than this to type an address
MAX_FORM_AGE = 24 * 3600


def sign(email):
    return hmac.new(SECRET, ("unsub:" + email).encode(), hashlib.sha256).hexdigest()[:32]


def sign_join(email):
    """Signature for a buyer's "Send me product news" link. Only our billing function (which holds SECRET as
    NEWSLETTER_SECRET) can make one, and only sends it to the buyer's own address, so a click proves the mailbox."""
    return hmac.new(SECRET, ("join:" + email).encode(), hashlib.sha256).hexdigest()[:32]


APP_SLUG_RE = re.compile(r"^[a-z0-9-]{1,32}$")


def unsubscribe_url(email):
    return f"{SITE}/api/unsubscribe?e={quote(email)}&s={sign(email)}"


def respond(status, body="", headers=None, ctype="text/html; charset=utf-8"):
    h = {"content-type": ctype, "cache-control": "no-store"}
    h.update(headers or {})
    return {"statusCode": status, "headers": h, "body": body}


def redirect(path):
    return respond(303, "", {"location": SITE + path})


def page(title, heading, text, button=None):
    btn = button or f'<a class="btn" href="/">Back to High Turtle</a>'
    return respond(200, f"""<!doctype html>
<html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="color-scheme" content="light">
<title>{html.escape(title)} | High Turtle</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/styles.css?v=hc5"></head>
<body><header class="site-header"><div class="wrap bar"><a class="brand" href="/"><span class="brand-name">High Turtle</span></a></div></header>
<main class="simple wrap"><h1>{html.escape(heading)}</h1><p>{html.escape(text)}</p>{btn}</main></body></html>""")


def wants_json(event):
    h = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    return "application/json" in h.get("accept", "")


def parse_body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    h = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if "application/json" in h.get("content-type", ""):
        try:
            return json.loads(raw)
        except ValueError:
            return {}
    return {k: v[0] for k, v in parse_qs(raw).items()}


def contact_state(email):
    """Return 'subscribed', 'unsubscribed' or None."""
    try:
        c = ses.get_contact(ContactListName=LIST_NAME, EmailAddress=email)
    except ClientError as e:
        if e.response["Error"]["Code"] == "NotFoundException":
            return None
        raise
    return "unsubscribed" if c.get("UnsubscribeAll") else "subscribed"


def send_confirmation(email, token):
    link = f"{SITE}/api/confirm?t={token}"
    text = (
        "Confirm your email to join the High Turtle list.\n\n"
        f"{link}\n\n"
        "You are getting this because this address was entered in the signup form on highturtle.com. "
        "If that was not you, ignore this email: you will not be added and we will not write again.\n\n"
        "High Turtle LLC, 15790 Redmond Way #1171, Redmond, WA 98052, USA\nhttps://highturtle.com\n"
    )
    body = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Confirm your email</title></head><body>
<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.6;color:#2e3033;max-width:32rem">
<p>Confirm your email to join the High Turtle list.</p>
<p><a href="{link}" style="display:inline-block;background:#17181a;color:#f6f6f5;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:3px">Confirm my email</a></p>
<p style="color:#66686b;font-size:14px">If the button does not work, paste this into your browser:<br>{link}</p>
<p style="color:#66686b;font-size:14px">You are getting this because this address was entered in the signup form on highturtle.com. If that was not you, ignore this email: you will not be added and we will not write again.</p>
<p style="color:#66686b;font-size:13px">High Turtle LLC, 15790 Redmond Way #1171, Redmond, WA 98052, USA</p></div></body></html>"""
    args = dict(
        FromEmailAddress=FROM_ADDR,
        Destination={"ToAddresses": [email]},
        Content={"Simple": {
            "Subject": {"Data": "Confirm your email for High Turtle", "Charset": "UTF-8"},
            "Body": {"Text": {"Data": text, "Charset": "UTF-8"}, "Html": {"Data": body, "Charset": "UTF-8"}},
        }},
    )
    if CONFIG_SET:
        args["ConfigurationSetName"] = CONFIG_SET
    ses.send_email(**args)


def client_ip(event):
    h = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    ip = h.get("cloudfront-viewer-address", "").rsplit(":", 1)[0] or h.get("x-forwarded-for", "").split(",")[0]
    return (ip or event.get("requestContext", {}).get("http", {}).get("sourceIp", "")).strip()


def ip_allowed(ip, now):
    """Allow IP_MAX signups per visitor IP per hourly window (one slot item each, PutItem only)."""
    if not ip:
        return True
    window = now // IP_WINDOW
    base = hashlib.sha256(f"{ip}#{window}".encode()).hexdigest()
    for slot in range(IP_MAX):
        try:
            ddb.put_item(
                TableName=TABLE,
                Item={"pk": {"S": f"i#{base}#{slot}"}, "ttl": {"N": str((window + 2) * IP_WINDOW)}},
                ConditionExpression="attribute_not_exists(pk)",
            )
            return True
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return False


def bot_reason(data, now):
    """Why this post looks automated, or '' if it looks like a person using the page."""
    if (data.get("_gotcha") or "").strip():
        return "honeypot"
    if data.get("_js") != "1":
        return "no_js"  # posted straight to the endpoint, not through the page script
    try:
        started = int(data.get("_ts") or "0") // 1000
    except ValueError:
        return "bad_ts"
    if now - started < MIN_FILL_SECONDS:
        return "too_fast"
    if now - started > MAX_FORM_AGE:
        return "stale"
    return ""


def log_signup(outcome, email, ip):
    domain = email.rsplit("@", 1)[-1] if "@" in email else "-"
    iph = hashlib.sha256(ip.encode()).hexdigest()[:10] if ip else "-"
    print(f"signup {outcome} domain={domain} ip={iph}")


def subscribe(event):
    data = parse_body(event)
    ok = (lambda: respond(200, json.dumps({"ok": True}), ctype="application/json")) if wants_json(event) \
        else (lambda: redirect("/thanks.html"))
    now = int(time.time())
    ip = client_ip(event)
    raw_email = (data.get("email") or "").strip().lower()
    reason = bot_reason(data, now)
    if reason:
        log_signup("blocked:" + reason, raw_email, ip)
        return ok()  # bot: pretend it worked, send nothing
    if not ip_allowed(ip, now):
        log_signup("blocked:ip_rate", raw_email, ip)
        return ok()
    email = (data.get("email") or "").strip().lower()
    if len(email) > 254 or not EMAIL_RE.match(email):
        if wants_json(event):
            return respond(400, json.dumps({"ok": False, "error": "invalid_email"}), ctype="application/json")
        return page("Check the address", "That address doesn't look right.", "Check it and try again.",
                    '<a class="btn" href="/#signup">Try again</a>')
    # one confirmation email per address per ten minutes
    try:
        ddb.put_item(
            TableName=TABLE,
            Item={"pk": {"S": "t#" + hashlib.sha256(email.encode()).hexdigest()}, "ttl": {"N": str(now + THROTTLE_SECONDS)}},
            ConditionExpression="attribute_not_exists(pk) OR #t < :now",
            ExpressionAttributeNames={"#t": "ttl"},
            ExpressionAttributeValues={":now": {"N": str(now)}},
        )
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            log_signup("skipped:sent_today", email, ip)
            return ok()
        raise
    if contact_state(email) == "subscribed":
        log_signup("skipped:subscribed", email, ip)
        return ok()  # already on the list; say nothing so addresses cannot be probed
    token = secrets.token_urlsafe(24)
    ddb.put_item(TableName=TABLE, Item={
        "pk": {"S": "p#" + token}, "email": {"S": email}, "ttl": {"N": str(now + PENDING_TTL)},
    })
    try:
        send_confirmation(email, token)
    except ClientError as e:
        # SES sandbox: it only emails verified addresses. Keep the signup on a waiting list so
        # a confirmation can be sent once sending is open, and tell the visitor the truth.
        if e.response["Error"]["Code"] == "MessageRejected" and "not verified" in str(e):
            ddb.delete_item(TableName=TABLE, Key={"pk": {"S": "p#" + token}})
            ddb.put_item(TableName=TABLE, Item={
                "pk": {"S": "w#" + hashlib.sha256(email.encode()).hexdigest()}, "email": {"S": email},
                "ttl": {"N": str(now + 60 * 24 * 3600)}, "queuedAt": {"N": str(now)},
            })
            if wants_json(event):
                return respond(200, json.dumps({"ok": True, "queued": True}), ctype="application/json")
            return redirect("/waiting.html")
        raise
    log_signup("sent", email, ip)
    return ok()


def confirm(event):
    token = ((event.get("queryStringParameters") or {}).get("t") or "").strip()
    if not token or len(token) > 100:
        return redirect("/link-problem.html")
    item = ddb.get_item(TableName=TABLE, Key={"pk": {"S": "p#" + token}}).get("Item")
    if not item or int(item["ttl"]["N"]) < int(time.time()):
        return redirect("/link-problem.html")
    email = item["email"]["S"]
    attrs = json.dumps({"source": "website", "confirmedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    try:
        ses.create_contact(ContactListName=LIST_NAME, EmailAddress=email, UnsubscribeAll=False, AttributesData=attrs)
    except ClientError as e:
        if e.response["Error"]["Code"] != "AlreadyExistsException":
            raise
        ses.update_contact(ContactListName=LIST_NAME, EmailAddress=email, UnsubscribeAll=False, AttributesData=attrs)
    ddb.delete_item(TableName=TABLE, Key={"pk": {"S": "p#" + token}})
    print(f"confirmed domain={email.rsplit('@', 1)[-1]}")
    return redirect("/confirmed.html")


def unsubscribe(event, method):
    q = event.get("queryStringParameters") or {}
    email = (q.get("e") or "").strip().lower()
    sig = q.get("s") or ""
    if not email or not hmac.compare_digest(sig, sign(email)):
        return redirect("/link-problem.html")
    if method == "GET":
        action = f"/api/unsubscribe?e={quote(email)}&s={sig}"
        btn = f'<form method="POST" action="{html.escape(action)}"><button class="btn" type="submit">Unsubscribe</button></form>'
        return page("Unsubscribe", "Unsubscribe from High Turtle?",
                    f"{email} will stop receiving email from us.", btn)
    try:
        ses.update_contact(ContactListName=LIST_NAME, EmailAddress=email, UnsubscribeAll=True)
    except ClientError as e:
        if e.response["Error"]["Code"] != "NotFoundException":
            raise
    h = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if "text/html" in h.get("accept", ""):
        return redirect("/unsubscribed.html")
    return respond(200, "Unsubscribed", ctype="text/plain")


def add_buyer(email, app, via, resubscribe):
    """Put a buyer who explicitly opted in on the list, tagged source "purchase".
    Returns 'added', 'already' (already subscribed, original source kept) or 'unsubscribed' (left alone)."""
    state = contact_state(email)
    if state == "subscribed":
        return "already"
    if state == "unsubscribed" and not resubscribe:
        return "unsubscribed"
    attrs = {"source": "purchase", "via": via, "confirmedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    if app:
        attrs["app"] = app
    data = json.dumps(attrs)
    if state is None:
        try:
            ses.create_contact(ContactListName=LIST_NAME, EmailAddress=email, UnsubscribeAll=False, AttributesData=data)
            return "added"
        except ClientError as e:
            if e.response["Error"]["Code"] != "AlreadyExistsException":
                raise
    ses.update_contact(ContactListName=LIST_NAME, EmailAddress=email, UnsubscribeAll=False, AttributesData=data)
    return "added"


def join(event, method):
    """Buyers opting in. Consent is the buyer's own act each time: pressing the button on this page (reached
    from the link in their license email, so the mailbox is theirs), or ticking Paddle's unchecked
    marketing-consent box at checkout. A purchase alone never adds anyone."""
    if method == "POST" and wants_json(event):
        data = parse_body(event)
        email = str(data.get("email") or "").strip().lower()
        app = str(data.get("app") or "").strip().lower()
        sig = str(data.get("sig") or "")
        if not email or not hmac.compare_digest(sig, sign_join(email)) or len(email) > 254 or not EMAIL_RE.match(email):
            return respond(403, json.dumps({"ok": False}), ctype="application/json")
        app = app if APP_SLUG_RE.match(app) else ""
        # Paddle keeps a customer's consent, so a later purchase must not undo an unsubscribe.
        result = add_buyer(email, app, "checkout", resubscribe=False)
        print(f"join checkout {result} domain={email.rsplit('@', 1)[-1]} app={app or '-'}")
        return respond(200, json.dumps({"ok": True, "result": result}), ctype="application/json")

    q = event.get("queryStringParameters") or {}
    email = (q.get("e") or "").strip().lower()
    sig = q.get("s") or ""
    app = (q.get("a") or "").strip().lower()
    app = app if APP_SLUG_RE.match(app) else ""
    if not email or not hmac.compare_digest(sig, sign_join(email)):
        return redirect("/link-problem.html")
    if method == "GET":
        # A page with a button, not an instant opt-in: mail scanners open links, people press buttons.
        action = f"/api/join?e={quote(email)}&s={sig}" + (f"&a={app}" if app else "")
        btn = (f'<form method="POST" action="{html.escape(action)}"><button class="btn" type="submit">Yes, send me product news</button></form>'
               '<p style="margin-top:1.5rem;font-size:.9rem">A few emails a year about new apps and releases. '
               'Unsubscribe with one click in any of them. See our <a href="/privacy.html">privacy notice</a>.</p>')
        return page("Product news", "Get product news from High Turtle?",
                    f"We will send occasional news about Turtlebox apps and other High Turtle products to {email}. "
                    "Nothing changes unless you press the button.", btn)
    result = add_buyer(email, app, "email", resubscribe=True)
    print(f"join email {result} domain={email.rsplit('@', 1)[-1]} app={app or '-'}")
    return redirect("/confirmed.html")


def lambda_handler(event, context):
    http = event.get("requestContext", {}).get("http", {})
    method = http.get("method", "GET")
    path = event.get("rawPath", "/")
    if path.startswith("/api"):
        path = path[4:]
    try:
        if path == "/subscribe" and method == "POST":
            return subscribe(event)
        if path == "/confirm" and method == "GET":
            return confirm(event)
        if path == "/unsubscribe" and method in ("GET", "POST"):
            return unsubscribe(event, method)
        if path == "/join" and method in ("GET", "POST"):
            return join(event, method)
    except Exception as e:  # keep the real error in the logs, show a plain message
        print("error", type(e).__name__, str(e)[:300])
        return respond(500, "Something went wrong. Please try again.", ctype="text/plain")
    return respond(400, "Not found", ctype="text/plain")

# High Turtle feedback service

One endpoint that Backer, CeeVee, Golden and our websites post user feedback to:

```
POST https://feedback.turtlebox.studio/v1/feedback
GET  https://feedback.turtlebox.studio/v1/health
POST https://feedback.turtlebox.studio/v1/usage     # anonymous in-app usage, see USAGE.md
POST https://feedback.turtlebox.studio/v1/problem   # one failure in TimeBox, see PROBLEMS.md
```

Infrastructure as code in `template.yaml` (AWS SAM / CloudFormation, stack `highturtle-feedback`, us-east-2),
deployed by `.github/workflows/feedback-deploy.yml` on every push to `main` that touches `feedback/`, or by hand.

```
app / website ──HTTPS──> API Gateway HTTP API ──> Lambda highturtle-feedback ──> DynamoDB highturtle-feedback
                         (5 req/s, burst 20)      (Node 26, arm64)             └─> highturtle-feedback-limits (TTL)
```

## Request

```json
{
  "app": "backer",              // backer | ceevee | golden | highturtle-site | turtlebox-site  (required)
  "rating": 4,                  // whole number 1-5            (rating, message or both)
  "message": "Add a schedule",  // up to 5000 characters
  "category": "feature",        // feature | issue | praise | other | failed_file   (optional)
  "email": "me@example.com",    // optional; checked for a valid address format (max 254 chars)
  "anonymous": false,           // optional; true = the email is dropped and never stored
  "appVersion": "1.2.0",        // optional
  "platform": "macos",          // optional
  "locale": "en-US",            // optional
  "turnstile": "<token>"        // websites only, when Turnstile is on: the Cloudflare Turnstile widget's token
}
```

Response `201 {"id": "<uuid>", "createdAt": "2026-11-26T12:00:00.000Z"}`.
Errors are `{"error": "..."}` with 400 (bad input), 401 (bad signature), 403 (origin or app not allowed, or the
website human check failed), 409 (replayed request), 413 (body over 16 KB), 429 (over a limit: see "Spam protection").

## Stored record

| Field | |
|---|---|
| `id` | random UUID made by the server (partition key) |
| `createdAt` | server time, ISO 8601 UTC |
| `app` | which product the feedback is about |
| `rating`, `message`, `category`, `appVersion`, `platform`, `locale` | as sent |
| `email` | as sent, unless `anonymous` was true (then no email is stored at all) |
| `source` | `app` (signed) or `web` (website origin) |
| `status` | `new`, or `spam` for a link-heavy website message (see "Spam protection") |

Index `app-createdAt` lists one app's feedback newest first. IP addresses are not stored; the rate limiter
keeps a one-way hash of the IP for two hours only. The table has deletion protection and point-in-time recovery.

## Who can submit

**Desktop apps sign each request with a per-install key.** Each install makes its own Ed25519 key
(private half in the OS keychain) and sends:

```
x-ht-app: ceevee
x-ht-install: <64 hex, the install's public key = install id>
x-ht-timestamp: 1795694400
x-ht-signature: <128 hex Ed25519 signature over "<app>.<install>.<timestamp>.<raw body>">
```

The server checks the signature, a timestamp within 5 minutes, one use per signature, a 10 KB body cap, and
limits each install to 5 per hour and 20 per day (plus the per-IP limit). The install id is stored on the record
(`installId`). To block one install, add its id to `BLOCKED_INSTALLS` (comma-separated) in the Lambda environment.
The key is self-made, so this does not prove the app is genuine; the rate limits are what bound abuse.

**Shared app keys are retired.** Requests with `x-ht-app`/`x-ht-signature` but no `x-ht-install` get 401. The old SSM
parameter `/highturtle/feedback/app-keys` is deleted by the deploy workflow.

**Websites don't sign.** A browser can't keep a secret, so an unsigned request is accepted only when its
`Origin` is one of highturtle.com, highturtle.ai, turtlebox.studio (and `www.`). CORS is locked to the same list
plus the Tauri webview origins.

### The honest tradeoff

Nothing shipped to a user's computer can keep a secret. Someone determined can pull an app's key out of the
binary, and any HTTP client can fake an `Origin` header. So this keeps out casual and drive-by traffic (random
scanners, other sites' JavaScript, someone with curl), not a determined attacker. What limits the damage if a
key leaks or the origin check is spoofed:

- per-IP limit of 20 per hour and an API-wide cap of 5 requests/second (burst 20), so abuse can't run up the bill;
- strict validation and a 16 KB body limit, so junk can't be large;
- every install has its own key, so one abusive install is blocked alone (`BLOCKED_INSTALLS`) and nothing extracted
  from a build works for anyone else;
- a hidden honeypot field (`hp`) on web forms silently drops simple bots.

### Spam protection (2026-12-12)

| Check | Applies to | Limit |
|---|---|---|
| Proof of work: a signed challenge from `GET /v1/challenge` (SHA-256 puzzle, ~1 s in a browser, 30 min expiry, single use) solved by the page and sent as `pow` | websites, when `POW_KEY` is set (the deploy keeps it in SSM `/highturtle/feedback/pow-key`; on since 2026-12-13) | every submission |
| Cloudflare Turnstile token, verified server-side, hostname must match the page's origin | websites, when `TURNSTILE_SECRET` is set | every submission (optional extra, off: needs a Cloudflare account) |
| Per-IP | websites | 5 an hour |
| Per-IP | signed apps | 20 an hour |
| New install keys (never accepted before) per IP | signed apps | 3 a day |
| Per install | signed apps | 5 an hour, 20 a day |
| Daily ceiling across all IPs | websites / apps, counted separately | 200 / 1000 a day |
| Three or more links in subject + message | websites | stored with `status: "spam"` (dashboard hides it, triage skips it) |

An install key counts as "seen" for 90 days after one of its submissions is accepted, so keys refused by the new-install
limit cannot be registered from one IP and used from another. A website flood fills only the website ceiling, so in-app
feedback keeps working. AWS WAF is not used: it can't attach to an HTTP API without putting CloudFront in front.

The report forms on turtlebox.studio/backer, backer.live and ceevee.jobs fetch and solve the challenge in the background
(`backer/build.py` REPORT), so people see nothing. To turn proof of work off, set the SSM parameter to `off` and re-run the deploy.

**Turning Turnstile on (optional).** It is off until both halves exist, and the order matters (a secret without the widget on
the pages would refuse every website report):
1. In Cloudflare, Turnstile, add a widget (Managed mode) for hostnames `turtlebox.studio`, `backer.live`, `ceevee.jobs`.
2. Put its **site key** (public) in `backer/config.json` as `turnstile_site_key` and let the sites deploy. The report
   forms on turtlebox.studio/backer, backer.live and ceevee.jobs then show the widget, and the privacy notice mentions it.
3. Add its **secret key** as the GitHub Actions secret `TURNSTILE_SECRET` and re-run "Feedback service deploy".
To turn it off, delete the secret and re-run the deploy.

## Client code

- `client/feedback.js`: `sendFeedback(feedback)` for websites (no key). Desktop apps (Backer, CeeVee, Golden) carry their own
  per-install signing code.


### In-app UI spec

1. A "Send feedback" item in the app's Help menu / settings opens a small dialog.
2. Five tappable stars (optional), a category choice (Idea / Problem / Praise / Other), a text box
   (max 5000 chars, show a counter near the limit), an optional Email field and a "Send anonymously"
   checkbox (unchecked by default). Prefill Email from the signed-in account or license when there is one.
   When "Send anonymously" is checked, disable the Email field and send `anonymous: true` with no `email`.
   Check the address format before sending; the server checks it again.
3. Send is enabled once there is a rating or some text. Fill in `appVersion` and `platform` automatically.
4. On success show "Thanks, we read every one" and close. On 429 say "You've sent a lot of feedback
   recently, try again later". On a network error keep the text and offer Retry.
5. Never send anything without the user pressing Send.

Website forms add a visually hidden `<input name="hp" tabindex="-1" autocomplete="off">` and send its value as `hp`.

## Monday email notices (2026-12-13)

Golden's weekly recap is worked out on the person's computer. If they turn on "Email me on Mondays", the app asks this
service to send a plain "your weekly recap is ready" email. The email never carries a figure or any app data
(`src/notice.mjs`, table `highturtle-notices`, sent with SES as "Golden by Turtlebox" from account@turtlebox.studio, config
set `highturtle`). The branded HTML, plain text and link pages are in `src/notice-email.mjs`; keep them in step with the
licence email (`billing/src/golden-email.mjs`).

- `POST /v1/notice`, signed with the install key like feedback: `{"app":"golden","email":"...","action":"subscribe"|"send"|"stop","week":"YYYY-MM-DD"}` (week: the app's local Monday, optional).
  Answers `{"status": "pending" | "confirmed" | "unconfirmed" | "sent" | "already" | "stopped"}`.
- Double opt-in: `subscribe` sends one confirmation email (at most one per address per day); `send` only reaches confirmed
  addresses, at most once per address per week. Unconfirmed rows expire after 7 days.
- Every notice has a stop link (`GET /v1/notice/stop?t=`) and List-Unsubscribe one-click headers (`POST` to the same path).
- Limits: 3 subscribes and 3 sends per install per day, the signed-request per-IP limit, 2000 emails a day overall.
- The app never calls this in Private mode.

## Reading feedback

AWS console > DynamoDB > Tables > `highturtle-feedback` > Explore items (query index `app-createdAt` for one app).
Or from a terminal with AWS credentials:

```
aws dynamodb query --region us-east-2 --table-name highturtle-feedback --index-name app-createdAt \
  --key-condition-expression 'app = :a' --expression-attribute-values '{":a":{"S":"backer"}}' --no-scan-index-forward
```

## Cost

Everything is pay-per-use with nothing idle: HTTP API $1 per million requests, Lambda (arm64, 256 MB, ~50 ms)
and DynamoDB on-demand writes are fractions of a cent per thousand submissions, plus pennies for storage,
backups and 30-day logs. At 10,000 submissions a month the total is well under $1. The certificate and
SSM standard parameter are free.

## Tests

`npm test` (Node 26, no dependencies).

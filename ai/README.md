# Turtle AI service

Optional cloud AI for Golden and CeeVee. When a user picks **Turtle AI cloud** in an app, the app sends
model work here instead of to its built-in llama.cpp model; this service calls Amazon Bedrock and
streams the answer back. Backer has no AI features and does not use it.

```
app ──HTTPS──> ai.turtlebox.studio (Lambda Function URL, streaming) ──> Amazon Bedrock (us. profiles)
                     │
                     ├─ DynamoDB highturtle-ai-usage    credits per account per month, trial credits
                     ├─ DynamoDB highturtle-ai-limits   per-install rate limits, used signatures (TTL)
                     ├─ billing mirror (read only)      who has a Turtle AI subscription
                     └─ Secrets Manager highturtle/ai   session-token signing key
```

Plan and pricing: the "Turtle AI" plan document. Infrastructure: `template.yaml` (SAM, stack
`highturtle-ai`, us-east-2), deployed by `.github/workflows/ai-deploy.yml`.

## Plans and entitlement

| Plan | Paddle prices | Gives |
| --- | --- | --- |
| Turtle AI | Golden add-on, $9.97/month `pri_01m7h71ez1v1pen447723fmeje` and $99.97/year `pri_01m80z3yfw7nada5c72mp1an4j` (`GOLDEN_PLAID_PRICE_ID`, `GOLDEN_PLAID_ANNUAL`) | Plaid bank updates in Golden + 1,000 cloud credits a month, Golden only |
| Turtle AI for CeeVee | $4.97/month `pri_01m8j4c3byb4pfzczqvbz8c6ay` and $49.97/year `pri_01m8j4db5nr63ne855jrkadjc5`, on the CeeVee product (`TURTLE_AI_CEEVEE_PRICE_IDS`) | 1,000 cloud credits a month, CeeVee only |
| Trial | none | 100 credits, once per Paddle customer (a licence with no plan), or once per CeeVee install key with no licence yet (the 14-day trial) |

The account is the **Paddle customer id**. The service finds it from the app's licence:

- **Golden:** the licence token's `buyer` field is the customer id (signed, so it can be trusted).
- **CeeVee:** the activation token names the licence key; the key's row in `highturtle-ceevee-licenses`
  gives the transaction, and the transaction gives the customer.

Golden licences are checked by signature only (a refunded buyer keeps the trial at most; paid access always needs a
live subscription). Entitlement is read from the billing mirror on every session: a subscription in
`highturtle-billing-subscriptions` for that customer, granting access by the rule in
`billing/src/access.mjs` (active, trialing, past_due), with an item whose price is that app's own
Turtle AI price: Golden's prices count in Golden only, CeeVee's in CeeVee only.
Each add-on has its own 1,000 credits a month (buckets `<customer>#<month>` for Golden, `<customer>#ceevee#<month>` for CeeVee).

## Signing (every request)

The same per-install scheme as the feedback service. Each install has its own Ed25519 key pair; the
private half stays in the OS keychain. Every request carries:

```
x-ht-app:       golden | ceevee
x-ht-install:   <64 hex, the install's public key>
x-ht-timestamp: <unix seconds>
x-ht-signature: <128 hex Ed25519 signature over "<app>.<install>.<timestamp>.<raw body>">
```

Timestamps more than 5 minutes off and reused signatures are refused. Golden and CeeVee already have
this signer for feedback (`fin-license/src/feedback.rs`, `ceevee-license/src/feedback.rs`); reuse the
same key.

## Endpoints

Base URL `https://ai.turtlebox.studio`. JSON in and out unless noted. Errors are
`{"error_code": "...", "error": "plain English"}`.

### `POST /v1/session`

```json
{ "licence": "<Golden licence token, or CeeVee activation token; CeeVee may leave it out to start its install trial>", "appVersion": "1.4.0", "platform": "macos" }
```

`200`:

```json
{
  "token": "<bearer token, 1 hour>",
  "expiresAt": "2026-11-28T23:30:00Z",
  "plan": "turtle-ai" | "turtle-ai-ceevee" | "trial",
  "credits": { "used": 312, "limit": 1000, "resetsAt": "2026-12-01T00:00:00Z" }
}
```

The token is bound to the install key and the app. Renew a few minutes before `expiresAt`.

### `POST /v1/task` (one-shot, JSON answer)

Header `authorization: Bearer <token>` plus the signing headers.

```json
{
  "task": "golden.categorize",
  "prompt": "<the app's rendered task prompt>",
  "schema": { "...JSON Schema the answer must match..." },
  "quality": "standard" | "best"
}
```

`200`:

```json
{ "text": "{...model output...}", "model": "haiku", "usage": { "inputTokens": 812, "outputTokens": 94, "credits": 1 },
  "credits": { "used": 313, "limit": 1000, "resetsAt": "2026-12-01T00:00:00Z" } }
```

The server adds a fixed system prompt that says to answer with JSON matching `schema` only. It does
**not** validate the JSON: the apps keep their existing check-and-retry harness and treat a schema
failure exactly as they do for the local model.

### `POST /v1/chat` (streaming)

```json
{ "task": "golden.chat", "messages": [ { "role": "user", "content": "..." }, { "role": "assistant", "content": "..." } ],
  "system": "<optional app context, e.g. the household summary>", "quality": "standard" | "best" }
```

The response is `application/x-ndjson`, one JSON object per line:

```
{"type":"delta","text":"Restaurants came to "}
{"type":"delta","text":"$612 in October"}
{"type":"done","model":"haiku","usage":{"inputTokens":4021,"outputTokens":118,"credits":1},"credits":{"used":314,"limit":1000,"resetsAt":"..."}}
```

or, if something fails after streaming started, `{"type":"error","error_code":"...","error":"..."}` as the last line.

### `POST /v1/company-news`

Signing headers only: no session, plan or credits. CeeVee only for now. Passes a company's name and website to
BlackUmber, which holds the news search key and each app's monthly limit. Any other field is refused.

```json
{ "request_id": "<random UUID>", "name": "Orbit Labs", "website": "https://orbitlabs.com/", "months": 12, "max_stories": 5 }
```

`202 {"status":"working","retry_after":5}` until it is ready: send the same body again, which costs nothing. Then
`200 {"status":"ready","as_of","company":{"name","website","press_page"},"stories":[{"headline","summary","date","kind","sources":[{"title","outlet","url","date","from"}]}],"note"}`.

Limits: 10 new lookups a day per install and 150 a day in total (`429 NEWS_LIMIT`). BlackUmber's address is
`https://blackumber.com` unless the repository variable `COMPANY_NEWS_URL` says otherwise. BlackUmber's copy of the token comes from the secret
`highturtle/company-news`. Nothing is stored here and company names are not logged.

### `GET /v1/usage`

Bearer + signing headers. Returns `{ plan, credits }` for the settings meter.

### `GET /v1/health`

No auth. `{ "ok": true, "mode": "on" | "paid-only" | "off" }`. Apps check it before showing cloud as available.

## Tasks

Apps send a task name; the server picks the model and caps the output. Unknown tasks get `400 TASK`.

| Task | Model (standard / best) | Max output tokens |
| --- | --- | --- |
| `golden.chat`, `golden.whatif`, `golden.ask_route`, `golden.explain` | Haiku / Sonnet | 1,200 |
| `golden.categorize`, `golden.name_statement` | Nova Lite | 1,500 |
| `golden.suggest_assumptions` | Haiku / Sonnet | 1,200 |
| `ceevee.tailor_resume`, `ceevee.write_cover_letter` | Sonnet | 2,500 |
| `ceevee.import_resume`, `ceevee.extract_posting` | Haiku | 2,000 |
| `ceevee.score_match`, `ceevee.label_email`, `ceevee.draft_reply`, `ceevee.interview_questions`, `ceevee.interview_feedback`, `ceevee.chat` | Haiku / Sonnet | 1,200 |

A task's app prefix must match `x-ht-app`.

## Credits and limits

One credit = $0.001 of Bedrock cost, rounded up per request (minimum 1). Before a call the server
reserves the task's estimated worst case (refused with `402 CREDITS` if it would pass the cap) and then charges what
Bedrock actually reports, so a month can end a few credits over the cap but never by more than one request.

| Limit | Value | Error |
| --- | --- | --- |
| Monthly credits | 1,000 (paid), 50 once (trial) | `402 CREDITS` (apps fall back to local) |
| Trial pool | All trials together share 50,000 credits ($50) a month; set `TrialMonthlyCredits` in `template.yaml` | `402 CREDITS` (apps fall back to local) |
| No plan and trial used | | `402 NO_PLAN` |
| Request body | 200 KB; prompt or messages up to about 64 KB of text (32k estimated tokens) | `413 TOO_LARGE` |
| Per install | 10 requests a minute, 3 at once | `429 RATE` |
| Service mode `off` / `paid-only` | SSM `/highturtle/ai/mode` | `503 PAUSED` |
| Bad or missing signature | | `401 SIGNATURE` |
| Licence invalid or for another app; CeeVee licence revoked | | `403 LICENCE` |
| Token expired or for another install | | `401 TOKEN` (get a new session) |
| Model failed or timed out | | `502 MODEL` (apps fall back to local) |

## Privacy

Nothing is stored about the content: no prompts, replies or files, in DynamoDB or in logs. Logs hold
the account hash, task, model, token counts, latency and status. Bedrock model invocation logging is
off. Calls use US cross-region inference profiles only.

## Apps: what to build

Each app adds a cloud backend next to its llama.cpp one, chosen per feature by the AI setting
(local / cloud / off), and falls back to local on `402`, `429`, `502`, `503`, network errors and timeouts,
keeping what the user typed. UI per the mockups: a setup step and a Settings > AI tab, a consent
dialog the first time cloud is chosen, a local/cloud chip in chat, and the credit meter from
`/v1/usage`.

## Code and deploy

- `src/core.mjs`: all the logic (signing, licences, entitlement, credits, limits), no AWS imports.
  `src/handler.mjs` wires in DynamoDB, Bedrock (Converse / ConverseStream), SSM and Secrets Manager.
  `npm test` runs `test/ai.test.mjs` with in-memory stand-ins.
- `template.yaml` (stack `highturtle-ai`, us-east-2) and `cert.yaml` (stack `highturtle-ai-cert`, us-east-1, because
  CloudFront only takes certificates from there). CloudFront adds a secret `x-ht-origin` header, so the raw Function
  URL refuses requests that skip it.
- `.github/workflows/ai-deploy.yml` deploys on pushes to `main` that touch `ai/`, and on demand.
  The Turtle AI prices come from repository variables (`GOLDEN_PLAID_PRICE_ID`, `GOLDEN_PLAID_ANNUAL`,
  `TURTLE_AI_EXTRA_PRICE_IDS` for the old $100/year price, `TURTLE_AI_CEEVEE_PRICE_IDS`).
- Before the first deploy, model access for Claude Haiku 5.5, Claude Sonnet 5.5 and Nova Lite must be enabled in the
  Bedrock console (us-east-2), including Anthropic's one-time use-case form.
- Model ids and prices are defaults in `core.mjs` (`MODELS`). Override with Lambda environment variables
  `MODEL_<HAIKU|SONNET|NOVA>_ID` and `MODEL_<...>_PRICE="in,out"` (USD per million tokens) once the Bedrock pricing page
  is confirmed.
- Pause: set SSM `/highturtle/ai/mode` to `off` (everything) or `paid-only` (no trials). Takes effect within a minute.

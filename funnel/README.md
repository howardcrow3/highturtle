# Funnel dashboard (private)

https://highturtle.com/dashboard/ shows the whole path for every app in `turtlebox/apps.json`
(Backer, CeeVee, Golden, and any app added there later): site visits and ad clicks (Google Analytics 4, once it is
set up), download button clicks, checkouts opened, details entered, paid orders, renewals, revenue and refunds
(Paddle), active installs, trials, feature reach and install-week cohorts (anonymous in-app usage), and feedback.
The Feedback tab also counts files an app could not read, by kind and reason (`e:E_IMPORT_*` counters), and lists the
reports people sent about them (category `failed_file`, shown as "Failed statement").

**Privacy model.** Everything is joined as daily totals per app, never per person. No buyer, download, install or
feedback entry is linked to another. The snapshot holds counts and money totals only (a unit test checks it holds no
customer id, transaction id or email). Feedback is read with a projection that never includes the message or email.

**Our own activity is left out** (`src/team.mjs`). The team is everyone with dashboard access (owners from the
`DASHBOARD_ADMINS` secret plus the Access list). Their Paddle checkouts, orders, renewals, refunds and subscriptions
(matched by customer email) and their feedback (matched by email; the Feedback tab's "Show our own" brings it back) are
dropped, past and future. Browsers marked from the Access panel's "Exclude this browser" button (localStorage
`tb_internal` on turtlebox.studio, backer.live, ceevee.jobs, goldenplan.ai and timeboxai.co, set by the Google tag snippet in `turtlebox/gtag.py`)
send nothing to GA4, and their download clicks (`i=1` on `/api/dl`) and checkouts (`custom_data.internal`) aren't
counted. Anonymous in-app usage can't be told apart. Activity from before the browsers were marked can't be picked out, so owners and admins
can set a **Count from** date in the Access panel (`setting#countFrom` in the table): the Funnel tab shows nothing before
it, while the Experiments tab and ad spend keep the whole window.

## How it works

- `src/` is one Lambda (`highturtle-funnel`, stack `template.yaml`, us-east-2):
  - every 3 hours (and on "Refresh data") `collect.mjs` reads Paddle (key from Secrets Manager `highturtle/billing`),
    `highturtle-usage`, `highturtle-feedback` and the download counters, and stores one gzipped snapshot in
    `highturtle-funnel` (`snapshot#latest`). Each source can fail on its own; the page lists their status.
  - `/api/dashboard/*` on highturtle.com (CloudFront behavior -> function URL, set by `setup-cloudfront.sh`):
    `login`, `verify`, `me`, `data`, `refresh`, `logout`, `people`.
- Download counters: every Download button on turtlebox.studio and backer.live goes through
  `https://turtlebox.studio/api/dl?app=&os=&to=` (`lambda/downloads.py`), which adds one to `dl#<app>#<day>` and
  redirects to the installer. A coarse source (ad, community, direct, other) and the channel, test and variant tags are
  worked out in the page at click time (`turtlebox/dlcount.py`).
- Phone or computer (Dec 13): the downloads function counts `dev:<clicked|requested|delivered>:<mobile|desktop>` from
  the user agent (nothing stored per person), and GA4 visits come by `deviceCategory` (phones and tablets = mobile)
  with `engagedSessions`, so the dashboard shows visits on phones, engaged visits and downloads from phones. Phone
  visitors to the Backer page get an "email me the link" form (`remind=1` on `/api/download`); its requests are
  "Links emailed" (`requested`, and `e:<channel>|<test>|<variant>` per test), counted apart from downloads. The
  emailed link opens the Backer page with the same utm tags, so the later Download click on the computer still
  counts for the ad.
- Checkouts: Paddle.js creates a transaction when a checkout opens; it gets a customer when the buyer enters an
  email and is completed when paid. Every website checkout passes `custom_data` `{source, channel, test, variant}`;
  the By source table groups by `source`, the Experiments tab by the rest.
- Website visits and ad clicks: the existing GA4 property (measurement id G-CGE32J3G3E, loaded with gtag.js on
  turtlebox.studio) through the GA4 Data API (`ga4.mjs`). Sessions are mapped to an app by landing page
  (`/backer/`, `/golden/`, ...) or host (backer.live is Backer, which carries the same Google tag and consent banner as
  turtlebox.studio); paid channel groups count as ad clicks.
  To connect it (one time):
  1. Google Cloud console: in any project, enable the "Google Analytics Data API", create a service account and a
     JSON key for it.
  2. GA4 Admin > Property access management: add the service account's email as **Viewer**.
  3. GA4 Admin > Property details: copy the numeric **Property ID**.
  4. Add repository secrets `GA4_PROPERTY_ID` and `GA4_SERVICE_ACCOUNT_JSON` (the whole key file), then run
     "Funnel dashboard deploy". The key goes to Secrets Manager `highturtle/ga4`; it is never printed.

## Experiments tab: the funnel by channel, test and variant

`#experiments` lines up every stage for each link's tags, still as daily totals with nothing per person:

| Stage | Source | Tags come from |
|---|---|---|
| Ad impressions, clicks, cost (Google) | `ads#perf#<day>` items in `highturtle-funnel`, written daily by `ads/run.py` (`ads/perf.py`) | Google campaign id and ad id, mapped to the ad group's experiment and copy angle |
| Ad impressions, clicks, cost (Reddit) | `ads#perf#reddit#<day>` items, written every 3 hours by `src/reddit.mjs` (Reddit Ads API v3, last 14 days) | each ad's own link (`utm_campaign`, `utm_content`), else a test id such as `B3` in the campaign or ad group name; variant falls back to the ad's name |
| Visits | GA4 Data API (`ga4AttrRows`) | session source, campaign and manual ad content |
| Downloads | `/api/dl` counters `x:<channel>\|<test>\|<variant>` (`lambda/downloads.py`) | the page's own utm tags, added at click time by `tbAttr()` in `turtlebox/dlcount.py` |
| Checkouts, paid, net | Paddle transactions' `custom_data` `{source, channel, test, variant}` | the same tags, passed by the Buy buttons and the shared checkout page (`turtlebox/build.py`, `backer/build.py`) |

Tagging a link: `utm_source=<channel>&utm_campaign=<test id, e.g. B3>&utm_content=<variant>`. Tags are lower-cased and
cut to 40 characters of `a-z 0-9 . _ -`, the same in the browser, the counter and the dashboard. Google search ads need
no hand tagging: their `{campaignid}` and `{creative}` are mapped back through the ads job's perf rows.

Trials started (installs on their first trial day) and paid installs come from anonymous app usage and can't be split
by test, because the app never learns which link it was downloaded from; read those by install week on the Funnel tab.

**Adding a test, or another app's tests (CeeVee, Golden):** add an entry to `src/experiments.json` (id, app, name,
optional aliases, channel, metric, cap, weeks, decide) and push; the deploy picks it up. Another ad platform (Apple,
Meta) joins by writing `ads#perf#<channel>#<day>` items of the same shape and adding its name to `AD_CHANNELS` in
`src/collect.mjs`.

### Video views

The Videos tab shows each YouTube video's views, likes and comments, beside the site visits and downloads its description
links brought (`utm_source=youtube`, `utm_content=<slug>`). Channels come from `youtube/channels.json`, keyed by app.
Every 3 hours `src/youtube.mjs` stores the counts as `yt#<app>#<day>`. YouTube gives only the count so far, so views per
day start the day after it is connected. Views played on goldenplan.ai count too, and our own can't be told apart.

One-time setup, in the Google Cloud project that runs YouTube posting:

1. [Credentials](https://console.cloud.google.com/apis/credentials) > **Create credentials** > **API key**. Under API
   restrictions, pick **Restrict key** and only **YouTube Data API v3**. The key reads public numbers and can't post.
2. Add it as the repository secret `YOUTUBE_API_KEY`, then run "Funnel dashboard deploy". It goes to Secrets Manager
   `highturtle/youtube`.

A key can't list unlisted videos. Old cuts from before this was connected are in `earlier_cuts` in `channels.json`; any
video unlisted later stays counted by itself. One run uses about 4 of the 10,000 free units a day.

### Reddit Ads

Read-only (OAuth scope `adsread`): the function can't change campaigns, budgets or billing. One-time setup, owner only:

1. In Reddit Ads Manager (ads.reddit.com), open **Developer Applications** (left menu, under the business) and
   **Create App**: any name (e.g. `highturtle-dashboard`), About URL `https://highturtle.com`, Redirect URI exactly
   `https://highturtle.com/api/dashboard/reddit/callback`, your email as the contact. Copy the **App ID** and **Secret**.
2. GitHub repository secrets: `REDDIT_ADS_CLIENT_ID` (App ID) and `REDDIT_ADS_CLIENT_SECRET` (Secret). Optional:
   `REDDIT_ADS_ACCOUNT_ID` (the `a2_...` id at the top right of ads.reddit.com) if the Reddit user sees more than one
   ad account. Then run the "Funnel dashboard deploy" workflow; it stores them in Secrets Manager `highturtle/reddit-ads`.
3. On the dashboard's Experiments tab, click **Connect Reddit Ads** and approve on Reddit. The permanent refresh token
   goes into the same secret (and is replaced there if Reddit rotates it). Reddit shows up within a minute.

The status line "Reddit Ads" on the Funnel tab says if it is connected, has nothing served, or failed (for example a
revoked app: connect again). Tag Reddit ad links `utm_source=reddit&utm_campaign=<test>&utm_content=<variant>` so
downloads and sales line up with the spend.

## Read-only access for scripts and Claude sessions

`GET https://highturtle.com/api/dashboard/data` with the header `x-ht-read-token: <token>` returns the same snapshot
the dashboard shows (daily totals only). The token opens nothing else: not feedback, the newsletter list, Access or
Refresh, and it doesn't create a session. The sign-in and allow-list above are unchanged.

- Turn it on: make a token with `openssl rand -hex 32`, add it as the repository secret `DASHBOARD_READ_TOKEN`, and
  run "Funnel dashboard deploy". Only its SHA-256 reaches AWS (stack parameter `ReadTokenHash`, NoEcho).
- Rotate: change the secret and re-run the deploy; the old token stops working. Delete the secret and re-run to turn it off.
- Read it: `HT_DASHBOARD_READ_TOKEN=<token> node funnel/tools/report.mjs --app backer --since 2026-12-08`
  prints totals, the per test / channel / variant table and the daily funnel (`--json` for JSON, `--save file` keeps
  the raw snapshot). Claude cloud sessions need `highturtle.com` in the environment's allowed domains and the token as
  the environment variable `HT_DASHBOARD_READ_TOKEN`.

## Access

**What is protected, and where.** The dashboard pages are not on S3. CloudFront sends `/dashboard`, `/dashboard/*` and
`/api/dashboard/*` to the function (`setup-cloudfront.sh`), which checks the session cookie on every request
(`src/pages.mjs`): someone signed in with access gets the dashboard (`/dashboard` and `/dashboard/` both open it);
anyone else is sent to the site's log-in page (`/login.html?next=/dashboard/`, a static page), and the dashboard
script answers 404. All data comes from
`/api/dashboard/*`, which answers 401 without a live session. Nothing is hidden only by JavaScript. The page files live
in the repo's `dashboard/` folder; the deploy copies them into the function (`src/site/`, not committed). Every
High Turtle page has **Log in** at the right of the header (`assets/auth.js`). Logged in, the header shows **Dashboard**
and **Log out**, and after logging in people return to the page they were on. A readable `ht_in=1` hint cookie (no
secret) tells pages someone may be logged in, so anonymous visitors never call the function. Logging in only works on
highturtle.com (the Google redirect URI and the cookie belong to it), so on highturtle.ai the button goes there.

Sign-in is **Sign in with Google** (the same OAuth client as turtlebox.studio accounts, read from Secrets Manager
`highturtle/billing`; its Authorized redirect URIs must include `https://highturtle.com/api/dashboard/google/callback`)
or an emailed one-time link (15 minutes). Either way the email must have access; then an HttpOnly cookie (Path=/) lasts 30 days.

- **Owners** come from the `DASHBOARD_ADMINS` repository secret (comma-separated emails), so no address is in this
  public repo. Owners are always admins. Change the secret, then run the "Funnel dashboard deploy" workflow.
- **Admins** add or remove people (viewer or admin) in the dashboard's Access panel. Removing someone ends their
  sessions at once.

## Deploy

`.github/workflows/funnel-deploy.yml` runs on pushes to `funnel/**`, `dashboard/**` or `turtlebox/apps.json`: unit
tests, SAM deploy, CloudFront routes, a first snapshot (log shows only ok/error per source, since the logs are public), and a
signed-out smoke test.

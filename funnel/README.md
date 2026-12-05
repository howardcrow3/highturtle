# Funnel dashboard (private)

https://highturtle.com/dashboard/index.html shows the whole path for every app in `turtlebox/apps.json`
(Backer, CeeVee, Golden, and any app added there later): site visits and ad clicks (Google Analytics 4, once it is
set up), download button clicks, checkouts opened, details entered, paid orders, renewals, revenue and refunds
(Paddle), active installs, trials, feature reach and install-week cohorts (anonymous in-app usage), and feedback.

**Privacy model.** Everything is joined as daily totals per app, never per person. No buyer, download, install or
feedback entry is linked to another. The snapshot holds counts and money totals only (a unit test checks it holds no
customer id, transaction id or email). Feedback is read with a projection that never includes the message or email.

## How it works

- `src/` is one Lambda (`highturtle-funnel`, stack `template.yaml`, us-east-2):
  - every 3 hours (and on "Refresh data") `collect.mjs` reads Paddle (key from Secrets Manager `highturtle/billing`),
    `highturtle-usage`, `highturtle-feedback` and the download counters, and stores one gzipped snapshot in
    `highturtle-funnel` (`snapshot#latest`). Each source can fail on its own; the page lists their status.
  - `/api/dashboard/*` on highturtle.com (CloudFront behavior -> function URL, set by `setup-cloudfront.sh`):
    `login`, `verify`, `me`, `data`, `refresh`, `logout`, `people`.
- Download counters: every Download button on turtlebox.studio and backer.live goes through
  `https://turtlebox.studio/api/dl?app=&os=&to=` (`lambda/downloads.py`), which adds one to `dl#<app>#<day>` and
  redirects to the installer. A coarse source (ad, community, direct, other) is worked out in the page at click time
  (`turtlebox/dlcount.py`).
- Checkouts: Paddle.js creates a transaction when a checkout opens; it gets a customer when the buyer enters an
  email and is completed when paid. If the checkout passes `custom_data.source` (ad, community, direct, other), the
  By source table groups checkouts by it.
- Website visits and ad clicks: the existing GA4 property (measurement id G-CGE32J3G3E, in GTM-TZCX2QL8 on
  turtlebox.studio) through the GA4 Data API (`ga4.mjs`). Sessions are mapped to an app by landing page
  (`/backer/`, `/golden/`, ...) or host (backer.live is Backer); paid channel groups count as ad clicks.
  To connect it (one time):
  1. Google Cloud console: in any project, enable the "Google Analytics Data API", create a service account and a
     JSON key for it.
  2. GA4 Admin > Property access management: add the service account's email as **Viewer**.
  3. GA4 Admin > Property details: copy the numeric **Property ID**.
  4. Add repository secrets `GA4_PROPERTY_ID` and `GA4_SERVICE_ACCOUNT_JSON` (the whole key file), then run
     "Funnel dashboard deploy". The key goes to Secrets Manager `highturtle/ga4`; it is never printed.

## Access

Sign-in is **Sign in with Google** (the same OAuth client as turtlebox.studio accounts, read from Secrets Manager
`highturtle/billing`; its Authorized redirect URIs must include `https://highturtle.com/api/dashboard/google/callback`)
or an emailed one-time link (15 minutes). Either way the email must have access; then an HttpOnly cookie lasts 30 days.

- **Owners** come from the `DASHBOARD_ADMINS` repository secret (comma-separated emails), so no address is in this
  public repo. Owners are always admins. Change the secret, then run the "Funnel dashboard deploy" workflow.
- **Admins** add or remove people (viewer or admin) in the dashboard's Access panel. Removing someone ends their
  sessions at once.

## Deploy

`.github/workflows/funnel-deploy.yml` runs on pushes to `funnel/**` or `turtlebox/apps.json`: unit tests, SAM deploy,
CloudFront route, a first snapshot (log shows only ok/error per source, since the logs are public), and a
signed-out smoke test.

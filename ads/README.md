# Google Ads for Backer

Runs Backer's Google Search ads and copy experiments without day-to-day help, inside spend caps only Howard controls.

- `plan.json`: campaigns, ad groups, keywords, negatives, ad copy variants, experiments, stop and budget rules. No money caps.
- `rules.py`: the decisions (pause losers, pick A/B winners and start the next challenger, shift budget, stop rules). Pure, tested.
- `run.py`: talks to the Google Ads API (v26), applies decisions, emails the report.
- `.github/workflows/ads.yml`: runs daily at 7:15 AM Pacific, and on demand (`check`, `sync`, `daily`).

## Switches (repository variables: Settings > Secrets and variables > Actions > Variables)

| Variable | Meaning | Without it |
|---|---|---|
| `ADS_DAILY_CAP` | Most the enabled campaigns may budget per day, in USD, e.g. `10` | nothing is created; anything running is paused |
| `ADS_TOTAL_CAP` | Total spend for the test, e.g. `300`; reaching it pauses everything | anything running is paused |
| `ADS_COUNTRIES` | Countries allowed, e.g. `US` | `US` |
| `ADS_PHASE` | Spending phase, default `1`. Campaigns whose plan `phase` is higher are not created or launched (Phase 1: the core campaign only) | `1` |
| `ADS_LIVE` | `on` lets the job change the account | report only ("dry run"); creation is only validated |

Google can spend up to 2x a campaign's daily budget on a single day, but not more than about 30.4x the daily budget in a month,
so the total cap is the one to trust.

Per product: each plan names its `app`. The job reads `<NAME>_<APP>` first, then the shared `<NAME>`, for
`GOOGLE_ADS_CUSTOMER_ID`, `ADS_DAILY_CAP` and `ADS_TOTAL_CAP` (e.g. `GOOGLE_ADS_CUSTOMER_ID_BACKER`, `ADS_TOTAL_CAP_BACKER`).
Golden and CeeVee get `_GOLDEN` and `_CEEVEE` with their own plan. The OAuth secrets and `GOOGLE_ADS_LOGIN_CUSTOMER_ID`
(the manager account) are shared. For a hard stop on Google's side as well, pay with prepaid (manual) payments if the
account offers them, or set an account budget.

## Secrets

`GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` (an OAuth client of type "Web" in the Google Cloud project that has the
Google Ads API enabled with Explorer access), `GOOGLE_ADS_REFRESH_TOKEN` (scope `https://www.googleapis.com/auth/adwords`),
`GOOGLE_ADS_CUSTOMER_ID_BACKER` (Backer's Ads account, digits only; the plain `GOOGLE_ADS_CUSTOMER_ID` still works as a fallback), optional `GOOGLE_ADS_LOGIN_CUSTOMER_ID` (manager account, if used)
and optional `GOOGLE_ADS_DEVELOPER_TOKEN` (Google retired developer tokens in 2026 in favour of Cloud-project access).
The report goes to the `DASHBOARD_ADMINS` addresses through SES. State is the item `ads#state` in DynamoDB `highturtle-funnel`,
plus one `ads#day#YYYY-MM-DD` item per day, and `ads#perf#YYYY-MM-DD` items with impressions, clicks and cost per ad for the
last 7 days (`perf.py`), which the funnel dashboard's Experiments tab joins to downloads and sales by experiment and copy angle.

## Images

`plan.json` `image_assets` lists photos in `ads/images/` that `sync` links to every managed campaign as ad images
(square 1:1 and landscape 1.91:1, checked by the tests). Google allows no text, logos or graphic overlays on them, so they are
plain scene renders, not the Reddit ad cards. Google only accepts image assets once the account is 60+ days old with Search
spend in the last 30 days; until then `sync` logs "images: not added yet" and carries on. Images can't carry their own
`utm_content`: clicks on them use the ad's final URL.

The daily email has an "Images: what works" section: impressions, clicks and CTR per image, and per tag (each file's
`tags` in `plan.json`, such as who is in it and which scene). Each image or tag is compared with all the other images
pooled, with the same confidence as the ad copy tests, and marked working, not working, no clear difference yet, or too
early (under `min_impressions`). It only reports; it never pauses an image.

## What it will and won't do

Will: create the plan's campaigns (paused), link the plan's images to them with search-only, US-presence, no-mobile targeting; launch them once caps, tracking
and `ADS_LIVE=on` are all in place; pause keywords and ad groups that spend their allowance without a trial download; pause the
losing ad in each A/B pair and start the next variant; move daily budget between campaigns (never over the cap); turn on the
Alternatives campaign in week 2; pause everything at the total cap, after 21 days, at $100 spent with no sale, or when cost per
sale is over $15.

Won't: touch billing, payments, account budgets, users or account links; touch campaigns not named `Backer | ...`; target a
country not in `ADS_COUNTRIES`; raise the total of budgets above `ADS_DAILY_CAP`; print numbers in the public log.

Conversion actions it expects in Google Ads: GA4 key events imported from the Turtlebox property, one whose name contains `purchase`
(primary) and one containing `trial_download` (secondary). The pages send both events straight to GA4 (G-CGE32J3G3E) with gtag.js
(`turtlebox/gtag.py`); in GA4 mark them as key events, then import them in Google Ads (Goals > Conversions > New > Import > GA4).
`gtm-import.json` is from when the pages used Tag Manager container GTM-TZCX2QL8 and is no longer needed.

# Anonymous in-app usage statistics

Backer, CeeVee and Golden each send at most one anonymous summary a day, so we can see which features people
use and which they ignore. The server keeps only daily totals per app. Nothing in a summary or in the stored
totals can be traced to a person or a computer.

```
POST https://feedback.turtlebox.studio/v1/usage      -> 202 {"ok": true}
```

Same stack as feedback (`template.yaml`): the `highturtle-feedback` Lambda adds each summary to one DynamoDB
item per app per UTC day in `highturtle-usage` (`pk` = `backer#2026-12-05`) and drops the summary.

## Summary

```json
{
  "app": "backer",                       // backer | ceevee | golden
  "version": "1.4.0",                    // app version
  "os": "windows",                       // windows | macos | linux
  "os_version": "11",                    // optional, major or major.minor only
  "arch": "x64",                         // optional: x64 | arm64 | x86
  "license": "trial",                    // trial | paid | expired | none
  "trial_day": 9,                        // trials only, 0-90
  "install_week": "2026-W48",            // ISO week of first run (weekly cohort, not an id)
  "features": {                          // EVERY catalog feature touched since the last summary
    "backer.job.create":   { "opened": 2, "used": 1 },
    "backer.restore.test": { "opened": 1, "abandoned": 1 }
  },
  "used_7d":  ["backer.job.create"],     // catalog ids used in the last 7 days
  "used_30d": ["backer.job.create", "backer.schedule.set"],
  "settings": { "schedule": "daily", "verify": true },   // options in use: short ids, short fixed values
  "errors":   { "E_DEST_FULL": 1 },      // error codes only, never messages
  "boards":   { "indeed.com": { "email_alert": 2, "extension": 1 }, "example.org": { "unsupported": 1 } }
}
```

Signals per feature: `opened` = its screen or panel was shown, `used` = its main action completed,
`abandoned` = started but cancelled or failed. Leave out zero counts; a feature nobody touches simply never
appears, and the report lists it against the catalog as unused.

`boards` (CeeVee's "Add a job board") says which sites people asked the app to follow and how each request was
handled: `direct` (read through a supported system), `feed` (open feed), `email_alert` (read from the person's job
alert emails), `extension` (captured while browsing) or `unsupported` (could not follow). Keys are bare site domains
only (`indeed.com`), at most 60 per summary. A web address, search, page, port or account is refused.

**Refused by the server:** any other field, ids that are not `<app>.<lower_snake parts>`, setting values or error
codes with spaces, slashes or capitals in the wrong place, non-integer or negative counts, a future install week.
This is deliberate: there is nowhere to put a path, a name, an email or free text.

**Never sent:** install id, license key, email, names, file or folder names, paths, document text, account
numbers, amounts. Requests are not signed with the per-install feedback key, because that key identifies the
computer. The server does not store IP addresses (the rate limiter keeps a one-way hash for two hours).

## Feature catalog

Each app keeps its catalog in its own repo (one stable id per screen and main action, for example
`backer.job.create`, `backer.schedule.set`, `backer.restore.test`, `backer.alert.email`). A pull request that adds
a feature adds its id in the same change, so its adoption shows from the first day of the release. Ids are never
reused for something else; a removed feature's id is retired.

## Client rules

- **On by default** (Howard, 2026-12-05) with a one-line notice on first run and a "Share anonymous usage
  statistics" switch in Settings. Off means nothing is sent and the local counters are cleared.
- Counters and the per-feature "last used" dates live only on the device. `used_7d` / `used_30d` are worked out
  from those dates when the summary is built.
- Send at most once per UTC day, from the Rust side (no webview fetch), after the app has been open a minute.
  On success, reset the counters. On failure, keep them and try the next day; never retry in a loop.
- Builds for development or tests do not send.

## Reading it

The daily feedback export (`export/export.sh`) adds the last 35 days of usage items, encrypted with the
feedback, for the 9 AM triage. Counters per app-day:

| Counter | Meaning |
|---|---|
| `n` | summaries that day = active installs |
| `v:<version>\|<os>\|<arch>\|<license>`, `lic:<license>`, `osv:<os> <version>` | who runs what |
| `cohort:<week>\|<license>` | active installs by first-run week (retention) |
| `trial_day:<n>` | active trials by day of trial |
| `f:<id>:opened` / `:used` / `:abandoned` | feature activity that day |
| `r7:<id>`, `r30:<id>` | installs that used the feature in the last 7 / 30 days; reach = `r30:<id>` / `n` |
| `s:<name>=<value>` | installs with that setting |
| `e:<code>` | errors |
| `b:<domain>\|<method>` | job board requests by site and how they were handled; the dashboard's "Job boards people asked for" table |

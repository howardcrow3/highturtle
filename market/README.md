# Market service

Prices, price history and company filings for High Turtle's apps, at `https://market.turtlebox.studio`. Golden Investor is the first. **Switched off for customers** until we have a business plan at Twelve Data.

| Request | Needs | Answers |
| --- | --- | --- |
| `POST /v1/pass` | the `x-ht-app` header, and `{"license": "…"}` or a trial install's signature headers | the app's pass for the day, the same for all its customers, and how many groups there are |
| `GET /v1/quotes/{group}` | the pass | latest price and the close before it |
| `GET /v1/history/{group}` | the pass | 300 daily closes, adjusted for splits and not dividends, with the splits |
| `GET /v1/news/{group}` | the pass | company filings with their source and link |
| `GET /v1/health` | nothing | whether it is on |

A group number is the first four bytes of the ticker's SHA-256, modulo the number of groups (200). Every app works it out the same way. Golden's side is `crates/fin-app/src/market_data.rs` in the golden repository, and a test on each side holds the same table. The pass says how many groups there are, so the number can change: set `Groups` in `template.yaml`, late at night, as every group is then fetched again.

Each app is one entry in `src/apps.mjs`: how its license is checked, how long a trial lasts and which data it may show. All apps share the kept copies.

## What keeps it private

The license is only seen by `/v1/pass`, the pass says nothing about who holds it, a group is about 300 tickers, and no request is logged. Two things are stored: a hash of a trial install with the day it was first seen, and, for each app and day, which groups anyone asked for at all (kept a week). Don't add access logs, a CloudFront log or a per-customer pass. This holds for every app.

## Where prices come from

Customers never reach a vendor. A timer (`src/refill.mjs`) runs once a minute and refills the copies in S3, spending at most 550 of Twelve Data's 610 credits a minute:

- From 6 AM Eastern after each market day, every US stock, ETF and mutual fund: history and latest price, at one credit each. About 60,000 tickers, a little under two hours, groups in use first.
- From 9:45 AM to just after the close, the stocks and ETFs in groups asked for in the last four days, every 15 minutes. When that is more than the plan can carry, all of them take longer: about 35 minutes with every group in use.
- Once a day the lists of tickers and the splits. No history goes out before the splits are in.
- Once an hour the SEC filings of the groups in use.

It asks Twelve Data which plan the key is for, and fetches nothing with a personal one, whose prices can't be shown to customers.

## Running it

- **Off switch**: run the "Market service deploy" workflow and choose `off`, or set the SSM parameter `/highturtle/market/mode` (us-east-2) to `off`. Within a minute it serves nobody and fetches nothing. `test` fetches made-up prices under `test/` to check the timer, and serves nobody. `on` is for customers. A deploy never changes it.
- **Settings**: the repository secrets `MARKET_TWELVE_DATA_KEY` and `MARKET_SEC_USER_AGENT`. The workflow copies them to Secrets Manager. The contact address is only for the SEC and is never in the code.
- **Alarms** go to info@turtlebox.studio: AWS cost for this service heading over $25 a month, over 20,000 requests in an hour, prices older than they should be, a personal or lapsed plan, and the timer failing or stopping. The first email asks to confirm the address. Twelve Data's own bill is a fixed plan, and the service can't spend past it.
- **Going live**: buy the plan, add the two secrets, run the workflow with `on`, then build Golden with `GOLDEN_MARKET_URL`.

## Real prices on your own computer

`local/` runs the service on a developer's own Mac, for a private test build of Golden (`docs/price-test-build.md` in the golden repository). It uses Twelve Data's free plan, so it is for testing and never for a customer.

- `npm run local:key` asks for the key, tries it on one price, and keeps it in the Mac's keychain only if Twelve Data takes it. `npm run local` starts the service at `127.0.0.1:8788`. `SEC_USER_AGENT` adds filings.
- The test build names its tickers, and they go to Twelve Data by name. This is the one place that happens: the real service is only ever asked for groups.
- One credit brings a ticker's price and its history. It never spends more than 8 in any minute or 800 in any 24 hours, counts across restarts, and asks for nothing once the test build has been quiet for 30 minutes.
- It answers only on that computer and turns away web pages. It isn't deployed, and it won't start on Amazon.

Tests: `npm test`

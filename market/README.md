# Market service

Prices, price history and news for High Turtle's apps. Golden Investor is the first. **Not deployed yet**: it has a made-up source and a development-only one until a data vendor confirms in writing that we may show its data to customers.

| Request | Needs | Answers |
| --- | --- | --- |
| `POST /v1/pass` | the `x-ht-app` header, and `{"license": "…"}` or a trial install's signature headers | the app's pass for the day, the same for all its customers |
| `GET /v1/quotes/{0-199}` | the pass | latest price and the close before it |
| `GET /v1/history/{0-199}` | the pass | daily closes for 400 days, adjusted for splits and not dividends, with the splits |
| `GET /v1/news/{0-199}` | the pass | headlines with their publisher and link |

A group number is the first four bytes of the ticker's SHA-256, modulo 200. Every app works it out the same way. Golden's side is `crates/fin-app/src/market_data.rs` in the golden repository, and a test on each side holds the same table.

Each app is one entry in `src/apps.mjs`: how its license is checked, how long a trial lasts, which data it may show, and how many vendor fetches it may set off in a day. All apps share the kept copies. The `Tickers` number in CloudWatch (`HighTurtleMarket`, by `App`) is what each app's fetches cost at the vendor; the app that asks first for a group is the one counted.

What keeps it private: the license is only seen by `/v1/pass`, the pass says nothing about who holds it, a group is about 60 tickers, and no request is logged or stored. Don't add access logs, a CDN log or a per-customer pass. This holds for every app.

What keeps the cost fixed: one fetch per group per period however many customers ask. With all 200 groups in use, 12,000 tickers every 15 minutes is more than a plan of 610 credits a minute can carry (about 150 groups), so set `QUOTE_MINUTES=30` before then.

Sources (`MARKET_SOURCE`):

- `made-up`: numbers made from the ticker's letters. Use this whenever prices are on a screen.
- `twelve-data-free`: Twelve Data's free plan, 8 credits a minute and 800 a day, five tickers, no splits. Its terms allow "testing, evaluation, or development purposes only" and no display to users, so it is for checking the connection. The service answers 503 with it on Amazon, and `deploy.sh` refuses it.

With `SEC_USER_AGENT` set (a name and a contact address, which the SEC asks for), news is company filings.

## Real prices on your own computer

`local/` runs the service on a developer's own Mac, for a private test build of Golden (`docs/price-test-build.md` in the golden repository). It uses Twelve Data's free plan, so it is for testing and never for a customer.

- `npm run local:key` asks for the key, tries it on one price, and keeps it in the Mac's keychain only if Twelve Data takes it. `npm run local` starts the service at `127.0.0.1:8788`. `SEC_USER_AGENT` adds filings.
- The test build names its tickers, and they go to Twelve Data by name. This is the one place that happens: the real service is only ever asked for groups.
- One credit brings a ticker's price and its history. It never spends more than 8 in any minute or 800 in any 24 hours, counts across restarts, and asks for nothing once the test build has been quiet for 30 minutes.
- It answers only on that computer and turns away web pages. It isn't in what `deploy.sh` uploads, and it won't start on Amazon.

Before going live: a licensed source in `src/sources.mjs` (it must return every price in the shapes the tests use), the address `api.blackumber.com`, the alert address, and a check of `deploy.sh` against AWS, which hasn't been run.

Tests: `npm test`

# Hosting the Backer pages (part of turtlebox.studio)

The pages live at `https://turtlebox.studio/backer/` and ship with the Turtlebox site. They are light-only.

| Page | Path |
|---|---|
| Download | `/backer/` |
| After purchase | `/backer/thanks.html` (set this as the success URL in the Paddle checkout) |
| Report an issue | `/backer/report.html` |
| Report received | `/backer/report-sent.html` |

## How they are built

`backer/build.py` fills in `backer/config.json` and writes the pages into `turtlebox/backer/`, plus `turtlebox/assets/backer.css` and the self-hosted fonts. The deploy workflow runs it automatically. Unset download and checkout links show as "Coming soon". The footer and policy links come from `legal/` (see `legal/README.md`).

```json
{ "base_url": "https://dl.turtlebox.studio/backer", "checkout_url": "https://… (Paddle checkout link)", "price": "$29", "support_email": "…" }
```

`base_url` is our own download host (bucket and CloudFront from `infra/ceevee-updates/template.yaml`, shared by every app). Backer's release job uploads `latest/Backer-macOS-arm64.dmg`, `latest/Backer-Windows-x64.msi`, `releases/<version>/…` and `latest.json` there. The buttons go through `/api/dl` so each download is counted, then redirect to those files. Backer's in-app update feed stays on its own update host (stack `backer-updates`), so installed copies are not affected.

## Steps, in order

1. Fill in `backer/config.json` and commit. Pushing to `main` deploys (workflow *Deploy turtlebox.studio*).
2. **CORS on the update host.** The version number is fetched from `latest.json` by the page, so the update host must allow `https://turtlebox.studio`: add `Access-Control-Allow-Origin: https://turtlebox.studio` (GET) on `latest.json` in its CloudFront response headers policy or S3 CORS rules. Without it the version simply stays hidden; nothing breaks.
3. In Paddle, set the checkout success URL to `https://turtlebox.studio/backer/thanks.html`.
4. Send your real icon files; replace `backer/icon-placeholder.svg` (and add a card to `turtlebox/apps.json` if you want Backer listed on the Apps page).
5. Report endpoint: follow `backer/REPORT.md`.

Nothing here touches the `/backer/` prefix of the update bucket or any signing key.

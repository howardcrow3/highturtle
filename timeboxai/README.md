# timeboxai.co

TimeBox's own website, made the same way as backer.live (`backerlive/`), ceevee.jobs (`ceeveejobs/`) and goldenplan.ai
(`goldenplan/`). TimeBox is not out and has no price yet, so the site has no Buy button and no download. It takes an email
address to tell people when TimeBox is out.

- `build.py` writes the site into `site/` (not committed).
- The look is the shared dark one: `backerlive/build.py` `dark_css()`, `backerlive/site.css`, `ceeveejobs/site.css` (served as
  `assets/app.css`) and `site.css` here (served as `assets/timebox.css`).
- Words are shared with turtlebox.studio/timebox/: `APP_PAGES["timebox"]` in `turtlebox/build.py`, `turtlebox/apps.json`,
  `turtlebox/motion.py` (chapters and screenshots), and `legal/build.py` with site key `timebox`.
- `app-privacy.html`, the TimeBox privacy notice, comes from `legal/timebox_notice.py`, also shown at turtlebox.studio/timebox/privacy/. Google's review of the app's Gmail access reads it
  and the home page. Change it before the app starts to keep or send anything new.
- `static/` is copied as is (touch icon, social preview image `assets/og.png`).
- Report an issue posts to the AWS feedback service (`feedback/`) as app `timebox`.

## When TimeBox is out

Add `"trial"` to `APP_PAGES["timebox"]` in `turtlebox/build.py`, like CeeVee's: `ready`, `macos`, `windows`, `mac_url`, `win_url`,
`mac_file`, `win_file`, `win_note`, `note`. Both sites then show the downloads. Take "Coming soon" out of `turtlebox/apps.json` and
`turtlebox/motion.py` too.
TimeBox's release workflow does not write fixed `latest/` file names yet, which these links need. The shared trial section
says "14 days", so check it if TimeBox has no trial.

## When it has a price

1. In `turtlebox/apps.json`, set `price`, `price_note`, `on_sale`, `price_id` and `success_url`. Buy buttons then show on both sites.
2. Add `timebox` to `CHECKOUT_BUY` in `turtlebox/build.py`, and add a `thanks.html` page here for the buyer to come back to.
3. Change the Price fact in `APP_PAGES["timebox"]`, and the `timebox` part of `products()` in `legal/build.py`.

## Hosting

`infra/setup-timeboxai-co.sh` makes the certificate, S3 bucket `timeboxai.co` (us-east-2), CloudFront and the apex and www records in
the Route 53 zone, which must already exist. `.github/workflows/deploy-timeboxai-co.yml` runs it, builds and uploads on every
relevant push to main.

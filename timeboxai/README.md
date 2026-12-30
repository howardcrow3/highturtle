# timeboxai.co

TimeBox's own website, made the same way as backer.live (`backerlive/`), ceevee.jobs (`ceeveejobs/`) and goldenplan.ai
(`goldenplan/`). TimeBox is a free 14-day trial with no price yet, so the site has downloads and no Buy button.

- `build.py` writes the site into `site/` (not committed).
- The look is the shared dark one: `backerlive/build.py` `dark_css()`, `backerlive/site.css`, `ceeveejobs/site.css` (served as
  `assets/app.css`) and `site.css` here (served as `assets/timebox.css`).
- Words are shared with turtlebox.studio/timebox/: `APP_PAGES["timebox"]` in `turtlebox/build.py`, `turtlebox/apps.json`,
  `turtlebox/motion.py` (chapters and screenshots), and `legal/build.py` with site key `timebox`.
- `app-privacy.html`, the TimeBox privacy notice, comes from `legal/timebox_notice.py`, also shown at turtlebox.studio/timebox/privacy/. Google's review of the app's Gmail access reads it
  and the home page. Change it before the app starts to keep or send anything new.
- `static/` is copied as is (touch icon, social preview image `assets/og.png`).
- Report an issue posts to the AWS feedback service (`feedback/`) as app `timebox`.

## With each TimeBox release

1. Change the version in the links and file names of `"trial"` in `APP_PAGES["timebox"]` (`turtlebox/build.py`). Both sites use it.
   Releases after 0.1.3 also write `timebox/latest/TimeBox.dmg` and `timebox/latest/TimeBox-setup.exe` at dl.turtlebox.studio. Once one
   is out, link to those and take the version out of the file names, and this step is no longer needed.
2. Add the version to `turtlebox/release-notes/timebox.json`. The turtlebox.studio deploy warns when a shipped version is missing there.

When Google has approved the Gmail access, take the sentence about its review out of the trial's `note` and the Gmail part of
`SUPPORT_BODY` in `build.py`.

## When it has a price

1. In `turtlebox/apps.json`, set `price`, `price_note`, `on_sale`, `price_id` and `success_url`. Buy buttons then show on both sites. Take out
   `free_trial` there, and `lede` in the trial.
2. Add `timebox` to `CHECKOUT_BUY` in `turtlebox/build.py`, and add a `thanks.html` page here for the buyer to come back to.
3. Change the Price fact in `APP_PAGES["timebox"]`, and the `timebox` part of `products()` in `legal/build.py`.

## Hosting

`infra/setup-timeboxai-co.sh` makes the certificate, S3 bucket `timeboxai.co` (us-east-2), CloudFront and the apex and www records in
the Route 53 zone, which must already exist. `.github/workflows/deploy-timeboxai-co.yml` runs it, builds and uploads on every
relevant push to main.

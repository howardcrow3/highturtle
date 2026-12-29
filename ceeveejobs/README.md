# ceevee.jobs

CeeVee's own website, made the same way as backer.live (`backerlive/`). Everything about CeeVee is here: a one-page
product page that scrolls normally, downloads (or release news until the first public release), support, issue reports,
the thank-you page after a purchase, the CeeVee privacy notice and terms of use, and the terms, refund, privacy and contact
pages Paddle asks for. Only payment happens elsewhere: Buy buttons go to `https://turtlebox.studio/checkout/?buy=ceevee`
(or `?buy=ceeveeaimonth` / `?buy=ceeveeaiyear` for the Turtle AI add-on), the shared Turtlebox checkout page
(`CHECKOUT_BUY` in `turtlebox/build.py`), which opens the Paddle checkout and returns the buyer to
`https://ceevee.jobs/thanks.html`. Orders and keys stay in the Turtlebox account (`turtlebox.studio/account/`).

- `build.py` writes the site into `site/` (not committed).
- The look is backer.live's: the Turtlebox UI web layer in **dark mode** (`backerlive/build.py` `dark_css()`) and
  `backerlive/site.css`; `site.css` here adds the few CeeVee-only pieces and is served as `assets/ceevee.css`.
- Words are shared with turtlebox.studio/ceevee/: `APP_PAGES["ceevee"]`, `ceevee_privacy` and `ceevee_terms` in
  `turtlebox/build.py` (read without running that script), `turtlebox/apps.json` (price, Turtle AI add-on),
  `turtlebox/motion.py` (chapters and screenshots), and `legal/build.py` with site key `ceevee`.
- Downloads: while `APP_PAGES["ceevee"]["trial"]["ready"]` is False (no public release yet), the download section offers
  release news (the High Turtle list). Set it to True when `dl.turtlebox.studio/ceevee/latest/` has the installers;
  both sites then show the downloads. Windows installers before 0.2.1 are not code-signed, so the pages (note in `win_note`) tell people to choose More info, then Run anyway.
- `static/` is copied as is (touch icon, social preview image `assets/og.png`).
- Report an issue posts to the AWS feedback service (`feedback/`) as app `ceevee`, category `issue`; ceevee.jobs is on
  its website origin allowlist.

Hosting: `infra/setup-ceevee-jobs.sh` (certificate, S3 bucket `ceevee.jobs` in us-east-2, CloudFront, apex and www records
in the existing Route 53 zone). `.github/workflows/deploy-ceevee-jobs.yml` runs it, builds and uploads on every relevant
push to main.

## Help center

`ceevee.jobs/help` is built from `ceeveejobs/help/*.md` by `help_pages.py`. The articles are written in the CeeVee repo (`docs/help`).
After each CeeVee release, copy them here and merge:

    python3 ceeveejobs/sync_help.py ../CeeVee vX.Y.Z

# goldenplan.ai

Golden's own website, made the same way as backer.live (`backerlive/`) and ceevee.jobs (`ceeveejobs/`). Everything about
Golden is here: a one-page product page that scrolls normally, downloads, support, issue reports, the thank-you page after a
purchase, release notes, and the terms, refund, privacy and contact pages Paddle asks for. Only payment happens elsewhere: Buy
buttons go to the shared Turtlebox checkout page (`CHECKOUT_BUY` in `turtlebox/build.py`), which opens the Paddle checkout and
returns the buyer to `https://goldenplan.ai/thanks.html`:

- `?buy=golden`: Golden, one-time purchase
- `?buy=goldenplusmonth` / `?buy=goldenplusyear`: Golden and the Turtle AI add-on in one checkout (the add-on is always sold
  on top of the purchase, never instead of it); thanks page `?plus=1`
- `?buy=goldenaimonth` / `?buy=goldenaiyear`: the add-on alone, for people who already own Golden; thanks page `?addon=1`

Orders and keys stay in the Turtlebox account (`turtlebox.studio/account/`).

- `build.py` writes the site into `site/` (not committed).
- The look is backer.live's: the Turtlebox UI web layer in **dark mode** (`backerlive/build.py` `dark_css()`),
  `backerlive/site.css`, ceevee.jobs' additions (`ceeveejobs/site.css`, served as `assets/app.css`) and `site.css` here
  (served as `assets/golden.css`).
- Words are shared with turtlebox.studio/golden/: `APP_PAGES["golden"]` in `turtlebox/build.py` (read without running that
  script), `turtlebox/apps.json` (price, add-on), `turtlebox/motion.py` (chapters and screenshots),
  `turtlebox/release-notes/golden.json`, and `legal/build.py` with site key `golden`.
- Golden's own terms of use are not published here: the app shows them when it first opens (the text in the golden repo is
  still marked as a draft for legal review).
- `help/` holds the help articles (`articles.json`) and their pictures (`shots/`), written by `npm run help:site` in the golden
  repo after each release. Change articles there, never here. `/help.html` lists and searches them, `/help/<article>.html` shows one,
  and an article marked `since` a version waits until that version is in the release notes.
- `videos.json` lists the tutorial videos, with their pictures in `videos/<name>.webp` (1280 x 720). They show at the top of the help
  articles they name (one per article: the video that names it earliest in its list), on `/help.html` (the first three) and on `/help/videos.html` (all). To add one, add its line and picture;
  to put it on the site, fill in `published` with the day it went public on YouTube, never before.
  A video filmed in a version (`golden`) that is not in the release notes yet also waits for it.
  A new cut can name the older one in `replaces`: the older one shows until the new one does, and its line can go after that.
  A `note` is shown under the title wherever the video is. `npm run help:site` does not
  touch these files. Nothing loads from YouTube until someone presses play, as the privacy notice says (`legal/build.py`).
- `static/` is copied as is (touch icon, social preview image `assets/og.png`).
- Report an issue posts to the AWS feedback service (`feedback/`) as app `golden`, category `issue`; goldenplan.ai is on its
  website origin allowlist.

Hosting: `infra/setup-goldenplan-ai.sh` (certificate, S3 bucket `goldenplan.ai` in us-east-2, CloudFront, apex and www
records in the existing Route 53 zone). `.github/workflows/deploy-goldenplan-ai.yml` runs it, builds and uploads on every
relevant push to main.

Spare domains: mygolden.app, goldenapp.co, goldenplan.co and goldenfinance.io (and www) redirect here, keeping the path and
query. `.github/workflows/golden-redirects-setup.yml` lists them and runs `infra/setup-domain-redirects.sh`.

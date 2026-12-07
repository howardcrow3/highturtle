# backer.live

Backer's own website. Everything about Backer is here: a one-page product page that scrolls normally, downloads, releases,
release notes, support, issue reports, the thank-you page after a purchase, and the terms, refund, privacy and contact
pages Paddle asks for. Only payment happens elsewhere: Buy buttons go to `https://turtlebox.studio/checkout/?buy=backer`,
the shared Turtlebox checkout page, which opens the Paddle checkout for Backer and returns the buyer to
`https://backer.live/thanks.html`. Orders and keys stay in the Turtlebox account (`turtlebox.studio/account/`).

- `build.py` writes the site into `site/` (not committed). Run `python3 backer/fetch_releases.py` first for the download links.
- `site.css` holds the dark-mode fixes and the header. The look is the Turtlebox UI web layer in **dark mode**, a trial for
  this site only: `build.py` swaps the web layer's light tokens for the app framework's dark tokens (turtlebox-ui `css/tokens.css`).
- `static/` is copied as is (touch icon, social preview image `assets/og.png`).
- Page text is shared with turtlebox.studio/backer/ (`backer/build.py`, `turtlebox/motion.py`, `turtlebox/showcase.py`) and
  policy text with the other sites (`legal/build.py`, site key `backer`), so edits there show up here on the next deploy.
- Report an issue posts to the AWS feedback service (`feedback/`, `https://feedback.turtlebox.studio/v1/feedback`) as app `backer`, category `issue`; backer.live is on its website origin allowlist.

Hosting: `infra/setup-backer-live.sh` (certificate, S3 bucket `backer.live` in us-east-2, CloudFront, apex and www records in
the existing Route 53 zone). `.github/workflows/deploy-backer-live.yml` runs it, builds and uploads on every relevant push to main.

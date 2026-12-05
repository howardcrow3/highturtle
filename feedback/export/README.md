# Feedback export for the daily triage

`.github/workflows/feedback-export.yml` runs every morning (15:17 UTC) and queries the last 7 days of
`highturtle-feedback` (index `app-createdAt`) for every app. It is read-only.

This repo and its Actions logs are public and feedback can contain email addresses, so the export is
encrypted on the runner before anything is printed: a random AES-256 key encrypts the gzipped JSON, and
`triage-public.pem` (RSA-4096, OAEP-SHA256) encrypts that key. The private key is not in this repo.

- `export.sh`: runs in the workflow, prints the encrypted block to the job log.
- `fetch-latest.sh PRIVATE_KEY [branch]`: finds the newest successful run, downloads its log, decrypts.
- `decrypt.sh PRIVATE_KEY < job.log`: decrypts a saved log.

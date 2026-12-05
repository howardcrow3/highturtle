# Backer "Report an issue"

The form at `backer.live/report.html` and `turtlebox.studio/backer/report.html` (both built from `REPORT` in
`backer/build.py`) posts straight from the browser to the Turtlebox feedback service in AWS
(`https://feedback.turtlebox.studio/v1/feedback`, code in `feedback/`). No GitHub repository or token is involved.

Each report is stored in the DynamoDB table `highturtle-feedback` (us-east-2) as:

- `app` = `backer`, `category` = `issue`, `source` = `web`, `status` = `new`
- `subject` = the one-line summary; `message` = what happened, steps to reproduce and the NAS model
- `platform` (macOS / Windows / Not sure), `appVersion` if given, `email` if the visitor added one
- `id` (the visitor sees its first 8 characters as their reference) and `createdAt`

The service accepts it because backer.live and turtlebox.studio are on its website origin allowlist. It rate limits
per network (20 an hour), drops honeypot submissions, and validates every field. Read reports in the DynamoDB console
(query the `app-createdAt` index for `backer`, filter `category = issue`).

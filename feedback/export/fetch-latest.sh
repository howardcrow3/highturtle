#!/usr/bin/env bash
# Fetches the newest successful "Feedback export" run's log and prints the decrypted export JSON.
# Usage: fetch-latest.sh /path/to/triage-private.pem [branch]   (branch defaults to main)
set -euo pipefail
PRIV=$1; BRANCH=${2:-main}; REPO=howardcrow3/highturtle
HERE=$(cd "$(dirname "$0")" && pwd)
RUN=$(gh api "repos/$REPO/actions/workflows/feedback-export.yml/runs?branch=$BRANCH&status=success&per_page=1" --jq '.workflow_runs[0] | "\(.id) \(.created_at)"')
[ -n "$RUN" ] && [ "$RUN" != "null null" ] || { echo "no successful export run on $BRANCH" >&2; exit 1; }
echo "export run ${RUN% *} at ${RUN#* }" >&2
JOB=$(gh api "repos/$REPO/actions/runs/${RUN% *}/jobs" --jq '.jobs[0].id')
gh api "repos/$REPO/actions/jobs/$JOB/logs" | bash "$HERE/decrypt.sh" "$PRIV"

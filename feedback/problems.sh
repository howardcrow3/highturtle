#!/usr/bin/env bash
# Shows the failures that apps sent in the last hours (default 24). See PROBLEMS.md.
set -euo pipefail
R=repos/${REPO:-howardcrow3/highturtle} W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$W/key.pem" 2>/dev/null
pub=$(openssl pkey -in "$W/key.pem" -pubout -outform DER | base64 | tr -d '\n')
tag=$(openssl rand -hex 6)
gh api -X POST "$R/actions/workflows/problems.yml/dispatches" -f ref="${REF:-main}" -f "inputs[key]=$pub" -f "inputs[hours]=${1:-24}" -f "inputs[tag]=$tag"
for _ in $(seq 40); do
  sleep 3
  run=$(gh api "$R/actions/workflows/problems.yml/runs?per_page=5" -q ".workflow_runs[]|select(.name|endswith(\"$tag\"))|select(.status==\"completed\")|.id") || true
  [ -z "$run" ] || break
done
[ -n "$run" ] || { echo "The run did not finish in time" >&2; exit 1; }
gh api "$R/actions/jobs/$(gh api "$R/actions/runs/$run/jobs" -q '.jobs[0].id')/logs" | sed 's/^[^ ]* //; s/\r$//' > "$W/log"
grep -q '^key:' "$W/log" || { grep -i error "$W/log" >&2; exit 1; }
sed -n 's/^key://p' "$W/log" | base64 -d > "$W/key.enc"
sed -n 's/^data://p' "$W/log" | base64 -d > "$W/data"
openssl pkeyutl -decrypt -inkey "$W/key.pem" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in "$W/key.enc" -out "$W/pass"
openssl enc -d -aes-256-cbc -pbkdf2 -pass "file:$W/pass" -in "$W/data" | jq -r '"\(.at)  \(.app) \(.version) \(.os)  \(.code)"'

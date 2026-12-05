#!/usr/bin/env bash
# Exports recent feedback for the daily triage, ENCRYPTED, to the job log.
# The repo is public, so the plain export never leaves the runner: it is encrypted with a random AES-256 key,
# and that key with the triage RSA public key (feedback/export/triage-public.pem). Only the holder of the
# matching private key (kept outside this repo) can read it. Read-only: DynamoDB Query on the app-createdAt index.
set -euo pipefail
TABLE=${TABLE:-highturtle-feedback}
DAYS=${DAYS:-7}
APPS=${APPS:-"backer ceevee golden highturtle-site turtlebox-site"}
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
SINCE=$(date -u -d "-$DAYS days" +%Y-%m-%dT%H:%M:%SZ)

echo '[]' > "$WORK/all.json"
for app in $APPS; do
  aws dynamodb query --table-name "$TABLE" --index-name app-createdAt \
    --key-condition-expression 'app = :a AND createdAt >= :s' \
    --expression-attribute-values "{\":a\":{\"S\":\"$app\"},\":s\":{\"S\":\"$SINCE\"}}" \
    --output json > "$WORK/q.json"
  # Flatten DynamoDB's typed attributes ({"S": "x"}, {"N": "5"}, {"BOOL": true}) into plain values.
  jq '[.Items[] | with_entries(.value |= (if has("S") then .S elif has("N") then (.N|tonumber) elif has("BOOL") then .BOOL else tostring end))]' \
    "$WORK/q.json" > "$WORK/app.json"
  jq -s 'add' "$WORK/all.json" "$WORK/app.json" > "$WORK/next.json" && mv "$WORK/next.json" "$WORK/all.json"
done
jq --arg since "$SINCE" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{exportedAt:$at, since:$since, items:(sort_by(.createdAt))}' \
  "$WORK/all.json" > "$WORK/export.json"
COUNT=$(jq '.items|length' "$WORK/export.json")

KEY=$(openssl rand -hex 32); IV=$(openssl rand -hex 16)
[[ $KEY =~ ^[0-9a-f]{64}$ && $IV =~ ^[0-9a-f]{32}$ ]] || { echo "could not make a random key" >&2; exit 1; }
printf '%s' "$KEY" | sed 's/../\\x&/g' | xargs -0 printf '%b' > "$WORK/key.bin"
printf '%s' "$IV" | sed 's/../\\x&/g' | xargs -0 printf '%b' > "$WORK/iv.bin"
[ "$(wc -c < "$WORK/key.bin")" = 32 ] && [ "$(wc -c < "$WORK/iv.bin")" = 16 ] || { echo "key size check failed" >&2; exit 1; }
gzip -9c "$WORK/export.json" | openssl enc -aes-256-cbc -K "$KEY" -iv "$IV" -out "$WORK/data.bin"
openssl pkeyutl -encrypt -pubin -inkey "$HERE/triage-public.pem" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 \
  -in "$WORK/key.bin" -out "$WORK/key.enc"

echo "Exported $COUNT feedback entries since $SINCE (encrypted below)."
echo "-----BEGIN TRIAGE EXPORT-----"
echo "key:$(base64 -w0 "$WORK/key.enc")"
echo "iv:$(base64 -w0 "$WORK/iv.bin")"
base64 -w 76 "$WORK/data.bin" | sed 's/^/data:/'
echo "-----END TRIAGE EXPORT-----"

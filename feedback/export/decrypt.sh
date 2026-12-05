#!/usr/bin/env bash
# Reads a Feedback export job log on stdin and prints the decrypted JSON.
# Usage: decrypt.sh /path/to/triage-private.pem < job.log
set -euo pipefail
PRIV=$1
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
# Job log lines start with a timestamp; strip it, keep only the export block.
sed -E 's/^[0-9T:.Z-]+ //' | sed -n '/^-----BEGIN TRIAGE EXPORT-----$/,/^-----END TRIAGE EXPORT-----$/p' > "$WORK/block"
grep -q '^-----END TRIAGE EXPORT-----$' "$WORK/block" || { echo "no export block found" >&2; exit 1; }
sed -n 's/^key://p' "$WORK/block" | base64 -d > "$WORK/key.enc"
sed -n 's/^iv://p' "$WORK/block" | base64 -d > "$WORK/iv.bin"
sed -n 's/^data://p' "$WORK/block" | base64 -d > "$WORK/data.bin"
openssl pkeyutl -decrypt -inkey "$PRIV" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in "$WORK/key.enc" -out "$WORK/key.bin"
KEY=$(od -An -v -tx1 "$WORK/key.bin" | tr -d ' \n'); IV=$(od -An -v -tx1 "$WORK/iv.bin" | tr -d ' \n')
[[ $KEY =~ ^[0-9a-f]{64}$ && $IV =~ ^[0-9a-f]{32}$ ]] || { echo "bad key or iv in export" >&2; exit 1; }
openssl enc -d -aes-256-cbc -K "$KEY" -iv "$IV" -in "$WORK/data.bin" | gunzip

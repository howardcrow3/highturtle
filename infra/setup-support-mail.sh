#!/usr/bin/env bash
# One-time (and safe to re-run) setup so mail to support@in.turtlebox.studio reaches the support inbox:
#  1. MX record for in.turtlebox.studio -> Amazon SES receiving in us-east-2 (the turtlebox.studio zone's other records,
#     including any mail already set up on the apex, are never touched);
#  2. an SES receipt rule (spam and virus scan on) that stores each message in the private bucket under in/.
# Needs the highturtle-support stack deployed first (it makes the bucket). Region us-east-2.
set -euo pipefail
REGION=us-east-2
ZONE_ID=Z10129731J68Q270CHC29
MAILDOM=in.turtlebox.studio
ADDR=support@$MAILDOM
RULESET=highturtle-inbound
RULE=support-inbox
export AWS_DEFAULT_REGION=$REGION
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET=highturtle-support-mail-$ACCOUNT
aws s3api head-bucket --bucket "$BUCKET"

echo "== 1. MX record for $MAILDOM =="
cat > /tmp/mx.json <<JSON
{"Changes":[{"Action":"UPSERT","ResourceRecordSet":{"Name":"$MAILDOM","Type":"MX","TTL":300,"ResourceRecords":[{"Value":"10 inbound-smtp.$REGION.amazonaws.com"}]}}]}
JSON
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch file:///tmp/mx.json >/dev/null

echo "== 2. SES receipt rule =="
# Only one rule set can be active per region. Use the active one if there is one; otherwise make ours and activate it.
ACTIVE=$(aws ses describe-active-receipt-rule-set --query Metadata.Name --output text 2>/dev/null || true)
if [ -z "$ACTIVE" ] || [ "$ACTIVE" = None ]; then
  aws ses describe-receipt-rule-set --rule-set-name $RULESET >/dev/null 2>&1 || aws ses create-receipt-rule-set --rule-set-name $RULESET
  aws ses set-active-receipt-rule-set --rule-set-name $RULESET
  ACTIVE=$RULESET
fi
RULE_JSON=$(jq -n --arg n "$RULE" --arg a "$ADDR" --arg b "$BUCKET" \
  '{Name:$n, Enabled:true, TlsPolicy:"Optional", ScanEnabled:true, Recipients:[$a], Actions:[{S3Action:{BucketName:$b, ObjectKeyPrefix:"in/"}}]}')
if aws ses describe-receipt-rule --rule-set-name "$ACTIVE" --rule-name $RULE >/dev/null 2>&1; then
  aws ses update-receipt-rule --rule-set-name "$ACTIVE" --rule "$RULE_JSON"
else
  aws ses create-receipt-rule --rule-set-name "$ACTIVE" --rule "$RULE_JSON"
fi
echo "::notice title=support mail::Receiving $ADDR in rule set $ACTIVE. Next: add $ADDR as a member of the turtlebox@googlegroups.com group."

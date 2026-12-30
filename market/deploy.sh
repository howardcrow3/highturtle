#!/usr/bin/env bash
# Deploys the market service to AWS Lambda (Node 26) behind a Function URL, with a private S3
# bucket for the kept copies. Safe to re-run. Needs the AWS CLI with credentials, and
#   GOLDEN_LICENSE_PUBKEY   the public key Golden is built with (one line for each app in src/apps.mjs)
#   MARKET_SOURCE               the price source (see sources.mjs); the service answers 503 without one
# and optionally SEC_USER_AGENT (a name and contact address, for company filings), ALERT_EMAIL (told when prices stop arriving) and QUOTE_MINUTES.
set -euo pipefail

: "${GOLDEN_LICENSE_PUBKEY:?GOLDEN_LICENSE_PUBKEY is required}"
if [ "${MARKET_SOURCE:-}" = "twelve-data-free" ]; then
  echo "Twelve Data's free plan is for development only: it may not be deployed." >&2; exit 1
fi
export AWS_DEFAULT_REGION=${AWS_REGION:-us-east-2}
FN=highturtle-market
ROLE=highturtle-market-lambda
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET=highturtle-market-$ACCOUNT

echo "== Bucket =="
if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  aws s3api create-bucket --bucket "$BUCKET" \
    --create-bucket-configuration "LocationConstraint=$AWS_DEFAULT_REGION" >/dev/null
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
# Claims are only useful for five minutes. A trial's first day is kept for a year.
aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration '{"Rules":[
  {"ID":"claims","Status":"Enabled","Filter":{"Prefix":"claim/"},"Expiration":{"Days":1}},
  {"ID":"counts","Status":"Enabled","Filter":{"Prefix":"count/"},"Expiration":{"Days":7}},
  {"ID":"trials","Status":"Enabled","Filter":{"Prefix":"trial/"},"Expiration":{"Days":365}}]}' >/dev/null

echo "== Role =="
if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document \
    '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  sleep 12
fi
aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
# ListBucket lets S3 say "no such key" instead of "denied" for a group not kept yet.
aws iam put-role-policy --role-name "$ROLE" --policy-name bucket --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[
  {\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:PutObject\"],\"Resource\":\"arn:aws:s3:::$BUCKET/*\"},
  {\"Effect\":\"Allow\",\"Action\":\"s3:ListBucket\",\"Resource\":\"arn:aws:s3:::$BUCKET\"}]}"
ROLE_ARN=$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)

echo "== Settings =="
# The pass secret is made once and kept, so a redeploy doesn't cancel the day's passes.
SECRET=$(aws lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables.PASS_SECRET' --output text 2>/dev/null || true)
if [ -z "$SECRET" ] || [ "$SECRET" = "None" ]; then SECRET=$(openssl rand -hex 32); fi
(umask 077; jq -n --arg key "$GOLDEN_LICENSE_PUBKEY" --arg secret "$SECRET" --arg bucket "$BUCKET" \
  --arg source "${MARKET_SOURCE:-}" --arg sec "${SEC_USER_AGENT:-}" --arg minutes "${QUOTE_MINUTES:-15}" \
  '{Variables: {GOLDEN_LICENSE_PUBKEY: ($key|gsub("\\s";"")), PASS_SECRET: $secret, CACHE_BUCKET: $bucket, MARKET_SOURCE: $source, SEC_USER_AGENT: $sec, QUOTE_MINUTES: $minutes}}' > "$WORK/env.json")

echo "== Function =="
(cd "$HERE" && zip -q -r "$WORK/code.zip" src package.json)
if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
  aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$WORK/code.zip" >/dev/null
  aws lambda wait function-updated --function-name "$FN"
  aws lambda update-function-configuration --function-name "$FN" --runtime nodejs26.x --timeout 30 \
    --environment "file://$WORK/env.json" >/dev/null
  aws lambda wait function-updated --function-name "$FN"
else
  aws lambda create-function --function-name "$FN" --runtime nodejs26.x --handler src/index.handler --role "$ROLE_ARN" \
    --zip-file "fileb://$WORK/code.zip" --timeout 30 --memory-size 512 --environment "file://$WORK/env.json" \
    --description "Prices and news for our apps, asked for in groups" >/dev/null
  aws lambda wait function-active-v2 --function-name "$FN"
fi
# A flood can't run up a bill. Skipped if the account has no spare.
aws lambda put-function-concurrency --function-name "$FN" --reserved-concurrent-executions 20 >/dev/null 2>&1 \
  || echo "note: could not reserve concurrency (account limit); continuing"

echo "== Function URL =="
URL=$(aws lambda get-function-url-config --function-name "$FN" --query FunctionUrl --output text 2>/dev/null || true)
if [ -z "$URL" ] || [ "$URL" = "None" ]; then
  URL=$(aws lambda create-function-url-config --function-name "$FN" --auth-type NONE --query FunctionUrl --output text)
fi
URL=${URL%/}
aws lambda add-permission --function-name "$FN" --statement-id url-invoke --action lambda:InvokeFunctionUrl \
  --principal '*' --function-url-auth-type NONE >/dev/null 2>&1 || true
aws lambda add-permission --function-name "$FN" --statement-id url-invoke-fn --action lambda:InvokeFunction \
  --principal '*' --invoked-via-function-url >/dev/null 2>&1 || true

echo "== Alarm =="
if [ -n "${ALERT_EMAIL:-}" ]; then
  TOPIC=$(aws sns create-topic --name highturtle-market-alerts --query TopicArn --output text)
  aws sns subscribe --topic-arn "$TOPIC" --protocol email --notification-endpoint "$ALERT_EMAIL" >/dev/null
  for kind in quotes history; do
    aws cloudwatch put-metric-alarm --alarm-name "highturtle-market-$kind" --namespace HighTurtleMarket --metric-name SourceFailed \
      --dimensions "Name=Kind,Value=$kind" --statistic Sum --period 1800 --evaluation-periods 1 --threshold 5 \
      --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching --alarm-actions "$TOPIC"
  done
fi

echo "== Smoke test =="
sleep 5
want=401; if [ -z "${MARKET_SOURCE:-}" ]; then want=503; fi
got=$(curl -s -o /dev/null -w '%{http_code}' "$URL/v1/quotes/1" || true)
echo "GET /v1/quotes/1 with no pass=$got ($want expected)"
echo "SERVICE_URL=$URL"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "url=$URL" >> "$GITHUB_OUTPUT"; fi
[ "$got" = "$want" ]

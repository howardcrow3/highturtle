#!/usr/bin/env bash
# One-time (safe to re-run) setup for Turtlebox billing: Paddle webhooks, the subscription mirror and the
# customer portal (billing/). Region us-east-2.
# Creates, only if missing:
#   - DynamoDB tables highturtle-billing-customers / -subscriptions / -transactions, with deletion
#     protection and point-in-time recovery on (they mirror live billing state)
#   - Secrets Manager secret highturtle/billing holding PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, SESSION_SECRET
#   - Lambda role, the turtlebox-billing function (Node 26) + function URL
#   - CloudFront routes /api/billing/*, /api/ceevee/* and /api/backer/* on turtlebox.studio, placed BEFORE /api/*
#   - Backer activation table highturtle-backer-activations (2 computers per key; see billing/src/backer-activation.mjs)
#   - CeeVee tables highturtle-ceevee-licenses / -trials; CEEVEE_SIGNING_KEY and GOLDEN_SIGNING_KEY in the secret; CEEVEE_PRICE_IDS, GOLDEN_PRICE_ID, GOLDEN_PLAID_PRICE_ID on the function
# Secret values come from the PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET and BACKER_SIGNING_KEY environment variables (GitHub
# secrets in the workflow). An empty value keeps whatever the secret already holds. SESSION_SECRET is
# generated once and kept. This script never deletes anything.
set -euo pipefail
REGION=us-east-2
DIST_ID=E3AFT58QXC1DZ0
FN=turtlebox-billing
FN_ROLE=turtlebox-billing-lambda
SECRET_ID=highturtle/billing
T_CUST=highturtle-billing-customers
T_SUBS=highturtle-billing-subscriptions
T_TXN=highturtle-billing-transactions
T_CLIC=highturtle-ceevee-licenses
T_CTRIAL=highturtle-ceevee-trials
T_BACT=highturtle-backer-activations
CONFIG_SET=highturtle
DEPLOY_ROLE=turtlebox-github-deploy
export AWS_DEFAULT_REGION=$REGION
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

echo "== 1. Tables =="
make_table() { # name key [gsi-name gsi-key]
  local name=$1 key=$2 gname=${3:-} gkey=${4:-}
  if ! aws dynamodb describe-table --table-name "$name" >/dev/null 2>&1; then
    local attrs="AttributeName=$key,AttributeType=S" gsi=()
    if [ -n "$gname" ]; then
      attrs="$attrs AttributeName=$gkey,AttributeType=S"
      gsi=(--global-secondary-indexes "IndexName=$gname,KeySchema=[{AttributeName=$gkey,KeyType=HASH}],Projection={ProjectionType=ALL}")
    fi
    # shellcheck disable=SC2086
    aws dynamodb create-table --table-name "$name" --billing-mode PAY_PER_REQUEST \
      --attribute-definitions $attrs --key-schema AttributeName=$key,KeyType=HASH "${gsi[@]}" \
      --deletion-protection-enabled >/dev/null
    aws dynamodb wait table-exists --table-name "$name"
  fi
  aws dynamodb update-continuous-backups --table-name "$name" \
    --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true >/dev/null
}
make_table $T_CUST customer_id email-index email_lc
make_table $T_SUBS subscription_id customer-index customer_id
make_table $T_TXN transaction_id customer-index customer_id
# The transactions table was first created without an index; add it in place (no data is touched).
if [ "$(aws dynamodb describe-table --table-name $T_TXN --query "length(Table.GlobalSecondaryIndexes[?IndexName=='customer-index'] || \`[]\`)" --output text)" = "0" ]; then
  aws dynamodb update-table --table-name $T_TXN \
    --attribute-definitions AttributeName=customer_id,AttributeType=S \
    --global-secondary-index-updates '[{"Create":{"IndexName":"customer-index","KeySchema":[{"AttributeName":"customer_id","KeyType":"HASH"}],"Projection":{"ProjectionType":"ALL"}}}]' >/dev/null
  echo "added customer-index to $T_TXN"
fi
make_table $T_CLIC license_key email-index email_lc
make_table $T_CTRIAL machine
make_table $T_BACT license_key

echo "== 2. Secret =="
CURRENT='{}'; EXISTS=no
if aws secretsmanager describe-secret --secret-id $SECRET_ID >/dev/null 2>&1; then
  EXISTS=yes
  # Must succeed: never overwrite a stored secret with a partial one.
  CURRENT=$(aws secretsmanager get-secret-value --secret-id $SECRET_ID --query SecretString --output text)
fi
SESSION=$(echo "$CURRENT" | jq -r '.SESSION_SECRET // empty')
[ -z "$SESSION" ] && SESSION=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
NEW=$(echo "$CURRENT" | jq -c --arg a "${PADDLE_API_KEY:-}" --arg w "${PADDLE_WEBHOOK_SECRET:-}" --arg s "$SESSION" \
  --arg b "$(echo "${BACKER_SIGNING_KEY:-}" | tr -d '[:space:]')" \
  --arg c "$(echo "${CEEVEE_SIGNING_KEY:-}" | tr -d '[:space:]')" \
  --arg gi "${GOOGLE_CLIENT_ID:-}" --arg gs "${GOOGLE_CLIENT_SECRET:-}" '
  . + {SESSION_SECRET:$s}
    + (if $a != "" then {PADDLE_API_KEY:$a} else {} end)
    + (if $w != "" then {PADDLE_WEBHOOK_SECRET:$w} else {} end)
    + (if $b != "" then {BACKER_SIGNING_KEY:$b} else {} end)
    + (if $c != "" then {CEEVEE_SIGNING_KEY:$c} else {} end)
    + (if $gi != "" then {GOOGLE_CLIENT_ID:$gi} else {} end)
    + (if $gs != "" then {GOOGLE_CLIENT_SECRET:$gs} else {} end)')
# CeeVee license signing key: if none is stored or supplied, make a fresh Ed25519 key here so the private half
# only ever exists in Secrets Manager. The public half is printed (it is not secret) for the app's release build.
if [ -z "$(echo "$NEW" | jq -r '.CEEVEE_SIGNING_KEY // empty')" ]; then
  SEED=$(openssl rand -hex 32)
  NEW=$(echo "$NEW" | jq -c --arg k "$SEED" '. + {CEEVEE_SIGNING_KEY:$k}')
  echo "::notice title=CeeVee::No CeeVee signing key existed, so a new one was generated and stored in Secrets Manager."
fi
CV_SEED=$(echo "$NEW" | jq -r .CEEVEE_SIGNING_KEY)
CV_PUB=$(CV_SEED="$CV_SEED" node -e "const c=require('node:crypto');const k=c.createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(process.env.CV_SEED,'hex')]),format:'der',type:'pkcs8'});console.log(c.createPublicKey(k).export({format:'der',type:'spki'}).subarray(-32).toString('hex'))")
echo "::notice title=CeeVee public key::CEEVEE_LICENSE_PUBKEY for the app build = $CV_PUB"
# Golden licence signing key (base64url Ed25519 seed): same idea. Made here once if missing, so the private half only
# ever exists in Secrets Manager. Its public half goes in apps/desktop/src-tauri/license_public_key.txt in howardcrow3/golden.
if [ -z "$(echo "$NEW" | jq -r '.GOLDEN_SIGNING_KEY // empty')" ]; then
  GSEED=$(openssl rand 32 | base64 | tr '+/' '-_' | tr -d '=\n')
  NEW=$(echo "$NEW" | jq -c --arg k "$GSEED" '. + {GOLDEN_SIGNING_KEY:$k}')
  echo "::notice title=Golden::No Golden signing key existed, so a new one was generated and stored in Secrets Manager."
fi
GOLDEN_SEED=$(echo "$NEW" | jq -r .GOLDEN_SIGNING_KEY)
GOLDEN_PUB=$(GOLDEN_SEED="$GOLDEN_SEED" node -e "const c=require('node:crypto');const k=c.createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(process.env.GOLDEN_SEED,'base64url')]),format:'der',type:'pkcs8'});console.log(c.createPublicKey(k).export({format:'der',type:'spki'}).subarray(-32).toString('base64url'))")
echo "::notice title=Golden public key::license_public_key.txt for the Golden app = $GOLDEN_PUB"
# Newsletter opt-in links in license emails are signed with the highturtle-subscribe function's SECRET, so keep a copy
# here as NEWSLETTER_SECRET (refreshed on every run, so it follows that function). Missing function: links are left out.
NL=$(aws lambda get-function-configuration --function-name highturtle-subscribe --region us-east-2 --query 'Environment.Variables.SECRET' --output text 2>/dev/null || true)
if [ -n "$NL" ] && [ "$NL" != "None" ]; then
  NEW=$(echo "$NEW" | jq -c --arg n "$NL" '. + {NEWSLETTER_SECRET:$n}')
else
  echo "::warning title=Newsletter::Could not read highturtle-subscribe's SECRET; license emails will not offer the newsletter link."
fi
# Take the ARN from the write itself: a describe right after create can miss the new secret.
if [ "$EXISTS" = no ]; then
  SECRET_ARN=$(aws secretsmanager create-secret --name $SECRET_ID --secret-string "$NEW" --query ARN --output text)
else
  SECRET_ARN=$(aws secretsmanager put-secret-value --secret-id $SECRET_ID --secret-string "$NEW" --query ARN --output text)
fi
echo "secret keys present: $(echo "$NEW" | jq -r 'to_entries | map(select(.value != "") | .key) | join(", ")')"

echo "== 3. Lambda role =="
cat > /tmp/lambda-trust.json <<'JSON'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
JSON
aws iam get-role --role-name $FN_ROLE >/dev/null 2>&1 || { aws iam create-role --role-name $FN_ROLE --assume-role-policy-document file:///tmp/lambda-trust.json >/dev/null; sleep 12; }
aws iam attach-role-policy --role-name $FN_ROLE --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
T="arn:aws:dynamodb:$REGION:$ACCOUNT:table"
cat > /tmp/lambda-policy.json <<JSON
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["dynamodb:UpdateItem","dynamodb:PutItem","dynamodb:GetItem","dynamodb:Query"],
  "Resource":["$T/$T_CUST","$T/$T_CUST/index/*","$T/$T_SUBS","$T/$T_SUBS/index/*","$T/$T_TXN","$T/$T_TXN/index/*","$T/$T_CLIC","$T/$T_CLIC/index/*","$T/$T_CTRIAL","$T/$T_BACT"]},
 {"Effect":"Allow","Action":["secretsmanager:GetSecretValue"],"Resource":"$SECRET_ARN"},
 {"Effect":"Allow","Action":["ses:SendEmail"],"Resource":["arn:aws:ses:$REGION:$ACCOUNT:identity/*","arn:aws:ses:$REGION:$ACCOUNT:configuration-set/$CONFIG_SET"]}
]}
JSON
aws iam put-role-policy --role-name $FN_ROLE --policy-name billing --policy-document file:///tmp/lambda-policy.json
ROLE_ARN=$(aws iam get-role --role-name $FN_ROLE --query Role.Arn --output text)

echo "== 4. Lambda function =="
(cd billing && npm ci --no-audit --no-fund >/dev/null && npm test >/dev/null && npm run build >/dev/null)
rm -f /tmp/billing.zip; (cd billing/dist && zip -q /tmp/billing.zip index.mjs)
ENVJSON=$(jq -nc --arg s "$SECRET_ARN" --arg c $CONFIG_SET --arg a $T_CUST --arg b $T_SUBS --arg t $T_TXN --arg cl $T_CLIC --arg ct $T_CTRIAL --arg ba $T_BACT --arg cp "${CEEVEE_PRICE_IDS:-}" --arg gp "${GOLDEN_PRICE_ID:-}" --arg gpl "${GOLDEN_PLAID_PRICE_ID:-}" --arg gpy "${GOLDEN_PLAID_YEARLY_PRICE_ID:-}" --arg gi "${GOLDEN_INVESTOR_PRICE_ID:-}" --arg giy "${GOLDEN_INVESTOR_YEARLY_PRICE_ID:-}" '{Variables:{
  BILLING_SECRET_ID:$s, PADDLE_ENVIRONMENT:"production", SITE:"https://turtlebox.studio",
  FROM_ADDR:"Turtlebox <account@turtlebox.studio>", REPLY_TO:"info@turtlebox.studio", CONFIG_SET:$c,
  CUSTOMERS_TABLE:$a, SUBSCRIPTIONS_TABLE:$b, TRANSACTIONS_TABLE:$t, ACCESS_PAST_DUE:"grant",
  CEEVEE_LICENSES_TABLE:$cl, CEEVEE_TRIALS_TABLE:$ct, BACKER_ACTIVATIONS_TABLE:$ba, BACKER_SEATS:"2", CEEVEE_PRICE_IDS:$cp, GOLDEN_PRICE_ID:$gp, GOLDEN_PLAID_PRICE_ID:$gpl, GOLDEN_PLAID_YEARLY_PRICE_ID:$gpy, GOLDEN_INVESTOR_PRICE_ID:$gi, GOLDEN_INVESTOR_YEARLY_PRICE_ID:$giy,
  BACKER_PRICE_IDS:"pri_01m7esmmmhtvqh0518kmb0xqdq", OPS_EMAIL:"info@turtlebox.studio"}}')
if aws lambda get-function --function-name $FN >/dev/null 2>&1; then
  aws lambda update-function-code --function-name $FN --zip-file fileb:///tmp/billing.zip >/dev/null
  aws lambda wait function-updated --function-name $FN
  aws lambda update-function-configuration --function-name $FN --runtime nodejs26.x --environment "$ENVJSON" --timeout 15 >/dev/null
else
  for i in 1 2 3 4 5 6; do
    aws lambda create-function --function-name $FN --runtime nodejs26.x --handler index.handler --role "$ROLE_ARN" \
      --zip-file fileb:///tmp/billing.zip --timeout 15 --memory-size 256 --environment "$ENVJSON" >/dev/null 2>/tmp/err.txt && break
    cat /tmp/err.txt; sleep 10
  done
fi
aws lambda wait function-active --function-name $FN

echo "== 5. Function URL =="
URL=$(aws lambda get-function-url-config --function-name $FN --query FunctionUrl --output text 2>/dev/null || true)
if [ -z "$URL" ] || [ "$URL" = "None" ]; then URL=$(aws lambda create-function-url-config --function-name $FN --auth-type NONE --query FunctionUrl --output text); fi
aws lambda add-permission --function-name $FN --statement-id url-invoke --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE >/dev/null 2>&1 || true
aws lambda add-permission --function-name $FN --statement-id url-invoke-fn --action lambda:InvokeFunction --principal '*' --invoked-via-function-url >/dev/null 2>&1 || true
URL_HOST=$(echo "$URL" | sed -E 's#https://([^/]+)/?#\1#')

echo "== 6. CloudFront: /api/billing/*, /api/ceevee/* and /api/backer/* before /api/* =="
CP=$(aws cloudfront list-cache-policies --type managed --query "CachePolicyList.Items[?CachePolicy.CachePolicyConfig.Name=='Managed-CachingDisabled'].CachePolicy.Id | [0]" --output text)
ORP=$(aws cloudfront list-origin-request-policies --type managed --query "OriginRequestPolicyList.Items[?OriginRequestPolicy.OriginRequestPolicyConfig.Name=='Managed-AllViewerExceptHostHeader'].OriginRequestPolicy.Id | [0]" --output text)
aws cloudfront get-distribution-config --id $DIST_ID > /tmp/cf.json
ETAG=$(jq -r .ETag /tmp/cf.json)
jq --arg dom "$URL_HOST" --arg cp "$CP" --arg orp "$ORP" '
  .DistributionConfig
  | .Origins.Items = ((.Origins.Items | map(select(.Id != "billing-lambda"))) + [{
      Id:"billing-lambda", DomainName:$dom, OriginPath:"", CustomHeaders:{Quantity:0},
      CustomOriginConfig:{HTTPPort:80, HTTPSPort:443, OriginProtocolPolicy:"https-only",
        OriginSslProtocols:{Quantity:1, Items:["TLSv1.2"]}, OriginReadTimeout:30, OriginKeepaliveTimeout:5}}])
  | .Origins.Quantity = (.Origins.Items | length)
  | (.DefaultCacheBehavior + {
      TargetOriginId:"billing-lambda", ViewerProtocolPolicy:"redirect-to-https", Compress:true, SmoothStreaming:false,
      AllowedMethods:{Quantity:7, Items:["GET","HEAD","OPTIONS","PUT","PATCH","POST","DELETE"], CachedMethods:{Quantity:2, Items:["GET","HEAD"]}},
      CachePolicyId:$cp, OriginRequestPolicyId:$orp, FunctionAssociations:{Quantity:0}}) as $b
  | .CacheBehaviors.Items = ([($b + {PathPattern:"/api/billing/*"}), ($b + {PathPattern:"/api/ceevee/*"}), ($b + {PathPattern:"/api/backer/*"})]
      + ((.CacheBehaviors.Items // []) | map(select(.PathPattern != "/api/billing/*" and .PathPattern != "/api/ceevee/*" and .PathPattern != "/api/backer/*"))))
  | .CacheBehaviors.Quantity = (.CacheBehaviors.Items | length)' /tmp/cf.json > /tmp/cf-new.json
aws cloudfront update-distribution --id $DIST_ID --if-match "$ETAG" --distribution-config file:///tmp/cf-new.json >/dev/null

echo "== 7. Deploy role may update the function =="
cat > /tmp/deploy-billing.json <<JSON
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["lambda:UpdateFunctionCode","lambda:GetFunction"],"Resource":"arn:aws:lambda:$REGION:$ACCOUNT:function:$FN"}]}
JSON
aws iam put-role-policy --role-name $DEPLOY_ROLE --policy-name deploy-billing --policy-document file:///tmp/deploy-billing.json

echo "== 8. Wait for CloudFront =="
aws cloudfront wait distribution-deployed --id $DIST_ID
echo "::notice title=result::Webhook URL for Paddle: https://turtlebox.studio/api/billing/webhook"

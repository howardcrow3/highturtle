#!/usr/bin/env bash
# AWS hosting for backer.live, Backer's own site. Safe to re-run: the deploy workflow runs it before every upload,
# and it only creates what is missing.
# Uses the existing Route 53 zone for backer.live (it already holds the domain's delegation) and creates: ACM certificate,
# private S3 bucket, CloudFront distribution, apex and www DNS records, and routes /api/report to the backer-report
# function (the one turtlebox.studio uses) once that function exists.
set -euo pipefail

DOMAIN=backer.live
BUCKET=backer.live
REPORT_FN=backer-report
REPORT_REGION=us-east-2
BUCKET_REGION=us-east-2
CACHE_POLICY=658327ea-f89d-4fab-a63d-7e88639e58f6   # Managed-CachingOptimized
CF_ZONE=Z2FDTNDATAQYW2                              # CloudFront alias hosted zone

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
note() { echo "::notice title=$1::$2"; }

echo "== 1. Hosted zone (must already exist) =="
ZONE_ID=$(aws route53 list-hosted-zones-by-name --dns-name "$DOMAIN" \
  --query "HostedZones[?Name=='$DOMAIN.'].Id | [0]" --output text | sed 's#/hostedzone/##')
if [ -z "$ZONE_ID" ] || [ "$ZONE_ID" = "None" ]; then
  echo "::error::No Route 53 hosted zone for $DOMAIN in this account. Not creating one: the domain's delegation points at an existing zone."
  exit 1
fi
NS=$(aws route53 get-hosted-zone --id "$ZONE_ID" --query 'DelegationSet.NameServers' --output text)
echo "zone $ZONE_ID ($NS)"

echo "== 2. Certificate (us-east-1) =="
CERT_ARN=$(aws acm list-certificates --region us-east-1 \
  --query "CertificateSummaryList[?DomainName=='$DOMAIN'].CertificateArn | [0]" --output text)
if [ -z "$CERT_ARN" ] || [ "$CERT_ARN" = "None" ]; then
  CERT_ARN=$(aws acm request-certificate --region us-east-1 --domain-name "$DOMAIN" \
    --subject-alternative-names "www.$DOMAIN" --validation-method DNS \
    --query CertificateArn --output text)
fi
for i in $(seq 1 24); do
  n=$(aws acm describe-certificate --region us-east-1 --certificate-arn "$CERT_ARN" \
    --query 'length(Certificate.DomainValidationOptions[?ResourceRecord!=null])' --output text)
  [ "$n" -ge 2 ] && break
  sleep 5
done
aws acm describe-certificate --region us-east-1 --certificate-arn "$CERT_ARN" \
  --query 'Certificate.DomainValidationOptions[].ResourceRecord' --output json |
  jq '{Changes: (unique_by(.Name) | map({Action:"UPSERT", ResourceRecordSet:{Name:.Name,Type:.Type,TTL:300,ResourceRecords:[{Value:.Value}]}}))}' \
  > /tmp/validation.json
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch file:///tmp/validation.json >/dev/null
aws acm wait certificate-validated --region us-east-1 --certificate-arn "$CERT_ARN"
echo "certificate issued"

echo "== 3. Bucket (private) =="
aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null || aws s3api create-bucket --bucket "$BUCKET" --region "$BUCKET_REGION" \
  --create-bucket-configuration LocationConstraint="$BUCKET_REGION"
aws s3api put-public-access-block --bucket "$BUCKET" --region "$BUCKET_REGION" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

echo "== 4. Origin access control =="
OAC_ID=$(aws cloudfront list-origin-access-controls \
  --query "OriginAccessControlList.Items[?Name=='backer-live-oac'].Id | [0]" --output text)
if [ -z "$OAC_ID" ] || [ "$OAC_ID" = "None" ]; then
  OAC_ID=$(aws cloudfront create-origin-access-control --origin-access-control-config \
    Name=backer-live-oac,Description=backer.live,SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3 \
    --query OriginAccessControl.Id --output text)
fi

echo "== 5. CloudFront distribution =="

DIST_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Aliases.Items!=null && contains(Aliases.Items,'$DOMAIN')].Id | [0]" --output text)
if [ -z "$DIST_ID" ] || [ "$DIST_ID" = "None" ]; then
  cat > /tmp/dist.json <<JSON
{
  "CallerReference": "backer-live-$(date +%s)",
  "Comment": "backer.live",
  "Enabled": true,
  "DefaultRootObject": "index.html",
  "PriceClass": "PriceClass_100",
  "HttpVersion": "http2and3",
  "IsIPV6Enabled": true,
  "Aliases": {"Quantity": 2, "Items": ["$DOMAIN", "www.$DOMAIN"]},
  "Origins": {"Quantity": 1, "Items": [{
    "Id": "site-bucket",
    "DomainName": "$BUCKET.s3.$BUCKET_REGION.amazonaws.com",
    "OriginAccessControlId": "$OAC_ID",
    "S3OriginConfig": {"OriginAccessIdentity": ""}
  }]},
  "DefaultCacheBehavior": {
    "TargetOriginId": "site-bucket",
    "ViewerProtocolPolicy": "redirect-to-https",
    "Compress": true,
    "CachePolicyId": "$CACHE_POLICY",
    "AllowedMethods": {"Quantity": 2, "Items": ["GET", "HEAD"]}
  },
  "CustomErrorResponses": {"Quantity": 2, "Items": [
    {"ErrorCode": 403, "ResponsePagePath": "/404.html", "ResponseCode": "404", "ErrorCachingMinTTL": 10},
    {"ErrorCode": 404, "ResponsePagePath": "/404.html", "ResponseCode": "404", "ErrorCachingMinTTL": 10}
  ]},
  "ViewerCertificate": {
    "ACMCertificateArn": "$CERT_ARN",
    "SSLSupportMethod": "sni-only",
    "MinimumProtocolVersion": "TLSv1.2_2021"
  }
}
JSON
  DIST_ID=$(aws cloudfront create-distribution --distribution-config file:///tmp/dist.json \
    --query Distribution.Id --output text)
fi
CF_DOMAIN=$(aws cloudfront get-distribution --id "$DIST_ID" --query Distribution.DomainName --output text)

echo "== 6. Bucket policy for CloudFront only =="
cat > /tmp/policy.json <<JSON
{"Version":"2012-10-17","Statement":[{
  "Sid":"AllowCloudFrontRead","Effect":"Allow",
  "Principal":{"Service":"cloudfront.amazonaws.com"},
  "Action":"s3:GetObject","Resource":"arn:aws:s3:::$BUCKET/*",
  "Condition":{"StringEquals":{"AWS:SourceArn":"arn:aws:cloudfront::$ACCOUNT:distribution/$DIST_ID"}}
}]}
JSON
aws s3api put-bucket-policy --bucket "$BUCKET" --region "$BUCKET_REGION" --policy file:///tmp/policy.json

echo "== 6b. /api/report to the Report an issue function, once that function exists (Report issue setup workflow) =="
REPORT_URL=$(aws lambda get-function-url-config --region "$REPORT_REGION" --function-name "$REPORT_FN" --query FunctionUrl --output text 2>/dev/null || true)
if [ -z "$REPORT_URL" ] || [ "$REPORT_URL" = "None" ]; then
  note "report" "No $REPORT_FN function URL in $REPORT_REGION yet, so /api/report is not routed. Run the Report issue setup workflow, then this deploy again."
elif aws cloudfront get-distribution-config --id "$DIST_ID" --query "DistributionConfig.CacheBehaviors.Items[?PathPattern=='/api/report'] | [0].PathPattern" --output text | grep -q api/report; then
  echo "/api/report already routed"
else
  REPORT_HOST=$(echo "$REPORT_URL" | sed -E 's#https://([^/]+)/?#\1#')
  NOCACHE=$(aws cloudfront list-cache-policies --type managed --query "CachePolicyList.Items[?CachePolicy.CachePolicyConfig.Name=='Managed-CachingDisabled'].CachePolicy.Id | [0]" --output text)
  ALLVIEWER=$(aws cloudfront list-origin-request-policies --type managed --query "OriginRequestPolicyList.Items[?OriginRequestPolicy.OriginRequestPolicyConfig.Name=='Managed-AllViewerExceptHostHeader'].OriginRequestPolicy.Id | [0]" --output text)
  aws cloudfront get-distribution-config --id "$DIST_ID" > /tmp/cf.json
  ETAG=$(jq -r .ETag /tmp/cf.json)
  jq --arg dom "$REPORT_HOST" --arg cp "$NOCACHE" --arg orp "$ALLVIEWER" '
    .DistributionConfig
    | .Origins.Items = ((.Origins.Items | map(select(.Id != "report-lambda"))) + [{
        Id:"report-lambda", DomainName:$dom, OriginPath:"", CustomHeaders:{Quantity:0},
        CustomOriginConfig:{HTTPPort:80, HTTPSPort:443, OriginProtocolPolicy:"https-only",
          OriginSslProtocols:{Quantity:1, Items:["TLSv1.2"]}, OriginReadTimeout:30, OriginKeepaliveTimeout:5}}])
    | .Origins.Quantity = (.Origins.Items | length)
    | .CacheBehaviors.Items = ([(.DefaultCacheBehavior + {
        PathPattern:"/api/report", TargetOriginId:"report-lambda", ViewerProtocolPolicy:"redirect-to-https", Compress:true, SmoothStreaming:false,
        AllowedMethods:{Quantity:7, Items:["GET","HEAD","OPTIONS","PUT","PATCH","POST","DELETE"], CachedMethods:{Quantity:2, Items:["GET","HEAD"]}},
        CachePolicyId:$cp, OriginRequestPolicyId:$orp, FunctionAssociations:{Quantity:0}})]
        + ((.CacheBehaviors.Items // []) | map(select(.PathPattern != "/api/report"))))
    | .CacheBehaviors.Quantity = (.CacheBehaviors.Items | length)' /tmp/cf.json > /tmp/cf-new.json
  aws cloudfront update-distribution --id "$DIST_ID" --if-match "$ETAG" --distribution-config file:///tmp/cf-new.json >/dev/null
  echo "/api/report routed to $REPORT_HOST"
fi

echo "== 7. DNS: apex and www to CloudFront =="
jq -n --arg cf "$CF_DOMAIN" --arg zone "$CF_ZONE" --arg d "$DOMAIN" '
  {Changes: [ ($d, "www."+$d) as $n | ("A","AAAA") as $t |
    {Action:"UPSERT", ResourceRecordSet:{Name:$n, Type:$t,
      AliasTarget:{HostedZoneId:$zone, DNSName:$cf, EvaluateTargetHealth:false}}} ]}' \
  > /tmp/dns.json
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch file:///tmp/dns.json >/dev/null

echo "DIST_ID=$DIST_ID" >> "${GITHUB_ENV:-/dev/null}"
note "result" "DIST_ID=$DIST_ID CF_DOMAIN=$CF_DOMAIN CERT_ARN=$CERT_ARN ZONE_ID=$ZONE_ID"

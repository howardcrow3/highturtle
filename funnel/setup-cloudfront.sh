#!/usr/bin/env bash
# Routes https://highturtle.com/api/dashboard/* and the dashboard pages (/dashboard, /dashboard/*) to the
# highturtle-funnel function URL (no caching, all viewer headers except Host, so the session cookie reaches it).
# The function serves the dashboard only to signed-in people with access and the sign-in page to everyone else.
# Safe to re-run: replaces its own origin and behaviors, leaves everything else as it is.
# These behaviors go FIRST so they win over any broader /api/* behavior and the S3 default.
set -euo pipefail
DIST_ID=${DIST_ID:-E3GVOW0DH898BT}
URL=$(aws cloudformation describe-stacks --stack-name highturtle-funnel --query "Stacks[0].Outputs[?OutputKey=='FunctionUrl'].OutputValue | [0]" --output text)
URL_HOST=$(echo "$URL" | sed -E 's#https://([^/]+)/?#\1#')
[ -n "$URL_HOST" ] && [ "$URL_HOST" != None ]
CP=$(aws cloudfront list-cache-policies --type managed --query "CachePolicyList.Items[?CachePolicy.CachePolicyConfig.Name=='Managed-CachingDisabled'].CachePolicy.Id | [0]" --output text)
ORP=$(aws cloudfront list-origin-request-policies --type managed --query "OriginRequestPolicyList.Items[?OriginRequestPolicy.OriginRequestPolicyConfig.Name=='Managed-AllViewerExceptHostHeader'].OriginRequestPolicy.Id | [0]" --output text)
aws cloudfront get-distribution-config --id "$DIST_ID" > /tmp/cf.json
ETAG=$(jq -r .ETag /tmp/cf.json)
jq --arg dom "$URL_HOST" --arg cp "$CP" --arg orp "$ORP" '
  .DistributionConfig
  | .Origins.Items = ((.Origins.Items | map(select(.Id != "funnel-lambda"))) + [{
      Id:"funnel-lambda", DomainName:$dom, OriginPath:"", CustomHeaders:{Quantity:0},
      CustomOriginConfig:{HTTPPort:80, HTTPSPort:443, OriginProtocolPolicy:"https-only",
        OriginSslProtocols:{Quantity:1, Items:["TLSv1.2"]}, OriginReadTimeout:30, OriginKeepaliveTimeout:5}}])
  | .Origins.Quantity = (.Origins.Items | length)
  | ([.DefaultCacheBehavior + {
      TargetOriginId:"funnel-lambda", ViewerProtocolPolicy:"redirect-to-https", Compress:true, SmoothStreaming:false,
      CachePolicyId:$cp, OriginRequestPolicyId:$orp, FunctionAssociations:{Quantity:0},
      LambdaFunctionAssociations:{Quantity:0}}] | .[0] | del(.ForwardedValues, .MinTTL, .DefaultTTL, .MaxTTL)) as $base
  | .CacheBehaviors.Items = (
      [ ($base + {PathPattern:"/api/dashboard/*",
          AllowedMethods:{Quantity:7, Items:["GET","HEAD","OPTIONS","PUT","PATCH","POST","DELETE"], CachedMethods:{Quantity:2, Items:["GET","HEAD"]}}}),
        ($base + {PathPattern:"/dashboard",
          AllowedMethods:{Quantity:2, Items:["GET","HEAD"], CachedMethods:{Quantity:2, Items:["GET","HEAD"]}}}),
        ($base + {PathPattern:"/dashboard/*",
          AllowedMethods:{Quantity:2, Items:["GET","HEAD"], CachedMethods:{Quantity:2, Items:["GET","HEAD"]}}}) ]
      + ((.CacheBehaviors.Items // []) | map(select(.PathPattern as $p | ["/api/dashboard/*","/dashboard","/dashboard/*"] | index($p) | not))))
  | .CacheBehaviors.Quantity = (.CacheBehaviors.Items | length)' /tmp/cf.json > /tmp/cf-new.json
if jq -e --arg dom "$URL_HOST" '.DistributionConfig.Origins.Items[] | select(.Id=="funnel-lambda" and .DomainName==$dom)' /tmp/cf.json >/dev/null \
  && jq -e '[.DistributionConfig.CacheBehaviors.Items[0:3][] | select(.TargetOriginId=="funnel-lambda") | .PathPattern] == ["/api/dashboard/*","/dashboard","/dashboard/*"]' /tmp/cf.json >/dev/null; then
  echo "CloudFront already routes /api/dashboard/* and /dashboard/*"; exit 0
fi
aws cloudfront update-distribution --id "$DIST_ID" --if-match "$ETAG" --distribution-config file:///tmp/cf-new.json >/dev/null
aws cloudfront wait distribution-deployed --id "$DIST_ID"
echo "CloudFront now routes /api/dashboard/* and the dashboard pages to the funnel function"

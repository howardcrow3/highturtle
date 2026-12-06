#!/usr/bin/env bash
# Log every SES event (send, delivery, bounce, complaint, delay, reject) for the High Turtle
# configuration sets to CloudWatch Logs, so "I never got the email" can be answered from the
# receiving server's own reply. Safe to re-run.
set -euo pipefail
REGION=${AWS_REGION:-us-east-2}
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
LOG_GROUP=/aws/events/ses-highturtle
RULE=ses-highturtle-events
BUS=arn:aws:events:$REGION:$ACCOUNT:event-bus/default

aws logs describe-log-groups --log-group-name-prefix $LOG_GROUP --query 'logGroups[].logGroupName' --output text | grep -qx $LOG_GROUP \
  || aws logs create-log-group --log-group-name $LOG_GROUP
aws logs put-retention-policy --log-group-name $LOG_GROUP --retention-in-days 90
LG_ARN=arn:aws:logs:$REGION:$ACCOUNT:log-group:$LOG_GROUP
aws logs put-resource-policy --policy-name eventbridge-to-ses-highturtle-logs --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":[\"events.amazonaws.com\",\"delivery.logs.amazonaws.com\"]},\"Action\":[\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"$LG_ARN:*\"}]}" >/dev/null
aws events put-rule --name $RULE --event-pattern '{"source":["aws.ses"]}' --state ENABLED >/dev/null
aws events put-targets --rule $RULE --targets "Id=logs,Arn=$LG_ARN" >/dev/null

TYPES='["SEND","DELIVERY","BOUNCE","COMPLAINT","REJECT","DELIVERY_DELAY","RENDERING_FAILURE"]'
for CS in $(aws sesv2 list-configuration-sets --query 'ConfigurationSets[]' --output text); do
  DEST="{\"Enabled\":true,\"MatchingEventTypes\":$TYPES,\"EventBridgeDestination\":{\"EventBusArn\":\"$BUS\"}}"
  if aws sesv2 get-configuration-set-event-destinations --configuration-set-name "$CS" --query 'EventDestinations[].Name' --output text | grep -qw eventbridge; then
    aws sesv2 update-configuration-set-event-destination --configuration-set-name "$CS" --event-destination-name eventbridge --event-destination "$DEST"
  else
    aws sesv2 create-configuration-set-event-destination --configuration-set-name "$CS" --event-destination-name eventbridge --event-destination "$DEST"
  fi
  echo "events on for configuration set $CS"
done

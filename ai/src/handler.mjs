// Lambda entry point: a streaming Function URL (Node 26; the AWS SDK v3 ships with the runtime, so nothing is
// bundled). core.mjs holds the logic; this file wires in DynamoDB, Bedrock, SSM and Secrets Manager.
/* global awslambda */
import { BedrockRuntimeClient, ConverseCommand, ConverseStreamCommand } from '@aws-sdk/client-bedrock-runtime';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { makeApp, MODELS } from './core.mjs';

const env = process.env;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const bedrock = new BedrockRuntimeClient({});
const ssm = new SSMClient({});
const secrets = new SecretsManagerClient({});
const epoch = () => Math.floor(Date.now() / 1000);
const list = (v) => new Set((v || '').split(',').map((s) => s.trim()).filter(Boolean));

// ---- config that changes without a deploy, cached briefly ----
// A failed read keeps the last good value; with none yet it fails closed ("off") and retries within seconds.
let modeCache = { at: 0, value: null, ttl: 0 };
async function mode() {
  if (Date.now() - modeCache.at < modeCache.ttl) return modeCache.value;
  try {
    const out = await ssm.send(new GetParameterCommand({ Name: env.MODE_PARAM }));
    const v = out.Parameter?.Value;
    modeCache = { at: Date.now(), value: ['on', 'paid-only', 'off'].includes(v) ? v : 'off', ttl: 60_000 };
  } catch (e) {
    console.error(JSON.stringify({ mode_error: e.name }));
    modeCache = { at: Date.now(), value: modeCache.value || 'off', ttl: 5_000 };
  }
  return modeCache.value;
}

let keyCache;
async function keys() {
  if (keyCache) return keyCache;
  const read = async (id) => (await secrets.send(new GetSecretValueCommand({ SecretId: id }))).SecretString;
  const [session, origin] = await Promise.all([read(env.SESSION_SECRET), read(env.ORIGIN_SECRET)]);
  keyCache = { session, origin };
  return keyCache;
}

// MODEL_HAIKU_ID / MODEL_HAIKU_PRICE="0.10,0.50" and so on override the defaults in core.mjs.
const models = Object.fromEntries(Object.entries(MODELS).map(([k, m]) => {
  const [inPerM, outPerM] = (env[`MODEL_${k.toUpperCase()}_PRICE`] || '').split(',').map(Number);
  return [k, { id: env[`MODEL_${k.toUpperCase()}_ID`] || m.id, inPerM: inPerM || m.inPerM, outPerM: outPerM || m.outPerM }];
}));

// ---- stores ----
const limits = {
  async hit(key, ttlSec) {
    const out = await ddb.send(new UpdateCommand({
      TableName: env.LIMITS_TABLE, Key: { pk: key },
      UpdateExpression: 'ADD n :one SET expiresAt = if_not_exists(expiresAt, :exp)',
      ExpressionAttributeValues: { ':one': 1, ':exp': epoch() + ttlSec }, ReturnValues: 'UPDATED_NEW',
    }));
    return out.Attributes.n;
  },
  async add(key, delta, ttlSec) {
    const out = await ddb.send(new UpdateCommand({
      TableName: env.LIMITS_TABLE, Key: { pk: key },
      UpdateExpression: 'ADD n :d SET expiresAt = :exp',
      ExpressionAttributeValues: { ':d': delta, ':exp': epoch() + ttlSec }, ReturnValues: 'UPDATED_NEW',
    }));
    return out.Attributes.n;
  },
  async claim(key, ttlSec) {
    try {
      await ddb.send(new PutCommand({
        TableName: env.LIMITS_TABLE, Item: { pk: key, expiresAt: epoch() + ttlSec }, ConditionExpression: 'attribute_not_exists(pk)',
      }));
      return true;
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  },
};

const usage = {
  // Adds amount only if the bucket stays within limit; null when it would not.
  async reserve(key, amount, limit) {
    if (amount > limit) return null;
    try {
      const out = await ddb.send(new UpdateCommand({
        TableName: env.USAGE_TABLE, Key: { pk: key },
        UpdateExpression: 'ADD used :n SET updatedAt = :t, #cap = :cap',
        ConditionExpression: 'attribute_not_exists(used) OR used <= :max',
        ExpressionAttributeNames: { '#cap': 'capacity' }, // a DynamoDB reserved word: written plainly, every call is refused
        ExpressionAttributeValues: { ':n': amount, ':max': limit - amount, ':t': new Date().toISOString(), ':cap': limit },
        ReturnValues: 'UPDATED_NEW',
      }));
      return out.Attributes.used;
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return null;
      throw e;
    }
  },
  async adjust(key, delta) {
    if (!delta) return usage.get(key);
    const out = await ddb.send(new UpdateCommand({
      TableName: env.USAGE_TABLE, Key: { pk: key }, UpdateExpression: 'ADD used :d',
      ExpressionAttributeValues: { ':d': delta }, ReturnValues: 'UPDATED_NEW',
    }));
    return Math.max(0, out.Attributes.used);
  },
  async get(key) {
    const out = await ddb.send(new GetCommand({ TableName: env.USAGE_TABLE, Key: { pk: key }, ConsistentRead: true }));
    return Math.max(0, out.Item?.used || 0);
  },
};

// Read-only view of the billing service's Paddle mirror.
const billing = {
  async subscriptions(customerId) {
    const rows = [];
    let ExclusiveStartKey;
    do {
      const out = await ddb.send(new QueryCommand({
        TableName: env.SUBSCRIPTIONS_TABLE, IndexName: 'customer-index',
        KeyConditionExpression: 'customer_id = :c', ExpressionAttributeValues: { ':c': customerId }, ExclusiveStartKey,
      }));
      rows.push(...(out.Items || []));
      ExclusiveStartKey = out.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return rows; // customer-index projects ALL attributes (infra/setup-billing.sh)
  },
  async ceeveeLicence(key) {
    return (await ddb.send(new GetCommand({ TableName: env.CEEVEE_LICENSES_TABLE, Key: { license_key: key } }))).Item || null;
  },
  async transaction(id) {
    return (await ddb.send(new GetCommand({ TableName: env.TRANSACTIONS_TABLE, Key: { transaction_id: id } }))).Item || null;
  },
};

// ---- Bedrock (Converse API works the same for Claude and Nova) ----
const toConverse = ({ modelId, system, messages, maxTokens }) => ({
  modelId,
  messages: messages.map((m) => ({ role: m.role, content: [{ text: m.content }] })),
  ...(system ? { system: [{ text: system }] } : {}),
  inferenceConfig: { maxTokens },
});
const ai = {
  // CloudFront waits at most 60 s for a byte, so a one-shot answer must finish inside that.
  async converse(req) {
    const out = await bedrock.send(new ConverseCommand(toConverse(req)), { abortSignal: AbortSignal.timeout(55_000) });
    const text = (out.output?.message?.content || []).map((c) => c.text || '').join('');
    return { text, inputTokens: out.usage?.inputTokens || 0, outputTokens: out.usage?.outputTokens || 0 };
  },
  async* stream(req) {
    const out = await bedrock.send(new ConverseStreamCommand(toConverse(req)), { abortSignal: AbortSignal.timeout(280_000) });
    for await (const ev of out.stream) {
      if (ev.contentBlockDelta?.delta?.text) yield { text: ev.contentBlockDelta.delta.text };
      if (ev.metadata?.usage) yield { inputTokens: ev.metadata.usage.inputTokens || 0, outputTokens: ev.metadata.usage.outputTokens || 0 };
    }
  },
};

// Daily spend counters for the dashboard: credits (1 credit = $0.001) and calls, per day, app and kind.
const spend = ({ day, app, kind, credits }) => ddb.send(new UpdateCommand({
  TableName: env.USAGE_TABLE, Key: { pk: `spend#${day}#${app}#${kind}` }, UpdateExpression: 'ADD credits :c, calls :one',
  ExpressionAttributeValues: { ':c': credits, ':one': 1 },
}));

// ---- company news (BlackUmber) ----
// Off until NEWS_URL is set. The secret holds one token per app: {"ceevee": "..."}.
let newsTokens;
async function news(name, body) {
  if (!env.NEWS_URL) return null;
  if (!newsTokens) newsTokens = JSON.parse((await secrets.send(new GetSecretValueCommand({ SecretId: env.NEWS_SECRET }))).SecretString);
  if (!newsTokens[name]) return null;
  const res = await fetch(`${env.NEWS_URL.replace(/\/+$/, '')}/api/v1/company-news`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25_000),
    headers: { 'content-type': 'application/json', 'x-api-key': newsTokens[name] }, body: JSON.stringify(body),
  });
  if (res.status === 401) newsTokens = undefined; // the token was changed: read it again next time
  return { status: res.status, body: await res.json().catch(() => null) };
}

const app = makeApp({
  mode, keys, models, limits, usage, billing, bedrock: ai, spend, news,
  trialMonthlyCredits: Number(env.TRIAL_MONTHLY_CREDITS) > 0 ? Number(env.TRIAL_MONTHLY_CREDITS) : undefined,
  licenceKeys: { golden: env.GOLDEN_LICENSE_PUBKEY, ceevee: env.CEEVEE_LICENSE_PUBKEY },
  prices: { golden: list(env.GOLDEN_AI_PRICE_IDS), goldenInvestor: list(env.GOLDEN_INVESTOR_AI_PRICE_IDS), ceevee: list(env.CEEVEE_AI_PRICE_IDS) },
});

export const handler = awslambda.streamifyResponse(async (event, responseStream) => {
  let res;
  try {
    res = await app(event);
  } catch (e) {
    console.error(JSON.stringify({ status: 500, error: e?.name }));
    res = { statusCode: 500, headers: { 'content-type': 'application/json' }, body: '{"error_code":"SERVER","error":"server error"}' };
  }
  const out = awslambda.HttpResponseStream.from(responseStream, { statusCode: res.statusCode, headers: res.headers });
  if (res.stream) {
    for await (const chunk of res.stream) out.write(chunk);
  } else {
    out.write(res.body || '');
  }
  out.end();
});

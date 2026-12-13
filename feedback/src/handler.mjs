// Lambda entry point (Node 26; the AWS SDK v3 ships with the runtime, so nothing is bundled).
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { makeApp, makeTurnstile, DEFAULT_ORIGINS } from './core.mjs';

const ddb = new DynamoDBClient({});

// Feedback items hold only strings and whole numbers.
const marshall = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)
  .map(([k, v]) => [k, typeof v === 'number' ? { N: String(v) } : { S: String(v) }]));
const TABLE = process.env.FEEDBACK_TABLE;
const LIMITS_TABLE = process.env.LIMITS_TABLE;
const USAGE_TABLE = process.env.USAGE_TABLE;

const store = {
  async put(item) {
    await ddb.send(new PutItemCommand({
      TableName: TABLE,
      Item: marshall(item),
      ConditionExpression: 'attribute_not_exists(id)',
    }));
  },
  async hit(key, ttlSec) {
    const out = await ddb.send(new UpdateItemCommand({
      TableName: LIMITS_TABLE,
      Key: { pk: { S: key } },
      UpdateExpression: 'ADD n :one SET expiresAt = if_not_exists(expiresAt, :exp)',
      ExpressionAttributeValues: { ':one': { N: '1' }, ':exp': { N: String(Math.floor(Date.now() / 1000) + ttlSec) } },
      ReturnValues: 'UPDATED_NEW',
    }));
    return Number(out.Attributes.n.N);
  },
  // Adds to one app-day's usage counters. UpdateExpression is capped at 4 KB, so large summaries go in chunks.
  async addCounters(pk, counters) {
    const entries = Object.entries(counters);
    for (let i = 0; i < entries.length; i += 100) {
      const chunk = entries.slice(i, i + 100);
      const names = {};
      const values = {};
      const parts = chunk.map(([k, n], j) => {
        names[`#a${j}`] = k;
        values[`:v${j}`] = { N: String(n) };
        return `#a${j} :v${j}`;
      });
      await ddb.send(new UpdateItemCommand({
        TableName: USAGE_TABLE,
        Key: { pk: { S: pk } },
        UpdateExpression: `ADD ${parts.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      }));
    }
  },
  // True when a limits row exists and has not expired (DynamoDB's TTL removes rows late, so check expiresAt too).
  async get(key) {
    const out = await ddb.send(new GetItemCommand({ TableName: LIMITS_TABLE, Key: { pk: { S: key } }, ConsistentRead: true }));
    const exp = Number(out.Item?.expiresAt?.N || 0);
    return Boolean(out.Item) && (!exp || exp > Date.now() / 1000);
  },
  async claim(key, ttlSec) {
    try {
      await ddb.send(new PutItemCommand({
        TableName: LIMITS_TABLE,
        Item: { pk: { S: key }, expiresAt: { N: String(Math.floor(Date.now() / 1000) + ttlSec) } },
        ConditionExpression: 'attribute_not_exists(pk)',
      }));
      return true;
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  },
};

const origins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_ORIGINS;
// Abuse switch: BLOCKED_INSTALLS is a comma-separated list of install ids (public keys) to refuse.
const blockedInstalls = new Set((process.env.BLOCKED_INSTALLS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
// Cloudflare Turnstile for the website forms: on when TURNSTILE_SECRET is set (GitHub secret, passed by the deploy).
const TURNSTILE_SECRET = (process.env.TURNSTILE_SECRET || '').trim();
const verifyHuman = TURNSTILE_SECRET && TURNSTILE_SECRET !== 'off' ? makeTurnstile(TURNSTILE_SECRET) : undefined;
// Proof-of-work check for the website forms: on when POW_KEY is set (kept in SSM, passed by the deploy).
const POW_KEY = (process.env.POW_KEY || '').trim();
const powKey = POW_KEY && POW_KEY !== 'off' ? POW_KEY : undefined;
const app = makeApp({ store, origins, blockedInstalls, verifyHuman, powKey });

export const handler = async (event) => {
  try {
    return await app(event);
  } catch (e) {
    console.error('feedback error', e);
    return { statusCode: 500, headers: { 'content-type': 'application/json' }, body: '{"error":"server error"}' };
  }
};

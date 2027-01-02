// The two Lambda entries: `handler` answers the apps, `refill` runs on a timer. Kept copies are in
// S3, and the AWS SDK comes with the runtime.
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createHandler } from "./handler.mjs";
import { createRefill } from "./refill.mjs";
import { madeUp, secFilings, twelveData } from "./sources.mjs";

const [s3, ssm, secrets] = [new S3Client({}), new SSMClient({}), new SecretsManagerClient({})];
const env = process.env;
const Bucket = env.CACHE_BUCKET;
// console.log puts the time before each line, and CloudWatch only counts a line that is JSON from its start.
const log = (line) => void process.stdout.write(`${line}\n`);

const storeIn = (under = "") => ({
  async get(key) {
    try {
      return await (await s3.send(new GetObjectCommand({ Bucket, Key: under + key }))).Body.transformToString();
    } catch (e) {
      if (e?.name === "NoSuchKey") return null;
      throw e;
    }
  },
  put: (key, Body) => s3.send(new PutObjectCommand({ Bucket, Key: under + key, Body })),
  async list(prefix) {
    const keys = [];
    let ContinuationToken;
    do {
      const r = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: under + prefix, ContinuationToken }));
      keys.push(...(r.Contents ?? []).map((o) => o.Key.slice(under.length)));
      ContinuationToken = r.NextContinuationToken;
    } while (ContinuationToken);
    return keys;
  },
});

/** A value read again when it is older than `seconds`, so a switch or a key takes effect without a deploy. */
function fresh(seconds, read) {
  let at = 0, value;
  return async () => {
    if (!at || Date.now() - at > seconds * 1000) [value, at] = [await read(), Date.now()];
    return value;
  };
}
const secret = async (SecretId) => (await secrets.send(new GetSecretValueCommand({ SecretId }))).SecretString ?? "";

/**
 * The off switch: "on" serves customers and fetches prices. "test" fetches made-up prices into a
 * corner of their own and serves nobody. Anything else, or no answer, is off.
 */
const mode = fresh(60, async () => {
  const r = await ssm.send(new GetParameterCommand({ Name: env.MODE_PARAM }));
  return r.Parameter?.Value?.trim() ?? "off";
});

let answer;
export async function handler(event) {
  answer ??= Promise.all([secret(env.PASS_SECRET_ID), secret(env.ORIGIN_SECRET_ID)]).then(([PASS_SECRET, ORIGIN_SECRET]) =>
    createHandler({ store: storeIn(), mode, env: { ...env, PASS_SECRET, ORIGIN_SECRET }, log }));
  try {
    return await (await answer)(event);
  } catch (e) {
    answer = undefined; // the secrets couldn't be read, so try again on the next request
    throw e;
  }
}

/** { twelveDataKey, secUserAgent }, put there by the deploy from the repository's secrets. */
const vendorSettings = fresh(300, async () => JSON.parse((await secret(env.VENDOR_SECRET_ID)) || "{}"));
let made = {};
export async function refill(_event, context) {
  const which = await mode();
  if (which !== "on" && which !== "test") return;
  const { twelveDataKey, secUserAgent } = which === "test" ? { twelveDataKey: "test" } : await vendorSettings();
  if (!twelveDataKey) return;
  const id = [which, twelveDataKey, secUserAgent].join();
  if (made.id !== id) {
    const test = madeUp();
    made = { id, run: which === "test"
      ? createRefill({ store: storeIn("test/"), vendor: test, news: test, env, log })
      : createRefill({ store: storeIn(), vendor: twelveData({ key: twelveDataKey }), news: secUserAgent ? secFilings({ userAgent: secUserAgent }) : null, env, log }) };
  }
  await made.run(() => context.getRemainingTimeInMillis() > 27_000);
}

// The Lambda entry: the handler with its kept copies in S3 (the AWS SDK comes with the runtime).
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHandler } from "./handler.mjs";
import { sourceFor } from "./sources.mjs";

const s3 = new S3Client({});
const Bucket = process.env.CACHE_BUCKET;

const store = {
  async get(Key) {
    try {
      return await (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToString();
    } catch (e) {
      if (e?.name === "NoSuchKey") return null;
      throw e;
    }
  },
  put: (Key, Body) => s3.send(new PutObjectCommand({ Bucket, Key, Body })),
  async claim(Key) {
    try {
      await s3.send(new PutObjectCommand({ Bucket, Key, Body: "", IfNoneMatch: "*" }));
      return true;
    } catch (e) {
      if (e?.name === "PreconditionFailed" || e?.name === "ConditionalRequestConflict") return false;
      throw e;
    }
  },
};

export const handler = createHandler({ store, source: sourceFor(process.env) });

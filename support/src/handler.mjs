// highturtle-support-inbound: SES stores each received email in S3 (in/...); S3 calls this function, which reads the
// message, keeps only text + attachment names in DynamoDB, and leaves the raw message in the private bucket.
// Nothing in a message is ever executed, rendered, fetched or forwarded. Messages that fail SES's virus scan are deleted.
import { S3Client, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { buildItem } from './ingest.mjs';

const s3 = new S3Client({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const MAX_READ = 2 * 1024 * 1024;

export async function handler(event) {
  const out = [];
  for (const rec of event.Records || []) {
    const bucket = rec.s3.bucket.name;
    const key = decodeURIComponent(rec.s3.object.key.replace(/\+/g, ' '));
    if (!key.startsWith('in/') || key === 'in/AMAZON_SES_SETUP_NOTIFICATION') continue;
    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${MAX_READ - 1}` }));
    const raw = Buffer.from(await obj.Body.transformToByteArray()).toString('latin1');
    // latin1 keeps the bytes intact for base64 and quoted-printable; text parts are decoded with their charset.
    const r = buildItem(raw, {
      receivedAt: obj.LastModified || new Date(), s3Key: key,
      allowedTo: (process.env.ALLOWED_TO || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    });
    if (r.drop) {
      if (r.drop === 'virus') await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      console.log(JSON.stringify({ dropped: r.drop }));
      out.push(r.drop);
      continue;
    }
    await db.send(new PutCommand({ TableName: process.env.SUPPORT_TABLE, Item: r.item }));
    console.log(JSON.stringify({ stored: r.item.status }));
    out.push(r.item.status);
  }
  return out;
}

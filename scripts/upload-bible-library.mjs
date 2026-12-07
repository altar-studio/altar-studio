#!/usr/bin/env node
/**
 * Uploads the Bible library (altar-bible/1 packs built by
 * `python3 scripts/convert-supersearch-bibles.py library <src> <dir>`) to Cloudflare R2:
 *
 *   bibles/<id>.json   one pack each, served as a download (Content-Disposition: attachment)
 *   bibles/index.json  the list the website's Bibles page reads
 *
 *   node scripts/upload-bible-library.mjs <dir> [--dry-run]
 *
 * R2 settings come from .env, as for scripts/release-upload.mjs. Only public-domain Bibles
 * belong in the library.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_URL'];
const PREFIX = 'bibles/';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const dryRun = args.includes('--dry-run');
if (!dir) {
  console.error('Usage: node scripts/upload-bible-library.mjs <dir> [--dry-run]');
  process.exit(1);
}

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // Fall back to whatever the shell exported.
}
const missing = R2_KEYS.filter((k) => !process.env[k]?.trim());
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(', ')}`);
  process.exit(1);
}
const r2 = Object.fromEntries(R2_KEYS.map((k) => [k, process.env[k].trim()]));
const publicBase = r2.R2_PUBLIC_URL.replace(/\/+$/, '');

const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
if (index.format !== 'altar-bible-library/1' || !Array.isArray(index.bibles)) throw new Error('index.json is not a Bible library index');
for (const b of index.bibles) {
  const pack = JSON.parse(fs.readFileSync(path.join(dir, b.file), 'utf8'));
  if (pack.format !== 'altar-bible/1' || pack.id !== b.id) throw new Error(`${b.file} is not the altar-bible/1 pack "${b.id}"`);
  b.url = `${publicBase}/${PREFIX}${b.file}`;
}
index.updatedAt = new Date().toISOString();

const endpoint = /^https?:\/\//.test(r2.R2_ACCOUNT_ID) ? new URL(r2.R2_ACCOUNT_ID).origin : `https://${r2.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
const client = new S3Client({
  region: 'auto',
  endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: r2.R2_ACCESS_KEY_ID, secretAccessKey: r2.R2_SECRET_ACCESS_KEY },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

async function put(key, body, extra) {
  if (dryRun) return console.log(`Dry run: ${key} (${(body.length / 1e6).toFixed(1)} MB)`);
  await client.send(new PutObjectCommand({ Bucket: r2.R2_BUCKET, Key: key, Body: body, ...extra }));
  console.log(`Uploaded ${publicBase}/${key}`);
}

const queue = [...index.bibles];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) {
      await put(PREFIX + b.file, fs.readFileSync(path.join(dir, b.file)), {
        ContentType: 'application/json; charset=utf-8',
        ContentDisposition: `attachment; filename="${b.file}"`,
        CacheControl: 'public, max-age=86400',
      });
    }
  }),
);
await put(PREFIX + 'index.json', Buffer.from(JSON.stringify(index, null, 1)), {
  ContentType: 'application/json; charset=utf-8',
  CacheControl: 'no-cache',
});
console.log(`${index.bibles.length} Bibles in ${publicBase}/${PREFIX}index.json`);

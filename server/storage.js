import { S3Client, PutObjectCommand, DeleteObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import crypto from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';

const requiredR2Variables = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_URL',
];
let s3Client;

function getR2Value(name) {
  return process.env[name]?.trim() || '';
}

function isValidPublicUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export function getR2EnvironmentDiagnostics() {
  return Object.fromEntries(
    requiredR2Variables.map((name) => [name, getR2Value(name) ? 'present' : 'missing']),
  );
}

export function getR2ConfigurationStatus() {
  const missingVariables = requiredR2Variables.filter((name) => !getR2Value(name));
  const invalidVariables = [];
  const publicUrl = getR2Value('R2_PUBLIC_URL');

  if (publicUrl && !isValidPublicUrl(publicUrl)) {
    invalidVariables.push('R2_PUBLIC_URL');
  }

  return {
    configured: missingVariables.length === 0 && invalidVariables.length === 0,
    missingVariables,
    invalidVariables,
  };
}

export function isR2Configured() {
  return getR2ConfigurationStatus().configured;
}

function createClient() {
  const configuration = getR2ConfigurationStatus();
  if (!configuration.configured) {
    const error = new Error('Cloudflare R2 is not configured');
    error.code = 'R2_NOT_CONFIGURED';
    throw error;
  }

  if (!s3Client) {
    s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${getR2Value('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: getR2Value('R2_ACCESS_KEY_ID'),
        secretAccessKey: getR2Value('R2_SECRET_ACCESS_KEY'),
      },
    });
  }
  return s3Client;
}

export async function checkR2Connectivity() {
  const configuration = getR2ConfigurationStatus();
  if (!configuration.configured) {
    return { status: 'misconfigured', ...configuration };
  }

  try {
    await createClient().send(
      new HeadBucketCommand({ Bucket: getR2Value('R2_BUCKET_NAME') }),
      { abortSignal: AbortSignal.timeout(5000) },
    );
    return {
      status: 'connected',
      ...configuration,
    };
  } catch (error) {
    const rawCode = error?.Code || error?.code || error?.name || 'UnknownError';
    const errorCode = String(rawCode).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'UnknownError';
    return {
      status: 'connection_failed',
      ...configuration,
      errorCode,
      ...(Number.isInteger(error?.$metadata?.httpStatusCode)
        ? { httpStatusCode: error.$metadata.httpStatusCode }
        : {}),
    };
  }
}

export async function uploadToR2(file) {
  if (!file) throw new Error('No file provided');

  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  if (!allowedTypes.has(file.mimetype)) {
    const error = new Error('Only JPEG, PNG, WEBP, and GIF images are allowed');
    error.code = 'INVALID_IMAGE_TYPE';
    throw error;
  }

  if (file.size > 5 * 1024 * 1024) {
    const error = new Error('Image must be smaller than 5 MB');
    error.code = 'IMAGE_TOO_LARGE';
    throw error;
  }

  let body = file.buffer;
  let contentType = file.mimetype;
  let extension = path.extname(file.originalname).toLowerCase() || '.jpg';

  if (file.mimetype !== 'image/gif') {
    try {
      body = await sharp(file.buffer)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
    } catch (cause) {
      const error = new Error('Image processing failed', { cause });
      error.code = 'INVALID_IMAGE';
      throw error;
    }
    contentType = 'image/webp';
    extension = '.webp';
  }

  const key = `products/${crypto.randomUUID()}${extension}`;

  const client = createClient();
  try {
    await client.send(new PutObjectCommand({
      Bucket: getR2Value('R2_BUCKET_NAME'),
      Key: key,
      Body: body,
      ContentType: contentType,
    }));
  } catch (cause) {
    const error = new Error('Cloudflare R2 rejected or failed to store the image', { cause });
    error.code = 'R2_UPLOAD_FAILED';
    throw error;
  }

  const publicUrl = getR2Value('R2_PUBLIC_URL').replace(/\/+$/, '');
  return { key, url: publicUrl ? `${publicUrl}/${key}` : key };
}

export async function deleteFromR2(key) {
  if (!key) return;
  await createClient().send(new DeleteObjectCommand({
    Bucket: getR2Value('R2_BUCKET_NAME'),
    Key: key,
  }));
}

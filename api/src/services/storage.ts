import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { env, type StorageEnv } from '../config/env.js';
import { notFound, setupRequired } from '../http/errors.js';

/**
 * Cloudflare R2 (S3 compatible) object storage for ad files, evidence crops and report PDFs.
 * Nothing here is faked: without R2 configuration every call answers 503 setup_required.
 */

/** The browser PUTs the file within five minutes of asking for the URL. */
export const UPLOAD_URL_TTL_SECONDS = 300;
/** Signed read URLs are short lived and never logged. */
export const DOWNLOAD_URL_TTL_SECONDS = 900;

let cachedClient: S3Client | null = null;

export function isStorageConfigured(): boolean {
  return env.storage !== null;
}

function storage(): StorageEnv {
  if (!env.storage) throw setupRequired('File storage (R2)');
  return env.storage;
}

function client(): S3Client {
  if (cachedClient) return cachedClient;
  const config = storage();
  cachedClient = new S3Client({
    region: 'auto',
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  return cachedClient;
}

export interface SignedUrl {
  url: string;
  expiresAt: string;
}

function expiresAt(seconds: number): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

/** Object key for a newly created upload. Keeps tenant data in its own prefix. */
export function objectKeyForUpload(brokerageId: string, uploadId: string, filename: string): string {
  const safeName = filename
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(-120);
  return `brokerages/${brokerageId}/uploads/${uploadId}/${safeName || 'file'}`;
}

/** Conventional key for the generated PDF of an inspection. */
export function reportObjectKey(inspectionId: string): string {
  return `inspections/${inspectionId}/report.pdf`;
}

export interface UploadUrlInput {
  key: string;
  contentType: string;
  sizeBytes: number;
  expiresInSeconds?: number;
}

export async function createUploadUrl(input: UploadUrlInput): Promise<SignedUrl> {
  const config = storage();
  const ttl = input.expiresInSeconds ?? UPLOAD_URL_TTL_SECONDS;
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: input.key,
    ContentType: input.contentType,
    ContentLength: input.sizeBytes,
  });
  const url = await getSignedUrl(client(), command, { expiresIn: ttl });
  return { url, expiresAt: expiresAt(ttl) };
}

export async function createDownloadUrl(
  key: string,
  expiresInSeconds: number = DOWNLOAD_URL_TTL_SECONDS,
): Promise<SignedUrl> {
  const config = storage();
  const command = new GetObjectCommand({ Bucket: config.bucket, Key: key });
  const url = await getSignedUrl(client(), command, { expiresIn: expiresInSeconds });
  return { url, expiresAt: expiresAt(expiresInSeconds) };
}

/**
 * Signed URL for optional media (thumbnail, evidence crop). Returns null when storage is
 * not configured or signing fails, so a detail page still renders its text.
 */
export async function createDownloadUrlOrNull(
  key: string | null | undefined,
  expiresInSeconds: number = DOWNLOAD_URL_TTL_SECONDS,
): Promise<string | null> {
  if (!key || !isStorageConfigured()) return null;
  try {
    const signed = await createDownloadUrl(key, expiresInSeconds);
    return signed.url;
  } catch (error) {
    console.warn(`[storage] could not sign object url: ${(error as Error).message}`);
    return null;
  }
}

export interface StoredObject {
  body: Buffer;
  contentType: string | null;
}

/** Stored object with its content type. */
export async function getStoredObject(key: string): Promise<StoredObject> {
  const config = storage();
  try {
    const result = await client().send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    if (!result.Body) throw notFound('Stored file not found.');
    const bytes = await result.Body.transformToByteArray();
    return { body: Buffer.from(bytes), contentType: result.ContentType ?? null };
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === 'NoSuchKey' || name === 'NotFound') throw notFound('Stored file not found.');
    throw error;
  }
}

/** Bytes of a stored object. Used by the pipeline to read the uploaded ad file. */
export async function getObjectBuffer(key: string): Promise<Buffer> {
  const stored = await getStoredObject(key);
  return stored.body;
}

/** Stores an object (evidence crop, report PDF) at `key`. */
export async function putObject(
  key: string,
  body: Uint8Array | string,
  contentType: string,
): Promise<void> {
  const config = storage();
  await client().send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function deleteObject(key: string): Promise<void> {
  const config = storage();
  await client().send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
}

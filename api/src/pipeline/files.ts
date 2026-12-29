/**
 * File inspection: real type detection from magic bytes (never the extension or
 * the declared MIME type), size limits, PDF page count and video duration.
 *
 * The PDF/video probers run child processes (`pdfinfo`, `ffprobe`); they are
 * injectable so the validation logic is testable without any binaries.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { FileType } from './types.js';

const execFileAsync = promisify(execFile);

export const ACCEPTED_MIME_TYPES: Record<string, FileType> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'application/pdf': 'pdf',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
};

export interface FileLimits {
  maxImageBytes: number;
  maxPdfBytes: number;
  maxVideoBytes: number;
  maxPdfPages: number;
  maxVideoSeconds: number;
}

const MB = 1024 * 1024;

export const DEFAULT_FILE_LIMITS: FileLimits = {
  maxImageBytes: 20 * MB,
  maxPdfBytes: 20 * MB,
  maxVideoBytes: 100 * MB,
  maxPdfPages: 10,
  maxVideoSeconds: 60,
};

export type FileValidationCode =
  | 'unsupported_type'
  | 'empty_file'
  | 'file_too_large'
  | 'too_many_pages'
  | 'video_too_long'
  | 'probe_failed';

/** Typed validation failure. The API maps this to `422 validation_failed`. */
export class FileValidationError extends Error {
  readonly code: FileValidationCode;
  readonly httpStatus = 422;
  readonly details: Record<string, unknown>;

  constructor(code: FileValidationCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'FileValidationError';
    this.code = code;
    this.details = details;
  }
}

export interface DetectedFileType {
  type: FileType;
  mimeType: string;
}

function asciiAt(buffer: Buffer, offset: number, length: number): string {
  if (buffer.length < offset + length) return '';
  return buffer.subarray(offset, offset + length).toString('latin1');
}

function hasPrefix(buffer: Buffer, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[i] !== bytes[i]) return false;
  }
  return true;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const EBML_SIGNATURE = [0x1a, 0x45, 0xdf, 0xa3];

const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'mp71',
  'avc1',
  'dash',
  'm4v ',
  'm4a ',
  'f4v ',
  'mmp4',
  'msnv',
]);

/**
 * Detect the real file type from the first bytes of the buffer.
 * Returns null for anything that is not an accepted image, PDF or video.
 */
export function detectFileType(buffer: Buffer): DetectedFileType | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  if (hasPrefix(buffer, PNG_SIGNATURE)) {
    return { type: 'image', mimeType: 'image/png' };
  }
  if (hasPrefix(buffer, [0xff, 0xd8, 0xff])) {
    return { type: 'image', mimeType: 'image/jpeg' };
  }
  if (asciiAt(buffer, 0, 4) === 'RIFF' && asciiAt(buffer, 8, 4) === 'WEBP') {
    return { type: 'image', mimeType: 'image/webp' };
  }
  if (buffer.subarray(0, Math.min(buffer.length, 1024)).includes('%PDF-')) {
    return { type: 'pdf', mimeType: 'application/pdf' };
  }
  if (asciiAt(buffer, 4, 4) === 'ftyp') {
    const brand = asciiAt(buffer, 8, 4).toLowerCase();
    if (brand === 'qt  ') return { type: 'video', mimeType: 'video/quicktime' };
    if (MP4_BRANDS.has(brand) || brand.startsWith('3g')) {
      return { type: 'video', mimeType: 'video/mp4' };
    }
    // Any other ISO base media brand is still an MP4 container.
    return { type: 'video', mimeType: 'video/mp4' };
  }
  if (hasPrefix(buffer, EBML_SIGNATURE)) {
    const header = buffer.subarray(0, Math.min(buffer.length, 128)).toString('latin1');
    if (header.includes('webm')) return { type: 'video', mimeType: 'video/webm' };
    return null;
  }
  return null;
}

export interface MediaProber {
  /** Page count of a PDF file on disk. */
  pdfPages(filePath: string): Promise<number>;
  /** Duration in seconds of a video file on disk. */
  videoDurationSeconds(filePath: string): Promise<number>;
}

function parsePdfPages(stdout: string): number {
  const match = /Pages:\s+(\d+)/i.exec(stdout);
  if (!match?.[1]) {
    throw new FileValidationError('probe_failed', 'Could not read the PDF page count.');
  }
  return Number.parseInt(match[1], 10);
}

function parseDuration(stdout: string): number {
  const value = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(value)) {
    throw new FileValidationError('probe_failed', 'Could not read the video duration.');
  }
  return value;
}

/** Real prober backed by `pdfinfo` and `ffprobe` (installed in the API image). */
export function createSystemProber(): MediaProber {
  return {
    async pdfPages(filePath: string): Promise<number> {
      try {
        const { stdout } = await execFileAsync('pdfinfo', [filePath], {
          timeout: 20_000,
          maxBuffer: 4 * MB,
        });
        return parsePdfPages(stdout);
      } catch (error) {
        if (error instanceof FileValidationError) throw error;
        throw new FileValidationError('probe_failed', 'Could not read the PDF metadata.', {
          cause: error instanceof Error ? error.message : String(error),
        });
      }
    },
    async videoDurationSeconds(filePath: string): Promise<number> {
      try {
        const { stdout } = await execFileAsync(
          'ffprobe',
          [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'default=noprint_wrappers=1:nokey=1',
            filePath,
          ],
          { timeout: 20_000, maxBuffer: 4 * MB },
        );
        return parseDuration(stdout);
      } catch (error) {
        if (error instanceof FileValidationError) throw error;
        throw new FileValidationError('probe_failed', 'Could not read the video metadata.', {
          cause: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

export interface TempProbeFile {
  path: string;
  cleanup: () => Promise<void>;
}

export type TempWriter = (buffer: Buffer, extension: string) => Promise<TempProbeFile>;

const defaultTempWriter: TempWriter = async (buffer, extension) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'addycheck-probe-'));
  const filePath = path.join(dir, `input${extension}`);
  await writeFile(filePath, buffer);
  return {
    path: filePath,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
};

function extensionFor(mimeType: string): string {
  switch (mimeType) {
    case 'application/pdf':
      return '.pdf';
    case 'video/mp4':
      return '.mp4';
    case 'video/quicktime':
      return '.mov';
    case 'video/webm':
      return '.webm';
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    default:
      return '.bin';
  }
}

export interface InspectedFile {
  type: FileType;
  mimeType: string;
  declaredMimeType: string | null;
  sizeBytes: number;
  pages: number | null;
  durationSeconds: number | null;
  limits: FileLimits;
  mimeTypeMatchesDeclaration: boolean;
}

export interface InspectFileOptions {
  prober?: MediaProber;
  limits?: Partial<FileLimits>;
  writeTemp?: TempWriter;
}

function resolveLimits(overrides: Partial<FileLimits> | undefined): FileLimits {
  return { ...DEFAULT_FILE_LIMITS, ...(overrides ?? {}) };
}

/** Any prober failure becomes a typed `probe_failed` error. */
async function probe<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof FileValidationError) throw error;
    throw new FileValidationError('probe_failed', 'Could not read the file metadata.', {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Validate an uploaded file: real type, size limit for that type, PDF page count
 * and video duration. Throws `FileValidationError` with a typed code.
 */
export async function inspectFile(
  buffer: Buffer,
  declaredMimeType?: string | null,
  options: InspectFileOptions = {},
): Promise<InspectedFile> {
  const limits = resolveLimits(options.limits);
  const declared = (declaredMimeType ?? '').trim().toLowerCase() || null;

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new FileValidationError('empty_file', 'The uploaded file is empty.');
  }

  const detected = detectFileType(buffer);
  if (detected === null) {
    throw new FileValidationError(
      'unsupported_type',
      'Only JPEG, PNG, WebP, PDF, MP4, MOV and WebM files are accepted.',
      { declaredMimeType: declared },
    );
  }

  const maxBytes =
    detected.type === 'video'
      ? limits.maxVideoBytes
      : detected.type === 'pdf'
        ? limits.maxPdfBytes
        : limits.maxImageBytes;

  if (buffer.length > maxBytes) {
    throw new FileValidationError(
      'file_too_large',
      detected.type === 'video'
        ? 'Videos must be 100 MB or smaller.'
        : 'Images and PDFs must be 20 MB or smaller.',
      { sizeBytes: buffer.length, maxBytes, type: detected.type },
    );
  }

  const mimeTypeMatchesDeclaration = declared === null || declared === detected.mimeType;

  const base: InspectedFile = {
    type: detected.type,
    mimeType: detected.mimeType,
    declaredMimeType: declared,
    sizeBytes: buffer.length,
    pages: null,
    durationSeconds: null,
    limits,
    mimeTypeMatchesDeclaration,
  };

  if (detected.type === 'image') return base;

  const prober = options.prober ?? createSystemProber();
  const writeTemp = options.writeTemp ?? defaultTempWriter;
  const temp = await writeTemp(buffer, extensionFor(detected.mimeType));
  try {
    if (detected.type === 'pdf') {
      const pages = await probe(() => prober.pdfPages(temp.path));
      if (!Number.isFinite(pages) || pages < 1) {
        throw new FileValidationError('probe_failed', 'The PDF has no readable pages.');
      }
      if (pages > limits.maxPdfPages) {
        throw new FileValidationError(
          'too_many_pages',
          `PDFs must be ${limits.maxPdfPages} pages or fewer.`,
          { pages, maxPages: limits.maxPdfPages },
        );
      }
      return { ...base, pages };
    }

    const durationSeconds = await probe(() => prober.videoDurationSeconds(temp.path));
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new FileValidationError('probe_failed', 'The video has no readable duration.');
    }
    if (durationSeconds > limits.maxVideoSeconds) {
      throw new FileValidationError(
        'video_too_long',
        `Videos must be ${limits.maxVideoSeconds} seconds or shorter.`,
        { durationSeconds, maxSeconds: limits.maxVideoSeconds },
      );
    }
    return { ...base, durationSeconds };
  } finally {
    await temp.cleanup().catch(() => undefined);
  }
}

/** SHA-256 of the uploaded bytes, used for the audit log and retention. */
export function sha256Hex(buffer: Buffer | string): string {
  return createHash('sha256').update(buffer).digest('hex');
}

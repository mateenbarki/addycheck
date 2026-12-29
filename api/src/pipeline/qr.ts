/**
 * QR decoding with @zxing/library on sharp-decoded RGBA pixel data.
 *
 * Deliberate constraints:
 *  - No language model is ever involved in decoding.
 *  - The decoded value is NEVER returned: only a SHA-256 hash, the position, the
 *    size relative to the frame, whether it is cropped at an edge, the estimated
 *    on-screen time (video), a contrast estimate and a readability verdict.
 *  - The URL inside a QR code is never opened or fetched. A decoded QR code is
 *    evidence, never verification.
 */

import { createHash } from 'node:crypto';

import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';
import sharp from 'sharp';

export type QrIssue = 'too_small' | 'low_contrast' | 'cropped' | 'brief' | 'unreadable';

export type QrVerdict = 'readable' | QrIssue;

export interface QrPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface QrCodeResult {
  /** SHA-256 (first 16 hex chars) of the decoded payload. The value itself is not kept. */
  valueHash: string;
  valueLength: number;
  containsUrl: boolean;
  /** SHA-256 (first 16 hex chars) of the URL host, when the payload is a URL. */
  hostnameHash: string | null;
  position: QrPosition;
  sizePixels: number;
  /** Shortest QR side divided by the shortest frame side. */
  sizeRatio: number;
  croppedAtEdge: boolean;
  /** Normalised luminance range inside the code (0..1). */
  contrast: number;
  /** Only set for video, from the merged per-frame detections. */
  estimatedOnScreenSeconds: number | null;
  verdict: QrVerdict;
  issues: QrIssue[];
  reason: string;
  readable: boolean;
}

export interface QrPixelSource {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  /** 4 = RGBA (default), 1 = grayscale luminance. */
  channels?: 1 | 4;
}

export interface QrDecodeOptions {
  maxCodes?: number;
  /** Shortest QR side / shortest frame side below this is "too small". */
  minSizeRatio?: number;
  minSizePixels?: number;
  minContrast?: number;
  minOnScreenSeconds?: number;
  /** Skip the 2x upscale attempt (tests). */
  allowUpscale?: boolean;
  /** Known on-screen time for this single frame (video frames: 1 / fps). */
  visibleSeconds?: number | null;
}

export const QR_MIN_SIZE_RATIO = 0.06;
export const QR_MIN_SIZE_PIXELS = 60;
export const QR_MIN_CONTRAST = 0.35;
export const QR_MIN_ON_SCREEN_SECONDS = 1.5;
export const QR_MAX_CODES = 6;

const HASH_LENGTH = 16;

export function hashValue(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, HASH_LENGTH);
}

const URL_PATTERN = /^(?:https?:\/\/|www\.)\S+$/i;

function extractHostname(payload: string): string | null {
  const trimmed = payload.trim();
  if (!URL_PATTERN.test(trimmed)) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withScheme);
    return url.hostname.length > 0 ? url.hostname : null;
  } catch {
    return null;
  }
}

function toLuminance(source: QrPixelSource): Uint8ClampedArray {
  const { data, width, height } = source;
  const channels = source.channels ?? 4;
  const pixels = width * height;
  const out = new Uint8ClampedArray(pixels);
  if (channels === 1) {
    for (let i = 0; i < pixels; i += 1) out[i] = data[i] ?? 0;
    return out;
  }
  for (let i = 0; i < pixels; i += 1) {
    const offset = i * 4;
    const r = data[offset] ?? 0;
    const g = data[offset + 1] ?? 0;
    const b = data[offset + 2] ?? 0;
    out[i] = (r + 2 * g + b) / 4;
  }
  return out;
}

function invert(luminance: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(luminance.length);
  for (let i = 0; i < luminance.length; i += 1) out[i] = 255 - (luminance[i] ?? 0);
  return out;
}

function upscale(
  luminance: Uint8ClampedArray,
  width: number,
  height: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  const scale = 2;
  const nextWidth = width * scale;
  const nextHeight = height * scale;
  const out = new Uint8ClampedArray(nextWidth * nextHeight);
  for (let y = 0; y < nextHeight; y += 1) {
    const sourceY = Math.floor(y / scale);
    for (let x = 0; x < nextWidth; x += 1) {
      const sourceX = Math.floor(x / scale);
      out[y * nextWidth + x] = luminance[sourceY * width + sourceX] ?? 0;
    }
  }
  return { data: out, width: nextWidth, height: nextHeight };
}

interface RawDecode {
  text: string;
  points: Array<{ x: number; y: number }>;
}

function decodeOnce(
  luminance: Uint8ClampedArray,
  width: number,
  height: number,
): RawDecode | null {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints as Map<DecodeHintType, unknown>);
  try {
    const source = new RGBLuminanceSource(luminance, width, height);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const result = reader.decode(bitmap);
    const text = result.getText();
    if (!text) return null;
    const points = (result.getResultPoints() ?? [])
      .map((point) => ({ x: point.getX(), y: point.getY() }))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    return { text, points };
  } catch {
    // NotFoundException / ChecksumException / FormatException: no QR here.
    return null;
  } finally {
    reader.reset();
  }
}

function boundsOf(
  points: Array<{ x: number; y: number }>,
  width: number,
  height: number,
): QrPosition {
  if (points.length === 0) {
    // No result points: fall back to the whole frame (still a real detection).
    return { x: 0, y: 0, width, height };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  // Result points sit on the three finder patterns, so the code extends a little
  // beyond them; pad by ~12% of the pattern box.
  const rawWidth = Math.max(1, maxX - minX);
  const rawHeight = Math.max(1, maxY - minY);
  const padX = rawWidth * 0.12;
  const padY = rawHeight * 0.12;
  const x = Math.max(0, Math.round(minX - padX));
  const y = Math.max(0, Math.round(minY - padY));
  const right = Math.min(width, Math.round(maxX + padX));
  const bottom = Math.min(height, Math.round(maxY + padY));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

function contrastInRegion(
  luminance: Uint8ClampedArray,
  width: number,
  height: number,
  region: QrPosition,
): number {
  const values: number[] = [];
  const stepX = Math.max(1, Math.floor(region.width / 48));
  const stepY = Math.max(1, Math.floor(region.height / 48));
  for (let y = region.y; y < Math.min(height, region.y + region.height); y += stepY) {
    for (let x = region.x; x < Math.min(width, region.x + region.width); x += stepX) {
      values.push(luminance[y * width + x] ?? 0);
    }
  }
  if (values.length < 4) return 0;
  values.sort((a, b) => a - b);
  const low = values[Math.floor(values.length * 0.1)] ?? 0;
  const high = values[Math.floor(values.length * 0.9)] ?? 0;
  return Math.min(1, Math.max(0, (high - low) / 255));
}

function blankRegion(
  luminance: Uint8ClampedArray,
  width: number,
  height: number,
  region: QrPosition,
): void {
  const padX = Math.round(region.width * 0.1);
  const padY = Math.round(region.height * 0.1);
  const x0 = Math.max(0, region.x - padX);
  const y0 = Math.max(0, region.y - padY);
  const x1 = Math.min(width, region.x + region.width + padX);
  const y1 = Math.min(height, region.y + region.height + padY);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) luminance[y * width + x] = 255;
  }
}

function assess(
  position: QrPosition,
  frameWidth: number,
  frameHeight: number,
  contrast: number,
  visibleSeconds: number | null,
  options: QrDecodeOptions,
): { issues: QrIssue[]; verdict: QrVerdict; reason: string; readable: boolean } {
  const minSizeRatio = options.minSizeRatio ?? QR_MIN_SIZE_RATIO;
  const minSizePixels = options.minSizePixels ?? QR_MIN_SIZE_PIXELS;
  const minContrast = options.minContrast ?? QR_MIN_CONTRAST;
  const minOnScreen = options.minOnScreenSeconds ?? QR_MIN_ON_SCREEN_SECONDS;

  const shortestSide = Math.min(position.width, position.height);
  const sizeRatio =
    Math.min(frameWidth, frameHeight) === 0
      ? 0
      : shortestSide / Math.min(frameWidth, frameHeight);

  const edgeMargin = Math.max(2, Math.round(Math.min(frameWidth, frameHeight) * 0.02));
  const cropped =
    position.x <= edgeMargin ||
    position.y <= edgeMargin ||
    position.x + position.width >= frameWidth - edgeMargin ||
    position.y + position.height >= frameHeight - edgeMargin;

  const issues: QrIssue[] = [];
  if (shortestSide < minSizePixels || sizeRatio < minSizeRatio) issues.push('too_small');
  if (cropped) issues.push('cropped');
  if (contrast < minContrast) issues.push('low_contrast');
  if (visibleSeconds !== null && visibleSeconds < minOnScreen) issues.push('brief');

  const reasons: Record<QrIssue, string> = {
    too_small: `the code is only ${Math.round(sizeRatio * 100)}% of the frame`,
    cropped: 'the code is cut off by the edge of the frame',
    low_contrast: `contrast is ${(contrast * 100).toFixed(0)}%`,
    brief: `the code is on screen for about ${(visibleSeconds ?? 0).toFixed(1)}s`,
    unreadable: 'the code could not be decoded',
  };

  const priority: QrIssue[] = ['too_small', 'cropped', 'low_contrast', 'brief'];
  const verdict: QrVerdict = priority.find((issue) => issues.includes(issue)) ?? 'readable';
  const reason =
    issues.length === 0
      ? 'Decoded cleanly at a readable size and contrast.'
      : `Decoded, but ${issues.map((issue) => reasons[issue]).join('; ')}.`;

  return { issues, verdict, reason, readable: issues.length === 0 };
}

/**
 * Decode every QR code found in one frame. Never returns the payload itself.
 */
export function decodeQrCodes(
  source: QrPixelSource,
  options: QrDecodeOptions = {},
): QrCodeResult[] {
  const { width, height } = source;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return [];
  }
  const maxCodes = options.maxCodes ?? QR_MAX_CODES;
  const base = toLuminance(source);
  const results: QrCodeResult[] = [];

  const collect = (
    luminance: Uint8ClampedArray,
    w: number,
    h: number,
    scaleFactor: number,
    target: QrCodeResult[],
  ): void => {
    const working = new Uint8ClampedArray(luminance);
    for (let attempt = 0; attempt < maxCodes; attempt += 1) {
      const decoded = decodeOnce(working, w, h);
      if (decoded === null) return;
      const rawPosition = boundsOf(decoded.points, w, h);
      const position: QrPosition = {
        x: Math.round(rawPosition.x / scaleFactor),
        y: Math.round(rawPosition.y / scaleFactor),
        width: Math.max(1, Math.round(rawPosition.width / scaleFactor)),
        height: Math.max(1, Math.round(rawPosition.height / scaleFactor)),
      };
      const scaledPosition: QrPosition = {
        x: rawPosition.x,
        y: rawPosition.y,
        width: rawPosition.width,
        height: rawPosition.height,
      };
      const contrast = contrastInRegion(working, w, h, scaledPosition);
      const assessment = assess(
        position,
        width,
        height,
        contrast,
        options.visibleSeconds ?? null,
        options,
      );
      const hostname = extractHostname(decoded.text);
      target.push({
        valueHash: hashValue(decoded.text),
        valueLength: decoded.text.length,
        containsUrl: hostname !== null || URL_PATTERN.test(decoded.text.trim()),
        hostnameHash: hostname === null ? null : hashValue(hostname),
        position,
        sizePixels: Math.round(Math.min(position.width, position.height)),
        sizeRatio:
          Math.min(width, height) === 0
            ? 0
            : Math.round(
                (Math.min(position.width, position.height) / Math.min(width, height)) * 1000,
              ) / 1000,
        croppedAtEdge: assessment.issues.includes('cropped'),
        contrast: Math.round(contrast * 100) / 100,
        estimatedOnScreenSeconds: null,
        verdict: assessment.verdict,
        issues: assessment.issues,
        reason: assessment.reason,
        readable: assessment.readable,
      });
      blankRegion(working, w, h, scaledPosition);
    }
  };

  collect(base, width, height, 1, results);

  if (results.length === 0) {
    collect(invert(base), width, height, 1, results);
  }

  const allowUpscale = options.allowUpscale ?? true;
  if (results.length === 0 && allowUpscale && width * height <= 4_000_000) {
    const scaled = upscale(base, width, height);
    collect(scaled.data, scaled.width, scaled.height, 2, results);
  }

  return dedupeCodes(results).slice(0, maxCodes);
}

function dedupeCodes(codes: QrCodeResult[]): QrCodeResult[] {
  const byHash = new Map<string, QrCodeResult>();
  for (const code of codes) {
    const existing = byHash.get(code.valueHash);
    if (existing === undefined) {
      byHash.set(code.valueHash, code);
      continue;
    }
    const better =
      (code.readable && !existing.readable) ||
      (code.readable === existing.readable && code.sizePixels > existing.sizePixels);
    if (better) byHash.set(code.valueHash, code);
  }
  return [...byHash.values()];
}

export interface DecodeImageOptions extends QrDecodeOptions {
  /** Resize the longest side before decoding (keeps big frames fast). */
  maxDimension?: number;
}

/** Decode QR codes from an encoded image buffer (PNG/JPEG/WebP) via sharp. */
export async function decodeQrCodesFromImage(
  buffer: Buffer,
  options: DecodeImageOptions = {},
): Promise<QrCodeResult[]> {
  const maxDimension = options.maxDimension ?? 2000;
  let pipeline = sharp(buffer, { limitInputPixels: 64_000_000 }).rotate().ensureAlpha();
  const metadata = await sharp(buffer).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width > maxDimension || height > maxDimension) {
    pipeline = pipeline.resize({
      width: width >= height ? maxDimension : undefined,
      height: height > width ? maxDimension : undefined,
      fit: 'inside',
    });
  }
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return decodeQrCodes(
    { data, width: info.width, height: info.height, channels: 4 },
    options,
  );
}

export interface FrameQrDetection {
  timestampSeconds: number;
  codes: QrCodeResult[];
}

/**
 * Merge per-frame video detections: one result per distinct code, with the
 * estimated on-screen time derived from the frames it appears in.
 */
export function mergeQrDetections(
  detections: FrameQrDetection[],
  options: { frameIntervalSeconds?: number; minOnScreenSeconds?: number } = {},
): QrCodeResult[] {
  const interval = options.frameIntervalSeconds ?? 1;
  const minOnScreen = options.minOnScreenSeconds ?? QR_MIN_ON_SCREEN_SECONDS;
  const groups = new Map<string, { best: QrCodeResult; first: number; last: number }>();

  for (const detection of detections) {
    for (const code of detection.codes) {
      const existing = groups.get(code.valueHash);
      if (existing === undefined) {
        groups.set(code.valueHash, {
          best: code,
          first: detection.timestampSeconds,
          last: detection.timestampSeconds,
        });
        continue;
      }
      existing.first = Math.min(existing.first, detection.timestampSeconds);
      existing.last = Math.max(existing.last, detection.timestampSeconds);
      if (
        (code.readable && !existing.best.readable) ||
        (code.readable === existing.best.readable && code.sizePixels > existing.best.sizePixels)
      ) {
        existing.best = code;
      }
    }
  }

  return [...groups.values()].map(({ best, first, last }) => {
    const onScreen = Math.round((last - first + interval) * 10) / 10;
    const issues = new Set(best.issues);
    if (onScreen < minOnScreen) issues.add('brief');
    else issues.delete('brief');
    const ordered = [...issues];
    const priority: QrIssue[] = ['too_small', 'cropped', 'low_contrast', 'brief'];
    const verdict: QrVerdict = priority.find((issue) => issues.has(issue)) ?? 'readable';
    const reasonParts: string[] = [];
    if (issues.has('too_small')) reasonParts.push('the code is too small in the frame');
    if (issues.has('cropped')) reasonParts.push('the code is cropped at an edge');
    if (issues.has('low_contrast')) reasonParts.push('the contrast is low');
    if (issues.has('brief')) reasonParts.push(`the code is on screen for about ${onScreen}s`);
    return {
      ...best,
      estimatedOnScreenSeconds: onScreen,
      issues: ordered,
      verdict,
      readable: ordered.length === 0,
      reason:
        reasonParts.length === 0
          ? 'Decoded cleanly and shown long enough to scan.'
          : `Decoded, but ${reasonParts.join('; ')}.`,
    };
  });
}

/**
 * Rendering: PDF pages to PNG at ~150 dpi (`pdftoppm`), video frames at 1 per
 * second plus scene changes (`ffmpeg`, scene score > 0.4) and the audio track for
 * transcription.
 *
 * Everything is written into one temp directory that is always removed — by
 * `renderInspection` on error, and by the caller's `finally` on success.
 */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { FileType } from './types.js';

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 32 * 1024 * 1024;

export const PDF_RENDER_DPI = 150;
export const MAX_RENDERED_PAGES = 10;
export const MAX_VIDEO_FRAMES = 120;
export const SCENE_CHANGE_THRESHOLD = 0.4;

export type Runner = (
  command: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string }>;

export const runCommand: Runner = async (command, args) => {
  const { stdout, stderr } = await execFileAsync(command, args, {
    timeout: 180_000,
    maxBuffer: MAX_BUFFER,
  });
  return { stdout, stderr };
};

export interface RenderedAsset {
  kind: 'page' | 'frame';
  /** 1-based page number for PDFs, 1-based frame index for videos. */
  index: number;
  page: number | null;
  timestampSeconds: number | null;
  /** Absolute path inside the temp directory. */
  path: string;
  /** File name inside the temp directory (stable, used for storage keys). */
  name: string;
  mimeType: 'image/png';
}

export interface RenderedAudio {
  path: string;
  name: string;
  mimeType: string;
}

export interface RenderedMedia {
  dir: string;
  pages: RenderedAsset[];
  frames: RenderedAsset[];
  audio: RenderedAudio | null;
  /** Text layer of a PDF (pdftotext); empty for images and videos. */
  text: string;
  cleanup: () => Promise<void>;
}

export interface RenderOptions {
  run?: Runner;
  dpi?: number;
  maxPages?: number;
  maxFrames?: number;
  sceneThreshold?: number;
  /** Use an existing directory instead of creating (and owning) a temp dir. */
  dir?: string;
}

function sortByName(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

async function listFiles(dir: string, pattern: RegExp): Promise<string[]> {
  const entries = await readdir(dir);
  return entries.filter((entry) => pattern.test(entry)).sort(sortByName);
}

/** Parse `showinfo` output from ffmpeg into frame timestamps (seconds). */
export function parseShowInfoTimes(stderr: string): number[] {
  const times: number[] = [];
  const pattern = /pts_time:\s*(-?\d+(?:\.\d+)?)/g;
  for (const match of stderr.matchAll(pattern)) {
    const value = Number.parseFloat(match[1] ?? '');
    if (Number.isFinite(value) && value >= 0) times.push(Math.round(value * 1000) / 1000);
  }
  return times;
}

/** Create the temp directory used for one inspection. */
export async function createRenderDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'addycheck-render-'));
  return {
    dir,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Render PDF pages to PNG at ~150 dpi. Returns one asset per page (capped by
 * `maxPages`; the file inspector already rejects PDFs with more pages).
 */
export async function renderPdfPages(
  buffer: Buffer,
  dir: string,
  options: RenderOptions = {},
): Promise<RenderedAsset[]> {
  const run = options.run ?? runCommand;
  const dpi = options.dpi ?? PDF_RENDER_DPI;
  const maxPages = options.maxPages ?? MAX_RENDERED_PAGES;

  await mkdir(dir, { recursive: true });
  const source = path.join(dir, 'source.pdf');
  await writeFile(source, buffer);

  const prefix = path.join(dir, 'page');
  try {
    await run('pdftoppm', [
      '-png',
      '-r',
      String(dpi),
      '-f',
      '1',
      '-l',
      String(maxPages),
      source,
      prefix,
    ]);
  } catch (error) {
    throw new RenderError('pdf_render_failed', 'Could not render the PDF pages.', error);
  }

  const files = await listFiles(dir, /^page-\d+\.png$/i);
  if (files.length === 0) {
    throw new RenderError('pdf_render_failed', 'The PDF produced no renderable pages.');
  }

  return files.slice(0, maxPages).map((name, index) => ({
    kind: 'page' as const,
    index: index + 1,
    page: index + 1,
    timestampSeconds: null,
    path: path.join(dir, name),
    name,
    mimeType: 'image/png' as const,
  }));
}

/** Extract video frames at 1 fps plus scene changes (score > 0.4). */
export async function extractVideoFrames(
  buffer: Buffer,
  dir: string,
  options: RenderOptions = {},
): Promise<RenderedAsset[]> {
  const run = options.run ?? runCommand;
  const maxFrames = options.maxFrames ?? MAX_VIDEO_FRAMES;
  const sceneThreshold = options.sceneThreshold ?? SCENE_CHANGE_THRESHOLD;

  await mkdir(dir, { recursive: true });
  const source = path.join(dir, 'source.mp4');
  await writeFile(source, buffer);

  const frames: RenderedAsset[] = [];

  // Pass 1: one frame per second.
  const fpsPrefix = path.join(dir, 'frame-sec');
  try {
    await run('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      source,
      '-vf',
      'fps=1',
      '-vsync',
      'vfr',
      '-frames:v',
      String(maxFrames),
      `${fpsPrefix}-%04d.png`,
    ]);
  } catch (error) {
    throw new RenderError('video_render_failed', 'Could not extract video frames.', error);
  }

  const perSecond = await listFiles(dir, /^frame-sec-\d+\.png$/i);
  perSecond.forEach((name, index) => {
    frames.push({
      kind: 'frame',
      index: index + 1,
      page: null,
      timestampSeconds: index,
      path: path.join(dir, name),
      name,
      mimeType: 'image/png',
    });
  });

  // Pass 2: scene changes.
  const scenePrefix = path.join(dir, 'frame-scene');
  let sceneStderr = '';
  try {
    const result = await run('ffmpeg', [
      '-y',
      '-loglevel',
      'info',
      '-i',
      source,
      '-vf',
      `select='gt(scene,${sceneThreshold})',showinfo`,
      '-vsync',
      'vfr',
      '-frames:v',
      String(maxFrames),
      `${scenePrefix}-%04d.png`,
    ]);
    sceneStderr = result.stderr;
  } catch {
    // Scene detection is an enhancement; per-second frames still cover the video.
    sceneStderr = '';
  }

  const sceneFiles = await listFiles(dir, /^frame-scene-\d+\.png$/i);
  const sceneTimes = parseShowInfoTimes(sceneStderr);
  sceneFiles.forEach((name, index) => {
    const timestamp = sceneTimes[index] ?? index;
    const duplicate = frames.some(
      (frame) =>
        frame.timestampSeconds !== null && Math.abs(frame.timestampSeconds - timestamp) < 0.25,
    );
    if (duplicate) return;
    frames.push({
      kind: 'frame',
      index: frames.length + 1,
      page: null,
      timestampSeconds: timestamp,
      path: path.join(dir, name),
      name,
      mimeType: 'image/png',
    });
  });

  frames.sort((a, b) => (a.timestampSeconds ?? 0) - (b.timestampSeconds ?? 0));
  const capped = frames.slice(0, maxFrames).map((frame, index) => ({
    ...frame,
    index: index + 1,
  }));

  if (capped.length === 0) {
    throw new RenderError('video_render_failed', 'The video produced no renderable frames.');
  }
  return capped;
}

/** Extract a mono 16 kHz audio track for transcription. Returns null if silent. */
export async function extractAudio(
  buffer: Buffer,
  dir: string,
  options: RenderOptions = {},
): Promise<RenderedAudio | null> {
  const run = options.run ?? runCommand;
  await mkdir(dir, { recursive: true });
  const source = path.join(dir, 'source-audio.mp4');
  await writeFile(source, buffer);
  const name = 'audio.mp3';
  const target = path.join(dir, name);
  try {
    await run('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      source,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '64k',
      target,
    ]);
    const stat = await readFile(target);
    if (stat.length === 0) return null;
    return { path: target, name, mimeType: 'audio/mpeg' };
  } catch {
    return null;
  }
}

/**
 * Extract the PDF text layer with `pdftotext` so the model gets the real strings
 * (numbers, permit numbers) instead of only a picture of them.
 */
export async function extractPdfText(
  dir: string,
  options: RenderOptions = {},
): Promise<string> {
  const run = options.run ?? runCommand;
  const source = path.join(dir, 'source.pdf');
  const target = path.join(dir, 'text.txt');
  try {
    await run('pdftotext', ['-layout', '-q', source, target]);
    const text = await readFile(target, 'utf8');
    return text.slice(0, 100_000);
  } catch {
    return '';
  }
}

export type RenderErrorCode =
  | 'pdf_render_failed'
  | 'video_render_failed'
  | 'unsupported_type';

export class RenderError extends Error {
  readonly code: RenderErrorCode;

  constructor(code: RenderErrorCode, message: string, cause?: unknown) {
    super(
      cause instanceof Error && cause.message.length > 0
        ? `${message} (${cause.message.slice(0, 200)})`
        : message,
    );
    this.name = 'RenderError';
    this.code = code;
  }
}

export interface RenderInspectionInput {
  buffer: Buffer;
  type: FileType;
  pages?: number | null;
  durationSeconds?: number | null;
}

/**
 * Render one inspection's media into a fresh temp directory.
 * The caller owns `cleanup()` and must call it in a `finally` block.
 */
export async function renderInspection(
  input: RenderInspectionInput,
  options: RenderOptions = {},
): Promise<RenderedMedia> {
  const owned = options.dir ? null : await createRenderDir();
  const dir = options.dir ?? owned?.dir ?? tmpdir();
  const cleanup = owned?.cleanup ?? (async () => undefined);

  try {
    if (input.type === 'image') {
      await mkdir(dir, { recursive: true });
      const name = 'source-image';
      const target = path.join(dir, name);
      await writeFile(target, input.buffer);
      return { dir, pages: [], frames: [], audio: null, text: '', cleanup };
    }
    if (input.type === 'pdf') {
      const pages = await renderPdfPages(input.buffer, dir, options);
      const text = await extractPdfText(dir, options);
      return { dir, pages, frames: [], audio: null, text, cleanup };
    }
    if (input.type === 'video') {
      const frames = await extractVideoFrames(input.buffer, dir, options);
      const audio = await extractAudio(input.buffer, dir, options);
      return { dir, pages: [], frames, audio, text: '', cleanup };
    }
    throw new RenderError('unsupported_type', 'Unsupported file type for rendering.');
  } catch (error) {
    await cleanup().catch(() => undefined);
    throw error;
  }
}

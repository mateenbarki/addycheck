import { describe, expect, it, vi } from 'vitest';

import {
  ACCEPTED_MIME_TYPES,
  DEFAULT_FILE_LIMITS,
  FileValidationError,
  createSystemProber,
  detectFileType,
  inspectFile,
  sha256Hex,
  type MediaProber,
  type TempWriter,
} from '../src/pipeline/files.js';

const MB = 1024 * 1024;

function pad(buffer: Buffer, size = 64): Buffer {
  return Buffer.concat([buffer, Buffer.alloc(Math.max(0, size - buffer.length), 0)]);
}

function png(size = 1024): Buffer {
  return pad(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), size);
}

function jpeg(size = 1024): Buffer {
  return pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), size);
}

function webp(size = 1024): Buffer {
  const header = Buffer.alloc(16);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(size, 4);
  header.write('WEBP', 8, 'latin1');
  return pad(header, size);
}

function pdf(size = 1024): Buffer {
  return pad(Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1'), size);
}

function mp4(brand = 'isom', size = 1024): Buffer {
  const header = Buffer.alloc(16);
  header.writeUInt32BE(24, 0);
  header.write('ftyp', 4, 'latin1');
  header.write(brand, 8, 'latin1');
  return pad(header, size);
}

function webm(size = 1024): Buffer {
  const header = Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    Buffer.from('webm', 'latin1'),
  ]);
  return pad(header, size);
}

function gif(): Buffer {
  return pad(Buffer.from('GIF89a', 'latin1'));
}

const noopTemp: TempWriter = async () => ({
  path: '/tmp/addycheck-test-input',
  cleanup: async () => undefined,
});

function prober(overrides: Partial<MediaProber> = {}): MediaProber {
  return {
    pdfPages: async () => 1,
    videoDurationSeconds: async () => 10,
    ...overrides,
  };
}

describe('detectFileType', () => {
  it('detects the accepted types from magic bytes', () => {
    expect(detectFileType(png())).toEqual({ type: 'image', mimeType: 'image/png' });
    expect(detectFileType(jpeg())).toEqual({ type: 'image', mimeType: 'image/jpeg' });
    expect(detectFileType(webp())).toEqual({ type: 'image', mimeType: 'image/webp' });
    expect(detectFileType(pdf())).toEqual({ type: 'pdf', mimeType: 'application/pdf' });
    expect(detectFileType(mp4())).toEqual({ type: 'video', mimeType: 'video/mp4' });
    expect(detectFileType(mp4('qt  '))).toEqual({
      type: 'video',
      mimeType: 'video/quicktime',
    });
    expect(detectFileType(webm())).toEqual({ type: 'video', mimeType: 'video/webm' });
  });

  it('rejects anything that is not an accepted type', () => {
    expect(detectFileType(gif())).toBeNull();
    expect(detectFileType(Buffer.from('<svg></svg>'))).toBeNull();
    expect(detectFileType(Buffer.alloc(0))).toBeNull();
  });

  it('ignores the extension and the declared MIME type', async () => {
    const result = await inspectFile(pdf(), 'image/jpeg', {
      prober: prober({ pdfPages: async () => 3 }),
      writeTemp: noopTemp,
    });
    expect(result.type).toBe('pdf');
    expect(result.mimeType).toBe('application/pdf');
    expect(result.mimeTypeMatchesDeclaration).toBe(false);
    expect(result.pages).toBe(3);
  });

  it('accepts every advertised MIME type', () => {
    expect(Object.keys(ACCEPTED_MIME_TYPES).sort()).toEqual([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
      'video/quicktime',
      'video/webm',
    ]);
  });
});

describe('inspectFile validation', () => {
  it('accepts a normal image', async () => {
    const result = await inspectFile(png(2 * MB), 'image/png');
    expect(result.type).toBe('image');
    expect(result.pages).toBeNull();
    expect(result.durationSeconds).toBeNull();
    expect(result.sizeBytes).toBe(2 * MB);
  });

  it('rejects an empty file', async () => {
    await expect(inspectFile(Buffer.alloc(0), 'image/png')).rejects.toMatchObject({
      code: 'empty_file',
    });
  });

  it('rejects an unsupported type with a typed error', async () => {
    const error = await inspectFile(gif(), 'image/gif').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FileValidationError);
    expect((error as FileValidationError).code).toBe('unsupported_type');
    expect((error as FileValidationError).httpStatus).toBe(422);
  });

  it('rejects an image over 20 MB', async () => {
    const tooBig = png(DEFAULT_FILE_LIMITS.maxImageBytes + 1);
    const error = await inspectFile(tooBig, 'image/png').catch((caught: unknown) => caught);
    expect((error as FileValidationError).code).toBe('file_too_large');
    expect((error as FileValidationError).details['maxBytes']).toBe(20 * MB);
  });

  it('accepts an image exactly at the limit', async () => {
    const result = await inspectFile(png(20 * MB), 'image/png');
    expect(result.sizeBytes).toBe(20 * MB);
  });

  it('rejects a PDF over 20 MB', async () => {
    const error = await inspectFile(pdf(20 * MB + 1), 'application/pdf', {
      prober: prober(),
      writeTemp: noopTemp,
    }).catch((caught: unknown) => caught);
    expect((error as FileValidationError).code).toBe('file_too_large');
  });

  it('accepts a 10-page PDF', async () => {
    const result = await inspectFile(pdf(), 'application/pdf', {
      prober: prober({ pdfPages: async () => 10 }),
      writeTemp: noopTemp,
    });
    expect(result.pages).toBe(10);
    expect(result.type).toBe('pdf');
  });

  it('rejects an 11-page PDF with a typed error', async () => {
    const error = await inspectFile(pdf(), 'application/pdf', {
      prober: prober({ pdfPages: async () => 11 }),
      writeTemp: noopTemp,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FileValidationError);
    expect((error as FileValidationError).code).toBe('too_many_pages');
    expect((error as FileValidationError).details['pages']).toBe(11);
    expect((error as FileValidationError).details['maxPages']).toBe(10);
  });

  it('rejects a 61-second video', async () => {
    const error = await inspectFile(mp4(), 'video/mp4', {
      prober: prober({ videoDurationSeconds: async () => 61 }),
      writeTemp: noopTemp,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FileValidationError);
    expect((error as FileValidationError).code).toBe('video_too_long');
    expect((error as FileValidationError).details['durationSeconds']).toBe(61);
  });

  it('accepts a 60-second video', async () => {
    const result = await inspectFile(mp4(), 'video/mp4', {
      prober: prober({ videoDurationSeconds: async () => 60 }),
      writeTemp: noopTemp,
    });
    expect(result.durationSeconds).toBe(60);
    expect(result.type).toBe('video');
  });

  it('applies the 100 MB limit to videos and the 20 MB limit to images', async () => {
    // Same 2 MB payload: fine as a video, too large once the image limit is lowered.
    const payload = mp4('isom', 2 * MB);
    const ok = await inspectFile(payload, 'video/mp4', {
      prober: prober(),
      writeTemp: noopTemp,
    });
    expect(ok.sizeBytes).toBe(2 * MB);

    const tooBig = await inspectFile(payload, 'video/mp4', {
      prober: prober(),
      writeTemp: noopTemp,
      limits: { maxVideoBytes: MB },
    }).catch((caught: unknown) => caught);
    expect((tooBig as FileValidationError).code).toBe('file_too_large');

    const imageTooBig = await inspectFile(png(2 * MB), 'image/png', {
      limits: { maxImageBytes: MB },
    }).catch((caught: unknown) => caught);
    expect((imageTooBig as FileValidationError).code).toBe('file_too_large');
  });

  it('maps prober failures to probe_failed', async () => {
    const error = await inspectFile(pdf(), 'application/pdf', {
      prober: prober({
        pdfPages: async () => {
          throw new Error('pdfinfo exploded');
        },
      }),
      writeTemp: noopTemp,
    }).catch((caught: unknown) => caught);
    expect((error as FileValidationError).code).toBe('probe_failed');
  });

  it('treats an unreadable duration as probe_failed', async () => {
    const error = await inspectFile(mp4(), 'video/mp4', {
      prober: prober({ videoDurationSeconds: async () => Number.NaN }),
      writeTemp: noopTemp,
    }).catch((caught: unknown) => caught);
    expect((error as FileValidationError).code).toBe('probe_failed');
  });

  it('always cleans up the temp probe file', async () => {
    const cleanup = vi.fn(async () => undefined);
    await inspectFile(pdf(), 'application/pdf', {
      prober: prober({ pdfPages: async () => 11 }),
      writeTemp: async () => ({ path: '/tmp/x.pdf', cleanup }),
    }).catch(() => undefined);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('does not probe images at all', async () => {
    const pdfPages = vi.fn(async () => 1);
    const videoDurationSeconds = vi.fn(async () => 1);
    await inspectFile(png(), 'image/png', {
      prober: { pdfPages, videoDurationSeconds },
      writeTemp: noopTemp,
    });
    expect(pdfPages).not.toHaveBeenCalled();
    expect(videoDurationSeconds).not.toHaveBeenCalled();
  });

  it('exposes the limits it applied', async () => {
    const result = await inspectFile(png(), 'image/png');
    expect(result.limits.maxImageBytes).toBe(20 * MB);
    expect(result.limits.maxVideoBytes).toBe(100 * MB);
    expect(result.limits.maxPdfPages).toBe(10);
    expect(result.limits.maxVideoSeconds).toBe(60);
  });
});

describe('helpers', () => {
  it('hashes file bytes', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('exposes a system prober with both probes', () => {
    const system = createSystemProber();
    expect(typeof system.pdfPages).toBe('function');
    expect(typeof system.videoDurationSeconds).toBe('function');
  });
});

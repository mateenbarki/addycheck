/**
 * One inspection, end to end.
 *
 * validating -> extracting -> transcribing/analysing -> matching -> rules -> report
 *
 * Guarantees:
 *  - findings/check_results/extractions/reports are written in one transaction;
 *  - a required check that could not run yields `completed_partial` with the reason,
 *    never a fabricated pass;
 *  - the quota is confirmed on success and released on system failure;
 *  - temp files are always deleted;
 *  - logs never contain tokens, signed URLs or advertisement contents.
 */

import { readFile } from 'node:fs/promises';

import { confirmQuota, releaseQuota } from '../services/quota.js';
import { deleteObject, getObjectBuffer, putObject } from '../services/storage.js';
import {
  AiTransientError,
  SetupRequiredError,
  analyzeAd,
  type AdAnalysis,
  type AiImageInput,
} from './ai.js';
import {
  compareClaims,
  detectSizeUnit,
  extractClaims,
  mergeClaims,
  type AdClaims,
  type ComparisonResult,
  type PriceClaim,
  type SizeClaim,
  type TextClaim,
} from './compare.js';
import { FileValidationError, inspectFile, sha256Hex, type InspectedFile } from './files.js';
import {
  decodeQrCodesFromImage,
  mergeQrDetections,
  type FrameQrDetection,
  type QrCodeResult,
} from './qr.js';
import { RenderError, renderInspection, type RenderedAsset, type RenderedMedia } from './render.js';
import {
  buildRuleCandidates,
  evaluateRules,
  loadActiveRules,
  type RuleRecord,
} from './rules.js';
import { computeResult } from './result.js';
import { buildSnapshot, createReportPdf, type ReportSnapshot } from './snapshot.js';
import * as storeModule from './store.js';
import type {
  CheckResultInput,
  Evidence,
  ExtractionResult,
  FileType,
  ResultValue,
  RuleFinding,
} from './types.js';

export interface StorageDeps {
  getObjectBuffer: (key: string) => Promise<Buffer>;
  putObject: (key: string, body: Buffer, contentType: string) => Promise<void>;
  deleteObject: (key: string) => Promise<void>;
}

export interface QuotaDeps {
  confirmQuota: (inspectionId: string) => Promise<void>;
  releaseQuota: (inspectionId: string) => Promise<void>;
}

export interface PipelineLogger {
  info: (event: string, fields?: Record<string, unknown>) => void;
  warn: (event: string, fields?: Record<string, unknown>) => void;
  error: (event: string, fields?: Record<string, unknown>) => void;
}

export interface PipelineDeps {
  store?: Partial<typeof storeModule>;
  storage?: Partial<StorageDeps>;
  quota?: Partial<QuotaDeps>;
  inspectFile?: typeof inspectFile;
  renderMedia?: typeof renderInspection;
  decodeQr?: typeof decodeQrCodesFromImage;
  analyze?: typeof analyzeAd;
  createReport?: typeof createReportPdf;
  loadRules?: typeof loadActiveRules;
  logger?: PipelineLogger;
}

export interface RunOutcome {
  inspectionId: string;
  status: 'completed' | 'completed_partial' | 'failed';
  result: ResultValue | null;
  reason: string;
  errorCode: string | null;
  findings: number;
  checks: number;
}

/** The job can never succeed (missing inspection, bad file): do not retry. */
export class PermanentInspectionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PermanentInspectionError';
    this.code = code;
  }
}

/** Transient failure (AI unavailable, network): the worker should retry. */
export class TemporaryInspectionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'TemporaryInspectionError';
    this.code = code;
  }
}

const REDACTED_KEYS = /token|secret|url|text|content|value|prompt|password/i;

/** Keep only short primitives and drop anything that could leak ad content or secrets. */
function safeFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (REDACTED_KEYS.test(key)) continue;
    if (value === null || typeof value === 'number' || typeof value === 'boolean') {
      safe[key] = value;
    } else if (typeof value === 'string' && value.length <= 120) {
      safe[key] = value;
    }
  }
  return safe;
}

export const defaultLogger: PipelineLogger = {
  info: (event, fields) => {
    console.log(`[pipeline] ${event} ${JSON.stringify(safeFields(fields))}`);
  },
  warn: (event, fields) => {
    console.warn(`[pipeline] ${event} ${JSON.stringify(safeFields(fields))}`);
  },
  error: (event, fields) => {
    console.error(`[pipeline] ${event} ${JSON.stringify(safeFields(fields))}`);
  },
};

function describeFile(file: InspectedFile): string {
  const parts = [file.type, file.mimeType];
  if (file.pages !== null) parts.push(`${file.pages} pages`);
  if (file.durationSeconds !== null) parts.push(`${file.durationSeconds.toFixed(1)}s`);
  return parts.join(', ');
}

function nearestFrame(
  frames: RenderedAsset[],
  timestampSeconds: number,
): RenderedAsset | null {
  let best: RenderedAsset | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const frame of frames) {
    const distance = Math.abs((frame.timestampSeconds ?? 0) - timestampSeconds);
    if (distance < bestDistance) {
      best = frame;
      bestDistance = distance;
    }
  }
  return best;
}

interface EvidenceBuilder {
  build: (input: {
    page?: number | null;
    timestampSeconds?: number | null;
    text: string;
    kind?: Evidence['kind'];
  }) => Evidence;
  pending: () => Map<string, { path: string; contentType: string }>;
}

function createEvidenceBuilder(params: {
  inspectionId: string;
  fileType: FileType;
  sourceKey: string;
  media: RenderedMedia;
}): EvidenceBuilder {
  const pending = new Map<string, { path: string; contentType: string }>();
  const keyFor = (asset: RenderedAsset): string =>
    `inspections/${params.inspectionId}/${asset.kind === 'page' ? 'pages' : 'frames'}/${asset.name}`;

  return {
    build: (input) => {
      if (input.page !== null && input.page !== undefined) {
        const asset =
          params.media.pages.find((page) => page.page === input.page) ??
          params.media.pages[0] ??
          null;
        if (asset !== null) {
          const key = keyFor(asset);
          pending.set(key, { path: asset.path, contentType: 'image/png' });
          return {
            kind: 'image',
            page: asset.page,
            timestampSeconds: null,
            cropKey: key,
            text: input.text,
          };
        }
      }
      if (input.timestampSeconds !== null && input.timestampSeconds !== undefined) {
        const asset = nearestFrame(params.media.frames, input.timestampSeconds);
        if (asset !== null) {
          const key = keyFor(asset);
          pending.set(key, { path: asset.path, contentType: 'image/png' });
          return {
            kind: 'video',
            page: null,
            timestampSeconds: asset.timestampSeconds,
            cropKey: key,
            text: input.text,
          };
        }
      }
      if (params.fileType === 'image') {
        return {
          kind: 'image',
          page: null,
          timestampSeconds: null,
          cropKey: params.sourceKey,
          text: input.text,
        };
      }
      return {
        kind: input.kind ?? 'text',
        page: null,
        timestampSeconds: null,
        cropKey: null,
        text: input.text,
      };
    },
    pending: () => pending,
  };
}

function normalizeCurrencyCode(value: string | null): 'AED' | 'USD' | 'GBP' | 'EUR' | null {
  const upper = (value ?? '').trim().toUpperCase();
  if (upper === 'AED' || upper === 'USD' || upper === 'GBP' || upper === 'EUR') return upper;
  return null;
}

function claimsFromAnalysis(analysis: AdAnalysis): AdClaims {
  const price = analysis.claims.price;
  const priceClaim: PriceClaim | null =
    price !== null && price.amount !== null && price.amount > 0
      ? {
          amount: Math.round(price.amount),
          currency: normalizeCurrencyCode(price.currency),
          period:
            price.period === 'rent' || price.period === 'sale'
              ? price.period
              : /rent|annual|ايجار|إيجار/.test(price.period ?? '')
                ? 'rent'
                : /sale|بيع|تمليك/.test(price.period ?? '')
                  ? 'sale'
                  : null,
          raw: price.raw,
          confidence: price.confidence,
        }
      : null;

  const size = analysis.claims.size;
  const sizeUnit = (() => {
    const unit = (size?.unit ?? '').toLowerCase();
    if (unit === 'sqft' || unit === 'sqm') return unit;
    return detectSizeUnit(size?.raw ?? '') ?? 'sqft';
  })();
  const sizeClaim: SizeClaim | null =
    size !== null && size.value !== null && size.value > 0
      ? {
          value: size.value,
          unit: sizeUnit,
          raw: size.raw,
          confidence: size.confidence,
        }
      : null;

  const bedrooms = analysis.claims.bedrooms;
  const community = analysis.claims.community;
  const permitNumber = analysis.claims.permitNumber;

  const toText = (claim: { value: string; raw: string; confidence: number } | null): TextClaim | null =>
    claim === null ? null : { value: claim.value, raw: claim.raw, confidence: claim.confidence };

  return {
    price: priceClaim,
    size: sizeClaim,
    bedrooms:
      bedrooms !== null && bedrooms.value !== null
        ? { value: Math.round(bedrooms.value), raw: bedrooms.raw, confidence: bedrooms.confidence }
        : null,
    community: toText(community),
    permitNumber: toText(permitNumber),
    propertyType: toText(analysis.claims.propertyType),
  };
}

interface QrDecodeResult {
  codes: QrCodeResult[];
  failed: boolean;
}

async function decodeAllQr(params: {
  fileType: FileType;
  buffer: Buffer;
  media: RenderedMedia;
  decodeQr: typeof decodeQrCodesFromImage;
}): Promise<QrDecodeResult> {
  const { fileType, buffer, media, decodeQr } = params;
  try {
    if (fileType === 'image') {
      return { codes: await decodeQr(buffer), failed: false };
    }
    if (fileType === 'pdf') {
      const codes: QrCodeResult[] = [];
      for (const page of media.pages) {
        const pageBuffer = await readFile(page.path);
        codes.push(...(await decodeQr(pageBuffer)));
      }
      const unique = new Map<string, QrCodeResult>();
      for (const code of codes) {
        const existing = unique.get(code.valueHash);
        if (existing === undefined || (code.readable && !existing.readable)) {
          unique.set(code.valueHash, code);
        }
      }
      return { codes: [...unique.values()], failed: false };
    }
    const detections: FrameQrDetection[] = [];
    for (const frame of media.frames) {
      const frameBuffer = await readFile(frame.path);
      const codes = await decodeQr(frameBuffer, { visibleSeconds: 1 });
      detections.push({ timestampSeconds: frame.timestampSeconds ?? 0, codes });
    }
    return {
      codes: mergeQrDetections(detections, { frameIntervalSeconds: 1 }),
      failed: false,
    };
  } catch {
    return { codes: [], failed: true };
  }
}

interface FailureClassification {
  code: string;
  message: string;
  temporary: boolean;
}

function classifyError(error: unknown): FailureClassification {
  if (error instanceof FileValidationError) {
    return { code: 'validation_failed', message: `${error.code}: ${error.message}`, temporary: false };
  }
  if (error instanceof SetupRequiredError) {
    return { code: 'setup_required', message: error.message, temporary: false };
  }
  if (error instanceof RenderError) {
    return { code: 'render_failed', message: error.message, temporary: false };
  }
  if (error instanceof AiTransientError) {
    return { code: 'ai_unavailable', message: error.message, temporary: true };
  }
  if (error instanceof TemporaryInspectionError) {
    return { code: error.code, message: error.message, temporary: true };
  }
  if (error instanceof PermanentInspectionError) {
    return { code: error.code, message: error.message, temporary: false };
  }
  return {
    code: 'internal_error',
    message: error instanceof Error ? error.message : 'Unknown pipeline error.',
    temporary: false,
  };
}

/**
 * Run one inspection. Throws TemporaryInspectionError for transient failures so the
 * worker can retry; every other failure is persisted as `failed` and returned.
 */
export async function runInspection(
  inspectionId: string,
  deps: PipelineDeps = {},
): Promise<RunOutcome> {
  const store = { ...storeModule, ...(deps.store ?? {}) };
  const storage: StorageDeps = {
    getObjectBuffer,
    putObject,
    deleteObject,
    ...(deps.storage ?? {}),
  };
  const quota: QuotaDeps = { confirmQuota, releaseQuota, ...(deps.quota ?? {}) };
  const inspect = deps.inspectFile ?? inspectFile;
  const renderMedia = deps.renderMedia ?? renderInspection;
  const decodeQr = deps.decodeQr ?? decodeQrCodesFromImage;
  const analyze = deps.analyze ?? analyzeAd;
  const createReport = deps.createReport ?? createReportPdf;
  const loadRules = deps.loadRules ?? loadActiveRules;
  const logger = deps.logger ?? defaultLogger;

  const log = (event: string, fields: Record<string, unknown> = {}): void => {
    logger.info(event, { inspectionId, ...fields });
  };
  const warn = (event: string, fields: Record<string, unknown> = {}): void => {
    logger.warn(event, { inspectionId, ...fields });
  };

  const inspection = await store.loadInspection(inspectionId);
  if (inspection === null) {
    throw new PermanentInspectionError(
      'inspection_not_found',
      `Inspection ${inspectionId} does not exist.`,
    );
  }
  // A redelivered job must not rewrite a finished (and possibly approved) inspection.
  // A retry puts the row back to 'queued' first.
  if (inspection.status !== 'queued' && inspection.status !== 'processing') {
    log('inspection.skipped', { reason: `already_${inspection.status}` });
    return {
      inspectionId,
      status: inspection.status,
      result: inspection.result,
      reason: 'Inspection already finished.',
      errorCode: null,
      findings: 0,
      checks: 0,
    };
  }

  await store.markProcessing(inspectionId);
  log('inspection.started', { mimeType: inspection.file.mimeType });

  let media: RenderedMedia | null = null;
  let fileHash: string | null = inspection.fileHash;

  try {
    // ---------------------------------------------------------------- validating
    await store.setStage(inspectionId, 'validating');
    const buffer = await storage.getObjectBuffer(inspection.file.objectKey);
    fileHash = sha256Hex(buffer);
    const inspected = await inspect(buffer, inspection.file.mimeType);

    const checks: CheckResultInput[] = [
      {
        key: 'file_type',
        label: 'File type and size',
        status: 'passed',
        detail: describeFile(inspected),
        reason: null,
        required: true,
      },
    ];
    const detectors = new Set<string>();

    // ---------------------------------------------------------------- extracting
    await store.setStage(inspectionId, 'extracting');
    media = await renderMedia({
      buffer,
      type: inspected.type,
      pages: inspected.pages,
      durationSeconds: inspected.durationSeconds,
    });

    // Thumbnail for the list/detail views: the uploaded image itself, or the first
    // rendered page/frame. Stored once per inspection.
    let thumbnailKey: string | null = null;
    try {
      if (inspected.type === 'image') {
        thumbnailKey = inspection.file.objectKey;
      } else {
        const first = media.pages[0] ?? media.frames[0];
        if (first !== undefined) {
          const key = `inspections/${inspectionId}/thumbnail.png`;
          await storage.putObject(key, await readFile(first.path), 'image/png');
          thumbnailKey = key;
        }
      }
    } catch {
      warn('thumbnail.upload_failed');
    }

    const qr = await decodeAllQr({
      fileType: inspected.type,
      buffer,
      media,
      decodeQr,
    });
    checks.push({
      key: 'qr_decode',
      label: 'QR code readability',
      status: qr.failed ? 'not_completed' : 'passed',
      detail: qr.failed ? null : `${qr.codes.length} QR code(s) found`,
      reason: qr.failed ? 'The QR decoder could not run on this file.' : null,
      required: true,
    });
    if (!qr.failed) detectors.add('qr_decode');

    // -------------------------------------------------- transcribing / analysing
    await store.setStage(
      inspectionId,
      inspected.type === 'video' ? 'transcribing' : 'analysing',
    );

    const images: AiImageInput[] =
      inspected.type === 'image'
        ? [{ buffer }]
        : inspected.type === 'pdf'
          ? media.pages.map((page) => ({ path: page.path, page: page.page }))
          : media.frames.map((frame) => ({
              path: frame.path,
              timestampSeconds: frame.timestampSeconds,
            }));

    const aiResult = await analyze(
      {
        fileType: inspected.type,
        images,
        text: media.text.length > 0 ? [media.text] : [],
        audio:
          media.audio === null
            ? null
            : { path: media.audio.path, mimeType: media.audio.mimeType },
        durationSeconds: inspected.durationSeconds,
        reference: inspection.reference,
      },
      {
        recordUsage: async (usage) => {
          await store.insertAiUsage(inspectionId, inspection.brokerageId, usage);
        },
      },
    );

    const deterministicClaims = extractClaims([
      aiResult.analysis.text.english,
      aiResult.analysis.text.arabic,
      media.text,
    ]);
    const claims = mergeClaims(claimsFromAnalysis(aiResult.analysis), deterministicClaims);

    const extraction: ExtractionResult = {
      file: {
        type: inspected.type,
        mimeType: inspected.mimeType,
        sizeBytes: inspected.sizeBytes,
        pages: inspected.pages,
        durationSeconds: inspected.durationSeconds,
        sha256: fileHash,
      },
      text: aiResult.analysis.text,
      claims,
      visual: aiResult.analysis.visual,
      transcript: aiResult.analysis.transcript,
      qrCodes: qr.codes,
      suspiciousContent: aiResult.analysis.suspiciousContent,
      model: aiResult.usage.model,
      confidence: aiResult.analysis.confidence,
    };

    const hasText =
      extraction.text.english.trim().length > 0 ||
      extraction.text.arabic.trim().length > 0 ||
      media.text.trim().length > 0;
    checks.push({
      key: 'text_extraction',
      label: 'English and Arabic text extraction',
      status: hasText ? 'passed' : 'not_completed',
      detail: hasText
        ? `English ${extraction.text.english.length} chars, Arabic ${extraction.text.arabic.length} chars`
        : null,
      reason: hasText ? null : 'No readable text was extracted from the advertisement.',
      required: true,
    });
    detectors.add('visual_analysis');
    detectors.add('text_scan');

    if (inspected.type === 'video') {
      const transcribed = extraction.transcript.length > 0;
      checks.push({
        key: 'audio_transcript',
        label: 'Audio transcript with timestamps',
        status: transcribed ? 'passed' : 'not_completed',
        detail: transcribed ? `${extraction.transcript.length} segment(s)` : null,
        reason: transcribed
          ? null
          : 'No speech could be transcribed from the audio track, so claims made only in the voice-over were not checked.',
        required: true,
      });
    }

    checks.push({
      key: 'ad_content_safety',
      label: 'Advertisement text treated as data',
      status: extraction.suspiciousContent.length > 0 ? 'failed' : 'passed',
      detail:
        extraction.suspiciousContent.length > 0
          ? `${extraction.suspiciousContent.length} suspicious note(s)`
          : null,
      reason:
        extraction.suspiciousContent.length > 0
          ? 'Text inside the advertisement looked like an instruction. It was ignored and reported.'
          : null,
      required: false,
    });

    // ---------------------------------------------------------------- matching
    await store.setStage(inspectionId, 'matching');
    const comparison: ComparisonResult = compareClaims(claims, inspection.reference ?? {});
    if (!comparison.hasReference) {
      checks.push({
        key: 'reference_match',
        label: 'Matches the supplied reference details',
        status: 'not_completed',
        detail: null,
        reason: 'No reference details were supplied for this inspection.',
        required: false,
      });
    } else if (comparison.checked.length === 0) {
      checks.push({
        key: 'reference_match',
        label: 'Matches the supplied reference details',
        status: 'not_completed',
        detail: null,
        reason: 'None of the supplied reference fields could be compared with the advertisement.',
        required: false,
      });
    } else {
      detectors.add('claim_comparison');
      const matched = comparison.mismatches.length === 0;
      checks.push({
        key: 'reference_match',
        label: 'Matches the supplied reference details',
        status: matched ? 'passed' : 'failed',
        detail: matched
          ? `${comparison.checked.length} field(s) matched`
          : `${comparison.mismatches.length} mismatch(es)`,
        reason: matched
          ? null
          : comparison.mismatches.map((mismatch) => mismatch.field).join(', '),
        required: true,
      });
    }

    // ------------------------------------------------------------------- rules
    await store.setStage(inspectionId, 'rules');
    const rules: RuleRecord[] = await loadRules();
    const evidence = createEvidenceBuilder({
      inspectionId,
      fileType: inspected.type,
      sourceKey: inspection.file.objectKey,
      media,
    });
    const candidates = buildRuleCandidates({
      rules,
      qrCodes: qr.codes,
      comparison,
      extraction,
      fileType: inspected.type,
      evidence: evidence.build,
    });
    const evaluation = evaluateRules({
      rules,
      candidates,
      availableDetectors: detectors,
      baseChecks: checks,
    });

    checks.length = 0;
    checks.push(...evaluation.checks);
    checks.push({
      key: 'rules_evaluated',
      label: 'Active rule versions',
      status: evaluation.activeRuleCount > 0 ? 'passed' : 'not_completed',
      detail:
        evaluation.activeRuleCount > 0
          ? `${evaluation.activeRuleCount} active rule version(s) evaluated`
          : null,
      reason:
        evaluation.activeRuleCount > 0
          ? null
          : 'No active rule version is configured, so compliance could not be checked.',
      required: true,
    });

    // Upload the evidence crops referenced by findings; drop keys that failed.
    const failedEvidenceKeys = new Set<string>();
    for (const [key, asset] of evidence.pending()) {
      try {
        const body = await readFile(asset.path);
        await storage.putObject(key, body, asset.contentType);
      } catch {
        failedEvidenceKeys.add(key);
        warn('evidence.upload_failed');
      }
    }
    const findings: RuleFinding[] = evaluation.findings.map((finding) => {
      if (finding.evidence === null || finding.evidence.cropKey === null) return finding;
      if (!failedEvidenceKeys.has(finding.evidence.cropKey)) return finding;
      return { ...finding, evidence: { ...finding.evidence, cropKey: null } };
    });

    // ------------------------------------------------------------------ result
    const comparisonRule = rules.find(
      (rule) =>
        rule.detectionMethod === 'claim_comparison' && !rule.needsExternalVerification,
    );
    const computation = computeResult({
      findings: findings.map((finding) => ({
        severity: finding.severity,
        confidence: finding.confidence,
        ruleCode: finding.ruleCode,
      })),
      checks,
      activeRuleCount: evaluation.activeRuleCount,
      comparisonMismatches: comparison.mismatches.map((mismatch) => ({
        field: mismatch.field,
        extractedValue: mismatch.extractedValue,
        referenceValue: mismatch.referenceValue,
        coveredByRule: comparisonRule !== undefined,
      })),
    });

    const gaps = checks
      .filter((check) => check.required && check.status !== 'passed')
      .map((check) => check.label);
    let status: 'completed' | 'completed_partial' = gaps.length > 0 ? 'completed_partial' : 'completed';
    let reason =
      gaps.length > 0
        ? `${computation.reason} Incomplete: ${gaps.join(', ')}.`
        : computation.reason;

    // ------------------------------------------------------------------ report
    await store.setStage(inspectionId, 'report');
    const approval = await store.loadApproval(inspectionId);
    const auditTrail = await store.loadAuditTrail(inspectionId);
    const snapshot = buildSnapshot({
      inspection: {
        id: inspectionId,
        createdAt: inspection.createdAt,
        completedAt: new Date().toISOString(),
        reference: inspection.reference ?? {},
      },
      brokerage: { name: inspection.brokerageName, orn: null },
      file: {
        name: inspection.file.filename,
        mimeType: inspected.mimeType,
        type: inspected.type,
        sizeBytes: inspected.sizeBytes,
        pages: inspected.pages,
        durationSeconds: inspected.durationSeconds,
        sha256: fileHash ?? '',
      },
      result: { value: computation.result, reason },
      findings,
      checks,
      approval,
      audit: auditTrail,
      extraction,
    });

    let report: { snapshot: ReportSnapshot; pdfObjectKey: string } | null = null;
    try {
      const pdf = await createReport(snapshot);
      report = { snapshot, pdfObjectKey: pdf.objectKey };
      checks.push({
        key: 'report_pdf',
        label: 'Report PDF',
        status: 'passed',
        detail: `${Math.max(1, Math.round(pdf.sizeBytes / 1024))} KB`,
        reason: null,
        required: true,
      });
    } catch {
      checks.push({
        key: 'report_pdf',
        label: 'Report PDF',
        status: 'not_completed',
        detail: null,
        reason: 'The report PDF could not be generated.',
        required: true,
      });
      status = 'completed_partial';
      reason = `${computation.reason} Incomplete: ${[...gaps, 'Report PDF'].join(', ')}.`;
      warn('report.pdf_failed');
    }

    await store.finishInspection({
      inspectionId,
      status,
      result: computation.result,
      reason,
      findings,
      checks,
      extractions: [
        {
          // Read by services/inspection-detail.ts for file.pages / durationSeconds / thumbnail.
          kind: 'file_metadata',
          payload: {
            type: inspected.type,
            mimeType: inspected.mimeType,
            sizeBytes: inspected.sizeBytes,
            pages: inspected.pages,
            durationSeconds: inspected.durationSeconds,
            sha256: fileHash,
            thumbnailKey,
          },
        },
        { kind: 'ad_analysis', payload: extraction },
        { kind: 'qr_codes', payload: qr.codes },
      ],
      report,
      fileHash,
    });

    try {
      await quota.confirmQuota(inspectionId);
    } catch {
      warn('quota.confirm_failed');
    }

    const auditAction =
      status === 'completed_partial' ? 'inspection.completed_partial' : 'inspection.completed';
    try {
      await store.writeAudit({
        brokerageId: inspection.brokerageId,
        actorUserId: null,
        action: auditAction,
        targetType: 'inspection',
        targetId: inspectionId,
        metadata: {
          result: computation.result,
          findings: findings.length,
          checks: checks.length,
          activeRules: evaluation.activeRuleCount,
          gaps: gaps.length,
        },
      });
      await store.writeApprovalEvent({
        inspectionId,
        actorUserId: null,
        action: 'inspection.analysed',
        comment:
          status === 'completed_partial'
            ? `Automated analysis finished with gaps: ${gaps.join(', ')}`.slice(0, 500)
            : null,
      });
    } catch {
      warn('audit.write_failed');
    }

    log('inspection.completed', {
      status,
      result: computation.result,
      findings: findings.length,
      checks: checks.length,
      activeRules: evaluation.activeRuleCount,
      model: aiResult.usage.model,
      attempts: aiResult.attempts,
    });

    return {
      inspectionId,
      status,
      result: computation.result,
      reason,
      errorCode: null,
      findings: findings.length,
      checks: checks.length,
    };
  } catch (error) {
    const failure = classifyError(error);
    if (failure.temporary) {
      warn('inspection.retry_later', { code: failure.code, message: failure.message });
      throw new TemporaryInspectionError(failure.code, failure.message);
    }

    try {
      await store.failInspection({
        inspectionId,
        errorCode: failure.code,
        message: failure.message,
      });
    } catch {
      warn('inspection.fail_write_failed', { code: failure.code });
    }
    try {
      await quota.releaseQuota(inspectionId);
    } catch {
      warn('quota.release_failed');
    }
    try {
      await store.writeAudit({
        brokerageId: inspection.brokerageId,
        actorUserId: null,
        action: 'inspection.failed',
        targetType: 'inspection',
        targetId: inspectionId,
        metadata: { errorCode: failure.code },
      });
      await store.writeApprovalEvent({
        inspectionId,
        actorUserId: null,
        action: 'inspection.failed',
        comment: failure.message.slice(0, 500),
      });
    } catch {
      warn('audit.write_failed');
    }

    warn('inspection.failed', { code: failure.code, message: failure.message });
    return {
      inspectionId,
      status: 'failed',
      result: null,
      reason: failure.message,
      errorCode: failure.code,
      findings: 0,
      checks: 0,
    };
  } finally {
    if (media !== null) {
      await media.cleanup().catch(() => undefined);
    }
  }
}

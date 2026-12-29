/**
 * Shared types for the Addycheck inspection pipeline.
 *
 * These types are the contract between the pipeline stages (files, render, qr, ai,
 * compare, rules, result, snapshot) and the orchestrator in `run.ts`. They are pure
 * data types: nothing in this module touches the database, the filesystem or the
 * network.
 */

export type Severity = 'high' | 'medium' | 'low' | 'info';

export type CheckStatus = 'passed' | 'failed' | 'not_completed';

export type ResultValue = 'high_risk' | 'needs_review' | 'no_issues';

export type InspectionStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'completed_partial'
  | 'failed';

/** Stable stage keys shown by the UI (never a fabricated percentage). */
export type PipelineStage =
  | 'validating'
  | 'extracting'
  | 'transcribing'
  | 'analysing'
  | 'matching'
  | 'rules'
  | 'report';

export type FileType = 'image' | 'pdf' | 'video';

/** Evidence attached to a finding. A finding without evidence is dropped. */
export interface Evidence {
  kind: 'image' | 'video' | 'document' | 'text';
  page: number | null;
  timestampSeconds: number | null;
  /**
   * Object key of the crop/frame. The API resolves this to a signed URL when it
   * serialises the finding; the pipeline never stores or logs signed URLs.
   */
  cropKey: string | null;
  text: string;
}

/** A finding before rule validation (produced by detectors / the model). */
export interface CandidateFinding {
  ruleCode: string;
  severity?: Severity;
  confidence: number;
  explanation: string;
  correction: string;
  evidence: Evidence | null;
  needsExternalVerification?: boolean;
  /** How the finding was produced, used to match it to a rule's detectionMethod. */
  detectionMethod?: string;
}

/** A finding that survived rule validation (active rule + evidence). */
export interface RuleFinding extends CandidateFinding {
  ruleCode: string;
  severity: Severity;
  ruleVersion: number;
  ruleTitle: string;
  ruleAuthority: string;
  ruleSourceUrl: string;
  needsExternalVerification: boolean;
}

export interface CheckResultInput {
  key: string;
  label: string;
  status: CheckStatus;
  detail?: string | null;
  reason?: string | null;
  /** Required checks that did not pass block a `no_issues` result. */
  required: boolean;
}

export interface TranscriptSegment {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

/** A note about instruction-like text inside the advertisement (never followed). */
export interface SuspiciousContentNote {
  where: string;
  excerpt: string;
  reason: string;
}

export interface AdVisualAnalysis {
  summary: string;
  observations: string[];
}

export interface AdClaimsExtraction {
  price?: import('./compare.js').PriceClaim | null;
  size?: import('./compare.js').SizeClaim | null;
  bedrooms?: import('./compare.js').NumberClaim | null;
  community?: import('./compare.js').TextClaim | null;
  permitNumber?: import('./compare.js').TextClaim | null;
  propertyType?: import('./compare.js').TextClaim | null;
}

/** Everything the model + deterministic stages extracted from one advertisement. */
export interface ExtractionResult {
  file: {
    type: FileType;
    mimeType: string;
    sizeBytes: number;
    pages: number | null;
    durationSeconds: number | null;
    sha256: string;
  };
  text: {
    english: string;
    arabic: string;
    translated: string;
  };
  claims: AdClaimsExtraction;
  visual: AdVisualAnalysis;
  transcript: TranscriptSegment[];
  qrCodes: import('./qr.js').QrCodeResult[];
  suspiciousContent: SuspiciousContentNote[];
  model: string | null;
  confidence: number;
}

export const SEVERITY_RANK: Record<Severity, number> = {
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export function isSeverity(value: unknown): value is Severity {
  return value === 'high' || value === 'medium' || value === 'low' || value === 'info';
}

/** Clamp a model- or heuristic-supplied confidence into [0, 1]. */
export function clampConfidence(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export function roundConfidence(value: number): number {
  return Math.round(clampConfidence(value) * 100) / 100;
}

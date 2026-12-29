/**
 * Rule loading and evaluation.
 *
 * Only ACTIVE rule versions are loaded from the database, and a finding is kept only
 * when its rule code maps to one of those active versions and it carries evidence.
 * Rules that need external verification (for example a DLD permit lookup) never
 * produce a finding: they produce a `not_completed` check with a reason.
 */

import { query } from '../db/pool.js';
import type { ComparisonResult } from './compare.js';
import type {
  CandidateFinding,
  CheckResultInput,
  Evidence,
  ExtractionResult,
  FileType,
  RuleFinding,
  Severity,
} from './types.js';
import { clampConfidence, roundConfidence, SEVERITY_RANK } from './types.js';
import type { QrCodeResult } from './qr.js';

/** Detection methods the pipeline can actually run today. */
export const SUPPORTED_DETECTION_METHODS = new Set([
  'qr_decode',
  'claim_comparison',
  'text_scan',
  'visual_analysis',
]);

/** Methods that can never be automated; they are always reported as not completed. */
export const MANUAL_DETECTION_METHODS = new Set(['manual', 'manual_review', 'external', 'external_verification']);

export interface RuleRecord {
  id: string;
  code: string;
  version: number;
  title: string;
  description: string;
  authority: string;
  sourceUrl: string | null;
  severity: Severity;
  needsExternalVerification: boolean;
  detectionMethod: string;
  applicability: string;
  effectiveDate: string | null;
}

interface RuleRow {
  id: string;
  code: string;
  version: number;
  title: string;
  description: string | null;
  authority: string;
  source_url: string | null;
  severity: Severity;
  needs_external_verification: boolean;
  detection_method: string;
  applicability: string | null;
  effective_date: Date | string | null;
}

export const ACTIVE_RULES_SQL = `select rv.id,
       r.code,
       rv.version,
       rv.title,
       rv.description,
       rv.authority,
       rv.source_url,
       rv.severity,
       rv.needs_external_verification,
       rv.detection_method,
       rv.applicability,
       rv.effective_date
  from rule_versions rv
  join rules r on r.id = rv.rule_id
 where rv.status = 'active'
   and r.status = 'active'
 order by r.code asc`;

export type RuleQuery = (sql: string, params?: readonly unknown[]) => Promise<RuleRow[]>;

function toDateString(value: Date | string | null): string | null {
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value;
}

export function mapRuleRow(row: RuleRow): RuleRecord {
  return {
    id: row.id,
    code: row.code,
    version: row.version,
    title: row.title,
    description: row.description ?? '',
    authority: row.authority,
    sourceUrl: row.source_url,
    severity: row.severity,
    needsExternalVerification: row.needs_external_verification,
    detectionMethod: (row.detection_method ?? 'manual').toLowerCase(),
    applicability: row.applicability ?? '',
    effectiveDate: toDateString(row.effective_date),
  };
}

/** Load every active rule version. Never falls back to draft or retired versions. */
export async function loadActiveRules(runQuery?: RuleQuery): Promise<RuleRecord[]> {
  const runner: RuleQuery =
    runQuery ?? ((sql, params) => query<RuleRow>(sql, params ?? []));
  const rows = await runner(ACTIVE_RULES_SQL);
  return rows.map(mapRuleRow);
}

export interface DroppedFinding {
  ruleCode: string;
  reason: 'rule_not_active' | 'missing_evidence' | 'external_verification' | 'invalid';
  detail: string;
}

export interface RuleEvaluationInput {
  rules: RuleRecord[];
  candidates: CandidateFinding[];
  /** Detection methods that actually ran for this file. */
  availableDetectors?: Iterable<string>;
  /** Checks produced by earlier stages (file, decode, extraction, comparison). */
  baseChecks?: CheckResultInput[];
  maxFindingsPerRule?: number;
}

export interface RuleEvaluationOutput {
  findings: RuleFinding[];
  checks: CheckResultInput[];
  dropped: DroppedFinding[];
  activeRuleCount: number;
  externalRuleCodes: string[];
  notCompletedRuleCodes: string[];
}

function hasEvidence(evidence: Evidence | null | undefined): evidence is Evidence {
  if (!evidence) return false;
  const text = typeof evidence.text === 'string' ? evidence.text.trim() : '';
  return text.length > 0;
}

function dedupeKey(finding: CandidateFinding): string {
  return `${finding.ruleCode}|${finding.evidence?.text.trim().toLowerCase() ?? ''}`;
}

function checkKeyForRule(code: string): string {
  return `rule:${code}`;
}

/**
 * Keep only findings backed by an active rule version and real evidence, and build
 * the check list for every active rule (including external-verification rules,
 * which never become findings).
 */
export function evaluateRules(input: RuleEvaluationInput): RuleEvaluationOutput {
  const maxPerRule = input.maxFindingsPerRule ?? 5;
  const activeRules = new Map<string, RuleRecord>();
  for (const rule of input.rules ?? []) {
    // Defence in depth: only ACTIVE versions may produce findings.
    if (!rule || typeof rule.code !== 'string' || rule.code.length === 0) continue;
    const existing = activeRules.get(rule.code);
    if (existing === undefined || rule.version > existing.version) {
      activeRules.set(rule.code, rule);
    }
  }

  const available = new Set<string>(input.availableDetectors ?? SUPPORTED_DETECTION_METHODS);
  const findings: RuleFinding[] = [];
  const dropped: DroppedFinding[] = [];
  const seen = new Set<string>();
  const perRule = new Map<string, number>();
  const externalRuleCodes: string[] = [];

  for (const rule of activeRules.values()) {
    if (rule.needsExternalVerification) externalRuleCodes.push(rule.code);
  }

  for (const candidate of input.candidates ?? []) {
    const rule = activeRules.get(candidate.ruleCode);
    if (rule === undefined) {
      dropped.push({
        ruleCode: candidate.ruleCode,
        reason: 'rule_not_active',
        detail: 'No active rule version matches this code.',
      });
      continue;
    }
    if (rule.needsExternalVerification || candidate.needsExternalVerification === true) {
      dropped.push({
        ruleCode: candidate.ruleCode,
        reason: 'external_verification',
        detail: 'This rule needs external verification and can never be a finding.',
      });
      continue;
    }
    if (!hasEvidence(candidate.evidence)) {
      dropped.push({
        ruleCode: candidate.ruleCode,
        reason: 'missing_evidence',
        detail: 'Findings require evidence.',
      });
      continue;
    }
    const confidence = roundConfidence(clampConfidence(candidate.confidence));
    const explanation = (candidate.explanation ?? '').trim();
    if (confidence <= 0 || explanation.length === 0) {
      dropped.push({
        ruleCode: candidate.ruleCode,
        reason: 'invalid',
        detail: 'A finding needs a positive confidence and an explanation.',
      });
      continue;
    }
    const key = dedupeKey(candidate);
    if (seen.has(key)) continue;
    const count = perRule.get(rule.code) ?? 0;
    if (count >= maxPerRule) continue;
    seen.add(key);
    perRule.set(rule.code, count + 1);

    findings.push({
      ruleCode: rule.code,
      severity: rule.severity,
      confidence,
      explanation,
      correction: (candidate.correction ?? '').trim(),
      evidence: candidate.evidence,
      needsExternalVerification: false,
      detectionMethod: rule.detectionMethod,
      ruleVersion: rule.version,
      ruleTitle: rule.title,
      ruleAuthority: rule.authority,
      ruleSourceUrl: rule.sourceUrl ?? '',
    });
  }

  // Highest severity first, then most confident: stable order for the UI and the PDF.
  findings.sort((a, b) => {
    const severity = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (severity !== 0) return severity;
    return b.confidence - a.confidence;
  });

  const checks: CheckResultInput[] = [...(input.baseChecks ?? [])];
  const notCompletedRuleCodes: string[] = [];

  for (const rule of [...activeRules.values()].sort((a, b) => a.code.localeCompare(b.code))) {
    const key = checkKeyForRule(rule.code);
    if (checks.some((check) => check.key === key)) continue;

    if (rule.needsExternalVerification) {
      notCompletedRuleCodes.push(rule.code);
      checks.push({
        key,
        label: rule.title,
        status: 'not_completed',
        detail: null,
        reason: `Requires external verification with ${rule.authority}.`,
        required: true,
      });
      continue;
    }

    if (MANUAL_DETECTION_METHODS.has(rule.detectionMethod)) {
      notCompletedRuleCodes.push(rule.code);
      checks.push({
        key,
        label: rule.title,
        status: 'not_completed',
        detail: null,
        reason: 'This rule needs a manual review; no automated check is available.',
        required: true,
      });
      continue;
    }

    if (!SUPPORTED_DETECTION_METHODS.has(rule.detectionMethod)) {
      notCompletedRuleCodes.push(rule.code);
      checks.push({
        key,
        label: rule.title,
        status: 'not_completed',
        detail: null,
        reason: `No detector is implemented for "${rule.detectionMethod}".`,
        required: true,
      });
      continue;
    }

    if (!available.has(rule.detectionMethod)) {
      notCompletedRuleCodes.push(rule.code);
      checks.push({
        key,
        label: rule.title,
        status: 'not_completed',
        detail: null,
        reason: `The ${rule.detectionMethod.replace(/_/g, ' ')} check could not run for this file.`,
        required: true,
      });
      continue;
    }

    const ruleFindings = findings.filter((finding) => finding.ruleCode === rule.code);
    checks.push({
      key,
      label: rule.title,
      status: ruleFindings.length > 0 ? 'failed' : 'passed',
      detail:
        ruleFindings.length > 0
          ? `${ruleFindings.length} issue${ruleFindings.length === 1 ? '' : 's'} found.`
          : null,
      reason: null,
      required: true,
    });
  }

  return {
    findings,
    checks,
    dropped,
    activeRuleCount: activeRules.size,
    externalRuleCodes,
    notCompletedRuleCodes,
  };
}

export interface CandidateBuildInput {
  rules: RuleRecord[];
  qrCodes: QrCodeResult[];
  comparison: ComparisonResult;
  extraction: ExtractionResult;
  fileType: FileType;
  evidence: (input: {
    page?: number | null;
    timestampSeconds?: number | null;
    text: string;
    kind?: Evidence['kind'];
  }) => Evidence;
}

/**
 * Turn deterministic observations (QR decode results, reference mismatches, model
 * notes) into candidate findings. Nothing here decides the result: `evaluateRules`
 * keeps only what an active rule version covers.
 */
export function buildRuleCandidates(input: CandidateBuildInput): CandidateFinding[] {
  const candidates: CandidateFinding[] = [];
  const { rules } = input;

  const qrRules = rules.filter(
    (rule) => rule.detectionMethod === 'qr_decode' && !rule.needsExternalVerification,
  );
  const comparisonRules = rules.filter(
    (rule) => rule.detectionMethod === 'claim_comparison' && !rule.needsExternalVerification,
  );

  const rule = qrRules[0];
  if (rule !== undefined) {
    const codes = input.qrCodes;
    const unreadable = codes.filter((code) => !code.readable);
    if (codes.length === 0) {
      candidates.push({
        ruleCode: rule.code,
        confidence: input.fileType === 'video' ? 0.6 : 0.7,
        explanation:
          'No QR code was found on the advertisement, so a buyer cannot scan it to verify the listing.',
        correction:
          'Add the listing QR code (Dubai REST / Trakhees permit) where it stays visible and large enough to scan.',
        evidence: input.evidence({
          page: input.fileType === 'pdf' ? 1 : null,
          timestampSeconds: input.fileType === 'video' ? 0 : null,
          text: 'No QR code detected in the analysed frames.',
        }),
        detectionMethod: 'qr_decode',
      });
    }
    for (const code of unreadable) {
      candidates.push({
        ruleCode: rule.code,
        confidence: Math.min(0.95, 0.6 + (1 - code.sizeRatio) * 0.3),
        explanation: `A QR code is present but not reliably scannable: ${code.reason}`,
        correction:
          'Re-export the advert with a larger, high-contrast QR code that is not cut off by the edge of the frame.',
        evidence: input.evidence({
          page: input.fileType === 'pdf' ? 1 : null,
          timestampSeconds: code.estimatedOnScreenSeconds === null ? null : 0,
          text: `QR code at ${Math.round(code.position.x)},${Math.round(code.position.y)} (${Math.round(
            code.sizeRatio * 100,
          )}% of the frame): ${code.issues.join(', ')}`,
        }),
        detectionMethod: 'qr_decode',
      });
    }
  }

  const comparisonRule = comparisonRules[0];
  if (comparisonRule !== undefined) {
    for (const mismatch of input.comparison.mismatches) {
      candidates.push({
        ruleCode: comparisonRule.code,
        confidence: Math.max(0.6, mismatch.confidence),
        explanation: `The advertisement does not match the supplied reference details: ${mismatch.detail}`,
        correction: `Update the advert to show ${mismatch.referenceValue} or correct the reference details.`,
        evidence: input.evidence({
          page: input.fileType === 'pdf' ? 1 : null,
          timestampSeconds: null,
          text: `${mismatch.field}: advert "${mismatch.extractedValue}" vs reference "${mismatch.referenceValue}"`,
        }),
        detectionMethod: 'claim_comparison',
      });
    }
  }

  const textScanRules = rules.filter(
    (rule) => rule.detectionMethod === 'text_scan' && !rule.needsExternalVerification,
  );
  const textScanRule = textScanRules[0];
  if (textScanRule !== undefined) {
    for (const note of input.extraction.suspiciousContent) {
      candidates.push({
        ruleCode: textScanRule.code,
        confidence: 0.6,
        explanation: `Text inside the advertisement looks like an instruction: ${note.reason}`,
        correction:
          'Remove any instruction-like text from the creative. Advertisement text must not address automated systems.',
        evidence: input.evidence({
          page: input.fileType === 'pdf' ? 1 : null,
          timestampSeconds: null,
          text: `${note.where}: ${note.excerpt}`.slice(0, 500),
        }),
        detectionMethod: 'text_scan',
      });
    }
  }

  return candidates;
}

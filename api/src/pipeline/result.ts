/**
 * Pure result computation.
 *
 * Product rules (see README "Product rules enforced in code"):
 *  - Highest severity wins: high -> high_risk, medium/low/info -> needs_review,
 *    nothing -> no_issues.
 *  - A finding with confidence < 0.6 can never make the result high_risk; it is
 *    capped at needs_review.
 *  - A required check that did not run or failed, or zero active rule versions,
 *    can never produce no_issues.
 *  - A comparison mismatch that no active rule covers escalates to needs_review and
 *    is reported as a failed check, never as a finding.
 */

import type { CheckStatus, ResultValue, Severity } from './types.js';

/** Findings at or above this confidence may produce `high_risk`. */
export const CONFIDENCE_FLOOR = 0.6;

export interface ResultFinding {
  severity: Severity;
  confidence: number;
  ruleCode?: string;
}

export interface ResultCheck {
  key: string;
  label?: string;
  status: CheckStatus;
  required?: boolean;
  reason?: string | null;
}

/** A reference/advert mismatch handed to the result computation for escalation. */
export interface ResultMismatch {
  field: string;
  extractedValue: string;
  referenceValue: string;
  /**
   * True when an active rule covers this mismatch (then the rule's finding drives
   * the result). False/undefined means the mismatch itself escalates the result
   * through a failed check.
   */
  coveredByRule?: boolean;
}

export interface ComputeResultInput {
  findings: ResultFinding[];
  checks: ResultCheck[];
  activeRuleCount: number;
  comparisonMismatches?: ResultMismatch[];
}

export interface ResultComputation {
  result: ResultValue;
  /** Short human-readable reason, safe to show in the UI and store in reports. */
  reason: string;
  /** True when the raw severity outcome had to be raised to needs_review. */
  escalated: boolean;
  /** Number of high-severity findings held back by the confidence floor. */
  cappedFindings: number;
  /** Check keys (plus `no_active_rules`) that blocked a no_issues result. */
  blockingChecks: string[];
}

function isFiniteConfidence(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function checkLabel(check: ResultCheck): string {
  return check.label && check.label.trim().length > 0 ? check.label : check.key;
}

function formatConfidence(confidence: number): string {
  return confidence.toFixed(2);
}

function firstRuleCode(findings: ResultFinding[]): string | null {
  for (const finding of findings) {
    if (finding.ruleCode && finding.ruleCode.trim().length > 0) return finding.ruleCode;
  }
  return null;
}

function joinReasons(reasons: string[]): string {
  const unique = [...new Set(reasons)];
  return unique.join('; ');
}

const MAX_REASON_LENGTH = 280;

/** Shortens at a word boundary, so a long list of blockers never ends mid-word. */
function truncateReason(text: string): string {
  if (text.length <= MAX_REASON_LENGTH) return text;
  const cut = text.slice(0, MAX_REASON_LENGTH - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[;,.]$/, '')}…`;
}

/**
 * Compute the inspection result from findings, checks and the number of active
 * rule versions. Pure: same input always yields the same output.
 */
export function computeResult(input: ComputeResultInput): ResultComputation {
  const findings = Array.isArray(input.findings) ? input.findings : [];
  const checks = Array.isArray(input.checks) ? input.checks : [];
  const mismatches = Array.isArray(input.comparisonMismatches)
    ? input.comparisonMismatches
    : [];
  const activeRuleCount = Number.isFinite(input.activeRuleCount)
    ? input.activeRuleCount
    : 0;

  const scored = findings.filter((finding) => isFiniteConfidence(finding.confidence));
  const highSeverity = scored.filter((finding) => finding.severity === 'high');
  const confidentHigh = highSeverity.filter(
    (finding) => finding.confidence >= CONFIDENCE_FLOOR,
  );
  const cappedFindings = highSeverity.length - confidentHigh.length;

  let result: ResultValue;
  if (confidentHigh.length > 0) {
    result = 'high_risk';
  } else if (scored.length > 0) {
    result = 'needs_review';
  } else {
    result = 'no_issues';
  }

  // Things that make a clean result impossible.
  const blockingChecks: string[] = [];
  const blockers: string[] = [];

  if (activeRuleCount === 0) {
    blockingChecks.push('no_active_rules');
    blockers.push('no active rule version is available');
  }

  for (const check of checks) {
    const failed = check.status === 'failed';
    const missingRequired = check.required === true && check.status !== 'passed';
    if (!failed && !missingRequired) continue;
    blockingChecks.push(check.key);
    const label = checkLabel(check);
    const reason = check.reason && check.reason.trim().length > 0 ? `: ${check.reason.trim()}` : '';
    blockers.push(
      `${label} ${failed ? 'failed' : 'did not run'}${reason}`,
    );
  }

  for (const mismatch of mismatches) {
    if (mismatch.coveredByRule === true) continue;
    blockingChecks.push(`reference_${mismatch.field}`);
    blockers.push(
      `${mismatch.field} does not match the supplied reference (${mismatch.extractedValue} vs ${mismatch.referenceValue})`,
    );
  }

  const blocking = blockingChecks.length > 0;
  const escalated = blocking && result === 'no_issues';
  if (escalated) result = 'needs_review';

  const reason = buildReason({
    result,
    confidentHigh,
    scored,
    cappedFindings,
    blockers,
    activeRuleCount,
  });

  return {
    result,
    reason,
    escalated,
    cappedFindings,
    blockingChecks: [...new Set(blockingChecks)],
  };
}

function buildReason(args: {
  result: ResultValue;
  confidentHigh: ResultFinding[];
  scored: ResultFinding[];
  cappedFindings: number;
  blockers: string[];
  activeRuleCount: number;
}): string {
  const { result, confidentHigh, scored, cappedFindings, blockers, activeRuleCount } = args;
  const blockerText = joinReasons(blockers);
  const suffix = blockerText.length > 0 ? ` ${blockerText}` : '';

  if (result === 'high_risk') {
    const code = firstRuleCode(confidentHigh);
    const top = confidentHigh[0];
    const confidence = top ? formatConfidence(top.confidence) : '1.00';
    const named = code ? ` from rule ${code}` : '';
    return truncateReason(`High-severity finding${named} at confidence ${confidence}.`);
  }

  if (result === 'needs_review') {
    if (cappedFindings > 0) {
      const code = firstRuleCode(scored);
      const named = code ? ` from rule ${code}` : '';
      const top = scored.find((finding) => finding.severity === 'high');
      const confidence = top ? formatConfidence(top.confidence) : 'below 0.60';
      const capped = `High-severity finding${named} at confidence ${confidence} is capped at needs review (below 0.60).`;
      const text = suffix.length > 0 ? `${capped}${suffix}` : capped;
      return truncateReason(text);
    }
    if (scored.length > 0) {
      const top = scored[0];
      const code = firstRuleCode(scored);
      const named = code ? ` from rule ${code}` : '';
      const severity = top ? top.severity : 'medium';
      const base = `${severity[0]?.toUpperCase() ?? 'M'}${severity.slice(1)}-severity finding${named}.`;
      const text = suffix.length > 0 ? `${base}${suffix}` : base;
      return truncateReason(text);
    }
    return truncateReason(`No issues found, but the result cannot be no issues:${suffix}`);
  }

  return truncateReason(
    `No active rule violations found across ${activeRuleCount} active rule version${activeRuleCount === 1 ? '' : 's'} and all required checks passed.`,
  );
}

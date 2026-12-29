import { describe, expect, it } from 'vitest';

import { computeResult, CONFIDENCE_FLOOR } from '../src/pipeline/result.js';
import type { CheckStatus, ResultValue, Severity } from '../src/pipeline/types.js';

function check(
  key: string,
  status: CheckStatus,
  required = true,
): { key: string; label: string; status: CheckStatus; required: boolean } {
  return { key, label: key, status, required };
}

function finding(severity: Severity, confidence: number, ruleCode = 'QR-001') {
  return { severity, confidence, ruleCode };
}

describe('computeResult', () => {
  it('reports no_issues when nothing was found and every required check passed', () => {
    const outcome = computeResult({
      findings: [],
      checks: [check('file_type', 'passed'), check('rules_evaluated', 'passed')],
      activeRuleCount: 4,
    });
    expect(outcome.result).toBe<ResultValue>('no_issues');
    expect(outcome.escalated).toBe(false);
    expect(outcome.reason.length).toBeGreaterThan(0);
    expect(outcome.reason.length).toBeLessThanOrEqual(280);
  });

  it('maps a high-severity finding to high_risk', () => {
    const outcome = computeResult({
      findings: [finding('high', 0.82)],
      checks: [check('file_type', 'passed')],
      activeRuleCount: 2,
    });
    expect(outcome.result).toBe('high_risk');
    expect(outcome.reason).toContain('QR-001');
  });

  it.each(['medium', 'low', 'info'] as Severity[])(
    'maps a %s finding to needs_review',
    (severity) => {
      const outcome = computeResult({
        findings: [finding(severity, 0.9)],
        checks: [check('file_type', 'passed')],
        activeRuleCount: 2,
      });
      expect(outcome.result).toBe('needs_review');
    },
  );

  it('lets the highest severity win', () => {
    const outcome = computeResult({
      findings: [finding('info', 0.9), finding('medium', 0.8), finding('high', 0.7)],
      checks: [],
      activeRuleCount: 3,
    });
    expect(outcome.result).toBe('high_risk');
  });

  it('caps a low-confidence high-severity finding at needs_review', () => {
    const outcome = computeResult({
      findings: [finding('high', 0.42)],
      checks: [check('file_type', 'passed')],
      activeRuleCount: 2,
    });
    expect(outcome.result).toBe('needs_review');
    expect(outcome.cappedFindings).toBe(1);
    expect(outcome.reason).toContain('capped');
    expect(outcome.reason).toContain('0.42');
  });

  it('treats exactly 0.60 confidence as confident enough for high_risk', () => {
    const outcome = computeResult({
      findings: [finding('high', CONFIDENCE_FLOOR)],
      checks: [],
      activeRuleCount: 1,
    });
    expect(outcome.result).toBe('high_risk');
    expect(outcome.cappedFindings).toBe(0);
  });

  it('does not let a low-confidence high finding hide a confident one', () => {
    const outcome = computeResult({
      findings: [finding('high', 0.2), finding('high', 0.9)],
      checks: [],
      activeRuleCount: 1,
    });
    expect(outcome.result).toBe('high_risk');
    expect(outcome.cappedFindings).toBe(1);
  });

  it('never reports no_issues when a required check did not run', () => {
    const outcome = computeResult({
      findings: [],
      checks: [
        check('file_type', 'passed'),
        check('audio_transcript', 'not_completed', true),
      ],
      activeRuleCount: 3,
    });
    expect(outcome.result).toBe('needs_review');
    expect(outcome.escalated).toBe(true);
    expect(outcome.blockingChecks).toContain('audio_transcript');
    expect(outcome.reason).toContain('audio_transcript');
  });

  it('never reports no_issues when a required check failed', () => {
    const outcome = computeResult({
      findings: [],
      checks: [check('reference_match', 'failed', true)],
      activeRuleCount: 2,
    });
    expect(outcome.result).toBe('needs_review');
    expect(outcome.blockingChecks).toContain('reference_match');
  });

  it('never reports no_issues when no active rule version exists', () => {
    const outcome = computeResult({
      findings: [],
      checks: [check('file_type', 'passed')],
      activeRuleCount: 0,
    });
    expect(outcome.result).toBe('needs_review');
    expect(outcome.blockingChecks).toContain('no_active_rules');
    expect(outcome.reason).toContain('no active rule');
  });

  it('ignores an optional check that did not run', () => {
    const outcome = computeResult({
      findings: [],
      checks: [check('file_type', 'passed'), check('reference_match', 'not_completed', false)],
      activeRuleCount: 2,
    });
    expect(outcome.result).toBe('no_issues');
    expect(outcome.blockingChecks).toHaveLength(0);
  });

  it('escalates an uncovered comparison mismatch and keeps it out of the findings', () => {
    const findings: Array<{ severity: Severity; confidence: number; ruleCode?: string }> = [];
    const outcome = computeResult({
      findings,
      checks: [check('file_type', 'passed'), check('reference_match', 'failed', true)],
      activeRuleCount: 2,
      comparisonMismatches: [
        {
          field: 'price',
          extractedValue: 'AED 1,290,000',
          referenceValue: 'AED 1,450,000',
          coveredByRule: false,
        },
      ],
    });
    expect(outcome.result).toBe('needs_review');
    expect(findings).toHaveLength(0);
    expect(outcome.blockingChecks).toContain('reference_price');
    expect(outcome.reason).toContain('price');
  });

  it('does not escalate a mismatch that an active rule already covers', () => {
    const outcome = computeResult({
      findings: [finding('medium', 0.8, 'PRICE-001')],
      checks: [check('file_type', 'passed')],
      activeRuleCount: 2,
      comparisonMismatches: [
        {
          field: 'price',
          extractedValue: 'AED 1,290,000',
          referenceValue: 'AED 1,450,000',
          coveredByRule: true,
        },
      ],
    });
    expect(outcome.result).toBe('needs_review');
    expect(outcome.blockingChecks).not.toContain('reference_price');
    expect(outcome.escalated).toBe(false);
  });

  it('keeps high_risk when a required check is also missing', () => {
    const outcome = computeResult({
      findings: [finding('high', 0.95)],
      checks: [check('audio_transcript', 'not_completed', true)],
      activeRuleCount: 1,
    });
    expect(outcome.result).toBe('high_risk');
    expect(outcome.blockingChecks).toContain('audio_transcript');
  });

  it('ignores findings with a non-finite confidence', () => {
    const outcome = computeResult({
      findings: [{ severity: 'high', confidence: Number.NaN, ruleCode: 'X' }],
      checks: [],
      activeRuleCount: 1,
    });
    expect(outcome.result).toBe('no_issues');
  });

  it('is deterministic', () => {
    const input = {
      findings: [finding('medium', 0.5), finding('high', 0.55)],
      checks: [check('file_type', 'passed'), check('audio_transcript', 'not_completed', true)],
      activeRuleCount: 2,
    };
    expect(computeResult(input)).toEqual(computeResult(input));
  });
});

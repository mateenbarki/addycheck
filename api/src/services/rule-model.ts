import { z } from 'zod';

import type { Severity } from '../types.js';

/**
 * Rule shapes shared by the admin routes and the rule service. A rule row is the stable
 * identity (code + status); every content change is a NEW rule_versions row.
 */

export type RuleStatus = 'draft' | 'active' | 'retired';
export type RuleVersionStatus = 'draft' | 'active' | 'retired';

export const ACTIVATION_REQUIRED_FIELDS = ['sourceUrl', 'reviewer', 'lastReviewed'] as const;

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const ruleInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9-]+$/i, 'Use letters, digits and dashes'),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).default(''),
  authority: z.string().trim().min(2).max(200),
  sourceUrl: z.string().trim().url().max(1000).nullable().optional(),
  effectiveDate: isoDate.nullable().optional(),
  lastReviewed: isoDate.nullable().optional(),
  reviewer: z.string().trim().max(200).nullable().optional(),
  applicability: z.string().trim().max(1000).default(''),
  detectionMethod: z.string().trim().min(2).max(60).default('manual'),
  severity: z.enum(['high', 'medium', 'low', 'info']).default('medium'),
  needsExternalVerification: z.boolean().default(false),
});

export type RuleInput = z.infer<typeof ruleInputSchema>;
export const rulePatchSchema = ruleInputSchema.partial();
export type RulePatch = z.infer<typeof rulePatchSchema>;

export interface RuleApi {
  id: string;
  code: string;
  title: string;
  description: string;
  authority: string;
  sourceUrl: string | null;
  effectiveDate: string | null;
  lastReviewed: string | null;
  reviewer: string | null;
  applicability: string;
  detectionMethod: string;
  severity: Severity;
  needsExternalVerification: boolean;
  status: RuleStatus;
  version: number;
  updatedAt: string;
}

export interface RuleDbRow {
  id: string;
  code: string;
  status: RuleStatus;
  active_version: number | null;
  updated_at: string | Date;
  version: number;
  title: string;
  description: string;
  authority: string;
  source_url: string | null;
  effective_date: string | Date | null;
  last_reviewed: string | Date | null;
  reviewer: string | null;
  applicability: string;
  detection_method: string;
  severity: Severity;
  needs_external_verification: boolean;
}

export interface RuleVersionRow {
  id: string;
  rule_id: string;
  version: number;
  title: string;
  description: string;
  authority: string;
  source_url: string | null;
  effective_date: string | Date | null;
  last_reviewed: string | Date | null;
  reviewer: string | null;
  applicability: string;
  detection_method: string;
  severity: Severity;
  needs_external_verification: boolean;
  status: RuleVersionStatus;
}

/** Reads a rule with its latest version; the version row is the source of truth for content. */
export const RULE_SELECT = `
  select r.id, r.code, r.status, r.active_version, r.updated_at,
         v.version, v.title, v.description, v.authority, v.source_url, v.effective_date,
         v.last_reviewed, v.reviewer, v.applicability, v.detection_method, v.severity,
         v.needs_external_verification
    from rules r
    join rule_versions v on v.rule_id = r.id
   where v.version = (select max(version) from rule_versions where rule_id = r.id)`;

export function toDateString(value: string | Date | null): string | null {
  if (value === null) return null;
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

export function toRuleApi(row: RuleDbRow): RuleApi {
  // The latest version is a draft unless it is the one that is active.
  const status: RuleStatus =
    row.status === 'retired' ? 'retired' : row.active_version === row.version ? 'active' : 'draft';
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    authority: row.authority,
    sourceUrl: row.source_url,
    effectiveDate: toDateString(row.effective_date),
    lastReviewed: toDateString(row.last_reviewed),
    reviewer: row.reviewer,
    applicability: row.applicability,
    detectionMethod: row.detection_method,
    severity: row.severity,
    needsExternalVerification: row.needs_external_verification,
    status,
    version: row.version,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export interface ActivatableFields {
  source_url: string | null;
  reviewer: string | null;
  last_reviewed: string | Date | null;
}

/** Human readable list of the fields that block activation (empty means activatable). */
export function activationBlockers(fields: ActivatableFields): string[] {
  const missing: string[] = [];
  if (!fields.source_url || fields.source_url.trim().length === 0) missing.push('sourceUrl');
  if (!fields.reviewer || fields.reviewer.trim().length === 0) missing.push('reviewer');
  if (!fields.last_reviewed) missing.push('lastReviewed');
  return missing;
}

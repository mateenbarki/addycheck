/** Shared domain types. Database row shapes live next to the queries that read them. */

export type Role = 'owner' | 'manager' | 'agent' | 'platform_admin';
export type InspectionStatus = 'queued' | 'processing' | 'completed' | 'completed_partial' | 'failed';
export type InspectionResult = 'high_risk' | 'needs_review' | 'no_issues';
export type ApprovalState = 'not_submitted' | 'pending' | 'approved' | 'rejected';
export type Severity = 'high' | 'medium' | 'low' | 'info';
export type FileType = 'image' | 'pdf' | 'video';
export type CheckStatus = 'passed' | 'not_completed' | 'failed';

/** Roles that belong to a brokerage tenant (platform_admin never does). */
export const TENANT_ROLES: readonly Role[] = ['owner', 'manager', 'agent'];
export const APPROVER_ROLES: readonly Role[] = ['owner', 'manager'];
export const OWNER_ROLES: readonly Role[] = ['owner'];
export const PLATFORM_ROLES: readonly Role[] = ['platform_admin'];

export interface AuthContext {
  clerkUserId: string;
  orgId: string | null;
  sessionId: string | null;
}

/** Membership resolved from our database for the authenticated user. */
export interface MembershipContext {
  membershipId: string;
  userId: string;
  /** null only for platform_admin memberships, which never belong to a brokerage. */
  brokerageId: string | null;
  role: Role;
}

export interface UsageSummary {
  used: number;
  limit: number;
  percent: number;
  resetsAt: string;
  planName: string;
}

export interface PlanSummary {
  name: string;
  priceMonthly: number;
  checkLimit: number;
  seatLimit: number;
  videoMaxSeconds: number;
  historyDays: number;
}

const STAGE_LABELS: Record<string, string> = {
  validating: 'Validating file',
  extracting: 'Extracting content',
  transcribing: 'Transcribing audio',
  analysing: 'Analysing creative',
  matching: 'Matching against permits',
  rules: 'Applying rules',
  findings: 'Reviewing evidence',
  report: 'Preparing report',
};

export function stageLabel(stage: string | null | undefined): string {
  if (!stage) return STAGE_LABELS['validating'] ?? 'Queued';
  return STAGE_LABELS[stage] ?? 'Processing';
}

export function fileTypeFromMime(mimeType: string): FileType {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType.startsWith('video/')) return 'video';
  return 'image';
}

/** Permission strings surfaced to the client; the API re-checks the role on every route. */
export function permissionsForRole(role: Role): string[] {
  switch (role) {
    case 'owner':
      return [
        'inspections.read',
        'inspections.create',
        'inspections.approve',
        'team.manage',
        'settings.manage',
        'billing.manage',
      ];
    case 'manager':
      return ['inspections.read', 'inspections.create', 'inspections.approve'];
    case 'agent':
      return ['inspections.read', 'inspections.create'];
    case 'platform_admin':
      return ['admin.rules'];
    default:
      return [];
  }
}

// Shapes returned by the Addycheck API. Kept in one place so the UI and the
// client agree; see docs/api-contract.md.

export type Role = 'owner' | 'manager' | 'agent' | 'platform_admin'

export type InspectionStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'completed_partial'
  | 'failed'

export type ResultStatus = 'high_risk' | 'needs_review' | 'no_issues'

export type ApprovalState = 'not_submitted' | 'pending' | 'approved' | 'rejected'

export type Severity = 'high' | 'medium' | 'low' | 'info'

export type FileType = 'image' | 'pdf' | 'video'

export type StageKey =
  | 'queued'
  | 'validating'
  | 'extracting'
  | 'transcribing'
  | 'analysing'
  | 'matching'
  | 'rules'
  | 'report'

export interface Usage {
  used: number
  limit: number
  percent: number
  resetsAt: string
  planName: string
}

export interface Plan {
  name: string
  priceMonthly: number
  checkLimit: number
  seatLimit: number
  videoMaxSeconds: number
  historyDays: number
}

export interface BrokerageRef {
  id: string
  name: string
  orn: string | null
  logoUrl: string | null
}

export interface UserRef {
  id: string
  email: string
  name: string
  brn: string | null
}

export interface Me {
  user: UserRef
  brokerage: BrokerageRef | null
  role: Role
  permissions: string[]
  usage: Usage
}

export interface ActivityItem {
  id: string
  inspectionId: string
  fileName: string
  action: string
  actorName: string
  message: string
  at: string
}

export interface Dashboard {
  counts: {
    inspections: number
    issuesDetected: number
    needsReview: number
    noIssues: number
  }
  usage: Usage
  recent: ActivityItem[]
}

export interface ReferenceDetails {
  price: number | null
  currency: string | null
  period: 'sale' | 'rent' | null
  propertyType: string | null
  community: string | null
  bedrooms: number | null
  size: number | null
  sizeUnit: 'sqft' | 'sqm' | null
  permitNumber: string | null
  orn: string | null
  brn: string | null
  offPlan: boolean | null
  channel: 'portal' | 'social' | 'print' | 'whatsapp' | 'other' | null
}

export interface UploadTicket {
  uploadId: string
  uploadUrl: string
  expiresAt?: string
}

export interface InspectionSummary {
  id: string
  fileName: string
  fileType: FileType
  result: ResultStatus | null
  approval: ApprovalState
  submitter: { id: string; name: string }
  createdAt: string
  thumbnailUrl: string | null
}

export interface InspectionList {
  items: InspectionSummary[]
  page: number
  pageSize: number
  total: number
  totalPages: number
  submitters: { id: string; name: string }[]
}

export interface FindingEvidence {
  kind: 'image' | 'pdf_page' | 'video_frame' | 'text'
  page: number | null
  timestampSeconds: number | null
  cropUrl: string | null
  text: string | null
}

export interface FindingRule {
  code: string
  title: string
  authority: string
  sourceUrl: string
  version: number
}

export interface Finding {
  id: string
  severity: Severity
  confidence: number
  evidence: FindingEvidence
  rule: FindingRule
  explanation: string
  correction: string
  needsExternalVerification: boolean
}

export interface CheckResult {
  key: string
  label: string
  status: 'passed' | 'not_completed' | 'failed'
  detail: string | null
  reason: string | null
}

export interface InspectionChecks {
  passed: CheckResult[]
  notCompleted: CheckResult[]
}

export interface AuditEvent {
  id: string
  actorName: string
  action: string
  comment: string | null
  at: string
}

export interface InspectionFile {
  name: string
  mimeType: string
  type: FileType
  sizeBytes: number
  pages: number | null
  durationSeconds: number | null
  url: string
  thumbnailUrl: string | null
}

export interface InspectionApproval {
  state: ApprovalState
  comment: string | null
  decidedBy: string | null
  decidedAt: string | null
}

export interface InspectionActions {
  canRetry: boolean
  canSubmit: boolean
  canApprove: boolean
  canReject: boolean
}

export interface InspectionDetail {
  id: string
  status: InspectionStatus
  stage: StageKey | null
  stageLabel: string | null
  result: ResultStatus | null
  error: { code: string; message: string } | null
  file: InspectionFile | null
  reference: ReferenceDetails
  findings: Finding[]
  checks: InspectionChecks
  approval: InspectionApproval
  audit: AuditEvent[]
  createdAt: string
  completedAt: string | null
  actions: InspectionActions
}

export interface InspectionFilters {
  search?: string
  result?: ResultStatus | ''
  approval?: ApprovalState | ''
  type?: FileType | ''
  submitter?: string
  from?: string
  to?: string
  page?: number
}

export interface TeamMember {
  id: string
  userId: string
  name: string
  email: string
  role: Role
  status: 'active' | 'invited'
  joinedAt: string | null
}

export interface Invitation {
  id: string
  email: string
  role: Role
  createdAt: string
  expiresAt: string
}

export interface Team {
  members: TeamMember[]
  invitations: Invitation[]
  seats: { used: number; limit: number }
}

export interface Settings {
  brokerage: BrokerageRef
  profile: { name: string; email: string; brn: string | null }
  plan: Plan
  retention: { days: number; notice: string }
  usage: Usage
}

export type RuleStatus = 'draft' | 'active' | 'retired'

export interface Rule {
  id: string
  code: string
  title: string
  description: string
  authority: string
  sourceUrl: string | null
  effectiveDate: string | null
  lastReviewed: string | null
  reviewer: string | null
  applicability: string
  detectionMethod: string
  severity: Severity
  needsExternalVerification: boolean
  status: RuleStatus
  version: number
  updatedAt: string
}

export interface RuleInput {
  code: string
  title: string
  description: string
  authority: string
  sourceUrl: string | null
  effectiveDate: string | null
  lastReviewed: string | null
  reviewer: string | null
  applicability: string
  detectionMethod: string
  severity: Severity
  needsExternalVerification: boolean
}

export interface AdminUsage {
  periodStart: string
  periodEnd: string
  aiCostUsd: number
  tokensIn: number
  tokensOut: number
  inspections: number
  byModel: { model: string; calls: number; tokens: number; costUsd: number }[]
}

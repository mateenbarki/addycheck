import type { ApprovalState, FileType, InspectionStatus, ResultStatus, Severity } from './types'

export const DISCLAIMER =
  'Addycheck is an automated pre-publication aid. It is not official DLD certification or legal advice and does not guarantee compliance.'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
})

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return dateFormat.format(date)
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return dateTimeFormat.format(date)
}

export function formatRelative(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const seconds = Math.round((Date.now() - date.getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days} d ago`
  return formatDate(iso)
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  const total = Math.round(seconds)
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

export function formatPrice(price: number | null, currency: string | null): string {
  if (price === null) return '—'
  const code = currency || 'AED'
  return `${code} ${price.toLocaleString('en-US')}`
}

export function formatSize(size: number | null, unit: string | null): string {
  if (size === null) return '—'
  return `${size.toLocaleString('en-US')} ${unit || 'sqft'}`
}

export const RESULT_META: Record<ResultStatus, { label: string; tone: 'risk' | 'review' | 'clear' }> = {
  high_risk: { label: 'High Risk', tone: 'risk' },
  needs_review: { label: 'Needs Review', tone: 'review' },
  no_issues: { label: 'No Issues Detected', tone: 'clear' },
}

export function resultLabel(result: ResultStatus | null): string {
  if (!result) return 'Not available'
  return RESULT_META[result].label
}

export const APPROVAL_META: Record<ApprovalState, string> = {
  not_submitted: 'Not submitted',
  pending: 'Awaiting approval',
  approved: 'Approved internally by brokerage',
  rejected: 'Rejected',
}

export const STATUS_META: Record<InspectionStatus, string> = {
  queued: 'Queued',
  processing: 'Processing',
  completed: 'Completed',
  completed_partial: 'Completed with gaps',
  failed: 'Failed',
}

export const SEVERITY_META: Record<Severity, { label: string; tone: 'risk' | 'review' | 'muted' | 'info' }> = {
  high: { label: 'High', tone: 'risk' },
  medium: { label: 'Medium', tone: 'review' },
  low: { label: 'Low', tone: 'info' },
  info: { label: 'Info', tone: 'muted' },
}

export const FILE_TYPE_LABEL: Record<FileType, string> = {
  image: 'Image',
  pdf: 'PDF',
  video: 'Video',
}

export function usageState(percent: number): 'ok' | 'warn' | 'blocked' {
  if (percent >= 100) return 'blocked'
  if (percent >= 80) return 'warn'
  return 'ok'
}

export function auditActionLabel(action: string): string {
  const map: Record<string, string> = {
    'inspection.created': 'Inspection created',
    'inspection.queued': 'Inspection queued',
    'inspection.completed': 'Inspection completed',
    'inspection.failed': 'Inspection failed',
    'inspection.retried': 'Retried',
    'inspection.submitted': 'Submitted for approval',
    'inspection.approved': 'Approved internally by brokerage',
    'inspection.rejected': 'Rejected',
    'inspection.quota_released': 'Check released',
    'rule.activated': 'Rule activated',
    'rule.retired': 'Rule retired',
    'rule.draft_created': 'Rule draft created',
    'member.role_changed': 'Member role changed',
    'member.removed': 'Member removed',
    'invitation.created': 'Invitation sent',
    'invitation.revoked': 'Invitation revoked',
    'settings.updated': 'Settings updated',
  }
  return map[action] ?? action
}

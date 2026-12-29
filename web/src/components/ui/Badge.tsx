import type { ReactNode } from 'react'
import type { ApprovalState, InspectionStatus, ResultStatus, Severity } from '../../lib/types'
import {
  APPROVAL_META,
  RESULT_META,
  SEVERITY_META,
  STATUS_META,
} from '../../lib/format'
import { IconAlert, IconCheckCircle, IconEye, IconMinus } from './icons'

export type Tone = 'risk' | 'review' | 'clear' | 'brand' | 'neutral' | 'info'

const TONES: Record<Tone, string> = {
  risk: 'bg-risk-soft text-risk border-risk/20',
  review: 'bg-review-soft text-review border-review/20',
  clear: 'bg-clear-soft text-clear border-clear/20',
  brand: 'bg-brand-soft text-brand border-brand/20',
  neutral: 'bg-canvas text-muted border-line',
  info: 'bg-canvas text-ink border-line',
}

export function Badge({
  tone = 'neutral',
  icon,
  children,
  className = '',
}: {
  tone?: Tone
  icon?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[12px] font-medium ${TONES[tone]} ${className}`}
    >
      {icon}
      {children}
    </span>
  )
}

export function ResultBadge({ result, size = 'md' }: { result: ResultStatus | null; size?: 'sm' | 'md' }) {
  if (!result) {
    return (
      <Badge tone="neutral" icon={<IconMinus size={13} />}>
        Not available
      </Badge>
    )
  }
  const meta = RESULT_META[result]
  const icon =
    result === 'high_risk' ? (
      <IconAlert size={13} />
    ) : result === 'needs_review' ? (
      <IconEye size={13} />
    ) : (
      <IconCheckCircle size={13} />
    )
  return (
    <Badge tone={meta.tone} icon={icon} className={size === 'sm' ? 'text-[11px]' : ''}>
      {meta.label}
    </Badge>
  )
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const meta = SEVERITY_META[severity]
  const tone: Tone =
    meta.tone === 'risk' ? 'risk' : meta.tone === 'review' ? 'review' : meta.tone === 'info' ? 'brand' : 'neutral'
  const icon =
    severity === 'high' ? (
      <IconAlert size={13} />
    ) : severity === 'medium' ? (
      <IconEye size={13} />
    ) : (
      <IconMinus size={13} />
    )
  return (
    <Badge tone={tone} icon={icon}>
      {meta.label}
    </Badge>
  )
}

export function ApprovalBadge({ state }: { state: ApprovalState }) {
  const tone: Tone =
    state === 'approved' ? 'clear' : state === 'rejected' ? 'risk' : state === 'pending' ? 'review' : 'neutral'
  return <Badge tone={tone}>{APPROVAL_META[state]}</Badge>
}

export function StatusBadge({ status }: { status: InspectionStatus }) {
  const tone: Tone =
    status === 'completed' ? 'clear' : status === 'failed' ? 'risk' : status === 'completed_partial' ? 'review' : 'brand'
  return <Badge tone={tone}>{STATUS_META[status]}</Badge>
}

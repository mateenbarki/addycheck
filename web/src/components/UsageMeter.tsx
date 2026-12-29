import type { Usage } from '../lib/types'
import { formatDate, usageState } from '../lib/format'
import { IconAlert, IconLock } from './ui/icons'
import { Link } from 'react-router-dom'

export function UsageMeter({
  usage,
  compact = false,
  canManageBilling = false,
}: {
  usage: Usage
  compact?: boolean
  canManageBilling?: boolean
}) {
  const state = usageState(usage.percent)
  const barTone =
    state === 'blocked' ? 'bg-risk' : state === 'warn' ? 'bg-review' : 'bg-brand'
  const remaining = Math.max(usage.limit - usage.used, 0)

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] font-medium text-ink">Monthly usage</p>
        <p className="text-[13px] tabular-nums text-muted">
          {usage.used} / {usage.limit} checks
        </p>
      </div>
      <div
        className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={usage.limit}
        aria-valuenow={usage.used}
        aria-label={`${usage.used} of ${usage.limit} checks used this period`}
      >
        <div
          className={`h-full rounded-full ${barTone}`}
          style={{ width: `${Math.min(usage.percent, 100)}%` }}
        />
      </div>
      <p className="mt-1.5 text-xs text-muted">
        {remaining} left · resets {formatDate(usage.resetsAt)} · {usage.planName} plan
      </p>

      {!compact && state === 'warn' && (
        <div className="mt-3 flex items-start gap-2 rounded border border-review/25 bg-review-soft px-3 py-2 text-[13px] text-ink">
          <span className="mt-0.5 text-review">
            <IconAlert size={15} />
          </span>
          <div>
            <p className="font-medium">You have used {usage.percent}% of this period's checks.</p>
            <p className="text-muted">At 100% new inspections are blocked until the period resets.</p>
          </div>
        </div>
      )}

      {!compact && state === 'blocked' && (
        <div className="mt-3 flex items-start gap-2 rounded border border-risk/25 bg-risk-soft px-3 py-2 text-[13px] text-ink">
          <span className="mt-0.5 text-risk">
            <IconLock size={15} />
          </span>
          <div className="space-y-1">
            <p className="font-medium">No checks left in this billing period.</p>
            <p className="text-muted">
              New inspections are blocked until {formatDate(usage.resetsAt)}.
            </p>
            {canManageBilling && (
              <Link
                to="/settings#billing"
                className="inline-block font-medium text-brand underline underline-offset-2"
              >
                Manage billing
              </Link>
            )}
          </div>
        </div>
      )}

      {compact && state === 'blocked' && (
        <p className="mt-1.5 text-xs font-medium text-risk">Blocked until the period resets</p>
      )}
      {compact && state === 'warn' && (
        <p className="mt-1.5 text-xs font-medium text-review">Approaching the limit</p>
      )}
    </div>
  )
}

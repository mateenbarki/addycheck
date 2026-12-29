import type { ReactNode } from 'react'
import { ApiError } from '../../lib/api'
import { Button, Spinner } from './Button'
import { IconAlert, IconLock, IconRefresh } from './icons'

export function LoadingBlock({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 px-1 py-10 text-sm text-muted">
      <Spinner />
      {label}…
    </div>
  )
}

export function Alert({
  tone = 'info',
  title,
  children,
  actions,
}: {
  tone?: 'info' | 'warning' | 'error' | 'success'
  title?: string
  children?: ReactNode
  actions?: ReactNode
}) {
  const styles = {
    info: 'border-brand/20 bg-brand-soft text-ink',
    warning: 'border-review/25 bg-review-soft text-ink',
    error: 'border-risk/25 bg-risk-soft text-ink',
    success: 'border-clear/25 bg-clear-soft text-ink',
  }[tone]
  const iconTone = { info: 'text-brand', warning: 'text-review', error: 'text-risk', success: 'text-clear' }[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded border px-3 py-2.5 ${styles}`}>
      <div className="flex items-start gap-2.5">
        <span className={`mt-0.5 shrink-0 ${iconTone}`}>
          <IconAlert size={15} />
        </span>
        <div className="min-w-0 flex-1 text-[13px]">
          {title && <p className="font-semibold text-ink">{title}</p>}
          {children && <div className="text-ink/90">{children}</div>}
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function PermissionDenied({ message }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-line bg-surface px-6 py-16 text-center">
      <span className="mb-3 text-muted">
        <IconLock size={22} />
      </span>
      <p className="text-[15px] font-semibold text-ink">You do not have access to this area</p>
      <p className="mt-1 max-w-md text-sm text-muted">
        {message ?? 'Your role in this brokerage does not include this permission. Ask the owner if you need it.'}
      </p>
    </div>
  )
}

export function SetupRequired({ detail }: { detail?: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface p-6 sm:p-8">
      <h1 className="text-title text-ink">Setup required</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        This deployment is not connected to the Addycheck API yet, so no inspections can be run and
        no results are shown. Nothing is simulated in its place.
      </p>
      <div className="mt-4 rounded border border-line bg-canvas p-4 text-[13px] text-ink">
        <p className="font-medium">Set these build-time variables and redeploy:</p>
        <ul className="mt-2 space-y-1 font-mono text-xs text-muted">
          <li>VITE_CLERK_PUBLISHABLE_KEY</li>
          <li>VITE_API_BASE_URL</li>
        </ul>
      </div>
      {detail && <div className="mt-4">{detail}</div>}
    </div>
  )
}

export function ErrorState({
  error,
  onRetry,
  title,
}: {
  error: ApiError | null
  onRetry?: () => void
  title?: string
}) {
  if (error?.code === 'setup_required') return <SetupRequired />
  if (error?.code === 'forbidden') return <PermissionDenied message={error.message} />
  const heading =
    title ??
    (error?.code === 'not_found'
      ? 'Not found'
      : error?.code === 'network_error'
        ? 'The API could not be reached'
        : error?.code === 'rate_limited'
          ? 'Too many requests'
          : 'This could not be loaded')
  return (
    <div role="alert" className="rounded-card border border-line bg-surface p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-risk">
          <IconAlert size={18} />
        </span>
        <div>
          <p className="text-[15px] font-semibold text-ink">{heading}</p>
          <p className="mt-1 max-w-xl text-sm text-muted">
            {error?.message ?? 'Something went wrong. Try again.'}
          </p>
          {onRetry && (
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={onRetry}
              icon={<IconRefresh size={14} />}
            >
              Try again
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

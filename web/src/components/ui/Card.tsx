import type { ReactNode } from 'react'

export function Card({
  children,
  className = '',
  id,
  as: Tag = 'section',
}: {
  children: ReactNode
  className?: string
  id?: string
  as?: 'section' | 'div' | 'article' | 'li'
}) {
  return (
    <Tag id={id} className={`rounded-card border border-line bg-surface shadow-card ${className}`}>
      {children}
    </Tag>
  )
}

export function CardHeader({
  title,
  description,
  actions,
  id,
}: {
  title: string
  description?: string
  actions?: ReactNode
  id?: string
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
      <div>
        <h2 id={id} className="text-[15px] font-semibold text-ink">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  meta,
}: {
  title: string
  description?: string
  actions?: ReactNode
  meta?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-title text-ink">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Stat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: 'default' | 'risk' | 'review' | 'clear'
}) {
  const valueTone =
    tone === 'risk'
      ? 'text-risk'
      : tone === 'review'
        ? 'text-review'
        : tone === 'clear'
          ? 'text-clear'
          : 'text-ink'
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-[13px] font-medium text-muted">{label}</p>
      <p className={`mt-1 text-[28px] font-semibold leading-8 tabular-nums ${valueTone}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function DefinitionRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 border-b border-line py-2 last:border-b-0 sm:grid-cols-[180px_1fr] sm:gap-4">
      <dt className="text-[13px] text-muted">{term}</dt>
      <dd className="text-[13px] text-ink">{children}</dd>
    </div>
  )
}

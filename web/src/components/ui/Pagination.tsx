import { IconChevronLeft, IconChevronRight } from './icons'

export function Pagination({
  page,
  totalPages,
  total,
  onChange,
}: {
  page: number
  totalPages: number
  total: number
  onChange: (page: number) => void
}) {
  if (total === 0) return null
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3"
    >
      <p className="text-[13px] text-muted">
        Page {page} of {Math.max(totalPages, 1)} · {total} inspection{total === 1 ? '' : 's'}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          className="inline-flex h-8 items-center gap-1 rounded border border-line px-2.5 text-[13px] text-ink hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:text-muted/60 disabled:hover:border-line"
        >
          <IconChevronLeft size={14} />
          Previous
        </button>
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page >= totalPages}
          className="inline-flex h-8 items-center gap-1 rounded border border-line px-2.5 text-[13px] text-ink hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:text-muted/60 disabled:hover:border-line"
        >
          Next
          <IconChevronRight size={14} />
        </button>
      </div>
    </nav>
  )
}

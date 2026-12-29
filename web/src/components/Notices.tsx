import { DISCLAIMER } from '../lib/format'
import { IconAlert, IconLock } from './ui/icons'
import { DEMO_MODE } from '../lib/api'

export function Disclaimer({ className = '' }: { className?: string }) {
  return (
    <p
      className={`flex items-start gap-2 rounded border border-line bg-canvas px-3 py-2.5 text-[12px] leading-relaxed text-muted ${className}`}
    >
      <span className="mt-0.5 shrink-0 text-muted">
        <IconLock size={13} />
      </span>
      <span>{DISCLAIMER}</span>
    </p>
  )
}

export function SampleBanner() {
  if (!DEMO_MODE) return null
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-review/25 bg-review-soft px-4 py-2 text-[12px] font-medium text-review"
    >
      <IconAlert size={14} />
      Sample data — demonstration only. No advertisement has been inspected by the Addycheck API.
    </div>
  )
}

import type { Finding } from '../../lib/types'
import { SeverityBadge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { IconExternal } from '../../components/ui/icons'
import type { EvidenceFocus } from './AdViewer'

function evidenceLabel(finding: Finding): string {
  const { page, timestampSeconds } = finding.evidence
  if (timestampSeconds !== null) {
    const minutes = Math.floor(timestampSeconds / 60)
    const seconds = Math.round(timestampSeconds % 60)
    return `Show at ${minutes}:${String(seconds).padStart(2, '0')}`
  }
  if (page !== null) return `Show page ${page}`
  return 'Show evidence'
}

export function FindingCard({
  finding,
  onFocusEvidence,
}: {
  finding: Finding
  onFocusEvidence: (focus: EvidenceFocus) => void
}) {
  const focus: EvidenceFocus = {
    page: finding.evidence.page,
    timestampSeconds: finding.evidence.timestampSeconds,
    cropUrl: finding.evidence.cropUrl,
    label: finding.rule.title,
  }
  const hasPosition =
    finding.evidence.page !== null ||
    finding.evidence.timestampSeconds !== null ||
    finding.evidence.cropUrl !== null

  return (
    <article className="rounded border border-line p-3.5" aria-labelledby={`finding-${finding.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <span className="text-[12px] text-muted">
          Confidence {Math.round(finding.confidence * 100)}%
        </span>
        {finding.needsExternalVerification && (
          <span className="text-[12px] font-medium text-review">Needs external verification</span>
        )}
      </div>

      <h3 id={`finding-${finding.id}`} className="mt-2 text-[14px] font-semibold leading-5 text-ink">
        {finding.rule.title}
      </h3>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
        <span>{finding.rule.authority}</span>
        <span aria-hidden="true">·</span>
        <span>Rule {finding.rule.code} v{finding.rule.version}</span>
        {finding.rule.sourceUrl && (
          <>
            <span aria-hidden="true">·</span>
            <a
              href={finding.rule.sourceUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
            >
              Official source
              <IconExternal size={12} />
            </a>
          </>
        )}
      </p>

      <p className="mt-2.5 text-[13px] leading-relaxed text-ink">{finding.explanation}</p>

      <div className="mt-3 rounded border border-line bg-canvas px-3 py-2.5">
        <p className="text-[12px] font-medium text-ink">Suggested correction</p>
        <p className="mt-1 text-[13px] leading-relaxed text-ink">{finding.correction}</p>
      </div>

      {finding.evidence.text && (
        <div className="mt-3">
          <p className="text-[12px] font-medium text-muted">Evidence</p>
          <blockquote className="mt-1 border-l-2 border-line pl-2.5 text-[13px] leading-relaxed text-ink">
            {finding.evidence.text}
          </blockquote>
        </div>
      )}

      {hasPosition && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => onFocusEvidence(focus)}
        >
          {evidenceLabel(finding)}
        </Button>
      )}
    </article>
  )
}

import { useState } from 'react'
import type { InspectionDetail } from '../../lib/types'
import { ApiError, errorMessage } from '../../lib/api'
import { api } from '../../lib/client'
import {
  APPROVAL_META,
  auditActionLabel,
  formatDateTime,
  formatPrice,
  formatSize,
  resultLabel,
} from '../../lib/format'
import { Card, CardHeader, DefinitionRow } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Alert } from '../../components/ui/States'
import { ApprovalBadge, ResultBadge, StatusBadge } from '../../components/ui/Badge'
import { Disclaimer } from '../../components/Notices'
import {
  IconAlert,
  IconCheck,
  IconCheckCircle,
  IconDownload,
  IconMinus,
  IconRefresh,
} from '../../components/ui/icons'
import { AdViewer, type EvidenceFocus } from './AdViewer'
import { FindingCard } from './FindingCard'
import { DecisionDialog } from './DecisionDialog'

export function ReportView({
  detail,
  onRefresh,
}: {
  detail: InspectionDetail
  onRefresh: () => void
}) {
  const [focus, setFocus] = useState<EvidenceFocus | null>(null)
  const [busy, setBusy] = useState<'pdf' | 'retry' | 'submit' | 'approve' | 'reject' | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)

  const result = detail.result
  const needsComment = result === 'high_risk' || result === 'needs_review'

  async function downloadPdf() {
    setBusy('pdf')
    setError(null)
    try {
      const { url } = await api.reportPdf(detail.id)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (cause) {
      setError(cause instanceof ApiError ? cause : new ApiError('unknown', 'The PDF could not be created.'))
    } finally {
      setBusy(null)
    }
  }

  async function retry() {
    setBusy('retry')
    setError(null)
    try {
      await api.retryInspection(detail.id)
      onRefresh()
    } catch (cause) {
      setError(cause instanceof ApiError ? cause : new ApiError('unknown', 'The retry did not start.'))
    } finally {
      setBusy(null)
    }
  }

  async function submit() {
    setBusy('submit')
    setError(null)
    try {
      await api.submitInspection(detail.id)
      onRefresh()
    } catch (cause) {
      setError(cause instanceof ApiError ? cause : new ApiError('unknown', 'This could not be submitted.'))
    } finally {
      setBusy(null)
    }
  }

  async function decide(mode: 'approve' | 'reject', comment: string) {
    setBusy(mode)
    setDialogError(null)
    try {
      if (mode === 'approve') await api.approveInspection(detail.id, comment || null)
      else await api.rejectInspection(detail.id, comment)
      setDialog(null)
      onRefresh()
    } catch (cause) {
      setDialogError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  const resultTone =
    result === 'high_risk' ? 'risk' : result === 'needs_review' ? 'review' : result === 'no_issues' ? 'clear' : 'muted'
  const resultStyles = {
    risk: 'border-risk/25 bg-risk-soft',
    review: 'border-review/25 bg-review-soft',
    clear: 'border-clear/25 bg-clear-soft',
    muted: 'border-line bg-canvas',
  }[resultTone]

  return (
    <>
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error.message}</Alert>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="lg:sticky lg:top-6 lg:self-start">
          <Card>
            <CardHeader title="Advertisement" />
            <div className="p-4">
              <AdViewer file={detail.file} focus={focus} />
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <div className={`border-b px-4 py-4 sm:px-5 ${resultStyles}`}>
              <div className="flex flex-wrap items-center gap-2">
                <ResultBadge result={result} />
                <StatusBadge status={detail.status} />
                <ApprovalBadge state={detail.approval.state} />
              </div>
              <p className="mt-2 text-[15px] font-semibold text-ink">{resultLabel(result)}</p>
              <p className="mt-0.5 text-[13px] text-muted">
                {result === 'high_risk'
                  ? 'A high-severity finding was found. Do not publish until it is corrected.'
                  : result === 'needs_review'
                    ? 'A person should look at the evidence before publishing.'
                    : result === 'no_issues'
                      ? 'No findings on the active rules. This is not a certification.'
                      : detail.status === 'failed'
                        ? 'The inspection did not complete. No result was produced.'
                        : 'No result is available yet.'}
              </p>
              {detail.completedAt && (
                <p className="mt-1 text-[12px] text-muted">Completed {formatDateTime(detail.completedAt)}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 sm:px-5">
              <Button
                variant="secondary"
                size="sm"
                onClick={downloadPdf}
                loading={busy === 'pdf'}
                icon={<IconDownload size={14} />}
                disabled={detail.status === 'queued' || detail.status === 'processing'}
              >
                Download PDF
              </Button>
              {detail.actions.canRetry && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={retry}
                  loading={busy === 'retry'}
                  icon={<IconRefresh size={14} />}
                >
                  Retry
                </Button>
              )}
              {detail.actions.canSubmit && (
                <Button size="sm" variant="secondary" onClick={submit} loading={busy === 'submit'}>
                  Submit for approval
                </Button>
              )}
              {detail.actions.canApprove && (
                <Button
                  size="sm"
                  onClick={() => {
                    setDialogError(null)
                    setDialog('approve')
                  }}
                >
                  Approve
                </Button>
              )}
              {detail.actions.canReject && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setDialogError(null)
                    setDialog('reject')
                  }}
                >
                  Reject
                </Button>
              )}
            </div>

            {detail.error && (
              <div className="px-4 py-3 sm:px-5">
                <Alert tone="error" title="This inspection did not complete">
                  {detail.error.message}
                  {detail.status === 'failed' && (
                    <p className="mt-1 text-muted">
                      A failed inspection releases its check. Retrying starts a new attempt.
                    </p>
                  )}
                </Alert>
              </div>
            )}

            {detail.approval.state !== 'not_submitted' && (
              <div className="px-4 py-3 sm:px-5">
                <p className="text-[12px] font-medium text-muted">{APPROVAL_META[detail.approval.state]}</p>
                {detail.approval.decidedBy && (
                  <p className="mt-0.5 text-[13px] text-ink">
                    {detail.approval.decidedBy} · {formatDateTime(detail.approval.decidedAt)}
                  </p>
                )}
                {detail.approval.comment && (
                  <p className="mt-1 text-[13px] text-muted">“{detail.approval.comment}”</p>
                )}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title={`Findings (${detail.findings.length})`}
              description="Each finding is tied to an active rule version and to evidence in the advertisement."
            />
            <div className="space-y-3 p-4">
              {detail.findings.length === 0 ? (
                <div className="flex items-start gap-2.5 rounded border border-line bg-canvas px-3 py-3">
                  <span className="mt-0.5 text-clear">
                    {detail.status === 'failed' ? <IconMinus size={16} /> : <IconCheckCircle size={16} />}
                  </span>
                  <p className="text-[13px] text-ink">
                    {detail.status === 'failed'
                      ? 'No findings because the inspection did not complete.'
                      : 'No findings on the active rules. Checks that need external verification are listed below as not completed.'}
                  </p>
                </div>
              ) : (
                detail.findings.map((finding) => (
                  <FindingCard key={finding.id} finding={finding} onFocusEvidence={setFocus} />
                ))
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Checks that passed" />
            <ul className="divide-y divide-line">
              {detail.checks.passed.length === 0 && (
                <li className="px-4 py-3 text-[13px] text-muted">No checks completed.</li>
              )}
              {detail.checks.passed.map((check) => (
                <li key={check.key} className="flex items-start gap-2.5 px-4 py-2.5">
                  <span className="mt-0.5 shrink-0 text-clear">
                    <IconCheck size={14} />
                  </span>
                  <div>
                    <p className="text-[13px] text-ink">{check.label}</p>
                    {check.detail && <p className="text-[12px] text-muted">{check.detail}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="Checks not completed"
              description="Reasons are recorded so a missing check is never mistaken for a pass."
            />
            <ul className="divide-y divide-line">
              {detail.checks.notCompleted.length === 0 && (
                <li className="px-4 py-3 text-[13px] text-muted">Every required check ran.</li>
              )}
              {detail.checks.notCompleted.map((check) => (
                <li key={check.key} className="flex items-start gap-2.5 px-4 py-2.5">
                  <span className={`mt-0.5 shrink-0 ${check.status === 'failed' ? 'text-risk' : 'text-review'}`}>
                    <IconAlert size={14} />
                  </span>
                  <div>
                    <p className="text-[13px] text-ink">
                      {check.label}
                      {check.status === 'failed' && (
                        <span className="ml-1.5 text-[12px] font-medium text-risk">Mismatch</span>
                      )}
                    </p>
                    {check.detail && <p className="text-[12px] text-ink/80">{check.detail}</p>}
                    {check.reason && <p className="text-[12px] text-muted">{check.reason}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="Details you provided"
              description="Used to spot mismatches. Not official verification."
            />
            <dl className="px-4 py-2">
              <DefinitionRow term="Price">
                {formatPrice(detail.reference.price, detail.reference.currency)}
                {detail.reference.period ? ` · ${detail.reference.period}` : ''}
              </DefinitionRow>
              <DefinitionRow term="Property">
                {[detail.reference.propertyType, detail.reference.community]
                  .filter(Boolean)
                  .join(' · ') || '—'}
              </DefinitionRow>
              <DefinitionRow term="Bedrooms">
                {detail.reference.bedrooms ?? '—'}
              </DefinitionRow>
              <DefinitionRow term="Size">
                {formatSize(detail.reference.size, detail.reference.sizeUnit)}
              </DefinitionRow>
              <DefinitionRow term="Permit number">
                {detail.reference.permitNumber ?? '—'}
              </DefinitionRow>
              <DefinitionRow term="ORN / BRN">
                {[detail.reference.orn, detail.reference.brn].filter(Boolean).join(' / ') || '—'}
              </DefinitionRow>
              <DefinitionRow term="Off-plan">
                {detail.reference.offPlan === null ? '—' : detail.reference.offPlan ? 'Off-plan' : 'Ready'}
              </DefinitionRow>
              <DefinitionRow term="Intended channel">
                {detail.reference.channel ?? '—'}
              </DefinitionRow>
            </dl>
          </Card>

          <Card>
            <CardHeader title="Audit timeline" description="Append-only record of decisions." />
            <ol className="px-4 py-3">
              {detail.audit.length === 0 && (
                <li className="text-[13px] text-muted">No events recorded yet.</li>
              )}
              {detail.audit.map((event) => (
                <li key={event.id} className="relative border-l border-line pb-3 pl-4 last:pb-0">
                  <span
                    className="absolute -left-[3.5px] top-1.5 h-1.5 w-1.5 rounded-full bg-brand"
                    aria-hidden="true"
                  />
                  <p className="text-[13px] text-ink">{auditActionLabel(event.action)}</p>
                  <p className="text-[12px] text-muted">
                    {event.actorName} · {formatDateTime(event.at)}
                  </p>
                  {event.comment && <p className="mt-0.5 text-[12px] text-ink/80">“{event.comment}”</p>}
                </li>
              ))}
            </ol>
          </Card>

          <Disclaimer />
        </div>
      </div>

      <DecisionDialog
        open={dialog !== null}
        mode={dialog ?? 'approve'}
        requireComment={dialog === 'reject' ? true : needsComment}
        onClose={() => setDialog(null)}
        onSubmit={(comment) => void decide(dialog ?? 'approve', comment)}
        busy={busy === dialog}
        error={dialogError}
      />

    </>
  )
}

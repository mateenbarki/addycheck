import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '../lib/api'
import { api } from '../lib/client'
import type { InspectionDetail } from '../lib/types'
import { formatDateTime } from '../lib/format'
import { PageHeader } from '../components/ui/Card'
import { ErrorState, LoadingBlock, PermissionDenied } from '../components/ui/States'
import { ApprovalBadge, ResultBadge, StatusBadge } from '../components/ui/Badge'
import { IconChevronLeft } from '../components/ui/icons'
import { ProcessingView } from './inspection/ProcessingView'
import { ReportView } from './inspection/ReportView'
import { useMe } from '../app/MeProvider'
import { can } from '../lib/constants'

const POLL_MS = 3000

export default function InspectionPage() {
  const { id } = useParams<{ id: string }>()
  const { role } = useMe()
  const [detail, setDetail] = useState<InspectionDetail | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)
  const hasDetail = useRef(false)

  const refresh = useCallback(() => setNonce((value) => value + 1), [])

  useEffect(() => {
    if (!id) return
    let cancelled = false
    if (!hasDetail.current) setLoading(true)
    api
      .getInspection(id)
      .then((result) => {
        if (cancelled) return
        hasDetail.current = true
        setDetail(result)
        setError(null)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(cause instanceof ApiError ? cause : new ApiError('unknown', 'This inspection could not be loaded.'))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, nonce])

  const inProgress = detail?.status === 'queued' || detail?.status === 'processing'

  useEffect(() => {
    if (!inProgress) return
    const timer = window.setInterval(refresh, POLL_MS)
    return () => window.clearInterval(timer)
  }, [inProgress, refresh])

  if (!can(role, 'inspections.view')) return <PermissionDenied />

  if (loading && !detail) return <LoadingBlock label="Loading the inspection" />
  if (error && !detail) return <ErrorState error={error} onRetry={refresh} />
  if (!detail) return null

  return (
    <>
      <div className="mb-3">
        <Link
          to="/inspections"
          className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-brand"
        >
          <IconChevronLeft size={14} />
          Inspection History
        </Link>
      </div>

      <PageHeader
        title={detail.file?.name ?? 'Inspection'}
        description={`Started ${formatDateTime(detail.createdAt)}`}
        meta={
          <>
            {detail.result && <ResultBadge result={detail.result} />}
            <StatusBadge status={detail.status} />
            <ApprovalBadge state={detail.approval.state} />
          </>
        }
      />

      {error && detail && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={refresh} title="The latest update could not be loaded" />
        </div>
      )}

      {inProgress ? (
        <ProcessingView detail={detail} />
      ) : (
        <ReportView detail={detail} onRefresh={refresh} />
      )}
    </>
  )
}

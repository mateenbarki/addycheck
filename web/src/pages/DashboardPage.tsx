import { Link, Navigate } from 'react-router-dom'
import { api } from '../lib/client'
import { useAsync } from '../lib/useAsync'
import { useMe } from '../app/MeProvider'
import { can } from '../lib/constants'
import { auditActionLabel, formatRelative, usageState } from '../lib/format'
import type { Dashboard } from '../lib/types'
import { PageHeader, Stat, Card, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { ErrorState, LoadingBlock, EmptyState, Alert, PermissionDenied } from '../components/ui/States'
import { UsageMeter } from '../components/UsageMeter'
import { ResultBadge } from '../components/ui/Badge'
import { IconArrowRight, IconPlus } from '../components/ui/icons'

export default function DashboardPage() {
  const { me, role } = useMe()
  const { data, loading, error, reload } = useAsync<Dashboard>(() => api.dashboard(), [])
  const mayCreate = can(role, 'inspections.create')
  const blocked = data ? usageState(data.usage.percent) === 'blocked' : false

  if (role === 'platform_admin') return <Navigate to="/rules" replace />
  if (!can(role, 'dashboard.view')) return <PermissionDenied />

  const newInspectionButton = mayCreate ? (
    blocked ? (
      <div className="text-right">
        <Button disabled>New Inspection</Button>
        <p className="mt-1 text-[12px] font-medium text-risk">No checks left this period</p>
      </div>
    ) : (
      <Link to="/inspections/new">
        <Button icon={<IconPlus size={16} />}>New Inspection</Button>
      </Link>
    )
  ) : null

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={me?.brokerage ? `${me.brokerage.name} · pre-publication checks` : undefined}
        actions={newInspectionButton}
      />

      {loading && <LoadingBlock label="Loading your dashboard" />}
      {error && <ErrorState error={error} onRetry={reload} />}

      {data && (
        <div className="space-y-6">
          {blocked && (
            <Alert
              tone="error"
              title="No checks left in this billing period"
              actions={
                can(role, 'billing.manage') ? (
                  <Link to="/settings#billing">
                    <Button variant="secondary" size="sm">
                      Billing
                    </Button>
                  </Link>
                ) : undefined
              }
            >
              New inspections are blocked until the period resets on{' '}
              {new Date(data.usage.resetsAt).toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}
              . Existing reports stay available.
            </Alert>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Inspections" value={data.counts.inspections} hint="All time in this workspace" />
            <Stat
              label="Issues detected"
              value={data.counts.issuesDetected}
              tone="risk"
              hint="High Risk or Needs Review"
            />
            <Stat
              label="Needing review"
              value={data.counts.needsReview}
              tone="review"
              hint="Awaiting a manager decision"
            />
            <Stat
              label="No issues detected"
              value={data.counts.noIssues}
              tone="clear"
              hint="No findings on active rules"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
            <Card>
              <CardHeader
                title="Recent activity"
                actions={
                  <Link
                    to="/inspections"
                    className="inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline"
                  >
                    Inspection history
                    <IconArrowRight size={14} />
                  </Link>
                }
              />
              {data.recent.length === 0 ? (
                <EmptyState
                  title="No activity yet"
                  description="Run your first inspection to see approvals and results here."
                  action={
                    mayCreate && !blocked ? (
                      <Link to="/inspections/new">
                        <Button size="sm">New Inspection</Button>
                      </Link>
                    ) : undefined
                  }
                />
              ) : (
                <ul className="divide-y divide-line">
                  {data.recent.map((item) => (
                    <li key={item.id}>
                      <Link
                        to={`/inspections/${item.inspectionId}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:px-5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-ink">{item.fileName}</p>
                          <p className="mt-0.5 truncate text-[12px] text-muted">
                            {item.actorName} · {item.message || auditActionLabel(item.action)}
                          </p>
                        </div>
                        <span className="text-[12px] text-muted">{formatRelative(item.at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="space-y-4">
              <Card className="p-4">
                <UsageMeter usage={data.usage} canManageBilling={can(role, 'billing.manage')} />
              </Card>
              <Card className="p-4">
                <h2 className="text-[13px] font-medium text-ink">How results are labelled</h2>
                <ul className="mt-3 space-y-2.5">
                  <li className="flex items-start gap-2">
                    <ResultBadge result="high_risk" size="sm" />
                    <span className="text-[12px] text-muted">
                      A high-severity finding was found. Do not publish until it is fixed.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ResultBadge result="needs_review" size="sm" />
                    <span className="text-[12px] text-muted">
                      A person should look before publishing.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ResultBadge result="no_issues" size="sm" />
                    <span className="text-[12px] text-muted">
                      No findings on the active rules. Not a certification.
                    </span>
                  </li>
                </ul>
              </Card>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

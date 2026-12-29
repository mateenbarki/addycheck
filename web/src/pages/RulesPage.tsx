import { useState } from 'react'
import { ApiError, errorMessage } from '../lib/api'
import { api } from '../lib/client'
import { useAsync } from '../lib/useAsync'
import { useMe } from '../app/MeProvider'
import { can } from '../lib/constants'
import { formatDate, formatDateTime, SEVERITY_META } from '../lib/format'
import type { AdminUsage, Rule, RuleInput, RuleStatus } from '../lib/types'
import { PageHeader, Card, CardHeader, Stat } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { Alert, EmptyState, ErrorState, LoadingBlock, PermissionDenied } from '../components/ui/States'
import { IconExternal, IconPlus } from '../components/ui/icons'
import { RuleDialog } from './rules/RuleDialog'

const STATUS_TONE = { active: 'clear', draft: 'review', retired: 'neutral' } as const

export default function RulesPage() {
  const { role } = useMe()
  const rules = useAsync<Rule[]>(() => api.rules(), [])
  const usage = useAsync<AdminUsage>(() => api.adminUsage(), [], can(role, 'admin.usage'))
  const [tab, setTab] = useState<'rules' | 'usage'>('rules')
  const [statusFilter, setStatusFilter] = useState<RuleStatus | 'all'>('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Rule | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (!can(role, 'rules.view')) return <PermissionDenied />
  const mayManage = can(role, 'rules.manage')

  async function save(input: RuleInput) {
    setBusy('save')
    setDialogError(null)
    try {
      if (editing) await api.updateRule(editing.id, input)
      else await api.createRule(input)
      setDialogOpen(false)
      setEditing(null)
      rules.reload()
      setNotice(editing ? 'A new draft version was created.' : 'Draft rule created.')
    } catch (cause) {
      setDialogError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function act(rule: Rule, action: 'activate' | 'retire') {
    setBusy(`${action}-${rule.id}`)
    setActionError(null)
    setNotice(null)
    try {
      if (action === 'activate') await api.activateRule(rule.id)
      else await api.retireRule(rule.id)
      rules.reload()
      setNotice(action === 'activate' ? `${rule.code} is now active.` : `${rule.code} was retired.`)
    } catch (cause) {
      setActionError(
        cause instanceof ApiError ? cause.message : 'That change could not be saved.',
      )
    } finally {
      setBusy(null)
    }
  }

  const list = (rules.data ?? []).filter(
    (rule) => statusFilter === 'all' || rule.status === statusFilter,
  )

  return (
    <>
      <PageHeader
        title="Regulatory Rules"
        description="Rule versions used to evaluate advertisements. Only active versions produce findings."
        actions={
          mayManage ? (
            <Button
              icon={<IconPlus size={16} />}
              onClick={() => {
                setEditing(null)
                setDialogError(null)
                setDialogOpen(true)
              }}
            >
              New rule
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 flex gap-1 border-b border-line" role="tablist" aria-label="Rules sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'rules'}
          onClick={() => setTab('rules')}
          className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-medium ${
            tab === 'rules' ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          Rules
        </button>
        {can(role, 'admin.usage') && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'usage'}
            onClick={() => setTab('usage')}
            className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-medium ${
              tab === 'usage' ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            AI usage
          </button>
        )}
      </div>

      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}
      {actionError && (
        <div className="mb-4">
          <Alert tone="error">{actionError}</Alert>
        </div>
      )}

      {tab === 'rules' && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            {(['all', 'active', 'draft', 'retired'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFilter(value)}
                aria-pressed={statusFilter === value}
                className={`rounded border px-2.5 py-1 text-[12px] font-medium capitalize ${
                  statusFilter === value
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                {value}
              </button>
            ))}
          </div>

          {rules.loading && !rules.data && <LoadingBlock label="Loading rules" />}
          {rules.error && <ErrorState error={rules.error} onRetry={rules.reload} />}

          {rules.data && (
            <Card>
              {list.length === 0 ? (
                <EmptyState title="No rules in this state" description="Change the filter to see other versions." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px]">
                    <thead className="border-b border-line bg-canvas">
                      <tr>
                        <th scope="col" className="table-head">
                          Code
                        </th>
                        <th scope="col" className="table-head">
                          Rule
                        </th>
                        <th scope="col" className="table-head">
                          Severity
                        </th>
                        <th scope="col" className="table-head">
                          Version
                        </th>
                        <th scope="col" className="table-head">
                          Status
                        </th>
                        <th scope="col" className="table-head">
                          Reviewed
                        </th>
                        <th scope="col" className="table-head">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {list.map((rule) => {
                        const activatable = Boolean(rule.sourceUrl && rule.reviewer && rule.lastReviewed)
                        return (
                          <tr key={rule.id}>
                            <td className="table-cell font-mono text-[12px]">{rule.code}</td>
                            <td className="table-cell">
                              <p className="font-medium text-ink">{rule.title}</p>
                              <p className="text-[12px] text-muted">
                                {rule.authority}
                                {rule.needsExternalVerification && ' · needs external verification'}
                              </p>
                              {rule.sourceUrl ? (
                                <a
                                  href={rule.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer noopener"
                                  className="mt-0.5 inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline"
                                >
                                  Source
                                  <IconExternal size={11} />
                                </a>
                              ) : (
                                <p className="mt-0.5 text-[12px] font-medium text-review">No source — cannot be activated</p>
                              )}
                            </td>
                            <td className="table-cell">
                              <Badge tone={SEVERITY_META[rule.severity].tone === 'risk' ? 'risk' : 'review'}>
                                {SEVERITY_META[rule.severity].label}
                              </Badge>
                            </td>
                            <td className="table-cell tabular-nums text-muted">v{rule.version}</td>
                            <td className="table-cell">
                              <Badge tone={STATUS_TONE[rule.status]}>{rule.status}</Badge>
                            </td>
                            <td className="table-cell text-muted">
                              {rule.lastReviewed ? formatDate(rule.lastReviewed) : '—'}
                              {rule.reviewer && <span className="block text-[12px]">{rule.reviewer}</span>}
                            </td>
                            <td className="table-cell">
                              {mayManage && (
                                <div className="flex flex-wrap justify-end gap-1">
                                  <Button
                                    variant="quiet"
                                    size="sm"
                                    onClick={() => {
                                      setEditing(rule)
                                      setDialogError(null)
                                      setDialogOpen(true)
                                    }}
                                  >
                                    Edit
                                  </Button>
                                  {rule.status !== 'active' && (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      disabled={!activatable}
                                      title={
                                        activatable
                                          ? undefined
                                          : 'Add a source URL, a reviewer and a review date first.'
                                      }
                                      loading={busy === `activate-${rule.id}`}
                                      onClick={() => void act(rule, 'activate')}
                                    >
                                      Activate
                                    </Button>
                                  )}
                                  {rule.status === 'active' && (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      loading={busy === `retire-${rule.id}`}
                                      onClick={() => void act(rule, 'retire')}
                                    >
                                      Retire
                                    </Button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted">
                Editing a rule creates a new draft version. Activation requires a source URL, a
                reviewer and a review date.
              </p>
            </Card>
          )}
        </>
      )}

      {tab === 'usage' && (
        <div className="space-y-4">
          {usage.loading && !usage.data && <LoadingBlock label="Loading AI usage" />}
          {usage.error && <ErrorState error={usage.error} onRetry={usage.reload} />}
          {usage.data && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Inspections" value={usage.data.inspections} hint="This period" />
                <Stat label="Estimated AI cost" value={`$${usage.data.aiCostUsd.toFixed(2)}`} />
                <Stat label="Input tokens" value={usage.data.tokensIn.toLocaleString('en-US')} />
                <Stat label="Output tokens" value={usage.data.tokensOut.toLocaleString('en-US')} />
              </div>
              <Card>
                <CardHeader
                  title="By model"
                  description={`${formatDate(usage.data.periodStart)} to ${formatDate(usage.data.periodEnd)}`}
                />
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px]">
                    <thead className="border-b border-line bg-canvas">
                      <tr>
                        <th scope="col" className="table-head">
                          Model
                        </th>
                        <th scope="col" className="table-head">
                          Calls
                        </th>
                        <th scope="col" className="table-head">
                          Tokens
                        </th>
                        <th scope="col" className="table-head">
                          Estimated cost
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {usage.data.byModel.map((model) => (
                        <tr key={model.model}>
                          <td className="table-cell font-mono text-[12px]">{model.model}</td>
                          <td className="table-cell tabular-nums">{model.calls}</td>
                          <td className="table-cell tabular-nums">{model.tokens.toLocaleString('en-US')}</td>
                          <td className="table-cell tabular-nums">${model.costUsd.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted">
                  Costs are estimated from recorded model, token counts and list prices. They are not
                  invoices.
                </p>
              </Card>
            </>
          )}
        </div>
      )}

      <p className="mt-4 text-[12px] text-muted">
        Last updated{' '}
        {rules.data && rules.data.length > 0
          ? formatDateTime(
              rules.data.reduce((latest, rule) => (rule.updatedAt > latest ? rule.updatedAt : latest), rules.data[0].updatedAt),
            )
          : '—'}
      </p>

      <RuleDialog
        open={dialogOpen}
        rule={editing}
        onClose={() => {
          setDialogOpen(false)
          setEditing(null)
        }}
        onSave={(input) => void save(input)}
        busy={busy === 'save'}
        error={dialogError}
      />
    </>
  )
}

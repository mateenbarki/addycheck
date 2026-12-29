import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../lib/client'
import { useAsync } from '../lib/useAsync'
import { useMe } from '../app/MeProvider'
import { can } from '../lib/constants'
import { FILE_TYPE_LABEL, formatDate } from '../lib/format'
import type { InspectionFilters, InspectionList, ResultStatus, ApprovalState, FileType } from '../lib/types'
import { PageHeader, Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Field, Select, TextInput } from '../components/ui/Field'
import { EmptyState, ErrorState, LoadingBlock, PermissionDenied } from '../components/ui/States'
import { ApprovalBadge, ResultBadge } from '../components/ui/Badge'
import { Pagination } from '../components/ui/Pagination'
import { IconFile, IconPlus, IconSearch } from '../components/ui/icons'

export default function HistoryPage() {
  const { role } = useMe()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [result, setResult] = useState<ResultStatus | ''>('')
  const [approval, setApproval] = useState<ApprovalState | ''>('')
  const [type, setType] = useState<FileType | ''>('')
  const [submitter, setSubmitter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [search])

  const filters = useMemo<InspectionFilters>(
    () => ({
      search: debouncedSearch || undefined,
      result: result || undefined,
      approval: approval || undefined,
      type: type || undefined,
      submitter: submitter || undefined,
      from: from || undefined,
      to: to || undefined,
      page,
    }),
    [debouncedSearch, result, approval, type, submitter, from, to, page],
  )

  const { data, loading, error, reload } = useAsync<InspectionList>(
    () => api.listInspections(filters),
    [JSON.stringify(filters)],
  )

  if (!can(role, 'inspections.view')) return <PermissionDenied />

  const hasFilters = Boolean(
    debouncedSearch || result || approval || type || submitter || from || to,
  )

  function resetFilters() {
    setSearch('')
    setDebouncedSearch('')
    setResult('')
    setApproval('')
    setType('')
    setSubmitter('')
    setFrom('')
    setTo('')
    setPage(1)
  }

  return (
    <>
      <PageHeader
        title="Inspection History"
        description="Every inspection in this brokerage, newest first."
        actions={
          can(role, 'inspections.create') ? (
            <Link to="/inspections/new">
              <Button icon={<IconPlus size={16} />}>New Inspection</Button>
            </Link>
          ) : undefined
        }
      />

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search" htmlFor="search" className="lg:col-span-2">
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted">
                <IconSearch size={15} />
              </span>
              <TextInput
                id="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="File name or permit number"
                className="pl-8"
              />
            </div>
          </Field>
          <Field label="Result" htmlFor="filter-result">
            <Select
              id="filter-result"
              value={result}
              onChange={(event) => {
                setResult(event.target.value as ResultStatus | '')
                setPage(1)
              }}
            >
              <option value="">All results</option>
              <option value="high_risk">High Risk</option>
              <option value="needs_review">Needs Review</option>
              <option value="no_issues">No Issues Detected</option>
            </Select>
          </Field>
          <Field label="Approval" htmlFor="filter-approval">
            <Select
              id="filter-approval"
              value={approval}
              onChange={(event) => {
                setApproval(event.target.value as ApprovalState | '')
                setPage(1)
              }}
            >
              <option value="">All approval states</option>
              <option value="not_submitted">Not submitted</option>
              <option value="pending">Awaiting approval</option>
              <option value="approved">Approved internally</option>
              <option value="rejected">Rejected</option>
            </Select>
          </Field>
          <Field label="Type" htmlFor="filter-type">
            <Select
              id="filter-type"
              value={type}
              onChange={(event) => {
                setType(event.target.value as FileType | '')
                setPage(1)
              }}
            >
              <option value="">All types</option>
              <option value="image">Image</option>
              <option value="pdf">PDF</option>
              <option value="video">Video</option>
            </Select>
          </Field>
          <Field label="Submitter" htmlFor="filter-submitter">
            <Select
              id="filter-submitter"
              value={submitter}
              onChange={(event) => {
                setSubmitter(event.target.value)
                setPage(1)
              }}
            >
              <option value="">Anyone</option>
              {(data?.submitters ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="From" htmlFor="filter-from">
            <TextInput
              id="filter-from"
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value)
                setPage(1)
              }}
            />
          </Field>
          <Field label="To" htmlFor="filter-to">
            <TextInput
              id="filter-to"
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value)
                setPage(1)
              }}
            />
          </Field>
        </div>
        {hasFilters && (
          <div className="mt-3">
            <Button variant="quiet" size="sm" onClick={resetFilters}>
              Clear filters
            </Button>
          </div>
        )}
      </Card>

      {loading && !data && <LoadingBlock label="Loading inspections" />}
      {error && <ErrorState error={error} onRetry={reload} />}

      {data && (
        <Card>
          {data.items.length === 0 ? (
            <EmptyState
              title={hasFilters ? 'No inspections match these filters' : 'No inspections yet'}
              description={
                hasFilters
                  ? 'Adjust or clear the filters to see more.'
                  : 'Upload a finished advertisement to run the first check.'
              }
              action={
                hasFilters ? (
                  <Button variant="secondary" size="sm" onClick={resetFilters}>
                    Clear filters
                  </Button>
                ) : can(role, 'inspections.create') ? (
                  <Link to="/inspections/new">
                    <Button size="sm">New Inspection</Button>
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px]">
                  <caption className="sr-only">Inspections in this brokerage</caption>
                  <thead className="border-b border-line bg-canvas">
                    <tr>
                      <th scope="col" className="table-head">
                        Advertisement
                      </th>
                      <th scope="col" className="table-head">
                        Type
                      </th>
                      <th scope="col" className="table-head">
                        Result
                      </th>
                      <th scope="col" className="table-head">
                        Approval
                      </th>
                      <th scope="col" className="table-head">
                        Submitter
                      </th>
                      <th scope="col" className="table-head">
                        Date
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.items.map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => navigate(`/inspections/${item.id}`)}
                        className="cursor-pointer hover:bg-canvas"
                      >
                        <td className="table-cell">
                          <Link
                            to={`/inspections/${item.id}`}
                            className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                            onClick={(event) => event.stopPropagation()}
                          >
                            {item.thumbnailUrl ? (
                              <img
                                src={item.thumbnailUrl}
                                alt=""
                                className="h-9 w-9 shrink-0 rounded border border-line object-cover"
                                loading="lazy"
                              />
                            ) : (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-line bg-canvas text-muted">
                                <IconFile size={15} />
                              </span>
                            )}
                            <span className="font-medium text-ink">{item.fileName}</span>
                          </Link>
                        </td>
                        <td className="table-cell text-muted">{FILE_TYPE_LABEL[item.fileType]}</td>
                        <td className="table-cell">
                          <ResultBadge result={item.result} />
                        </td>
                        <td className="table-cell">
                          <ApprovalBadge state={item.approval} />
                        </td>
                        <td className="table-cell text-muted">{item.submitter.name}</td>
                        <td className="table-cell whitespace-nowrap text-muted">
                          {formatDate(item.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={data.page} totalPages={data.totalPages} total={data.total} onChange={setPage} />
            </>
          )}
        </Card>
      )}
    </>
  )
}

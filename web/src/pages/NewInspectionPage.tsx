import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, newIdempotencyKey } from '../lib/api'
import { api } from '../lib/client'
import { useMe } from '../app/MeProvider'
import { can, CHANNELS, COMMUNITIES, CURRENCIES, PROPERTY_TYPES } from '../lib/constants'
import { formatBytes, formatDuration, usageState } from '../lib/format'
import type { FileType, ReferenceDetails } from '../lib/types'
import { ACCEPT_ATTRIBUTE, checkFile, probeVideoDuration } from '../lib/validate'
import { PageHeader, Card, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Field, Select, TextInput } from '../components/ui/Field'
import { Alert, EmptyState, PermissionDenied } from '../components/ui/States'
import { Disclaimer } from '../components/Notices'
import { IconFile, IconUpload, IconX } from '../components/ui/icons'

interface FormState {
  price: string
  currency: string
  period: '' | 'sale' | 'rent'
  propertyType: string
  community: string
  bedrooms: string
  size: string
  sizeUnit: 'sqft' | 'sqm'
  permitNumber: string
  orn: string
  brn: string
  offPlan: '' | 'ready' | 'offplan'
  channel: '' | 'portal' | 'social' | 'print' | 'whatsapp' | 'other'
}

export default function NewInspectionPage() {
  const { me, role, reload: reloadMe } = useMe()
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const idempotencyKey = useRef<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileType, setFileType] = useState<FileType | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [form, setForm] = useState<FormState>({
    price: '',
    currency: 'AED',
    period: '',
    propertyType: '',
    community: '',
    bedrooms: '',
    size: '',
    sizeUnit: 'sqft',
    permitNumber: '',
    orn: me?.brokerage?.orn ?? '',
    brn: me?.user.brn ?? '',
    offPlan: '',
    channel: '',
  })

  const blocked = me ? usageState(me.usage.percent) === 'blocked' : false
  const remaining = me ? Math.max(me.usage.limit - me.usage.used, 0) : 0

  const reference = useMemo<ReferenceDetails>(
    () => ({
      price: form.price ? Number(form.price) : null,
      currency: form.currency || null,
      period: form.period || null,
      propertyType: form.propertyType || null,
      community: form.community || null,
      bedrooms: form.bedrooms ? Number(form.bedrooms) : null,
      size: form.size ? Number(form.size) : null,
      sizeUnit: form.size ? form.sizeUnit : null,
      permitNumber: form.permitNumber.trim() || null,
      orn: form.orn.trim() || null,
      brn: form.brn.trim() || null,
      offPlan: form.offPlan === '' ? null : form.offPlan === 'offplan',
      channel: form.channel || null,
    }),
    [form],
  )

  if (!can(role, 'inspections.create')) {
    return (
      <>
        <PageHeader title="New Inspection" />
        <PermissionDenied message="Your role cannot start inspections. Ask a manager or the owner." />
      </>
    )
  }

  async function acceptFile(candidate: File) {
    setFileError(null)
    const check = checkFile(candidate)
    if (!check.ok) {
      setFile(null)
      setFileType(null)
      setFileError(check.message)
      return
    }
    if (check.kind === 'video') {
      const duration = await probeVideoDuration(candidate)
      if (duration !== null && duration > 60) {
        setFile(null)
        setFileType(null)
        setFileError(`This video is ${formatDuration(duration)} long. Videos must be 60 seconds or shorter.`)
        return
      }
    }
    setFile(candidate)
    setFileType(check.kind)
    idempotencyKey.current = null
    setProgress(null)
    setError(null)
  }

  function onDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    const dropped = event.dataTransfer.files?.[0]
    if (dropped) void acceptFile(dropped)
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!file || !fileType || submitting) return
    setSubmitting(true)
    setError(null)
    setProgress(0)
    const key = idempotencyKey.current ?? newIdempotencyKey()
    idempotencyKey.current = key
    try {
      const ticket = await api.createUpload({
        filename: file.name,
        mimeType: file.type,
        size: file.size,
      })
      await api.putFile(ticket.uploadUrl, file, setProgress)
      const created = await api.createInspection({ uploadId: ticket.uploadId, reference }, key)
      reloadMe()
      navigate(`/inspections/${created.id}`, { replace: true })
    } catch (cause) {
      setError(
        cause instanceof ApiError ? cause : new ApiError('unknown', 'The inspection could not start.'),
      )
      setProgress(null)
      setSubmitting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="New Inspection"
        description="Upload one finished advertisement. Add the details you already have so Addycheck can spot mismatches."
      />

      {blocked ? (
        <Card>
          <EmptyState
            title="No checks left in this billing period"
            description={`Your ${me?.usage.planName} plan includes ${me?.usage.limit} checks. New inspections are blocked until the period resets on ${new Date(
              me?.usage.resetsAt ?? Date.now(),
            ).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}.`}
            action={
              can(role, 'billing.manage') ? (
                <Link to="/settings#billing">
                  <Button variant="secondary">Manage billing</Button>
                </Link>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <form onSubmit={onSubmit} className="grid gap-4 lg:grid-cols-[1fr_340px]" noValidate>
          <div className="space-y-4">
            <Card>
              <CardHeader
                title="Advertisement file"
                description="One file. JPG, PNG, WebP or PDF up to 20 MB (PDF up to 10 pages); MP4, MOV or WebM up to 100 MB and 60 seconds."
              />
              <div className="p-4">
                {file ? (
                  <div className="flex items-start justify-between gap-3 rounded border border-line px-3 py-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 text-brand">
                        <IconFile size={18} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{file.name}</p>
                        <p className="mt-0.5 text-[12px] text-muted">
                          {fileType?.toUpperCase()} · {formatBytes(file.size)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setFile(null)
                        setFileType(null)
                        setProgress(null)
                        idempotencyKey.current = null
                      }}
                      disabled={submitting}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-canvas hover:text-ink disabled:opacity-50"
                      aria-label="Remove file"
                    >
                      <IconX size={15} />
                    </button>
                  </div>
                ) : (
                  <div
                    onDragOver={(event) => {
                      event.preventDefault()
                      setDragging(true)
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    className={`flex flex-col items-center justify-center rounded border border-dashed px-4 py-10 text-center transition-colors ${
                      dragging ? 'border-brand bg-brand-soft' : 'border-line bg-canvas'
                    }`}
                  >
                    <span className="mb-2 text-muted">
                      <IconUpload size={22} />
                    </span>
                    <p className="text-[13px] text-ink">Drop the advertisement here, or choose a file</p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="mt-3"
                      onClick={() => inputRef.current?.click()}
                    >
                      Choose file
                    </Button>
                    <input
                      ref={inputRef}
                      type="file"
                      accept={ACCEPT_ATTRIBUTE}
                      className="sr-only"
                      onChange={(event) => {
                        const chosen = event.target.files?.[0]
                        if (chosen) void acceptFile(chosen)
                        event.target.value = ''
                      }}
                    />
                  </div>
                )}
                {fileError && (
                  <p role="alert" className="mt-2 text-[12px] font-medium text-risk">
                    {fileError}
                  </p>
                )}
                <p className="mt-3 text-[12px] text-muted">
                  Files are stored privately. PDFs are rendered page by page; videos are sampled at
                  one frame per second plus scene changes. QR codes are decoded by a dedicated
                  decoder, never by a language model, and Addycheck never opens the link.
                </p>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Details you already have"
                description="Used to spot mismatches. Not official verification."
              />
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <Field label="Price" htmlFor="price" optional>
                  <div className="flex gap-2">
                    <TextInput
                      id="price"
                      inputMode="numeric"
                      value={form.price}
                      onChange={(event) =>
                        setForm({ ...form, price: event.target.value.replace(/[^\d]/g, '') })
                      }
                      placeholder="1450000"
                    />
                    <Select
                      aria-label="Currency"
                      value={form.currency}
                      onChange={(event) => setForm({ ...form, currency: event.target.value })}
                      className="w-24"
                    >
                      {CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </Select>
                  </div>
                </Field>
                <Field label="Sale or rent" htmlFor="period" optional>
                  <Select
                    id="period"
                    value={form.period}
                    onChange={(event) =>
                      setForm({ ...form, period: event.target.value as FormState['period'] })
                    }
                  >
                    <option value="">Not specified</option>
                    <option value="sale">Sale</option>
                    <option value="rent">Rent</option>
                  </Select>
                </Field>
                <Field label="Property type" htmlFor="propertyType" optional>
                  <Select
                    id="propertyType"
                    value={form.propertyType}
                    onChange={(event) => setForm({ ...form, propertyType: event.target.value })}
                  >
                    <option value="">Not specified</option>
                    {PROPERTY_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Community" htmlFor="community" optional>
                  <Select
                    id="community"
                    value={form.community}
                    onChange={(event) => setForm({ ...form, community: event.target.value })}
                  >
                    <option value="">Not specified</option>
                    {COMMUNITIES.map((community) => (
                      <option key={community} value={community}>
                        {community}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Bedrooms" htmlFor="bedrooms" optional>
                  <TextInput
                    id="bedrooms"
                    inputMode="numeric"
                    value={form.bedrooms}
                    onChange={(event) =>
                      setForm({ ...form, bedrooms: event.target.value.replace(/[^\d]/g, '') })
                    }
                    placeholder="2"
                  />
                </Field>
                <Field label="Size" htmlFor="size" optional>
                  <div className="flex gap-2">
                    <TextInput
                      id="size"
                      inputMode="numeric"
                      value={form.size}
                      onChange={(event) =>
                        setForm({ ...form, size: event.target.value.replace(/[^\d]/g, '') })
                      }
                      placeholder="1200"
                    />
                    <Select
                      aria-label="Size unit"
                      value={form.sizeUnit}
                      onChange={(event) =>
                        setForm({ ...form, sizeUnit: event.target.value as FormState['sizeUnit'] })
                      }
                      className="w-24"
                    >
                      <option value="sqft">sqft</option>
                      <option value="sqm">sqm</option>
                    </Select>
                  </div>
                </Field>
                <Field label="Permit number" htmlFor="permitNumber" optional>
                  <TextInput
                    id="permitNumber"
                    value={form.permitNumber}
                    onChange={(event) => setForm({ ...form, permitNumber: event.target.value })}
                    inputMode="numeric"
                  />
                </Field>
                <Field label="ORN" htmlFor="orn" optional hint="Brokerage registration number.">
                  <TextInput
                    id="orn"
                    value={form.orn}
                    onChange={(event) => setForm({ ...form, orn: event.target.value })}
                    inputMode="numeric"
                  />
                </Field>
                <Field label="BRN" htmlFor="brn" optional hint="Broker registration number.">
                  <TextInput
                    id="brn"
                    value={form.brn}
                    onChange={(event) => setForm({ ...form, brn: event.target.value })}
                    inputMode="numeric"
                  />
                </Field>
                <Field label="Off-plan or ready" htmlFor="offPlan" optional>
                  <Select
                    id="offPlan"
                    value={form.offPlan}
                    onChange={(event) =>
                      setForm({ ...form, offPlan: event.target.value as FormState['offPlan'] })
                    }
                  >
                    <option value="">Not specified</option>
                    <option value="ready">Ready</option>
                    <option value="offplan">Off-plan</option>
                  </Select>
                </Field>
                <Field label="Intended channel" htmlFor="channel" optional className="sm:col-span-2">
                  <Select
                    id="channel"
                    value={form.channel}
                    onChange={(event) =>
                      setForm({ ...form, channel: event.target.value as FormState['channel'] })
                    }
                  >
                    <option value="">Not specified</option>
                    {CHANNELS.map((channel) => (
                      <option key={channel.value} value={channel.value}>
                        {channel.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </Card>
          </div>

          <div className="space-y-4">
            <Card className="p-4">
              <h2 className="text-[13px] font-semibold text-ink">Before you start</h2>
              <ul className="mt-2 space-y-1.5 text-[12px] text-muted">
                <li>
                  One inspection uses <span className="font-medium text-ink">1 check</span>.
                </li>
                <li>
                  {remaining} of {me?.usage.limit ?? 0} checks left this period.
                </li>
                <li>Processing usually takes under a minute. You can leave this page.</li>
              </ul>

              {error && (
                <div className="mt-3">
                  <Alert tone="error" title={error.code === 'quota_exceeded' ? 'No checks left' : 'The inspection did not start'}>
                    {error.message}
                    {error.code === 'quota_exceeded' && can(role, 'billing.manage') && (
                      <>
                        {' '}
                        <Link to="/settings#billing" className="font-medium text-brand underline">
                          Manage billing
                        </Link>
                      </>
                    )}
                  </Alert>
                </div>
              )}

              {progress !== null && submitting && (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[12px] text-muted">
                    <span>{progress < 100 ? 'Uploading' : 'Starting the inspection'}</span>
                    <span className="tabular-nums">{progress}%</span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-brand" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              )}

              <Button type="submit" className="mt-4 w-full" disabled={!file || submitting} loading={submitting}>
                {submitting ? 'Starting…' : 'Start inspection — uses 1 check'}
              </Button>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                The button is disabled while the inspection starts so a double click cannot use a
                second check.
              </p>
            </Card>

            <Disclaimer />
          </div>
        </form>
      )}
    </>
  )
}

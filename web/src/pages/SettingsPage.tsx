import { useEffect, useState } from 'react'
import { ApiError, errorMessage } from '../lib/api'
import { api } from '../lib/client'
import { useAsync } from '../lib/useAsync'
import { useMe } from '../app/MeProvider'
import { can, RETENTION_NOTICE } from '../lib/constants'
import { formatDate } from '../lib/format'
import type { Settings } from '../lib/types'
import { PageHeader, Card, CardHeader, DefinitionRow } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Field, TextInput } from '../components/ui/Field'
import { Alert, ErrorState, LoadingBlock, PermissionDenied } from '../components/ui/States'
import { UsageMeter } from '../components/UsageMeter'

export default function SettingsPage() {
  const { role, reload: reloadMe } = useMe()
  const { data, loading, error, reload, setData } = useAsync<Settings>(() => api.settings(), [])
  const mayManage = can(role, 'settings.manage')
  const mayBill = can(role, 'billing.manage')
  const [name, setName] = useState('')
  const [orn, setOrn] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  const [profileName, setProfileName] = useState('')
  const [brn, setBrn] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    setName(data.brokerage.name)
    setOrn(data.brokerage.orn ?? '')
    setLogoUrl(data.brokerage.logoUrl ?? '')
    setProfileName(data.profile.name)
    setBrn(data.profile.brn ?? '')
  }, [data])

  useEffect(() => {
    if (window.location.hash === '#billing') {
      document.getElementById('billing')?.scrollIntoView({ block: 'start' })
    }
  }, [loading])

  if (!can(role, 'settings.view')) return <PermissionDenied />

  async function saveBrokerage(event: React.FormEvent) {
    event.preventDefault()
    setBusy('brokerage')
    setNotice(null)
    setActionError(null)
    try {
      const updated = await api.updateSettings({
        brokerage: { name: name.trim(), orn: orn.trim() || null, logoUrl: logoUrl.trim() || null },
      })
      setData(updated)
      reloadMe()
      setNotice('Brokerage details saved.')
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault()
    setBusy('profile')
    setNotice(null)
    setActionError(null)
    try {
      const updated = await api.updateSettings({
        profile: { name: profileName.trim(), brn: brn.trim() || null },
      })
      setData(updated)
      reloadMe()
      setNotice('Your profile was saved.')
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function openBilling(kind: 'checkout' | 'portal') {
    setBusy(kind)
    setActionError(null)
    setNotice(null)
    try {
      const { url } = kind === 'checkout' ? await api.checkout() : await api.billingPortal()
      window.location.assign(url)
    } catch (cause) {
      setActionError(
        cause instanceof ApiError ? cause.message : 'Billing is not available right now.',
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <PageHeader title="Settings" description="Brokerage details, your profile, plan and retention." />

      {loading && !data && <LoadingBlock label="Loading settings" />}
      {error && <ErrorState error={error} onRetry={reload} />}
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

      {data && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="Brokerage" description="Shown on reports and approval records." />
            <form onSubmit={saveBrokerage} className="grid gap-3 p-4 sm:grid-cols-2">
              <Field label="Brokerage name" htmlFor="settings-name">
                <TextInput
                  id="settings-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={!mayManage}
                  required
                />
              </Field>
              <Field label="ORN" htmlFor="settings-orn" hint="Brokerage registration number.">
                <TextInput
                  id="settings-orn"
                  value={orn}
                  onChange={(event) => setOrn(event.target.value)}
                  inputMode="numeric"
                  disabled={!mayManage}
                />
              </Field>
              <Field
                label="Logo URL"
                htmlFor="settings-logo"
                className="sm:col-span-2"
                hint="A square PNG or SVG works best. Leave empty to use the wordmark."
              >
                <div className="flex items-center gap-3">
                  <TextInput
                    id="settings-logo"
                    value={logoUrl}
                    onChange={(event) => setLogoUrl(event.target.value)}
                    placeholder="https://"
                    disabled={!mayManage}
                  />
                  {logoUrl && (
                    <img
                      src={logoUrl}
                      alt="Brokerage logo preview"
                      className="h-9 w-9 rounded border border-line object-contain"
                    />
                  )}
                </div>
              </Field>
              {mayManage && (
                <div className="sm:col-span-2">
                  <Button type="submit" loading={busy === 'brokerage'}>
                    Save brokerage
                  </Button>
                </div>
              )}
            </form>
          </Card>

          <Card>
            <CardHeader title="Your profile" description="Your name and broker registration number." />
            <form onSubmit={saveProfile} className="grid gap-3 p-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="settings-profile-name">
                <TextInput
                  id="settings-profile-name"
                  value={profileName}
                  onChange={(event) => setProfileName(event.target.value)}
                  required
                />
              </Field>
              <Field label="Email" htmlFor="settings-email" hint="Managed by your sign-in account.">
                <TextInput id="settings-email" value={data.profile.email} readOnly disabled />
              </Field>
              <Field label="BRN" htmlFor="settings-brn" hint="Broker registration number.">
                <TextInput
                  id="settings-brn"
                  value={brn}
                  onChange={(event) => setBrn(event.target.value)}
                  inputMode="numeric"
                />
              </Field>
              <div className="sm:col-span-2">
                <Button type="submit" loading={busy === 'profile'}>
                  Save profile
                </Button>
              </div>
            </form>
          </Card>

          <Card id="billing">
            <CardHeader
              title="Plan and billing"
              description={`${data.plan.name} · $${data.plan.priceMonthly} per month`}
            />
            <div className="grid gap-4 p-4 lg:grid-cols-2">
              <div>
                <dl>
                  <DefinitionRow term="Checks">{data.plan.checkLimit} per billing period</DefinitionRow>
                  <DefinitionRow term="Seats">{data.plan.seatLimit} including the owner</DefinitionRow>
                  <DefinitionRow term="Video length">{data.plan.videoMaxSeconds} seconds</DefinitionRow>
                  <DefinitionRow term="History">{data.plan.historyDays} days</DefinitionRow>
                  <DefinitionRow term="Resets">{formatDate(data.usage.resetsAt)}</DefinitionRow>
                </dl>
                {mayBill ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void openBilling('portal')}
                      loading={busy === 'portal'}
                    >
                      Manage billing
                    </Button>
                    <Button size="sm" onClick={() => void openBilling('checkout')} loading={busy === 'checkout'}>
                      Change plan
                    </Button>
                  </div>
                ) : (
                  <p className="mt-3 text-[12px] text-muted">
                    The owner manages billing for this workspace.
                  </p>
                )}
              </div>
              <div className="rounded border border-line p-3">
                <UsageMeter usage={data.usage} canManageBilling={mayBill} />
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Retention" />
            <div className="space-y-2 p-4 text-[13px] text-muted">
              <p>
                Files, findings and reports are deleted {data.retention.days} days after an
                inspection.
              </p>
              <p>{data.retention.notice || RETENTION_NOTICE}</p>
              <p className="text-[12px]">
                The approval log keeps the actor, the action, the time and a hash of the file. It
                never keeps the advertisement itself.
              </p>
            </div>
          </Card>
        </div>
      )}
    </>
  )
}

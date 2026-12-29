import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '../lib/api'
import { api } from '../lib/client'
import { useMe } from '../app/MeProvider'
import { AuthLayout } from '../components/AuthLayout'
import { Button } from '../components/ui/Button'
import { Field, TextInput } from '../components/ui/Field'
import { Alert } from '../components/ui/States'
import { PLANS } from '../lib/constants'

export default function CreateBrokeragePage() {
  const { me, reload } = useMe()
  const navigate = useNavigate()
  const [name, setName] = useState(me?.brokerage?.name ?? '')
  const [orn, setOrn] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      setFieldError('Enter the brokerage name as it appears on your licence.')
      return
    }
    setFieldError(null)
    setError(null)
    setSaving(true)
    try {
      await api.createBrokerage({ name: name.trim(), orn: orn.trim() || null })
      reload()
      navigate('/', { replace: true })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AuthLayout
      title="Create your brokerage workspace"
      description="Inspections, team members and reports belong to this workspace."
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field
          label="Brokerage name"
          htmlFor="brokerage-name"
          error={fieldError}
          hint="Shown on reports and approval records."
        >
          <TextInput
            id="brokerage-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="organization"
            required
            aria-invalid={Boolean(fieldError)}
          />
        </Field>
        <Field
          label="ORN"
          htmlFor="brokerage-orn"
          optional
          hint="Your brokerage ORN. You can add it later in Settings."
        >
          <TextInput
            id="brokerage-orn"
            value={orn}
            onChange={(event) => setOrn(event.target.value)}
            inputMode="numeric"
          />
        </Field>
        <div className="rounded border border-line bg-canvas px-3 py-2.5 text-[12px] text-muted">
          You become the owner of this workspace. {PLANS.starter.name} includes{' '}
          {PLANS.starter.checkLimit} checks a month, {PLANS.starter.seatLimit} seats and{' '}
          {PLANS.starter.historyDays}-day history. Billing is set up in Settings.
        </div>
        <Button type="submit" loading={saving} className="w-full">
          Create brokerage
        </Button>
      </form>
    </AuthLayout>
  )
}

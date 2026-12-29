import { useEffect, useState } from 'react'
import type { Rule, RuleInput, Severity } from '../../lib/types'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Checkbox, Field, Select, TextArea, TextInput } from '../../components/ui/Field'
import { Alert } from '../../components/ui/States'

const DETECTION_METHODS = [
  { value: 'ai_text', label: 'Language model reads the ad text' },
  { value: 'qr_decode', label: 'QR decoder' },
  { value: 'reference_compare', label: 'Compare with provided details' },
  { value: 'external_verification', label: 'External verification (never completed here)' },
]

const EMPTY: RuleInput = {
  code: '',
  title: '',
  description: '',
  authority: '',
  sourceUrl: '',
  effectiveDate: '',
  lastReviewed: '',
  reviewer: '',
  applicability: '',
  detectionMethod: 'ai_text',
  severity: 'medium',
  needsExternalVerification: false,
}

function fromRule(rule: Rule): RuleInput {
  return {
    code: rule.code,
    title: rule.title,
    description: rule.description,
    authority: rule.authority,
    sourceUrl: rule.sourceUrl ?? '',
    effectiveDate: rule.effectiveDate ?? '',
    lastReviewed: rule.lastReviewed ?? '',
    reviewer: rule.reviewer ?? '',
    applicability: rule.applicability,
    detectionMethod: rule.detectionMethod,
    severity: rule.severity,
    needsExternalVerification: rule.needsExternalVerification,
  }
}

export function RuleDialog({
  open,
  rule,
  onClose,
  onSave,
  busy,
  error,
}: {
  open: boolean
  rule: Rule | null
  onClose: () => void
  onSave: (input: RuleInput) => void
  busy: boolean
  error: string | null
}) {
  const [form, setForm] = useState<RuleInput>(EMPTY)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (open) {
      setForm(rule ? fromRule(rule) : EMPTY)
      setTouched(false)
    }
  }, [open, rule])

  const missing = !form.code.trim() || !form.title.trim() || !form.authority.trim()

  function set<K extends keyof RuleInput>(key: K, value: RuleInput[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="lg"
      title={rule ? `Edit ${rule.code} — creates a new draft version` : 'New rule'}
      description={
        rule
          ? `Version ${rule.version} stays as it is. Saving creates version ${rule.version + 1} as a draft for review.`
          : 'New rules start as drafts and can only be activated with a source, a reviewer and a review date.'
      }
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="sm"
            loading={busy}
            disabled={missing}
            onClick={() => {
              setTouched(true)
              if (!missing) onSave(form)
            }}
          >
            {rule ? 'Save as new draft' : 'Create draft'}
          </Button>
        </>
      }
    >
      {error && (
        <div className="mb-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Code" htmlFor="rule-code" error={touched && !form.code.trim() ? 'Required.' : null}>
          <TextInput id="rule-code" value={form.code} onChange={(event) => set('code', event.target.value)} />
        </Field>
        <Field label="Authority" htmlFor="rule-authority" error={touched && !form.authority.trim() ? 'Required.' : null}>
          <TextInput
            id="rule-authority"
            value={form.authority}
            onChange={(event) => set('authority', event.target.value)}
          />
        </Field>
        <Field
          label="Title"
          htmlFor="rule-title"
          className="sm:col-span-2"
          error={touched && !form.title.trim() ? 'Required.' : null}
        >
          <TextInput id="rule-title" value={form.title} onChange={(event) => set('title', event.target.value)} />
        </Field>
        <Field label="Description" htmlFor="rule-description" className="sm:col-span-2">
          <TextArea
            id="rule-description"
            value={form.description}
            onChange={(event) => set('description', event.target.value)}
          />
        </Field>
        <Field label="Source URL" htmlFor="rule-source" className="sm:col-span-2" hint="Official source. Required to activate.">
          <TextInput
            id="rule-source"
            value={form.sourceUrl ?? ''}
            onChange={(event) => set('sourceUrl', event.target.value)}
            placeholder="https://"
          />
        </Field>
        <Field label="Effective date" htmlFor="rule-effective">
          <TextInput
            id="rule-effective"
            type="date"
            value={form.effectiveDate ?? ''}
            onChange={(event) => set('effectiveDate', event.target.value)}
          />
        </Field>
        <Field label="Last reviewed" htmlFor="rule-reviewed" hint="Required to activate.">
          <TextInput
            id="rule-reviewed"
            type="date"
            value={form.lastReviewed ?? ''}
            onChange={(event) => set('lastReviewed', event.target.value)}
          />
        </Field>
        <Field label="Reviewer" htmlFor="rule-reviewer" hint="Required to activate.">
          <TextInput
            id="rule-reviewer"
            value={form.reviewer ?? ''}
            onChange={(event) => set('reviewer', event.target.value)}
          />
        </Field>
        <Field label="Severity" htmlFor="rule-severity">
          <Select
            id="rule-severity"
            value={form.severity}
            onChange={(event) => set('severity', event.target.value as Severity)}
          >
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="info">Info</option>
          </Select>
        </Field>
        <Field label="Applicability" htmlFor="rule-applicability" className="sm:col-span-2">
          <TextInput
            id="rule-applicability"
            value={form.applicability}
            onChange={(event) => set('applicability', event.target.value)}
            placeholder="All advertisement formats containing a QR code"
          />
        </Field>
        <Field label="Detection method" htmlFor="rule-method" className="sm:col-span-2">
          <Select
            id="rule-method"
            value={form.detectionMethod}
            onChange={(event) => set('detectionMethod', event.target.value)}
          >
            {DETECTION_METHODS.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Checkbox
            label="Needs external verification"
            description="Findings for this rule are always reported as not completed, because Addycheck cannot verify them."
            checked={form.needsExternalVerification}
            onChange={(event) => set('needsExternalVerification', event.target.checked)}
          />
        </div>
      </div>
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Field, TextArea } from '../../components/ui/Field'
import { Alert } from '../../components/ui/States'

export function DecisionDialog({
  open,
  mode,
  requireComment,
  onClose,
  onSubmit,
  busy,
  error,
}: {
  open: boolean
  mode: 'approve' | 'reject'
  requireComment: boolean
  onClose: () => void
  onSubmit: (comment: string) => void
  busy: boolean
  error: string | null
}) {
  const [comment, setComment] = useState('')
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (open) {
      setComment('')
      setTouched(false)
    }
  }, [open])

  const missing = requireComment && !comment.trim()

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'approve' ? 'Approve this advertisement' : 'Reject this advertisement'}
      description={
        mode === 'approve'
          ? 'Approved internally by brokerage. This is not DLD approval.'
          : 'The submitter will see your comment on the report.'
      }
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant={mode === 'approve' ? 'primary' : 'danger'}
            loading={busy}
            disabled={missing}
            onClick={() => {
              setTouched(true)
              if (!missing) onSubmit(comment.trim())
            }}
          >
            {mode === 'approve' ? 'Approve internally' : 'Reject'}
          </Button>
        </>
      }
    >
      {error && (
        <div className="mb-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      <Field
        label="Comment"
        htmlFor="decision-comment"
        optional={!requireComment}
        error={touched && missing ? 'A comment is required for this decision.' : null}
        hint={
          requireComment
            ? 'Required because this advertisement has issues that a person should account for.'
            : 'Optional. Recorded in the audit timeline.'
        }
      >
        <TextArea
          id="decision-comment"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={
            mode === 'approve'
              ? 'I checked the QR code and the price against the permit.'
              : 'The guaranteed return claim is still on page 1.'
          }
          aria-invalid={touched && missing}
        />
      </Field>
    </Modal>
  )
}

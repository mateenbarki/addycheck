import { Link } from 'react-router-dom'
import type { InspectionDetail } from '../../lib/types'
import { STAGES } from '../../lib/constants'
import { formatDateTime } from '../../lib/format'
import { Card, CardHeader } from '../../components/ui/Card'
import { Spinner } from '../../components/ui/Button'
import { IconCheck, IconClock } from '../../components/ui/icons'
import { Disclaimer } from '../../components/Notices'

export function ProcessingView({ detail }: { detail: InspectionDetail }) {
  const currentIndex = STAGES.findIndex((stage) => stage.key === detail.stage)
  const current = currentIndex >= 0 ? STAGES[currentIndex] : null

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card>
        <CardHeader
          title="Inspection in progress"
          description={`${detail.file?.name ?? 'Your advertisement'} · started ${formatDateTime(detail.createdAt)}`}
        />
        <div className="px-4 py-5 sm:px-5">
          <div className="flex items-center gap-3 rounded border border-line bg-canvas px-3 py-3">
            <Spinner size={18} className="text-brand" />
            <div>
              <p className="text-[13px] font-medium text-ink">
                {detail.stageLabel ?? current?.label ?? 'Queued'}
              </p>
              <p className="text-[12px] text-muted">
                The stage shown here comes from the API. There is no estimated percentage.
              </p>
            </div>
          </div>

          <ol className="mt-5 space-y-2.5">
            {STAGES.map((stage, index) => {
              const done = currentIndex > index
              const active = currentIndex === index
              return (
                <li key={stage.key} className="flex items-center gap-2.5 text-[13px]">
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      done
                        ? 'border-clear bg-clear-soft text-clear'
                        : active
                          ? 'border-brand text-brand'
                          : 'border-line text-muted'
                    }`}
                    aria-hidden="true"
                  >
                    {done ? <IconCheck size={12} /> : active ? <Spinner size={11} /> : <IconClock size={11} />}
                  </span>
                  <span className={done || active ? 'text-ink' : 'text-muted'}>
                    {stage.label}
                    {done && <span className="sr-only"> (done)</span>}
                    {active && <span className="sr-only"> (in progress)</span>}
                  </span>
                </li>
              )
            })}
          </ol>

          <p className="mt-5 text-[13px] text-muted">
            You can leave this page. The inspection keeps running and stays in{' '}
            <Link to="/inspections" className="font-medium text-brand underline underline-offset-2">
              Inspection History
            </Link>
            . This page refreshes every 3 seconds.
          </p>
        </div>
      </Card>
      <Disclaimer />
    </div>
  )
}

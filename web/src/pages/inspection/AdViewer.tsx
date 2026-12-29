import { useEffect, useRef } from 'react'
import type { InspectionFile } from '../../lib/types'
import { formatBytes, formatDuration } from '../../lib/format'
import { IconFile } from '../../components/ui/icons'

export interface EvidenceFocus {
  page: number | null
  timestampSeconds: number | null
  cropUrl: string | null
  label: string
}

export function AdViewer({
  file,
  focus,
}: {
  file: InspectionFile | null
  focus: EvidenceFocus | null
}) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video || focus?.timestampSeconds === null || focus?.timestampSeconds === undefined) return
    video.currentTime = focus.timestampSeconds
  }, [focus])

  if (!file) {
    return (
      <div className="flex h-64 items-center justify-center rounded border border-dashed border-line bg-canvas text-[13px] text-muted">
        No file preview is available for this inspection.
      </div>
    )
  }

  const page = focus?.page ?? 1

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded border border-line bg-canvas">
        {file.type === 'image' && file.url && (
          <img
            src={file.url}
            alt={`Advertisement ${file.name}`}
            className="mx-auto block max-h-[70vh] w-auto max-w-full object-contain"
          />
        )}

        {file.type === 'video' &&
          (file.url ? (
            <video
              ref={videoRef}
              src={file.url}
              controls
              preload="metadata"
              className="mx-auto block max-h-[70vh] w-full bg-ink"
            />
          ) : (
            <div className="flex h-56 items-center justify-center text-[13px] text-muted">
              The video preview is not available.
            </div>
          ))}

        {file.type === 'pdf' &&
          (file.url ? (
            <iframe
              title={`Advertisement ${file.name}`}
              src={`${file.url}#page=${page}&view=FitH`}
              className="h-[70vh] w-full bg-surface"
            />
          ) : (
            <div className="flex h-56 items-center justify-center text-[13px] text-muted">
              The PDF preview is not available.
            </div>
          ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
        <span className="inline-flex items-center gap-1.5 text-ink">
          <IconFile size={13} />
          {file.name}
        </span>
        <span>{formatBytes(file.sizeBytes)}</span>
        {file.pages !== null && <span>{file.pages} pages</span>}
        {file.durationSeconds !== null && <span>{formatDuration(file.durationSeconds)}</span>}
        {file.type === 'pdf' && focus?.page && <span>Showing page {focus.page}</span>}
      </div>

      {focus?.cropUrl && (
        <figure className="rounded border border-line p-2">
          <img src={focus.cropUrl} alt={`Evidence: ${focus.label}`} className="mx-auto block max-h-64" />
          <figcaption className="mt-1.5 text-[12px] text-muted">Evidence: {focus.label}</figcaption>
        </figure>
      )}
    </div>
  )
}

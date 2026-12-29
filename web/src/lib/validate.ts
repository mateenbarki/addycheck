import type { FileType } from './types'

export const ACCEPTED_MIME: Record<string, FileType> = {
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'application/pdf': 'pdf',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
}

export const ACCEPT_ATTRIBUTE =
  '.jpg,.jpeg,.png,.webp,.pdf,.mp4,.mov,.webm,image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,video/webm'

const MB = 1024 * 1024

export interface FileCheck {
  ok: boolean
  kind: FileType | null
  message: string | null
}

export function checkFile(file: File): FileCheck {
  const kind = ACCEPTED_MIME[file.type.toLowerCase()] ?? null
  if (!kind) {
    return {
      ok: false,
      kind: null,
      message: 'Use a JPG, PNG, WebP, PDF, MP4, MOV or WebM file.',
    }
  }
  const limit = kind === 'video' ? 100 * MB : 20 * MB
  if (file.size > limit) {
    return {
      ok: false,
      kind,
      message: `This file is ${(file.size / MB).toFixed(1)} MB. ${kind === 'video' ? 'Videos' : 'Images and PDFs'} must be under ${limit / MB} MB.`,
    }
  }
  if (file.size === 0) {
    return { ok: false, kind, message: 'This file is empty.' }
  }
  return { ok: true, kind, message: null }
}

/** Reads the real duration of a video file in the browser, before upload. */
export function probeVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    let settled = false
    const finish = (value: number | null) => {
      if (settled) return
      settled = true
      URL.revokeObjectURL(url)
      video.removeAttribute('src')
      resolve(value)
    }
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : null
      finish(duration)
    }
    video.onerror = () => finish(null)
    window.setTimeout(() => finish(null), 8000)
    video.src = url
  })
}

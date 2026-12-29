import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from './api'

export interface AsyncResult<T> {
  data: T | null
  error: ApiError | null
  loading: boolean
  reload: () => void
  setData: (data: T | null) => void
}

/**
 * Loads data for a screen and exposes loading / error / reload so every page can
 * render all four states without repeating the plumbing.
 */
export function useAsync<T>(
  loader: () => Promise<T>,
  deps: unknown[],
  enabled = true,
): AsyncResult<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [nonce, setNonce] = useState(0)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    loaderRef
      .current()
      .then((result) => {
        if (!cancelled) {
          setData(result)
          setLoading(false)
        }
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(
          cause instanceof ApiError
            ? cause
            : new ApiError('unknown', 'Something went wrong. Try again.'),
        )
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce, enabled])

  const reload = useCallback(() => setNonce((n) => n + 1), [])

  return { data, error, loading, reload, setData }
}

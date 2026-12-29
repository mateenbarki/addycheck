import { createContext, useContext, type ReactNode } from 'react'
import type { ApiError } from '../lib/api'
import { api } from '../lib/client'
import { useAsync } from '../lib/useAsync'
import type { Me, Role } from '../lib/types'

interface MeState {
  me: Me | null
  role: Role | null
  loading: boolean
  error: ApiError | null
  reload: () => void
}

const MeContext = createContext<MeState | null>(null)

export function MeProvider({ children }: { children: ReactNode }) {
  const { data, loading, error, reload } = useAsync<Me>(() => api.me(), [])
  const value: MeState = { me: data, role: data?.role ?? null, loading, error, reload }
  return <MeContext.Provider value={value}>{children}</MeContext.Provider>
}

export function useMe(): MeState {
  const value = useContext(MeContext)
  if (!value) throw new Error('useMe must be used inside MeProvider')
  return value
}

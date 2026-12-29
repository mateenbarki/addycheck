import { createContext, useContext, type ReactNode } from 'react'

export interface Session {
  getToken: () => Promise<string | null>
  signOut: () => Promise<void>
  isDemo: boolean
  isLoaded: boolean
  isSignedIn: boolean
  displayName: string | null
  email: string | null
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ value, children }: { value: Session; children: ReactNode }) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('Session is not available in this part of the app.')
  return session
}

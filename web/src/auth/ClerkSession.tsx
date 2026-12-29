import { useEffect, type ReactNode } from 'react'
import { useAuth, useUser } from '@clerk/react'
import { setTokenProvider } from '../lib/api'
import { SessionProvider, type Session } from './session'

/** Wires the Clerk session token into the API client and the rest of the app. */
export function ClerkSessionProvider({ children }: { children: ReactNode }) {
  const { getToken, signOut, isLoaded, isSignedIn } = useAuth()
  const { user } = useUser()

  useEffect(() => {
    setTokenProvider(() => getToken())
    return () => setTokenProvider(null)
  }, [getToken])

  const session: Session = {
    getToken: () => getToken(),
    signOut: async () => {
      await signOut({ redirectUrl: '/sign-in' })
    },
    isDemo: false,
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    displayName: user?.fullName ?? user?.primaryEmailAddress?.emailAddress ?? null,
    email: user?.primaryEmailAddress?.emailAddress ?? null,
  }

  return <SessionProvider value={session}>{children}</SessionProvider>
}

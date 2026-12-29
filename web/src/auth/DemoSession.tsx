import type { ReactNode } from 'react'
import { SessionProvider, type Session } from './session'

/**
 * Sample session used only when VITE_DEMO_MODE=true and no Clerk key is present,
 * so the interface can be reviewed without an identity provider. Every screen shows
 * the "Sample data" banner and nothing is written anywhere.
 */
export function DemoSessionProvider({ children }: { children: ReactNode }) {
  const session: Session = {
    getToken: async () => null,
    signOut: async () => {
      window.location.assign('/sign-in')
    },
    isDemo: true,
    isLoaded: true,
    isSignedIn: true,
    displayName: 'Aisha Khan',
    email: 'aisha@marinahomes.example',
  }
  return <SessionProvider value={session}>{children}</SessionProvider>
}

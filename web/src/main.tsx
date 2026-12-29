import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ClerkProvider } from '@clerk/react'
import './index.css'
import { App } from './App'
import { CLERK_PUBLISHABLE_KEY, DEMO_MODE } from './lib/api'
import { ClerkSessionProvider } from './auth/ClerkSession'
import { DemoSessionProvider } from './auth/DemoSession'
import { MeProvider } from './app/MeProvider'
import { SetupRequired } from './components/ui/States'
import { Wordmark } from './components/AppShell'

function SetupOnly() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Wordmark />
      <div className="mt-6">
        <SetupRequired />
      </div>
    </div>
  )
}

function Root() {
  if (CLERK_PUBLISHABLE_KEY) {
    return (
      <ClerkProvider
        publishableKey={CLERK_PUBLISHABLE_KEY}
        signInUrl="/sign-in"
        signUpUrl="/sign-up"
        afterSignOutUrl="/sign-in"
      >
        <ClerkSessionProvider>
          <BrowserRouter>
            <MeProvider>
              <App />
            </MeProvider>
          </BrowserRouter>
        </ClerkSessionProvider>
      </ClerkProvider>
    )
  }

  if (DEMO_MODE) {
    return (
      <DemoSessionProvider>
        <BrowserRouter>
          <MeProvider>
            <App />
          </MeProvider>
        </BrowserRouter>
      </DemoSessionProvider>
    )
  }

  return <SetupOnly />
}

const container = document.getElementById('root')
if (!container) {
  throw new Error('Root element is missing')
}

createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)

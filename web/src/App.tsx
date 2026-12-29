import type { ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppShell, Wordmark } from './components/AppShell'
import { useMe } from './app/MeProvider'
import { useSession } from './auth/session'
import { ErrorState, LoadingBlock, SetupRequired } from './components/ui/States'
import DashboardPage from './pages/DashboardPage'
import NewInspectionPage from './pages/NewInspectionPage'
import InspectionPage from './pages/InspectionPage'
import HistoryPage from './pages/HistoryPage'
import TeamPage from './pages/TeamPage'
import SettingsPage from './pages/SettingsPage'
import RulesPage from './pages/RulesPage'
import SignInPage from './pages/SignInPage'
import SignUpPage from './pages/SignUpPage'
import CreateBrokeragePage from './pages/CreateBrokeragePage'
import AcceptInvitationPage from './pages/AcceptInvitationPage'
import NotFoundPage from './pages/NotFoundPage'

function FullPageLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <LoadingBlock label="Loading Addycheck" />
    </div>
  )
}

function RequireSession({ children }: { children: ReactNode }) {
  const session = useSession()
  const location = useLocation()
  if (!session.isLoaded) return <FullPageLoading />
  if (!session.isSignedIn) {
    return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />
  }
  return <>{children}</>
}

function RequireBrokerage({ children }: { children: ReactNode }) {
  const { me, loading, error, reload } = useMe()
  if (loading) return <LoadingBlock label="Loading your workspace" />
  if (error) return <ErrorState error={error} onRetry={reload} />
  if (!me) return null
  if (!me.brokerage && me.role !== 'platform_admin') {
    return <Navigate to="/create-brokerage" replace />
  }
  return <>{children}</>
}

export function App() {
  return (
    <Routes>
      <Route path="/sign-in/*" element={<SignInPage />} />
      <Route path="/sign-up/*" element={<SignUpPage />} />
      <Route path="/setup-required" element={<SetupPage />} />

      <Route
        path="/create-brokerage"
        element={
          <RequireSession>
            <CreateBrokeragePage />
          </RequireSession>
        }
      />
      <Route path="/accept-invitation/*" element={<AcceptInvitationPage />} />

      <Route
        element={
          <RequireSession>
            <RequireBrokerage>
              <AppShell />
            </RequireBrokerage>
          </RequireSession>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="/inspections" element={<HistoryPage />} />
        <Route path="/inspections/new" element={<NewInspectionPage />} />
        <Route path="/inspections/:id" element={<InspectionPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/rules" element={<RulesPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

function SetupPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Wordmark />
      <div className="mt-6">
        <SetupRequired />
      </div>
    </div>
  )
}

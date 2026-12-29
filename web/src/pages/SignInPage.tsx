import { Link, Navigate } from 'react-router-dom'
import { SignIn } from '@clerk/react'
import { AuthLayout, CLERK_APPEARANCE } from '../components/AuthLayout'
import { CLERK_PUBLISHABLE_KEY, DEMO_MODE } from '../lib/api'
import { useSession } from '../auth/session'
import { SetupRequired } from '../components/ui/States'
import { Button } from '../components/ui/Button'

export default function SignInPage() {
  const session = useSession()

  if (session.isSignedIn && !DEMO_MODE) return <Navigate to="/" replace />

  if (CLERK_PUBLISHABLE_KEY) {
    return (
      <AuthLayout
        title="Sign in"
        description="Use your work email or Google account."
        footer={
          <>
            New to Addycheck?{' '}
            <Link to="/sign-up" className="font-medium text-brand underline underline-offset-2">
              Create an account
            </Link>
          </>
        }
      >
        <SignIn
          routing="path"
          path="/sign-in"
          signUpUrl="/sign-up"
          appearance={CLERK_APPEARANCE}
        />
      </AuthLayout>
    )
  }

  if (DEMO_MODE) {
    return (
      <AuthLayout
        title="Sample session"
        description="This deployment runs with sample data, so no identity provider is connected."
        footer={<span>Sample brokerage: Marina Homes Real Estate · Owner</span>}
      >
        <p className="text-[13px] text-muted">
          Continue to the dashboard to review the interface. Inspections, findings and team
          members are sample records, not real results.
        </p>
        <Link to="/" className="mt-4 block">
          <Button className="w-full">Continue with sample data</Button>
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Setup required">
      <SetupRequired />
    </AuthLayout>
  )
}

import { Link, Navigate } from 'react-router-dom'
import { SignUp } from '@clerk/react'
import { AuthLayout, CLERK_APPEARANCE } from '../components/AuthLayout'
import { CLERK_PUBLISHABLE_KEY, DEMO_MODE } from '../lib/api'
import { useSession } from '../auth/session'
import { SetupRequired } from '../components/ui/States'
import { Button } from '../components/ui/Button'

export default function SignUpPage() {
  const session = useSession()

  if (session.isSignedIn && !DEMO_MODE) return <Navigate to="/" replace />

  if (CLERK_PUBLISHABLE_KEY) {
    return (
      <AuthLayout
        title="Create your account"
        description="You will set up the brokerage workspace next."
        footer={
          <>
            Already have an account?{' '}
            <Link to="/sign-in" className="font-medium text-brand underline underline-offset-2">
              Sign in
            </Link>
          </>
        }
      >
        <SignUp
          routing="path"
          path="/sign-up"
          signInUrl="/sign-in"
          appearance={CLERK_APPEARANCE}
        />
      </AuthLayout>
    )
  }

  if (DEMO_MODE) {
    return (
      <AuthLayout title="Sample session" description="Sample data mode does not create accounts.">
        <p className="text-[13px] text-muted">
          Accounts are created by Clerk when the deployment has a publishable key.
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

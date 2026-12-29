import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { SignUp } from '@clerk/react'
import { AuthLayout, CLERK_APPEARANCE } from '../components/AuthLayout'
import { CLERK_PUBLISHABLE_KEY } from '../lib/api'
import { useSession } from '../auth/session'
import { useMe } from '../app/MeProvider'
import { Alert, LoadingBlock, SetupRequired } from '../components/ui/States'
import { Button } from '../components/ui/Button'

/**
 * Invitations are issued by Clerk Organizations. When the invitation link opens
 * signed out, Clerk's sign-up form accepts the ticket; our API creates the
 * membership from the organisation membership webhook.
 */
export default function AcceptInvitationPage() {
  const session = useSession()
  const { me, loading, reload } = useMe()
  const [params] = useSearchParams()
  const ticket = params.get('__clerk_ticket') ?? params.get('ticket')

  useEffect(() => {
    if (session.isSignedIn && !me?.brokerage) {
      const timer = window.setTimeout(() => reload(), 4000)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [session.isSignedIn, me?.brokerage, reload])

  if (!CLERK_PUBLISHABLE_KEY) {
    return (
      <AuthLayout title="Setup required">
        <SetupRequired />
      </AuthLayout>
    )
  }

  if (!session.isSignedIn) {
    return (
      <AuthLayout
        title="Accept your invitation"
        description="Sign up with the email address the invitation was sent to."
      >
        <SignUp
          routing="path"
          path="/accept-invitation"
          signInUrl="/sign-in"
          appearance={CLERK_APPEARANCE}
        />
        {!ticket && (
          <p className="mt-3 text-[12px] text-muted">
            Open the link from your invitation email. If it has expired, ask the brokerage owner
            to invite you again.
          </p>
        )}
      </AuthLayout>
    )
  }

  if (loading) {
    return (
      <AuthLayout title="Accept your invitation">
        <LoadingBlock label="Checking your membership" />
      </AuthLayout>
    )
  }

  if (me?.brokerage) {
    return (
      <AuthLayout title="You are in" description={`You joined ${me.brokerage.name}.`}>
        <Alert tone="success">Your invitation has been accepted.</Alert>
        <Link to="/" className="mt-4 block">
          <Button className="w-full">Go to dashboard</Button>
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Waiting for the brokerage" description="This usually takes a few seconds.">
      <LoadingBlock label="Confirming your membership" />
      <p className="mt-3 text-[13px] text-muted">
        If this does not change, ask the owner to check that the invitation was sent to{' '}
        <span className="font-medium text-ink">{session.email}</span>.
      </p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={() => reload()}>
        Check again
      </Button>
    </AuthLayout>
  )
}

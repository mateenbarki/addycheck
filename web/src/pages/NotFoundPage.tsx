import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <p className="text-[13px] font-medium uppercase tracking-wide text-muted">404</p>
      <h1 className="mt-2 text-title text-ink">Page not found</h1>
      <p className="mt-2 text-sm text-muted">
        That address does not match anything in Addycheck. Check the link or go back to the
        dashboard.
      </p>
      <Link to="/" className="mt-5 inline-block">
        <Button variant="secondary">Go to dashboard</Button>
      </Link>
    </div>
  )
}

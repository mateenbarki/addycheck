import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useMe } from '../app/MeProvider'
import { useSession } from '../auth/session'
import { can, ROLE_LABEL, type Capability } from '../lib/constants'
import { Button, IconButton } from './ui/Button'
import {
  IconBook,
  IconGrid,
  IconList,
  IconMenu,
  IconPlus,
  IconSettings,
  IconUpload,
  IconUsers,
  IconX,
} from './ui/icons'
import { UsageMeter } from './UsageMeter'
import { SampleBanner } from './Notices'
import { DEMO_MODE } from '../lib/api'

interface NavItem {
  to: string
  label: string
  icon: ReactNode
  capability: Capability
  end?: boolean
}

const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: <IconGrid size={16} />, capability: 'dashboard.view', end: true },
  { to: '/inspections/new', label: 'New Inspection', icon: <IconPlus size={16} />, capability: 'inspections.create' },
  { to: '/inspections', label: 'Inspection History', icon: <IconList size={16} />, capability: 'inspections.view' },
  { to: '/team', label: 'Team', icon: <IconUsers size={16} />, capability: 'team.view' },
  { to: '/rules', label: 'Regulatory Rules', icon: <IconBook size={16} />, capability: 'rules.view' },
  { to: '/settings', label: 'Settings', icon: <IconSettings size={16} />, capability: 'settings.view' },
]

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span className="flex h-6 w-6 items-center justify-center rounded bg-brand text-white">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 12.5 10 17.5 19 6.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="text-[15px] font-semibold tracking-tight text-ink">Addycheck</span>
    </span>
  )
}

export function AppShell() {
  const { me } = useMe()
  const session = useSession()
  const location = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  const items = NAV.filter((item) => can(me?.role, item.capability))
  const isAdmin = me?.role === 'platform_admin'

  const nav = (
    <nav aria-label="Main" className="flex-1 space-y-0.5 px-2">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded px-2.5 py-2 text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              isActive
                ? 'bg-brand-soft font-medium text-brand'
                : 'text-muted hover:bg-canvas hover:text-ink'
            }`
          }
        >
          <span aria-hidden="true">{item.icon}</span>
          {item.label}
        </NavLink>
      ))}
    </nav>
  )

  const sidebarFooter = (
    <div className="space-y-3 border-t border-line px-4 py-4">
      {me && !isAdmin && <UsageMeter usage={me.usage} compact canManageBilling={can(me.role, 'billing.manage')} />}
      {me && (
        <div className="text-[12px] leading-relaxed">
          <p className="font-medium text-ink">{me.brokerage?.name ?? 'Platform administration'}</p>
          <p className="text-muted">{ROLE_LABEL[me.role]}</p>
        </div>
      )}
      <Button variant="secondary" size="sm" className="w-full" onClick={() => void session.signOut()}>
        {DEMO_MODE ? 'Leave sample session' : 'Sign out'}
      </Button>
    </div>
  )

  return (
    <div className="min-h-screen bg-canvas">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-brand focus:shadow"
      >
        Skip to content
      </a>
      <SampleBanner />
      <div className="mx-auto flex w-full max-w-[1440px]">
        <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r border-line bg-surface lg:flex">
          <div className="px-4 py-4">
            <Link to="/" className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
              <Wordmark />
            </Link>
          </div>
          {nav}
          {sidebarFooter}
        </aside>

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface px-4 lg:hidden">
            <div className="flex items-center gap-2">
              <IconButton label={mobileOpen ? 'Close menu' : 'Open menu'} onClick={() => setMobileOpen((v) => !v)}>
                {mobileOpen ? <IconX size={18} /> : <IconMenu size={18} />}
              </IconButton>
              <Link to="/">
                <Wordmark />
              </Link>
            </div>
            {can(me?.role, 'inspections.create') && (
              <Link
                to="/inspections/new"
                className="inline-flex h-8 items-center gap-1.5 rounded bg-brand px-3 text-[13px] font-medium text-white hover:bg-brand-hover"
              >
                <IconUpload size={14} />
                New
              </Link>
            )}
          </header>

          {mobileOpen && (
            <div className="border-b border-line bg-surface lg:hidden">
              {nav}
              {sidebarFooter}
            </div>
          )}

          <main id="main" className="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  )
}

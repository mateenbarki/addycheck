import type { ReactNode } from 'react'
import { Wordmark } from './AppShell'
import { Disclaimer, SampleBanner } from './Notices'

export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="min-h-screen bg-canvas">
      <SampleBanner />
      <div className="mx-auto flex min-h-[calc(100vh-33px)] max-w-md flex-col justify-center px-4 py-10">
        <div className="mb-6">
          <Wordmark />
        </div>
        <div className="rounded-card border border-line bg-surface p-6 shadow-card">
          <h1 className="text-[20px] font-semibold leading-7 text-ink">{title}</h1>
          {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
          <div className="mt-5">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-[13px] text-muted">{footer}</div>}
        <div className="mt-6">
          <Disclaimer />
        </div>
      </div>
    </div>
  )
}

export const CLERK_APPEARANCE = {
  variables: {
    colorPrimary: '#4B2E83',
    colorText: '#1C1B22',
    colorTextSecondary: '#5F5C6B',
    colorBackground: '#FFFFFF',
    colorInputBackground: '#FFFFFF',
    colorInputText: '#1C1B22',
    borderRadius: '6px',
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
  },
  elements: {
    card: 'shadow-none border-0 p-0 bg-transparent',
    headerTitle: 'hidden',
    headerSubtitle: 'hidden',
    socialButtonsBlockButton:
      'border border-line text-ink hover:border-brand hover:text-brand rounded h-10',
    formButtonPrimary:
      'bg-brand hover:bg-brand-hover text-white rounded h-10 text-sm font-medium normal-case',
    footerAction: 'hidden',
    dividerLine: 'bg-line',
    dividerText: 'text-muted text-xs',
    formFieldLabel: 'text-[13px] font-medium text-ink',
    formFieldInput: 'border border-line rounded h-10 text-sm',
    identityPreviewEditButton: 'text-brand',
  },
}

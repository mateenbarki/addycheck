import type { Role } from './types'

export type Capability =
  | 'dashboard.view'
  | 'inspections.view'
  | 'inspections.create'
  | 'inspections.decide'
  | 'inspections.submit'
  | 'team.view'
  | 'team.manage'
  | 'settings.view'
  | 'settings.manage'
  | 'billing.manage'
  | 'rules.view'
  | 'rules.manage'
  | 'admin.usage'

const ROLE_CAPABILITIES: Record<Role, Capability[]> = {
  owner: [
    'dashboard.view',
    'inspections.view',
    'inspections.create',
    'inspections.decide',
    'inspections.submit',
    'team.view',
    'team.manage',
    'settings.view',
    'settings.manage',
    'billing.manage',
  ],
  manager: [
    'dashboard.view',
    'inspections.view',
    'inspections.create',
    'inspections.decide',
    'inspections.submit',
    'team.view',
    'settings.view',
  ],
  agent: ['dashboard.view', 'inspections.view', 'inspections.create', 'inspections.submit'],
  platform_admin: ['rules.view', 'rules.manage', 'admin.usage'],
}

export function can(role: Role | null | undefined, capability: Capability): boolean {
  if (!role) return false
  return ROLE_CAPABILITIES[role]?.includes(capability) ?? false
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Manager',
  agent: 'Agent',
  platform_admin: 'Platform admin',
}

export const ASSIGNABLE_ROLES: Role[] = ['manager', 'agent']

export const PROPERTY_TYPES = [
  'Apartment',
  'Villa',
  'Townhouse',
  'Penthouse',
  'Office',
  'Retail',
  'Warehouse',
  'Land',
  'Building',
]

export const COMMUNITIES = [
  'Dubai Marina',
  'Downtown Dubai',
  'Business Bay',
  'Jumeirah Village Circle',
  'Dubai Hills Estate',
  'Palm Jumeirah',
  'Arabian Ranches',
  'Al Barsha',
  'Deira',
  'Jumeirah Lakes Towers',
  'Other',
]

export const CHANNELS = [
  { value: 'portal', label: 'Property portal' },
  { value: 'social', label: 'Social media' },
  { value: 'print', label: 'Print' },
  { value: 'whatsapp', label: 'WhatsApp broadcast' },
  { value: 'other', label: 'Other' },
]

export const CURRENCIES = ['AED', 'USD', 'GBP', 'EUR']

export const STAGES: { key: string; label: string }[] = [
  { key: 'validating', label: 'Checking the file' },
  { key: 'extracting', label: 'Extracting text and frames' },
  { key: 'transcribing', label: 'Transcribing audio' },
  { key: 'analysing', label: 'Analysing the advertisement' },
  { key: 'matching', label: 'Comparing with your details' },
  { key: 'rules', label: 'Reviewing evidence against rules' },
  { key: 'report', label: 'Building the report' },
]

export const PLANS = {
  starter: {
    name: 'Starter',
    priceMonthly: 149,
    checkLimit: 100,
    seatLimit: 3,
    videoMaxSeconds: 60,
    historyDays: 30,
  },
}

export const RETENTION_NOTICE =
  'Files, findings and reports are deleted 30 days after an inspection. A minimal approval log (who decided, when, and the file hash) is kept.'

export const MAX_UPLOAD = {
  image: 20 * 1024 * 1024,
  pdf: 20 * 1024 * 1024,
  video: 100 * 1024 * 1024,
}

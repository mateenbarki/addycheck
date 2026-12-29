// The only place the app talks to the network.
//
// Every request carries the Clerk session token as a Bearer token. Errors are
// normalised to ApiError so screens can show the right state.

import type {
  AdminUsage,
  ApprovalState,
  Dashboard,
  InspectionDetail,
  InspectionFilters,
  InspectionList,
  Invitation,
  Me,
  ReferenceDetails,
  Rule,
  RuleInput,
  Settings,
  Team,
  TeamMember,
  UploadTicket,
} from './types'

export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'validation_failed'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'setup_required'
  | 'network_error'
  | 'unknown'

export class ApiError extends Error {
  code: ApiErrorCode
  status: number
  constructor(code: ApiErrorCode, message: string, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

const STATUS_TO_CODE: Record<number, ApiErrorCode> = {
  400: 'validation_failed',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  422: 'validation_failed',
  429: 'rate_limited',
  503: 'setup_required',
}

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')
export const CLERK_PUBLISHABLE_KEY = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? '').trim()
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true'

/** True when the deployment is missing configuration it needs to call the API. */
export const SETUP_REQUIRED = API_BASE_URL === ''

export type TokenProvider = () => Promise<string | null>

let tokenProvider: TokenProvider | null = null

export function setTokenProvider(provider: TokenProvider | null) {
  tokenProvider = provider
}

export function newIdempotencyKey(): string {
  const c = globalThis.crypto
  if (c && 'randomUUID' in c) return c.randomUUID()
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

async function parseError(response: Response): Promise<ApiError> {
  let code: ApiErrorCode = STATUS_TO_CODE[response.status] ?? 'unknown'
  let message = `Request failed (${response.status})`
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } }
    if (body?.error?.code) code = body.error.code as ApiErrorCode
    if (body?.error?.message) message = body.error.message
  } catch {
    // Non-JSON error body: keep the status-based message.
  }
  return new ApiError(code, message, response.status)
}

export interface Api {
  me(): Promise<Me>
  createBrokerage(input: { name: string; orn: string | null }): Promise<Me>
  dashboard(): Promise<Dashboard>
  createUpload(input: { filename: string; mimeType: string; size: number }): Promise<UploadTicket>
  putFile(url: string, file: File, onProgress?: (percent: number) => void): Promise<void>
  createInspection(
    input: { uploadId: string; reference: ReferenceDetails },
    idempotencyKey: string,
  ): Promise<{ id: string; status: string }>
  listInspections(filters: InspectionFilters): Promise<InspectionList>
  getInspection(id: string): Promise<InspectionDetail>
  retryInspection(id: string): Promise<{ id: string; status: string }>
  submitInspection(id: string): Promise<{ id: string; approval: ApprovalState }>
  approveInspection(id: string, comment: string | null): Promise<{ id: string; approval: ApprovalState }>
  rejectInspection(id: string, comment: string): Promise<{ id: string; approval: ApprovalState }>
  reportPdf(id: string): Promise<{ url: string }>
  team(): Promise<Team>
  invite(email: string, role: string): Promise<Invitation>
  revokeInvitation(id: string): Promise<void>
  updateMember(id: string, role: string): Promise<TeamMember>
  removeMember(id: string): Promise<void>
  settings(): Promise<Settings>
  updateSettings(input: {
    brokerage?: { name?: string; orn?: string | null; logoUrl?: string | null }
    profile?: { name?: string; brn?: string | null }
  }): Promise<Settings>
  checkout(): Promise<{ url: string }>
  billingPortal(): Promise<{ url: string }>
  rules(): Promise<Rule[]>
  createRule(input: RuleInput): Promise<Rule>
  updateRule(id: string, input: Partial<RuleInput>): Promise<Rule>
  activateRule(id: string): Promise<Rule>
  retireRule(id: string): Promise<Rule>
  adminUsage(): Promise<AdminUsage>
}

export class HttpApi implements Api {
  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!API_BASE_URL) {
      throw new ApiError('setup_required', 'The API address is not configured for this deployment.')
    }
    const token = tokenProvider ? await tokenProvider() : null
    const headers = new Headers(init.headers)
    headers.set('Accept', 'application/json')
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    if (token) headers.set('Authorization', `Bearer ${token}`)

    let response: Response
    try {
      response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers })
    } catch {
      throw new ApiError(
        'network_error',
        'The Addycheck API could not be reached. Check your connection and try again.',
      )
    }
    if (response.status === 204) return undefined as T
    if (!response.ok) throw await parseError(response)
    try {
      return (await response.json()) as T
    } catch {
      throw new ApiError('unknown', 'The API returned a response that could not be read.')
    }
  }

  me() {
    return this.request<Me>('/me')
  }

  createBrokerage(input: { name: string; orn: string | null }) {
    return this.request<Me>('/brokerages', { method: 'POST', body: JSON.stringify(input) })
  }

  dashboard() {
    return this.request<Dashboard>('/dashboard')
  }

  createUpload(input: { filename: string; mimeType: string; size: number }) {
    return this.request<UploadTicket>('/uploads', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  }

  putFile(url: string, file: File, onProgress?: (percent: number) => void) {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('PUT', url)
      xhr.setRequestHeader('Content-Type', file.type)
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100))
        }
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve()
        else reject(new ApiError('network_error', 'The file could not be uploaded. Try again.', xhr.status))
      }
      xhr.onerror = () =>
        reject(new ApiError('network_error', 'The file could not be uploaded. Try again.'))
      xhr.send(file)
    })
  }

  createInspection(input: { uploadId: string; reference: ReferenceDetails }, idempotencyKey: string) {
    return this.request<{ id: string; status: string }>('/inspections', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(input),
    })
  }

  listInspections(filters: InspectionFilters) {
    const params = new URLSearchParams()
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
    })
    const query = params.toString()
    return this.request<InspectionList>(`/inspections${query ? `?${query}` : ''}`)
  }

  getInspection(id: string) {
    return this.request<InspectionDetail>(`/inspections/${encodeURIComponent(id)}`)
  }

  retryInspection(id: string) {
    return this.request<{ id: string; status: string }>(
      `/inspections/${encodeURIComponent(id)}/retry`,
      { method: 'POST' },
    )
  }

  submitInspection(id: string) {
    return this.request<{ id: string; approval: ApprovalState }>(
      `/inspections/${encodeURIComponent(id)}/submit`,
      { method: 'POST' },
    )
  }

  approveInspection(id: string, comment: string | null) {
    return this.request<{ id: string; approval: ApprovalState }>(
      `/inspections/${encodeURIComponent(id)}/approve`,
      { method: 'POST', body: JSON.stringify({ comment }) },
    )
  }

  rejectInspection(id: string, comment: string) {
    return this.request<{ id: string; approval: ApprovalState }>(
      `/inspections/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: JSON.stringify({ comment }) },
    )
  }

  reportPdf(id: string) {
    return this.request<{ url: string }>(`/inspections/${encodeURIComponent(id)}/report.pdf`)
  }

  team() {
    return this.request<Team>('/team')
  }

  invite(email: string, role: string) {
    return this.request<Invitation>('/team/invitations', {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    })
  }

  revokeInvitation(id: string) {
    return this.request<void>(`/team/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  updateMember(id: string, role: string) {
    return this.request<TeamMember>(`/team/members/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    })
  }

  removeMember(id: string) {
    return this.request<void>(`/team/members/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  settings() {
    return this.request<Settings>('/settings')
  }

  updateSettings(input: {
    brokerage?: { name?: string; orn?: string | null; logoUrl?: string | null }
    profile?: { name?: string; brn?: string | null }
  }) {
    return this.request<Settings>('/settings', { method: 'PATCH', body: JSON.stringify(input) })
  }

  checkout() {
    return this.request<{ url: string }>('/billing/checkout', { method: 'POST' })
  }

  billingPortal() {
    return this.request<{ url: string }>('/billing/portal', { method: 'POST' })
  }

  rules() {
    return this.request<{ rules: Rule[] }>('/admin/rules').then((r) => r.rules)
  }

  createRule(input: RuleInput) {
    return this.request<Rule>('/admin/rules', { method: 'POST', body: JSON.stringify(input) })
  }

  updateRule(id: string, input: Partial<RuleInput>) {
    return this.request<Rule>(`/admin/rules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
  }

  activateRule(id: string) {
    return this.request<Rule>(`/admin/rules/${encodeURIComponent(id)}/activate`, { method: 'POST' })
  }

  retireRule(id: string) {
    return this.request<Rule>(`/admin/rules/${encodeURIComponent(id)}/retire`, { method: 'POST' })
  }

  adminUsage() {
    return this.request<AdminUsage>('/admin/usage')
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return 'Something went wrong. Try again.'
}

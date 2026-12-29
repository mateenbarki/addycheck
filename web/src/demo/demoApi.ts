// In-memory implementation of the API interface used only when
// VITE_DEMO_MODE=true. It exists so the interface can be reviewed without a
// backend; every screen shows the "Sample data" banner.

import { ApiError, type Api } from '../lib/api'
import type {
  ApprovalState,
  InspectionDetail,
  InspectionFilters,
  InspectionSummary,
  ReferenceDetails,
  Rule,
  RuleInput,
  TeamMember,
} from '../lib/types'
import {
  SAMPLE_ADMIN_USAGE,
  SAMPLE_AD_URL,
  SAMPLE_INSPECTIONS,
  SAMPLE_RULES,
  SAMPLE_SETTINGS,
  SAMPLE_TEAM,
  SAMPLE_USAGE,
} from './sample'

const wait = (ms = 220) => new Promise((resolve) => setTimeout(resolve, ms))

const STAGES: { key: string; label: string; until: number }[] = [
  { key: 'validating', label: 'Checking the file', until: 1500 },
  { key: 'extracting', label: 'Extracting text and frames', until: 3500 },
  { key: 'analysing', label: 'Analysing the advertisement', until: 6500 },
  { key: 'matching', label: 'Comparing with your details', until: 8000 },
  { key: 'rules', label: 'Reviewing evidence against rules', until: 9500 },
  { key: 'report', label: 'Building the report', until: 10500 },
]

interface Running {
  startedAt: number
  fileName: string
  fileType: 'image' | 'pdf' | 'video'
  sizeBytes: number
  reference: ReferenceDetails
}

function summaryOf(detail: InspectionDetail): InspectionSummary {
  return {
    id: detail.id,
    fileName: detail.file?.name ?? 'Unknown file',
    fileType: detail.file?.type ?? 'image',
    result: detail.result,
    approval: detail.approval.state,
    submitter: { id: 'u_1', name: 'Aisha Khan' },
    createdAt: detail.createdAt,
    thumbnailUrl: detail.file?.thumbnailUrl ?? null,
  }
}

export function createDemoApi(): Api {
  const inspections = new Map<string, InspectionDetail>(
    SAMPLE_INSPECTIONS.map((item) => [item.id, structuredClone(item)]),
  )
  const running = new Map<string, Running>()
  const team = structuredClone(SAMPLE_TEAM)
  const settings = structuredClone(SAMPLE_SETTINGS)
  const rules = structuredClone(SAMPLE_RULES)
  let usage = structuredClone(SAMPLE_USAGE)
  let counter = 0
  // Uploads are remembered so the processing screen can show the real file name.
  const lastUpload = new Map<
    string,
    { name: string; type: 'image' | 'pdf' | 'video'; mimeType: string; size: number }
  >()

  function advance(id: string) {
    const job = running.get(id)
    const detail = inspections.get(id)
    if (!job || !detail) return
    const elapsed = Date.now() - job.startedAt
    if (elapsed < 10500) {
      const stage = STAGES.find((s) => elapsed < s.until) ?? STAGES[STAGES.length - 1]
      detail.status = 'processing'
      detail.stage = stage.key as InspectionDetail['stage']
      detail.stageLabel = stage.label
      return
    }
    running.delete(id)
    const template = SAMPLE_INSPECTIONS[0]
    const completed = structuredClone(template)
    completed.id = id
    completed.createdAt = new Date(job.startedAt).toISOString()
    completed.completedAt = new Date().toISOString()
    completed.reference = job.reference
    completed.file = {
      name: job.fileName,
      mimeType:
        job.fileType === 'image' ? 'image/jpeg' : job.fileType === 'pdf' ? 'application/pdf' : 'video/mp4',
      type: job.fileType,
      sizeBytes: job.sizeBytes,
      pages: job.fileType === 'pdf' ? 2 : null,
      durationSeconds: job.fileType === 'video' ? 38 : null,
      url: job.fileType === 'video' ? '' : SAMPLE_AD_URL,
      thumbnailUrl: SAMPLE_AD_URL,
    }
    completed.stage = null
    completed.stageLabel = null
    completed.audit = completed.audit.map((event) => ({
      ...event,
      at: completed.createdAt,
    }))
    inspections.set(id, completed)
    usage = { ...usage, used: Math.min(usage.used + 1, usage.limit), percent: Math.min(usage.percent + 1, 100) }
  }

  const readMe = () => ({
    user: {
      id: 'u_1',
      email: settings.profile.email,
      name: settings.profile.name,
      brn: settings.profile.brn,
    },
    brokerage: settings.brokerage,
    role: 'owner' as const,
    permissions: [],
    usage,
  })

  return {
    async me() {
      await wait(120)
      return readMe()
    },

    async createBrokerage(input) {
      await wait(200)
      settings.brokerage = { ...settings.brokerage, name: input.name, orn: input.orn }
      return readMe()
    },

    async dashboard() {
      await wait(150)
      const all = [...inspections.values()]
      return {
        counts: {
          inspections: all.length,
          issuesDetected: all.filter((i) => i.result === 'high_risk' || i.result === 'needs_review').length,
          needsReview: all.filter((i) => i.approval.state === 'pending').length,
          noIssues: all.filter((i) => i.result === 'no_issues').length,
        },
        usage,
        recent: all
          .flatMap((detail) =>
            detail.audit.map((event) => ({
              id: `${detail.id}-${event.id}`,
              inspectionId: detail.id,
              fileName: detail.file?.name ?? 'Inspection',
              action: event.action,
              actorName: event.actorName,
              message: event.comment ?? '',
              at: event.at,
            })),
          )
          .sort((a, b) => b.at.localeCompare(a.at))
          .slice(0, 6),
      }
    },

    async createUpload(input) {
      await wait(160)
      counter += 1
      const uploadId = `up_demo_${counter}`
      lastUpload.set(uploadId, {
        name: input.filename,
        mimeType: input.mimeType,
        size: input.size,
        type: input.mimeType.startsWith('video/')
          ? 'video'
          : input.mimeType === 'application/pdf'
            ? 'pdf'
            : 'image',
      })
      return { uploadId, uploadUrl: `demo://upload/${counter}` }
    },

    async putFile(_url, _file, onProgress) {
      for (let percent = 10; percent <= 100; percent += 15) {
        await wait(70)
        onProgress?.(Math.min(percent, 100))
      }
    },

    async createInspection(input, _key) {
      await wait(200)
      counter += 1
      const id = `ins_demo_${counter}`
      const file = lastUpload.get(input.uploadId)
      const fileName = file?.name ?? 'advertisement.jpg'
      const fileType = file?.type ?? 'image'
      const detail: InspectionDetail = {
        id,
        status: 'processing',
        stage: 'validating',
        stageLabel: 'Checking the file',
        result: null,
        error: null,
        file: {
          name: fileName,
          mimeType: file?.mimeType ?? 'image/jpeg',
          type: fileType,
          sizeBytes: file?.size ?? 0,
          pages: null,
          durationSeconds: null,
          url: fileType === 'video' ? '' : SAMPLE_AD_URL,
          thumbnailUrl: SAMPLE_AD_URL,
        },
        reference: input.reference,
        findings: [],
        checks: { passed: [], notCompleted: [] },
        approval: { state: 'not_submitted', comment: null, decidedBy: null, decidedAt: null },
        audit: [
          {
            id: 'ae_new',
            actorName: settings.profile.name,
            action: 'inspection.created',
            comment: null,
            at: new Date().toISOString(),
          },
        ],
        createdAt: new Date().toISOString(),
        completedAt: null,
        actions: { canRetry: false, canSubmit: false, canApprove: false, canReject: false },
      }
      inspections.set(id, detail)
      running.set(id, {
        startedAt: Date.now(),
        fileName,
        fileType,
        sizeBytes: file?.size ?? 0,
        reference: input.reference,
      })
      return { id, status: 'queued' }
    },

    async listInspections(filters: InspectionFilters) {
      await wait(180)
      let items = [...inspections.values()]
      if (filters.search) {
        const needle = filters.search.toLowerCase()
        items = items.filter(
          (item) =>
            (item.file?.name ?? '').toLowerCase().includes(needle) ||
            (item.reference.permitNumber ?? '').toLowerCase().includes(needle),
        )
      }
      if (filters.result) items = items.filter((item) => item.result === filters.result)
      if (filters.approval) items = items.filter((item) => item.approval.state === filters.approval)
      if (filters.type) items = items.filter((item) => item.file?.type === filters.type)
      if (filters.from) items = items.filter((item) => item.createdAt >= filters.from!)
      if (filters.to) items = items.filter((item) => item.createdAt <= `${filters.to}T23:59:59.999Z`)
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      const pageSize = 10
      const page = filters.page ?? 1
      const start = (page - 1) * pageSize
      return {
        items: items.slice(start, start + pageSize).map(summaryOf),
        page,
        pageSize,
        total: items.length,
        totalPages: Math.max(Math.ceil(items.length / pageSize), 1),
        submitters: team.members.map((member) => ({ id: member.userId, name: member.name })),
      }
    },

    async getInspection(id) {
      await wait(120)
      advance(id)
      const detail = inspections.get(id)
      if (!detail) throw new ApiError('not_found', 'That inspection does not exist.', 404)
      return structuredClone(detail)
    },

    async retryInspection(id) {
      await wait(180)
      const detail = inspections.get(id)
      if (!detail) throw new ApiError('not_found', 'That inspection does not exist.', 404)
      detail.status = 'processing'
      detail.error = null
      detail.stage = 'validating'
      detail.stageLabel = 'Checking the file'
      detail.audit.push({
        id: `ae_${Date.now()}`,
        actorName: settings.profile.name,
        action: 'inspection.retried',
        comment: null,
        at: new Date().toISOString(),
      })
      running.set(id, {
        startedAt: Date.now(),
        fileName: detail.file?.name ?? 'advertisement.jpg',
        fileType: detail.file?.type ?? 'image',
        sizeBytes: detail.file?.sizeBytes ?? 0,
        reference: detail.reference,
      })
      return { id, status: 'queued' }
    },

    async submitInspection(id) {
      await wait(160)
      const detail = inspections.get(id)
      if (!detail) throw new ApiError('not_found', 'That inspection does not exist.', 404)
      detail.approval = { ...detail.approval, state: 'pending' }
      detail.audit.push({
        id: `ae_${Date.now()}`,
        actorName: settings.profile.name,
        action: 'inspection.submitted',
        comment: null,
        at: new Date().toISOString(),
      })
      return { id, approval: 'pending' }
    },

    async approveInspection(id, comment) {
      await wait(160)
      const detail = inspections.get(id)
      if (!detail) throw new ApiError('not_found', 'That inspection does not exist.', 404)
      if (!comment && detail.result !== 'no_issues') {
        throw new ApiError(
          'validation_failed',
          'A comment is required to approve an advertisement with issues.',
          422,
        )
      }
      detail.approval = {
        state: 'approved',
        comment: comment ?? null,
        decidedBy: settings.profile.name,
        decidedAt: new Date().toISOString(),
      }
      detail.audit.push({
        id: `ae_${Date.now()}`,
        actorName: settings.profile.name,
        action: 'inspection.approved',
        comment: comment ?? null,
        at: new Date().toISOString(),
      })
      return { id, approval: 'approved' as ApprovalState }
    },

    async rejectInspection(id, comment) {
      await wait(160)
      const detail = inspections.get(id)
      if (!detail) throw new ApiError('not_found', 'That inspection does not exist.', 404)
      if (!comment?.trim()) {
        throw new ApiError('validation_failed', 'A comment is required to reject an advertisement.', 422)
      }
      detail.approval = {
        state: 'rejected',
        comment,
        decidedBy: settings.profile.name,
        decidedAt: new Date().toISOString(),
      }
      detail.audit.push({
        id: `ae_${Date.now()}`,
        actorName: settings.profile.name,
        action: 'inspection.rejected',
        comment,
        at: new Date().toISOString(),
      })
      return { id, approval: 'rejected' as ApprovalState }
    },

    async reportPdf() {
      await wait(120)
      throw new ApiError(
        'setup_required',
        'The PDF is produced by the API. It is not available in sample data.',
        503,
      )
    },

    async team() {
      await wait(150)
      return structuredClone(team)
    },

    async invite(email, role) {
      await wait(180)
      if (team.members.length + team.invitations.length >= team.seats.limit) {
        throw new ApiError(
          'conflict',
          `Your ${settings.plan.name} plan includes ${team.seats.limit} seats, including pending invitations. Remove a member or an invitation first.`,
          409,
        )
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        throw new ApiError('validation_failed', 'Enter a valid email address.', 422)
      }
      const invitation = {
        id: `inv_${Date.now()}`,
        email,
        role: role as TeamMember['role'],
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 14 * 864e5).toISOString(),
      }
      team.invitations.push(invitation)
      team.seats.used = team.members.length + team.invitations.length
      return invitation
    },

    async revokeInvitation(id) {
      await wait(120)
      team.invitations = team.invitations.filter((invitation) => invitation.id !== id)
      team.seats.used = team.members.length + team.invitations.length
    },

    async updateMember(id, role) {
      await wait(140)
      const member = team.members.find((item) => item.id === id)
      if (!member) throw new ApiError('not_found', 'That member does not exist.', 404)
      if (member.role === 'owner') {
        throw new ApiError('forbidden', 'The owner role cannot be changed here.', 403)
      }
      member.role = role as TeamMember['role']
      return { ...member }
    },

    async removeMember(id) {
      await wait(140)
      const member = team.members.find((item) => item.id === id)
      if (!member) throw new ApiError('not_found', 'That member does not exist.', 404)
      if (member.role === 'owner') {
        throw new ApiError('validation_failed', 'The last owner cannot be removed.', 422)
      }
      team.members = team.members.filter((item) => item.id !== id)
      team.seats.used = team.members.length + team.invitations.length
    },

    async settings() {
      await wait(130)
      return { ...structuredClone(settings), usage }
    },

    async updateSettings(input) {
      await wait(160)
      if (input.brokerage) {
        settings.brokerage = { ...settings.brokerage, ...input.brokerage }
      }
      if (input.profile) {
        settings.profile = { ...settings.profile, ...input.profile }
      }
      return { ...structuredClone(settings), usage }
    },

    async checkout() {
      throw new ApiError(
        'setup_required',
        'Billing is not connected in sample data. Add a payment provider to the API to enable checkout.',
        503,
      )
    },

    async billingPortal() {
      throw new ApiError(
        'setup_required',
        'Billing is not connected in sample data. Add a payment provider to the API to enable the portal.',
        503,
      )
    },

    async rules() {
      await wait(150)
      return structuredClone(rules)
    },

    async createRule(input: RuleInput) {
      await wait(180)
      const rule: Rule = {
        ...input,
        id: `r_${Date.now()}`,
        status: 'draft',
        version: 1,
        updatedAt: new Date().toISOString(),
      }
      rules.unshift(rule)
      return structuredClone(rule)
    },

    async updateRule(id, input) {
      await wait(180)
      const index = rules.findIndex((rule) => rule.id === id)
      if (index === -1) throw new ApiError('not_found', 'That rule does not exist.', 404)
      const updated: Rule = {
        ...rules[index],
        ...input,
        status: 'draft',
        version: rules[index].version + 1,
        updatedAt: new Date().toISOString(),
      }
      rules[index] = updated
      return structuredClone(updated)
    },

    async activateRule(id) {
      await wait(160)
      const rule = rules.find((item) => item.id === id)
      if (!rule) throw new ApiError('not_found', 'That rule does not exist.', 404)
      if (!rule.sourceUrl || !rule.reviewer || !rule.lastReviewed) {
        throw new ApiError(
          'validation_failed',
          'A rule cannot be activated without a source URL, a reviewer and a review date.',
          422,
        )
      }
      rule.status = 'active'
      rule.updatedAt = new Date().toISOString()
      return structuredClone(rule)
    },

    async retireRule(id) {
      await wait(160)
      const rule = rules.find((item) => item.id === id)
      if (!rule) throw new ApiError('not_found', 'That rule does not exist.', 404)
      rule.status = 'retired'
      rule.updatedAt = new Date().toISOString()
      return structuredClone(rule)
    },

    async adminUsage() {
      await wait(150)
      return structuredClone(SAMPLE_ADMIN_USAGE)
    },
  }
}

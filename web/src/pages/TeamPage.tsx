import { useState } from 'react'
import { errorMessage } from '../lib/api'
import { api } from '../lib/client'
import { useAsync } from '../lib/useAsync'
import { useMe } from '../app/MeProvider'
import { ASSIGNABLE_ROLES, can, ROLE_LABEL } from '../lib/constants'
import { formatDate } from '../lib/format'
import type { Role, Team } from '../lib/types'
import { PageHeader, Card, CardHeader } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Field, Select, TextInput } from '../components/ui/Field'
import { Alert, EmptyState, ErrorState, LoadingBlock, PermissionDenied } from '../components/ui/States'
import { Badge } from '../components/ui/Badge'
import { Modal } from '../components/ui/Modal'
import { IconPlus, IconX } from '../components/ui/icons'

export default function TeamPage() {
  const { role, me } = useMe()
  const { data, loading, error, reload } = useAsync<Team>(() => api.team(), [])
  const mayManage = can(role, 'team.manage')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<Role>('agent')
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null)

  if (!can(role, 'team.view')) return <PermissionDenied />

  const seatsFull = data ? data.seats.used >= data.seats.limit : false

  async function invite(event: React.FormEvent) {
    event.preventDefault()
    setActionError(null)
    setBusy('invite')
    try {
      await api.invite(inviteEmail.trim(), inviteRole)
      setInviteOpen(false)
      setInviteEmail('')
      setInviteRole('agent')
      reload()
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function changeRole(memberId: string, nextRole: string) {
    setBusy(memberId)
    setActionError(null)
    try {
      await api.updateMember(memberId, nextRole)
      reload()
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function revoke(invitationId: string) {
    setBusy(invitationId)
    setActionError(null)
    try {
      await api.revokeInvitation(invitationId)
      reload()
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function removeMember() {
    if (!removeTarget) return
    setBusy(removeTarget.id)
    setActionError(null)
    try {
      await api.removeMember(removeTarget.id)
      setRemoveTarget(null)
      reload()
    } catch (cause) {
      setActionError(errorMessage(cause))
      setRemoveTarget(null)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <PageHeader
        title="Team"
        description="People with access to this brokerage workspace."
        actions={
          mayManage ? (
            <Button
              icon={<IconPlus size={16} />}
              onClick={() => {
                setActionError(null)
                setInviteOpen(true)
              }}
              disabled={seatsFull}
            >
              Invite member
            </Button>
          ) : undefined
        }
      />

      {loading && !data && <LoadingBlock label="Loading the team" />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {actionError && (
        <div className="mb-4">
          <Alert tone="error">{actionError}</Alert>
        </div>
      )}

      {data && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="p-4">
              <p className="text-[13px] font-medium text-muted">Seats</p>
              <p className="mt-1 text-[24px] font-semibold leading-8 text-ink">
                {data.seats.used} of {data.seats.limit} used
              </p>
              <p className="mt-1 text-[12px] text-muted">
                Pending invitations count towards the seat limit.
              </p>
              {seatsFull && (
                <p className="mt-2 text-[12px] font-medium text-review">
                  All seats are in use. Remove a member or an invitation to free one.
                </p>
              )}
            </Card>
            <Card className="p-4">
              <p className="text-[13px] font-medium text-muted">Your role</p>
              <p className="mt-1 text-[15px] font-semibold text-ink">{role ? ROLE_LABEL[role] : '—'}</p>
              <p className="mt-1 text-[12px] text-muted">
                {mayManage
                  ? 'You can invite people, change roles and remove members.'
                  : 'Managers and the owner manage the team.'}
              </p>
            </Card>
          </div>

          <Card>
            <CardHeader title={`Members (${data.members.length})`} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px]">
                <thead className="border-b border-line bg-canvas">
                  <tr>
                    <th scope="col" className="table-head">
                      Name
                    </th>
                    <th scope="col" className="table-head">
                      Email
                    </th>
                    <th scope="col" className="table-head">
                      Role
                    </th>
                    <th scope="col" className="table-head">
                      Joined
                    </th>
                    <th scope="col" className="table-head">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.members.map((member) => {
                    const isSelf = member.userId === me?.user.id
                    const editable = mayManage && member.role !== 'owner' && !isSelf
                    return (
                      <tr key={member.id}>
                        <td className="table-cell font-medium">
                          {member.name}
                          {isSelf && <span className="ml-1.5 text-[12px] text-muted">(you)</span>}
                        </td>
                        <td className="table-cell text-muted">{member.email}</td>
                        <td className="table-cell">
                          {editable ? (
                            <Select
                              aria-label={`Role for ${member.name}`}
                              value={member.role}
                              disabled={busy === member.id}
                              onChange={(event) => void changeRole(member.id, event.target.value)}
                              className="h-9 w-36 py-1"
                            >
                              {ASSIGNABLE_ROLES.map((option) => (
                                <option key={option} value={option}>
                                  {ROLE_LABEL[option]}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <Badge tone={member.role === 'owner' ? 'brand' : 'neutral'}>
                              {ROLE_LABEL[member.role]}
                            </Badge>
                          )}
                        </td>
                        <td className="table-cell text-muted">{formatDate(member.joinedAt)}</td>
                        <td className="table-cell text-right">
                          {mayManage && member.role !== 'owner' && !isSelf && (
                            <Button
                              variant="quiet"
                              size="sm"
                              onClick={() => setRemoveTarget({ id: member.id, name: member.name })}
                            >
                              Remove
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader title={`Pending invitations (${data.invitations.length})`} />
            {data.invitations.length === 0 ? (
              <EmptyState
                title="No pending invitations"
                description={
                  mayManage
                    ? 'Invite a manager or agent and they will appear here until they accept.'
                    : 'Invitations sent by the owner or a manager appear here.'
                }
              />
            ) : (
              <ul className="divide-y divide-line">
                {data.invitations.map((invitation) => (
                  <li
                    key={invitation.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-ink">{invitation.email}</p>
                      <p className="text-[12px] text-muted">
                        {ROLE_LABEL[invitation.role]} · sent {formatDate(invitation.createdAt)} ·
                        expires {formatDate(invitation.expiresAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="review">Pending</Badge>
                      {mayManage && (
                        <IconButton
                          label={`Revoke invitation for ${invitation.email}`}
                          onClick={() => void revoke(invitation.id)}
                          disabled={busy === invitation.id}
                        >
                          <IconX size={15} />
                        </IconButton>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite a member"
        description="They receive an email invitation. Pending invitations count towards your seats."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              form="invite-form"
              loading={busy === 'invite'}
              disabled={!inviteEmail.trim()}
            >
              Send invitation
            </Button>
          </>
        }
      >
        <form id="invite-form" onSubmit={invite} className="space-y-3">
          {actionError && <Alert tone="error">{actionError}</Alert>}
          <Field label="Work email" htmlFor="invite-email">
            <TextInput
              id="invite-email"
              type="email"
              required
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              autoComplete="email"
            />
          </Field>
          <Field label="Role" htmlFor="invite-role">
            <Select
              id="invite-role"
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as Role)}
            >
              {ASSIGNABLE_ROLES.map((option) => (
                <option key={option} value={option}>
                  {ROLE_LABEL[option]}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </Modal>

      <Modal
        open={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        title={`Remove ${removeTarget?.name ?? 'member'}?`}
        description="They lose access to this brokerage immediately. Their past inspections and decisions stay in the audit log."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={() => void removeMember()} loading={busy === removeTarget?.id}>
              Remove member
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted">
          This cannot be undone from this screen. You can invite them again later if a seat is free.
        </p>
      </Modal>
    </>
  )
}

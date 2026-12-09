import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../../api/client'
import Modal from '../../../components/Modal/Modal'
import EmptyState from '../../../components/EmptyState/EmptyState'
import type { AvatarsResponse } from '../../profile/types'
import type { FleetResponse, Role } from '../../../api/types'
import type { AdminUser, ToolClassesResponse } from '../types'
import shared from '../shared.module.css'
import styles from './UserDetailModal.module.css'
import Status from '../../../components/Status/Status'
import Loading from '../../../components/Loading/Loading'

export interface UserDetailModalProps {
  userId: number | null
  onClose: () => void
  /** The signed-in principal's own id — a superuser cannot delete/demote themselves into lockout server-side, but the UI hides the delete action on its own row too. */
  ownId: number | null
}

const ROLES: Role[] = ['user', 'operator', 'superuser']

function formatDate(iso: string | null): string {
  if (!iso) return 'never'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** Admin → Users → a row's Manage. Every capability from the Users endpoint table in one modal. */
export default function UserDetailModal({ userId, onClose, ownId }: UserDetailModalProps) {
  const queryClient = useQueryClient()
  const open = userId !== null

  const detail = useQuery({
    queryKey: ['admin', 'users', userId],
    queryFn: () => api.get<AdminUser>(`/api/users/${userId}`),
    enabled: open,
  })
  const avatars = useQuery({ queryKey: ['avatars'], queryFn: () => api.get<AvatarsResponse>('/api/avatars'), enabled: open, staleTime: Infinity })
  const toolClasses = useQuery({ queryKey: ['tool-classes'], queryFn: () => api.get<ToolClassesResponse>('/api/tool-classes'), enabled: open, staleTime: Infinity })
  const fleet = useQuery({ queryKey: ['fleet'], queryFn: () => api.get<FleetResponse>('/api/fleet'), enabled: open })

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('user')
  const [avatar, setAvatar] = useState<string | null>(null)
  const [disabled, setDisabled] = useState(false)
  const [profile, setProfile] = useState('')
  const [hosts, setHosts] = useState<string[]>([])
  const [newPassword, setNewPassword] = useState('')
  const [patLabel, setPatLabel] = useState('')
  const [justCreatedToken, setJustCreatedToken] = useState<string | null>(null)
  const [deleteArmed, setDeleteArmed] = useState(false)

  useEffect(() => {
    if (detail.data) {
      setUsername(detail.data.username)
      setEmail(detail.data.email ?? '')
      setRole(detail.data.role)
      setAvatar(detail.data.avatar)
      setDisabled(detail.data.disabled)
      setProfile(detail.data.capability_profile ?? '')
      setHosts(detail.data.hosts ?? [])
    }
  }, [detail.data])

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId] })
  }

  const saveIdentity = useMutation({
    mutationFn: () => api.patch<AdminUser>(`/api/users/${userId}`, { username: username.trim(), email: email.trim() || null, role, avatar, disabled }),
    onSuccess: invalidate,
  })
  const saveProfile = useMutation({
    mutationFn: () => api.put(`/api/users/${userId}/profile`, { capability_profile: profile || null }),
    onSuccess: invalidate,
  })
  const saveHosts = useMutation({
    mutationFn: () => api.put(`/api/users/${userId}/hosts`, { hosts }),
    onSuccess: invalidate,
  })
  const resetPassword = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>(`/api/users/${userId}/password`, { new_password: newPassword }),
    onSuccess: () => setNewPassword(''),
  })
  const resetTotp = useMutation({
    mutationFn: () => api.delete<{ ok: boolean }>(`/api/users/${userId}/totp`),
    onSuccess: invalidate,
  })
  const createPat = useMutation({
    mutationFn: () => api.post<{ token: string }>(`/api/users/${userId}/pats`, patLabel.trim() ? { label: patLabel.trim() } : {}),
    onSuccess: (res) => {
      setJustCreatedToken(res.token)
      setPatLabel('')
      invalidate()
    },
  })
  const revokePat = useMutation({
    mutationFn: (pid: number) => api.delete<{ ok: boolean }>(`/api/users/${userId}/pats/${pid}`),
    onSuccess: invalidate,
  })
  const deleteUser = useMutation({
    mutationFn: () => api.delete<{ ok: boolean }>(`/api/users/${userId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
      handleClose()
    },
  })

  function handleClose() {
    setJustCreatedToken(null)
    setDeleteArmed(false)
    onClose()
  }

  function toggleHost(id: string) {
    setHosts((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]))
  }

  return (
    <Modal open={open} onClose={handleClose} title={detail.data?.username ?? 'User'} width={560}>

      {detail.isLoading && <Loading className={shared.loading}>Loading…</Loading>}
      {detail.isError && <EmptyState title="Could not load this user" message="Something went wrong. Reload to try again." />}

      {detail.data && (
        <div className={styles.body}>
          {/* Identity */}
          <div className={shared.card}>
            <div className={shared.cardTitle}>Identity</div>
            {saveIdentity.isError && (
              <div className={shared.errorBox}>{saveIdentity.error instanceof ApiError ? saveIdentity.error.message : 'Could not save.'}</div>
            )}
            <div className={styles.fieldRow}>
              <label className={`${shared.field} ${styles.grow}`}>
                <span className={shared.fieldLabel}>Username</span>
                <input type="text" className={shared.input} value={username} onChange={(e) => setUsername(e.target.value)} />
              </label>
              <label className={`${shared.field} ${styles.grow}`}>
                <span className={shared.fieldLabel}>Email</span>
                <input type="email" className={shared.input} value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
            </div>
            <div className={`${styles.fieldRow} ${styles.spaced}`}>
              <label className={`${shared.field} ${styles.fixed}`}>
                <span className={shared.fieldLabel}>Role</span>
                <select className={shared.input} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label className={`${shared.check} ${styles.disabledCheck}`}>
                <input type="checkbox" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />
                Disabled
              </label>
            </div>
            {avatars.data && (
              <div className={`${styles.avatars} ${styles.spaced}`}>
                {avatars.data.avatars.map((a) => (
                  <button key={a} type="button" onClick={() => setAvatar(a)} className={styles.avatar} aria-pressed={avatar === a}>
                    <img src={`/assets/${a}.png`} alt="" />
                  </button>
                ))}
              </div>
            )}
            <div className={shared.actions}>
              <button type="button" className={shared.btnSmall} onClick={() => saveIdentity.mutate()} disabled={saveIdentity.isPending}>
                {saveIdentity.isPending ? 'Saving…' : 'Save identity'}
              </button>
            </div>
          </div>

          {/* Capability profile */}
          {toolClasses.data && (
            <div className={shared.card}>
              <div className={shared.cardTitle}>Capability profile</div>
              <div className={styles.inline}>
                <select className={`${shared.input} ${styles.w220}`} value={profile} onChange={(e) => setProfile(e.target.value)}>
                  <option value="">default</option>
                  {Object.keys(toolClasses.data.profiles).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <button type="button" className={shared.btnSmall} onClick={() => saveProfile.mutate()} disabled={saveProfile.isPending}>
                  {saveProfile.isPending ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          )}

          {/* Host scope */}
          {role === 'user' && (
            <div className={`${shared.card} kc-reveal`}>
              <div className={shared.cardTitle}>Host scope</div>
              <div className={shared.checkList}>
                {fleet.data?.agents.map((a) => (
                  <label key={a.agent_id} className={shared.check}>
                    <input type="checkbox" checked={hosts.includes(a.agent_id)} onChange={() => toggleHost(a.agent_id)} />
                    {a.agent_id}
                  </label>
                ))}
              </div>
              <div className={shared.actions}>
                <button type="button" className={shared.btnSmall} onClick={() => saveHosts.mutate()} disabled={saveHosts.isPending}>
                  {saveHosts.isPending ? 'Saving…' : 'Save host scope'}
                </button>
              </div>
            </div>
          )}

          {/* Password + 2FA */}
          <div className={shared.card}>
            <div className={shared.cardTitle}>Password &amp; two-factor</div>
            {resetPassword.isSuccess && <div className={shared.okBox}>Password reset.</div>}
            <div className={styles.inline}>
              <input
                type="password"
                className={`${shared.input} ${styles.w200}`}
                aria-label="New password"
                placeholder="new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <button type="button" className={shared.btnSmall} onClick={() => resetPassword.mutate()} disabled={!newPassword || resetPassword.isPending}>
                {resetPassword.isPending ? 'Resetting…' : 'Reset password'}
              </button>
              {detail.data.totp_enabled && (
                <button type="button" className={shared.btnSmall} onClick={() => resetTotp.mutate()} disabled={resetTotp.isPending}>
                  {resetTotp.isPending ? 'Resetting…' : 'Reset two-factor'}
                </button>
              )}
            </div>
            <p className={`${shared.help} ${styles.note}`}>
              Two-factor: {detail.data.totp_enabled ? 'enabled' : 'disabled'}
            </p>
          </div>

          {/* PATs */}
          <div className={shared.card}>
            <div className={shared.cardTitle}>Personal access tokens</div>
            {justCreatedToken ? (
              <>
                <div className={shared.okBox}>This token will not be shown again. Copy it now.</div>
                <input type="text" readOnly className={shared.input} value={justCreatedToken} onFocus={(e) => e.currentTarget.select()} />
                <div className={shared.actions}>
                  <button type="button" className={shared.btnSmall} onClick={() => setJustCreatedToken(null)}>
                    Done
                  </button>
                </div>
              </>
            ) : (
              <div className={styles.inline}>
                <input
                  type="text"
                  className={`${shared.input} ${styles.w200}`}
                  aria-label="Token label"
                  placeholder="label (optional)"
                  value={patLabel}
                  onChange={(e) => setPatLabel(e.target.value)}
                />
                <button type="button" className={shared.btnSmall} onClick={() => createPat.mutate()} disabled={createPat.isPending}>
                  {createPat.isPending ? 'Creating…' : 'New token'}
                </button>
              </div>
            )}
            {(detail.data.pats?.length ?? 0) > 0 && (
              <div className={`${shared.table} ${styles.spaced}`}>
                {detail.data.pats!.map((p) => (
                  <div key={p.id} className={shared.tableRow}>
                    <div className={shared.tableMeta}>
                      <div className={shared.tableLabel}>{p.label || `token #${p.id}`}</div>
                      <div className={shared.tableSub}>
                        created {formatDate(p.created_at)} · last used {formatDate(p.last_used)}
                      </div>
                    </div>
                    {p.revoked ? (
                      <Status tone="neutral">Revoked</Status>
                    ) : (
                      <button type="button" className={shared.btnDanger} onClick={() => revokePat.mutate(p.id)} disabled={revokePat.isPending}>
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Delete */}
          {userId !== ownId && (
            <div className={shared.card}>
              <div className={shared.cardTitle}>Delete user</div>
              {deleteUser.isError && (
                <div className={shared.errorBox}>{deleteUser.error instanceof ApiError ? deleteUser.error.message : 'Could not delete this user.'}</div>
              )}
              {deleteArmed ? (
                <div className={`${shared.actions} ${styles.flushActions} kc-reveal`}>
                  <button type="button" className="ts-btn ts-btn--ghost" onClick={() => setDeleteArmed(false)}>
                    Cancel
                  </button>
                  <button type="button" className={shared.btnDanger} onClick={() => deleteUser.mutate()} disabled={deleteUser.isPending}>
                    {deleteUser.isPending ? 'Deleting…' : `Delete ${detail.data.username} for good`}
                  </button>
                </div>
              ) : (
                <button type="button" className={shared.btnDanger} onClick={() => setDeleteArmed(true)}>
                  Delete user
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

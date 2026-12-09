import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import Page from '../../components/Page/Page'
import Panel from '../../components/Panel/Panel'
import Status from '../../components/Status/Status'
import KeyValueRow from '../../components/KeyValueRow/KeyValueRow'
import EmptyState from '../../components/EmptyState/EmptyState'
import { initialsOf, roleLabel } from '../../components/format'
import type { DiscordMeStatus, Pat, ProfileMe, SessionRow } from './types'
import PasswordModal from './PasswordModal'
import TotpModal from './TotpModal'
import PatModal from './PatModal'
import EditProfileModal from './EditProfileModal'
import SessionsModal from './SessionsModal'
import DiscordModal from './DiscordModal'
import styles from './ProfileView.module.css'
import Loading from '../../components/Loading/Loading'

function scopeLabel(me: ProfileMe): string {
  return me.role === 'user' ? (me.hosts.length === 1 ? me.hosts[0] : `${me.hosts.length} hosts`) : 'full fleet'
}

function sinceLabel(createdAt: string | null): string | null {
  if (!createdAt) return null
  const d = new Date(createdAt)
  if (Number.isNaN(d.getTime())) return null
  return `since ${d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`
}

type OpenModal = 'edit' | 'password' | 'totp' | 'pats' | 'sessions' | 'discord' | null

/**
 * `#/profile` — the signed-in account, separate from fleet administration.
 * A legacy shared-token identity (`me.is_shared_token`) has no editable
 * account: profile edits, PATs and 2FA are hidden entirely.
 */
export default function ProfileView() {
  const [openModal, setOpenModal] = useState<OpenModal>(null)

  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<ProfileMe>('/api/me') })

  const pats = useQuery({
    queryKey: ['me', 'pats'],
    queryFn: () => api.get<{ pats: Pat[] }>('/api/me/pats'),
    enabled: !!me.data && !me.data.is_shared_token,
  })

  const sessions = useQuery({
    queryKey: ['me', 'sessions'],
    queryFn: () => api.get<{ sessions: SessionRow[] }>('/api/me/sessions'),
    enabled: !!me.data && !me.data.is_shared_token,
  })

  const discord = useQuery({
    queryKey: ['me', 'discord'],
    queryFn: () => api.get<DiscordMeStatus>('/api/me/discord'),
    enabled: !!me.data && !me.data.is_shared_token,
  })

  return (
    <Page
      header={
        me.data ? (
          <div className={styles.identity}>
            <div className={styles.avatar}>
              {me.data.avatar ? <img src={`/assets/${me.data.avatar}.png`} alt="" /> : initialsOf(me.data.username)}
            </div>
            <div className={styles.identityText}>
              <h1 className={styles.username}>{me.data.username}</h1>
              <div className={styles.meta}>
                {roleLabel(me.data.role)} · {scopeLabel(me.data)}
                {sinceLabel(me.data.created_at) ? ` · ${sinceLabel(me.data.created_at)}` : ''}
              </div>
            </div>
            {!me.data.is_shared_token && (
              <button type="button" className="ts-btn" onClick={() => setOpenModal('edit')}>
                Edit profile
              </button>
            )}
          </div>
        ) : (
          <h1 className="ts-sr">Profile</h1>
        )
      }
      headerClassName={styles.wash}
    >

      {me.isLoading && <Loading className={styles.loading}>Loading…</Loading>}

      {me.isError && (
        <EmptyState title="Could not load your profile" message="Something went wrong. Reload to try again." />
      )}

      {me.data && (
        <>
          {me.data.is_shared_token ? (
            <div className={`ts-callout ${styles.sharedNotice}`}>
              You are signed in with a legacy shared token, which has no editable account. Password, two-factor and personal
              access tokens are managed per user account, not for this identity.
            </div>
          ) : (
            <Panel title="Sign-in and access" flush>
              <KeyValueRow
                label="Password"
                value={<span className={styles.quiet}>••••••••</span>}
                action={{ label: 'Change', onClick: () => setOpenModal('password') }}
              />
              <KeyValueRow
                label="Two-factor"
                help="TOTP app"
                value={
                  <Status tone={me.data.totp_enabled ? 'ok' : 'neutral'}>
                    {me.data.totp_enabled ? 'Enabled' : 'Disabled'}
                  </Status>
                }
                action={{ label: 'Manage', onClick: () => setOpenModal('totp') }}
              />
              <KeyValueRow
                label="MCP tokens"
                help="Personal access tokens for MCP clients and the API"
                value={
                  <span className={styles.quiet}>
                    {pats.data ? `${pats.data.pats.filter((p) => !p.revoked).length} active` : '…'}
                  </span>
                }
                action={{ label: 'Manage', onClick: () => setOpenModal('pats') }}
              />
              <KeyValueRow
                label="Sessions"
                value={
                  <span className={styles.quiet}>
                    {sessions.data ? `${sessions.data.sessions.length} active` : '…'}
                  </span>
                }
                action={{ label: 'Manage', onClick: () => setOpenModal('sessions') }}
              />
              <KeyValueRow
                label="Discord"
                value={
                  discord.data ? (
                    <Status tone={discord.data.linked ? 'ok' : 'neutral'}>
                      {discord.data.linked ? 'Linked' : 'Not linked'}
                    </Status>
                  ) : (
                    <span className={styles.quiet}>…</span>
                  )
                }
                action={{ label: 'Manage', onClick: () => setOpenModal('discord') }}
              />
            </Panel>
          )}
        </>
      )}

      {me.data && !me.data.is_shared_token && (
        <>
          <EditProfileModal open={openModal === 'edit'} onClose={() => setOpenModal(null)} me={me.data} />
          <PasswordModal open={openModal === 'password'} onClose={() => setOpenModal(null)} />
          <TotpModal open={openModal === 'totp'} onClose={() => setOpenModal(null)} enabled={me.data.totp_enabled} />
          <PatModal open={openModal === 'pats'} onClose={() => setOpenModal(null)} />
          <SessionsModal open={openModal === 'sessions'} onClose={() => setOpenModal(null)} />
          <DiscordModal open={openModal === 'discord'} onClose={() => setOpenModal(null)} />
        </>
      )}
    </Page>
  )
}

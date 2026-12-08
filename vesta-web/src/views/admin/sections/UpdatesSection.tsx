import { stateWord } from '../../../components/format'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../../api/client'
import EmptyState from '../../../components/EmptyState/EmptyState'
import { formatRelativeTime } from '../../host/format'
import type { AdminRow, UpdateAgentRow, UpdateCampaign, UpdatesResponse } from '../types'
import GenericSettingsSection from './GenericSettingsSection'
import shared from '../shared.module.css'
import styles from './UpdatesSection.module.css'
import Loading from '../../../components/Loading/Loading'
import Status, { type StatusTone } from '../../../components/Status/Status'

type Channel = 'stable' | 'dev'

/** A campaign's state is a word on the neutral ring: running is not a colour. */
function campaignTone(status: UpdateCampaign['status']): StatusTone {
  if (status === 'completed') return 'ok'
  return 'neutral'
}

/**
 * Per-agent rollout state. `rolloutOnConnect` is the global
 * `VESTA_AGENT_ROLLOUT_ON_CONNECT` setting, not the campaign's own flag: an
 * offline agent is only really queued for connect when both gates are open
 * (`update_manager.on_agent_connect`), so with the global switch off — its
 * default — an offline host is reported as plain OFFLINE rather than being
 * promised a delivery that will never fire.
 */
function hostStatus(
  row: UpdateAgentRow,
  campaignVersion: string,
  rolloutOnConnect: boolean,
): { label: string; pct: number; tone: StatusTone } {
  if (row.updated) return { label: campaignVersion, pct: 100, tone: 'ok' }
  if (row.held) return { label: 'Held', pct: 40, tone: 'alert' }
  // Not eligible is an arch/channel mismatch, never a connection state — the
  // agent is skipped without penalty (`update_manager._apply_to_agent`).
  if (!row.eligible) return { label: 'Not eligible', pct: 0, tone: 'neutral' }
  if (!row.online) {
    return rolloutOnConnect
      ? { label: 'On connect', pct: 0, tone: 'neutral' }
      : { label: 'Offline', pct: 0, tone: 'neutral' }
  }
  if (row.attempts > 0) return { label: 'Updating', pct: 60, tone: 'neutral' }
  return { label: 'Queued', pct: 0, tone: 'neutral' }
}

/**
 * Admin → Updates. The rollout card from the design, wired to
 * `/api/updates/campaigns`. The campaign lifecycle
 * (`update_manager.py`) is `active` → `suspended` → `active` again, or
 * → `revoked`/`expired`/`completed` (terminal). Suspend stops both the
 * on-connect push and `apply-now` without discarding pinned artifacts or
 * per-agent attempt history; Resume reactivates the same campaign exactly
 * where it left off. Revoke is the terminal, non-reversible stop.
 *
 * A suspended campaign is no longer `active_campaign` (the server only
 * ever reports one *active* campaign there) — it drops into the history
 * list with `status: "suspended"`, so Resume renders on its history row,
 * not on the rollout card.
 *
 * The per-agent table only renders under an active campaign because
 * `update_manager._agents_for_campaign` returns no rows without one — the
 * rows are eligibility against a campaign, not a fleet listing.
 */
export interface UpdatesSectionProps {
  /**
   * The Updates group of the settings catalog — empty for an operator, who may
   * run a rollout but not change how rollouts behave (`/api/settings` is
   * superuser-only).
   */
  rows?: AdminRow[]
}

const ROLLOUT_ON_CONNECT = 'VESTA_AGENT_ROLLOUT_ON_CONNECT'

export default function UpdatesSection({ rows = [] }: UpdatesSectionProps) {
  const queryClient = useQueryClient()
  const [channel, setChannel] = useState<Channel>('stable')
  // Mirrors the campaign's `on_connect` at approval time. Defaults to on,
  // which is what this card has always sent; the checkbox makes the choice
  // visible rather than leaving it a hardcoded argument.
  const [approveOnConnect, setApproveOnConnect] = useState(true)

  const query = useQuery({ queryKey: ['admin', 'updates'], queryFn: () => api.get<UpdatesResponse>('/api/updates') })

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['admin', 'updates'] })
  }

  const check = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>('/api/updates/check'),
    onSuccess: invalidate,
  })

  const approve = useMutation({
    mutationFn: (onConnect: boolean) => api.post<{ ok: boolean; campaign: UpdateCampaign }>('/api/updates/campaigns', { channel, on_connect: onConnect }),
    onSuccess: invalidate,
  })

  const applyNow = useMutation({
    mutationFn: (campaignId: string) => api.post<{ ok: boolean; attempted: string[] }>(`/api/updates/campaigns/${campaignId}/apply-now`),
    onSuccess: invalidate,
  })

  const revoke = useMutation({
    mutationFn: (campaignId: string) => api.post<{ ok: boolean }>(`/api/updates/campaigns/${campaignId}/revoke`),
    onSuccess: invalidate,
  })

  const suspend = useMutation({
    mutationFn: (campaignId: string) => api.post<{ ok: boolean }>(`/api/updates/campaigns/${campaignId}/suspend`),
    onSuccess: invalidate,
  })

  const resume = useMutation({
    mutationFn: (campaignId: string) => api.post<{ ok: boolean }>(`/api/updates/campaigns/${campaignId}/resume`),
    onSuccess: invalidate,
  })

  // Soll/ist channel split (ADR-0048): campaign eligibility is checked against
  // the operator-set desired channel, never the channel the connected binary
  // reports about itself, so an agent just flipped to dev is eligible for the
  // dev campaign that will bring it there.
  // The global auto-apply gate is switched where its effect shows: in the
  // rollout card, next to the per-host states it decides (ON CONNECT vs OFFLINE).
  const canSwitchOnConnect = rows.some((r) => r.key === ROLLOUT_ON_CONNECT)
  const otherRows = rows.filter((r) => r.key !== ROLLOUT_ON_CONNECT)
  const switchOnConnect = useMutation({
    mutationFn: (value: boolean) => api.put(`/api/settings/${ROLLOUT_ON_CONNECT}`, { value }),
    onSuccess: () => {
      invalidate()
      queryClient.invalidateQueries({ queryKey: ['settings'] })
    },
  })

  const setDesiredChannel = useMutation({
    mutationFn: ({ agentId, desired }: { agentId: string; desired: Channel }) =>
      api.put<{ ok: boolean; agent_id: string; desired_channel: string }>(`/api/agent/${agentId}/channel`, { channel: desired }),
    onSuccess: invalidate,
  })

  if (query.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
  if (query.isError) return <EmptyState title="Could not load update status" message="Something went wrong. Reload to try again." />
  if (!query.data) return null

  const data = query.data
  const availKey = channel === 'stable' ? 'agent' : 'agent:dev'
  const availability = data.available[availKey]
  const activeCampaign = channel === 'stable' ? data.active_campaign : data.active_campaign_dev
  const campaigns = channel === 'stable' ? data.campaigns : data.campaigns_dev
  const agents = channel === 'stable' ? data.agents : data.agents_dev
  const rolloutOnConnect = data.config.rollout_on_connect === true

  const stateLabel = activeCampaign
    ? activeCampaign.status === 'active'
      ? 'Rolling out'
      : stateWord(activeCampaign.status)
    : availability?.version
      ? `${availability.version} available`
      : 'No known version'

  const doneCount = agents.filter((a) => a.updated).length

  const mutations = [switchOnConnect, check, approve, applyNow, revoke, suspend, resume, setDesiredChannel]

  return (
    <div>
      <div className={`ts-seg ${styles.channelTabs}`} role="group" aria-label="Release channel">
        {(['stable', 'dev'] as const).map((c) => (
          <button key={c} type="button" className="ts-seg__opt" aria-pressed={channel === c} onClick={() => setChannel(c)}>
            {stateWord(c)}
          </button>
        ))}
      </div>

      {mutations.some((m) => m.isError) && (
        <div className={shared.errorBox}>
          {mutations.map((m) => (m.error instanceof ApiError ? m.error.message : null)).find((m) => m) ?? 'Something went wrong. Try again.'}
        </div>
      )}

      <div key={channel} className={`${shared.card} kc-swap`}>
        <div className={styles.cardHead}>
          <span className={`${shared.cardTitle} ${styles.cardHeadTitle}`}>Agent rollout</span>
          <Status tone="neutral">{stateLabel}</Status>
        </div>
        <div className={styles.line}>
          {agents.length} agent{agents.length === 1 ? '' : 's'} on {channel}
          {activeCampaign ? ` · pinned ${activeCampaign.version} · ${doneCount} of ${agents.length} done` : ''}
        </div>

        {/* Detection state. A `checked` that is days old is the clearest sign
            the update check has stalled — without it a stale availability
            version reads as the newest release there is. */}
        <dl className={styles.stateList}>
          <dt>Latest known</dt>
          <dd className={shared.mono}>
            {availability?.version || '—'}
            {availability?.checked_at ? (
              <span className={styles.stateNote}> · checked {formatRelativeTime(availability.checked_at)}</span>
            ) : null}
          </dd>
          <dt>Auto-apply on connect</dt>
          <dd>
            {rolloutOnConnect ? 'on' : 'off'}
            {!rolloutOnConnect ? <span className={styles.stateNote}> · offline agents wait for Apply now</span> : null}
            {canSwitchOnConnect && (
              <button
                type="button"
                className={`${shared.btnSmall} ${styles.inlineBtn}`}
                onClick={() => switchOnConnect.mutate(!rolloutOnConnect)}
                disabled={switchOnConnect.isPending}
              >
                {rolloutOnConnect ? 'Turn off' : 'Turn on'}
              </button>
            )}
          </dd>
          {activeCampaign ? (
            <>
              <dt>Campaign on-connect</dt>
              <dd>{activeCampaign.on_connect ? 'on' : 'off (apply now only)'}</dd>
              <dt>Expires</dt>
              <dd>{activeCampaign.expires_at ? formatRelativeTime(activeCampaign.expires_at) : 'never'}</dd>
            </>
          ) : null}
        </dl>

        {activeCampaign && agents.length > 0 && (
          <div className={styles.hostList}>
            <div className={`${styles.hostRow} ${styles.hostHead}`}>
              <span>Agent</span>
              <span>OS / arch</span>
              <span>Current</span>
              <span />
              <span>Channel (built / desired)</span>
              <span className={styles.hostStatus}>Status</span>
            </div>
            {agents.map((a) => {
              const s = hostStatus(a, activeCampaign.version, rolloutOnConnect)
              return (
                <div key={a.agent_id} className={styles.hostRow}>
                  <span className={styles.hostName}>
                    <span
                      className={`${styles.dot}${a.online ? ` ${styles.dotOn}` : ''}`}
                      title={a.online ? 'online' : 'offline'}
                    />
                    {a.agent_id}
                  </span>
                  <span className={styles.hostMeta}>
                    {a.os}/{a.arch}
                  </span>
                  <span className={`${styles.hostMeta} ${shared.mono}`}>{a.current_version || '?'}</span>
                  <span className={styles.bar}>
                    <span className={`${styles.barFill} ${styles[`fill_${s.tone}`]} kc-fill-x`} style={{ width: `${s.pct}%` }} />
                  </span>
                  <span className={styles.channelCell}>
                    <span className={styles.builtBadge}>{a.channel || 'stable'}</span>
                    <select
                      className={styles.channelSelect}
                      aria-label={`desired channel for ${a.agent_id}`}
                      value={a.desired_channel === 'dev' ? 'dev' : 'stable'}
                      disabled={setDesiredChannel.isPending}
                      onChange={(e) =>
                        setDesiredChannel.mutate({ agentId: a.agent_id, desired: e.target.value as Channel })
                      }
                    >
                      <option value="stable">desired: stable</option>
                      <option value="dev">desired: dev</option>
                    </select>
                  </span>
                  <Status tone={s.tone} className={styles.hostStatus}>
                    {s.label}
                  </Status>
                </div>
              )
            })}
          </div>
        )}

        <div className={`${shared.actions} ${shared.flushTop}`}>
          {!activeCampaign && availability?.version && (
            <>
              <button type="button" className={shared.btnPrimary} onClick={() => approve.mutate(approveOnConnect)} disabled={approve.isPending}>
                {approve.isPending ? 'Approving…' : `Approve rollout · pin ${availability.version}`}
              </button>
              <label className={styles.approveOpt}>
                <input
                  type="checkbox"
                  checked={approveOnConnect}
                  onChange={(e) => setApproveOnConnect(e.target.checked)}
                />
                apply on connect
              </label>
            </>
          )}
          {activeCampaign && activeCampaign.status === 'active' && (
            <>
              <button type="button" className={shared.btn} onClick={() => applyNow.mutate(activeCampaign.id)} disabled={applyNow.isPending}>
                {applyNow.isPending ? 'Applying…' : 'Apply now'}
              </button>
              <button type="button" className={shared.btn} onClick={() => suspend.mutate(activeCampaign.id)} disabled={suspend.isPending}>
                {suspend.isPending ? 'Suspending…' : 'Suspend'}
              </button>
              <button type="button" className={shared.btnDanger} onClick={() => revoke.mutate(activeCampaign.id)} disabled={revoke.isPending}>
                {revoke.isPending ? 'Revoking…' : 'Revoke rollout'}
              </button>
            </>
          )}
          <button type="button" className={shared.btn} onClick={() => check.mutate()} disabled={check.isPending}>
            {check.isPending ? 'Checking…' : 'Check now'}
          </button>
        </div>

        {data.server_apply && (
          <p className={styles.serverLine}>
            Server update available ({data.server_apply.tag}) — apply with{' '}
            <code className={shared.mono}>{data.server_apply.command ?? 'docker pull && docker compose up -d'}</code>
          </p>
        )}
      </div>

      {otherRows.length > 0 && <GenericSettingsSection rows={otherRows} />}

      {campaigns.length > 0 && (
        <div className={styles.history}>
          <div className={styles.historyHeading}>Campaign history · {stateWord(channel)}</div>
          <div className={shared.table}>
            {campaigns.map((c) => (
              <div key={c.id} className={shared.tableRow}>
                <div className={shared.tableMeta}>
                  <div className={`${shared.tableLabel} ${shared.mono}`}>{c.version}</div>
                  <div className={shared.tableSub}>{new Date(c.created_at).toLocaleString()}</div>
                </div>
                <Status tone={campaignTone(c.status)}>{stateWord(c.status)}</Status>
                {c.status === 'suspended' && (
                  <button type="button" className={shared.btnSmall} onClick={() => resume.mutate(c.id)} disabled={resume.isPending}>
                    {resume.isPending ? 'Resuming…' : 'Resume'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

import { useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api, ApiError } from '../../api/client'
import type { CommandReadiness } from '../../components/AskVestaDrawer/StewardRunProposalCard'
import { runRefusalMessage } from '../../components/AskVestaDrawer/StewardRunProposalCard'
import Modal from '../../components/Modal/Modal'
import type { Steward, StewardPreviewStarted } from '../admin/types'
import { STEWARDS_KEY, useFleetHosts } from './queries'
import { sendTargets } from './summary'
import shared from '../admin/shared.module.css'
import styles from './StewardsView.module.css'

export interface SendDialogProps {
  steward: Steward
  /** Operator and up: may start a run that acts. The server checks again, and asks for a person at a browser. */
  canManage: boolean
  onClose: () => void
}

type How = 'preview' | 'act'

/** One PC's outcome after pressing start: the run it opened, or the server's refusal. */
interface Outcome {
  host: string | null
  runId?: string
  error?: string
}

const SERVER = '' // the key a server-only steward's one target goes by

/**
 * Send a steward now: to one or more of its PCs, as a preview or as a run that may act.
 *
 * One run per PC, started one after another through `POST /api/stewards/{id}/runs` — the
 * same route the Ask vesta card uses. What each PC may take is the server's readiness
 * answer (`GET /api/stewards/{id}/command?host_id=`), read per PC when the dialog opens, so
 * what is offered here is what the route accepts. A run that may act names the effective
 * hash that answer showed: if the steward changes meanwhile the server refuses it.
 */
export default function SendDialog({ steward, canManage, onClose }: SendDialogProps) {
  const queryClient = useQueryClient()
  const fleet = useFleetHosts()
  const hostBound = steward.host_bound !== false
  const candidates = hostBound ? sendTargets(steward, fleet.data?.agents.map((a) => a.agent_id) ?? []) : [SERVER]
  const [picked, setPicked] = useState<Set<string>>(() => new Set(hostBound ? [] : [SERVER]))
  const [how, setHow] = useState<How>('preview')
  const [busy, setBusy] = useState(false)
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null)

  const readiness = useQueries({
    queries: candidates.map((host) => ({
      queryKey: [...STEWARDS_KEY, 'readiness', steward.id, host] as const,
      queryFn: () =>
        api.get<CommandReadiness>(
          `/api/stewards/${encodeURIComponent(steward.id)}/command${host ? `?host_id=${encodeURIComponent(host)}` : ''}`,
        ),
      staleTime: 0,
      gcTime: 0,
    })),
  })
  const readyOf = (host: string): CommandReadiness | undefined => readiness[candidates.indexOf(host)]?.data

  const commandOn = steward.triggers?.command !== false
  const actBlocked = !canManage
    ? 'Only an operator signed in to the dashboard starts a run that may make changes.'
    : steward.mode !== 'act'
      ? steward.mode === 'off' ? 'It is switched off. Switch “Enabled” on under Setup first.' : 'It may not make changes. Switch “May make changes” on under Setup first.'
      : !commandOn
        ? 'Run on command is off for it. Switch it on under Setup.'
        : null

  /** Why `host` cannot take the chosen kind of run, or `null`. */
  function hostReason(host: string): string | null {
    const r = readyOf(host)
    if (!r) return null
    const check = how === 'act' ? r.run : r.preview
    return check.allowed ? null : check.reason
  }

  const chosen = candidates.filter((h) => picked.has(h) && hostReason(h) === null)
  const loading = readiness.some((q) => q.isLoading)

  function toggle(host: string) {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(host)) next.delete(host)
      else next.add(host)
      return next
    })
  }

  async function start() {
    setBusy(true)
    const results: Outcome[] = []
    for (const host of chosen) {
      const body: Record<string, unknown> = {}
      if (host) body.host_id = host
      if (how === 'act') {
        body.mode = 'act'
        body.effective_hash = readyOf(host)?.effective_hash ?? steward.effective_hash
      }
      try {
        const res = await api.post<StewardPreviewStarted>(`/api/stewards/${encodeURIComponent(steward.id)}/runs`, body)
        results.push({ host: host || null, runId: res.run_id })
      } catch (err) {
        results.push({
          host: host || null,
          error: err instanceof ApiError || err instanceof Error ? runRefusalMessage(err, how) : 'Could not start it.',
        })
      }
    }
    setOutcomes(results)
    setBusy(false)
    queryClient.invalidateQueries({ queryKey: STEWARDS_KEY })
  }

  const noun = how === 'act' ? 'run' : 'preview'
  const startLabel =
    chosen.length === 0 ? `Start ${noun}` : chosen.length === 1 ? `Start ${noun}` : `Start ${chosen.length} ${noun}s`

  if (outcomes) {
    const started = outcomes.filter((o) => o.runId)
    return (
      <Modal
        open
        onClose={onClose}
        title={`Sent ${steward.title}`}
        actions={
          <>
            <Link to={`/stewards/${encodeURIComponent(steward.id)}?area=runs`} className={shared.btnGhost} onClick={onClose}>
              Open runs
            </Link>
            <button type="button" className={shared.btnPrimary} onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <p>
          {started.length === outcomes.length
            ? `${started.length === 1 ? 'It is' : `All ${started.length} are`} running. Each finishes on its own and is listed under Runs.`
            : `${started.length} of ${outcomes.length} started.`}
        </p>
        <ul className={styles.sendList} aria-label="Outcome per PC">
          {outcomes.map((o) => (
            <li key={o.host ?? 'server'} className={styles.sendHost}>
              <span className={styles.sendHostName}>{o.host ?? 'server'}</span>
              {o.runId ? (
                <span className="ts-status ts-status--ok">
                  <i className="ts-status__dot" aria-hidden="true" />
                  started
                </span>
              ) : (
                <span className="ts-status ts-status--alert" role="alert">
                  <i className="ts-status__dot" aria-hidden="true" />
                  {o.error}
                </span>
              )}
            </li>
          ))}
        </ul>
      </Modal>
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Send ${steward.title}`}
      width={600}
      actions={
        <>
          <span className={styles.sendFoot}>
            {hostBound ? 'One run per PC.' : 'Runs on the server; touches no PC.'}
            {how === 'preview' ? ' A preview changes nothing.' : ''}
          </span>
          <button type="button" className={shared.btnGhost} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={shared.btnPrimary}
            onClick={() => void start()}
            disabled={busy || chosen.length === 0 || (how === 'act' && actBlocked !== null)}
          >
            {busy ? 'Starting…' : startLabel}
          </button>
        </>
      }
    >
      {hostBound && (
        <fieldset className={styles.fieldset}>
          <legend className="ts-label">To</legend>
          {candidates.length === 0 ? (
            <p className={shared.help}>It has no PC to run on. Pick its PCs under Setup.</p>
          ) : (
            <ul className={styles.sendList}>
              {candidates.map((host) => {
                const reason = hostReason(host)
                return (
                  <li key={host}>
                    <label className={styles.sendHost}>
                      <input
                        type="checkbox"
                        checked={picked.has(host) && reason === null}
                        disabled={reason !== null}
                        onChange={() => toggle(host)}
                      />
                      <span className={styles.sendHostName}>{host}</span>
                      <span className={shared.help}>{reason ?? (readyOf(host) ? 'ready' : loading ? 'checking…' : '')}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </fieldset>
      )}

      <fieldset className={`${styles.fieldset}${hostBound ? ` ${styles.fieldsetGap}` : ''}`}>
        <legend className="ts-label">How</legend>
        <label className={`${styles.choice}${how === 'preview' ? ` ${styles.choiceOn}` : ''}`}>
          <input type="radio" name="how" checked={how === 'preview'} onChange={() => setHow('preview')} />
          <span>
            <span className={styles.choiceTitle}>Preview</span> · reports only
            <br />
            <span className={shared.help}>
              Reads, decides and reports; every change it would make is only recorded as a recommendation. Changes
              nothing on any PC. Spends model tokens.
            </span>
          </span>
        </label>
        <label
          className={`${styles.choice}${how === 'act' ? ` ${styles.choiceOn}` : ''}${actBlocked ? ` ${styles.choiceOff}` : ''}`}
        >
          <input
            type="radio"
            name="how"
            checked={how === 'act'}
            disabled={actBlocked !== null}
            onChange={() => setHow('act')}
          />
          <span>
            <span className={styles.choiceTitle}>Run now</span> · act
            <br />
            <span className={shared.help}>
              {actBlocked ??
                'Makes the changes its limits allow, now, as if its window were open. A normal change still needs a standing authorization.'}
            </span>
          </span>
        </label>
      </fieldset>
    </Modal>
  )
}

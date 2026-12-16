import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { StewardMode, StewardModeSet, Steward } from '../admin/types'
import { ChangeWarning } from './safeguards'
import { STEWARDS_KEY, consentErrorMessage, isHashChanged } from './queries'
import shared from '../admin/shared.module.css'
import styles from './stewards.module.css'

/** What each stored mode means, in the switches' words. */
export const RUN_WORD: Record<StewardMode, string> = {
  off: 'Switched off',
  shadow: 'Enabled, only reports what it would do',
  act: 'Enabled, makes changes',
}

export interface ModePanelProps {
  steward: Steward
  canManage: boolean
}

/**
 * The two switches, "Enabled" (`off` or not) and "May make changes" (`act` or `shadow`). Choosing `act` is a person's consent to exactly what is on this page,
 * so the request carries the effective hash that is displayed here: if
 * the steward has changed since it was loaded the server answers 409 and nothing is bound.
 */
export default function ModePanel({ steward, canManage }: ModePanelProps) {
  const queryClient = useQueryClient()
  const [confirmingAct, setConfirmingAct] = useState(false)
  const [outcome, setOutcome] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY })

  const change = useMutation({
    mutationFn: (mode: StewardMode) =>
      api.put<StewardModeSet>(
        `/api/stewards/${encodeURIComponent(steward.id)}/mode`,
        mode === 'act' ? { mode, effective_hash: steward.effective_hash } : { mode },
      ),
    onMutate: () => setOutcome(null),
    onSuccess: (res) => {
      setConfirmingAct(false)
      if (res.mode !== res.requested) {
        setOutcome({
          tone: 'warn',
          text: `${RUN_WORD[res.mode]}: triage stays off while no AI key or gateway is configured.`,
        })
      } else {
        setOutcome({ tone: 'ok', text: `${RUN_WORD[res.mode]}.` })
      }
      refresh()
    },
  })

  const headingId = `mode-${steward.id}`
  const enabled = steward.mode !== 'off'
  const unbound = steward.mode === 'act' && steward.act_bound === false
  const acting = steward.mode === 'act' && !unbound
  const busy = !canManage || change.isPending

  return (
    <section className={shared.card} aria-labelledby={headingId}>
      <h3 className={styles.heading} id={headingId}>
        Run
      </h3>
      <ul className={styles.safeguards}>
        <li className={styles.safeguard}>
          <label className={`ts-switch${busy ? ' ts-switch--disabled' : ''}`}>
            <input
              type="checkbox"
              role="switch"
              aria-checked={enabled}
              aria-label="Enabled"
              checked={enabled}
              disabled={busy}
              onChange={(e) => {
                setConfirmingAct(false)
                change.mutate(e.target.checked ? 'shadow' : 'off')
              }}
            />
            <span className="ts-switch__track" aria-hidden="true" />
          </label>
          <div>
            <div className={styles.safeguardLabel}>Enabled</div>
            <div className={shared.help} style={{ margin: 0 }}>
              Off: never runs.
            </div>
          </div>
        </li>
        <li className={styles.safeguard}>
          <label className={`ts-switch${busy || !enabled ? ' ts-switch--disabled' : ''}`}>
            <input
              type="checkbox"
              role="switch"
              aria-checked={acting}
              aria-label="May make changes"
              checked={acting || confirmingAct}
              disabled={busy || !enabled || (!acting && !steward.effective_hash)}
              onChange={(e) => {
                if (e.target.checked) setConfirmingAct(true)
                else {
                  setConfirmingAct(false)
                  change.mutate('shadow')
                }
              }}
            />
            <span className="ts-switch__track" aria-hidden="true" />
          </label>
          <div>
            <div className={styles.safeguardLabel}>May make changes</div>
            <div className={shared.help} style={{ margin: 0 }}>
              Off: only reports what it would do.
            </div>
          </div>
        </li>
      </ul>
      {unbound && (
        <p className={shared.help}>
          It was allowed to make changes for an earlier version of itself, so it only reports now. Switch “May make
          changes” on again to allow what you see.
        </p>
      )}
      {(acting || (enabled && !confirmingAct)) && <ChangeWarning state={steward.safeguards} acting={acting} />}

      {!canManage && (
        <p className={`${shared.help} ${shared.gapTop}`}>
          Switching these is for an operator signed in to the dashboard.
        </p>
      )}

      {canManage && confirmingAct && (
        <div className="kc-reveal" role="group" aria-label="Confirm changes">
          <ChangeWarning state={steward.safeguards} acting={false} />
          <p className={shared.help}>
            This allows exactly the version you are looking at. After any edit it{' '}
            {steward.safeguards?.report_after_edit === false ? 'keeps making changes.' : 'only reports again.'}
          </p>
          <div className={`${shared.actions} ${shared.flushTop}`}>
            <button type="button" className={shared.btnGhost} onClick={() => setConfirmingAct(false)} disabled={change.isPending}>
              Cancel
            </button>
            <button type="button" className={shared.btnPrimary} onClick={() => change.mutate('act')} disabled={change.isPending}>
              {change.isPending ? 'Saving…' : 'Allow changes'}
            </button>
          </div>
        </div>
      )}

      <div aria-live="polite">
        {outcome && (
          <div className={`${outcome.tone === 'ok' ? shared.okBox : shared.warnBox} ${styles.notice} kc-reveal`}>
            {outcome.text}
          </div>
        )}
        {change.isError && (
          <div className={`${shared.errorBox} ${styles.notice}`} role="alert">
            {consentErrorMessage(change.error, 'Could not save the switch.')}
            {isHashChanged(change.error) && (
              <>
                {' '}
                <button type="button" className={styles.linkButton} onClick={() => { change.reset(); setConfirmingAct(false); refresh() }}>
                  Reload
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

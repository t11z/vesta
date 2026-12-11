import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../api/client'
import type { Me } from '../../../api/types'
import Modal from '../../../components/Modal/Modal'
import { describeActionError } from '../errors'
import { usePowerAction, type PowerTool } from '../api'
import type { PowerSection, PowerTimers } from '../types'
import {
  TIMER_KEYS,
  durationLabel,
  idleTimeline,
  powerSetArgs,
  reasonText,
  timerChoices,
  type PowerDraft,
  type Side,
  type TimerKey,
} from './power'
import styles from './PowerBody.module.css'

export interface PowerBodyProps {
  agentId: string
  power: PowerSection
}

const TIMER_LABEL: Record<TimerKey, string> = {
  display_off_s: 'Turn off the screen after',
  sleep_s: 'Sleep after',
  hibernate_after_sleep_s: 'Hibernate after sleeping for',
}

/**
 * The power area's body: when the machine goes dark, and the two switches
 * that change how it sleeps and boots. Timers are edited as a draft and sent
 * in one `power_set`; the switches are separate (`power_features_set`), act
 * at once, and say what else they change before they do. What the host
 * reports back replaces the stored section, so the page shows the machine,
 * not the request.
 */
export default function PowerBody({ agentId, power }: PowerBodyProps) {
  const unsupported = power.unsupported ?? {}
  const caps = power.capabilities
  const hasBattery = Boolean(power.dc)
  const [side, setSide] = useState<Side>('ac')
  const [draft, setDraft] = useState<PowerDraft>({})
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [confirmHibernateOff, setConfirmHibernateOff] = useState(false)
  const action = usePowerAction(agentId)
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me') })
  const canSwitchFeatures = me.data ? me.data.role !== 'user' : false

  const current = power[side] ?? undefined
  const edited: PowerTimers | undefined = current ? { ...current, ...draft[side] } : undefined
  const hibernateTimer =
    !unsupported.hibernate_after_sleep && Boolean(power.hibernate_enabled) && !caps?.modern_standby
  const args = powerSetArgs(power, draft)

  function setTimer(key: TimerKey, seconds: number) {
    setMessage(null)
    setDraft((d) => ({ ...d, [side]: { ...d[side], [key]: seconds } }))
  }

  function run(tool: PowerTool, body: Record<string, unknown>, done: string, after?: () => void) {
    setMessage(null)
    action.mutate(
      { tool, args: body },
      {
        onSuccess: (r) => {
          if (r.ok) {
            after?.()
            setMessage({ text: done, error: false })
          } else {
            setMessage({ text: describeActionError(r.error, r.message), error: true })
          }
        },
        onError: (err) =>
          setMessage({ text: err instanceof Error ? err.message : 'Could not reach the server.', error: true }),
      },
    )
  }

  if (unsupported.timers === 'platform') {
    return <p className={styles.note}>{reasonText('platform')}</p>
  }

  const policy = Object.values(unsupported).includes('managed_by_policy')

  return (
    <div className={styles.power}>
      {policy && <p className={styles.policy}>{reasonText('managed_by_policy')}</p>}

      <div className={styles.headRow}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Power plan</span>
          <select
            className={`ts-input ${styles.select}`}
            value={draft.scheme ?? power.scheme?.guid ?? ''}
            disabled={Boolean(unsupported.scheme) || action.isPending}
            onChange={(e) => {
              setMessage(null)
              setDraft((d) => ({ ...d, scheme: e.target.value }))
            }}
          >
            {(power.schemes ?? []).map((s) => (
              <option key={s.guid} value={s.guid}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {hasBattery && (
          <div className="ts-seg" role="group" aria-label="Power source">
            {(['ac', 'dc'] as const).map((s) => (
              <button
                key={s}
                type="button"
                className="ts-seg__opt"
                aria-pressed={side === s}
                onClick={() => setSide(s)}
              >
                {s === 'ac' ? 'Plugged in' : 'On battery'}
              </button>
            ))}
          </div>
        )}
      </div>
      {draft.scheme && draft.scheme !== power.scheme?.guid && (
        <p className={styles.note}>The timers below are the current plan’s; switching plans brings that plan’s own.</p>
      )}

      {edited && (
        <>
          <Timeline timers={edited} hibernateTimer={hibernateTimer} />

          <div className={styles.timers}>
            {TIMER_KEYS.filter((k) => k !== 'hibernate_after_sleep_s' || hibernateTimer).map((key) => (
              <label key={key} className={styles.field}>
                <span className={styles.fieldLabel}>{TIMER_LABEL[key]}</span>
                <select
                  className={`ts-input ${styles.select}`}
                  value={edited[key]}
                  disabled={Boolean(unsupported.timers) || action.isPending}
                  onChange={(e) => setTimer(key, Number(e.target.value))}
                >
                  {timerChoices(key, current?.[key]).map((s) => (
                    <option key={s} value={s}>
                      {durationLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {!hibernateTimer && (
            <p className={styles.note}>
              {caps?.modern_standby
                ? reasonText('modern_standby')
                : unsupported.hibernate_after_sleep
                  ? reasonText(unsupported.hibernate_after_sleep)
                  : 'Hibernation is off, so the machine stays asleep until woken.'}
            </p>
          )}
        </>
      )}

      <div className={styles.applyRow}>
        <button
          type="button"
          className="ts-btn ts-btn--primary"
          disabled={!args || action.isPending}
          onClick={() => args && run('power_set', args, 'Applied. Showing what the machine now reports.', () => setDraft({}))}
        >
          {action.isPending ? 'Applying…' : 'Apply'}
        </button>
        {args && (
          <button type="button" className="ts-btn ts-btn--ghost" disabled={action.isPending} onClick={() => setDraft({})}>
            Discard
          </button>
        )}
        {message && <span className={message.error ? styles.statusError : styles.status}>{message.text}</span>}
      </div>

      <div className={styles.features}>
        <div className={styles.eyebrow}>Shutdown and startup</div>
        <FeatureRow
          label="Hibernation"
          on={Boolean(power.hibernate_enabled)}
          reason={unsupported.hibernate}
          locked={!canSwitchFeatures}
          pending={action.isPending}
          effect={
            power.hibernate_enabled
              ? 'Turning it off deletes the hibernation file, frees that disk space, and also turns off fast startup.'
              : 'Turning it on creates the hibernation file (a share of RAM size on the system drive).'
          }
          onToggle={() =>
            power.hibernate_enabled
              ? setConfirmHibernateOff(true)
              : run('power_features_set', { hibernate: true }, 'Hibernation is on.')
          }
        />
        <FeatureRow
          label="Fast startup"
          on={Boolean(power.fast_startup)}
          reason={unsupported.fast_startup}
          locked={!canSwitchFeatures}
          pending={action.isPending}
          effect={
            power.fast_startup
              ? 'Turning it off makes every shutdown a full one: slower to start, but drivers and updates load fresh.'
              : 'Turning it on saves the system session at shutdown so the next start is faster. Needs hibernation.'
          }
          onToggle={() =>
            run(
              'power_features_set',
              { fast_startup: !power.fast_startup },
              power.fast_startup ? 'Fast startup is off.' : 'Fast startup is on.',
            )
          }
        />
        {!canSwitchFeatures && me.data && <p className={styles.note}>Changing these needs the operator role.</p>}
      </div>

      <Modal
        open={confirmHibernateOff}
        onClose={() => setConfirmHibernateOff(false)}
        width={420}
        title="Turn off hibernation"
        actions={
          <>
            <button type="button" className="ts-btn ts-btn--ghost" onClick={() => setConfirmHibernateOff(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary"
              onClick={() => {
                setConfirmHibernateOff(false)
                run('power_features_set', { hibernate: false }, 'Hibernation and fast startup are off.')
              }}
            >
              Turn off
            </button>
          </>
        }
      >
        <p className={styles.confirmText}>
          {agentId} will no longer hibernate: it deletes the hibernation file, turns off fast startup, and a sleeping
          machine whose battery runs out loses unsaved work.
        </p>
      </Modal>
    </div>
  )
}

function Timeline({ timers, hibernateTimer }: { timers: PowerTimers; hibernateTimer: boolean }) {
  const steps = idleTimeline(timers, hibernateTimer)
  return (
    <ol className={styles.timeline} aria-label="After the last input">
      <li className={styles.step}>
        <span className={styles.stepLabel}>Last input</span>
        <span className={styles.stepAt}>now</span>
      </li>
      {steps.map((s) => (
        <li key={s.key} className={styles.step} data-step={s.key}>
          <span className={styles.stepLabel}>{s.label}</span>
          <span className={styles.stepAt}>
            {durationLabel(s.at)}
            {s.key === 'hibernate' && (
              <span className={styles.stepHint}> · {durationLabel(timers.hibernate_after_sleep_s)} into sleep</span>
            )}
          </span>
        </li>
      ))}
      {steps.length === 0 && (
        <li className={styles.step}>
          <span className={styles.stepLabel}>Stays on</span>
          <span className={styles.stepAt}>never sleeps</span>
        </li>
      )}
    </ol>
  )
}

function FeatureRow({
  label,
  on,
  reason,
  locked,
  pending,
  effect,
  onToggle,
}: {
  label: string
  on: boolean
  reason?: string
  locked: boolean
  pending: boolean
  effect: string
  onToggle: () => void
}) {
  return (
    <div className={styles.featureRow}>
      <label className={styles.toggle}>
        <input type="checkbox" checked={on} disabled={Boolean(reason) || locked || pending} onChange={onToggle} />
        {label}
      </label>
      <span className={styles.effect}>{reason ? reasonText(reason) : effect}</span>
    </div>
  )
}

import type { ReactNode } from 'react'
import shared from '../admin/shared.module.css'
import styles from './stewards.module.css'

/** The server's `spec.SAFEGUARDS`, in its order. A steward keeps each one unless it is switched off. */
export const SAFEGUARD_ORDER = [
  'bound_arguments',
  'needs_permission',
  'report_after_edit',
  'own_pc_only',
  'no_shell',
  'no_agent_update',
  'window_only',
] as const

export type SafeguardName = (typeof SAFEGUARD_ORDER)[number]
export type SafeguardState = Record<string, boolean>

/** Each safeguard in plain words: what it is, and what happens when it is off. */
export const SAFEGUARD_TEXT: Record<SafeguardName, { label: string; on: string; off: string }> = {
  bound_arguments: {
    label: 'Only the values you allow',
    on: 'A change uses only the package names, paths and other values listed for it.',
    off: 'Off: it picks package names, paths and other values itself.',
  },
  needs_permission: {
    label: 'Bigger changes need a permission',
    on: 'Installing, removing and other bigger changes need a standing permission first.',
    off: 'Off: bigger changes run without anyone confirming them.',
  },
  report_after_edit: {
    label: 'Report only after an edit',
    on: 'After a save it only reports until someone allows changes again.',
    off: 'Off: it keeps making changes after a save.',
  },
  own_pc_only: {
    label: 'One PC per run',
    on: 'A run never touches a second PC.',
    off: 'Off: a run may work on every PC of the fleet.',
  },
  no_shell: {
    label: 'No free commands',
    on: 'PowerShell and the shell are not available.',
    off: 'Off: PowerShell and the shell are allowed.',
  },
  no_agent_update: {
    label: 'No vesta update',
    on: 'It never updates the vesta agent on a PC.',
    off: 'Off: it may update the vesta agent on a PC.',
  },
  window_only: {
    label: 'Only in the maintenance window',
    on: 'Background runs change things only inside the window.',
    off: 'Off: background runs change things at any hour.',
  },
}

/** Every safeguard on, unless `state` says otherwise; unknown names are ignored. */
export function normalizeSafeguards(state: SafeguardState | undefined | null): Record<SafeguardName, boolean> {
  const out = {} as Record<SafeguardName, boolean>
  for (const name of SAFEGUARD_ORDER) out[name] = state?.[name] !== false
  return out
}

export function safeguardsOff(state: SafeguardState | undefined | null): SafeguardName[] {
  const all = normalizeSafeguards(state)
  return SAFEGUARD_ORDER.filter((n) => !all[n])
}

/** What a safeguard is called, by its server name (for an error or a tool hint). */
export function safeguardLabel(name: string): string {
  return (SAFEGUARD_TEXT as Record<string, { label: string }>)[name]?.label ?? name
}

/**
 * The warning beside "May make changes": what letting this steward act means, given the
 * safeguards it has switched off. Unobtrusive while all are on, explicit once any is off.
 */
export function ChangeWarning({ state, acting }: { state: SafeguardState | undefined | null; acting: boolean }) {
  const off = safeguardsOff(state)
  if (off.length === 0) {
    return (
      <p className={shared.help} style={{ marginTop: 4 }}>
        {acting ? 'It makes' : 'Switched on, it makes'} the changes its limits allow, without asking each time. Every
        safeguard is on.
      </p>
    )
  }
  const night = off.includes('window_only') ? ', also at night,' : ''
  return (
    <div className={`${shared.warnBox} ${styles.notice}`} role="note" style={{ marginTop: 4 }}>
      <strong>
        {acting ? 'It changes' : 'Switched on, it changes'} PCs without asking anyone{night}
      </strong>{' '}
      because {off.length === 1 ? '1 safeguard is' : `${off.length} safeguards are`} off (
      {off.map((n) => SAFEGUARD_TEXT[n].label).join(', ')}). A wrong task, or text a PC sends back, can make it do things you
      did not intend.
    </div>
  )
}

export interface SafeguardListProps {
  state: SafeguardState | undefined | null
  /** Omit to draw the switches read-only. */
  onChange?: (name: SafeguardName, on: boolean) => void
  disabled?: boolean
  footer?: ReactNode
}

/** The safeguards as switches, each with what it does, and the audit log that never switches off. */
export function SafeguardList({ state, onChange, disabled, footer }: SafeguardListProps) {
  const all = normalizeSafeguards(state)
  const off = SAFEGUARD_ORDER.filter((n) => !all[n]).length
  return (
    <div>
      <p className={shared.help} style={{ marginTop: 0 }}>
        {off === 0 ? 'All on.' : `${off} of ${SAFEGUARD_ORDER.length} off.`}
      </p>
      <ul className={styles.safeguards}>
        {SAFEGUARD_ORDER.map((name) => {
          const text = SAFEGUARD_TEXT[name]
          const on = all[name]
          const readOnly = onChange === undefined
          return (
            <li key={name} className={styles.safeguard}>
              <label className={`ts-switch${readOnly || disabled ? ' ts-switch--disabled' : ''}`}>
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={on}
                  aria-label={text.label}
                  checked={on}
                  disabled={readOnly || disabled}
                  onChange={(e) => onChange?.(name, e.target.checked)}
                />
                <span className="ts-switch__track" aria-hidden="true" />
              </label>
              <div>
                <div className={styles.safeguardLabel}>{text.label}</div>
                <div className={shared.help} style={{ margin: 0 }}>
                  {on ? text.on : text.off}
                </div>
              </div>
            </li>
          )
        })}
        <li className={styles.safeguard}>
          <span className={styles.safeguardFixed} aria-hidden="true">
            ●
          </span>
          <div>
            <div className={styles.safeguardLabel}>Log every action</div>
            <div className={shared.help} style={{ margin: 0 }}>
              Always on.
            </div>
          </div>
        </li>
      </ul>
      {footer}
    </div>
  )
}

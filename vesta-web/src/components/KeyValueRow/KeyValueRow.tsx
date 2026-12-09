import type { ReactNode } from 'react'
import styles from './KeyValueRow.module.css'

export interface KeyValueRowAction {
  label: string
  onClick: () => void
}

export interface KeyValueRowSourceBadge {
  label: string
  /** A CSS colour value: `var(--muted)` for the quiet states, `var(--ink-soft)` for one that needs a look. Never the accent — a tint is not a state. */
  color: string
}

export interface KeyValueRowProps {
  label: string
  help?: string
  /** Usually a plain string; a `ReactNode` so a value can carry its own mark (e.g. `<Status tone="ok">Enabled</Status>`). Rendered in mono, `white-space:nowrap` (`kc-value`) — a value like `thomas#1121` must never break mid-token. */
  value: ReactNode
  /** Wrap the value instead of truncating it (`kc-evidence`, not `kc-value`): for free-form text whose
   * whole length matters, such as an Admin setting holding a comma list, where an ellipsis would hide entries. */
  wrapValue?: boolean
  /** The Profile-style trailing button ("Change", "Manage", "Rotate" …). */
  action?: KeyValueRowAction
  /** The Admin-style trailing source chip (default/env/custom — see `ConfigSource`). */
  sourceBadge?: KeyValueRowSourceBadge
  /** A state chip shown before the source chip, e.g. a change waiting for a restart. */
  flag?: KeyValueRowSourceBadge
  className?: string
}

/** The label / help / value / action row shared by Profile and Admin, in the compact register. */
export default function KeyValueRow({ label, help, value, wrapValue, action, sourceBadge, flag, className }: KeyValueRowProps) {
  return (
    <div className={`${styles.row}${className ? ` ${className}` : ''}`}>
      <div className={`${styles.labelWrap} kc-cell`}>
        <div className={styles.label}>{label}</div>
        {help && <div className={styles.help}>{help}</div>}
      </div>
      <span className={`${styles.value} ${wrapValue ? 'kc-evidence' : 'kc-value'}`}>{value}</span>
      {flag && (
        <span className={`${styles.sourceBadge} kc-caps`} style={{ color: flag.color }}>
          {flag.label}
        </span>
      )}
      {sourceBadge && (
        <span className={`${styles.sourceBadge} kc-caps`} style={{ color: sourceBadge.color }}>
          {sourceBadge.label}
        </span>
      )}
      {action && (
        <button type="button" className={`ts-btn ${styles.action}`} onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  )
}

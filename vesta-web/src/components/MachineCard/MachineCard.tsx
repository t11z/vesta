import { Link } from 'react-router'
import type { FleetAgent } from '../../api/types'
import AvailabilityStrip from '../AvailabilityStrip/AvailabilityStrip'
import { formatAvailabilityPct } from '../availability'
import Status, { SeverityStatus } from '../Status/Status'
import styles from './MachineCard.module.css'

export interface MachineCardProps {
  machine: FleetAgent
  /** Second line under the finding: operating system and agent version. */
  system?: string
  /** Translucent over the Today hero's backdrop; opaque everywhere else. */
  glass?: boolean
  /**
   * With a handler the card selects (the name stays a link to the machine);
   * without one the whole card is the link.
   */
  selected?: boolean
  onSelect?: () => void
  className?: string
}

/**
 * One machine at a glance: its state as a word, the server's own one-line
 * finding (`FleetAgent.summary`), and the last seven days of availability.
 * Nothing here is derived client-side — the state and the sentence both come
 * from `health_rules.py` through `/api/fleet`.
 */
export default function MachineCard({ machine: m, system, glass, selected, onSelect, className }: MachineCardProps) {
  const to = `/fleet/${encodeURIComponent(m.agent_id)}`
  const classes = [
    styles.card,
    m.overall === 'crit' ? styles.alert : '',
    glass ? styles.glass : '',
    selected ? styles.selected : '',
    'kc-stagger-row',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  const body = (
    <>
      <span className={styles.finding} title={m.summary}>
        {m.summary}
      </span>
      {system && <span className={styles.system}>{system}</span>}
      <AvailabilityStrip availability={m.availability_7d} className={styles.strip} />
      <span className={styles.foot}>
        <span>7 days</span>
        <span>{formatAvailabilityPct(m.availability_7d?.online_pct)}</span>
      </span>
    </>
  )
  const state = m.online ? <SeverityStatus severity={m.overall} /> : <Status tone="alert">Offline</Status>

  if (!onSelect) {
    return (
      <Link to={to} className={classes}>
        <span className={styles.head}>
          <span className={styles.name}>{m.agent_id}</span>
          {state}
        </span>
        {body}
      </Link>
    )
  }

  return (
    <div className={classes}>
      <span className={styles.head}>
        <Link to={to} className={`${styles.name} ${styles.nameLink}`}>
          {m.agent_id}
        </Link>
        {state}
      </span>
      {body}
      <button
        type="button"
        className={styles.select}
        aria-pressed={Boolean(selected)}
        aria-label={`Select ${m.agent_id}`}
        onClick={onSelect}
      />
    </div>
  )
}

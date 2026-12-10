import { Link } from 'react-router'
import type { FleetAgent } from '../../api/types'
import { humanizeSectionName } from '../../views/host/sections'
import AvailabilityStrip from '../AvailabilityStrip/AvailabilityStrip'
import { formatAvailabilityPct } from '../availability'
import Status, { SeverityStatus } from '../Status/Status'
import styles from './MachineCard.module.css'

/** Open findings named on a card before the rest collapse into "+N". */
const FINDINGS_SHOWN = 3

export interface MachineCardProps {
  machine: FleetAgent
  /** Line under the findings: operating system, agent version, last push. */
  system?: string
  /** Translucent over the Today hero's backdrop; opaque everywhere else. */
  glass?: boolean
  className?: string
}

/**
 * One machine at a glance, and the way into it: the whole card links to the
 * machine's page. It carries its state as a word, the server's own one-line
 * finding (`FleetAgent.summary`), the names of every section that needs
 * attention, and the last seven days of availability. Nothing here is derived
 * client-side — state, sentence and flagged sections all come from
 * `health_rules.py` through `/api/fleet`.
 */
export default function MachineCard({ machine: m, system, glass, className }: MachineCardProps) {
  const to = `/fleet/${encodeURIComponent(m.agent_id)}`
  const classes = [styles.card, m.overall === 'crit' ? styles.alert : '', glass ? styles.glass : '', 'kc-stagger-row', className ?? '']
    .filter(Boolean)
    .join(' ')

  const flagged = (m.flagged_sections ?? []).map(humanizeSectionName)
  const findings =
    flagged.length > FINDINGS_SHOWN
      ? `${flagged.slice(0, FINDINGS_SHOWN).join(' · ')} +${flagged.length - FINDINGS_SHOWN}`
      : flagged.join(' · ')

  return (
    <Link to={to} className={classes}>
      <span className={styles.head}>
        <span className={styles.name}>{m.agent_id}</span>
        {m.online ? <SeverityStatus severity={m.overall} /> : <Status tone="alert">Offline</Status>}
      </span>
      <span className={styles.finding} title={m.summary}>
        {m.summary}
      </span>
      {findings && (
        <span className={styles.flagged} title={flagged.join(', ')}>
          <span className="ts-sr">Needs attention: </span>
          {findings}
        </span>
      )}
      {system && <span className={styles.system}>{system}</span>}
      <span className={styles.bottom}>
        <AvailabilityStrip availability={m.availability_7d} />
        <span className={styles.foot}>
          <span>7 days</span>
          <span>{formatAvailabilityPct(m.availability_7d?.online_pct)}</span>
        </span>
      </span>
    </Link>
  )
}

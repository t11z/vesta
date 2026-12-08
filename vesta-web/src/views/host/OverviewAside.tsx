import type { HostSection } from '../../api/types'
import Panel from '../../components/Panel/Panel'
import { useAgentChanges } from './api'
import { formatRelativeTime, formatSince } from './format'
import { postureFacts, type AgentChange } from './overview'
import { humanizeSectionName } from './sections'
import styles from './FleetHost.module.css'

/** How many changes the panel lists before it counts the rest. */
const MAX_CHANGES = 8

const KIND_WORD: Record<AgentChange['kind'], string> = { added: 'Added', removed: 'Removed', changed: 'Changed' }

export interface OverviewAsideProps {
  agentId: string
  sections: HostSection[]
  onOpenSection: (section: HostSection) => void
}

/**
 * The two things an admin checks that are not findings: what changed on the
 * machine without being asked for (the inventory diff against yesterday's
 * snapshot), and which standing facts it carries (posture, ADR-0058).
 */
export default function OverviewAside({ agentId, sections, onOpenSection }: OverviewAsideProps) {
  const changes = useAgentChanges(agentId, 1)
  const posture = postureFacts(sections)
  const rows = changes.data?.changes ?? []
  const baseline = changes.data?.baseline ?? null

  return (
    <>
      <Panel
        className="kc-swap"
        title="Changed since yesterday"
        flush
        actions={rows.length > 0 ? <span className="ts-label">{rows.length}</span> : undefined}
        foot={baseline ? <span className={styles.asideFoot}>against the snapshot of {formatRelativeTime(baseline)}</span> : undefined}
      >
        {rows.length === 0 ? (
          <p className={styles.asideEmpty}>
            {changes.isPending ? 'Comparing snapshots…' : baseline ? 'No inventory change' : 'No earlier snapshot to compare'}
          </p>
        ) : (
          <ul className={styles.check}>
            {rows.slice(0, MAX_CHANGES).map((c, i) => (
              <li key={`${c.section}-${c.kind}-${c.key}-${i}`}>
                <span className={styles.checkKind}>
                  {KIND_WORD[c.kind]} · {humanizeSectionName(c.section)}
                </span>
                <b>{c.key}</b>
                {c.detail && <span className={styles.checkDetail}>{c.detail}</span>}
              </li>
            ))}
            {rows.length > MAX_CHANGES && (
              <li>
                <span className={styles.checkDetail}>{rows.length - MAX_CHANGES} more</span>
              </li>
            )}
          </ul>
        )}
      </Panel>

      {posture.length > 0 && (
        <Panel className="kc-swap" title="Posture" flush actions={<span className="ts-label">{posture.length} standing</span>}>
          <ul className={styles.check}>
            {posture.map((s) => (
              <li key={s.name}>
                <button type="button" className={styles.checkButton} onClick={() => onOpenSection(s)}>
                  <b>{humanizeSectionName(s.name)}</b>
                  <span className={styles.checkDetail}>
                    {[s.reason ?? s.summary, formatSince(s.age_seconds)].filter(Boolean).join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  )
}

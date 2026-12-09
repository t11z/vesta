import { Link } from 'react-router'
import type { FleetAgent } from '../../api/types'
import { formatAvailabilityPct } from '../../components/availability'
import Loading from '../../components/Loading/Loading'
import Panel from '../../components/Panel/Panel'
import Status, { SeverityStatus } from '../../components/Status/Status'
import { useAgentDetail } from '../host/api'
import { formatSince } from '../host/format'
import { humanizeSectionName } from '../host/sections'
import { normalizeSections } from '../host/types'
import { osLabel, relativePush } from './format'
import styles from './Fleet.module.css'

/**
 * The machine picked in the list: its open findings by name, each with the
 * rule's own reason, and the way into its page. The findings come from the
 * host's detail (`/api/agent/{id}`), fetched for the one selected machine.
 */
export default function SelectedMachine({ machine: m }: { machine: FleetAgent }) {
  const detail = useAgentDetail(m.agent_id)
  const open = detail.data ? normalizeSections(detail.data.health.sections).filter((s) => s.attention) : []

  return (
    <Panel
      title={m.agent_id}
      flush
      actions={m.agent_version ? <span className="ts-label">Agent {m.agent_version}</span> : undefined}
      foot={
        <Link to={`/fleet/${encodeURIComponent(m.agent_id)}`} className={`ts-btn ts-btn--primary ${styles.openButton}`}>
          Open machine
        </Link>
      }
    >
      <div key={m.agent_id} className="kc-swap">
      <div className={styles.selectedHead}>
        {m.online ? <SeverityStatus severity={m.overall} /> : <Status tone="alert">Offline</Status>}
        <p className={styles.selectedSummary}>{m.summary}</p>
      </div>

      {detail.isPending && <Loading className={styles.findingsLoading}>Loading findings…</Loading>}

      {open.length > 0 && (
        <ul className={`${styles.findings} kc-swap`}>
          {open.map((s) => (
            <li key={s.name}>
              <Link
                to={`/fleet/${encodeURIComponent(m.agent_id)}?section=${encodeURIComponent(s.name)}`}
                className={styles.findingName}
              >
                {humanizeSectionName(s.name)}
              </Link>
              <span className={styles.findingMeta}>
                {/* A reason that only repeats the summary above is left out. */}
                {[(s.reason ?? s.summary) === m.summary ? null : (s.reason ?? s.summary), formatSince(s.age_seconds)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}

      <dl className={`ts-kv ${styles.facts}`}>
        <dt>System</dt>
        <dd>{osLabel(m.os)}</dd>
        <dt>Last push</dt>
        <dd>{relativePush(m.collected_at)}</dd>
        <dt>Online, 7 days</dt>
        <dd>{formatAvailabilityPct(m.availability_7d?.online_pct)}</dd>
      </dl>
      </div>
    </Panel>
  )
}

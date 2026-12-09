import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../../api/client'
import type { LogResponse, Severity } from '../../api/types'
import Panel from '../../components/Panel/Panel'
import { severityWord } from '../../components/Status/Status'
import { formatLogTimestamp } from '../log/format'
import AvailabilityPanel from './AvailabilityPanel'
import styles from './FleetHost.module.css'

/** A day's worst-of health as a strip cell. A posture-only day had no incident and reads as clean. */
function dayClass(overall: Severity): 'ok' | 'alert' | 'neutral' | 'unknown' {
  switch (overall) {
    case 'crit':
      return 'alert'
    case 'warn':
      return 'neutral'
    case 'unknown':
      return 'unknown'
    default:
      return 'ok'
  }
}

const LEGEND_WORD = { ok: 'Healthy', neutral: 'Warning', alert: 'Critical', unknown: 'No data' } as const

/** How many of the machine's log rows the tab lists; the Log view has the rest. */
const EVENT_ROWS = 12

export interface ActivityTabProps {
  agentId: string
  /** Worst-of health per stored day, oldest first (`AgentDetail.history`). */
  history: { collected_at: string; overall: Severity }[]
}

/** When the machine was reachable, how its health read day by day, and what was logged about it. */
export default function ActivityTab({ agentId, history }: ActivityTabProps) {
  const log = useQuery({
    queryKey: ['log', 'host', agentId],
    queryFn: () => api.get<LogResponse>(`/api/log?q=${encodeURIComponent(agentId)}`),
  })
  const rows = (log.data?.rows ?? []).filter((r) => r.host === agentId).slice(0, EVENT_ROWS)

  return (
    <>
      <AvailabilityPanel agentId={agentId} />

      {history.length > 0 && (
        <Panel title="Health" actions={<span className="ts-label">{history.length} days</span>}>
          <div
            className={styles.days}
            style={{ gridTemplateColumns: `repeat(${history.length}, minmax(0, 1fr))` }}
            role="img"
            aria-label={`Worst state per day over ${history.length} days`}
          >
            {history.map((h) => (
              <i
                key={h.collected_at}
                className={styles[`day_${dayClass(h.overall)}`]}
                title={`${h.collected_at.slice(0, 10)}: ${severityWord(h.overall)}`}
              />
            ))}
          </div>
          <div className={styles.legend} aria-hidden="true">
            {(['ok', 'neutral', 'alert', 'unknown'] as const).map((k) => (
              <span key={k} className={styles.legendItem}>
                <i className={styles[`day_${k}`]} />
                {LEGEND_WORD[k]}
              </span>
            ))}
          </div>
        </Panel>
      )}

      <Panel
        title="Events"
        flush
        foot={
          <Link to="/log" className="ts-link ts-link--quiet">
            Open log
          </Link>
        }
      >
        {rows.length === 0 ? (
          <p className={styles.asideEmpty}>{log.isPending ? 'Reading the log…' : 'Nothing logged for this machine'}</p>
        ) : (
          <div className={styles.scroll}>
            <table className="ts-table">
              <caption className="ts-sr">Latest log rows for {agentId}</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Event</th>
                  <th scope="col" className="ts-table__right">
                    Kind
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.ts}-${i}`}>
                    <td className="ts-table__mono">{formatLogTimestamp(r.ts)}</td>
                    <td className={styles.eventCell}>
                      {r.what}
                      {r.message && <span>{r.message}</span>}
                    </td>
                    <td className="ts-table__mono ts-table__right">{r.tag.toLowerCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  )
}

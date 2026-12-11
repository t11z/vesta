import { Fragment, useState } from 'react'
import { Link } from 'react-router'
import Panel from '../../components/Panel/Panel'
import Status from '../../components/Status/Status'
import type { WebfilterBypassRequest, WebfilterOverview } from '../host/types'
import { formatRelativeTime } from '../host/format'
import { WEBFILTER_STATE_WORD, webfilterState } from './model'
import styles from './Rules.module.css'
import WebFilterSetupModal from './WebFilterSetupModal'

export interface WebFilterTabProps {
  overviews: WebfilterOverview[]
  /** Hosts whose overview could not be read; listed, never guessed. */
  unreadable: string[]
  requests: { agentId: string; request: WebfilterBypassRequest }[]
  /** False while Needs you holds the view's one primary action. */
  primary: boolean
}

function labels(o: WebfilterOverview, keys: string[]): string {
  const byKey = new Map(o.categories.map((c) => [c.key, c.label]))
  return keys.map((k) => byKey.get(k) ?? k).join(', ')
}

const ENFORCEMENT_WORD = { off: 'off', log_only: 'log only', protect: 'protect' } as const

/** Rules → Web filter: one row per machine whose filter is on, the rest named below. */
export default function WebFilterTab({ overviews, unreadable, requests, primary }: WebFilterTabProps) {
  const on = overviews.filter((o) => o.config.enforcement !== 'off')
  const off = overviews.filter((o) => o.config.enforcement === 'off').map((o) => o.agent_id)
  const [adding, setAdding] = useState(false)

  return (
    <>
      <Panel
        title="Machines with a web filter"
        flush
        actions={
          <button type="button" className={primary ? 'ts-btn ts-btn--primary' : 'ts-btn'} onClick={() => setAdding(true)}>
            Set up a filter
          </button>
        }
        foot={
          off.length + unreadable.length > 0 ? (
            <span className={styles.foot}>
              {off.length > 0 && (
                <>
                  No web filter:{' '}
                  {off.map((id, i) => (
                    <Fragment key={id}>
                      {i > 0 && ', '}
                      <Link to={`/rules/web-filter/${encodeURIComponent(id)}`} className="ts-link ts-link--quiet">
                        {id}
                      </Link>
                    </Fragment>
                  ))}
                  .
                </>
              )}
              {unreadable.length > 0 && ` Could not read: ${unreadable.join(', ')}.`}
            </span>
          ) : undefined
        }
      >
        {on.length === 0 ? (
          <p className={styles.empty}>No machine has a web filter. Set one up to block categories or domains on a machine.</p>
        ) : (
          <div className={styles.scroll}>
            <table className={`ts-table ts-table--selectable ${styles.table}`}>
              <colgroup>
                <col style={{ width: 150 }} />
                <col />
                <col style={{ width: 230 }} />
                <col style={{ width: 150 }} />
                <col style={{ width: 120 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Machine</th>
                  <th scope="col">Always</th>
                  <th scope="col">Schedule</th>
                  <th scope="col">State</th>
                  <th scope="col" className={`ts-table__right ${styles.right}`}>
                    Applied
                  </th>
                </tr>
              </thead>
              <tbody>
                {on.map((o) => {
                  const state = webfilterState(o)
                  const windows = o.schedule.windows.filter((w) => w.enabled)
                  const own = o.custom.length
                  const waiting = requests.filter((r) => r.agentId === o.agent_id).length
                  return (
                    <tr key={o.agent_id}>
                      <td>
                        <Link to={`/rules/web-filter/${encodeURIComponent(o.agent_id)}`} className={`ts-link ts-link--quiet ${styles.main}`}>
                          {o.agent_id}
                        </Link>
                        <span className={styles.sub}>{ENFORCEMENT_WORD[o.config.enforcement]}</span>
                      </td>
                      <td>
                        <span className={styles.main}>{o.config.categories.length > 0 ? labels(o, o.config.categories) : 'no category'}</span>
                        <span className={styles.sub}>
                          {own > 0 ? `${own} own ${own === 1 ? 'domain' : 'domains'}` : 'no own domains'}
                          {waiting > 0 && ` · ${waiting} ${waiting === 1 ? 'request' : 'requests'} waiting`}
                        </span>
                      </td>
                      <td>
                        {windows.length === 0 ? (
                          <span className={styles.sub}>none</span>
                        ) : (
                          windows.map((w) => (
                            <span key={w.id} className={styles.sub}>
                              <span className={styles.main}>{w.label || 'Window'}</span> {w.day_keys.join(' ')} {w.start}–{w.end}
                            </span>
                          ))
                        )}
                        {o.schedule.stricter && <span className={styles.sub}>active now</span>}
                      </td>
                      <td>{state === 'off' ? null : <Status tone={state === 'applied' ? 'ok' : 'alert'}>{WEBFILTER_STATE_WORD[state]}</Status>}</td>
                      <td className={`ts-table__mono ${styles.right}`}>
                        {o.applied.at ? formatRelativeTime(o.applied.at) : 'never'}
                        {state === 'pending' && o.config.updated_at && <span className={styles.sub}>changed {formatRelativeTime(o.config.updated_at)}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <WebFilterSetupModal open={adding} onClose={() => setAdding(false)} agentIds={off} />
    </>
  )
}

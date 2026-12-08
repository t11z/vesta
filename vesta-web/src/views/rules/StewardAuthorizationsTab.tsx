import { Link } from 'react-router'
import Panel from '../../components/Panel/Panel'
import type { StewardAuthorization } from '../admin/types'
import { formatRelativeTime } from '../host/format'
import styles from './Rules.module.css'

export interface StewardAuthorizationsTabProps {
  authorizations: StewardAuthorization[]
  titles: Record<string, string>
}

function scopeWord(scope: string[] | string): string {
  if (scope === 'server' || (Array.isArray(scope) && scope.length === 1 && scope[0] === 'server')) return 'the server'
  return Array.isArray(scope) ? scope.join(', ') : scope
}

function usedToday(a: StewardAuthorization): number {
  return Object.values(a.attempts_last_24h ?? {}).reduce((n, v) => n + v, 0)
}

/**
 * Rules → Steward authorizations (ADR-0072): what a steward may change on its
 * own, given ahead. Granting and revoking stay with the steward in Admin →
 * Stewards, where the spec the authorization is bound to is shown.
 */
export default function StewardAuthorizationsTab({ authorizations, titles }: StewardAuthorizationsTabProps) {
  return (
    <Panel
      title="What stewards may change on their own"
      flush
      actions={
        <Link to="/admin/stewards" className="ts-btn ts-btn--ghost">
          Open Stewards
        </Link>
      }
    >
      {authorizations.length === 0 ? (
        <p className={styles.empty}>No authorization in force: every change a steward proposes waits for a person.</p>
      ) : (
        <div className={styles.scroll}>
          <table className={`ts-table ts-table--selectable ${styles.table}`}>
            <colgroup>
              <col style={{ width: 160 }} />
              <col />
              <col style={{ width: 170 }} />
              <col style={{ width: 130 }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Steward</th>
                <th scope="col">May run</th>
                <th scope="col">Applies to</th>
                <th scope="col" className={`ts-table__right ${styles.right}`}>
                  Last 24 h
                </th>
              </tr>
            </thead>
            <tbody>
              {authorizations.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link to={`/admin/stewards/${encodeURIComponent(a.steward_id)}`} className={`ts-link ts-link--quiet ${styles.main}`}>
                      {titles[a.steward_id] ?? a.steward_id}
                    </Link>
                  </td>
                  <td>
                    <span className={`${styles.main} ts-table__mono`}>{a.tool}</span>
                    <span className={styles.sub}>
                      up to {a.max_attempts_per_day} a day · until {new Date(a.expires_at).toLocaleDateString()}
                      {a.note && ` · ${a.note}`}
                    </span>
                  </td>
                  <td>{scopeWord(a.scope)}</td>
                  <td className={`ts-table__mono ${styles.right}`}>
                    {usedToday(a)} {usedToday(a) === 1 ? 'use' : 'uses'}
                    <span className={styles.sub}>granted {formatRelativeTime(a.granted_at)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

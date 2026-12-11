import { useState } from 'react'
import { ApiError } from '../../api/client'
import Panel from '../../components/Panel/Panel'
import Status from '../../components/Status/Status'
import { formatRelativeTime } from '../host/format'
import { useRemoveSuppression } from '../host/api'
import { isUnused, UNUSED_AFTER_DAYS, type TrackedSuppression } from './model'
import styles from './Rules.module.css'
import ConfirmModal from '../admin/ConfirmModal'
import SuppressionModal from './SuppressionModal'

export interface SuppressionsTabProps {
  rules: TrackedSuppression[]
  agentIds: string[]
  now: Date
}

/**
 * Rules → Suppressions: reliability events that never count
 * against a machine's health. A machine's page offers "suppress on this
 * machine" from the event itself; this is where all of them are reviewed.
 */
export default function SuppressionsTab({ rules, agentIds, now }: SuppressionsTabProps) {
  const [adding, setAdding] = useState(false)
  const remove = useRemoveSuppression()

  // Kept apart from `open` so the dialog's text stays put while it fades out.
  const [confirm, setConfirm] = useState<{ open: boolean; rule: TrackedSuppression | null }>({ open: false, rule: null })
  const closeConfirm = () => setConfirm((c) => ({ ...c, open: false }))

  const error = remove.error instanceof ApiError ? remove.error.message : remove.isError ? 'Something went wrong. Try again.' : null

  return (
    <>
      <Panel
        title="Events that do not count toward reliability"
        flush
        actions={
          <button type="button" className="ts-btn ts-btn--primary" onClick={() => setAdding(true)}>
            New suppression
          </button>
        }
      >
        {rules.length === 0 ? (
          <p className={styles.empty}>No suppressions: every reliability event counts.</p>
        ) : (
          <div className={styles.scroll}>
            <table className={`ts-table ${styles.table}`}>
              <colgroup>
                <col style={{ width: 150 }} />
                <col />
                <col style={{ width: 140 }} />
                <col style={{ width: 130 }} />
                <col style={{ width: 96 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Applies to</th>
                  <th scope="col">Event</th>
                  <th scope="col">State</th>
                  <th scope="col" className={`ts-table__right ${styles.right}`}>
                    Matched
                  </th>
                  <th scope="col" className={`ts-table__right ${styles.right}`}>
                    <span className="ts-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td>{r.agent_id || 'All machines'}</td>
                    <td>
                      <span className={styles.main}>
                        {r.source ? `${r.source} ` : ''}event {r.event_id}
                      </span>
                      {(r.note || r.created_by) && (
                        <span className={styles.sub}>
                          {r.note}
                          {r.note && r.created_by && ' · '}
                          {r.created_by && `by ${r.created_by}`}
                        </span>
                      )}
                    </td>
                    <td>
                      {isUnused(r, now) ? <Status tone="neutral">Unused {UNUSED_AFTER_DAYS} d</Status> : <Status tone="ok">In effect</Status>}
                    </td>
                    <td className={`ts-table__mono ${styles.right}`}>
                      {r.last_matched_at ? formatRelativeTime(r.last_matched_at) : 'never'}
                      <span className={styles.sub}>{r.match_count ?? 0} total</span>
                    </td>
                    <td className={styles.right}>
                      <button
                        type="button"
                        className="ts-btn ts-btn--danger"
                        onClick={() => setConfirm({ open: true, rule: r })}
                        disabled={remove.isPending && remove.variables === r.id}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {error && <p className={styles.error}>{error}</p>}

      <SuppressionModal open={adding} onClose={() => setAdding(false)} agentIds={agentIds} />

      <ConfirmModal
        open={confirm.open}
        title="Remove suppression"
        confirmLabel={remove.isPending ? 'Removing…' : 'Remove suppression'}
        onConfirm={() => confirm.rule && remove.mutate(confirm.rule.id, { onSettled: closeConfirm })}
        onClose={closeConfirm}
        busy={remove.isPending}
      >
        <p className={styles.confirmText}>
          {confirm.rule
            ? `Event ${confirm.rule.event_id} counts toward reliability on ${confirm.rule.agent_id || 'all machines'} again.`
            : ''}
        </p>
      </ConfirmModal>
    </>
  )
}

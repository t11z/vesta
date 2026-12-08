import { useState } from 'react'
import { ApiError } from '../../api/client'
import Panel from '../../components/Panel/Panel'
import Status from '../../components/Status/Status'
import { formatRelativeTime } from '../host/format'
import { useAddSuppression, useRemoveSuppression } from '../host/api'
import { isUnused, UNUSED_AFTER_DAYS, type TrackedSuppression } from './model'
import styles from './Rules.module.css'
import ConfirmModal from '../admin/ConfirmModal'

export interface SuppressionsTabProps {
  rules: TrackedSuppression[]
  agentIds: string[]
  now: Date
}

/**
 * Rules → Suppressions (ADR-0041): reliability events that never count
 * against a machine's health. A machine's page offers "suppress on this
 * machine" from the event itself; this is where all of them are reviewed.
 */
export default function SuppressionsTab({ rules, agentIds, now }: SuppressionsTabProps) {
  const [eventId, setEventId] = useState('')
  const [source, setSource] = useState('')
  const [agentId, setAgentId] = useState('')
  const [note, setNote] = useState('')
  const add = useAddSuppression()
  const remove = useRemoveSuppression()

  // Kept apart from `open` so the dialog's text stays put while it fades out.
  const [confirm, setConfirm] = useState<{ open: boolean; rule: TrackedSuppression | null }>({ open: false, rule: null })
  const closeConfirm = () => setConfirm((c) => ({ ...c, open: false }))

  const error = [add, remove].map((m) => (m.error instanceof ApiError ? m.error.message : m.isError ? 'Something went wrong. Try again.' : null)).find(Boolean)

  return (
    <>
      <Panel title="Events that do not count toward reliability" flush>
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

      <Panel title="Add suppression" flush>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            const id = Number(eventId)
            if (!Number.isInteger(id)) return
            add.mutate(
              { event_id: id, source: source.trim() || undefined, agent_id: agentId || undefined, note: note.trim() || undefined },
              {
                onSuccess: () => {
                  setEventId('')
                  setSource('')
                  setNote('')
                },
              },
            )
          }}
        >
          <label className={styles.field}>
            <span>Applies to</span>
            <select className={styles.select} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">All machines</option>
              {agentIds.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Event id</span>
            <input type="text" inputMode="numeric" className={styles.text} value={eventId} onChange={(e) => setEventId(e.target.value)} required />
          </label>
          <label className={styles.field}>
            <span>Source</span>
            <input type="text" className={styles.text} value={source} placeholder="any" onChange={(e) => setSource(e.target.value)} />
          </label>
          <label className={`${styles.field} ${styles.grow}`}>
            <span>Note</span>
            <input type="text" className={styles.text} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="ts-btn" disabled={!Number.isInteger(Number(eventId)) || eventId.trim() === '' || add.isPending}>
            {add.isPending ? 'Adding…' : 'Add suppression'}
          </button>
        </form>
        {error && <p className={styles.error}>{error}</p>}
      </Panel>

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

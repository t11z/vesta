import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../api/client'
import Panel from '../../components/Panel/Panel'
import type { TicketRuleVocabulary } from '../admin/types'
import { formatRelativeTime } from '../host/format'
import { decisionWord, eventWord, TICKET_DEFAULTS, type TrackedTicketRule } from './model'
import styles from './Rules.module.css'
import ConfirmModal from '../admin/ConfirmModal'

export interface TicketRulesTabProps {
  rules: TrackedTicketRule[]
  vocabulary: TicketRuleVocabulary | undefined
  agentIds: string[]
}

/** Rules → Auto-tickets: which alerts open a ticket, and the built-in defaults a rule deviates from. */
export default function TicketRulesTab({ rules, vocabulary, agentIds }: TicketRulesTabProps) {
  const queryClient = useQueryClient()
  const [eventType, setEventType] = useState('')
  const [section, setSection] = useState('')
  const [agentId, setAgentId] = useState('')
  const [decision, setDecision] = useState('')
  const [note, setNote] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin', 'ticket-rules'] })

  const add = useMutation({
    mutationFn: () =>
      api.post<{ rules: TrackedTicketRule[]; warnings: string[] }>('/api/ticket-rules', { event_type: eventType, section, agent_id: agentId, decision, note }),
    onSuccess: (res) => {
      setWarnings(res.warnings)
      setSection('')
      setNote('')
      void invalidate()
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete<{ ok: boolean }>(`/api/ticket-rules/${id}`),
    onSuccess: () => void invalidate(),
  })

  // Kept apart from `open` so the dialog's text stays put while it fades out.
  const [confirm, setConfirm] = useState<{ open: boolean; rule: TrackedTicketRule | null }>({ open: false, rule: null })
  const closeConfirm = () => setConfirm((c) => ({ ...c, open: false }))

  const sections = eventType && vocabulary ? (vocabulary.sections[eventType] ?? []) : []
  const error = [add, remove].map((m) => (m.error instanceof ApiError ? m.error.message : m.isError ? 'Something went wrong. Try again.' : null)).find(Boolean)

  return (
    <>
      <Panel title="Which alerts open a ticket" flush>
        <div className={styles.scroll}>
          <table className={`ts-table ${styles.table}`}>
            <colgroup>
              <col style={{ width: 150 }} />
              <col />
              <col style={{ width: 170 }} />
              <col style={{ width: 130 }} />
              <col style={{ width: 96 }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Applies to</th>
                <th scope="col">When</th>
                <th scope="col">Then</th>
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
                    <span className={styles.main}>{eventWord(r.event_type)}</span>
                    <span className={styles.sub}>
                      {r.section || 'any section'}
                      {r.note && ` · ${r.note}`}
                    </span>
                  </td>
                  <td>{decisionWord(r.decision)}</td>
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
              <tr className={styles.dim}>
                <td>All machines</td>
                <td colSpan={4}>
                  <span className={styles.main}>Built-in</span>
                  <span className={styles.sub}>{TICKET_DEFAULTS}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Add rule" flush>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            add.mutate()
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
            <span>When</span>
            <select
              className={styles.select}
              value={eventType}
              onChange={(e) => {
                setEventType(e.target.value)
                setSection('')
              }}
              required
            >
              <option value="">Choose…</option>
              {vocabulary?.event_types.map((t) => (
                <option key={t} value={t}>
                  {eventWord(t)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Section</span>
            <select className={styles.select} value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">Any section</option>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Then</span>
            <select className={styles.select} value={decision} onChange={(e) => setDecision(e.target.value)} required>
              <option value="">Choose…</option>
              {vocabulary?.decisions.map((d) => (
                <option key={d} value={d}>
                  {decisionWord(d)}
                </option>
              ))}
            </select>
          </label>
          <label className={`${styles.field} ${styles.grow}`}>
            <span>Note</span>
            <input type="text" className={styles.text} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="ts-btn" disabled={!eventType || !decision || add.isPending}>
            {add.isPending ? 'Adding…' : 'Add rule'}
          </button>
        </form>
        {error && <p className={styles.error}>{error}</p>}
        {warnings.length > 0 && <p className={styles.notice}>{warnings.join(' ')}</p>}
      </Panel>

      <ConfirmModal
        open={confirm.open}
        title="Remove rule"
        confirmLabel={remove.isPending ? 'Removing…' : 'Remove rule'}
        onConfirm={() => confirm.rule && remove.mutate(confirm.rule.id, { onSettled: closeConfirm })}
        onClose={closeConfirm}
        busy={remove.isPending}
      >
        <p className={styles.confirmText}>
          {confirm.rule
            ? `Remove the rule for ${eventWord(confirm.rule.event_type)} on ${confirm.rule.agent_id || 'all machines'}? Its alerts follow the built-in defaults again.`
            : ''}
        </p>
      </ConfirmModal>
    </>
  )
}

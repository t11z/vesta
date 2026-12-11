import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../api/client'
import Modal from '../../components/Modal/Modal'
import type { TicketRuleVocabulary } from '../admin/types'
import { decisionWord, eventWord, type TrackedTicketRule } from './model'
import styles from './Rules.module.css'

export interface TicketRuleModalProps {
  open: boolean
  onClose: () => void
  vocabulary: TicketRuleVocabulary | undefined
  agentIds: string[]
  /** The server's warnings about the rule just added, e.g. one that shadows another. */
  onAdded: (warnings: string[]) => void
}

/** Rules → Auto-tickets → New rule. `POST /api/ticket-rules`. */
export default function TicketRuleModal({ open, onClose, vocabulary, agentIds, onAdded }: TicketRuleModalProps) {
  const queryClient = useQueryClient()
  const [eventType, setEventType] = useState('')
  const [section, setSection] = useState('')
  const [agentId, setAgentId] = useState('')
  const [decision, setDecision] = useState('')
  const [note, setNote] = useState('')

  const reset = () => {
    setEventType('')
    setSection('')
    setAgentId('')
    setDecision('')
    setNote('')
  }

  const add = useMutation({
    mutationFn: () =>
      api.post<{ rules: TrackedTicketRule[]; warnings: string[] }>('/api/ticket-rules', {
        event_type: eventType,
        section,
        agent_id: agentId,
        decision,
        note: note.trim(),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'ticket-rules'] })
      onAdded(res.warnings)
      reset()
      onClose()
    },
  })

  const close = () => {
    reset()
    add.reset()
    onClose()
  }

  const sections = eventType && vocabulary ? (vocabulary.sections[eventType] ?? []) : []

  return (
    <Modal
      open={open}
      onClose={close}
      title="New auto-ticket rule"
      actions={
        <>
          <button type="button" className="ts-btn ts-btn--ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="ticket-rule-form" className="ts-btn ts-btn--primary" disabled={!eventType || !decision || add.isPending}>
            {add.isPending ? 'Adding…' : 'Add rule'}
          </button>
        </>
      }
    >
      <form
        id="ticket-rule-form"
        className={styles.modalForm}
        onSubmit={(e) => {
          e.preventDefault()
          if (eventType && decision) add.mutate()
        }}
      >
        <p className={styles.modalLead}>A rule changes whether an alert opens a ticket. The most specific rule wins over the built-in default.</p>
        {add.isError && <p className={styles.modalError}>{add.error instanceof ApiError ? add.error.message : 'Could not add the rule. Try again.'}</p>}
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
          <select className={styles.select} value={section} onChange={(e) => setSection(e.target.value)} disabled={sections.length === 0}>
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
        <label className={styles.field}>
          <span>Note</span>
          <input type="text" className={styles.text} value={note} placeholder="Why this rule exists" onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  )
}

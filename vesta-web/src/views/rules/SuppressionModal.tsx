import { useState } from 'react'
import { ApiError } from '../../api/client'
import Modal from '../../components/Modal/Modal'
import { useAddSuppression } from '../host/api'
import styles from './Rules.module.css'

export interface SuppressionModalProps {
  open: boolean
  onClose: () => void
  agentIds: string[]
}

/** Rules → Suppressions → New suppression. `POST /api/reliability/suppressions`. */
export default function SuppressionModal({ open, onClose, agentIds }: SuppressionModalProps) {
  const [eventId, setEventId] = useState('')
  const [source, setSource] = useState('')
  const [agentId, setAgentId] = useState('')
  const [note, setNote] = useState('')
  const add = useAddSuppression()

  const reset = () => {
    setEventId('')
    setSource('')
    setAgentId('')
    setNote('')
  }
  const close = () => {
    reset()
    add.reset()
    onClose()
  }

  const valid = eventId.trim() !== '' && Number.isInteger(Number(eventId))

  return (
    <Modal
      open={open}
      onClose={close}
      title="New suppression"
      actions={
        <>
          <button type="button" className="ts-btn ts-btn--ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="suppression-form" className="ts-btn ts-btn--primary" disabled={!valid || add.isPending}>
            {add.isPending ? 'Adding…' : 'Add suppression'}
          </button>
        </>
      }
    >
      <form
        id="suppression-form"
        className={styles.modalForm}
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          add.mutate(
            { event_id: Number(eventId), source: source.trim() || undefined, agent_id: agentId || undefined, note: note.trim() || undefined },
            {
              onSuccess: () => {
                reset()
                onClose()
              },
            },
          )
        }}
      >
        <p className={styles.modalLead}>A suppressed reliability event no longer counts against a machine's health.</p>
        {add.isError && <p className={styles.modalError}>{add.error instanceof ApiError ? add.error.message : 'Could not add the suppression. Try again.'}</p>}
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
          <input type="text" className={styles.text} value={source} placeholder="Any source" onChange={(e) => setSource(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Note</span>
          <input type="text" className={styles.text} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  )
}

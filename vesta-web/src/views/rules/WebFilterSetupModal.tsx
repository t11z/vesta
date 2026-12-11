import { useState } from 'react'
import { useNavigate } from 'react-router'
import Modal from '../../components/Modal/Modal'
import styles from './Rules.module.css'

export interface WebFilterSetupModalProps {
  open: boolean
  onClose: () => void
  /** Machines whose filter is off: the ones a filter can be set up on. */
  agentIds: string[]
}

/**
 * Rules → Web filter → Set up a filter. A web filter is per machine and has
 * one editor, so this only picks the machine and opens that editor.
 */
export default function WebFilterSetupModal({ open, onClose, agentIds }: WebFilterSetupModalProps) {
  const navigate = useNavigate()
  const [agentId, setAgentId] = useState('')
  const close = () => {
    setAgentId('')
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Set up a web filter"
      actions={
        <>
          <button type="button" className="ts-btn ts-btn--ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="webfilter-setup-form" className="ts-btn ts-btn--primary" disabled={!agentId}>
            Open filter
          </button>
        </>
      }
    >
      <form
        id="webfilter-setup-form"
        className={styles.modalForm}
        onSubmit={(e) => {
          e.preventDefault()
          if (agentId) navigate(`/rules/web-filter/${encodeURIComponent(agentId)}`)
        }}
      >
        {agentIds.length === 0 ? (
          <p className={styles.modalLead}>Every machine already has a web filter. Open one from the table to change it.</p>
        ) : (
          <>
            <p className={styles.modalLead}>Choose the machine. Its filter opens with enforcement off; nothing changes until you turn it on.</p>
            <label className={styles.field}>
              <span>Machine</span>
              <select className={styles.select} value={agentId} onChange={(e) => setAgentId(e.target.value)} required>
                <option value="">Choose…</option>
                {agentIds.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </form>
    </Modal>
  )
}

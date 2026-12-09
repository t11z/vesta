import { useState } from 'react'
import Modal from '../../../components/Modal/Modal'
import type { BackupEntry } from '../types'
import shared from '../shared.module.css'

export interface RestoreConfirmModalProps {
  backup: BackupEntry | null
  onClose: () => void
  onConfirm: () => void
  busy: boolean
  error: string | null
}

/**
 * Restore is the most destructive action in the product: it overwrites the
 * live database and restarts the server. Gated like an approval — an
 * explicit statement of what gets overwritten, plus a typed confirmation —
 * never a plain button.
 */
export default function RestoreConfirmModal({ backup, onClose, onConfirm, busy, error }: RestoreConfirmModalProps) {
  const [typed, setTyped] = useState('')

  function handleClose() {
    setTyped('')
    onClose()
  }

  if (!backup) return null

  const createdLabel = new Date(backup.created_at).toLocaleString()
  const confirmed = typed.trim().toUpperCase() === 'RESTORE'

  return (
    <Modal
      open
      onClose={handleClose}
      title="Restore database"
      width={480}
      actions={
        <>
          <button type="button" className="ts-btn ts-btn--ghost" onClick={handleClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={shared.btnDanger} onClick={onConfirm} disabled={!confirmed || busy}>
            {busy ? 'Restoring…' : 'Restore and overwrite'}
          </button>
        </>
      }
    >
      <div className={shared.warnBox}>
        This overwrites the live database with <strong className={shared.mono}>{backup.name}</strong>, created {createdLabel}.
        Everything written since that backup — tickets, telemetry, settings changes — is discarded. The server restarts to
        apply it and will be briefly unreachable.
      </div>
      {error && <div className={shared.errorBox}>{error}</div>}
      <label className={shared.field}>
        <span className={shared.fieldLabel}>
          Type <code className={shared.mono}>RESTORE</code> to confirm
        </span>
        <input
          type="text"
          className={shared.input}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoFocus
        />
      </label>
    </Modal>
  )
}

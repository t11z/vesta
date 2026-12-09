import type { ReactNode } from 'react'
import Modal from '../../components/Modal/Modal'

export interface ConfirmModalProps {
  open: boolean
  title: string
  /** The decision's label, a verb first: "Delete backup", "Remove rule". */
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
  busy?: boolean
  /** `danger` draws the decision as a destructive button. Default `true`. */
  danger?: boolean
  children: ReactNode
}

/**
 * The one confirmation dialog for a destructive step in Admin and Rules:
 * Deep Field's modal with the consequence as its body, Cancel first and the
 * decision last.
 */
export default function ConfirmModal({
  open,
  title,
  confirmLabel,
  onConfirm,
  onClose,
  busy = false,
  danger = true,
  children,
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      width={440}
      actions={
        <>
          <button type="button" className="ts-btn ts-btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={`ts-btn ${danger ? 'ts-btn--danger' : 'ts-btn--primary'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Modal>
  )
}

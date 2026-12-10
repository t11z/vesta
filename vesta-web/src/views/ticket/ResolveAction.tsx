import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { Ticket } from './types'
import styles from './ResolveAction.module.css'

export interface ResolveActionProps {
  ticket: Ticket
  /** A turn or a decision is in flight: resolving now would cut it off. */
  busy?: boolean
  onResolved: () => void
}

/**
 * Resolve the ticket from where the work happened — the bottom of its
 * conversation — with an optional line on what fixed it.
 *
 * The move is the person's, never vesta's: vesta has no tool that resolves a
 * ticket, and this is the same `POST /api/tickets/{id}/transition` the header's
 * button posts. Offered only while `allowed_transitions` licenses `resolved`
 * for the account looking at it. The line, when given, is the transition's
 * `reason`, which the timeline shows beside the move.
 */
export default function ResolveAction({ ticket, busy = false, onResolved }: ResolveActionProps) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')

  const resolve = useMutation({
    mutationFn: () =>
      api.post(`/api/tickets/${ticket.id}/transition`, { to: 'resolved', reason: reason.trim() }),
    onSuccess: () => {
      setOpen(false)
      setReason('')
      onResolved()
    },
  })

  if (!ticket.allowed_transitions.includes('resolved')) return null

  if (!open) {
    return (
      <button type="button" className={`ts-btn ${styles.trigger}`} disabled={busy} onClick={() => setOpen(true)}>
        Resolve ticket
      </button>
    )
  }

  return (
    <div className={`${styles.form} kc-reveal`}>
      <input
        className={`ts-input ${styles.input}`}
        value={reason}
        placeholder="What fixed it? (optional)"
        aria-label="What fixed it"
        autoFocus
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !resolve.isPending) resolve.mutate()
          if (e.key === 'Escape') setOpen(false)
        }}
      />
      <div className={`${styles.actions} kc-actions`}>
        <button
          type="button"
          className="ts-btn ts-btn--primary"
          disabled={busy || resolve.isPending}
          onClick={() => resolve.mutate()}
        >
          Resolve
        </button>
        <button type="button" className="ts-btn ts-btn--ghost" disabled={resolve.isPending} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {resolve.error instanceof Error && <p className={styles.error}>{resolve.error.message}</p>}
    </div>
  )
}

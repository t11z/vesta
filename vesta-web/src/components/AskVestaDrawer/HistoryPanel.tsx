import { useEffect, useState } from 'react'
import type { ConversationSummary } from '../../chat/types'
import { Trash2, ICON_STROKE_WIDTH } from '../icons'
import styles from './HistoryPanel.module.css'
import Loading from '../Loading/Loading'
import { formatRelativeTime } from '../../views/host/format'

export interface HistoryPanelProps {
  listHistory: () => Promise<ConversationSummary[]>
  onSelect: (id: string) => void
  deleteConversation: (id: string) => Promise<void>
}

export default function HistoryPanel({ listHistory, onSelect, deleteConversation }: HistoryPanelProps) {
  const [state, setState] = useState<{ loading: boolean; error: string | null; rows: ConversationSummary[] }>({
    loading: true,
    error: null,
    rows: [],
  })

  useEffect(() => {
    let cancelled = false
    listHistory()
      .then((rows) => {
        if (!cancelled) setState({ loading: false, error: null, rows })
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ loading: false, error: err instanceof Error ? err.message : String(err), rows: [] })
      })
    return () => {
      cancelled = true
    }
  }, [listHistory])

  async function handleDelete(id: string) {
    await deleteConversation(id)
    setState((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== id) }))
  }

  if (state.loading) return <div className={`${styles.root} kc-swap`}><Loading className={styles.status}>Loading conversations…</Loading></div>
  if (state.error) return <div className={styles.root}><p className={styles.status}>Could not load history: {state.error}</p></div>
  if (state.rows.length === 0) return <div className={styles.root}><p className={styles.status}>No past conversations yet.</p></div>

  return (
    <div className={`${styles.root} kc-swap`}>
      {state.rows.map((row) => (
        // Two sibling buttons, not one inside the other: select the
        // conversation, or delete it.
        <div key={row.id} className={`${styles.row} kc-stagger-row`}>
          <button
            type="button"
            className={styles.select}
            data-shot={`history-row-${row.id}`}
            onClick={() => onSelect(row.id)}
          >
            <span className={styles.rowTitle}>{row.title || 'Untitled conversation'}</span>
            <span className={styles.rowMeta} title={row.updated_at}>
              {row.agent_id || 'fleet'} · {formatRelativeTime(row.updated_at)}
            </span>
          </button>
          <button
            type="button"
            className={styles.delete}
            aria-label="Delete conversation"
            onClick={() => void handleDelete(row.id)}
          >
            <Trash2 width={14} height={14} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}

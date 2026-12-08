import styles from './EmptyState.module.css'

export interface EmptyStateAction {
  label: string
  onClick: () => void
}

export interface EmptyStateProps {
  title: string
  /** State facts, no apology. For an error, say what happened and what to do. */
  message?: string
  /** At most one action. */
  action?: EmptyStateAction
  className?: string
}

/**
 * Deep Field's empty state (`ts-empty`): a title that says what is missing,
 * one sentence on how it comes about, at most one action.
 *
 * A quiet fleet (`TodayResponse.items === []`) is a first-class state here,
 * not an error — use the same component for "all quiet", "nothing found",
 * and a genuine failure; only the copy changes.
 */
export default function EmptyState({ title, message, action, className }: EmptyStateProps) {
  return (
    <div className={`ts-empty ${styles.root}${className ? ` ${className}` : ''}`}>
      <p className="ts-empty__title">{title}</p>
      {message && <p className="ts-empty__text">{message}</p>}
      {action && (
        <button type="button" className="ts-btn" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  )
}

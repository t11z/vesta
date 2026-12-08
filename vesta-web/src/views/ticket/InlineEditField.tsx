import { useState } from 'react'
import styles from './InlineEditField.module.css'

export interface InlineEditFieldProps {
  label: string
  value: string
  /** What to show instead of the raw value when not editing (e.g. an uppercased priority). Defaults to `value`. */
  displayValue?: string
  /** A closed vocabulary (from `GET /api/tickets/vocabulary`) renders a `<select>`; omit for free text (title). */
  options?: string[]
  saving: boolean
  /**
   * A field that is shown here but not settable here — the host a ticket is
   * about, fixed when it is opened. Rendered as a row rather than left out, so
   * the reader sees the value where they look for the ticket's attributes
   * instead of having to infer it; the EDIT affordance is simply absent.
   */
  readOnly?: boolean
  onSave?: (value: string) => void
}

/** One `PATCH /api/tickets/{id}` field — label, current value, an EDIT toggle. */
export default function InlineEditField({
  label,
  value,
  displayValue,
  options,
  saving,
  readOnly = false,
  onSave,
}: InlineEditFieldProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  if (readOnly) {
    return (
      <div className={styles.row}>
        <span className={styles.label}>{label}</span>
        <span className={styles.value}>{displayValue ?? value}</span>
      </div>
    )
  }

  if (!editing) {
    return (
      <div className={styles.row}>
        <span className={styles.label}>{label}</span>
        <span className={styles.value}>{displayValue ?? value}</span>
        <button
          type="button"
          className={`ts-btn ts-btn--ghost ${styles.editBtn}`}
          onClick={() => {
            setDraft(value)
            setEditing(true)
          }}
        >
          Edit
        </button>
      </div>
    )
  }

  function commit() {
    onSave?.(draft)
    setEditing(false)
  }

  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      {options ? (
        <select className={`ts-input ${styles.select}`} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={saving}>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={`ts-input ${styles.input}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={saving}
          autoFocus
        />
      )}
      <button type="button" className="ts-btn ts-btn--primary" onClick={commit} disabled={saving}>
        Save
      </button>
      <button type="button" className="ts-btn ts-btn--ghost" onClick={() => setEditing(false)} disabled={saving}>
        Cancel
      </button>
    </div>
  )
}

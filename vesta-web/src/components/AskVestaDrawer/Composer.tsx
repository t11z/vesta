import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { composerKeyAction } from '../../preferences'
import { ArrowUp, ICON_STROKE_WIDTH } from '../icons'
import CheckMark from '../TicketDraftForm/CheckMark'
import styles from './Composer.module.css'

export interface ComposerProps {
  /** True while the confirm gate is open — the composer is fully locked, matching the design's
   * "Waiting on the confirmation above…" state (non-negotiable #3). */
  gateLocked: boolean
  /** True while a turn is streaming (no gate). Input stays usable-looking but disabled; a Stop
   * button replaces the disabled send affordance. */
  streaming: boolean
  /** Why the composer cannot be used at all, when that is the case — shown as the placeholder. */
  unavailable?: string
  /** Offered only when the ticket this conversation belongs to has a thread to mirror into. */
  offerDiscordMirror?: boolean
  onSend: (message: string, mirrorToDiscord: boolean) => void
  onStop: () => void
}

/** Wires `vesta-enter-send` (src/preferences.ts): off by default, Enter inserts a newline;
 * opted in, Enter sends and Shift+Enter is what inserts a newline instead. */
export default function Composer({
  gateLocked,
  streaming,
  unavailable,
  offerDiscordMirror,
  onSend,
  onStop,
}: ComposerProps) {
  const [value, setValue] = useState('')
  const [mirror, setMirror] = useState(false)
  const locked = gateLocked || streaming || !!unavailable
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // Grow with the message up to the CSS max-height, then scroll inside.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [value])

  function submit() {
    const trimmed = value.trim()
    if (!trimmed || locked) return
    onSend(trimmed, mirror)
    setValue('')
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter') return
    if (composerKeyAction(e) === 'send') {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.root}>
        <textarea
          ref={inputRef}
          className={styles.input}
          rows={1}
          placeholder={
            unavailable ?? (gateLocked ? 'Waiting on the confirmation above…' : 'Ask vesta…')
          }
          value={value}
          disabled={locked}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Message vesta"
        />
        {streaming ? (
          <button type="button" className={styles.stop} onClick={onStop}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className={styles.send}
            disabled={locked || value.trim().length === 0}
            onClick={submit}
            aria-label="Send"
          >
            <ArrowUp width={16} height={16} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          </button>
        )}
      </div>
      {offerDiscordMirror && !locked && (
        // Off by default, deliberately: vesta's answer is on the ticket
        // either way, and putting it in the family's thread is a separate
        // choice made per answer.
        <label className={`ts-check ${styles.mirror}`}>
          <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} />
          <span className="ts-check__box" aria-hidden="true">
            <CheckMark />
          </span>
          Also send to the Discord thread
        </label>
      )}
    </div>
  )
}

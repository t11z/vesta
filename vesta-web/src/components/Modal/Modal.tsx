import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import styles from './Modal.module.css'

export interface ModalProps {
  open: boolean
  onClose: () => void
  /**
   * SECURITY-RELEVANT, not cosmetic. Default `true`.
   *
   * `false` disables Escape AND backdrop click — there is no way to close
   * the modal except an explicit action inside it. This is the fleet-chat
   * confirmation gate's exact requirement: a state-changing tool call has
   * nothing else to do until the operator decides, and an accidental
   * Escape/outside-click must never be confusable with a decision (let
   * alone with "deny"). The ticket-detail approval gate is the other
   * case — it IS dismissible ("Decide later"), because a ticket may
   * legitimately wait hours for a different operator; the durable
   * Approve/Deny row in the ticket timeline remains the real path back to
   * it. Get this prop right per call site — do not default it away.
   * A non-dismissible modal renders no close cross.
   */
  dismissible?: boolean
  /**
   * The standard head: a compact title and, when dismissible, a close cross.
   * When given, the dialog is labelled by it and `labelledBy` is not needed.
   */
  title?: ReactNode
  /** The standard foot: buttons, right-aligned, the decision last. */
  actions?: ReactNode
  /** id of an element inside `children` that labels the dialog, for a caller-drawn head. */
  labelledBy?: string
  /** Panel width: 520 for forms (new ticket, wizard), 680 for section detail. */
  width?: number | string
  children: ReactNode
  className?: string
}

/** How long the exit plays; matches --dur-med. */
const EXIT_MS = 200

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * Scrim + centred panel. Scrim and panel are siblings, not nested, so a click
 * on the panel never reaches the scrim's click-outside handler.
 *
 * The modal fades up on open and fades down on close: after `open` turns
 * false it stays mounted for one --dur-med exit, then unmounts. Focus moves
 * into the panel on open and back to the element that had it on close; the
 * page behind does not scroll while it is open.
 *
 * With `title`/`actions` the modal draws Deep Field's head and foot itself;
 * without them, header, close cross and footer are the caller's `children`
 * (GateCard's non-dismissible gate deliberately renders no close cross).
 */
export default function Modal({
  open,
  onClose,
  dismissible = true,
  title,
  actions,
  labelledBy,
  width = 520,
  children,
  className,
}: ModalProps) {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) return
    if (prefersReducedMotion()) {
      setMounted(false)
      return
    }
    setClosing(true)
    const t = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, EXIT_MS)
    return () => window.clearTimeout(t)
  }, [open, mounted])

  useEffect(() => {
    if (!open || !dismissible) return
    function onKeydown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [open, dismissible, onClose])

  // Focus in on open, back out on close; hold the page still underneath.
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])',
      )
      ;(first ?? panel).focus({ preventScroll: true })
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true })
    }
  }, [open])

  if (!mounted) return null

  const labelled = title != null ? titleId : labelledBy

  return createPortal(
    <>
      <div
        className={`${styles.backdrop} ${closing ? 'kc-backdrop-out' : 'kc-backdrop'}`}
        onClick={dismissible && !closing ? onClose : undefined}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelled}
        tabIndex={-1}
        className={`${styles.panel} ${closing ? 'kc-modal-out' : 'kc-modal'}${className ? ` ${className}` : ''}`}
        style={{ width }}
      >
        {title != null && (
          <div className={styles.head}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {dismissible && (
              <button type="button" className="ts-iconbtn ts-btn--ghost" onClick={onClose} aria-label="Close">
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {title != null ? <div className={styles.body}>{children}</div> : children}
        {actions != null && <div className={styles.actions}>{actions}</div>}
      </div>
    </>,
    document.body,
  )
}

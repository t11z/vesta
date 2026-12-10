import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TranscriptItem } from '../../chat/types'
import type { TicketDraftCardProps } from './TicketDraftCard'
import Markdown from '../Markdown/Markdown'
import TicketDraftCard from './TicketDraftCard'
import StewardDraftCard from './StewardDraftCard'
import StewardRunProposalCard, { type StewardRunProposalCardProps } from './StewardRunProposalCard'
import styles from './Transcript.module.css'

/**
 * The spinner and elapsed-seconds counter on a call that is still running.
 *
 * A tool runs until it is done or until its own `timeout_s` — a PowerShell
 * sweep of a whole disk is minutes — and for that entire span the server has
 * nothing further to say. A spinner alone answers "is anything happening";
 * the counter answers "how long has it been", which is the question an
 * operator actually has by the second minute.
 *
 * It counts from its own mount rather than from a timestamp in state, which
 * is the same moment: the row is created by the `tool_started` that mounts it,
 * and keeping the clock here leaves the reducer pure.
 */
function Running() {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    const started = Date.now()
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    )
    return () => window.clearInterval(timer)
  }, [])

  return (
    <>
      {/* An orbit, not a progress fill: it says "still going", never how far
          along — a tool's progress is not something the server knows. */}
      <Orbit className={styles.spinner} />
      running…{seconds > 0 ? ` ${seconds}s` : ''}
    </>
  )
}

/** Deep Field's spinner: a dot orbiting a faint ring (`ts-spinner`). */
function Orbit({ className }: { className?: string }) {
  return (
    <span className={`ts-spinner${className ? ` ${className}` : ''}`} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity=".3" />
        <circle cx="8" cy="1.5" r="1.5" fill="currentColor" />
      </svg>
    </span>
  )
}

/** A call's outcome as Deep Field marks it: ok a filled dot, a failure a hollow alert ring. */
function Outcome({ ok }: { ok: boolean }) {
  return <i className={`${styles.mark} ${ok ? styles.markOk : styles.markFail}`} aria-hidden="true" />
}

/** Distance from the bottom, in px, inside which the transcript follows new output. */
const FOLLOW_SLACK = 40

export interface TranscriptProps {
  items: TranscriptItem[]
  /** The reasoning block still being written, if any — it is the only one whose
   * label says vesta is still at it. Absent on a replayed conversation, which
   * carries no reasoning at all. */
  openThinkingId?: string | null
  /** The gate row whose card is being rendered below this transcript. Skipped
   * here: an undecided gate is shown once, on the card that can decide it. */
  pendingGateItemId?: string | null
  /** The row of the call that is running right now, if any — the only row that
   * spins. A row left mid-flight by a Stop or a dropped stream is not this one
   * any more, and says its outcome is unknown instead of spinning forever. */
  openToolItemId?: string | null
  /** Opens the ticket a draft row is proposing, with the operator's edits. */
  onCreateDraft?: TicketDraftCardProps['onCreate']
  /** Puts a draft away unfiled. */
  onDismissDraft?: TicketDraftCardProps['onDismiss']
  /** Starts the preview run a proposal card offers. */
  onStartStewardRun?: StewardRunProposalCardProps['onStart']
  /** Starts the run that may act, naming the effective hash the card showed. */
  onRunStewardNow?: StewardRunProposalCardProps['onRunNow']
  /** A run started from a card has finished: hand the result to the conversation. */
  onStewardRunFinished?: StewardRunProposalCardProps['onFinished']
  /** Puts a proposal away unstarted. */
  onDismissStewardRun?: StewardRunProposalCardProps['onDismiss']
  /** Shown under the empty conversation's text (the drawer's quick actions). */
  emptyExtra?: ReactNode
  /** The PC the conversation is scoped to, if any; the empty state names it. */
  hostId?: string | null
  /** A message is sent and nothing has come back yet: show that vesta is at it. */
  working?: boolean
  /**
   * Rendered inside a page rather than as the drawer's own scrolling pane: it
   * neither scrolls nor follows by itself (the page around it does), and an
   * empty conversation renders nothing — the page already says what it is.
   */
  inline?: boolean
}

/**
 * Renders the folded event stream. Read-only tool calls are collapsed
 * one-line "auto-run" chips (never a decision UI — they already ran). A
 * `gate` row is a trace of what the confirm gate did, not the gate itself:
 * the actual Confirm & run / Cancel decision only ever happens in
 * `PendingGateModal`, so this never renders a second set of action buttons.
 *
 * Reasoning is rendered as a closed disclosure. It is shown because a reader
 * who disagrees with an answer wants to see how it was reached; it is closed
 * because the answer is what they came for.
 */
export default function Transcript({
  items,
  openThinkingId = null,
  pendingGateItemId = null,
  openToolItemId = null,
  onCreateDraft,
  onDismissDraft,
  onStartStewardRun,
  onRunStewardNow,
  onStewardRunFinished,
  onDismissStewardRun,
  emptyExtra,
  hostId = null,
  working = false,
  inline = false,
}: TranscriptProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  // Follow new output only while the reader is at the bottom: someone who
  // scrolled up to read an earlier answer is not pulled down by every delta.
  const following = useRef(true)

  useEffect(() => {
    const el = scrollRef.current
    if (el && following.current && !inline) el.scrollTop = el.scrollHeight
  }, [items, working, inline])

  function onScroll() {
    const el = scrollRef.current
    if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK
  }

  if (items.length === 0 && inline) {
    return working ? (
      <div className={styles.inline}>
        <div className={styles.working} role="status">
          <Orbit />
          vesta is working…
        </div>
      </div>
    ) : null
  }

  if (items.length === 0) {
    return (
      <div className={`${styles.root} kc-swap`} ref={scrollRef} data-shot="ask-vesta-transcript">
        <p className={styles.empty}>
          Ask vesta anything about {hostId || 'this fleet'} — read-only checks run right away; anything that changes a
          machine waits for your confirmation.
        </p>
        {emptyExtra}
      </div>
    )
  }

  return (
    <div
      className={inline ? styles.inline : `${styles.root} kc-swap`}
      ref={scrollRef}
      onScroll={inline ? undefined : onScroll}
      data-shot={inline ? undefined : 'ask-vesta-transcript'}
    >
      {items.map((item) => {
        switch (item.kind) {
          case 'user':
            return (
              <div key={item.id} className={styles.userBubble}>
                {item.text}
              </div>
            )

          case 'assistant':
            return (
              <Markdown key={item.id} className={styles.assistant} text={item.text} />
            )

          case 'thinking':
            return (
              // Folded, and folded by default: reasoning is context for the
              // answer, not the answer. `<details>` and nothing else — the
              // browser already owns open/closed state, keyboard access and
              // the disclosure affordance, and a reader who opens one while
              // the next delta lands must not have it snapped shut again.
              <details key={item.id} className={styles.thinking}>
                <summary className={styles.thinkingSummary}>
                  {item.id === openThinkingId && <i className={`${styles.liveDot} kc-live`} aria-hidden="true" />}
                  {item.id === openThinkingId ? 'Vesta is thinking…' : 'Vesta thought about this'}
                </summary>
                <div className={styles.thinkingBody}>{item.text}</div>
              </details>
            )

          case 'auto_run': {
            // Three states, and the third is not a failure: a call whose
            // result never arrived (the turn was stopped, the stream dropped)
            // is unknown, and saying so beats a red cross for something that
            // may well have run.
            const live = item.id === openToolItemId
            const unresolved = item.ok === undefined
            return (
              <div key={item.id}>
                <div className={styles.chip}>
                  {unresolved ? null : <Outcome ok={!!item.ok} />}
                  {item.tool} ·{' '}
                  {live ? <Running /> : unresolved ? 'no result' : 'auto-run'}
                </div>
                {item.imageB64 && (
                  <img
                    className={styles.screenshot}
                    src={`data:image/${item.format ?? 'png'};base64,${item.imageB64}`}
                    alt={`${item.tool} screenshot`}
                  />
                )}
              </div>
            )
          }

          case 'gate': {
            // The undecided gate is on the card below, which is the only thing
            // that can answer it. Once decided this row comes back, as the
            // trace of what was decided and how it went.
            if (item.id === pendingGateItemId && item.resolution === 'pending') return null
            // 'running' is the answer to the operator's first question after
            // clicking Confirm & run — the decision took effect and the call is
            // under way. Without it the row still read "awaiting your decision"
            // for as long as the tool ran.
            const running = item.resolution === 'running'
            const label =
              item.resolution === 'pending'
                ? `${item.tool} · awaiting your decision`
                : item.resolution === 'approved'
                  ? `${item.tool} · confirmed & ${item.ok === false ? 'failed' : 'ran'}`
                  : running
                    ? `${item.tool} · confirmed · `
                    : `${item.tool} · denied`
            return (
              <div key={item.id} className={styles.chip}>
                {item.resolution === 'approved' && item.ok !== false && <Outcome ok />}
                {(item.resolution === 'denied' || item.ok === false) && <Outcome ok={false} />}
                {label}
                {running && (item.id === openToolItemId ? <Running /> : 'no result')}
              </div>
            )
          }

          case 'draft':
            // Unlike a gate, this card belongs *in* the transcript: it is not
            // holding a turn open, and the conversation it came out of is the
            // context the operator is editing it against.
            return (
              <TicketDraftCard
                key={item.id}
                itemId={item.id}
                title={item.title}
                summary={item.summary}
                agentId={item.agentId}
                resolution={item.resolution}
                ticketId={item.ticketId}
                ticketNumber={item.ticketNumber}
                onCreate={onCreateDraft ?? (async () => undefined)}
                onDismiss={onDismissDraft ?? (() => undefined)}
              />
            )

          case 'steward_proposal':
            return (
              <StewardRunProposalCard
                key={item.id}
                itemId={item.id}
                stewardId={item.stewardId}
                hostId={item.hostId}
                reason={item.reason}
                resolution={item.resolution}
                runId={item.runId}
                startedMode={item.startedMode}
                resultReported={item.resultReported}
                onStart={onStartStewardRun ?? (async () => undefined)}
                onRunNow={onRunStewardNow ?? (async () => undefined)}
                onFinished={onStewardRunFinished ?? (() => undefined)}
                onDismiss={onDismissStewardRun ?? (() => undefined)}
              />
            )

          case 'steward_draft':
            return (
              <StewardDraftCard key={item.id} draft={item.draft} reason={item.reason} toolClasses={item.toolClasses} sensitiveTools={item.sensitiveTools} />
            )

          case 'note':
            // The server's record of a finished run, replayed from a stored
            // conversation. Its own row: not the operator's bubble, not vesta's prose.
            return (
              <div key={item.id} className={styles.systemNote} data-testid="system-note">
                <span className={styles.systemNoteLabel}>Server note · steward run result</span>
                {item.text}
              </div>
            )

          case 'denied':
            return (
              <div key={item.id} className={styles.chip}>
                <Outcome ok={false} />
                denied {item.tool}
                {item.message ? ` · ${item.message}` : ''}
              </div>
            )

          case 'error':
            return (
              <div key={item.id} className={styles.errorRow}>
                {item.error}
              </div>
            )

          default:
            return null
        }
      })}
      {working && (
        <div className={styles.working} role="status">
          <Orbit />
          vesta is working…
        </div>
      )}
    </div>
  )
}

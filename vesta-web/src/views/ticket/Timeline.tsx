import { useState } from 'react'
import type { DirectoryUser, TicketEvent, TimelineEntry } from './types'
import { AuditRow } from './AuditTrail'
import type { TriageFinding } from './entryFormat'
import { actorColor, actorLabel, actorMark, formatEventTime } from './eventFormat'
import { findingOf, verdictLabel, verdictTone } from './entryFormat'
import { useAddSuppression } from '../host/api'
import Markdown from '../../components/Markdown/Markdown'
import Status, { type StatusTone } from '../../components/Status/Status'
import styles from './Timeline.module.css'

export interface TimelineProps {
  entries: TimelineEntry[]
  directory?: DirectoryUser[]
  /** The ticket's frozen host, for a suppression a verdict proposes. */
  agentId?: string | null
  /**
   * The stored rows behind the entries. Given, each entry can be opened onto
   * the rows it stands for (`source_event_ids`); left out, entries are prose
   * only.
   */
  trail?: TrailRows
}

/** The ticket's stored trail, fetched only once somebody opens an entry onto it. */
export interface TrailRows {
  /** Every stored row by id; undefined until the trail has been read. */
  rows: Map<number, TicketEvent> | undefined
  /** Somebody wants the rows: start reading the trail. */
  request: () => void
}

/** A verdict's tone as a state mark: settled is ok, your turn is alert, unknown is neutral. */
const VERDICT_TONE: Record<'settled' | 'attention' | 'unclear', StatusTone> = {
  settled: 'ok',
  attention: 'alert',
  unclear: 'neutral',
}

/**
 * A triage verdict, rendered as a finding rather than a line of history.
 *
 * The evidence sits next to the verdict on purpose: it is the reason to
 * believe it, and a verdict whose grounds are one click away is a verdict the
 * reader either takes on trust or re-derives themselves — both of which are
 * the work this feature exists to remove.
 *
 * What the card does not carry is vesta's own bookkeeping — which verdicts the
 * server is configured to act on, and why it left this ticket open. The reader
 * came for their problem; the ticket's state is already in the header, and the
 * machinery behind it is in the trail.
 */
function Verdict({ finding, agentId }: { finding: TriageFinding; agentId?: string | null }) {
  const addSuppression = useAddSuppression()
  const tone = verdictTone(finding.verdict)
  const suggestion = finding.suggestion

  return (
    <div className={styles.verdict} data-shot="triage-verdict">
      <div className={styles.verdictHead}>
        <Status tone={VERDICT_TONE[tone]}>{verdictLabel(finding.verdict)}</Status>
      </div>
      {finding.finding && <p className={styles.finding}>{finding.finding}</p>}
      {finding.evidence && <div className={styles.evidence}>checked: {finding.evidence}</div>}
      {suggestion && (
        <div className={styles.suggestion}>
          <span className={styles.suggestionText}>
            mute {suggestion.source} · #{suggestion.event_id}?
          </span>
          {addSuppression.isSuccess ? (
            <span className={`${styles.done} kc-reveal`}>Muted</span>
          ) : (
            <button
              type="button"
              className={styles.suggestButton}
              disabled={addSuppression.isPending}
              onClick={() =>
                addSuppression.mutate({
                  event_id: suggestion.event_id,
                  source: suggestion.source,
                  // Host-scoped, not fleet-wide: the investigation looked at
                  // one machine and can only vouch for that one. A pattern
                  // that turns out to be harmless everywhere is widened from
                  // the Reliability panel, deliberately as a second decision.
                  agent_id: agentId ?? undefined,
                  note: `triage: ${finding.verdict}`,
                })
              }
            >
              Mute on this PC
            </button>
          )}
        </div>
      )}
      {addSuppression.isError && (
        <p className={styles.error}>Could not create the suppression rule.</p>
      )}
    </div>
  )
}

/**
 * What happened on this ticket, read as a story: findings, what people said,
 * and what vesta changed — each already a sentence by the time it gets here.
 *
 * The reading is the server's (`vesta_server/ticket_timeline.py`), not this
 * component's: which trail rows condense into one line, which are dropped as
 * machine bookkeeping, and how each line is worded are one decision, made in
 * one place, so the ticket's other surfaces can reach the same words. This
 * renders `text` the way `body` says to, and nothing else.
 *
 * The raw rows are still there and still complete: every entry opens onto
 * the stored rows it stands for, and the full trail (`AuditTrail`) holds the
 * rows no entry stands for as well. Nothing here is access control: the
 * server applies the same ownership check to both readings.
 */
export default function Timeline({ entries, directory, agentId, trail }: TimelineProps) {
  return (
    <div className={styles.rail} data-shot="ticket-timeline">
      {entries.map((entry) => (
        <Entry
          key={entry.source_event_ids.join('-')}
          entry={entry}
          directory={directory}
          agentId={agentId}
          trail={trail}
        />
      ))}
    </div>
  )
}

/**
 * One line of the story. Where the trail is wired, its head ends in a quiet
 * count of the stored rows it stands for; opening it lays those rows out
 * under the line, verbatim — the call with its arguments beside the sentence
 * that says what it came to.
 */
function Entry({
  entry,
  directory,
  agentId,
  trail,
}: {
  entry: TimelineEntry
  directory?: DirectoryUser[]
  agentId?: string | null
  trail?: TrailRows
}) {
  const [open, setOpen] = useState(false)
  const finding = findingOf(entry)
  const muted = entry.kind === 'lifecycle'
  const ids = entry.source_event_ids
  const rows = trail?.rows
  const found = open && rows ? ids.map((id) => rows.get(id)).filter((e): e is TicketEvent => !!e) : []
  return (
    <div className={`${styles.entry} kc-stagger-row`}>
      {/* Bookkeeping rows (lifecycle) take the hollow ring whoever caused them. */}
      <span className={`${styles.dot} ${styles[muted ? 'system' : actorMark(entry.actor)]}`} />
      <div className={styles.headRow}>
        <span className={styles.who} style={{ color: actorColor(entry.actor) }}>
          {actorLabel(entry.actor, directory)}
        </span>
        <span className={styles.time}>{formatEventTime(entry.at)}</span>
        {trail && ids.length > 0 && (
          <button
            type="button"
            className={styles.rowsToggle}
            aria-expanded={open}
            onClick={() => {
              if (!open) trail.request()
              setOpen(!open)
            }}
          >
            {ids.length === 1 ? '1 stored row' : `${ids.length} stored rows`}
            <span aria-hidden="true"> {open ? '▾' : '▸'}</span>
          </button>
        )}
      </div>
      {finding ? (
        <Verdict finding={finding} agentId={agentId} />
      ) : entry.body === 'markdown' ? (
        <Markdown className={styles.text} text={entry.text} />
      ) : (
        <div
          className={[
            styles.text,
            entry.body === 'verbatim' ? styles.verbatim : '',
            muted ? styles.lifecycle : '',
            entry.kind === 'problem' ? styles.problem : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {entry.text}
        </div>
      )}
      {open &&
        (rows ? (
          <div className={`${styles.rail} ${styles.rows} kc-reveal`}>
            {found.map((event) => (
              <AuditRow key={event.id} event={event} directory={directory} />
            ))}
          </div>
        ) : (
          <div className={styles.rowsLoading}>Loading the rows…</div>
        ))}
    </div>
  )
}

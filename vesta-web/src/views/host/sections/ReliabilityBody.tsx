import { stateWord } from '../../../components/format'
import { useMemo, useState, type FormEvent } from 'react'
import type { ReliabilityEvent, ReliabilityPattern, ReliabilitySection } from '../types'
import { formatRelativeTime } from '../format'
import { useAddSuppression, useRemoveSuppression, useSuppressions } from '../api'
import {
  activityLabel,
  buildHeatmap,
  groupByCategory,
  patternByKey,
  patternKey,
  severityOf,
  shortDay,
  type EventSeverity,
} from './reliability'
import Modal from '../../../components/Modal/Modal'
import Status, { type StatusTone } from '../../../components/Status/Status'
import styles from './ReliabilityBody.module.css'

export interface ReliabilityBodyProps {
  agentId: string
  reliability: ReliabilitySection
  /** The health rule's structured evidence (`HostSection.details`), when present. */
  details?: Record<string, unknown>
}

function levelTone(level: string): StatusTone {
  const l = level.toLowerCase()
  if (l === 'error' || l === 'critical' || l === 'crit') return 'alert'
  return 'neutral'
}

/**
 * The categoriser's verdict, coloured by whether it needs you.
 *
 * `benign` is deliberately the quietest thing on the row: it is the whole point
 * of the annotation. A `critical`-level event judged benign should read as
 * settled, not as a second alarm next to the first.
 */
const SEVERITY_STYLE: Record<EventSeverity, { label: string; tone: StatusTone }> = {
  serious: { label: 'Serious', tone: 'alert' },
  notable: { label: 'Notable', tone: 'neutral' },
  benign: { label: 'Benign', tone: 'ok' },
  unknown: { label: 'Unclassified', tone: 'neutral' },
}

/**
 * Category x day grid over the collector's window.
 *
 * Shading is opacity against one neutral ink, scaled to the busiest cell, and every
 * cell also carries its count as a `title` — density here is a shape to notice
 * (one bad day, or a steady drip), never a value to read off the colour.
 */
function Heatmap({ groups }: { groups: ReturnType<typeof groupByCategory> }) {
  const { days, rows, peak } = useMemo(() => buildHeatmap(groups), [groups])
  if (days.length === 0 || rows.length === 0) return null

  return (
    <div className={styles.heatmapWrap}>
      <table className={styles.heatmap}>
        <thead>
          <tr>
            <th scope="col" className={styles.heatmapCorner}>
              <span className={styles.srOnly}>Category</span>
            </th>
            {days.map((day) => (
              <th key={day} scope="col" className={styles.heatmapDay}>
                {shortDay(day)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.category}>
              <th scope="row" className={styles.heatmapRowLabel}>
                {row.category}
              </th>
              {row.counts.map((count, i) => (
                <td
                  key={days[i]}
                  className={styles.heatmapCell}
                  title={`${row.category} — ${days[i]}: ${count} event${count === 1 ? '' : 's'}`}
                  style={{ opacity: peak > 0 && count > 0 ? 0.2 + 0.8 * (count / peak) : undefined }}
                  data-empty={count === 0 ? 'true' : undefined}
                >
                  <span className={styles.srOnly}>{count}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function EventCard({
  agentId,
  event,
  pattern,
  windowDays,
  onRemoveFleetRule,
}: {
  agentId: string
  event: ReliabilityEvent
  pattern: ReliabilityPattern | undefined
  windowDays: number
  /** A fleet-wide rule is removed only after the body's confirm modal. */
  onRemoveFleetRule: (id: string) => void
}) {
  const addSuppression = useAddSuppression()
  const removeSuppression = useRemoveSuppression()
  const severity = SEVERITY_STYLE[severityOf(event)]
  // Whether this is still happening is the other half of the verdict: a
  // `serious` pattern that stopped a week ago and a `notable` one firing every
  // day are different findings, and the severity chip alone cannot say which.
  const activity = pattern ? activityLabel(pattern, windowDays) : null

  return (
    <div className={styles.eventCard}>
      <div className={styles.eventHead}>
        <span className={styles.source}>{event.source}</span>
        <Status tone={levelTone(event.level)}>
          {stateWord(event.level)} · #{event.event_id}
        </Status>
        <Status tone={severity.tone}>{severity.label}</Status>
        {activity && (
          <span className={styles.activityChip} data-tone={activity.tone}>
            {activity.label}
          </span>
        )}
        <span className={styles.spacer} />
        <span className={styles.count}>{event.count}×</span>
      </div>
      {event.sample && <p className={styles.sample}>{event.sample}</p>}
      {event.suspected_cause && <p className={styles.cause}>{event.suspected_cause}</p>}
      <div className={styles.eventFoot}>
        <span className={styles.lastSeen}>last seen {formatRelativeTime(event.last_seen)}</span>
        <span className={styles.spacer} />
        {event.suppressed ? (
          <>
            <span className={styles.suppressedBadge}>
              Suppressed{event.suppressed_by?.scope === 'fleet' ? ' · fleet-wide' : ''}
            </span>
            {event.suppressed_by && (
              <button
                type="button"
                className={styles.suppressButton}
                disabled={removeSuppression.isPending}
                onClick={() => {
                  const rule = event.suppressed_by!
                  if (rule.scope === 'fleet') onRemoveFleetRule(rule.id)
                  else removeSuppression.mutate(rule.id)
                }}
              >
                Un-suppress
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className={styles.suppressButton}
            disabled={addSuppression.isPending}
            onClick={() => addSuppression.mutate({ event_id: event.event_id, source: event.source, agent_id: agentId })}
          >
            Suppress on this host
          </button>
        )}
      </div>
      {(addSuppression.isError || removeSuppression.isError) && (
        <p className={styles.error}>Could not update the suppression rule.</p>
      )}
    </div>
  )
}

/**
 * Full-edit reliability section modal body: the raw event breakdown from
 * `snapshot.reliability`, plus the suppression rules that mute a pattern out of
 * severity scoring (`GET/POST/DELETE /api/reliability/suppressions`).
 * `agent_id === ''` on a rule means fleet-wide.
 *
 * The breakdown renders all three annotations the collector and categoriser send
 * (`docs/protocol.md`): `by_day` as the category x day heatmap, `category` as the
 * grouping, and `severity` as each row's badge. They are what turn a wall of
 * Windows event ids into a claim about the machine — a hundred `critical` rows
 * that are all one benign driver reads completely differently grouped and judged
 * than listed flat.
 */
export default function ReliabilityBody({ agentId, reliability, details }: ReliabilityBodyProps) {
  const suppressions = useSuppressions()
  const addSuppression = useAddSuppression()
  const removeSuppression = useRemoveSuppression()

  const [source, setSource] = useState('')
  const [eventId, setEventId] = useState('')
  const [note, setNote] = useState('')
  const [scope, setScope] = useState<'host' | 'fleet'>('host')
  const [confirmRuleId, setConfirmRuleId] = useState<string | null>(null)

  const relevantRules = (suppressions.data?.rules ?? []).filter((r) => r.agent_id === '' || r.agent_id === agentId)
  const events = reliability.events ?? []
  const patterns = useMemo(() => patternByKey(details), [details])
  const groups = useMemo(() => groupByCategory(events, patterns), [events, patterns])
  const windowDays = reliability.window_days ?? 7
  // A push whose probe failed carries no raw fields at all — only `status` and
  // `summary`. Distinguish that from a genuine reading of zero.
  const reading = reliability.recent_crashes !== undefined
  // Suppression is explicit that a suppressed pattern keeps its full raw count
  // here, and it should: this is the detail view, and auditing the noise is
  // the whole point of it. What it must not do is state a total that the
  // verdict above has already excluded most of without saying so.
  const suppressedEvents = useMemo(
    () => events.filter((e) => e.suppressed).reduce((n, e) => n + (e.count ?? 0), 0),
    [events],
  )
  const droppedGroups = reliability.truncated_count ?? 0

  function onAddRule(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const eid = Number(eventId)
    if (!Number.isFinite(eid)) return
    addSuppression.mutate(
      { event_id: eid, source, agent_id: scope === 'host' ? agentId : '', note },
      { onSuccess: () => { setSource(''); setEventId(''); setNote('') } },
    )
  }

  return (
    <div>
      {reading ? (
        <p className={styles.summary}>
          Stability index {reliability.stability_index ?? '—'}/10 · {reliability.recent_crashes} error/critical
          events over {windowDays} days
          {suppressedEvents > 0 && `, ${suppressedEvents} of them suppressed`}
          {droppedGroups > 0 && `, ${droppedGroups} pattern(s) not reported`}. Most of what
          Windows logs here has no effect anyone notices; the verdict above counts only what
          does.
        </p>
      ) : (
        <p className={styles.summary}>
          No reading: the collector could not read the event log on this push. This is not a
          clean bill of health — the last successful reading still stands.
        </p>
      )}

      <div className={styles.eyebrow}>Events · {events.length}{reliability.truncated ? '+' : ''}</div>
      {events.length === 0 ? (
        <p className={styles.empty}>
          {reading ? 'No error/critical events in the window.' : 'No breakdown in this push.'}
        </p>
      ) : (
        <>
          {/* The grid first, the groups below it: which days were bad is the
              question you arrive with, and it answers before anything is expanded. */}
          <Heatmap groups={groups} />
          <div className={styles.groups}>
            {groups.map((group, i) => {
              const severity = SEVERITY_STYLE[group.worst]
              return (
                <details key={group.category} className={styles.group} open={i === 0}>
                  <summary className={styles.groupHead}>
                    <span className={styles.groupName}>{group.category}</span>
                    <Status tone={severity.tone}>{severity.label}</Status>
                    <span className={styles.spacer} />
                    <span className={styles.count}>
                      {group.total}× · {group.events.length} pattern{group.events.length === 1 ? '' : 's'}
                    </span>
                  </summary>
                  <div className={styles.events}>
                    {group.events.map((ev) => (
                      <EventCard
                        key={`${ev.source}-${ev.event_id}`}
                        agentId={agentId}
                        event={ev}
                        pattern={patterns.get(patternKey(ev))}
                        windowDays={windowDays}
                        onRemoveFleetRule={setConfirmRuleId}
                      />
                    ))}
                  </div>
                </details>
              )
            })}
          </div>
        </>
      )}

      <div className={styles.eyebrow}>Suppression rules</div>
      {relevantRules.length === 0 ? (
        <p className={styles.empty}>No suppression rules apply here yet.</p>
      ) : (
        <div className={styles.rules}>
          {relevantRules.map((r) => (
            <div key={r.id} className={styles.ruleRow}>
              <span className={styles.scopeChip}>{r.agent_id ? 'Host' : 'Fleet'}</span>
              <span className={styles.ruleText}>
                {r.source || 'any source'} · #{r.event_id}
                {r.note && <span className={styles.ruleNote}> — {r.note}</span>}
              </span>
              <button
                type="button"
                className={styles.suppressButton}
                disabled={removeSuppression.isPending}
                onClick={() => {
                  if (!r.agent_id) setConfirmRuleId(r.id)
                  else removeSuppression.mutate(r.id)
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      <form className={styles.form} onSubmit={onAddRule}>
        <input
          className={`ts-input ${styles.input}`}
          aria-label="Event source"
          placeholder="Source (blank for any)"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
        <input
          className={`ts-input ${styles.input} ${styles.eventId}`}
          aria-label="Event id"
          placeholder="Event id"
          inputMode="numeric"
          value={eventId}
          onChange={(e) => setEventId(e.target.value)}
        />
        <input
          className={`ts-input ${styles.input}`}
          aria-label="Note"
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <select
          className={`ts-input ${styles.select}`}
          aria-label="Scope"
          value={scope}
          onChange={(e) => setScope(e.target.value as 'host' | 'fleet')}
        >
          <option value="host">This host</option>
          <option value="fleet">Fleet-wide</option>
        </select>
        <button type="submit" className={styles.addButton} disabled={addSuppression.isPending || !eventId.trim()}>
          Add rule
        </button>
      </form>
      {addSuppression.isError && <p className={styles.error}>Could not add that rule.</p>}

      <Modal
        open={confirmRuleId !== null}
        onClose={() => setConfirmRuleId(null)}
        width={440}
        title="Remove fleet-wide suppression"
        actions={
          <>
            <button type="button" className="ts-btn ts-btn--ghost" onClick={() => setConfirmRuleId(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--danger"
              disabled={removeSuppression.isPending}
              onClick={() => {
                if (confirmRuleId !== null) removeSuppression.mutate(confirmRuleId, { onSuccess: () => setConfirmRuleId(null) })
              }}
            >
              Remove suppression
            </button>
          </>
        }
      >
        <p className={styles.confirmText}>
          The rule mutes this pattern on every machine. Once removed, it counts toward each machine&apos;s
          reliability verdict again.
        </p>
      </Modal>
    </div>
  )
}

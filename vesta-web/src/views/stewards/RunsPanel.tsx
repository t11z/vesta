import { useQueryClient } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState/EmptyState'
import { formatRelativeTime } from '../host/format'
import type { StewardCall, StewardRun, Steward } from '../admin/types'
import { RunStatusTag, shortHash, TierBadge } from './badges'
import { STEWARDS_KEY, useStewardRun, useStewardRuns } from './queries'
import shared from '../admin/shared.module.css'
import styles from './stewards.module.css'
import Loading from '../../components/Loading/Loading'

function totalTokens(run: StewardRun): number {
  return run.input_tokens + run.output_tokens + run.cache_read_tokens + run.cache_creation_tokens
}

function subjectOf(run: StewardRun): string {
  return run.host_id ?? run.ticket_id ?? run.subject ?? '—'
}

function CallsTable({ calls, label }: { calls: StewardCall[]; label: string }) {
  return (
    <div className={styles.scroller} role="region" aria-label={label} tabIndex={0}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Tool</th>
            <th scope="col">Arguments</th>
            <th scope="col">Tier</th>
            <th scope="col">Result</th>
            <th scope="col">Authorization</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c, i) => (
            <tr key={`${c.tool}-${i}`}>
              <td className={styles.cellBreak}>
                <span className={styles.toolName}>{c.tool}</span>
                {c.agent_id && <div className={shared.tableSub}>on {c.agent_id}</div>}
              </td>
              <td className={styles.cellBreak}>
                <pre className={styles.pre}>{JSON.stringify(c.args ?? {})}</pre>
              </td>
              <td>
                <TierBadge tier={c.tool_class} />
              </td>
              <td className={styles.cellBreak}>{c.ok === undefined ? '—' : c.ok ? 'ok' : `failed${c.code ? ` (${c.code})` : ''}`}</td>
              <td className={styles.cellBreak}>
                {c.authorization_id ? <span className={styles.hash}>{c.authorization_id}</span> : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** One run, in full: what it did, what it only proposed, how it ended and what it cost. */
export function RunDetail({ runId }: { runId: string }) {
  const queryClient = useQueryClient()
  const query = useStewardRun(runId)

  if (query.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
  if (query.isError || !query.data) {
    return (
      <EmptyState
        title="Could not load this run"
        message="It may not have been written yet, or it was pruned. Reload to try again."
        action={{ label: 'Reload', onClick: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }) }}
      />
    )
  }
  const run = query.data
  return (
    <div className={styles.runDetail} role="region" aria-label={`Run ${run.id}`}>
      <dl className={styles.dl}>
        <dt>Status</dt>
        <dd>
          <RunStatusTag status={run.status} /> in {run.mode}
          {run.mode !== 'act' && ' (nothing was changed)'}
        </dd>
        <dt>Started</dt>
        <dd>
          {formatRelativeTime(run.started_at)} by {run.trigger}
          {run.finished_at ? `, finished ${formatRelativeTime(run.finished_at)}` : ''}
        </dd>
        <dt>Subject</dt>
        <dd className="kc-evidence">{subjectOf(run)}</dd>
        <dt>Version</dt>
        <dd>
          effective hash <span className={styles.hash}>{shortHash(run.effective_hash)}</span>, spec{' '}
          <span className={styles.hash}>{shortHash(run.spec_hash)}</span>
        </dd>
        <dt>Verdict</dt>
        <dd>{run.verdict ?? '—'}</dd>
        <dt>Finding</dt>
        <dd>{run.summary ? <p className={styles.summary}>{run.summary}</p> : '—'}</dd>
        {run.error && (
          <>
            <dt>Error</dt>
            <dd className="kc-evidence">{run.error}</dd>
          </>
        )}
        <dt>Tokens</dt>
        <dd>
          {totalTokens(run).toLocaleString()} in total — {run.input_tokens.toLocaleString()} in,{' '}
          {run.output_tokens.toLocaleString()} out, {run.cache_read_tokens.toLocaleString()} cache read,{' '}
          {run.cache_creation_tokens.toLocaleString()} cache write
        </dd>
      </dl>

      <h4 className={styles.sub}>Actions ({run.actions.length})</h4>
      {run.actions.length === 0 ? (
        <p className={shared.help}>No tool call of this run.</p>
      ) : (
        <CallsTable calls={run.actions} label="Actions of this run" />
      )}

      <h4 className={styles.sub}>Recommendations ({run.recommendations.length})</h4>
      {run.recommendations.length === 0 ? (
        <p className={shared.help}>Nothing was proposed and refused.</p>
      ) : (
        <>
          <p className={`${shared.help} ${shared.gapBottom}`}>
            Changes the run wanted to make and was not allowed to. A person can do them through the ordinary confirm step, as themselves.
          </p>
          <CallsTable calls={run.recommendations} label="Recommendations of this run" />
        </>
      )}
    </div>
  )
}

export interface RunsPanelProps {
  steward: Steward
  selected: string | null
  onSelect: (runId: string | null) => void
  /** The page already titles the list (the steward's Runs area): keep the heading for screen readers only. */
  hideHeading?: boolean
}

/** The steward's runs, newest first; a row opens its record below the list. */
export default function RunsPanel({ steward, selected, onSelect, hideHeading }: RunsPanelProps) {
  const query = useStewardRuns(steward.id)
  const headingId = `runs-${steward.id}`

  let body
  if (query.isLoading) body = <Loading className={shared.loading}>Loading…</Loading>
  else if (query.isError || !query.data) {
    body = <EmptyState title="Could not load the runs" message="Something went wrong. Reload to try again." />
  } else if (query.data.length === 0 && !selected) {
    body = <p className={shared.help}>This steward has not run yet.</p>
  } else {
    body = (
      <div className={styles.scroller} role="region" aria-label="Runs list" tabIndex={0}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Started</th>
              <th scope="col">Subject</th>
              <th scope="col">Mode</th>
              <th scope="col">Status</th>
              <th scope="col">Verdict</th>
              <th scope="col" className="ts-table__right">Tokens</th>
              <th scope="col" aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {query.data.map((run) => (
              <tr
                key={run.id}
                className={`kc-stagger-row${selected === run.id ? ` ${styles.selectedRow}` : ''}`}
                aria-selected={selected === run.id}
              >
                <td className="ts-table__mono">{formatRelativeTime(run.started_at)}</td>
                <td className={styles.cellBreak}>{subjectOf(run)}</td>
                <td>{run.mode}</td>
                <td>
                  <RunStatusTag status={run.status} />
                </td>
                <td className={styles.cellBreak}>{run.verdict ?? '—'}</td>
                <td className="ts-table__mono ts-table__right">{totalTokens(run).toLocaleString()}</td>
                <td>
                  <button
                    type="button"
                    className={styles.linkButton}
                    aria-expanded={selected === run.id}
                    aria-label={`${selected === run.id ? 'Close' : 'Open'} the run from ${formatRelativeTime(run.started_at)} on ${subjectOf(run)}`}
                    onClick={() => onSelect(selected === run.id ? null : run.id)}
                  >
                    {selected === run.id ? 'Close' : 'Details'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <section className={shared.card} aria-labelledby={headingId}>
      <h3 className={hideHeading ? 'ts-sr' : styles.heading} id={headingId}>
        Runs
      </h3>
      {body}
      {selected && (
        <div key={selected} className="kc-reveal">
          <RunDetail runId={selected} />
        </div>
      )}
    </section>
  )
}

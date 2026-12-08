import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { LogKind, LogResponse, LogRow } from '../../api/types'
import Page from '../../components/Page/Page'
import Panel from '../../components/Panel/Panel'
import Status, { type StatusTone } from '../../components/Status/Status'
import EmptyState from '../../components/EmptyState/EmptyState'
import { formatLogTime, formatLogTimestamp, groupByDay } from './format'
import LogLine from './LogLine'
import styles from './LogView.module.css'
import Loading from '../../components/Loading/Loading'

const FILTERS: { label: string; kind: LogKind | null }[] = [
  { label: 'All', kind: null },
  { label: 'Tool calls', kind: 'tools' },
  { label: 'Alerts', kind: 'alerts' },
  { label: 'Events', kind: 'events' },
]

/**
 * `LogRow.tag` → the row's mark. The API carries no severity for a row, only
 * the short caps string (`TOOL`, `ALERT`, `WARN`, `PUSH`, `INFO`, …); an alert
 * is the one tag that takes the alert colour, everything else is neutral and
 * told apart by its word.
 */
function tagStatus(tag: string): { tone: StatusTone; word: string } {
  const t = tag.toUpperCase()
  if (t === 'ALERT') return { tone: 'alert', word: 'Alert' }
  if (t === 'TOOL') return { tone: 'neutral', word: 'Tool' }
  return { tone: 'neutral', word: t.charAt(0) + t.slice(1).toLowerCase() }
}

/** Commits `value` after `delayMs` of no further changes — keeps the text filter from firing a request per keystroke. */
function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(t)
  }, [value, delayMs])
  return debounced
}

/**
 * `#/log` — the merged tool/alert/event stream. Filtering and paging are
 * SERVER-SIDE (`GET /api/log?kind=&q=&cursor=`): the view never fetches
 * everything and filters client-side, unlike the old Activity tab.
 */
export default function LogView() {
  const [kind, setKind] = useState<LogKind | null>(null)
  const [queryText, setQueryText] = useState('')
  const q = useDebounced(queryText, 300)

  const { data, isLoading, isError, error, fetchNextPage, hasNextPage, isFetchingNextPage, isFetching, isPlaceholderData } =
    useInfiniteQuery({
    queryKey: ['log', kind, q],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams()
      if (kind) params.set('kind', kind)
      if (q) params.set('q', q)
      if (pageParam) params.set('cursor', pageParam)
      const qs = params.toString()
      return api.get<LogResponse>(`/api/log${qs ? `?${qs}` : ''}`)
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    // A filter change keeps the current rows on screen until the new ones
    // arrive, so the panel never collapses to "Loading…" and back.
    placeholderData: keepPreviousData,
  })

  const rows: LogRow[] = useMemo(() => data?.pages.flatMap((page) => page.rows) ?? [], [data])

  const days = useMemo(() => groupByDay(rows), [rows])
  const label = FILTERS.find((f) => f.kind === kind)?.label ?? 'All'

  return (
    <Page>
      <h1 className="ts-sr">Log</h1>
      <Panel
        title={kind ? label : 'Everything'}
        flush
        actions={
          <>
            <div className={styles.filters} role="group" aria-label="Kind">
              {FILTERS.map((f) => (
                <button
                  key={f.label}
                  type="button"
                  className={`ts-chip${kind === f.kind ? ' ts-chip--selected' : ''}`}
                  aria-pressed={kind === f.kind}
                  onClick={() => setKind(f.kind)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <input
              className={`ts-input ${styles.search}`}
              placeholder="Tool, host or text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              aria-label="Filter the log by tool, host, or text"
            />
          </>
        }
        foot={
          hasNextPage ? (
            <button type="button" className="ts-btn ts-btn--ghost" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
              {isFetchingNextPage ? 'Loading…' : 'Older'}
            </button>
          ) : undefined
        }
      >
        {isLoading && <Loading className={styles.loading}>Loading…</Loading>}

        {isError && (
          <EmptyState
            title="Could not load the log"
            message={error instanceof Error ? error.message : 'Something went wrong. Try reloading.'}
          />
        )}

        {!isLoading && !isError && rows.length === 0 && <EmptyState title="No rows match this filter" />}

        <div
          key={`${kind ?? 'all'}|${q}`}
          className={`kc-swap ${styles.results}${isFetching && isPlaceholderData ? ` ${styles.stale}` : ''}`}
          aria-busy={isFetching && isPlaceholderData}
        >
        {days.map((day) => (
          <section key={day.key} className={styles.day}>
            <h3 className={`ts-label ${styles.dayHead}`}>{day.label}</h3>
            {day.rows.map((r, i) => {
              const st = tagStatus(r.tag)
              return (
                <div key={`${r.ts}-${r.kind}-${i}`} className={styles.row}>
                  <time className={styles.time} dateTime={r.ts} title={formatLogTimestamp(r.ts)}>
                    {formatLogTime(r.ts)}
                  </time>
                  <Status tone={st.tone} className={styles.tag}>
                    {st.word}
                  </Status>
                  <span className={styles.host}>{r.host ?? '—'}</span>
                  <LogLine what={r.what} message={r.message} />
                </div>
              )
            })}
          </section>
        ))}
        </div>
      </Panel>
    </Page>
  )
}

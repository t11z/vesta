import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { FleetResponse, LogResponse, Me, TicketSummary, TodayResponse } from '../api/types'
import EmptyState from '../components/EmptyState/EmptyState'
import HeroBackdrop from '../components/HeroBackdrop/HeroBackdrop'
import Loading from '../components/Loading/Loading'
import MachineCard from '../components/MachineCard/MachineCard'
import Page from '../components/Page/Page'
import Panel from '../components/Panel/Panel'
import Status, { SeverityStatus } from '../components/Status/Status'
import { useTheme } from '../theme/ThemeProvider'
import type { StewardsResponse } from './admin/types'
import { formatLogTimestamp } from './log/format'
import HealthTrend from './today/HealthTrend'
import { acronyms, itemState, kpiMembers, sentenceCase, shortAge, splitVerdict, todayLabel, toRoute } from './today/format'
import styles from './today/Today.module.css'

/** How many log rows the Activity panel shows; the Log view has the rest. */
const ACTIVITY_ROWS = 6

/**
 * The landing view: what is wrong, on which machine, and the one thing to do
 * first. Everything stated here is the server's own judgment — the verdict
 * sentence, the ranking and cap of `items`, each KPI's severity — so the view
 * only lays it out.
 */
export default function Today() {
  const { theme } = useTheme()
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['today'],
    queryFn: () => api.get<TodayResponse>('/api/today'),
    // Repaint instantly from cache on re-entry, only refetch past 15s.
    staleTime: 15_000,
  })
  // The three queries below are shared with the shell (same keys), so the
  // board, the Inbox panel and the role check cost no extra request.
  const fleet = useQuery({ queryKey: ['fleet'], queryFn: () => api.get<FleetResponse>('/api/fleet') })
  const summary = useQuery({
    queryKey: ['tickets', 'summary'],
    queryFn: () => api.get<TicketSummary>('/api/tickets/summary'),
  })
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me') })
  const isOperator = me.data?.role === 'operator' || me.data?.role === 'superuser'
  // Stewards are an operator's tool (`/api/stewards` floors there); a scoped
  // user never sees the panel, and never triggers the 403.
  const stewards = useQuery({
    queryKey: ['stewards'],
    queryFn: () => api.get<StewardsResponse>('/api/stewards'),
    enabled: isOperator,
  })
  const log = useQuery({
    queryKey: ['log', 'today'],
    queryFn: () => api.get<LogResponse>('/api/log'),
    staleTime: 15_000,
  })

  if (isPending) {
    return (
      <Page
        header={
          <div className={styles.hero}>
            <div className={styles.heroIn}>
              <div className={styles.lead}>
                <h1 className="ts-label">Today</h1>
                <Loading className={styles.heroLoading}>Reading the fleet…</Loading>
              </div>
            </div>
          </div>
        }
        headerClassName={styles.heroBand}
      >
        {null}
      </Page>
    )
  }

  if (isError && !data) {
    return (
      <Page>
        <EmptyState title="Could not load today" message={error instanceof Error ? error.message : 'Unknown error.'} />
      </Page>
    )
  }
  if (!data) return null

  const [line1, line2] = splitVerdict(data.verdict_sentence)
  const first = data.items[0] ?? null
  const machines = fleet.data?.agents ?? []
  const activeStewards = (stewards.data?.enabled ? stewards.data.stewards : []).filter((s) => !s.invalid)
  const activity = log.data?.rows?.slice(0, ACTIVITY_ROWS) ?? []
  const needsYou = summary.data?.needs_you ?? 0
  // An age column of dashes says nothing; it shows once any finding has an age.
  const showSince = data.items.some((it) => shortAge(it.age_seconds))

  const hero = (
    <div className={styles.hero}>
      {theme === 'dark' && <HeroBackdrop />}
      <div key="ready" className={`${styles.heroIn} kc-swap`}>
        <div className={styles.lead}>
          <div className="ts-label">{todayLabel(data.generated_at)}</div>
          <h1 className={styles.verdict}>
            {line1}
            {line2 && <> {line2}</>}
          </h1>
          <dl className={styles.next}>
            {first && (
              <>
                <dt className="ts-label">First</dt>
                <dd>
                  {first.host && <b>{first.host}</b>}
                  {first.host && ' · '}
                  {acronyms(first.title)}
                  {shortAge(first.age_seconds) && `, open ${shortAge(first.age_seconds)}`}
                </dd>
              </>
            )}
            {data.posture_line && (
              <>
                <dt className="ts-label">Posture</dt>
                <dd>{data.posture_line}</dd>
              </>
            )}
            {needsYou > 0 && (
              <>
                <dt className="ts-label">Inbox</dt>
                <dd>
                  {needsYou} {needsYou === 1 ? 'ticket needs' : 'tickets need'} you
                </dd>
              </>
            )}
          </dl>
          {first && (
            <Link to={toRoute(first.target)} className="ts-btn ts-btn--primary">
              {sentenceCase(first.action)}
            </Link>
          )}
        </div>
        {machines.length > 0 && (
          <div className={styles.board} aria-label="Machines, worst first">
            {machines.map((m) => (
              <MachineCard key={m.agent_id} machine={m} glass />
            ))}
          </div>
        )}
      </div>
    </div>
  )

  const aside = (
    <>
      <Panel title="Fleet health">
        <dl className={styles.legend}>
          {data.donut.segments.map((seg) => (
            <div key={seg.key} className={styles.legendRow}>
              <dt>
                <SeverityStatus severity={seg.key} />
              </dt>
              <dd>{seg.value}</dd>
            </div>
          ))}
        </dl>
        <HealthTrend days={data.trend_30d.days} />
      </Panel>

      {isOperator && (stewards.isPending || activeStewards.length > 0) && (
        <Panel
          title="Stewards"
          flush
          foot={
            <Link to="/admin/stewards" className="ts-link ts-link--quiet">
              Open stewards
            </Link>
          }
        >
          {stewards.isPending ? (
            <Loading className={styles.panelLoading}>Loading…</Loading>
          ) : (
          <ul className={`${styles.list} kc-swap`}>
            {activeStewards.map((s) => {
              const run = s.latest_run
              return (
                <li key={s.id} className={styles.steward}>
                  <Link to={`/admin/stewards/${encodeURIComponent(s.id)}`} className={styles.rowTitle}>
                    {s.title}
                  </Link>
                  <Status tone={s.mode === 'act' ? 'ok' : 'neutral'} className={styles.mode}>
                    {sentenceCase(s.mode)}
                  </Status>
                  <span className={styles.rowMeta}>
                    {run
                      ? `last run ${formatLogTimestamp(run.started_at)} · ${run.status}${run.host_id ? ` · ${run.host_id}` : ''}`
                      : 'never run'}
                  </span>
                </li>
              )
            })}
          </ul>
          )}
        </Panel>
      )}

      <Panel
        title="Inbox"
        foot={
          <Link to="/inbox" className="ts-link ts-link--quiet">
            Open inbox
          </Link>
        }
      >
        <dl className={styles.legend}>
          {(
            [
              ['needs_you', 'Needs you'],
              ['waiting', 'Waiting on a user'],
              ['working', 'In progress'],
              ['new', 'New'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className={styles.legendRow}>
              <dt>{label}</dt>
              <dd>{summary.data ? summary.data[key] : '—'}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </>
  )

  return (
    <Page header={hero} headerClassName={styles.heroBand} aside={aside}>
      <div className={`ts-statgroup ${styles.kpis} kc-kpis kc-stagger`}>
          {data.kpis.map((kpi) => {
            // Who is behind a number matters when the number is a problem; for
            // a healthy total the list of every machine is noise.
            const who = kpi.severity === 'ok' ? '' : kpiMembers(kpi)
            return (
              <div key={kpi.key} className="ts-stat">
                <div className="ts-label">{kpi.label}</div>
                <div className="ts-stat__value">{kpi.value}</div>
                {who && (
                  <div className={`ts-stat__delta${kpi.severity === 'crit' ? ' ts-stat__delta--alert' : ''}`}>{who}</div>
                )}
              </div>
            )
          })}
      </div>

      <Panel
        title="Needs a decision"
        flush
        actions={data.items.length > 0 ? <span className="ts-label">{data.items.length} open</span> : undefined}
        foot={
          <Link to="/fleet" className="ts-btn">
            Open fleet
          </Link>
        }
      >
        {data.items.length === 0 ? (
          <div className="ts-empty">
            <h3 className="ts-empty__title">Nothing needs a decision</h3>
          </div>
        ) : (
          <div className={styles.scroll}>
            <table className="ts-table">
              <caption className="ts-sr">Findings ranked by consequence</caption>
              <thead>
                <tr>
                  <th scope="col">Severity</th>
                  <th scope="col">Machine</th>
                  <th scope="col">Section</th>
                  <th scope="col">Finding</th>
                  {showSince && (
                    <th scope="col" className="ts-table__right">
                      Since
                    </th>
                  )}
                  <th scope="col" className="ts-table__right">
                    Next step
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it, i) => {
                  const state = itemState(it.severity)
                  return (
                    <tr key={`${it.target}-${i}`} className="kc-stagger-row">
                      <td>
                        <Status tone={state.tone}>{state.word}</Status>
                      </td>
                      <td className="ts-table__lead">{it.host ?? '—'}</td>
                      <td>{acronyms(it.title)}</td>
                      <td className={styles.finding}>{it.detail}</td>
                      {showSince && <td className="ts-table__mono ts-table__right">{shortAge(it.age_seconds) || '—'}</td>}
                      <td className="ts-table__right">
                        <Link to={toRoute(it.target)} className="ts-link ts-link--quiet">
                          {sentenceCase(it.action)}
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {(log.isPending || activity.length > 0) && (
        <Panel
          title="Activity"
          flush
          foot={
            <Link to="/log" className="ts-link ts-link--quiet">
              Open log
            </Link>
          }
        >
          {log.isPending ? (
            <Loading className={styles.panelLoading}>Loading…</Loading>
          ) : (
          <div className={`${styles.scroll} kc-swap`}>
            <table className="ts-table">
              <caption className="ts-sr">Latest log rows</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Machine</th>
                  <th scope="col">Event</th>
                  <th scope="col" className="ts-table__right">
                    Kind
                  </th>
                </tr>
              </thead>
              <tbody>
                {activity.map((r, i) => (
                  <tr key={`${r.ts}-${i}`} className="kc-stagger-row">
                    <td className="ts-table__mono">{formatLogTimestamp(r.ts)}</td>
                    <td className="ts-table__lead">{r.host ?? '—'}</td>
                    <td className={styles.finding}>
                      {r.what}
                      {r.message && <span className={styles.findingDetail}>{r.message}</span>}
                    </td>
                    <td className="ts-table__mono ts-table__right">{r.tag.toLowerCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </Panel>
      )}
    </Page>
  )
}

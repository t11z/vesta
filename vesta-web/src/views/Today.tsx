import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { TicketSummary, TodayResponse } from '../api/types'
import EmptyState from '../components/EmptyState/EmptyState'
import HeroBackdrop from '../components/HeroBackdrop/HeroBackdrop'
import Loading from '../components/Loading/Loading'
import Page from '../components/Page/Page'
import Panel from '../components/Panel/Panel'
import Status from '../components/Status/Status'
import { useTheme } from '../theme/ThemeProvider'
import { acronyms, itemState, kpiMembers, sentenceCase, shortAge, splitVerdict, todayLabel, toRoute } from './today/format'
import styles from './today/Today.module.css'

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
  // Shared with the shell (same key), so the Inbox line costs no extra request.
  const summary = useQuery({
    queryKey: ['tickets', 'summary'],
    queryFn: () => api.get<TicketSummary>('/api/tickets/summary'),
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
      </div>
    </div>
  )

  return (
    <Page header={hero} headerClassName={styles.heroBand}>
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

    </Page>
  )
}

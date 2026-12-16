import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import EmptyState from '../../components/EmptyState/EmptyState'
import Page from '../../components/Page/Page'
import { formatRelativeTime } from '../host/format'
import type { InvalidSteward, Steward, StewardMode, StewardRun } from '../admin/types'
import { ModeBadge } from './badges'
import { useAllRuns, useFleetHosts, useOpenRecommendations } from './queries'
import SendDialog from './SendDialog'
import { nextWindowLabel, outcomeLabel, sendable, whenLabel, whereLabel } from './summary'
import shared from '../admin/shared.module.css'
import tags from './stewards.module.css'
import styles from './StewardsView.module.css'

export interface StewardCatalogProps {
  stewards: Array<Steward | InvalidSteward>
  canManage: boolean
  banner: ReactNode
}

type Filter = 'all' | StewardMode

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'act', label: 'Makes changes' },
  { key: 'shadow', label: 'Reports only' },
  { key: 'off', label: 'Off' },
]

const href = (id: string, area?: string) => `/stewards/${encodeURIComponent(id)}${area ? `?area=${area}` : ''}`

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** The earliest window any steward may next start in, or `null`. */
function nextUp(stewards: Steward[]): { steward: Steward; at: number } | null {
  let best: { steward: Steward; at: number } | null = null
  for (const s of stewards) {
    if (!s.next_window) continue
    const at = Date.parse(s.next_window.start)
    if (Number.isNaN(at)) continue
    if (best === null || at < best.at) best = { steward: s, at }
  }
  return best
}

function Strip({
  stewards,
  running,
  waiting,
}: {
  stewards: Steward[]
  running: StewardRun[]
  waiting: StewardRun[]
}) {
  const title = (id: string) => stewards.find((s) => s.id === id)?.title ?? id
  const upcoming = nextUp(stewards)
  return (
    <section className={styles.strip} aria-label="Now and next">
      <div className={styles.stripCell}>
        <div className="ts-label">Running now</div>
        {running.length === 0 ? (
          <p className={styles.stripSub}>Nothing is running.</p>
        ) : (
          <ul className={styles.stripList}>
            {running.slice(0, 3).map((r) => (
              <li key={r.id}>
                <span className={styles.stripMain}>
                  <i className={`${styles.dot} kc-live`} aria-hidden="true" />
                  <Link to={href(r.steward_id, 'runs')} className={styles.stripLink}>
                    {title(r.steward_id)}
                  </Link>
                  {r.host_id ? <span className="ts-table__mono">{r.host_id}</span> : null}
                </span>
                <p className={styles.stripSub}>
                  {r.mode === 'act' ? 'may make changes' : 'reports only'} · started {formatRelativeTime(r.started_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={styles.stripCell}>
        <div className="ts-label">Waiting for you</div>
        {waiting.length === 0 ? (
          <p className={styles.stripSub}>No recommendation waits.</p>
        ) : (
          <>
            <div className={styles.stripMain}>{plural(waiting.length, 'recommendation')}</div>
            <p className={styles.stripSub}>
              {waiting
                .slice(0, 3)
                .map((r) => `${title(r.steward_id)}${r.host_id ? ` on ${r.host_id}` : ''}`)
                .join(' · ')}
              {waiting.length > 3 ? ` · ${waiting.length - 3} more` : ''}
            </p>
          </>
        )}
      </div>
      <div className={styles.stripCell}>
        <div className="ts-label">Next up</div>
        {upcoming === null ? (
          <p className={styles.stripSub}>No schedule is due.</p>
        ) : (
          <>
            <div className={styles.stripMain}>
              <Link to={href(upcoming.steward.id)} className={styles.stripLink}>
                {upcoming.steward.title}
              </Link>
              <span>·</span>
              <span>{nextWindowLabel(upcoming.steward.next_window!)}</span>
            </div>
            <p className={styles.stripSub}>{whereLabel(upcoming.steward, null)}</p>
          </>
        )}
      </div>
    </section>
  )
}

function StewardCard({
  steward,
  fleetSize,
  running,
  waiting,
  onSend,
}: {
  steward: Steward
  fleetSize: number | null
  running: StewardRun | undefined
  waiting: number
  onSend: () => void
}) {
  const latest = steward.latest_run
  const canSend = sendable(steward) && steward.mode !== 'off'
  return (
    <li className={`${styles.card}${waiting > 0 ? ` ${styles.cardWaiting}` : ''}`}>
      <div className={styles.cardHead}>
        <Link to={href(steward.id)} className={styles.cardTitle}>
          {steward.title}
        </Link>
        <ModeBadge steward={steward} />
        {steward.builtin && <span className={`${tags.tag} ${tags.toneNeutral}`}>Built</span>}
        {steward.adjustment && (
          <span
            className={`${tags.tag} ${tags.toneNeutral}`}
            title={steward.adjustment.update_available ? 'vesta ships a newer version; open it to compare.' : undefined}
          >
            {steward.adjustment.update_available ? 'Adjusted · update' : 'Adjusted'}
          </span>
        )}
        {waiting > 0 && (
          <Link to={href(steward.id)} className={styles.pill}>
            {plural(waiting, 'recommendation')}
          </Link>
        )}
        {running && (
          <span className={styles.pill}>
            <i className={`${styles.dot} kc-live`} aria-hidden="true" />
            running
          </span>
        )}
        <button
          type="button"
          className={`ts-btn ${styles.cardSend}`}
          onClick={onSend}
          disabled={!canSend}
          title={
            !sendable(steward)
              ? 'It starts from a new ticket; there is nothing to send by hand.'
              : steward.mode === 'off'
                ? 'It is switched off. Switch “Enabled” on under Setup first.'
                : undefined
          }
        >
          Send…
        </button>
      </div>
      <p className={styles.cardDesc}>{steward.description}</p>
      <dl className={styles.kv}>
        <dt>When</dt>
        <dd>{whenLabel(steward)}</dd>
        <dt>Where</dt>
        <dd>{whereLabel(steward, fleetSize)}</dd>
        <dt>Last</dt>
        <dd>
          {latest ? (
            <>
              {formatRelativeTime(latest.started_at)}
              {latest.host_id ? ` on ${latest.host_id}` : ''} · {outcomeLabel(latest)}
            </>
          ) : (
            'no runs yet'
          )}
        </dd>
      </dl>
    </li>
  )
}

function InvalidCard({ steward }: { steward: InvalidSteward }) {
  return (
    <li className={styles.card}>
      <div className={styles.cardHead}>
        <Link to={href(steward.id)} className={styles.cardTitle}>
          {steward.title}
        </Link>
        <span className={`${tags.tag} ${tags.toneDanger}`}>Invalid</span>
        <span className={`${tags.tag} ${tags.toneNeutral}`}>Built</span>
      </div>
      <p className={styles.cardDesc}>{steward.description}</p>
      <p className={`${styles.cardDesc} ${tags.toneDanger}`}>
        It no longer validates and does not run: {plural(steward.errors.length, 'problem')}.{' '}
        {steward.errors[0] ? `${steward.errors[0].field}: ${steward.errors[0].error}` : ''}
      </p>
    </li>
  )
}

/** `#/stewards`: every steward as a card — when, where, how it last went — with what runs now and what waits. */
export default function StewardCatalog({ stewards, canManage, banner }: StewardCatalogProps) {
  const [filter, setFilter] = useState<Filter>('all')
  const [sending, setSending] = useState<Steward | null>(null)
  const runs = useAllRuns()
  const recs = useOpenRecommendations()
  const fleet = useFleetHosts()

  const valid = useMemo(() => stewards.filter((s): s is Steward => s.invalid !== true), [stewards])
  const running = (runs.data ?? []).filter((r) => r.status === 'running')
  const waiting = recs.data ?? []
  const fleetSize = fleet.data ? fleet.data.agents.length : null
  const count = (mode: StewardMode) => valid.filter((s) => s.mode === mode).length
  const shown = stewards.filter((s) => filter === 'all' || (s.invalid !== true && s.mode === filter))

  const upcoming = nextUp(valid)
  const lead = [
    waiting.length > 0 ? `${plural(waiting.length, 'recommendation')} ${waiting.length === 1 ? 'waits' : 'wait'} for you.` : null,
    upcoming ? `Next scheduled: ${upcoming.steward.title}, ${nextWindowLabel(upcoming.steward.next_window!)}.` : null,
  ]
    .filter(Boolean)
    .join(' ')

  const header = (
    <>
      <div className="ts-label">
        Stewards · {stewards.length}
        {running.length > 0 ? ` · ${running.length} running` : ''}
      </div>
      <h1 className={`${styles.name} kc-h1`}>Stewards</h1>
      <p className={styles.verdict}>
        {lead || 'Tasks vesta runs on its own, each with the tools you chose. One that may not make changes only reports what it would do.'}
      </p>
    </>
  )

  return (
    <Page header={header} headerClassName={styles.head}>
      <div className="kc-swap">
        {banner}
        <Strip stewards={valid} running={running} waiting={waiting} />
        <div className={styles.toolbar}>
          <div className="ts-seg" role="group" aria-label="Filter by mode">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                className="ts-seg__opt"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
              >
                {f.label} {f.key === 'all' ? stewards.length : count(f.key)}
              </button>
            ))}
          </div>
          <div className={styles.toolbarActions}>
            <Link to="/stewards/skills" className={`${shared.btn} ${tags.linkBtn}`}>
              Skills
            </Link>
            {canManage && (
              <Link to="/stewards/new" className={`${shared.btn} ${tags.linkBtn}`}>
                New steward
              </Link>
            )}
          </div>
        </div>
        {stewards.length === 0 ? (
          <EmptyState title="No stewards" message="This server ships none." />
        ) : shown.length === 0 ? (
          <EmptyState title="None in this mode" message="Choose another filter." />
        ) : (
          <ul className={`${styles.grid} kc-stagger`} aria-label="Stewards">
            {shown.map((s) =>
              s.invalid === true ? (
                <InvalidCard key={s.id} steward={s} />
              ) : (
                <StewardCard
                  key={s.id}
                  steward={s}
                  fleetSize={fleetSize}
                  running={running.find((r) => r.steward_id === s.id)}
                  waiting={waiting.filter((r) => r.steward_id === s.id).length}
                  onSend={() => setSending(s)}
                />
              ),
            )}
          </ul>
        )}
      </div>
      {sending && <SendDialog steward={sending} canManage={canManage} onClose={() => setSending(null)} />}
    </Page>
  )
}

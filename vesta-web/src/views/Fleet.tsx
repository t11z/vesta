import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { FleetAgent, FleetResponse } from '../api/types'
import { formatAvailabilityPct } from '../components/availability'
import BinaryBanner from '../components/BinaryBanner/BinaryBanner'
import EmptyState from '../components/EmptyState/EmptyState'
import Loading from '../components/Loading/Loading'
import MachineCard from '../components/MachineCard/MachineCard'
import Page from '../components/Page/Page'
import Panel from '../components/Panel/Panel'
import Status, { SeverityStatus } from '../components/Status/Status'
import UpdateBanner from '../components/UpdateBanner/UpdateBanner'
import { useMediaQuery } from '../hooks/useMediaQuery'
import {
  FLEET_FILTERS,
  countByFilter,
  matchesFilter,
  meanAvailability,
  nameList,
  osLabel,
  relativePush,
  type FleetFilter,
} from './fleet/format'
import SelectedMachine from './fleet/SelectedMachine'
import WizardMount from './fleet/WizardMount'
import styles from './fleet/Fleet.module.css'

type FleetLayout = 'cards' | 'table'

/**
 * Every machine, worst first (the server's order, untouched), filterable by
 * state. Selecting one shows its open findings beside the list; below 1100px
 * there is no room for that column, so a card opens the machine directly.
 */
export default function Fleet() {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['fleet'],
    queryFn: () => api.get<FleetResponse>('/api/fleet'),
  })
  const [filter, setFilter] = useState<FleetFilter>('all')
  const [layout, setLayout] = useState<FleetLayout>('cards')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const stacked = useMediaQuery('(max-width: 1100px)')

  const agents = data?.agents ?? []
  const counts = countByFilter(agents)
  const shown = agents.filter((a) => matchesFilter(a, filter))
  // The selection follows the filter: a machine filtered out of the list
  // cannot stay in the detail column.
  const selected = stacked ? null : (shown.find((a) => a.agent_id === selectedId) ?? shown[0] ?? null)

  const online = agents.filter((a) => a.online)
  const critical = agents.filter((a) => a.overall === 'crit')
  const warning = agents.filter((a) => a.overall === 'warn')
  const availability = meanAvailability(agents)

  const header = (
    <div className={styles.head}>
      <h1 className="ts-sr">Fleet</h1>
      {agents.length > 0 && (
        <div className={`ts-statgroup ${styles.stats}`}>
          <Stat label="Online" value={online.length} unit={`of ${agents.length}`} />
          <Stat label="Critical" value={critical.length} note={nameList(critical)} alert />
          <Stat label="Warning" value={warning.length} note={nameList(warning)} />
          <Stat label="Healthy" value={counts.ok} unit={`of ${agents.length}`} />
          {availability !== null && (
            <Stat label="Online, 7 days" value={formatAvailabilityPct(availability)} className={styles.statOptional} />
          )}
        </div>
      )}
      <div className={styles.headEnd}>
        <WizardMount />
      </div>
    </div>
  )

  return (
    <Page
      header={header}
      headerClassName={styles.wash}
      aside={selected ? <SelectedMachine machine={selected} /> : undefined}
    >
      {/* Above the list and next to Add a PC: an operator about to onboard a
          machine needs to know there is nothing to hand it before they start. */}
      <BinaryBanner />
      <UpdateBanner />

      {isPending && <Loading>Loading the fleet…</Loading>}

      {isError && !data && (
        <EmptyState title="Could not load the fleet" message={error instanceof Error ? error.message : 'Unknown error.'} />
      )}

      {data && agents.length === 0 && <EmptyState title="No machines yet" message="Add a PC to start monitoring it." />}

      {agents.length > 0 && (
        <Panel
          title="Machines"
          flush={layout === 'table'}
          actions={
            <>
              <div className={styles.filters} role="group" aria-label="Filter by state">
                {FLEET_FILTERS.filter((f) => f.key === 'all' || counts[f.key] > 0).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    className={`ts-chip${filter === f.key ? ' ts-chip--selected' : ''}`}
                    aria-pressed={filter === f.key}
                    onClick={() => setFilter(f.key)}
                  >
                    {f.key === 'all' ? (
                      f.label
                    ) : (
                      <Status tone={f.key === 'ok' ? 'ok' : f.key === 'crit' || f.key === 'offline' ? 'alert' : 'neutral'}>{f.label}</Status>
                    )}
                    <span className="ts-chip__count">{counts[f.key]}</span>
                  </button>
                ))}
              </div>
              <div className="ts-seg" role="group" aria-label="Layout">
                {(['cards', 'table'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="ts-seg__opt"
                    aria-pressed={layout === key}
                    onClick={() => setLayout(key)}
                  >
                    {key === 'cards' ? 'Cards' : 'Table'}
                  </button>
                ))}
              </div>
            </>
          }
        >
          {layout === 'cards' ? (
            <div key={`cards-${filter}`} className={`${styles.grid} kc-swap`}>
              {shown.map((m) => (
                <MachineCard
                  key={m.agent_id}
                  machine={m}
                  system={`${osLabel(m.os)} · agent ${m.agent_version || 'unknown'} · last push ${relativePush(m.collected_at)}`}
                  selected={selected?.agent_id === m.agent_id}
                  onSelect={stacked ? undefined : () => setSelectedId(m.agent_id)}
                />
              ))}
            </div>
          ) : (
            <MachineTable
              key={`table-${filter}`}
              machines={shown}
              selectedId={selected?.agent_id ?? null}
              onSelect={stacked ? undefined : setSelectedId}
            />
          )}
        </Panel>
      )}
    </Page>
  )
}

function Stat({
  label,
  value,
  unit,
  note,
  alert,
  className,
}: {
  label: string
  value: number | string
  unit?: string
  note?: string
  alert?: boolean
  className?: string
}) {
  return (
    <div className={`ts-stat${className ? ` ${className}` : ''}`}>
      <div className="ts-label">{label}</div>
      <div className="ts-stat__value">
        {value}
        {unit && <span className="ts-stat__unit">{unit}</span>}
      </div>
      {note && <div className={`ts-stat__delta${alert ? ' ts-stat__delta--alert' : ''}`}>{note}</div>}
    </div>
  )
}

function MachineTable({
  machines,
  selectedId,
  onSelect,
}: {
  machines: FleetAgent[]
  selectedId: string | null
  onSelect?: (agentId: string) => void
}) {
  return (
    <div className={`${styles.scroll} kc-swap`}>
      <table className={`ts-table${onSelect ? ' ts-table--selectable' : ''}`}>
        <caption className="ts-sr">Machines, worst first</caption>
        <thead>
          <tr>
            <th scope="col">Machine</th>
            <th scope="col">State</th>
            <th scope="col">Finding</th>
            <th scope="col">System</th>
            <th scope="col">Agent</th>
            <th scope="col" className="ts-table__right">
              Online, 7 days
            </th>
            <th scope="col" className="ts-table__right">
              Last push
            </th>
          </tr>
        </thead>
        <tbody>
          {machines.map((m) => (
            <tr
              key={m.agent_id}
              className="kc-stagger-row"
              aria-selected={onSelect ? selectedId === m.agent_id : undefined}
              onClick={onSelect ? () => onSelect(m.agent_id) : undefined}
            >
              <td className="ts-table__lead">
                <Link to={`/fleet/${encodeURIComponent(m.agent_id)}`} className={styles.tableLink}>
                  {m.agent_id}
                </Link>
              </td>
              <td>{m.online ? <SeverityStatus severity={m.overall} /> : <Status tone="alert">Offline</Status>}</td>
              <td className={styles.tableFinding}>{m.summary}</td>
              <td>{osLabel(m.os)}</td>
              <td className="ts-table__mono">{m.agent_version || '—'}</td>
              <td className="ts-table__mono ts-table__right">{formatAvailabilityPct(m.availability_7d?.online_pct)}</td>
              <td className="ts-table__mono ts-table__right">{relativePush(m.collected_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

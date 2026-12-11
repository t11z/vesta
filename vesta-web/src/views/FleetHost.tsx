import { Link, useParams, useSearchParams } from 'react-router'
import type { HostSection } from '../api/types'
import EmptyState from '../components/EmptyState/EmptyState'
import Loading from '../components/Loading/Loading'
import Page from '../components/Page/Page'
import Status, { SeverityStatus } from '../components/Status/Status'
import Tabs, { tabPanelProps } from '../components/Tabs/Tabs'
import { useAgentDetail } from './host/api'
import ActionRow from './host/ActionRow'
import ActivityTab from './host/ActivityTab'
import { formatRelativeTime, osLabel } from './host/format'
import { hostVerdict } from './host/overview'
import OverviewAside from './host/OverviewAside'
import OverviewTab from './host/OverviewTab'
import ScreenshotCard from './host/ScreenshotCard'
import { AREA_PARAM, areaOf } from './host/areas'
import AreasTab from './host/AreasTab'
import { SECTION_PARAM } from './host/sections'
import { normalizeSections } from './host/types'
import styles from './host/FleetHost.module.css'

/** `?tab=` values. Overview is the default and leaves the URL bare. */
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'areas', label: 'Areas' },
  { key: 'activity', label: 'Activity' },
  { key: 'screenshot', label: 'Screenshot' },
] as const
type TabKey = (typeof TABS)[number]['key']
const TAB_PARAM = 'tab'
/** The tab's earlier name; links that still carry it open Areas. */
const LEGACY_SECTIONS_TAB = 'sections'

/**
 * One machine. The page answers an admin's questions in order — what is wrong
 * and how bad, what to do now, what changed unasked — and keeps the telemetry
 * itself one tab away: Overview carries the findings, Areas holds everything
 * the machine reports grouped by what it is about (storage, security, power, …)
 * together with the settings that change it, Activity is when it was reachable
 * and what was logged.
 */
export default function FleetHost() {
  const { host } = useParams<{ host: string }>()
  const agentId = host ?? ''
  const { data, isPending, isError, error } = useAgentDetail(agentId)
  // The open tab, area and section live in the URL, not in component state:
  // `#/fleet/{host}?section={name}` is what a row on Today links to (the
  // server builds it in `section_target()`), so arriving on that link has to
  // open that section in its area, and a tab or an area is a link too.
  const [searchParams, setSearchParams] = useSearchParams()
  const focusSectionName = searchParams.get(SECTION_PARAM)
  const tabParam = searchParams.get(TAB_PARAM)
  const requestedTab: TabKey =
    TABS.find((t) => t.key === tabParam)?.key ?? (tabParam === LEGACY_SECTIONS_TAB ? 'areas' : 'overview')

  function setParams(values: Record<string, string | null>) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [name, value] of Object.entries(values)) {
          if (value === null) next.delete(name)
          else next.set(name, value)
        }
        return next
      },
      { replace: true },
    )
  }
  const openSection = (section: HostSection) =>
    setParams({ [TAB_PARAM]: 'areas', [AREA_PARAM]: areaOf(section.name).key, [SECTION_PARAM]: section.name })
  const selectArea = (key: string) => setParams({ [AREA_PARAM]: key, [SECTION_PARAM]: null })
  const selectTab = (key: TabKey) =>
    setParams({ [TAB_PARAM]: key === 'overview' ? null : key, [AREA_PARAM]: null, [SECTION_PARAM]: null })

  if (isPending) {
    return (
      <Page header={<h1 className={`${styles.name} kc-h1`}>{agentId}</h1>}>
        <Loading>Reading the machine…</Loading>
      </Page>
    )
  }

  if (isError || !data) {
    return (
      <Page header={<h1 className={`${styles.name} kc-h1`}>{agentId}</h1>}>
        <EmptyState title="Could not load this machine" message={error instanceof Error ? error.message : 'Unknown error.'} />
        <Link to="/fleet" className="ts-link ts-link--quiet">
          Back to the fleet
        </Link>
      </Page>
    )
  }

  const sections = normalizeSections(data.health.sections)
  // A named section this host reports opens its area; one it does not report is ignored.
  const focusSection = sections.find((s) => s.name === focusSectionName) ?? null
  const tab: TabKey = focusSection ? 'areas' : requestedTab
  const area = focusSection ? areaOf(focusSection.name).key : searchParams.get(AREA_PARAM)
  const verdict = hostVerdict({ sections, online: data.online, hasTelemetry: data.snapshot !== null })

  const header = (
    <>
      <div className="ts-label">
        Machine · {data.online ? 'online' : 'offline'} · last push {formatRelativeTime(data.collected_at)}
      </div>
      <h1 className={`${styles.name} kc-h1`}>
        <span className={styles.nameText}>{data.agent_id}</span>
        {data.online ? <SeverityStatus severity={data.health.overall} /> : <Status tone="alert">Offline</Status>}
      </h1>
      <p className={styles.verdict}>{verdict}</p>
      <dl className={styles.facts}>
        <div>
          <dt>System</dt>
          <dd>{osLabel(data.os)}</dd>
        </div>
        <div>
          <dt>Agent</dt>
          <dd>{data.meta.version ?? 'unknown'}</dd>
        </div>
        {data.meta.arch && (
          <div>
            <dt>Arch</dt>
            <dd>{data.meta.arch}</dd>
          </div>
        )}
      </dl>
      <ActionRow agentId={data.agent_id} os={data.os} arch={data.meta.arch} />
      <Tabs
        tabs={TABS}
        value={tab}
        onChange={selectTab}
        label="Machine"
        idBase="host"
      />
    </>
  )

  return (
    <Page
      header={header}
      headerClassName={styles.head}
      aside={
        tab === 'overview' ? <OverviewAside agentId={data.agent_id} sections={sections} onOpenSection={openSection} /> : undefined
      }
    >
      <div key={tab} {...tabPanelProps('host', tab)} className={`${styles.panel} kc-swap`}>
        {tab === 'overview' && (
          <OverviewTab agentId={data.agent_id} sections={sections} aiEnabled={data.ai_enabled} onOpenSection={openSection} />
        )}
        {tab === 'areas' && (
          <AreasTab
            agentId={data.agent_id}
            sections={sections}
            snapshot={data.snapshot}
            aiEnabled={data.ai_enabled}
            area={area}
            focusSection={focusSection?.name ?? null}
            onSelectArea={selectArea}
          />
        )}
        {tab === 'activity' && <ActivityTab agentId={data.agent_id} history={data.history} />}
        {tab === 'screenshot' && <ScreenshotCard agentId={data.agent_id} />}
      </div>
    </Page>
  )
}

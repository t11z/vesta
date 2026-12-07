import { Link, useParams, useSearchParams } from 'react-router'
import type { HostSection } from '../api/types'
import EmptyState from '../components/EmptyState/EmptyState'
import Loading from '../components/Loading/Loading'
import Page from '../components/Page/Page'
import Status, { SeverityStatus } from '../components/Status/Status'
import { useAgentDetail } from './host/api'
import ActionRow from './host/ActionRow'
import ActivityTab from './host/ActivityTab'
import { formatRelativeTime, osLabel } from './host/format'
import { hostVerdict } from './host/overview'
import OverviewAside from './host/OverviewAside'
import OverviewTab from './host/OverviewTab'
import ScreenshotCard from './host/ScreenshotCard'
import { SECTION_PARAM } from './host/sections'
import SectionModal from './host/SectionModal'
import SectionsTab from './host/SectionsTab'
import { normalizeSections } from './host/types'
import styles from './host/FleetHost.module.css'

/** `?tab=` values. Overview is the default and leaves the URL bare. */
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'sections', label: 'Sections' },
  { key: 'activity', label: 'Activity' },
  { key: 'screenshot', label: 'Screenshot' },
] as const
type TabKey = (typeof TABS)[number]['key']
const TAB_PARAM = 'tab'

/**
 * One machine. The page answers an admin's questions in order — what is wrong
 * and how bad, what to do now, what changed unasked — and keeps the telemetry
 * itself one tab away: Overview carries the findings, Sections is the lookup
 * of everything the machine reports, Activity is when it was reachable and
 * what was logged.
 */
export default function FleetHost() {
  const { host } = useParams<{ host: string }>()
  const agentId = host ?? ''
  const { data, isPending, isError, error } = useAgentDetail(agentId)
  // Which section's detail is open lives in the URL, not in component state:
  // `#/fleet/{host}?section={name}` is what a row on Today links to (the
  // server builds it in `section_target()`), so arriving on that link has to
  // open the section — and closing it, or going back, has to be the same
  // state as never having opened it. The tab lives there for the same reason.
  const [searchParams, setSearchParams] = useSearchParams()
  const openSectionName = searchParams.get(SECTION_PARAM)
  const tab: TabKey = TABS.find((t) => t.key === searchParams.get(TAB_PARAM))?.key ?? 'overview'

  function setParam(name: string, value: string | null) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value === null) next.delete(name)
        else next.set(name, value)
        return next
      },
      { replace: true },
    )
  }
  const openSection = (section: HostSection) => setParam(SECTION_PARAM, section.name)
  const closeSection = () => setParam(SECTION_PARAM, null)
  const selectTab = (key: TabKey) => setParam(TAB_PARAM, key === 'overview' ? null : key)

  function onTabKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const at = TABS.findIndex((t) => t.key === tab)
    const next = TABS[(at + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    selectTab(next.key)
    document.getElementById(`host-tab-${next.key}`)?.focus()
  }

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
      <div className={`ts-tabs ${styles.tabs}`}>
        <div className="ts-tabs__list" role="tablist" aria-label="Machine" onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <button
              key={t.key}
              id={`host-tab-${t.key}`}
              type="button"
              role="tab"
              className="ts-tabs__tab"
              aria-selected={tab === t.key}
              aria-controls="host-tabpanel"
              tabIndex={tab === t.key ? 0 : -1}
              onClick={() => selectTab(t.key)}
            >
              {t.label}
              {t.key === 'sections' && sections.length > 0 && ` · ${sections.length}`}
            </button>
          ))}
        </div>
      </div>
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
      <div id="host-tabpanel" role="tabpanel" aria-labelledby={`host-tab-${tab}`} className={styles.panel}>
        {tab === 'overview' && (
          <OverviewTab agentId={data.agent_id} sections={sections} aiEnabled={data.ai_enabled} onOpenSection={openSection} />
        )}
        {tab === 'sections' && <SectionsTab sections={sections} onOpenSection={openSection} />}
        {tab === 'activity' && <ActivityTab agentId={data.agent_id} history={data.history} />}
        {tab === 'screenshot' && <ScreenshotCard agentId={data.agent_id} />}
      </div>

      <SectionModal
        agentId={data.agent_id}
        section={sections.find((s) => s.name === openSectionName) ?? null}
        snapshot={data.snapshot}
        aiEnabled={data.ai_enabled}
        onClose={closeSection}
      />
    </Page>
  )
}

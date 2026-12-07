import type { HostSection } from '../../api/types'
import Panel from '../../components/Panel/Panel'
import { SeverityStatus } from '../../components/Status/Status'
import { useDiskTrends } from './api'
import { askKenny } from './askKenny'
import DiskTrendChart from './DiskTrendChart'
import FindingCard from './FindingCard'
import ForecastPanel from './ForecastPanel'
import { formatSince } from './format'
import { mostUrgentVolume, rankFindings } from './overview'
import RecommendationBlock from './RecommendationBlock'
import { humanizeSectionName, isDiskSection } from './sections'
import styles from './FleetHost.module.css'

export interface OverviewTabProps {
  agentId: string
  sections: HostSection[]
  aiEnabled: boolean
  onOpenSection: (section: HostSection) => void
}

/**
 * What is wrong and what to do about it: the most urgent finding in full, the
 * others as one row each, then the outlook. A machine with nothing open says
 * so in one line and leaves the rest of the page to the detail column.
 */
export default function OverviewTab({ agentId, sections, aiEnabled, onOpenSection }: OverviewTabProps) {
  const [first, ...rest] = rankFindings(sections)
  const diskTrends = useDiskTrends(agentId)
  const volume = first && isDiskSection(first.name) && first.name.toLowerCase() === 'disk' ? mostUrgentVolume(diskTrends.data ?? []) : null

  return (
    <>
      {first ? (
        <FindingCard
          section={first}
          evidence={volume ? <DiskTrendChart trend={volume} /> : undefined}
          advice={
            <RecommendationBlock
              agentId={agentId}
              sectionName={first.name}
              aiEnabled={aiEnabled}
              onRemediate={(prompt) => prompt && askKenny(prompt, agentId)}
            />
          }
          onReview={() => onOpenSection(first)}
        />
      ) : (
        <div className={`ts-empty ${styles.quiet}`}>
          <h2 className="ts-empty__title">Nothing open</h2>
        </div>
      )}

      {rest.length > 0 && (
        <Panel title="Also open" flush actions={<span className="ts-label">{rest.length}</span>}>
          <ul className={styles.rest}>
            {rest.map((s) => (
              <li key={s.name} className="kc-stagger-row">
                <div className={styles.restText}>
                  <h3>
                    {humanizeSectionName(s.name)}
                    <SeverityStatus severity={s.status} />
                    {formatSince(s.age_seconds) && <small>{formatSince(s.age_seconds)}</small>}
                  </h3>
                  <p className="kc-evidence">{s.reason ?? s.summary ?? ''}</p>
                </div>
                <button type="button" className="ts-btn" onClick={() => onOpenSection(s)}>
                  Review
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <ForecastPanel agentId={agentId} />
    </>
  )
}

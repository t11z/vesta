import type { HostSection } from '../../api/types'
import { severityTone, severityWord } from '../../components/Status/Status'
import { lookupOrder } from './overview'
import { humanizeSectionName } from './sections'
import styles from './FleetHost.module.css'

export interface SectionsTabProps {
  sections: HostSection[]
  onOpenSection: (section: HostSection) => void
}

/**
 * Every section the machine reports, for looking something up: one tile per
 * section with its state and the rule's sentence, each opening the section's
 * telemetry. Findings come first, then standing facts, then the rest by name.
 */
export default function SectionsTab({ sections, onOpenSection }: SectionsTabProps) {
  if (sections.length === 0) {
    return (
      <div className="ts-empty">
        <h2 className="ts-empty__title">No sections reported yet</h2>
      </div>
    )
  }
  return (
    <div className={`${styles.sections} kc-stagger`}>
      {lookupOrder(sections).map((s) => {
        const tone = severityTone(s.status)
        return (
          <button
            key={s.name}
            type="button"
            className={`${styles.section} ${s.attention ? (tone === 'alert' ? styles.sectionAlert : styles.sectionWarn) : ''}`}
            onClick={() => onOpenSection(s)}
          >
            <span className={styles.sectionHead}>
              <span className={`ts-status ts-status--${tone} ${styles.sectionName}`}>
                <i className="ts-status__dot" aria-hidden="true" />
                {humanizeSectionName(s.name)}
              </span>
              <span className={styles.sectionWord}>{severityWord(s.status)}</span>
            </span>
            {(s.reason ?? s.summary) && <span className={styles.sectionReason}>{s.reason ?? s.summary}</span>}
          </button>
        )
      })}
    </div>
  )
}

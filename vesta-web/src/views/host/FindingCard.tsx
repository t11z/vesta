import type { ReactNode } from 'react'
import type { HostSection } from '../../api/types'
import { SeverityStatus } from '../../components/Status/Status'
import { formatSince } from './format'
import { humanizeSectionName } from './sections'
import styles from './FleetHost.module.css'

export interface FindingCardProps {
  section: HostSection
  /** What the judgment rests on, drawn beside it: a trend, a list. */
  evidence?: ReactNode
  /** An added reading of the finding (the AI recommendation), under the rule's own sentence. */
  advice?: ReactNode
  onReview: () => void
}

/**
 * The machine's most urgent finding, stated the way the rule states it: the
 * section, the rule's sentence (`reason`), how long it has stood, and the way
 * to act on it. The view's one primary action lives here.
 */
export default function FindingCard({ section, evidence, advice, onReview }: FindingCardProps) {
  const name = humanizeSectionName(section.name)
  const since = formatSince(section.age_seconds)
  const sentence = section.reason ?? section.summary ?? ''
  const more = section.reason && section.summary && section.summary !== section.reason ? section.summary : ''

  return (
    <section
      className={`${styles.finding} ${section.status === 'crit' ? styles.findingAlert : ''} ${evidence ? styles.findingSplit : ''}`}
      aria-labelledby="host-first-finding"
    >
      <div className={styles.findingMain}>
        <div className={styles.findingMeta}>
          <SeverityStatus severity={section.status} />
          {since && <span>{since}</span>}
        </div>
        <h2 id="host-first-finding" className={styles.findingTitle}>
          {name}
        </h2>
        {sentence && <p className={`${styles.findingSentence} kc-evidence`}>{sentence}</p>}
        {more && <p className={styles.findingMore}>{more}</p>}
        {advice}
        <div className={styles.findingActions}>
          <button type="button" className="ts-btn ts-btn--primary" onClick={onReview}>
            Review {name}
          </button>
        </div>
      </div>
      {evidence && <div className={styles.findingEvidence}>{evidence}</div>}
    </section>
  )
}

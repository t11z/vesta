import { Link } from 'react-router'
import type { InboxItem } from '../../api/types'
import Status from '../../components/Status/Status'
import { formatAge, toRoutePath } from './age'
import styles from './InboxRow.module.css'

const PRIORITY_WORD: Record<string, string> = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' }

export interface InboxRowProps {
  item: InboxItem
}

/**
 * One hairline row: priority (mark and word), title link with meta, host, age.
 *
 * A row waiting on an approval says so in its `meta` and offers no decision:
 * approving happens on the ticket, where the frozen call it would run is
 * shown. Deciding from a list, next to a title, is deciding without the
 * evidence.
 */
export default function InboxRow({ item }: InboxRowProps) {
  // Every row the server emits carries a route to its ticket. A row without
  // one is rendered as plain text rather than as a link to `''`, which reads
  // as clickable and then navigates back to the inbox.
  const route = toRoutePath(item.target)

  return (
    <div className={`${styles.row} kc-stagger-row`} data-shot="inbox-row">
      <Status tone={item.priority === 'high' || item.priority === 'urgent' ? 'alert' : 'neutral'} className={styles.priority}>
        {PRIORITY_WORD[item.priority] ?? item.priority.charAt(0).toUpperCase() + item.priority.slice(1)}
      </Status>
      <div className={styles.body}>
        {route ? (
          <Link to={route} className={styles.title}>
            {item.title}
          </Link>
        ) : (
          <span className={styles.title}>{item.title}</span>
        )}
        <div className={styles.meta}>{item.meta}</div>
      </div>
      <span className={styles.host}>{item.host ?? '—'}</span>
      <span className={styles.age}>{formatAge(item.age_seconds)}</span>
    </div>
  )
}

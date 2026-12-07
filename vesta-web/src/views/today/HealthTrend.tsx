import type { TrendDay } from '../../api/types'
import styles from './Today.module.css'

type DayState = 'crit' | 'warn' | 'ok' | 'unknown'

/** The worst state any machine was in that day; the counts are the server's (`fleet_stats.aggregate_trend`). */
function worst(day: TrendDay): DayState {
  if (day.crit > 0) return 'crit'
  if (day.warn > 0) return 'warn'
  if (day.ok > 0) return 'ok'
  return 'unknown'
}

function describe(day: TrendDay): string {
  const parts = [
    day.crit > 0 ? `${day.crit} critical` : '',
    day.warn > 0 ? `${day.warn} warning` : '',
    day.ok > 0 ? `${day.ok} healthy` : '',
    day.unknown > 0 ? `${day.unknown} no data` : '',
  ].filter(Boolean)
  return `${day.day}: ${parts.join(', ') || 'no data'}`
}

/**
 * Thirty days of fleet health as one cell per day, oldest left, each showing
 * the worst state of that day in the system's two states: filled for a day
 * without a finding, an alert ring for a critical one, a neutral ring for a
 * warning. Hovering a cell names the day and its counts.
 */
export default function HealthTrend({ days }: { days: TrendDay[] }) {
  if (days.length === 0) return null
  const clean = days.filter((d) => worst(d) === 'ok').length
  return (
    <div className={styles.trend}>
      <div className={styles.trendHead}>
        <span className="ts-label">Worst state per day</span>
        <span className={styles.trendCount}>
          {clean} of {days.length} days clean
        </span>
      </div>
      <div
        className={styles.days}
        style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        role="img"
        aria-label={`Worst fleet state per day over ${days.length} days: ${clean} without a finding`}
      >
        {days.map((d) => (
          <i key={d.day} className={styles[`day_${worst(d)}`]} title={describe(d)} />
        ))}
      </div>
    </div>
  )
}

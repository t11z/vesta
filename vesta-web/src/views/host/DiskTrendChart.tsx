import { useState } from 'react'
import { addDays, shortDay, type DiskTrend } from './overview'
import styles from './FleetHost.module.css'

const W = 380
const H = 190
const PAD = { top: 18, right: 14, bottom: 24, left: 44 }
/** The projection is drawn at most this many days out; a later date is named, not drawn to scale. */
const MAX_PROJECTION_DAYS = 45

/**
 * One volume's fill level: the daily readings as a line, and the server's
 * fitted trend continued as a dashed line to the day it reaches 100 %
 * (`trends.disk_forecast`). The date at the end of the dashed line is the
 * whole point of the chart, so it is written out next to it. Hovering reads
 * off a single day.
 */
export default function DiskTrendChart({ trend }: { trend: DiskTrend }) {
  const [hover, setHover] = useState<number | null>(null)
  const { history, daysUntilFull } = trend
  const last = history[history.length - 1]
  const projected = daysUntilFull !== null
  const projectionDays = projected ? Math.min(Math.max(daysUntilFull, 1), MAX_PROJECTION_DAYS) : 0
  const fullDay = projected ? addDays(last.day, daysUntilFull) : null

  // x counts days from the first reading; the readings are daily but a day
  // without a push is simply absent, so each point sits on its own date.
  const dayIndex = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${history[0].day}T00:00:00Z`)) / 86_400_000)
  const lastIndex = Math.max(dayIndex(last.day), 1)
  const span = lastIndex + projectionDays
  const floor = Math.max(0, Math.floor((Math.min(...history.map((p) => p.percent)) - 8) / 10) * 10)
  const x = (d: number) => PAD.left + (d / span) * (W - PAD.left - PAD.right)
  const y = (pct: number) => PAD.top + (1 - (pct - floor) / (100 - floor)) * (H - PAD.top - PAD.bottom)

  const line = history.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(dayIndex(p.day)).toFixed(1)},${y(p.percent).toFixed(1)}`).join(' ')
  const endPercent = projected ? Math.min(100, last.percent + trend.slopePerDay * projectionDays) : last.percent
  const reachesFull = projected && daysUntilFull <= MAX_PROJECTION_DAYS
  const point = hover !== null ? history[hover] : null

  const label = projected
    ? `${trend.mount} at ${Math.round(last.percent)} % and rising; full around ${shortDay(fullDay!)}`
    : `${trend.mount} at ${Math.round(last.percent)} %, no rising trend over ${history.length} days`

  function onMove(event: React.PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const at = ((event.clientX - box.left) / box.width) * W
    let nearest = 0
    history.forEach((p, i) => {
      if (Math.abs(x(dayIndex(p.day)) - at) < Math.abs(x(dayIndex(history[nearest].day)) - at)) nearest = i
    })
    setHover(nearest)
  }

  return (
    <figure className={styles.chart}>
      <figcaption className={styles.chartHead}>
        <span className="ts-label">
          {trend.mount}{trend.mount.endsWith(':') ? ' ' : ' · '}{history.length} days
        </span>
        <span className={styles.chartNow}>
          {point ? `${shortDay(point.day)} · ${point.percent.toFixed(1)} %` : `now ${last.percent.toFixed(1)} %`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {/* 100 % is the only fixed reference: where the volume is full. */}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(100)} y2={y(100)} className={styles.chartFull} />
        <text x={PAD.left - 6} y={y(100) + 3.5} textAnchor="end">
          100 %
        </text>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(floor)} y2={y(floor)} className={styles.chartAxis} />
        <text x={PAD.left - 6} y={y(floor) + 3.5} textAnchor="end">
          {floor} %
        </text>
        <text x={x(0)} y={H - 6}>
          {shortDay(history[0].day)}
        </text>
        <text x={x(lastIndex)} y={H - 6} textAnchor="middle">
          today
        </text>

        {projected && (
          <>
            <line
              x1={x(lastIndex)}
              y1={y(last.percent)}
              x2={x(span)}
              y2={y(endPercent)}
              className={styles.chartProjection}
            />
            <text x={x(span)} y={y(endPercent) - 7} textAnchor="end" className={styles.chartEm}>
              {reachesFull ? `full · ${shortDay(fullDay!)}` : `full around ${shortDay(fullDay!)}`}
            </text>
          </>
        )}

        <path d={line} className={styles.chartLine} />
        <circle cx={x(lastIndex)} cy={y(last.percent)} r={3.5} className={styles.chartDot} />

        {point && (
          <>
            <line
              x1={x(dayIndex(point.day))}
              x2={x(dayIndex(point.day))}
              y1={PAD.top}
              y2={H - PAD.bottom}
              className={styles.chartCross}
            />
            <circle cx={x(dayIndex(point.day))} cy={y(point.percent)} r={3.5} className={styles.chartDot} />
          </>
        )}
      </svg>
    </figure>
  )
}

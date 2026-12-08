/**
 * Row timestamp for the log stream: full date and time, joined by a space
 * (`20.09.2026 19:56` in de-DE). The stream spans days, so a bare time is
 * ambiguous as soon as it scrolls past midnight.
 */
export function formatLogTimestamp(ts: string, locale?: string): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  const date = d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${date} ${time}`
}

/** Row time within its day group: `19:56`. The full timestamp stays in the title. */
export function formatLogTime(ts: string, locale?: string): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
}

/** The day a row falls on, as a heading: `Today`, `Yesterday`, else the date. */
export function dayLabel(ts: string, now: Date = new Date(), locale?: string): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((start(now) - start(d)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** Consecutive rows of the newest-first stream, grouped by the day they fall on. */
export function groupByDay<T extends { ts: string }>(rows: T[], now: Date = new Date()): { key: string; label: string; rows: T[] }[] {
  const out: { key: string; label: string; rows: T[] }[] = []
  for (const row of rows) {
    const label = dayLabel(row.ts, now)
    const last = out[out.length - 1]
    if (last && last.label === label) last.rows.push(row)
    else out.push({ key: `${label}-${out.length}`, label, rows: [row] })
  }
  return out
}

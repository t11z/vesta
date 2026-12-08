import type { HostSection } from '../../api/types'

/* What the host page's Overview is built from. Everything here is ordering,
 * counting and reshaping of what the server already decided: which sections
 * need attention, how bad each is, and what the rule says about it
 * (`health_rules.py`). No threshold is restated on this side. */

function isPosture(s: HostSection): boolean {
  return s.tier === 'posture' || (s.tier === undefined && s.status === 'posture')
}

/** Open findings, critical before warning; within a severity the server's order stands. */
export function rankFindings(sections: HostSection[]): HostSection[] {
  const open = sections.filter((s) => s.attention)
  return [...open.filter((s) => s.status === 'crit'), ...open.filter((s) => s.status !== 'crit')]
}

/** Standing facts (ADR-0058): known and aged, never ranked among the findings. */
export function postureFacts(sections: HostSection[]): HostSection[] {
  return sections.filter((s) => !s.attention && isPosture(s))
}

/** Every section for the lookup tab: findings, then standing facts, then the rest by name. */
export function lookupOrder(sections: HostSection[]): HostSection[] {
  const findings = rankFindings(sections)
  const posture = postureFacts(sections)
  const rest = sections
    .filter((s) => !s.attention && !isPosture(s))
    .sort((a, b) => a.name.localeCompare(b.name))
  return [...findings, ...posture, ...rest]
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * The machine's state in one sentence, counted off the server's own
 * classification. It names how much is open and how bad; the finding itself
 * is stated below it in the rule's words.
 */
export function hostVerdict({
  sections,
  online,
  hasTelemetry,
}: {
  sections: HostSection[]
  online: boolean
  hasTelemetry: boolean
}): string {
  if (!hasTelemetry) return online ? 'Connected, no telemetry yet.' : 'Offline, no telemetry yet.'
  const findings = rankFindings(sections)
  const critical = findings.filter((s) => s.status === 'crit').length
  const warnings = findings.length - critical
  const posture = postureFacts(sections).length
  const lead = online ? '' : 'Offline. '

  if (critical > 0 && warnings > 0) {
    return `${lead}${count(critical, 'critical finding', 'critical findings')} and ${count(warnings, 'warning', 'warnings')} open.`
  }
  if (critical > 0) return `${lead}${count(critical, 'critical finding', 'critical findings')} open.`
  if (warnings > 0) return `${lead}${count(warnings, 'warning', 'warnings')} open.`
  if (posture > 0) return `${lead}No incidents. ${count(posture, 'standing posture fact', 'standing posture facts')}.`
  return `${lead}Nothing open.`
}

/* ── Inventory changes (GET /api/agent/{id}/changes) ─────────────────────── */

export type ChangeKind = 'added' | 'removed' | 'changed'

/** One row of `diffs.diff_snapshots`: what appeared, went or changed in an inventory section. */
export interface AgentChange {
  section: string
  kind: ChangeKind
  key: string
  detail: string
}

export interface AgentChanges {
  /** When the snapshot the diff starts from was collected; null without one. */
  baseline: string | null
  changes: AgentChange[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Reads the changes response defensively: an older server, or a body of another shape, is "no changes". */
export function normalizeChanges(raw: unknown): AgentChanges {
  if (!isRecord(raw) || !Array.isArray(raw.changes)) return { baseline: null, changes: [] }
  const changes = raw.changes
    .filter(
      (c): c is Record<string, unknown> =>
        isRecord(c) &&
        typeof c.section === 'string' &&
        typeof c.key === 'string' &&
        (c.kind === 'added' || c.kind === 'removed' || c.kind === 'changed'),
    )
    .map((c) => ({
      section: c.section as string,
      kind: c.kind as ChangeKind,
      key: c.key as string,
      detail: typeof c.detail === 'string' ? c.detail : '',
    }))
  return { baseline: typeof raw.baseline === 'string' ? raw.baseline : null, changes }
}

/* ── Disk trend (GET /api/agent/{id}/trends: `disk` + `disk_history`) ────── */

export interface DiskReading {
  day: string
  percent: number
}

/** One volume's fill level over the window, with the server's own linear forecast. */
export interface DiskTrend {
  mount: string
  currentPercent: number
  slopePerDay: number
  /** Days until 100 % on the fitted line; null when the server found no usable trend. */
  daysUntilFull: number | null
  history: DiskReading[]
}

/** Joins `trends.disk_forecast` with `trends.disk_history` per volume. A volume without readings is dropped. */
export function normalizeDiskTrends(raw: unknown): DiskTrend[] {
  if (!isRecord(raw) || !Array.isArray(raw.disk)) return []
  const histories = isRecord(raw.disk_history) ? raw.disk_history : {}
  const out: DiskTrend[] = []
  for (const row of raw.disk) {
    if (!isRecord(row) || typeof row.mount !== 'string' || typeof row.current_percent !== 'number') continue
    const rawHistory = histories[row.mount]
    const history = (Array.isArray(rawHistory) ? rawHistory : [])
      .filter(
        (p): p is DiskReading =>
          isRecord(p) && typeof p.day === 'string' && typeof p.percent === 'number' && Number.isFinite(p.percent),
      )
      .map((p) => ({ day: p.day, percent: p.percent }))
    if (history.length === 0) continue
    out.push({
      mount: row.mount,
      currentPercent: row.current_percent,
      slopePerDay: typeof row.slope_percent_per_day === 'number' ? row.slope_percent_per_day : 0,
      daysUntilFull: typeof row.days_until_full === 'number' ? row.days_until_full : null,
      history,
    })
  }
  return out
}

/**
 * The volume a disk finding is about: the one the server forecasts to fill
 * first, else the fullest. The finding's own `reason` names it in prose; this
 * picks the same volume without parsing that prose.
 */
export function mostUrgentVolume(trends: DiskTrend[]): DiskTrend | null {
  if (trends.length === 0) return null
  const forecast = trends.filter((t) => t.daysUntilFull !== null).sort((a, b) => a.daysUntilFull! - b.daysUntilFull!)
  if (forecast.length > 0) return forecast[0]
  return [...trends].sort((a, b) => b.currentPercent - a.currentPercent)[0]
}

/** `2026-12-16` → `16 Dec`. The day is a calendar date, so it is read as UTC and never shifts. */
export function shortDay(isoDay: string): string {
  const date = new Date(`${isoDay.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return isoDay
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date)
}

/** The calendar day `days` after `isoDay`, as `YYYY-MM-DD`. */
export function addDays(isoDay: string, days: number): string {
  const date = new Date(`${isoDay.slice(0, 10)}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + Math.round(days))
  return date.toISOString().slice(0, 10)
}

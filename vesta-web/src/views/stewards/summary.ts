import type { Steward, StewardNextWindow, StewardRun, StewardWindow } from '../admin/types'

/**
 * One steward, summed up for a card and a page head: when it may start, where it acts,
 * how its last run went. Every sentence is built from what the server reported; nothing
 * here decides whether a run may start.
 */

const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const DAY_LABEL: Record<string, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
}

/** `['sat','sun']` → `Sat–Sun`; every day → `daily`; a gap → `Mon, Wed, Fri`. */
export function daysLabel(days: readonly string[]): string {
  const sorted = DAY_ORDER.filter((d) => days.includes(d))
  if (sorted.length === 7) return 'daily'
  if (sorted.length === 0) return ''
  const idx = sorted.map((d) => DAY_ORDER.indexOf(d))
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1)
  if (contiguous && sorted.length >= 2) return `${DAY_LABEL[sorted[0]]}–${DAY_LABEL[sorted[sorted.length - 1]]}`
  return sorted.map((d) => DAY_LABEL[d]).join(', ')
}

function windowOf(steward: Steward): StewardWindow | null {
  const w = steward.params.window as StewardWindow | undefined
  return w && Array.isArray(w.days) && w.days.length > 0 ? w : null
}

/** When it may start, in the order a person asks: a ticket, the window, a person's command. */
export function whenLabel(steward: Steward): string {
  if (steward.trigger.kind === 'event' && steward.trigger.event === 'ticket_created') return 'every new ticket'
  const parts: string[] = []
  const triggers = steward.triggers
  const scheduled = triggers ? triggers.schedule !== null : steward.trigger.kind === 'schedule'
  if (scheduled) {
    const w = windowOf(steward)
    const every = triggers?.schedule?.min_interval_days
    if (w) parts.push(`${daysLabel(w.days)} ${w.start}–${w.end}${every ? ` · at most every ${every} days` : ''}`)
    else parts.push('on a schedule, no window set')
  }
  for (const e of triggers?.events ?? []) parts.push(eventLabel(e.name))
  if (triggers?.command) parts.push('on command')
  return parts.length > 0 ? parts.join(' · ') : 'nothing starts it'
}

function eventLabel(name: string): string {
  if (name === 'ticket_created') return 'every new ticket'
  if (name.startsWith('alert:health:')) return `a ${name.slice('alert:health:'.length)} alert`
  if (name.startsWith('alert:')) return `a ${name.slice('alert:'.length)} alert`
  return name
}

/** The PCs a run may take: `server only` for a steward that touches none. */
export function whereLabel(steward: Steward, fleetSize: number | null): string {
  if (steward.trigger.kind === 'event' && steward.trigger.event === 'ticket_created') return 'the ticket’s PC'
  if (steward.host_bound === false) return 'server only'
  const hosts = Array.isArray(steward.params.hosts) ? (steward.params.hosts as string[]) : null
  if (hosts === null) return 'any PC you pick'
  if (hosts.length === 0) return 'no PC yet'
  if (fleetSize !== null && hosts.length === fleetSize && fleetSize > 2) return `all ${fleetSize} PCs`
  return hosts.join(', ')
}

/** The PCs a person may send it to: its `hosts`, or the whole fleet for a steward that declares none. */
export function sendTargets(steward: Steward, fleet: readonly string[]): string[] {
  const hosts = Array.isArray(steward.params.hosts) ? (steward.params.hosts as string[]) : null
  return hosts ?? [...fleet]
}

/** Whether a person can start it by hand at all: triage starts only from a ticket. */
export function sendable(steward: Steward): boolean {
  return !(steward.trigger.kind === 'event' && steward.trigger.event === 'ticket_created')
}

const WEEKDAY_TIME = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

/** `open until 05:00`, or `Sat 02:00`. */
export function nextWindowLabel(next: StewardNextWindow): string {
  if (next.open) return next.end ? `window open until ${TIME.format(new Date(next.end))}` : 'window open now'
  return WEEKDAY_TIME.format(new Date(next.start))
}

/** The verdict as it reads in a sentence; a run without one says how it ended. */
export function outcomeLabel(run: StewardRun): string {
  if (run.status === 'running') return 'running'
  if (run.status === 'failed') return run.error ? `failed: ${run.error}` : 'failed'
  if (run.status === 'skipped') return run.error ? `skipped: ${run.error}` : 'skipped'
  const recs = run.recommendations.length
  const head = run.verdict ?? 'done'
  return recs > 0 ? `${head} · ${recs} recommendation${recs === 1 ? '' : 's'}` : head
}

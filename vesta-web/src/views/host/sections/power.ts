import type { PowerSection, PowerTimers } from '../types'

/*
 * Pure helpers for the power body: the duration choices it offers, the
 * idle timeline it draws, and the minimal `power_set` arguments for an edit.
 * The guard itself (sleep 0 or at least 10 minutes) is the agent's; the
 * choices here only keep the dashboard from offering what the agent refuses.
 * `power.test.ts` pins both against `docs/fixtures/vectors/power_set_args.json`.
 */

/** The agent's floor for a non-zero sleep timer, in seconds. */
export const SLEEP_FLOOR_S = 600
/** The agent's ceiling for any timer, in seconds. */
export const TIMER_MAX_S = 86_400

export type TimerKey = keyof PowerTimers
export const TIMER_KEYS: readonly TimerKey[] = ['display_off_s', 'sleep_s', 'hibernate_after_sleep_s']

const MIN = 60
const HOUR = 3600
const BASE_CHOICES = [
  0,
  1 * MIN,
  2 * MIN,
  3 * MIN,
  5 * MIN,
  10 * MIN,
  15 * MIN,
  20 * MIN,
  30 * MIN,
  45 * MIN,
  1 * HOUR,
  2 * HOUR,
  3 * HOUR,
  5 * HOUR,
  8 * HOUR,
]

/** Whether the agent accepts this value for this timer. */
export function timerAllowed(key: TimerKey, seconds: number): boolean {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > TIMER_MAX_S) return false
  if (key === 'sleep_s' && seconds > 0 && seconds < SLEEP_FLOOR_S) return false
  return true
}

/**
 * The values a timer's select offers, ascending with "never" (0) first. The
 * host's current value is kept even when it is not a stock choice, so the
 * select never misreports what the machine does; a current sleep value under
 * the floor is shown but cannot be chosen again once changed away from.
 */
export function timerChoices(key: TimerKey, current?: number): number[] {
  const out = BASE_CHOICES.filter((s) => timerAllowed(key, s))
  if (current !== undefined && !out.includes(current)) out.push(current)
  return out.sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : a - b))
}

/** "Never", "45 min", "1 h", "1 h 30 min". */
export function durationLabel(seconds: number): string {
  if (seconds <= 0) return 'Never'
  if (seconds < MIN) return `${seconds} s`
  const h = Math.floor(seconds / HOUR)
  const m = Math.round((seconds % HOUR) / MIN)
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

export interface TimelineStep {
  key: 'display' | 'sleep' | 'hibernate'
  label: string
  /** Seconds after the last input at which this happens. */
  at: number
}

/**
 * What happens after the last input, in order. Display and sleep count from
 * the last input; hibernation counts from entering sleep, so its point on the
 * timeline is the sum. A step that never happens is left out; hibernation
 * also needs the host to sleep first.
 */
export function idleTimeline(t: PowerTimers, hibernateTimer: boolean): TimelineStep[] {
  const steps: TimelineStep[] = []
  if (t.display_off_s > 0) steps.push({ key: 'display', label: 'Screen off', at: t.display_off_s })
  if (t.sleep_s > 0) {
    steps.push({ key: 'sleep', label: 'Sleep', at: t.sleep_s })
    if (hibernateTimer && t.hibernate_after_sleep_s > 0) {
      steps.push({ key: 'hibernate', label: 'Hibernate', at: t.sleep_s + t.hibernate_after_sleep_s })
    }
  }
  return steps.sort((a, b) => a.at - b.at)
}

export type Side = 'ac' | 'dc'

export interface PowerDraft {
  scheme?: string
  ac?: Partial<PowerTimers>
  dc?: Partial<PowerTimers>
}

/**
 * The `power_set` arguments that move the host from `power` to `draft`:
 * only what differs, so an Apply never rewrites a timer nobody touched.
 * Returns null when nothing differs.
 */
export function powerSetArgs(power: PowerSection, draft: PowerDraft): Record<string, unknown> | null {
  const args: Record<string, unknown> = {}
  if (draft.scheme && draft.scheme !== power.scheme?.guid) args.scheme = draft.scheme
  for (const side of ['ac', 'dc'] as const) {
    const edits = draft[side]
    const current = power[side]
    if (!edits || !current) continue
    const changed: Partial<PowerTimers> = {}
    for (const key of TIMER_KEYS) {
      const v = edits[key]
      if (v !== undefined && v !== current[key]) changed[key] = v
    }
    if (Object.keys(changed).length > 0) args[side] = changed
  }
  return Object.keys(args).length > 0 ? args : null
}

/** Plain copy for an `unsupported` reason token. */
export function reasonText(reason: string): string {
  switch (reason) {
    case 'platform':
      return 'Not available on this operating system.'
    case 'modern_standby':
      return 'This PC uses Modern Standby; Windows decides when it hibernates.'
    case 'no_s4':
      return 'The firmware cannot hibernate.'
    case 'requires_hibernate':
      return 'Needs hibernation to be on.'
    case 'managed_by_policy':
      return 'Set by Group Policy; a local change would be overwritten.'
    default:
      return reason
  }
}

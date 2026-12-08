import type { SuppressionRule, WebfilterOverview } from '../host/types'
import type { StewardAuthorization, TicketRule } from '../admin/types'

/** `stewards/hygiene.py::UNUSED_AFTER_DAYS` — the window after which the hygiene steward calls a rule unused. */
export const UNUSED_AFTER_DAYS = 90

/** The hit fields `store.py` adds to every rule of a tracked table (`rule_hits.py`). */
export interface RuleHits {
  last_matched_at?: string | null
  match_count?: number
  tracking_since?: string | null
}

export type TrackedTicketRule = TicketRule & RuleHits
export type TrackedSuppression = SuppressionRule & RuleHits

/**
 * `rule_hits.unused`, mirrored: nothing matched in the last `days`, all of them
 * tracked. Creation and the start of tracking count as activity, so a young
 * rule or one on a table that only just began recording is never unused, and
 * one that cannot be dated is never unused either.
 */
export function isUnused(rule: { created_at?: string | null } & RuleHits, now: Date, days = UNUSED_AFTER_DAYS): boolean {
  const created = rule.created_at ? Date.parse(rule.created_at) : NaN
  const tracking = rule.tracking_since ? Date.parse(rule.tracking_since) : NaN
  if (Number.isNaN(created) || Number.isNaN(tracking)) return false
  const matched = rule.last_matched_at ? Date.parse(rule.last_matched_at) : NaN
  const active = Math.max(created, tracking, Number.isNaN(matched) ? -Infinity : matched)
  return active <= now.getTime() - days * 86_400_000
}

/** How a host's web filter stands. `off` hosts have no filter to speak of. */
export type WebfilterState = 'off' | 'applied' | 'pending' | 'failed' | 'oversize'

/**
 * Whether what the server would send now is what the host last acknowledged.
 * `current_hash` is null only when the effective list is over the cap, which
 * no host can be given (`ListTooLargeError`).
 */
export function webfilterState(o: Pick<WebfilterOverview, 'config' | 'applied' | 'current_hash' | 'oversize'>): WebfilterState {
  if (o.config.enforcement === 'off') return 'off'
  if (o.oversize || o.current_hash === null) return 'oversize'
  if (o.applied.ok === false) return 'failed'
  if (o.applied.ok && o.applied.hash === o.current_hash) return 'applied'
  return 'pending'
}

export const WEBFILTER_STATE_WORD: Record<Exclude<WebfilterState, 'off'>, string> = {
  applied: 'Applied',
  pending: 'Not applied',
  failed: 'Apply failed',
  oversize: 'Too large to apply',
}

/** A live authorization is one still in force: not revoked, voided or expired. */
export function liveAuthorizations(all: StewardAuthorization[]): StewardAuthorization[] {
  return all.filter((a) => a.status === 'live')
}

export interface RulesSummary {
  /** Web filters that are on (enforcement other than `off`). */
  webfilters: { agentId: string; state: Exclude<WebfilterState, 'off'> }[]
  requests: number
  ticketRules: TrackedTicketRule[]
  suppressions: TrackedSuppression[]
  authorizations: StewardAuthorization[]
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The header's verdict, from the rules alone, no AI: how many are in effect,
 * which web filters are not, and how many unblock requests wait. Shell policy
 * is a mode, not a countable rule, and stays out of the count.
 */
export function rulesVerdict(s: RulesSummary): string {
  const total = s.webfilters.length + s.ticketRules.length + s.suppressions.length + s.authorizations.length
  const notIn = s.webfilters.filter((w) => w.state !== 'applied').map((w) => w.agentId)
  const parts: string[] = []
  if (total === 0) parts.push('No rules yet: every alert follows the built-in defaults and no machine has a web filter.')
  else if (notIn.length === 0) parts.push(total === 1 ? 'The one rule is in effect.' : `All ${total} rules are in effect.`)
  else {
    parts.push(`${total - notIn.length} of ${total} rules are in effect.`)
    parts.push(notIn.length === 1 ? `The web filter on ${notIn[0]} is not applied.` : `The web filters on ${list(notIn)} are not applied.`)
  }
  if (s.requests === 1) parts.push('One request to allow a domain is waiting.')
  else if (s.requests > 1) parts.push(`${s.requests} requests to allow a domain are waiting.`)
  return parts.join(' ')
}

const EVENT_WORD: Record<string, string> = {
  health: 'Health',
  offline: 'Offline',
  disk_forecast: 'Disk forecast',
  hardware_forecast: 'Hardware forecast',
  change: 'Change',
}

const DECISION_WORD: Record<string, string> = {
  open_all: 'Open a ticket',
  open_crit: 'Only when critical',
  never: 'Never',
}

export const eventWord = (t: string) => EVENT_WORD[t] ?? t
export const decisionWord = (d: string) => DECISION_WORD[d] ?? d

/** `ticket_rules.py` defaults, said once so the tab shows what a rule deviates from. */
export const TICKET_DEFAULTS =
  'Every alert opens a ticket, except reliability, hardware errors and GPU (only when critical) and changes (never). Recoveries and digests never open one.'

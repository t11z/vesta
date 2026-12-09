import type { FleetAgent } from '../../api/types'

/** `FleetAgent.os` is the agent's lower-cased OS family (`registry.Agent.os`:
 * `windows`/`linux`/`macos`) — never a build string like "Windows 11 23H2",
 * which nothing in the wire contract carries. */
export function osLabel(os: string): string {
  switch (os.toLowerCase()) {
    case 'windows':
      return 'Windows'
    case 'linux':
      return 'Linux'
    case 'macos':
      return 'macOS'
    default:
      // A build string the agent reported as-is ("windows 10 pro 22h2"):
      // capitalise its first letter so it reads like the families above.
      return os ? os.charAt(0).toUpperCase() + os.slice(1) : 'Unknown'
  }
}

/** `collected_at` (ISO or null) → a short relative form ("12 m", "3 h", "9 d"). */
export function relativePush(collectedAt: string | null): string {
  if (!collectedAt) return 'never'
  const then = new Date(collectedAt).getTime()
  if (Number.isNaN(then)) return 'never'
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.round(hours / 24)
  return `${days} d`
}

/** The buckets the machine list filters by. `offline` cuts across the health ones. */
export type FleetFilter = 'all' | 'crit' | 'warn' | 'ok' | 'unknown' | 'offline'

export const FLEET_FILTERS: { key: FleetFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'crit', label: 'Critical' },
  { key: 'warn', label: 'Warning' },
  { key: 'ok', label: 'Healthy' },
  { key: 'unknown', label: 'No data' },
  { key: 'offline', label: 'Offline' },
]

/**
 * Whether a machine belongs to a filter bucket, read off the server's own
 * `overall` — a posture-only machine has no incident and counts as healthy,
 * which is how `/api/fleet`'s summary words it ("no incidents").
 */
export function matchesFilter(agent: FleetAgent, filter: FleetFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'offline':
      return !agent.online
    case 'ok':
      return agent.overall === 'ok' || agent.overall === 'posture'
    default:
      return agent.overall === filter
  }
}

export function countByFilter(agents: FleetAgent[]): Record<FleetFilter, number> {
  const counts = { all: 0, crit: 0, warn: 0, ok: 0, unknown: 0, offline: 0 }
  for (const filter of FLEET_FILTERS) counts[filter.key] = agents.filter((a) => matchesFilter(a, filter.key)).length
  return counts
}

/** Up to two machine names, then a count: who a fleet number is about. */
export function nameList(agents: FleetAgent[]): string {
  const names = agents.map((a) => a.agent_id)
  if (names.length <= 2) return names.join(' · ')
  return `${names.slice(0, 2).join(' · ')} +${names.length - 2}`
}

/**
 * The fleet's mean 7-day availability, over the machines that have any known
 * time in the window; null when none has (an older server, a fresh install).
 */
export function meanAvailability(agents: FleetAgent[]): number | null {
  const known = agents
    .map((a) => a.availability_7d?.online_pct)
    .filter((pct): pct is number => typeof pct === 'number' && Number.isFinite(pct))
  if (known.length === 0) return null
  return known.reduce((sum, pct) => sum + pct, 0) / known.length
}

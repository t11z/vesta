import type { HostSection } from '../../api/types'
import { lookupOrder, postureFacts, rankFindings } from './overview'

/*
 * The host page's Areas tab groups a machine's telemetry sections by the
 * question an admin brings to them ("is its storage fine?", "is it secure?")
 * rather than by the collector that reports them. This module only groups and
 * orders: which sections need attention, how bad they are and what the rule
 * says stay the server's (`health_rules.py`), read from `HostSection`.
 */

export interface AreaDef {
  /** The `?area=` value. */
  key: string
  label: string
  /** Raw section names (`HostSection.name`) this area holds, in display order. */
  sections: readonly string[]
}

/**
 * Every area, in the order the sub-navigation lists them when none needs
 * attention. A section belongs to exactly one area; a section no area names
 * lands in `other`, so a new collector is never hidden.
 */
export const AREAS: readonly AreaDef[] = [
  {
    key: 'storage',
    label: 'Storage & hardware',
    sections: ['disk', 'disk_smart', 'backup_status', 'hardware_errors', 'gpu', 'fans', 'peripherals', 'printers'],
  },
  { key: 'performance', label: 'Performance', sections: ['cpu', 'thermals', 'memory', 'processes'] },
  {
    key: 'stability',
    label: 'Stability & updates',
    sections: ['reliability', 'reboot_pending', 'win_update', 'app_updates', 'os_support', 'uptime'],
  },
  {
    key: 'security',
    label: 'Security',
    sections: [
      'defender',
      'defender_quarantine',
      'av_thirdparty',
      'firewall',
      'encryption',
      'local_accounts',
      'logon_failures',
      'listening_ports',
    ],
  },
  { key: 'power', label: 'Power', sections: ['power', 'battery'] },
  { key: 'family', label: 'Family', sections: ['web_activity', 'screen_time'] },
  {
    key: 'software',
    label: 'Software',
    sections: ['installed_software', 'browser_extensions', 'autostart', 'scheduled_tasks', 'services'],
  },
  { key: 'network', label: 'Network', sections: ['network', 'routing', 'net_quality', 'wifi_quality', 'time_sync'] },
]

export const OTHER_AREA: AreaDef = { key: 'other', label: 'Other', sections: [] }

/** Query param on the host route that names the open area: `#/fleet/{host}?tab=areas&area={key}`. */
export const AREA_PARAM = 'area'

const AREA_BY_SECTION = new Map<string, AreaDef>(AREAS.flatMap((a) => a.sections.map((s) => [s, a] as const)))

/** The area a section belongs to; `other` for a section no area names. */
export function areaOf(sectionName: string): AreaDef {
  return AREA_BY_SECTION.get(sectionName.toLowerCase()) ?? OTHER_AREA
}

export interface Area extends AreaDef {
  /** This host's sections in the area: findings, then standing facts, then the rest in catalog order. */
  reported: HostSection[]
  findings: HostSection[]
  posture: HostSection[]
  /** The worst open finding's status, or null when nothing is open. */
  worst: 'crit' | 'warn' | null
}

function catalogIndex(def: AreaDef, name: string): number {
  const i = def.sections.indexOf(name.toLowerCase())
  return i === -1 ? Number.MAX_SAFE_INTEGER : i
}

function buildArea(def: AreaDef, sections: HostSection[]): Area {
  const findings = rankFindings(sections)
  const posture = postureFacts(sections)
  const flagged = new Set([...findings, ...posture])
  const rest = lookupOrder(sections)
    .filter((s) => !flagged.has(s))
    .sort((a, b) => catalogIndex(def, a.name) - catalogIndex(def, b.name) || a.name.localeCompare(b.name))
  const worst = findings.some((s) => s.status === 'crit') ? 'crit' : findings.length > 0 ? 'warn' : null
  return { ...def, reported: [...findings, ...posture, ...rest], findings, posture, worst }
}

const WORST_RANK = { crit: 0, warn: 1 } as const

/**
 * The areas this host reports anything in. Areas with an open finding come
 * first (critical before warning), then the rest in catalog order, then
 * `other`. An area the host reports nothing in is left out.
 */
export function hostAreas(sections: HostSection[]): Area[] {
  const byArea = new Map<string, HostSection[]>()
  for (const s of sections) {
    const key = areaOf(s.name).key
    byArea.set(key, [...(byArea.get(key) ?? []), s])
  }
  const built = [...AREAS, OTHER_AREA]
    .filter((def) => byArea.has(def.key))
    .map((def) => buildArea(def, byArea.get(def.key)!))
  const flagged = built
    .filter((a) => a.worst !== null)
    .sort((a, b) => WORST_RANK[a.worst!] - WORST_RANK[b.worst!])
  return [...flagged, ...built.filter((a) => a.worst === null)]
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The area's state in one sentence, counted off the server's classification. */
export function areaVerdict(area: Area): string {
  const critical = area.findings.filter((s) => s.status === 'crit').length
  const warnings = area.findings.length - critical
  const parts: string[] = []
  if (critical > 0) parts.push(count(critical, 'critical finding', 'critical findings'))
  if (warnings > 0) parts.push(count(warnings, 'warning', 'warnings'))
  const open = parts.length > 0 ? `${parts.join(' and ')} open.` : 'Nothing open.'
  const standing = area.posture.length > 0 ? ` ${count(area.posture.length, 'standing fact', 'standing facts')}.` : ''
  return `${open}${standing}`
}

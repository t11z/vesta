import { describe, expect, it } from 'vitest'
import type { HostSection } from '../../api/types'
import {
  addDays,
  hostVerdict,
  lookupOrder,
  mostUrgentVolume,
  normalizeChanges,
  normalizeDiskTrends,
  postureFacts,
  rankFindings,
  shortDay,
} from './overview'

function section(over: Partial<HostSection> & { name: string }): HostSection {
  return { status: 'ok', attention: false, tier: 'none', ...over }
}

const SECTIONS: HostSection[] = [
  section({ name: 'memory', status: 'warn', attention: true, tier: 'incident' }),
  section({ name: 'uptime' }),
  section({ name: 'disk', status: 'crit', attention: true, tier: 'incident' }),
  section({ name: 'encryption', status: 'posture', tier: 'posture' }),
  section({ name: 'cpu' }),
  section({ name: 'fans', status: 'warn', attention: true, tier: 'incident' }),
]

describe('rankFindings', () => {
  it('puts critical before warning and keeps the server’s order within each', () => {
    expect(rankFindings(SECTIONS).map((s) => s.name)).toEqual(['disk', 'memory', 'fans'])
  })

  it('never ranks a standing posture fact among the findings', () => {
    expect(rankFindings(SECTIONS).map((s) => s.name)).not.toContain('encryption')
    expect(postureFacts(SECTIONS).map((s) => s.name)).toEqual(['encryption'])
  })
})

describe('lookupOrder', () => {
  it('lists findings, then standing facts, then the rest by name', () => {
    expect(lookupOrder(SECTIONS).map((s) => s.name)).toEqual(['disk', 'memory', 'fans', 'encryption', 'cpu', 'uptime'])
  })
})

describe('hostVerdict', () => {
  const base = { online: true, hasTelemetry: true }

  it('counts critical findings and warnings separately', () => {
    expect(hostVerdict({ ...base, sections: SECTIONS })).toBe('1 critical finding and 2 warnings open.')
  })

  it('names only what is there', () => {
    expect(hostVerdict({ ...base, sections: [SECTIONS[2]] })).toBe('1 critical finding open.')
    expect(hostVerdict({ ...base, sections: [SECTIONS[0]] })).toBe('1 warning open.')
  })

  it('reads a posture-only machine as without incident', () => {
    expect(hostVerdict({ ...base, sections: [SECTIONS[3], SECTIONS[4]] })).toBe('No incidents. 1 standing posture fact.')
    expect(hostVerdict({ ...base, sections: [SECTIONS[4]] })).toBe('Nothing open.')
  })

  it('leads with offline, and says so when nothing was ever pushed', () => {
    expect(hostVerdict({ sections: [SECTIONS[2]], online: false, hasTelemetry: true })).toBe('Offline. 1 critical finding open.')
    expect(hostVerdict({ sections: [], online: false, hasTelemetry: false })).toBe('Offline, no telemetry yet.')
  })
})

describe('normalizeChanges', () => {
  it('keeps well-formed rows and their baseline', () => {
    const parsed = normalizeChanges({
      baseline: '2026-07-31T20:00:00Z',
      changes: [
        { section: 'services', kind: 'changed', key: 'Spooler', detail: 'start: auto -> disabled' },
        { section: 'services', kind: 'renamed', key: 'x', detail: '' },
        'noise',
      ],
    })
    expect(parsed.baseline).toBe('2026-07-31T20:00:00Z')
    expect(parsed.changes).toEqual([{ section: 'services', kind: 'changed', key: 'Spooler', detail: 'start: auto -> disabled' }])
  })

  it('reads any other body as no changes', () => {
    expect(normalizeChanges({ agent_id: 'x' })).toEqual({ baseline: null, changes: [] })
    expect(normalizeChanges(null)).toEqual({ baseline: null, changes: [] })
  })
})

describe('disk trends', () => {
  const RAW = {
    disk: [
      { mount: 'C:', current_percent: 96, slope_percent_per_day: 0.5, days_until_full: 8, points: 3 },
      { mount: 'D:', current_percent: 99, slope_percent_per_day: 0, days_until_full: null, points: 2 },
      { mount: 'E:', current_percent: 10, slope_percent_per_day: 0, days_until_full: null, points: 0 },
    ],
    disk_history: {
      'C:': [
        { day: '2026-07-30', percent: 95 },
        { day: '2026-07-31', percent: 95.5 },
        { day: '2026-08-01', percent: 96 },
        { day: 'bad', percent: 'x' },
      ],
      'D:': [{ day: '2026-08-01', percent: 99 }],
    },
  }

  it('joins the forecast with its readings and drops a volume without any', () => {
    const trends = normalizeDiskTrends(RAW)
    expect(trends.map((t) => t.mount)).toEqual(['C:', 'D:'])
    expect(trends[0].history).toHaveLength(3)
    expect(trends[0].daysUntilFull).toBe(8)
  })

  it('reads a response without the history as no trend', () => {
    expect(normalizeDiskTrends({ disk: RAW.disk })).toEqual([])
    expect(normalizeDiskTrends({ agent_id: 'x' })).toEqual([])
  })

  it('picks the volume forecast to fill first, else the fullest', () => {
    const trends = normalizeDiskTrends(RAW)
    expect(mostUrgentVolume(trends)?.mount).toBe('C:')
    expect(mostUrgentVolume([trends[1]])?.mount).toBe('D:')
    expect(mostUrgentVolume([])).toBeNull()
  })
})

describe('calendar days', () => {
  it('adds days across a month end without shifting by time zone', () => {
    expect(addDays('2026-07-30', 3)).toBe('2026-08-02')
    expect(shortDay('2026-08-02')).toBe('2 Aug')
  })
})

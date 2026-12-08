import { describe, expect, it } from 'vitest'
import type { FleetAgent } from '../../api/types'
import { countByFilter, matchesFilter, meanAvailability, nameList, osLabel } from './format'

function agent(over: Partial<FleetAgent>): FleetAgent {
  return {
    agent_id: 'pc',
    online: true,
    overall: 'ok',
    summary: 'all green',
    severity_label: 'HEALTHY',
    os: 'windows',
    agent_version: '2.9.0',
    collected_at: null,
    ...over,
  }
}

const FLEET = [
  agent({ agent_id: 'a', overall: 'crit' }),
  agent({ agent_id: 'b', overall: 'warn', online: false }),
  agent({ agent_id: 'c', overall: 'posture' }),
  agent({ agent_id: 'd', overall: 'ok' }),
  agent({ agent_id: 'e', overall: 'unknown', online: false }),
]

describe('fleet filters', () => {
  it('counts a posture-only machine as healthy', () => {
    expect(matchesFilter(FLEET[2], 'ok')).toBe(true)
    expect(matchesFilter(FLEET[2], 'warn')).toBe(false)
  })

  it('lets offline cut across the health buckets', () => {
    expect(countByFilter(FLEET)).toEqual({ all: 5, crit: 1, warn: 1, ok: 2, unknown: 1, offline: 2 })
  })
})

describe('nameList', () => {
  it('names two machines and counts the rest', () => {
    expect(nameList(FLEET.slice(0, 2))).toBe('a · b')
    expect(nameList(FLEET)).toBe('a · b +3')
  })
})

describe('meanAvailability', () => {
  it('averages only the machines with known time', () => {
    const fleet = [
      agent({ availability_7d: { online_pct: 100, cells: [] } }),
      agent({ availability_7d: { online_pct: 90, cells: [] } }),
      agent({ availability_7d: { online_pct: null, cells: [] } }),
      agent({}),
    ]
    expect(meanAvailability(fleet)).toBe(95)
  })

  it('is null when nothing is known', () => {
    expect(meanAvailability([agent({})])).toBeNull()
  })
})

describe('osLabel', () => {
  it('labels the families the agent reports', () => {
    expect(osLabel('windows')).toBe('Windows')
    expect(osLabel('LINUX')).toBe('Linux')
    expect(osLabel('')).toBe('Unknown')
    expect(osLabel('windows 10 pro 22h2')).toBe('Windows 10 pro 22h2')
  })
})

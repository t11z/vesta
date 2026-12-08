import { describe, expect, it } from 'vitest'
import { isUnused, rulesVerdict, webfilterState } from './model'

const NOW = new Date('2026-12-08T12:00:00Z')
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()

describe('isUnused (mirrors rule_hits.unused)', () => {
  it('is unused when nothing matched for 90 tracked days', () => {
    expect(isUnused({ created_at: ago(200), tracking_since: ago(150), last_matched_at: ago(95) }, NOW)).toBe(true)
  })
  it('counts creation and the start of tracking as activity', () => {
    expect(isUnused({ created_at: ago(30), tracking_since: ago(150), last_matched_at: null }, NOW)).toBe(false)
    expect(isUnused({ created_at: ago(200), tracking_since: ago(10), last_matched_at: null }, NOW)).toBe(false)
  })
  it('never calls a rule unused that cannot be dated', () => {
    expect(isUnused({ created_at: ago(200), tracking_since: null }, NOW)).toBe(false)
  })
})

const base = {
  config: { enforcement: 'protect' as const },
  applied: { hash: 'h1', at: ago(1), ok: true },
  current_hash: 'h1',
  oversize: null,
}

describe('webfilterState', () => {
  it('is applied when the host acknowledged what the server would send now', () => {
    expect(webfilterState(base as never)).toBe('applied')
  })
  it('is pending when the config moved on since the last apply', () => {
    expect(webfilterState({ ...base, current_hash: 'h2' } as never)).toBe('pending')
  })
  it('reports a refused apply and an oversize list as such', () => {
    expect(webfilterState({ ...base, applied: { hash: 'h1', at: ago(1), ok: false } } as never)).toBe('failed')
    expect(webfilterState({ ...base, current_hash: null } as never)).toBe('oversize')
  })
  it('is off when enforcement is off, whatever was applied', () => {
    expect(webfilterState({ ...base, config: { enforcement: 'off' } } as never)).toBe('off')
  })
})

describe('rulesVerdict', () => {
  const empty = { webfilters: [], requests: 0, ticketRules: [], suppressions: [], authorizations: [] }
  it('says when there are no rules', () => {
    expect(rulesVerdict(empty)).toMatch(/^No rules yet/)
  })
  it('names the filters that are not applied and the waiting requests', () => {
    const v = rulesVerdict({
      ...empty,
      webfilters: [
        { agentId: 'kid-pc', state: 'applied' },
        { agentId: 'study-pc', state: 'pending' },
      ],
      ticketRules: [{} as never, {} as never],
      requests: 1,
    })
    expect(v).toBe('3 of 4 rules are in effect. The web filter on study-pc is not applied. One request to allow a domain is waiting.')
  })
  it('says all are in effect when they are', () => {
    expect(rulesVerdict({ ...empty, webfilters: [{ agentId: 'a', state: 'applied' }], suppressions: [{} as never] })).toBe('All 2 rules are in effect.')
  })
})

import { describe, expect, it } from 'vitest'
import type { Kpi } from '../../api/types'
import { acronyms, itemState, kpiMembers, sentenceCase, shortAge, splitVerdict, toRoute, todayLabel } from './format'

describe('splitVerdict', () => {
  it('splits at the first sentence boundary', () => {
    expect(splitVerdict('Two machines need attention. The other four are quiet.')).toEqual([
      'Two machines need attention.',
      'The other four are quiet.',
    ])
    expect(splitVerdict('All six machines are quiet.')).toEqual(['All six machines are quiet.', null])
  })
})

describe('sentenceCase', () => {
  it('lowers the server’s caps label and keeps acronyms', () => {
    expect(sentenceCase('FREE UP SPACE')).toBe('Free up space')
    expect(sentenceCase('PLAN OS UPGRADE')).toBe('Plan OS upgrade')
    expect(sentenceCase('')).toBe('')
  })

  it('restores acronyms in a title-cased section name', () => {
    expect(acronyms('Os Support')).toBe('OS Support')
    expect(acronyms('Cpu Thermals')).toBe('CPU Thermals')
    // Only whole words: "post" and "close" keep their letters.
    expect(acronyms('Close The Post')).toBe('Close The Post')
  })
})

describe('itemState', () => {
  it('maps a held approval to the accent mark, not to a health state', () => {
    expect(itemState('held')).toEqual({ tone: 'accent', word: 'Held' })
    expect(itemState('crit').tone).toBe('alert')
    expect(itemState('warn').tone).toBe('neutral')
  })
})

describe('kpiMembers', () => {
  const kpi = (ids: string[]): Kpi => ({
    key: 'k',
    label: 'K',
    value: ids.length,
    severity: 'warn',
    members: ids.map((agent_id) => ({ agent_id, value: 1, detail: '' })),
  })

  it('names two machines and counts the rest, each machine once', () => {
    expect(kpiMembers(kpi([]))).toBe('')
    expect(kpiMembers(kpi(['a', 'b']))).toBe('a · b')
    expect(kpiMembers(kpi(['a', 'a', 'b', 'c', 'd']))).toBe('a · b +2')
  })
})

describe('shortAge', () => {
  it('reads minutes, hours and days', () => {
    expect(shortAge(null)).toBe('')
    expect(shortAge(30)).toBe('1 min')
    expect(shortAge(5 * 3600)).toBe('5 h')
    expect(shortAge(3 * 86_400)).toBe('3 d')
  })
})

describe('routes and labels', () => {
  it('strips the hash the API puts on a route', () => {
    expect(toRoute('#/fleet/oma-pc?section=disk')).toBe('/fleet/oma-pc?section=disk')
    expect(toRoute('/inbox')).toBe('/inbox')
  })

  it('labels the day from the response’s own timestamp', () => {
    expect(todayLabel('not a date')).toBe('Today')
    expect(todayLabel('2026-12-07T14:02:00')).toBe('Monday 7 December · read 14:02')
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadSnapshot } from '../../../test/contractFixtures'
import type { PowerSection } from '../types'
import {
  SLEEP_FLOOR_S,
  TIMER_KEYS,
  TIMER_MAX_S,
  durationLabel,
  idleTimeline,
  powerSetArgs,
  timerAllowed,
  timerChoices,
  type TimerKey,
} from './power'

interface VectorCase {
  name: string
  args: Record<string, unknown>
  verdict: 'ok' | 'blocked' | 'bad_args'
}

const vectors = JSON.parse(
  readFileSync(join(process.cwd(), '..', 'docs', 'fixtures', 'vectors', 'power_set_args.json'), 'utf8'),
) as { timer_max_s: number; sleep_floor_s: number; cases: VectorCase[] }

/** A vector the dashboard could produce: only integer timers under known keys. */
function timerOnly(c: VectorCase): [TimerKey, number][] | null {
  const out: [TimerKey, number][] = []
  for (const [side, value] of Object.entries(c.args)) {
    if (side !== 'ac' && side !== 'dc') return null
    if (typeof value !== 'object' || value === null) return null
    const entries = Object.entries(value)
    if (entries.length === 0) return null
    for (const [key, seconds] of entries) {
      if (!(TIMER_KEYS as readonly string[]).includes(key) || typeof seconds !== 'number') return null
      out.push([key as TimerKey, seconds])
    }
  }
  return out.length > 0 ? out : null
}

describe('power guard parity with the agent', () => {
  it('uses the vectors’ floor and ceiling', () => {
    expect(SLEEP_FLOOR_S).toBe(vectors.sleep_floor_s)
    expect(TIMER_MAX_S).toBe(vectors.timer_max_s)
  })

  it('agrees with every timer vector', () => {
    let checked = 0
    for (const c of vectors.cases) {
      const timers = timerOnly(c)
      if (!timers) continue
      checked++
      const allowed = timers.every(([key, s]) => timerAllowed(key, s))
      expect(allowed, c.name).toBe(c.verdict === 'ok')
    }
    expect(checked).toBeGreaterThanOrEqual(8)
  })

  it('never offers a value the agent refuses', () => {
    for (const key of TIMER_KEYS) {
      for (const s of timerChoices(key)) expect(timerAllowed(key, s), `${key}=${s}`).toBe(true)
    }
    expect(timerChoices('sleep_s').filter((s) => s > 0 && s < SLEEP_FLOOR_S)).toEqual([])
  })

  it('keeps the host’s current value visible even off the stock list', () => {
    expect(timerChoices('sleep_s', 240)).toContain(240)
    expect(timerChoices('display_off_s', 420)).toContain(420)
    expect(timerChoices('sleep_s')[0]).toBe(0)
  })
})

describe('idle timeline', () => {
  it('places hibernation after sleep, counted from entering sleep', () => {
    const steps = idleTimeline({ display_off_s: 600, sleep_s: 1800, hibernate_after_sleep_s: 3600 }, true)
    expect(steps.map((s) => [s.key, s.at])).toEqual([
      ['display', 600],
      ['sleep', 1800],
      ['hibernate', 5400],
    ])
  })

  it('drops hibernation when the host never sleeps or the timer does not apply', () => {
    expect(idleTimeline({ display_off_s: 0, sleep_s: 0, hibernate_after_sleep_s: 3600 }, true)).toEqual([])
    const ms = idleTimeline({ display_off_s: 300, sleep_s: 900, hibernate_after_sleep_s: 3600 }, false)
    expect(ms.map((s) => s.key)).toEqual(['display', 'sleep'])
  })
})

describe('power_set arguments', () => {
  const power = loadSnapshot('telemetry_snapshot.json').power as PowerSection

  it('sends only what changed', () => {
    expect(powerSetArgs(power, {})).toBeNull()
    expect(powerSetArgs(power, { ac: { sleep_s: power.ac!.sleep_s } })).toBeNull()
    expect(powerSetArgs(power, { ac: { sleep_s: 3600, display_off_s: power.ac!.display_off_s } })).toEqual({
      ac: { sleep_s: 3600 },
    })
    expect(powerSetArgs(power, { scheme: power.schemes![1].guid })).toEqual({ scheme: power.schemes![1].guid })
  })

  it('ignores battery edits on a host without a battery', () => {
    expect(power.dc).toBeUndefined()
    expect(powerSetArgs(power, { dc: { sleep_s: 900 } })).toBeNull()
  })
})

describe('durationLabel', () => {
  it('reads like a settings page', () => {
    expect(durationLabel(0)).toBe('Never')
    expect(durationLabel(600)).toBe('10 min')
    expect(durationLabel(3600)).toBe('1 h')
    expect(durationLabel(5400)).toBe('1 h 30 min')
  })
})

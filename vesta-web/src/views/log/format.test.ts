import { describe, expect, it } from 'vitest'
import { formatLogTimestamp, groupByDay } from './format'

describe('formatLogTimestamp', () => {
  it('always shows the full date, then the time, without a comma', () => {
    const ts = new Date(2026, 8, 20, 19, 56).toISOString()
    expect(formatLogTimestamp(ts, 'de-DE')).toBe('20.09.2026 19:56')
  })

  it('renders a dash for an unparseable timestamp', () => {
    expect(formatLogTimestamp('not-a-date')).toBe('—')
  })
})

describe('groupByDay', () => {
  const now = new Date(2026, 11, 8, 18, 0)
  const at = (d: number, h: number) => new Date(2026, 11, d, h, 30).toISOString()

  it('names today and yesterday and keeps the stream order inside each day', () => {
    const rows = [{ ts: at(8, 17) }, { ts: at(8, 9) }, { ts: at(7, 23) }, { ts: at(5, 12) }]
    const days = groupByDay(rows, now)
    expect(days.map((d) => d.label.startsWith('Today') || d.label.startsWith('Yesterday') ? d.label : 'date')).toEqual([
      'Today',
      'Yesterday',
      'date',
    ])
    expect(days[0].rows).toEqual([rows[0], rows[1]])
  })

  it('gives every group a distinct key even when a label repeats', () => {
    const rows = [{ ts: at(8, 17) }, { ts: 'not a date' }, { ts: at(8, 9) }]
    const keys = groupByDay(rows, now).map((d) => d.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

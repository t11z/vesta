import { describe, expect, it } from 'vitest'
import type { HostSection } from '../../api/types'
import { AREAS, areaOf, areaVerdict, hostAreas } from './areas'

function s(name: string, over: Partial<HostSection> = {}): HostSection {
  return { name, status: 'ok', attention: false, ...over }
}

describe('areas', () => {
  it('puts every section in at most one area', () => {
    const all = AREAS.flatMap((a) => a.sections)
    expect(new Set(all).size).toBe(all.length)
  })

  it('files a section no area names under Other, so a new collector is never hidden', () => {
    expect(areaOf('disk').key).toBe('storage')
    expect(areaOf('web_activity').key).toBe('family')
    expect(areaOf('brand_new_collector').key).toBe('other')
    expect(hostAreas([s('brand_new_collector')]).map((a) => a.key)).toEqual(['other'])
  })

  it('lists flagged areas first, critical before warning, then the rest in catalog order', () => {
    const areas = hostAreas([
      s('uptime'),
      s('memory', { status: 'warn', attention: true }),
      s('network'),
      s('firewall', { status: 'crit', attention: true }),
      s('disk'),
    ])
    expect(areas.map((a) => a.key)).toEqual(['security', 'performance', 'storage', 'stability', 'network'])
  })

  it('leaves out areas the host reports nothing in', () => {
    expect(hostAreas([s('disk')]).map((a) => a.key)).toEqual(['storage'])
  })

  it('orders an area findings, then standing facts, then the catalog order', () => {
    const [storage] = hostAreas([
      s('fans'),
      s('gpu'),
      s('disk_smart', { status: 'posture', tier: 'posture' }),
      s('disk', { status: 'warn', attention: true }),
    ])
    expect(storage.reported.map((x) => x.name)).toEqual(['disk', 'disk_smart', 'gpu', 'fans'])
  })

  it('states the area in one sentence', () => {
    const [area] = hostAreas([
      s('defender', { status: 'crit', attention: true }),
      s('firewall', { status: 'warn', attention: true }),
      s('encryption', { status: 'posture', tier: 'posture' }),
    ])
    expect(areaVerdict(area)).toBe('1 critical finding and 1 warning open. 1 standing fact.')
    expect(areaVerdict(hostAreas([s('uptime')])[0])).toBe('Nothing open.')
  })
})

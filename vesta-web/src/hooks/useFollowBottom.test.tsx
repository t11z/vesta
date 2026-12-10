import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFollowBottom } from './useFollowBottom'

let report: ((visible: boolean) => void) | null = null

class FakeObserver {
  constructor(cb: IntersectionObserverCallback) {
    report = (visible) => cb([{ isIntersecting: visible } as IntersectionObserverEntry], this as never)
  }
  observe() {}
  disconnect() {}
}

function Probe({ growth }: { growth: number }) {
  const { endRef } = useFollowBottom(growth)
  return <div ref={endRef} />
}

const scrolled = vi.fn()

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  Element.prototype.scrollIntoView = scrolled
  scrolled.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

describe('useFollowBottom', () => {
  it('follows growth while the end is in view, and stops once the reader scrolls away', () => {
    const view = render(<Probe growth={0} />)
    act(() => report!(true))
    view.rerender(<Probe growth={1} />)
    expect(scrolled).toHaveBeenCalledTimes(1)

    act(() => report!(false))
    view.rerender(<Probe growth={2} />)
    expect(scrolled).toHaveBeenCalledTimes(1)
  })

  it('does not jump to the end when the page opens', () => {
    render(<Probe growth={0} />)
    expect(scrolled).not.toHaveBeenCalled()
  })
})

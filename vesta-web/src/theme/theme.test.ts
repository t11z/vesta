import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveInitialTheme, switchThemeVisibly } from './theme'

describe('resolveInitialTheme', () => {
  it('defaults to dark when nothing is stored', () => {
    expect(resolveInitialTheme(null)).toBe('dark')
  })

  it('honours an explicit stored "dark"', () => {
    expect(resolveInitialTheme('dark')).toBe('dark')
  })

  it('honours an explicit stored "light" — never silently flips a returning light-mode operator', () => {
    expect(resolveInitialTheme('light')).toBe('light')
  })

  it('falls back to dark for an unrecognised stored value', () => {
    expect(resolveInitialTheme('sepia')).toBe('dark')
  })
})

describe('switchThemeVisibly', () => {
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition
  })

  it('applies the change inside a view transition when the browser has one', () => {
    const start = vi.fn((cb: () => void) => cb())
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    const apply = vi.fn()

    switchThemeVisibly(apply)

    expect(start).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('applies the change directly where the browser has none', () => {
    const apply = vi.fn()

    switchThemeVisibly(apply)

    expect(apply).toHaveBeenCalledTimes(1)
  })
})

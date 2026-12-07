import { describe, expect, it } from 'vitest'
import { resolveInitialTheme } from './theme'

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

import { safeGetItem, safeSetItem } from './storage'

export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'vesta-theme'
/** The key before the rename (ADR-0077): read when the current one is unset. */
export const LEGACY_THEME_STORAGE_KEY = 'kenny-theme'

/**
 * Pure migration logic, kept separate from the provider so it is trivially
 * testable without a DOM.
 *
 * Dark is the default. An explicit stored value is honoured either way; only
 * the absence of a value (or one this build does not know) resolves to dark.
 */
export function resolveInitialTheme(stored: string | null): Theme {
  if (stored === 'dark') return 'dark'
  if (stored === 'light') return 'light'
  return 'dark'
}

export function readStoredTheme(): Theme {
  return resolveInitialTheme(safeGetItem(THEME_STORAGE_KEY) ?? safeGetItem(LEGACY_THEME_STORAGE_KEY))
}

export function persistTheme(theme: Theme): void {
  safeSetItem(THEME_STORAGE_KEY, theme)
}

export function applyThemeToDocument(theme: Theme): void {
  document.documentElement.setAttribute('data-theme', theme)
}

const THEME_FADE_CLASS = 'kc-theme-fade'
const THEME_FADE_MS = 360
let themeFadeTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Cross-fade the next theme repaint instead of snapping to it.
 *
 * Only for a switch the operator makes: adopting the account's stored theme on
 * load must not animate. The class carries the transitions (global.css,
 * `.kc-theme-fade`) and is dropped again once they have run, so it never slows
 * ordinary hover feedback. Reduced motion is honoured in the stylesheet.
 */
export function fadeThemeChange(): void {
  const root = document.documentElement
  root.classList.add(THEME_FADE_CLASS)
  clearTimeout(themeFadeTimer)
  themeFadeTimer = setTimeout(() => root.classList.remove(THEME_FADE_CLASS), THEME_FADE_MS)
}

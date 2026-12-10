import { safeGetItem, safeSetItem } from './storage'

export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'vesta-theme'
/** The key before the rename: read when the current one is unset. */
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

/**
 * Run `apply` (which repaints the document in the next theme) as one
 * cross-faded step, for a switch the operator makes.
 *
 * The View Transitions API snapshots the page before and after `apply` and
 * fades between the two images, so the repaint is a single, complete style
 * change: no per-element transitions that a browser can leave half-applied
 * until the next layout (a route change) forces a repaint. `apply` must update
 * the DOM synchronously, which is why the provider flushes React inside it.
 *
 * Where the API is missing, or under reduced motion, `apply` simply runs.
 * Adopting the account's stored theme on load does not come through here.
 */
export function switchThemeVisibly(apply: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  const still =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (still || typeof doc.startViewTransition !== 'function') {
    apply()
    return
  }
  doc.startViewTransition(apply)
}

import type { Severity } from '../api/types'

/**
 * `Severity` → the Deep Field colour of its mark. There are two state colours:
 * a warning is the neutral ink, told apart from a critical finding by its word.
 */
export function severityColor(severity: Severity): string {
  switch (severity) {
    case 'ok':
      return 'var(--ok)'
    case 'crit':
      return 'var(--alert)'
    case 'warn':
      return 'var(--ink-soft)'
    case 'posture':
    case 'unknown':
      return 'var(--muted)'
  }
}

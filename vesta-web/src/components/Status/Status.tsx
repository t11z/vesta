import type { ReactNode } from 'react'
import type { Severity } from '../../api/types'

/** Deep Field knows two states and two neutrals; a state is always a mark plus a word. */
export type StatusTone = 'ok' | 'alert' | 'neutral' | 'accent'

/**
 * `Severity` → the mark that carries it. There is no warning colour in the
 * system: a warning is the neutral ring, told apart from a critical finding
 * by its word and by the alert colour it does not have.
 */
export function severityTone(severity: Severity): StatusTone {
  switch (severity) {
    case 'ok':
      return 'ok'
    case 'crit':
      return 'alert'
    case 'warn':
    case 'posture':
    case 'unknown':
      return 'neutral'
  }
}

export function severityWord(severity: Severity): string {
  switch (severity) {
    case 'ok':
      return 'Healthy'
    case 'posture':
      return 'Posture'
    case 'warn':
      return 'Warning'
    case 'crit':
      return 'Critical'
    case 'unknown':
      return 'No data'
  }
}

export interface StatusProps {
  tone: StatusTone
  children: ReactNode
  className?: string
}

export default function Status({ tone, children, className }: StatusProps) {
  return (
    <span className={`ts-status ts-status--${tone}${className ? ` ${className}` : ''}`}>
      <i className="ts-status__dot" aria-hidden="true" />
      {children}
    </span>
  )
}

/** The status of one machine or section, in the server's own classification. */
export function SeverityStatus({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <Status tone={severityTone(severity)} className={className}>
      {severityWord(severity)}
    </Status>
  )
}

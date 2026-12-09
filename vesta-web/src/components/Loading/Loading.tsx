import type { ReactNode } from 'react'
import styles from './Loading.module.css'

export interface SpinnerProps {
  /** Pixel size; Deep Field's default is 16. */
  size?: number
  /** Accessible name. Omit with `decorative` when a visible sentence beside it says what is loading. */
  label?: string
  decorative?: boolean
  className?: string
}

/**
 * Deep Field's Spinner: a dot orbiting a ring (`ts-spinner`). It stands still
 * under `prefers-reduced-motion` (bundle.css). For waits of a few seconds; a
 * known fraction is a progress bar instead.
 */
export function Spinner({ size = 16, label = 'Loading', decorative = false, className }: SpinnerProps) {
  return (
    <span
      className={`ts-spinner${className ? ` ${className}` : ''}`}
      role={decorative ? undefined : 'status'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
    >
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity=".3" />
        <circle cx="8" cy="1.5" r="1.5" fill="currentColor" />
      </svg>
    </span>
  )
}

export interface LoadingProps {
  /** The visible sentence, e.g. "Loading the fleet…". */
  children?: ReactNode
  /** Spacing/type from the caller's own stylesheet; the spinner and the gap come from here. */
  className?: string
}

/** A loading line: the Deep Field spinner beside a plain sentence. */
export default function Loading({ children = 'Loading…', className }: LoadingProps) {
  return (
    <div role="status" className={`${styles.root}${className ? ` ${className}` : ''}`}>
      <Spinner decorative />
      <span>{children}</span>
    </div>
  )
}

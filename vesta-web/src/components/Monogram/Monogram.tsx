import { MARK, MARK_SMALL } from './markPaths'

/**
 * The Deep Field mark, inline and single-colour. Fills with `currentColor` —
 * set `color` on a wrapper or pass `color`; the default is the accent.
 *
 * The design system ships two drawings of it: one for 24px and up, and a
 * heavier one that stays legible below that. The size picks the drawing.
 */
export interface MonogramProps {
  /** Edge length in px; the mark is square. */
  size?: number
  color?: string
  className?: string
}

export default function Monogram({ size = 18, color = 'var(--accent)', className }: MonogramProps) {
  const mark = size >= 24 ? MARK : MARK_SMALL
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="currentColor"
      style={{ color, flex: 'none' }}
      className={className}
      aria-hidden="true"
    >
      <path d={mark.outline} fill="none" stroke="currentColor" strokeWidth={mark.outlineWidth} strokeLinejoin="round" />
      <path d={mark.body} />
      <circle cx="32" cy="32" r={mark.core} />
    </svg>
  )
}

import { useState } from 'react'
import { initialsOf } from '../format'
import styles from './Avatar.module.css'

/**
 * The image URL for a Gravatar key at `px` CSS pixels. `d=404` makes Gravatar
 * answer "not found" for an address with no picture, so the initials show
 * instead of Gravatar's own placeholder; `s` asks for twice the size for
 * high-density screens.
 */
export function gravatarUrl(hash: string, px: number): string {
  return `https://gravatar.com/avatar/${encodeURIComponent(hash)}?s=${px * 2}&d=404`
}

export interface AvatarProps {
  username: string
  /** The account's Gravatar key (`userstore.py::gravatar_hash`); null without an email. */
  gravatar?: string | null
  /** Edge length in CSS pixels. */
  size?: number
  className?: string
}

/**
 * An account's picture: its Gravatar, over the account's initials. The initials
 * are always rendered underneath, so an address with no Gravatar, an account
 * with no email, or a console with no route to gravatar.com all show the same
 * monogram instead of a broken image.
 */
export default function Avatar({ username, gravatar, size = 28, className }: AvatarProps) {
  const [failed, setFailed] = useState<string | null>(null)
  const showImage = Boolean(gravatar) && failed !== gravatar
  return (
    <span
      className={`ts-avatar ${styles.avatar}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      aria-hidden="true"
    >
      {initialsOf(username)}
      {showImage && gravatar && (
        <img
          key={gravatar}
          className={styles.image}
          src={gravatarUrl(gravatar, size)}
          alt=""
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(gravatar)}
        />
      )}
    </span>
  )
}

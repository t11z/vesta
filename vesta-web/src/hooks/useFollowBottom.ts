import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

/** How far below the viewport, in px, the end may sit and still count as "at the bottom". */
const FOLLOW_SLACK = 80

/**
 * Keeps the end of a growing conversation in view while the reader is at it.
 *
 * Place the returned ref on an empty element after the last thing that grows.
 * Whenever `growth` changes, the page scrolls that element into view — but only
 * if it was in view (within `FOLLOW_SLACK`) before the change: a reader who
 * scrolled up to read something earlier is not pulled back down by every
 * streamed word. `follow()` re-arms it unconditionally, for the moment the
 * reader sends something and so has declared they are at the end.
 *
 * It scrolls whatever ancestor scrolls (`scrollIntoView`), so it works the same
 * whether the page or a pane is the scroll container. Without
 * `IntersectionObserver` (tests, very old engines) it never follows by itself.
 */
export function useFollowBottom(growth: unknown) {
  const endRef = useRef<HTMLDivElement>(null)
  const following = useRef(false)

  useEffect(() => {
    const el = endRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        following.current = entry.isIntersecting
      },
      { rootMargin: `0px 0px ${FOLLOW_SLACK}px 0px` },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // A layout effect, so it reads `following` as it stood before this growth:
  // the observer only reports the end leaving the viewport after layout, by
  // which time this has already brought it back.
  useLayoutEffect(() => {
    if (following.current) endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [growth])

  const follow = useCallback(() => {
    following.current = true
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [])

  return { endRef, follow }
}

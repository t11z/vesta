import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import type { Role } from '../../api/types'
import { activeNavKey, navItemsFor, type NavKey } from '../navItems'
import { Ellipsis, ICON_STROKE_WIDTH } from '../icons'
import styles from './MobileTabBar.module.css'

export interface MobileTabBarProps {
  /** The signed-in role, so the bar reaches exactly the destinations the sidebar does. */
  role: Role | null
  /** Per-destination badge text, keyed by nav key. Shown as a ring at this size. */
  navBadges?: Partial<Record<NavKey, string>>
  /** Opens the About dialog, which the sidebar's version line opens on a wide viewport. */
  onAbout?: () => void
}

/**
 * The fixed bottom bar that replaces the sidebar below 760px. Visibility is
 * driven entirely by the global `.kc-mobilebar` class — see that class's
 * comment in src/styles/global.css.
 *
 * The daily work gets a tab each; the fifth tab, "More", opens a sheet with
 * the remaining destinations (`inMore` in navItems.ts), About and Log out, so
 * everything the sidebar reaches is reachable on a phone too.
 *
 * Rendered once by Shell, as a fixed-position sibling of the sidebar/main —
 * not per-view. Shell owns the role and the badge counts and passes them
 * down, so the two nav surfaces always show the same destinations.
 */
export default function MobileTabBar({ role, navBadges, onAbout }: MobileTabBarProps) {
  const location = useLocation()
  const active = activeNavKey(location.pathname)
  const [moreOpen, setMoreOpen] = useState(false)
  const sheetId = useId()
  const rootRef = useRef<HTMLDivElement>(null)

  const items = navItemsFor(role)
  const tabs = items.filter((item) => !item.inMore)
  const more = items.filter((item) => item.inMore)
  const moreActive = more.some((item) => item.key === active)
  const moreBadge = more.some((item) => navBadges?.[item.key])

  // A navigation closes the sheet; so does Escape or a tap outside it.
  useEffect(() => setMoreOpen(false), [location.pathname])
  useEffect(() => {
    if (!moreOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    function onPointer(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMoreOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [moreOpen])

  return (
    <div ref={rootRef} className={`${styles.root} kc-mobilebar`}>
      {moreOpen && (
        <div id={sheetId} className={`${styles.sheet} kc-reveal`}>
          <nav aria-label="More sections">
            {more.map((item) => (
              <NavLink
                key={item.key}
                to={item.href}
                className={styles.sheetItem}
                aria-current={active === item.key ? 'page' : undefined}
              >
                <i className="ts-sidenav__dot" aria-hidden="true" />
                {item.label}
                {navBadges?.[item.key] && <span className="ts-sidenav__badge">{navBadges[item.key]}</span>}
              </NavLink>
            ))}
          </nav>
          <div className={styles.sheetFoot}>
            {onAbout && (
              <button
                type="button"
                className="ts-btn ts-btn--ghost"
                onClick={() => {
                  setMoreOpen(false)
                  onAbout()
                }}
              >
                About vesta
              </button>
            )}
            {/* A full browser navigation to the server's /logout route, as in the sidebar. */}
            <a href="/logout" className="ts-btn">
              Log out
            </a>
          </div>
        </div>
      )}
      <nav
        className={styles.bar}
        style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, 1fr)` }}
        aria-label="Sections (compact)"
      >
        {tabs.map((item) => {
          const isActive = active === item.key
          const Icon = item.icon
          const badge = navBadges?.[item.key]
          return (
            <NavLink
              key={item.key}
              to={item.href}
              className={styles.tab}
              data-active={isActive}
              aria-current={isActive ? 'page' : undefined}
            >
              {Icon && <Icon width={20} height={20} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />}
              <span className={styles.label}>{item.label}</span>
              {badge && (
                <>
                  <span className={styles.badgeDot} aria-hidden="true" />
                  <span className="ts-sr"> · {badge} need you</span>
                </>
              )}
            </NavLink>
          )
        })}
        <button
          type="button"
          className={styles.tab}
          data-active={moreActive}
          data-open={moreOpen}
          aria-expanded={moreOpen}
          aria-controls={moreOpen ? sheetId : undefined}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <Ellipsis width={20} height={20} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          <span className={styles.label}>More</span>
          {moreBadge && <span className={styles.badgeDot} aria-hidden="true" />}
        </button>
      </nav>
    </div>
  )
}

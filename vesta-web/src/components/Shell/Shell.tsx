import { Fragment, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { api } from '../../api/client'
import { useAiFeature } from '../../api/aiStatus'
import type { FleetResponse, Me, TicketSummary } from '../../api/types'
import { useTheme } from '../../theme/ThemeProvider'
import Avatar from '../Avatar/Avatar'
import Monogram from '../Monogram/Monogram'
import MobileTabBar from '../MobileTabBar/MobileTabBar'
import { NAV_GROUPS, activeNavKey, navItemsFor, type NavKey } from '../navItems'
import { X, ICON_STROKE_WIDTH } from '../icons'
import { roleLabel } from '../format'
import { deriveCrumbs } from './crumb'
import AskVestaDrawer from '../AskVestaDrawer/AskVestaDrawer'
import { ticketFromHash } from '../../chat/scope'
import AboutModal from '../AboutModal/AboutModal'
import { useOpenRecommendations } from '../../views/stewards/queries'
import FetchBar from '../FetchBar/FetchBar'
import { useAbout } from '../AboutModal/api'
import styles from './Shell.module.css'

/** How long the drawer's exit plays; matches --dur-med (`.kc-chat-out`). */
const DRAWER_EXIT_MS = 200

/**
 * Keep an overlay mounted through its exit: `mounted` stays true for one
 * exit after `open` turns false, while `closing` is set. Under reduced
 * motion there is no exit to wait for.
 */
function useExit(open: boolean, ms = DRAWER_EXIT_MS): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setMounted(false)
      return
    }
    setClosing(true)
    const t = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, ms)
    return () => window.clearTimeout(t)
  }, [open, mounted, ms])
  return { mounted, closing }
}

/**
 * The app shell, on Deep Field's `ts-shell`: a sidebar (desktop) /
 * MobileTabBar (below 760px, rendered as a sibling here), the topbar, and the
 * content area rendered through `<Outlet/>`. Used as the element of the
 * wrapping layout Route (src/router/routes.tsx) — every view renders inside it.
 *
 * The sidebar groups its destinations into the daily work (Operate) and the
 * settings behind it (Manage); an item is marked with a dot, never an icon.
 * The topbar carries the breadcrumb trail, the online count, the theme switch
 * and Ask vesta.
 *
 * Self-sufficient for its own chrome data, the same way the old dashboard's
 * header re-derived these on every render rather than a view passing them
 * down: `/api/me` (user block and which destinations the role may reach),
 * `/api/fleet` (online count), `/api/about` (the version segment of the
 * sidebar's fleet line) and `/api/tickets/summary` (the Inbox badge).
 * `/api/about` is a process constant and is cached accordingly — see
 * `AboutModal/api.ts`, which the About dialog shares the entry with.
 *
 * The Inbox badge mirrors the queue's NEEDS YOU count. It rides
 * `/api/tickets/summary` rather than `/api/inbox` because that endpoint
 * exists precisely to be the cheap count (`TicketSummary` in api/types.ts)
 * — a badge must never pull a full list response. It floors at `user` and
 * narrows to the caller's own tickets, so every role gets its own number.
 * The badge is informational: the nav item still opens the Inbox unfiltered.
 */
export default function Shell() {
  const location = useLocation()
  const { theme, toggleTheme, adoptTheme } = useTheme()
  const [chatOpen, setChatOpen] = useState(false)
  const chat = useExit(chatOpen)
  const [aboutOpen, setAboutOpen] = useState(false)

  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me') })
  const fleet = useQuery({ queryKey: ['fleet'], queryFn: () => api.get<FleetResponse>('/api/fleet') })
  const about = useAbout()
  const summary = useQuery({
    queryKey: ['tickets', 'summary'],
    queryFn: () => api.get<TicketSummary>('/api/tickets/summary'),
  })

  const fleetTotal = fleet.data?.agents.length ?? null
  const online = fleet.data ? fleet.data.agents.filter((a) => a.online).length : null

  const role = me.data?.role ?? null
  // Ask vesta needs an operator (the chat routes floor there) and the feature
  // switched on with a key set; otherwise neither button nor ⌘K.
  // On a ticket the drawer is that ticket's assistant, never the fleet copilot,
  // so there it follows the ticket assistant's switch instead.
  const askOn = useAiFeature('ask')
  const assistantOn = useAiFeature('ticket_assistant')
  const onTicket = ticketFromHash(`#${location.pathname}`) !== ''
  const canAsk = role !== null && role !== 'user' && (onTicket ? assistantOn : askOn)
  const navItems = navItemsFor(role)
  // Nothing needing you is the ordinary state, and an unread "0" would read
  // as a thing to clear — so the badge is absent rather than zero.
  const needsYou = summary.data?.needs_you ?? 0
  // Stewards are an operator's destination; the same rule (no zero) for what waits there.
  const recs = useOpenRecommendations(role !== null && role !== 'user')
  const waiting = recs.data?.length ?? 0
  const navBadges: Partial<Record<NavKey, string>> = {
    ...(needsYou > 0 ? { inbox: needsYou > 99 ? '99+' : String(needsYou) } : {}),
    ...(waiting > 0 ? { stewards: waiting > 99 ? '99+' : String(waiting) } : {}),
  }

  const { crumbs, mobileTitle } = deriveCrumbs(location.pathname)
  const active = activeNavKey(location.pathname)

  /**
   * The account's stored theme wins over this browser's copy on load.
   *
   * The inline boot script in index.html has already painted from localStorage
   * — that is what keeps the first frame from flashing the wrong theme — so this
   * only ever corrects a browser the operator has not set a theme on before.
   * `adoptTheme` deliberately does not write back: this is the server's value
   * arriving, not a choice being made. A shared-token identity reports
   * `theme: null` and keeps the browser copy.
   *
   * Adopted once, on the first arrival of `/api/me`: the cached `me` keeps the
   * value it was fetched with, so comparing it on every render would revert
   * each toggle the operator makes afterwards.
   */
  const accountTheme = me.data?.theme ?? null
  const adoptedAccountTheme = useRef(false)
  useEffect(() => {
    if (!me.data || adoptedAccountTheme.current) return
    adoptedAccountTheme.current = true
    if (accountTheme && accountTheme !== theme) adoptTheme(accountTheme)
  }, [me.data, accountTheme, theme, adoptTheme])

  useEffect(() => {
    function onKeydown(e: KeyboardEvent) {
      // Not while About is up: the drawer would open behind the dialog.
      if ((e.metaKey || e.ctrlKey) && e.key === 'k' && !aboutOpen && canAsk) {
        e.preventDefault()
        setChatOpen((v) => !v)
      }
      if (e.key === 'Escape') setChatOpen(false)
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [aboutOpen, canAsk])

  /**
   * "Fix via Ask vesta" on a host's area page starts a real chat turn through
   * the chat store, but the drawer's visible state lives here. Without this the
   * turn would run unseen until the operator happened to open the drawer — the
   * one case where vesta appears to have done nothing while actually working.
   */
  useEffect(() => {
    function onOpenRequest() {
      setChatOpen(true)
    }
    window.addEventListener('vesta:ask-vesta-open', onOpenRequest)
    return () => window.removeEventListener('vesta:ask-vesta-open', onOpenRequest)
  }, [])

  const allOnline = online !== null && fleetTotal !== null && online > 0 && online === fleetTotal

  return (
    <div className={`ts-shell ${styles.root}`}>
      <aside className={`ts-shell__side ${styles.side} kc-sidebar`}>
        <Link to="/today" className={`ts-brand ${styles.brand}`}>
          <Monogram size={18} />
          vesta
        </Link>
        {/* The tab bar below renders the same destinations for narrow viewports and
            is only hidden by CSS, so both navs carry a name — two unlabelled
            navigation landmarks with identical contents are indistinguishable to a
            screen reader. */}
        <nav className="ts-sidenav" aria-label="Sections">
          {NAV_GROUPS.map((group) => {
            const items = navItems.filter((item) => item.group === group.key)
            if (items.length === 0) return null
            return (
              <Fragment key={group.key}>
                <div className="ts-sidenav__label ts-label">{group.label}</div>
                {items.map((item) => (
                  <NavLink
                    key={item.key}
                    to={item.href}
                    className="ts-sidenav__item"
                    aria-current={active === item.key ? 'page' : undefined}
                  >
                    <i className="ts-sidenav__dot" aria-hidden="true" />
                    {item.label}
                    {navBadges[item.key] && <span className="ts-sidenav__badge">{navBadges[item.key]}</span>}
                  </NavLink>
                ))}
              </Fragment>
            )
          })}
        </nav>
        <div className="ts-shell__sidefoot">
          <div className={styles.userRow}>
            <Link to="/profile" className={styles.userLink}>
              {me.data ? (
                <Avatar username={me.data.username} gravatar={me.data.gravatar} />
              ) : (
                <span className="ts-avatar" aria-hidden="true">
                  ··
                </span>
              )}
              <span className={styles.userText}>
                <b className={styles.username}>{me.data?.username ?? '—'}</b>
                <span className="ts-label">{me.data ? roleLabel(me.data.role) : ''}</span>
              </span>
            </Link>
            {/* Plain link, not a fetch call — a full browser navigation to the
                server's /logout route. */}
            <a href="/logout" className={`ts-link ts-link--quiet ${styles.logout}`}>
              Log out
            </a>
          </div>
          {/* "v2.9.0 · 6 agents · all reporting". It is also the only way into
              the About dialog. The version segment is omitted entirely until
              /api/about resolves, so a slow or failed read degrades to the fleet
              half rather than rendering "vundefined".

              The visible text describes fleet state, not the action, so the
              button carries an accessible name of its own. */}
          <button
            type="button"
            className={styles.versionLine}
            onClick={() => setAboutOpen(true)}
            aria-haspopup="dialog"
            title="About vesta"
            aria-label={about.data ? `About vesta — server version ${about.data.server_version}` : 'About vesta'}
          >
            {about.data ? `v${about.data.server_version} · ` : ''}
            {fleetTotal !== null && online !== null
              ? `${fleetTotal} agent${fleetTotal === 1 ? '' : 's'} · ${
                  online === fleetTotal ? 'all reporting' : `${fleetTotal - online} offline`
                }`
              : '— agents'}
          </button>
        </div>
      </aside>

      <main className={`ts-shell__main ${styles.main}`}>
        <header className={`ts-topbar ${styles.topbar} kc-header`}>
          <Monogram size={20} className="kc-mobilebar" />
          <div className={`${styles.mobileTitle} kc-mobilebar`}>{mobileTitle}</div>
          <nav aria-label="Breadcrumb" className="kc-crumb">
            <ol className="ts-crumbs">
              {crumbs.map((c, i) =>
                c.to ? (
                  <li key={i}>
                    <Link to={c.to}>{c.label}</Link>
                  </li>
                ) : (
                  <li key={i} aria-current="page">
                    {c.label}
                  </li>
                ),
              )}
            </ol>
          </nav>
          <div className="ts-topbar__end">
            <span className={`ts-status ${allOnline ? 'ts-status--ok' : 'ts-status--neutral'} kc-online`}>
              <i className="ts-status__dot" aria-hidden="true" />
              {online !== null && fleetTotal !== null ? `${online} of ${fleetTotal} online` : '— online'}
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light' : 'Switch to dark'}
              className="ts-btn ts-btn--ghost"
            >
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            {canAsk && (
              <button type="button" onClick={() => setChatOpen((v) => !v)} className="ts-btn">
                <span>
                  Ask<span className="kc-askword"> vesta</span>
                </span>
                <kbd className="ts-kbd kc-hoverhint">⌘K</kbd>
              </button>
            )}
          </div>
          <FetchBar />
        </header>

        <Outlet />
      </main>

      <MobileTabBar role={role} navBadges={navBadges} onAbout={() => setAboutOpen(true)} />

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />

      {chat.mounted && canAsk && (
        <>
          <div
            className={`${styles.backdrop} ${chat.closing ? 'kc-backdrop-out' : 'kc-backdrop'}`}
            onClick={chat.closing ? undefined : () => setChatOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ask-vesta-title"
            className={`${styles.chatPanel} ${chat.closing ? 'kc-chat-out' : 'kc-chat'}`}
          >
            <div className={styles.chatHeader}>
              <h2 id="ask-vesta-title" className={styles.chatTitle}>
                Ask vesta
              </h2>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                className="ts-iconbtn ts-btn--ghost"
                aria-label="Close Ask vesta"
              >
                <X width={16} height={16} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              </button>
            </div>
            <div className={styles.chatBody}>
              <AskVestaDrawer />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

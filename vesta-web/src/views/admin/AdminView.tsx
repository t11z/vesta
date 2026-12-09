import { useMemo } from 'react'
import { Navigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState/EmptyState'
import Page from '../../components/Page/Page'
import Panel from '../../components/Panel/Panel'
import type { ProfileMe } from '../profile/types'
import type { RawSettingsResponse } from './types'
import { mapSettingsGroups } from './settingsMap'
import AdminNav, { type AdminNavItem } from './AdminNav'
import GenericSettingsSection from './sections/GenericSettingsSection'
import AlertsSection from './sections/AlertsSection'
import AiSection from './sections/AiSection'
import StewardsSection from './sections/StewardsSection'
import BackupSection from './sections/BackupSection'
import UpdatesSection from './sections/UpdatesSection'
import DiscordSection from './sections/DiscordSection'
import UsersSection from './sections/UsersSection'
import styles from './AdminView.module.css'
import Loading from '../../components/Loading/Loading'

/** Sections with no settings group of their own behind them. */
const SYNTHETIC_LABELS: Record<string, string> = {
  updates: 'Updates',
  stewards: 'Stewards',
  users: 'Users',
}

/**
 * Sections that left Admin for Rules (`views/rules/RulesView.tsx`), mapped to
 * the tab that holds them now, so an old Admin link or `#/settings/…` bookmark
 * still opens the rules it used to. The shell policy keeps its settings group
 * in the server catalog; Admin just no longer draws it.
 */
const MOVED_TO_RULES: Record<string, string> = {
  'alarm-rules': '/rules/auto-tickets',
  'ticket-rules': '/rules/auto-tickets',
  'auto-ticket-rules': '/rules/auto-tickets',
  'shell-policy': '/rules/shell',
}

/**
 * Section slugs that moved, mapped to where they live now. `#/settings/:section`
 * redirects into `#/admin/:section` keeping the slug (`router/routes.tsx`), so an
 * old bookmark arrives here verbatim; resolving the alias here covers the
 * redirect and a hand-typed URL in one place. A slug whose section no longer
 * exists at all (the read-only environment groups) falls through to the first
 * section, like any other unknown one.
 */
const SLUG_ALIASES: Record<string, string> = {
  'alerting-digest': 'alerts-notifications',
  'chat-ai': 'ai',
  'discord-tickets': 'discord',
  logging: 'system',
  'telemetry-limits': 'system',
}

/**
 * `#/admin/:section` — 220px section nav + a row list.
 *
 * **Everything here can be changed here.** `GET /api/settings` lists only
 * settings the dashboard can write (env-only ones are the server environment's
 * business and never appear), and the synthetic sections are all actions and
 * rules. What a section shows besides its settings is the state those settings
 * or actions act on — the Discord connection, the backup list, the rollout.
 *
 * What the nav holds depends on the role, because `GET /api/settings` is
 * superuser-only (`webui/__init__.py`). A superuser gets every catalog group
 * (`groups[].slug`, in the server's order) except the shell policy, which lives
 * in Rules, plus **Stewards** and **Users**.
 *
 * An operator gets **Updates** and **Stewards** — the sections whose own
 * routes floor at `operator` (`/api/updates`, `/api/stewards`).
 * They render without `/api/settings` ever being requested: asking for it would
 * 403 and take the whole page down with it. **Stewards** is the one
 * section a superuser and an operator see differently: the write controls (mode,
 * parameters, authorizations) are drawn only for a superuser.
 */
export default function AdminView() {
  const { section: rawSection } = useParams<{ section?: string }>()
  const section = rawSection ? (SLUG_ALIASES[rawSection] ?? rawSection) : rawSection

  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<ProfileMe>('/api/me') })
  const isSuperuser = me.data?.role === 'superuser'
  const isOperator = me.data ? me.data.role !== 'user' : false

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<RawSettingsResponse>('/api/settings'),
    enabled: isSuperuser,
  })

  const groups = useMemo(() => (settings.data ? mapSettingsGroups(settings.data) : []), [settings.data])

  const navItems: AdminNavItem[] = useMemo(() => {
    if (!isOperator) return []
    const stewards = { key: 'stewards', label: SYNTHETIC_LABELS.stewards }
    if (!isSuperuser) {
      return [{ key: 'updates', label: SYNTHETIC_LABELS.updates }, stewards]
    }
    const items: AdminNavItem[] = []
    for (const g of groups) {
      if (g.key in MOVED_TO_RULES) continue
      items.push({ key: g.key, label: g.label })
      // Right after the AI group, which holds the global switch for every steward.
      if (g.key === 'ai') items.push(stewards)
    }
    if (!items.includes(stewards)) items.push(stewards)
    items.push({ key: 'users', label: SYNTHETIC_LABELS.users })
    return items
  }, [groups, isOperator, isSuperuser])

  if (rawSection && rawSection in MOVED_TO_RULES) {
    return <Navigate to={MOVED_TO_RULES[rawSection]} replace />
  }

  if (me.isLoading || (isSuperuser && settings.isLoading)) {
    return (
      <Page className={styles.root}>
        <h1 className="ts-sr">Admin</h1>
        <Loading className={styles.loading}>Loading…</Loading>
      </Page>
    )
  }

  // An unreadable identity is not the same as an insufficient one: falling
  // through to the message below would tell an operator their role is too low
  // when the truth is we never learned what it is.
  if (me.isError || !me.data) {
    return (
      <Page className={styles.root}>
        <h1 className="ts-sr">Admin</h1>
        <EmptyState title="Could not read your account" message="Something went wrong. Reload to try again." />
      </Page>
    )
  }

  // A scoped `user` has no section here at all: every admin route floors at
  // `operator`. The nav item is hidden for them, so this is the hand-typed-URL
  // path — say so, rather than drawing a nav of sections that all 403.
  if (!isOperator) {
    return (
      <Page className={styles.root}>
        <h1 className="ts-sr">Admin</h1>
        <EmptyState
          title="Admin is for operators"
          message="Your account works its own tickets and the PCs assigned to it. Fleet administration needs an operator."
        />
      </Page>
    )
  }

  if (isSuperuser && (settings.isError || !settings.data)) {
    return (
      <Page className={styles.root}>
        <h1 className="ts-sr">Admin</h1>
        <EmptyState title="Could not load the settings catalog" message="Something went wrong. Reload to try again." />
      </Page>
    )
  }

  // Bare #/admin resolves to the first section this role can see — never an
  // invented placeholder slug. An aliased slug is rewritten to its canonical one
  // so the address bar and the nav highlight agree.
  if (!section) {
    const first = navItems[0]?.key ?? 'updates'
    return <Navigate to={`/admin/${first}`} replace />
  }
  if (rawSection && section !== rawSection) {
    return <Navigate to={`/admin/${section}`} replace />
  }

  // A deep link into a section this role cannot see (a `users` link without a
  // superuser session, or any catalog group as an operator) resolves to the first
  // section it can — the section is hidden entirely, not just its nav entry.
  if (!navItems.some((item) => item.key === section)) {
    const first = navItems[0]?.key
    if (first) return <Navigate to={`/admin/${first}`} replace />
  }

  const activeGroup = groups.find((g) => g.key === section)
  const rows = activeGroup?.rows ?? []
  const title = activeGroup?.label ?? SYNTHETIC_LABELS[section] ?? section

  return (
    <Page>
      <h1 className="ts-sr">Admin</h1>
      <div className={`kc-adminwrap ${styles.wrap}`}>
        <AdminNav items={navItems} />
        <Panel title={title} className={styles.section}>
          <div key={section} className="kc-swap">
          {section === 'alerts-notifications' ? (
            <AlertsSection rows={rows} />
          ) : section === 'ai' ? (
            <AiSection rows={rows} />
          ) : section === 'stewards' ? (
            <StewardsSection canManage={isSuperuser} />
          ) : section === 'backup' ? (
            <BackupSection rows={rows} />
          ) : section === 'updates' ? (
            <UpdatesSection rows={rows} />
          ) : section === 'discord' ? (
            <DiscordSection rows={rows} />
          ) : section === 'users' ? (
            <UsersSection />
          ) : activeGroup ? (
            <GenericSettingsSection rows={rows} />
          ) : (
            <EmptyState title="Unknown section" message="This section does not exist. Pick one from the list on the left." />
          )}
          </div>
        </Panel>
      </div>
    </Page>
  )
}

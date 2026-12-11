import type { Role } from '../api/types'
import { SunMedium, Monitor, Inbox, ScrollText, type LucideIcon } from './icons'

export type NavKey = 'today' | 'fleet' | 'inbox' | 'log' | 'stewards' | 'rules' | 'admin' | 'profile'

/** The sidebar's two groups: the daily work, and the settings behind it. */
export type NavGroup = 'operate' | 'manage'

export const NAV_GROUPS: { key: NavGroup; label: string }[] = [
  { key: 'operate', label: 'Operate' },
  { key: 'manage', label: 'Manage' },
]

export interface NavItemDef {
  key: NavKey
  label: string
  group: NavGroup
  /** The glyph on the mobile tab bar; an `inMore` item has none. The sidebar marks an item with a dot instead. */
  icon?: LucideIcon
  href: string
  /** Route prefixes (besides `href` itself) that should also light this item up. */
  activePrefixes: string[]
  /** Lowest role the destination is usable for. Absent means every signed-in role. */
  minRole?: Role
  /** Not a tab of its own on the mobile tab bar: it is listed under the bar's "More" sheet. */
  inMore?: boolean
}

/** Role hierarchy from `security.py`: superuser > operator > user. */
const ROLE_RANK: Record<Role, number> = { user: 0, operator: 1, superuser: 2 }

/**
 * The nav items, shared by Shell and MobileTabBar so the two surfaces can
 * never drift. The tab bar shows the daily work as tabs and lists the `inMore`
 * ones, with About and Log out, under its fifth tab, "More".
 *
 * ADMIN points at bare `#/admin`, which `AdminView` resolves to the first
 * section the signed-in role can actually see. There is deliberately no
 * hardcoded slug here: real section slugs come from the server's settings
 * catalog (`config.py`'s `GROUP_ORDER` -> `group_slug`) and are not
 * enumerable client-side, so any literal written here would be a guess.
 *
 * ADMIN is operator+: every section behind it floors at `operator`
 * server-side, so a `user` following the link would only ever reach a 403.
 * RULES is operator+ for the same reason, and so is STEWARDS: `/api/stewards`
 * floors at `operator`. Stewards sit with the daily work because they are sent
 * from there, not only configured.
 *
 * LOG carries no `minRole` on purpose — `GET /api/log` floors at `user` and
 * narrows the rows to the caller's own hosts (`webui/__init__.py`
 * `api_log`), so a scoped user gets a real, useful view of their machines.
 */
export const NAV_ITEMS: NavItemDef[] = [
  { key: 'today', label: 'Today', group: 'operate', icon: SunMedium, href: '/today', activePrefixes: [] },
  { key: 'fleet', label: 'Fleet', group: 'operate', icon: Monitor, href: '/fleet', activePrefixes: [] },
  { key: 'inbox', label: 'Inbox', group: 'operate', icon: Inbox, href: '/inbox', activePrefixes: [] },
  { key: 'log', label: 'Log', group: 'operate', icon: ScrollText, href: '/log', activePrefixes: ['/activity'] },
  { key: 'stewards', label: 'Stewards', group: 'operate', href: '/stewards', activePrefixes: [], minRole: 'operator', inMore: true },
  { key: 'rules', label: 'Rules', group: 'manage', href: '/rules', activePrefixes: [], minRole: 'operator', inMore: true },
  { key: 'admin', label: 'Admin', group: 'manage', href: '/admin', activePrefixes: ['/settings'], minRole: 'operator', inMore: true },
  { key: 'profile', label: 'Profile', group: 'manage', href: '/profile', activePrefixes: [], inMore: true },
]

/** The nav items a given role may reach. `null` (identity not loaded yet) shows the unprivileged set. */
export function navItemsFor(role: Role | null): NavItemDef[] {
  return NAV_ITEMS.filter((item) => !item.minRole || (role !== null && ROLE_RANK[role] >= ROLE_RANK[item.minRole]))
}

export function activeNavKey(pathname: string): NavKey | null {
  for (const item of NAV_ITEMS) {
    const prefixes = [item.href, ...item.activePrefixes]
    if (prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return item.key
  }
  return null
}

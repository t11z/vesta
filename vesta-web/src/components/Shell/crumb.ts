export interface Crumb {
  label: string
  /** Where the crumb leads. The last crumb is the current page and has none. */
  to?: string
}

export interface CrumbInfo {
  crumbs: Crumb[]
  mobileTitle: string
}

/**
 * The topbar's breadcrumb trail and the mobile title, derived from the current
 * path. A trail names where you are and nothing else: a destination, and under
 * it the one thing opened there (a machine, a ticket).
 */
export function deriveCrumbs(pathname: string): CrumbInfo {
  const segments = pathname.split('/').filter(Boolean)

  if (segments[0] === 'fleet' && segments[1]) {
    return { crumbs: [{ label: 'Fleet', to: '/fleet' }, { label: decodeURIComponent(segments[1]) }], mobileTitle: 'Fleet' }
  }
  if (segments[0] === 'fleet') {
    return { crumbs: [{ label: 'Fleet' }], mobileTitle: 'Fleet' }
  }
  if (segments[0] === 'inbox' && segments[1] === 'ticket' && segments[2]) {
    return { crumbs: [{ label: 'Inbox', to: '/inbox' }, { label: 'Ticket' }], mobileTitle: 'Inbox' }
  }
  if (segments[0] === 'inbox') {
    return { crumbs: [{ label: 'Inbox' }], mobileTitle: 'Inbox' }
  }
  if (segments[0] === 'log') {
    return { crumbs: [{ label: 'Log' }], mobileTitle: 'Log' }
  }
  if (segments[0] === 'stewards' && segments[1]) {
    const label = segments[1] === 'new' ? 'New steward' : decodeURIComponent(segments[1])
    return { crumbs: [{ label: 'Stewards', to: '/stewards' }, { label }], mobileTitle: 'Stewards' }
  }
  if (segments[0] === 'stewards') {
    return { crumbs: [{ label: 'Stewards' }], mobileTitle: 'Stewards' }
  }
  if (segments[0] === 'rules' && segments[1] === 'web-filter' && segments[2]) {
    return {
      crumbs: [{ label: 'Rules', to: '/rules' }, { label: 'Web filter', to: '/rules/web-filter' }, { label: decodeURIComponent(segments[2]) }],
      mobileTitle: 'Rules',
    }
  }
  if (segments[0] === 'rules') {
    return { crumbs: [{ label: 'Rules' }], mobileTitle: 'Rules' }
  }
  if (segments[0] === 'admin') {
    return { crumbs: [{ label: 'Admin' }], mobileTitle: 'Admin' }
  }
  if (segments[0] === 'profile') {
    return { crumbs: [{ label: 'Profile' }], mobileTitle: 'Profile' }
  }
  return { crumbs: [{ label: 'Today' }], mobileTitle: 'Today' }
}

import type { InboxGroup } from '../../api/types'

/** Chip order, matching the prototype's `inboxGroupsDef` and `TicketStore.counts`'s bucket order. */
export const INBOX_GROUPS: ReadonlyArray<{ key: InboxGroup; label: string }> = [
  { key: 'needs_you', label: 'Needs you' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'working', label: 'In progress' },
  { key: 'new', label: 'New' },
  { key: 'done', label: 'Done' },
]

export const DEFAULT_INBOX_GROUP: InboxGroup = 'needs_you'

export function isInboxGroup(value: string | undefined): value is InboxGroup {
  return INBOX_GROUPS.some((g) => g.key === value)
}

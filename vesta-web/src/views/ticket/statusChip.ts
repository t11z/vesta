import type { StatusTone } from '../../components/Status/Status'
import type { Ticket } from './types'

export interface TicketStatus {
  label: string
  tone: StatusTone
}

/**
 * The header status: a mark and a word. `blocked_on` wins over `state` when
 * both are informative: an `in_progress` ticket that is actually sitting on a
 * gate reads as "Awaiting approval", not the less useful "In progress". A
 * ticket waiting on an operator — for a decision or for anything else — takes
 * the alert ring; it is what the Inbox counts under Needs you. The project
 * accent is never a state.
 */
export function ticketStatusChip(ticket: Ticket): TicketStatus {
  if (ticket.blocked_on === 'approval') return { label: 'Awaiting approval', tone: 'alert' }
  if (ticket.blocked_on === 'operator') return { label: 'Needs operator', tone: 'alert' }
  if (ticket.blocked_on === 'user') return { label: 'Waiting on requester', tone: 'neutral' }
  switch (ticket.state) {
    case 'new':
      return { label: 'New', tone: 'neutral' }
    case 'in_progress':
      return { label: 'In progress', tone: 'neutral' }
    case 'resolved':
      return { label: 'Resolved', tone: 'ok' }
    case 'closed':
      return { label: 'Closed', tone: 'neutral' }
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' }
    default:
      return { label: ticket.state.charAt(0).toUpperCase() + ticket.state.slice(1).replace(/_/g, ' '), tone: 'neutral' }
  }
}

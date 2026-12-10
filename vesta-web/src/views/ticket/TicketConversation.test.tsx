import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { streamChatEventsMock } = vi.hoisted(() => ({ streamChatEventsMock: vi.fn() }))
vi.mock('../../api/sse', () => ({
  streamChatEvents: (...args: unknown[]) => streamChatEventsMock(...args),
}))

const { apiPostMock } = vi.hoisted(() => ({ apiPostMock: vi.fn() }))
vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(() => Promise.resolve({})),
    post: (...args: unknown[]) => apiPostMock(...args),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}))

const { chatStore } = await import('../../chat/chatStore')
const { TICKET_TURN_EVENT } = await import('../../chat/ticketTurn')
const { default: TicketConversation } = await import('./TicketConversation')
import type { Ticket, TimelineEntry } from './types'

const TICKET: Ticket = {
  id: 't-42',
  number: 76,
  title: 'disk full',
  state: 'in_progress',
  origin: 'dashboard',
  priority: 'normal',
  category: null,
  requester_user_id: 3,
  agent_id: 'linus-pc',
  role_snapshot: null,
  profile_snapshot: null,
  summary: '',
  resolution: null,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
  closed_at: null,
  blocked_on: '',
  blocked_since: null,
  blocked_ref: '',
  assignee_user_id: null,
  resolved_by: '',
  allowed_transitions: ['resolved', 'cancelled'],
  allowed_blocks: [],
  can_unblock: false,
  assistant_available: true,
  discord_thread: false,
}

const GATE = {
  id: 'ap-1',
  tool: 'powershell_exec',
  args: { command: 'Get-PnpDevice -Class Bluetooth' },
  agentId: 'linus-pc',
  toolClass: 'normal_change',
}

function entry(id: number, actor: string, text: string, body = 'verbatim'): TimelineEntry {
  return { at: '2026-12-10T10:01:00Z', actor, kind: 'message', text, body, source_event_ids: [id], fields: {} }
}

interface ShowOptions {
  ticket?: Partial<Ticket>
  gate?: typeof GATE | null
  entries?: TimelineEntry[]
  entriesUpdatedAt?: number
  isOperator?: boolean
  assistantOn?: boolean
  onMutated?: () => void
}

function bind(ticket: Ticket, gate: typeof GATE | null) {
  chatStore.openForTicket({
    id: ticket.id,
    number: ticket.number,
    agentId: ticket.agent_id ?? '',
    discordThread: !!ticket.discord_thread,
    assistantAvailable: ticket.assistant_available,
    gate,
  })
}

function element(o: ShowOptions) {
  const ticket = { ...TICKET, ...o.ticket }
  return (
    <TicketConversation
      ticket={ticket}
      entries={o.entries ?? []}
      entriesUpdatedAt={o.entriesUpdatedAt ?? 1}
      isOperator={o.isOperator ?? true}
      assistantOn={o.assistantOn ?? true}
      onMutated={o.onMutated ?? (() => undefined)}
    />
  )
}

function show(o: ShowOptions = {}) {
  const ticket = { ...TICKET, ...o.ticket }
  bind(ticket, o.gate ?? null)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(<QueryClientProvider client={client}>{element(o)}</QueryClientProvider>)
  return {
    ...view,
    rerenderWith: (next: ShowOptions) =>
      view.rerender(<QueryClientProvider client={client}>{element({ ...o, ...next })}</QueryClientProvider>),
  }
}

function sendMessage(text: string) {
  fireEvent.change(screen.getByLabelText('Message vesta'), { target: { value: text } })
  fireEvent.click(screen.getByLabelText('Send'))
}

beforeEach(() => {
  chatStore.reset('')
  streamChatEventsMock.mockReset()
  apiPostMock.mockReset()
})

describe('TicketConversation — asking vesta is the default', () => {
  it('opens on the chat composer and posts to the ticket', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'text_delta', text: 'Drive C: is 98% full.' }
      yield { type: 'done' }
    })
    show()

    expect(screen.getByRole('button', { name: 'Ask vesta' })).toHaveAttribute('aria-pressed', 'true')
    sendMessage('what is filling the disk?')

    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [url, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('/api/tickets/t-42/chat/stream')
    expect(body).toEqual({ message: 'what is filling the disk?', mirror_to_discord: false })
    // The live turn streams into the conversation itself.
    await waitFor(() => expect(document.body.textContent).toContain('Drive C: is 98% full.'))
  })

  it('switches the same composer to a note, which is posted onto the ticket', async () => {
    apiPostMock.mockResolvedValue({ ok: true })
    const onMutated = vi.fn()
    show({ onMutated })

    fireEvent.click(screen.getByRole('button', { name: 'Note' }))
    expect(screen.queryByLabelText('Message vesta')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Add a note'), { target: { value: 'watched it overnight' } })
    fireEvent.click(screen.getByText('Post'))

    await waitFor(() =>
      expect(apiPostMock).toHaveBeenCalledWith('/api/tickets/t-42/note', { summary: 'watched it overnight' }),
    )
    await waitFor(() => expect(onMutated).toHaveBeenCalled())
  })

  it('falls back to a note where vesta cannot work the ticket, and says why', () => {
    show({ ticket: { agent_id: null } })

    expect(screen.getByLabelText('Add a note')).toBeInTheDocument()
    const ask = screen.getByRole('button', { name: 'Ask vesta' })
    expect(ask).toBeDisabled()
    expect(ask).toHaveAttribute('title', 'This ticket has no target machine.')
  })

  it('gives a requester the chat and no note — notes are operator+', () => {
    show({ isOperator: false })

    expect(screen.getByLabelText('Message vesta')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Note' })).not.toBeInTheDocument()
  })
})

describe('TicketConversation — the gate is decided inline', () => {
  it('decides on the card in the conversation and streams what it releases back into it', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'tool_result', tool: 'powershell_exec', ok: true, auto_run: false }
      yield { type: 'text_delta', text: 'The adapter is not connected.' }
      yield { type: 'done' }
    })
    show({ gate: GATE })

    // The card carries what is being decided — the arguments, verbatim — and
    // it is not a dialog: nothing pops up over the conversation.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.body.textContent).toContain('Get-PnpDevice -Class Bluetooth')
    // Nothing else can be asked of vesta while it waits on this answer.
    expect(screen.getByLabelText('Message vesta')).toBeDisabled()

    fireEvent.click(screen.getByText('Confirm & run'))

    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [url, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('/api/tickets/t-42/approvals/ap-1/decide/stream')
    expect(body).toEqual({ approve: true })
    await waitFor(() => expect(document.body.textContent).toContain('The adapter is not connected.'))
  })

  it('shows a gate nobody in this conversation raised', () => {
    show({ gate: GATE })
    expect(screen.getByText('Confirm & run')).toBeInTheDocument()
    expect(screen.getByText('Cancel')).toBeInTheDocument()
  })

  it('offers no decision while the assistant is switched off', () => {
    show({ gate: GATE, assistantOn: false })
    expect(screen.queryByText('Confirm & run')).not.toBeInTheDocument()
  })
})

describe('TicketConversation — the durable conversation and the live turn', () => {
  it('renders what was said before, vesta included, after a reload', () => {
    show({
      entries: [
        entry(1, 'operator:1', 'is the disk full again?'),
        entry(2, 'assistant', 'Yes — **98%** on C:.', 'markdown'),
      ],
    })
    expect(document.body.textContent).toContain('is the disk full again?')
    expect(document.body.textContent).toContain('98% on C:.')
  })

  it('tells the page once the stream has closed, and then shows each line once', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'text_delta', text: 'Freed 12 GB.' }
      yield { type: 'done' }
    })
    const announced = vi.fn()
    window.addEventListener(TICKET_TURN_EVENT, announced)
    const view = show()

    sendMessage('clean it up')
    await waitFor(() => expect(announced).toHaveBeenCalledTimes(1))
    window.removeEventListener(TICKET_TURN_EVENT, announced)
    expect(screen.getAllByText('Freed 12 GB.')).toHaveLength(1)

    // The page reads the trail back: the turn is now durable, and the live
    // copy of it goes so nothing reads twice.
    act(() =>
      view.rerenderWith({
        entries: [entry(1, 'operator:1', 'clean it up'), entry(2, 'assistant', 'Freed 12 GB.', 'markdown')],
        entriesUpdatedAt: 2,
      }),
    )
    expect(screen.getAllByText('Freed 12 GB.')).toHaveLength(1)
    expect(screen.getAllByText('clean it up')).toHaveLength(1)
  })
})

describe('TicketConversation — resolving from the conversation', () => {
  it('resolves through the transition route with an optional line on what fixed it', async () => {
    apiPostMock.mockResolvedValue({})
    const onMutated = vi.fn()
    show({ onMutated })

    fireEvent.click(screen.getByRole('button', { name: 'Resolve ticket' }))
    fireEvent.change(screen.getByLabelText('What fixed it'), { target: { value: '  removed update leftovers ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }))

    await waitFor(() =>
      expect(apiPostMock).toHaveBeenCalledWith('/api/tickets/t-42/transition', {
        to: 'resolved',
        reason: 'removed update leftovers',
      }),
    )
    await waitFor(() => expect(onMutated).toHaveBeenCalled())
  })

  it('is offered only where the server licenses the move', () => {
    show({ ticket: { allowed_transitions: ['in_progress'] } })
    expect(screen.queryByRole('button', { name: 'Resolve ticket' })).not.toBeInTheDocument()
  })
})

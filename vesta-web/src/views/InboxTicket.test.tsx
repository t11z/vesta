import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }))
vi.mock('../api/client', () => ({
  api: { get: apiGetMock, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}))

const { default: InboxTicket } = await import('./InboxTicket')

const TICKET = {
  id: 't-1',
  number: 7,
  title: 'printer',
  state: 'in_progress',
  origin: 'dashboard',
  priority: 'normal',
  category: null,
  requester_user_id: null,
  agent_id: 'pc',
  role_snapshot: null,
  profile_snapshot: null,
  summary: '',
  resolution: null,
  created_at: '2026-09-24T10:00:00Z',
  updated_at: '2026-09-24T10:00:00Z',
  closed_at: null,
  blocked_on: 'approval',
  blocked_since: '2026-09-24T10:01:00Z',
  blocked_ref: 'ap-1',
  assignee_user_id: null,
  resolved_by: '',
  allowed_transitions: [],
  allowed_blocks: [],
  can_unblock: false,
  assistant_available: true,
}

function mockApi(ticketAssistant: boolean, extra: Record<string, unknown> = {}) {
  const routes: Record<string, unknown> = {
    '/api/me': { user_id: '1', username: 'thomas', role: 'superuser', hosts: [], theme: null, is_shared_token: false },
    '/api/users/directory': { users: [] },
    '/api/tickets/vocabulary': { states: [], blocked_reasons: [], priorities: [], categories: [] },
    '/api/tickets/t-1': { ...TICKET, assistant_available: ticketAssistant },
    '/api/tickets/t-1/alerts': { alerts: [], findings: [] },
    '/api/tickets/t-1/timeline': { entries: [] },
    '/api/tickets/t-1/conversation': { entries: [] },
    '/api/approvals?ticket_id=t-1': {
      approvals: [{ id: 'ap-1', status: 'pending', tool: 'winget_update', args: {}, agent_id: 'pc' }],
    },
    '/api/ai/status': {
      enabled: true,
      configured: true,
      source: 'db',
      features: { ask: true, ticket_assistant: ticketAssistant },
    },
    ...extra,
  }
  apiGetMock.mockImplementation((path: string) => Promise.resolve(routes[path] ?? {}))
}

function renderTicket() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/inbox/ticket/t-1']}>
        <Routes>
          <Route path="/inbox/ticket/:id" element={<InboxTicket />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => apiGetMock.mockReset())

/**
 * A pending decision is answered inline, on the card in the ticket's
 * conversation, and only while the ticket assistant is on — with it off there
 * is no turn for the decision to release.
 */
describe('InboxTicket — the pending decision follows the ticket assistant', () => {
  it('opens on the conversation and decides the gate there while the assistant is on', async () => {
    mockApi(true)
    renderTicket()
    expect(await screen.findByRole('heading', { name: 'Activity' })).toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Confirm & run' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows nothing of it while the assistant is off', async () => {
    mockApi(false)
    renderTicket()
    await screen.findByText(/Ticket #7/)
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith('/api/ai/status'))
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith('/api/approvals?ticket_id=t-1'))
    expect(screen.queryByRole('button', { name: 'Confirm & run' })).not.toBeInTheDocument()
  })
})

function entry(id: number, actor: string, text: string) {
  return { at: '2026-09-24T10:02:00Z', actor, kind: 'message', text, body: 'plain', source_event_ids: [id], fields: {} }
}

function row(id: number, summary: string) {
  return {
    id,
    ticket_id: 't-1',
    at: '2026-09-24T10:02:00Z',
    kind: 'tool_call',
    actor: 'assistant',
    tool: 'fs_disk_usage',
    tool_class: 'read',
    ok: true,
    from_state: null,
    to_state: null,
    summary,
    fields: { args: { path: 'C:' } },
  }
}

/**
 * One stream, two readings hung off it: the record without vesta's replies,
 * and the stored rows each entry stands for. The rows are joined to the
 * entries through `source_event_ids` — the seam between `/conversation` and
 * `/events` — so an entry that names a row must open onto exactly that row.
 */
describe('InboxTicket — one activity stream', () => {
  const extra = {
    '/api/tickets/t-1/conversation': {
      entries: [entry(11, 'user:1', 'please check'), entry(12, 'assistant', 'vesta reply text')],
    },
    '/api/tickets/t-1/timeline': { entries: [entry(11, 'user:1', 'please check')] },
    '/api/tickets/t-1/events': {
      events: [row(10, 'opened'), row(11, 'first stored row'), row(12, 'second stored row')],
    },
  }

  it('reads the conversation by default and the record once replies are hidden', async () => {
    mockApi(true, extra)
    renderTicket()
    expect(await screen.findByText('vesta reply text')).toBeInTheDocument()
    expect(apiGetMock).not.toHaveBeenCalledWith('/api/tickets/t-1/timeline')
    fireEvent.click(screen.getByRole('button', { name: 'Without replies' }))
    await waitFor(() => expect(screen.queryByText('vesta reply text')).not.toBeInTheDocument())
    expect(await screen.findByText('please check')).toBeInTheDocument()
    expect(apiGetMock).toHaveBeenCalledWith('/api/tickets/t-1/timeline')
  })

  it('opens an entry onto the stored rows it stands for, and reads the trail only then', async () => {
    mockApi(true, extra)
    renderTicket()
    await screen.findByText('vesta reply text')
    expect(apiGetMock).not.toHaveBeenCalledWith('/api/tickets/t-1/events')
    const toggles = screen.getAllByRole('button', { name: /1 stored row/ })
    fireEvent.click(toggles[1])
    expect(await screen.findByText(/second stored row/)).toBeInTheDocument()
    expect(screen.queryByText(/first stored row/)).not.toBeInTheDocument()
    expect(apiGetMock).toHaveBeenCalledWith('/api/tickets/t-1/events')
  })

  it('shows every stored row, including ones no entry stands for, under Full trail', async () => {
    mockApi(true, extra)
    renderTicket()
    await screen.findByText('vesta reply text')
    fireEvent.click(screen.getByRole('button', { name: 'Full trail' }))
    const dialog = await screen.findByRole('dialog')
    expect(await screen.findByText(/opened/, { selector: '[role=dialog] *' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('first stored row')
    expect(dialog).toHaveTextContent('second stored row')
  })
})

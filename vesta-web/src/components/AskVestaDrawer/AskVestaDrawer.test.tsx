import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// `vi.mock` factories are hoisted above every other statement in the file,
// so any variable they close over must itself be created inside
// `vi.hoisted()` — a bare `const streamChatEventsMock = vi.fn()` above this
// would still throw "Cannot access before initialization".
const { streamChatEventsMock } = vi.hoisted(() => ({ streamChatEventsMock: vi.fn() }))

vi.mock('../../api/sse', () => ({
  streamChatEvents: (...args: unknown[]) => streamChatEventsMock(...args),
}))

const { apiPostMock, apiGetMock } = vi.hoisted(() => ({ apiPostMock: vi.fn(), apiGetMock: vi.fn() }))

const STEWARDS = {
  enabled: true,
  stewards: [
    { id: 'patch', title: 'Package updates', mode: 'shadow' },
    { id: 'printer', title: 'Printer doctor', mode: 'act' },
    { id: 'quiet', title: 'Switched off', mode: 'off' },
    { id: 'triage', title: 'Triage', mode: 'act' },
  ],
}

function defaultGet(path: string) {
  if (path === '/api/stewards') return Promise.resolve(STEWARDS)
  return Promise.resolve({ conversations: [], agents: [] })
}

vi.mock('../../api/client', () => ({
  api: {
    get: (...args: unknown[]) => apiGetMock(...args),
    post: (...args: unknown[]) => apiPostMock(...args),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}))

// Imported after the mocks above so chatStore picks up the mocked modules.
const { chatStore } = await import('../../chat/chatStore')
const { default: AskVestaDrawer } = await import('./AskVestaDrawer')

function sendMessage(text: string) {
  fireEvent.change(screen.getByLabelText('Message vesta'), { target: { value: text } })
  fireEvent.click(screen.getByLabelText('Send'))
}

beforeEach(() => {
  window.location.hash = ''
  chatStore.reset('')
  chatStore.pickSteward('')
  apiGetMock.mockReset()
  apiGetMock.mockImplementation(defaultGet)
  streamChatEventsMock.mockReset()
  apiPostMock.mockReset()
})

describe('AskVestaDrawer — composer lock', () => {
  it('locks the composer once a pending event arrives — the gate, not a client-side guess', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'pending', tool: 'powershell_exec', args: { script: 'Move-Item C:\\Videos D:\\Videos' }, agent_id: '' }
    })

    render(<AskVestaDrawer />)
    sendMessage('free up disk space')

    const textarea = await screen.findByLabelText<HTMLTextAreaElement>('Message vesta')
    await waitFor(() => expect(textarea).toBeDisabled())
    expect(textarea.placeholder).toBe('Waiting on the confirmation above…')
    expect(screen.getByLabelText('Send')).toBeDisabled()
  })

  it('a read-only tool_result never locks the composer', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'tool_result', tool: 'fs_disk_usage', ok: true, auto_run: true }
      yield { type: 'done' }
    })

    render(<AskVestaDrawer />)
    sendMessage('what is using disk space?')

    await waitFor(() => expect(document.body.textContent).toContain('fs_disk_usage'))
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message vesta')).not.toBeDisabled()
  })
})

describe('AskVestaDrawer — agent_id', () => {
  it('sends agent_id as "" (present, not omitted) when opened unscoped', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'done' }
    })

    render(<AskVestaDrawer />)
    sendMessage('hello')

    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [url, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('/api/chat/stream')
    expect(body).toHaveProperty('agent_id', '')
    expect(body).toMatchObject({ scope: 'fleet' })
  })

  it('sends the host as agent_id when opened from that host page', async () => {
    window.location.hash = '#/fleet/oma-pc'
    chatStore.reset('oma-pc')
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'done' }
    })

    render(<AskVestaDrawer />)
    sendMessage('what is wrong with this pc?')

    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(body).toMatchObject({ agent_id: 'oma-pc', scope: 'host' })
  })
})

describe('AskVestaDrawer — the confirm gate is non-dismissible', () => {
  it('does not close the gate modal on Escape', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'pending', tool: 'powershell_exec', args: {}, agent_id: '' }
    })

    render(<AskVestaDrawer />)
    sendMessage('do the risky thing')

    await waitFor(() => expect(screen.getByText('Confirm & run')).toBeInTheDocument())

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.getByText('Confirm & run')).toBeInTheDocument()
    expect(screen.getByText('Cancel')).toBeInTheDocument()
  })

  it('has no close cross and no click-outside handler on its own backdrop', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'pending', tool: 'powershell_exec', args: {}, agent_id: '' }
    })

    render(<AskVestaDrawer />)
    sendMessage('do the risky thing')

    await waitFor(() => expect(screen.getByText('Confirm & run')).toBeInTheDocument())
    expect(screen.queryByText('Decide later')).not.toBeInTheDocument()

    const dialog = screen.getByRole('dialog')
    // Its only exits are the two GateCard buttons.
    const buttons = dialog.querySelectorAll('button')
    expect(Array.from(buttons).map((b) => b.textContent)).toEqual(['Confirm & run', 'Cancel'])
  })

  it('only resolves through Confirm & run / Cancel, each posting to the confirm stream', async () => {
    streamChatEventsMock.mockImplementation(async function* (url: string) {
      if (url === '/api/chat/stream') {
        yield { type: 'pending', tool: 'powershell_exec', args: {}, agent_id: '' }
      } else {
        yield { type: 'denied', tool: 'powershell_exec' }
        yield { type: 'done' }
      }
    })

    render(<AskVestaDrawer />)
    sendMessage('do the risky thing')

    await waitFor(() => expect(screen.getByText('Cancel')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Cancel'))

    await waitFor(() => expect(screen.queryByText('Confirm & run')).not.toBeInTheDocument())
    const confirmCall = streamChatEventsMock.mock.calls.find(([url]) => url === '/api/chat/confirm/stream')
    expect(confirmCall?.[1]).toMatchObject({ approve: false })
  })
})

describe('AskVestaDrawer — a ticket is the second context, not a second drawer', () => {
  const TICKET = {
    id: 't-42',
    number: 76,
    agentId: 'pc-02',
    assistantAvailable: true,
    gate: null as { id: string; tool: string; args: Record<string, unknown>; agentId?: string | null; toolClass?: string } | null,
  }

  function openOnTicket(over: Partial<typeof TICKET> = {}) {
    window.location.hash = '#/inbox/ticket/t-42'
    // The ticket page binds the target before the drawer is ever opened; the
    // drawer reads it and never fetches, which is why it needs no client.
    chatStore.openForTicket({ ...TICKET, ...over })
    return render(<AskVestaDrawer />)
  }

  it('posts to the ticket, and sends no agent_id at all', async () => {
    // The host is the ticket's frozen `agent_id` and nothing said in the
    // conversation may move it, so there is nothing to send.
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'done' }
    })

    openOnTicket()
    sendMessage('what is filling the disk?')

    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [url, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('/api/tickets/t-42/chat/stream')
    expect(body).toEqual({ message: 'what is filling the disk?' })
  })

  it('names the ticket it is talking about, so the gate in force is readable', () => {
    openOnTicket()
    expect(screen.getByText('ticket #76 · pc-02')).toBeInTheDocument()
  })

  it('offers no conversation history — the ticket timeline is its history', () => {
    openOnTicket()
    expect(screen.queryByTitle('History')).not.toBeInTheDocument()
    expect(screen.queryByTitle('New conversation')).not.toBeInTheDocument()
  })

  const GATE = {
    id: 'ap-1',
    tool: 'powershell_exec',
    args: { command: 'Get-PnpDevice -Class Bluetooth' },
    agentId: 'pc-02',
    toolClass: 'standard_change',
  }

  it('says what a ticket gate waits for, and leaves the decision to the ticket page', () => {
    // One place in the console answers a ticket's gate: the card in the
    // ticket's conversation (TicketConversation.test.tsx). The drawer names
    // the call so the reader knows why the composer is locked.
    openOnTicket({ gate: GATE })

    expect(screen.getByTestId('ticket-gate-pointer').textContent).toContain('powershell_exec')
    expect(screen.queryByText('Confirm & run')).not.toBeInTheDocument()
    expect(screen.queryByText('Cancel')).not.toBeInTheDocument()
  })

  it('asks nothing else of vesta while a decision is outstanding', () => {
    openOnTicket({ gate: GATE })

    const textarea = screen.getByLabelText<HTMLTextAreaElement>('Message vesta')
    expect(textarea).toBeDisabled()
    expect(textarea.placeholder).toBe('Vesta is waiting on a decision on this ticket.')
  })

  it('drops the live trace of a gate once the ticket holds it durably', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'pending', tool: 'powershell_exec', args: {}, agent_id: 'pc-02' }
    })

    openOnTicket()
    sendMessage('clean it up')

    await waitFor(() => expect(document.body.textContent).toContain('awaiting your decision'))
    // The page rebinds with the durable gate a moment later; from then on the
    // gate is the ticket's, and the drawer only points at it.
    cleanup()
    chatStore.openForTicket({ ...TICKET, gate: GATE })
    render(<AskVestaDrawer />)
    expect(document.body.textContent).not.toContain('awaiting your decision')
    expect(screen.getByTestId('ticket-gate-pointer')).toBeInTheDocument()
  })

  it('says why it cannot be used rather than failing on send', () => {
    cleanup()
    chatStore.reset('')
    openOnTicket({ assistantAvailable: false })
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message vesta').placeholder).toBe(
      'The AI assistant is not available on this server.',
    )
  })

  it('never falls back to fleet chat on a ticket route it is not bound to', () => {
    // The failure this guards against is silent: a turn would run on the
    // copilot's endpoint, under the copilot's gate, while the reader believed
    // they were talking about the ticket.
    cleanup()
    chatStore.reset('')
    window.location.hash = '#/inbox/ticket/t-99'
    render(<AskVestaDrawer />)

    expect(screen.queryByLabelText('Message vesta')).not.toBeInTheDocument()
    expect(screen.getByText('opening this ticket…')).toBeInTheDocument()
  })
})


describe('AskVestaDrawer — a ticket drafted out of the conversation', () => {
  it('shows an editable card that files nothing until the operator opens it', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'tool_result', tool: 'diag_services', ok: true, auto_run: true }
      yield {
        type: 'ticket_draft',
        title: 'Windows updates fail',
        summary: 'Error 0x80070422 since Tuesday.',
        agent_id: 'oma-pc',
      }
      yield { type: 'done', session_id: 'sess-7' }
    })
    apiPostMock.mockResolvedValue({ id: 'tk-9', number: 82 })

    render(<AskVestaDrawer />)
    sendMessage('make a ticket out of this')

    const open = await screen.findByRole('button', { name: 'Open ticket' })
    // Drafting alone posts nothing: the conversation proposed, it did not file.
    expect(apiPostMock).not.toHaveBeenCalled()

    fireEvent.click(open)

    await waitFor(() => expect(apiPostMock).toHaveBeenCalledTimes(1))
    expect(apiPostMock).toHaveBeenCalledWith('/api/tickets', {
      title: 'Windows updates fail',
      summary: 'Error 0x80070422 since Tuesday.',
      agent_id: 'oma-pc',
      origin: 'copilot',
      start_immediately: true,
      // Names the conversation so the server can record what it had already
      // checked -- it derives that itself; nothing here asserts a check.
      chat_session_id: 'sess-7',
    })
    expect(await screen.findByRole('link', { name: 'ticket #82' })).toBeInTheDocument()
  })
})

describe('AskVestaDrawer — talking to a steward', () => {
  it('offers the stewards that are on, without triage, and sends the pick with every turn', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'done' }
    })
    render(<AskVestaDrawer />)
    const select = await screen.findByLabelText<HTMLSelectElement>('Talking to')
    const options = Array.from(select.options).map((o) => o.value)
    expect(options).toEqual(['', 'patch', 'printer'])

    fireEvent.change(select, { target: { value: 'patch' } })
    expect(screen.queryByTestId('steward-acts-warning')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Message Package updates'), { target: { value: 'update firefox' } })
    fireEvent.click(screen.getByLabelText('Send'))

    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(body).toMatchObject({ steward_id: 'patch' })
    // Settled for this conversation once it has a message.
    expect(screen.getByLabelText<HTMLSelectElement>('Talking to')).toBeDisabled()
  })

  it('warns when the steward picked changes PCs without asking', async () => {
    render(<AskVestaDrawer />)
    const select = await screen.findByLabelText<HTMLSelectElement>('Talking to')
    fireEvent.change(select, { target: { value: 'printer' } })
    expect(screen.getByTestId('steward-acts-warning')).toHaveTextContent('without asking')
  })

  it('sends steward_id as "" when talking to vesta', async () => {
    streamChatEventsMock.mockImplementation(async function* () {
      yield { type: 'done' }
    })
    render(<AskVestaDrawer />)
    await screen.findByLabelText('Talking to')
    sendMessage('hello')
    await waitFor(() => expect(streamChatEventsMock).toHaveBeenCalled())
    const [, body] = streamChatEventsMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(body).toHaveProperty('steward_id', '')
  })

  it('restores the steward of a conversation loaded from history', async () => {
    apiGetMock.mockImplementation((path: string) =>
      path === '/api/chat/history/c1'
        ? Promise.resolve({ id: 'c1', agent_id: '', steward_id: 'patch', transcript: [] })
        : defaultGet(path),
    )
    render(<AskVestaDrawer />)
    await chatStore.loadConversation('c1')
    await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>('Talking to').value).toBe('patch'))
  })
})

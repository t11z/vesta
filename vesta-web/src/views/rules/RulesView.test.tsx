import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGetMock, apiPostMock } = vi.hoisted(() => ({ apiGetMock: vi.fn(), apiPostMock: vi.fn() }))
vi.mock('../../api/client', () => ({
  api: { get: apiGetMock, post: apiPostMock, put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}))

const { default: RulesView } = await import('./RulesView')

const OVERVIEW = (agentId: string, enforcement: string, applied: boolean) => ({
  agent_id: agentId,
  config: { agent_id: agentId, enforcement, categories: ['adult'], updated_at: '2026-12-01T00:00:00Z' },
  custom: [],
  categories: [{ key: 'adult', label: 'Adult content', external: true, capped: true }],
  schedule: { windows: [], stricter: false },
  applied: { hash: 'h1', at: '2026-12-01T00:00:00Z', ok: true },
  current_hash: applied ? 'h1' : 'h2',
  oversize: null,
})

function routes(role: string) {
  return (path: string) => {
    if (path === '/api/me') return Promise.resolve({ username: 'thomas', role })
    if (path === '/api/fleet') return Promise.resolve({ overall: 'ok', agents: [{ agent_id: 'kid-pc' }, { agent_id: 'study-pc' }, { agent_id: 'papa-pc' }] })
    if (path === '/api/agent/kid-pc/webfilter') return Promise.resolve(OVERVIEW('kid-pc', 'protect', true))
    if (path === '/api/agent/study-pc/webfilter') return Promise.resolve(OVERVIEW('study-pc', 'protect', false))
    if (path === '/api/agent/papa-pc/webfilter') return Promise.resolve(OVERVIEW('papa-pc', 'off', false))
    if (path.endsWith('/webfilter/requests')) return Promise.resolve({ agent_id: path.split('/')[3], requests: [] })
    if (path === '/api/ticket-rules') return Promise.resolve({ rules: [] })
    if (path === '/api/ticket-rules/vocabulary')
      return Promise.resolve({ event_types: ['offline', 'change'], decisions: ['open_all', 'never'], sections: { change: ['installed_software'] } })
    if (path === '/api/reliability/suppressions') return Promise.resolve({ rules: [] })
    if (path === '/api/stewards') return Promise.resolve({ enabled: true, stewards: [] })
    if (path === '/api/settings')
      return Promise.resolve({
        groups: [
          {
            name: 'Shell policy',
            slug: 'shell-policy',
            settings: [
              { key: 'VESTA_TEST_SHELL', group: 'shell-policy', type: 'int', label: 'row of shell-policy', help: '', lifecycle: 'live', source: 'default', value: 1, editable: true, sensitive: false },
            ],
          },
        ],
      })
    if (path === '/api/policy/shell-allow') return Promise.resolve({ mode: 'unrestricted', allow: [] })
    if (path === '/api/policy/rules') return Promise.resolve({ builtin: [], operator: [] })
    return Promise.reject(new Error(`unexpected ${path}`))
  }
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/rules" element={<RulesView />} />
          <Route path="/rules/:kind" element={<RulesView />} />
          <Route path="/rules/web-filter/:host" element={<p>editor</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('RulesView', () => {
  beforeEach(() => {
    apiGetMock.mockReset()
    apiPostMock.mockReset()
  })

  it('adds an auto-ticket rule from the button in the tab head', async () => {
    apiGetMock.mockImplementation(routes('operator'))
    apiPostMock.mockResolvedValue({ rules: [], warnings: [] })
    renderAt('/rules/auto-tickets')
    fireEvent.click(await screen.findByRole('button', { name: 'New rule' }))
    const dialog = await screen.findByRole('dialog')
    const submit = within(dialog).getByRole('button', { name: 'Add rule' })
    expect(submit).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Applies to'), { target: { value: 'study-pc' } })
    fireEvent.change(within(dialog).getByLabelText('When'), { target: { value: 'change' } })
    fireEvent.change(within(dialog).getByLabelText('Section'), { target: { value: 'installed_software' } })
    fireEvent.change(within(dialog).getByLabelText('Then'), { target: { value: 'open_all' } })
    fireEvent.click(submit)
    await waitFor(() =>
      expect(apiPostMock).toHaveBeenCalledWith('/api/ticket-rules', {
        event_type: 'change',
        section: 'installed_software',
        agent_id: 'study-pc',
        decision: 'open_all',
        note: '',
      }),
    )
  })

  it('adds a suppression from the button in the tab head', async () => {
    apiGetMock.mockImplementation(routes('operator'))
    apiPostMock.mockResolvedValue({ rules: [] })
    renderAt('/rules/suppressions')
    fireEvent.click(await screen.findByRole('button', { name: 'New suppression' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Event id'), { target: { value: '41' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add suppression' }))
    await waitFor(() => expect(apiPostMock).toHaveBeenCalledWith('/api/reliability/suppressions', { event_id: 41, source: undefined, agent_id: undefined, note: undefined }))
  })

  it('sets up a web filter on a machine that has none', async () => {
    apiGetMock.mockImplementation(routes('operator'))
    renderAt('/rules/web-filter')
    fireEvent.click(await screen.findByRole('button', { name: 'Set up a filter' }))
    const dialog = await screen.findByRole('dialog')
    const machine = within(dialog).getByLabelText('Machine')
    expect(within(machine).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'papa-pc'])
    fireEvent.change(machine, { target: { value: 'papa-pc' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open filter' }))
    expect(await screen.findByText('editor')).toBeInTheDocument()
  })

  it('opens on the web filter tab and names the filter that is not applied', async () => {
    apiGetMock.mockImplementation(routes('superuser'))
    renderAt('/rules')
    expect(await screen.findByText('1 of 2 rules are in effect. The web filter on study-pc is not applied.')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Web filter · 2/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(/No web filter:/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'papa-pc' })).toHaveAttribute('href', '/rules/web-filter/papa-pc')
  })

  it('shows the shell tab to a superuser only', async () => {
    apiGetMock.mockImplementation(routes('operator'))
    renderAt('/rules/auto-tickets')
    expect(await screen.findByRole('tab', { name: /^Auto-tickets/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('tab', { name: 'Shell' })).not.toBeInTheDocument()
    expect(apiGetMock).not.toHaveBeenCalledWith('/api/settings')
  })

  it('draws the shell policy group, which Admin no longer does, with its rows editable', async () => {
    apiGetMock.mockImplementation(routes('superuser'))
    renderAt('/rules/shell')
    expect(await screen.findByText('row of shell-policy')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0)
  })

  it('keeps a user out', async () => {
    apiGetMock.mockImplementation(routes('user'))
    renderAt('/rules')
    expect(await screen.findByText('Operators only')).toBeInTheDocument()
    expect(apiGetMock).not.toHaveBeenCalledWith('/api/agent/kid-pc/webfilter')
  })
})

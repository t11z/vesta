import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../theme/ThemeProvider'

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }))
vi.mock('../api/client', () => ({
  api: { get: apiGetMock, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const { default: Today } = await import('./Today')

const member = (agent_id: string) => ({ agent_id, value: 1, detail: '' })

const TODAY = {
  generated_at: '2026-12-07T14:02:00',
  verdict_sentence: 'One machine needs attention. The other one is quiet.',
  items: [
    {
      severity: 'crit',
      host: 'study-pc',
      title: 'Disk',
      detail: 'C: 96% full (>=95%)',
      action: 'FREE UP SPACE',
      target: '#/fleet/study-pc?section=disk',
      age_seconds: 5 * 3600,
    },
    {
      severity: 'held',
      host: 'papa-pc',
      title: 'winget_install needs approval',
      detail: 'normal_change',
      action: 'REVIEW APPROVAL',
      target: '#/inbox/ticket/abc',
    },
  ],
  posture_count: 1,
  posture_line: '1 posture finding unchanged',
  donut: { segments: [{ key: 'crit', label: 'critical', value: 1, members: [] }, { key: 'ok', label: 'healthy', value: 1, members: [] }] },
  trend_30d: {
    days: [
      { day: '2026-12-06', ok: 2, warn: 0, crit: 0, unknown: 0, members: [] },
      { day: '2026-12-07', ok: 1, warn: 0, crit: 1, unknown: 0, members: [] },
    ],
  },
  kpis: [
    { key: 'online', label: 'Hosts online', value: 2, severity: 'ok', members: [member('study-pc'), member('papa-pc')] },
    { key: 'disks', label: 'Disks filling <30d', value: 1, severity: 'crit', members: [member('study-pc')] },
  ],
}

const FLEET = {
  overall: 'crit',
  agents: [
    { agent_id: 'study-pc', online: true, overall: 'crit', summary: 'C: 96% full (>=95%)', severity_label: 'CRITICAL · DISK', os: 'windows', agent_version: '2.9.0', collected_at: null },
    { agent_id: 'papa-pc', online: true, overall: 'ok', summary: 'all green', severity_label: 'HEALTHY', os: 'windows', agent_version: '2.9.0', collected_at: null },
  ],
}

const STEWARDS = {
  enabled: true,
  stewards: [{ id: 'patch', title: 'Package updates', mode: 'shadow', latest_run: null }],
}

function respond(role: 'user' | 'operator') {
  apiGetMock.mockImplementation((path: string) => {
    if (path === '/api/today') return Promise.resolve(TODAY)
    if (path === '/api/fleet') return Promise.resolve(FLEET)
    if (path === '/api/me') return Promise.resolve({ user_id: '1', username: 'thomas', role, hosts: [], theme: null, is_shared_token: false })
    if (path === '/api/tickets/summary') return Promise.resolve({ needs_you: 2, waiting: 0, working: 1, new: 0, done: 4 })
    if (path === '/api/stewards') return Promise.resolve(STEWARDS)
    if (path === '/api/log') return Promise.resolve({ rows: [], next_cursor: null })
    return Promise.resolve({})
  })
}

function renderToday() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter>
          <Today />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  apiGetMock.mockReset()
  respond('operator')
})

describe('Today', () => {
  it('leads with the server’s verdict and the first finding’s action as the one primary action', async () => {
    renderToday()

    expect(await screen.findByRole('heading', { level: 1, name: 'One machine needs attention. The other one is quiet.' })).toBeInTheDocument()
    const primary = document.querySelectorAll('.ts-btn--primary')
    expect(primary).toHaveLength(1)
    expect(primary[0]).toHaveTextContent('Free up space')
    // The server's own route, so the click lands on the section, not the machine.
    expect(primary[0]).toHaveAttribute('href', '/fleet/study-pc?section=disk')
  })

  it('ranks the findings as the server ranked them, each with its next step', async () => {
    renderToday()

    const table = await screen.findByRole('table', { name: 'Findings ranked by consequence' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Critical')
    expect(rows[0]).toHaveTextContent('C: 96% full (>=95%)')
    expect(within(rows[1]).getByRole('link', { name: 'Review approval' })).toHaveAttribute('href', '/inbox/ticket/abc')
    expect(rows[1]).toHaveTextContent('Held')
  })

  it('names who is behind a problem number, and nobody behind a healthy one', async () => {
    renderToday()

    const disks = (await screen.findByText('Disks filling <30d')).closest('.ts-stat') as HTMLElement
    expect(disks).toHaveTextContent('study-pc')
    const online = screen.getByText('Hosts online').closest('.ts-stat') as HTMLElement
    expect(online).not.toHaveTextContent('papa-pc')
  })

  it('shows the machines worst first, each a link to its page', async () => {
    renderToday()

    const board = await screen.findByLabelText('Machines, worst first')
    const cards = within(board).getAllByRole('link')
    expect(cards.map((c) => c.getAttribute('href'))).toEqual(['/fleet/study-pc', '/fleet/papa-pc'])
    expect(cards[0]).toHaveTextContent('Critical')
  })

  it('shows the stewards to an operator', async () => {
    renderToday()
    expect(await screen.findByRole('link', { name: 'Package updates' })).toHaveAttribute('href', '/admin/stewards/patch')
  })

  it('neither shows nor requests the stewards for a scoped user', async () => {
    respond('user')
    renderToday()

    await screen.findByRole('table', { name: 'Findings ranked by consequence' })
    expect(screen.queryByText('Package updates')).not.toBeInTheDocument()
    expect(apiGetMock).not.toHaveBeenCalledWith('/api/stewards')
  })

  it('says so when nothing needs a decision, and offers no primary action', async () => {
    apiGetMock.mockImplementation((path: string) => {
      if (path === '/api/today') return Promise.resolve({ ...TODAY, verdict_sentence: 'Both machines are quiet.', items: [] })
      return Promise.resolve({})
    })
    renderToday()

    expect(await screen.findByText('Nothing needs a decision')).toBeInTheDocument()
    expect(document.querySelector('.ts-btn--primary')).toBeNull()
  })
})

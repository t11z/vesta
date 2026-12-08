import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }))
vi.mock('../api/client', () => ({
  api: { get: apiGetMock, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const { default: Fleet } = await import('./Fleet')

const agent = (agent_id: string, overall: string, summary: string, online = true) => ({
  agent_id,
  online,
  overall,
  summary,
  severity_label: '',
  os: 'windows',
  agent_version: '2.9.0',
  collected_at: null,
  availability_7d: { online_pct: 100, cells: [1, 1] },
})

const FLEET = {
  overall: 'crit',
  agents: [
    agent('study-pc', 'crit', 'C: 96% full (>=95%)'),
    agent('living-room-pc', 'warn', 'Fan speed unstable'),
    agent('papa-pc', 'ok', 'all green'),
  ],
}

const detail = (agent_id: string, sections: Record<string, unknown>) => ({
  agent_id,
  online: true,
  os: 'windows',
  meta: {},
  collected_at: null,
  snapshot: {},
  health: { overall: 'crit', sections },
  governance: { supported: true },
  ai_enabled: false,
  history: [],
})

beforeEach(() => {
  apiGetMock.mockReset()
  apiGetMock.mockImplementation((path: string) => {
    if (path === '/api/fleet') return Promise.resolve(FLEET)
    if (path === '/api/agent/study-pc') {
      return Promise.resolve(detail('study-pc', { disk: { status: 'crit', reason: 'C: 96% full (>=95%)', attention: true } }))
    }
    if (path === '/api/agent/living-room-pc') {
      return Promise.resolve(detail('living-room-pc', { fans: { status: 'warn', reason: 'Fan speed unstable', attention: true } }))
    }
    return Promise.resolve({})
  })
})

function renderFleet() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Fleet />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Fleet', () => {
  it('counts the fleet by the server’s own classification', async () => {
    renderFleet()

    const critical = (await screen.findByText('Critical', { selector: '.ts-label' })).closest('.ts-stat') as HTMLElement
    expect(critical).toHaveTextContent('1')
    expect(critical).toHaveTextContent('study-pc')
    expect(screen.getByText('Online', { selector: '.ts-label' }).closest('.ts-stat')).toHaveTextContent('3of 3')
  })

  it('selects the worst machine first and shows its open findings beside the list', async () => {
    renderFleet()

    expect(await screen.findByRole('button', { name: 'Select study-pc' })).toHaveAttribute('aria-pressed', 'true')
    const open = await screen.findByRole('link', { name: 'Open machine' })
    expect(open).toHaveAttribute('href', '/fleet/study-pc')
    // The finding links to its section on the machine's page.
    expect(await screen.findByRole('link', { name: 'Disk & SMART' })).toHaveAttribute('href', '/fleet/study-pc?section=disk')
  })

  it('moves the selection, while a machine’s name still opens it directly', async () => {
    renderFleet()

    fireEvent.click(await screen.findByRole('button', { name: 'Select living-room-pc' }))

    expect(await screen.findByRole('link', { name: 'Fans' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open machine' })).toHaveAttribute('href', '/fleet/living-room-pc')
    expect(screen.getByRole('link', { name: 'papa-pc' })).toHaveAttribute('href', '/fleet/papa-pc')
  })

  it('filters by state, and the selection follows the filter', async () => {
    renderFleet()
    await screen.findByRole('button', { name: 'Select study-pc' })

    fireEvent.click(screen.getByRole('button', { name: /^Warning/ }))

    expect(screen.queryByRole('button', { name: 'Select study-pc' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Select living-room-pc' })).toHaveAttribute('aria-pressed', 'true')
    // No empty bucket is offered.
    expect(screen.queryByRole('button', { name: /^Offline/ })).not.toBeInTheDocument()
  })

  it('lists the same machines as a table', async () => {
    renderFleet()
    await screen.findByRole('button', { name: 'Select study-pc' })

    fireEvent.click(screen.getByRole('button', { name: 'Table' }))

    const table = screen.getByRole('table', { name: 'Machines, worst first' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['study-pc', 'living-room-pc', 'papa-pc'])
    expect(rows[0]).toHaveAttribute('aria-selected', 'true')
  })
})

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }))
vi.mock('../api/client', () => ({
  api: { get: apiGetMock, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const { default: Fleet } = await import('./Fleet')

const agent = (agent_id: string, overall: string, summary: string, flagged: string[] = [], online = true) => ({
  agent_id,
  online,
  overall,
  summary,
  severity_label: '',
  os: 'windows',
  agent_version: '2.9.0',
  collected_at: null,
  availability_7d: { online_pct: 100, cells: [1, 1] },
  flagged_sections: flagged,
})

const FLEET = {
  overall: 'crit',
  agents: [
    agent('study-pc', 'crit', 'C: 96% full (>=95%)', ['disk', 'reliability', 'firewall', 'defender', 'os_support']),
    agent('living-room-pc', 'warn', 'Fan speed unstable', ['fans']),
    agent('papa-pc', 'ok', 'all green'),
  ],
}

beforeEach(() => {
  apiGetMock.mockReset()
  apiGetMock.mockImplementation((path: string) => Promise.resolve(path === '/api/fleet' ? FLEET : {}))
})

function renderFleet() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/fleet']}>
        <Routes>
          <Route path="/fleet" element={<Fleet />} />
          <Route path="/fleet/:id" element={<p>host page</p>} />
        </Routes>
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

  it('opens the machine from its card, and keeps no side panel', async () => {
    renderFleet()

    const card = await screen.findByRole('link', { name: /^study-pc/ })
    expect(card).toHaveAttribute('href', '/fleet/study-pc')
    expect(screen.queryByRole('link', { name: 'Open machine' })).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('names the sections that need attention on the card', async () => {
    renderFleet()

    const card = await screen.findByRole('link', { name: /^study-pc/ })
    // Three by name, the rest as a count.
    expect(card).toHaveTextContent('Disk & SMART · Reliability · Firewall +2')
    expect(screen.getByRole('link', { name: /^living-room-pc/ })).toHaveTextContent('Fans')
  })

  it('filters by state', async () => {
    renderFleet()
    await screen.findByRole('link', { name: /^study-pc/ })

    fireEvent.click(screen.getByRole('button', { name: /^Warning/ }))

    expect(screen.queryByRole('link', { name: /^study-pc/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^living-room-pc/ })).toBeInTheDocument()
    // No empty bucket is offered.
    expect(screen.queryByRole('button', { name: /^Offline/ })).not.toBeInTheDocument()
  })

  it('lists the same machines as a table, and a row opens its machine', async () => {
    renderFleet()
    await screen.findByRole('link', { name: /^study-pc/ })

    fireEvent.click(screen.getByRole('button', { name: 'Table' }))

    const table = screen.getByRole('table', { name: 'Machines, worst first' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['study-pc', 'living-room-pc', 'papa-pc'])
    expect(within(rows[1]).getByRole('link', { name: 'living-room-pc' })).toHaveAttribute('href', '/fleet/living-room-pc')

    fireEvent.click(within(rows[1]).getAllByRole('cell')[2])

    expect(await screen.findByText('host page')).toBeInTheDocument()
  })
})

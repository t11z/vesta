import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toRoutePath } from './inbox/age'

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }))
vi.mock('../api/client', () => ({
  api: { get: apiGetMock, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))
// The host page opens two SSE streams on mount (forecast, and — when AI is
// configured — the section recommendation). Neither is what this file is
// about, and jsdom has no EventSource.
vi.mock('../api/sse', () => ({ streamChatEvents: vi.fn(() => () => {}) }))

const { default: FleetHost } = await import('./FleetHost')

const AGENT_DETAIL = {
  agent_id: 'crit-pc',
  online: true,
  os: 'windows',
  meta: { hostname: 'crit-pc', version: '1.2.3' },
  collected_at: '2026-08-01T00:00:00Z',
  snapshot: {
    disk: { status: 'crit', summary: 'C: nearly full', volumes: [], top_dirs: [] },
    defender: { status: 'warn', summary: 'real-time protection off' },
  },
  health: {
    overall: 'crit',
    sections: {
      disk: { status: 'crit', reason: 'C: 97% full (>=95%)', summary: 'C: nearly full', attention: true },
      defender: { status: 'warn', reason: 'real-time protection off', summary: '', attention: true },
      cpu: { status: 'ok', summary: '', attention: false },
      encryption: {
        status: 'posture',
        tier: 'posture',
        reason: 'C: not BitLocker-protected',
        summary: '',
        attention: false,
        since: '2026-07-01T00:00:00Z',
        age_seconds: 31 * 86_400,
      },
    },
  },
  governance: { supported: true },
  // Keeps `RecommendationBlock` from opening a stream of its own.
  ai_enabled: false,
  history: [],
}

/**
 * The exact `target` the server puts on a flagged-section row on Today
 * (`section_target()` in `vesta_server/webui/__init__.py`; pinned from the
 * other side by `test_a_flagged_section_opens_the_section_not_the_machine`).
 * The point of the tests below is that following it lands on the *section*,
 * not on the machine — so it is written out here as the server writes it,
 * rather than assembled from the constant this view reads.
 *
 * Today is the only surface that emits it: the Inbox carries tickets only,
 * so no queue row links here any more.
 */
const SECTION_TARGET = '#/fleet/crit-pc?section=disk'

const SECTION_TITLE = 'C: 97% full (>=95%)'

/** A Today row, reduced to the one thing these tests drive: its link. */
function sectionLink(target: string) {
  return (
    <Link to={toRoutePath(target)}>{SECTION_TITLE}</Link>
  )
}

function renderAt(initialEntry: string, element: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/today" element={element} />
          <Route path="/fleet/:host" element={<FleetHost />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** `GET /api/agent/{id}/availability?days=30` — one day, the second half offline. */
const AVAILABILITY = {
  agent_id: 'crit-pc',
  online: true,
  window: { start: '2026-08-01T00:00:00Z', end: '2026-08-02T00:00:00Z' },
  segments: [
    { start: '2026-08-01T00:00:00Z', end: '2026-08-01T12:00:00Z', state: 'online', approx: false },
    { start: '2026-08-01T12:00:00Z', end: '2026-08-02T00:00:00Z', state: 'offline', approx: false },
  ],
  boots: ['2026-08-01T06:00:00Z'],
  online_pct: 50,
  totals: { online_secs: 43_200, offline_secs: 43_200, unknown_secs: 0 },
  ledger_since: null,
}

/** Answers by path, so the availability card gets its own shape rather than
 * the host detail every `/api/agent/` path used to receive. */
function apiByPath(path: string) {
  if (path.startsWith('/api/agent/crit-pc/availability')) return Promise.resolve(AVAILABILITY)
  if (path.startsWith('/api/agent/')) return Promise.resolve(AGENT_DETAIL)
  return Promise.resolve({})
}

beforeEach(() => {
  apiGetMock.mockReset()
  apiGetMock.mockImplementation(apiByPath)
})

/**
 * Joined seam: the `target` the server puts on a flagged-section row and the
 * host page's reading of `?section=` (`FleetHost`) have to agree, or a click
 * on a flagged section lands the reader on the machine and leaves them to find
 * the finding again among every other section. Driven through the router the
 * way a click really is, so it fails if either half moves — the target
 * regressing to a bare `#/fleet/{host}`, or the page ignoring the param.
 */
/** The area page's heading, and the block a section is listed in on it. */
function areaHeading(name: string) {
  return screen.findByRole('heading', { level: 2, name })
}
function block(name: string): HTMLDetailsElement {
  return screen.getByText(name, { selector: 'summary span' }).closest('details') as HTMLDetailsElement
}

describe('a flagged-section row opens the section, not the machine', () => {
  it('follows the row link straight to that section, open in its area', async () => {
    renderAt('/today', sectionLink(SECTION_TARGET))

    const link = screen.getByRole('link', { name: SECTION_TITLE })
    expect(link).toHaveAttribute('href', expect.stringContaining(toRoutePath(SECTION_TARGET)))

    fireEvent.click(link)

    // The section's own area with the section open in it — not merely the
    // host page, which would show the finding as one card among several.
    expect(await areaHeading('Storage & hardware')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Areas' })).toHaveAttribute('aria-selected', 'true')
    expect(block('Disk & SMART')).toHaveAttribute('open')
  })

  it('leaves the section behind when another tab is chosen', async () => {
    renderAt('/today', sectionLink(SECTION_TARGET))

    fireEvent.click(screen.getByRole('link', { name: SECTION_TITLE }))
    await areaHeading('Storage & hardware')

    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }))

    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('heading', { level: 2, name: 'Storage & hardware' })).not.toBeInTheDocument()
  })

  it('opens no area when the route names no section', async () => {
    renderAt('/fleet/crit-pc', null)

    expect(await screen.findByRole('region', { name: 'Disk & SMART' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'Storage & hardware' })).not.toBeInTheDocument()
  })

  it('opens no area when the route names a section this host does not report', async () => {
    renderAt('/fleet/crit-pc?section=not_a_section', null)

    expect(await screen.findByRole('region', { name: 'Disk & SMART' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
  })
})

describe('overview', () => {
  /** `GET /api/agent/{id}/changes?days=1` — one program added since yesterday's snapshot. */
  const CHANGES = {
    agent_id: 'crit-pc',
    days: 1,
    baseline: '2026-07-31T20:00:00Z',
    latest: '2026-08-01T00:00:00Z',
    changes: [{ section: 'installed_software', kind: 'added', key: 'AnyDesk', detail: 'version=9.0.1' }],
  }

  /** `GET /api/agent/{id}/trends` — C: rising two points a day, full in ten days. */
  const TRENDS = {
    agent_id: 'crit-pc',
    disk: [{ mount: 'C:', current_percent: 80, slope_percent_per_day: 2, days_until_full: 10, points: 6 }],
    disk_history: {
      'C:': ['2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30', '2026-07-31', '2026-08-01'].map((day, i) => ({
        day,
        percent: 70 + 2 * i,
      })),
    },
    battery: null,
    hardware: null,
  }

  beforeEach(() => {
    apiGetMock.mockReset()
    apiGetMock.mockImplementation((path: string) => {
      if (path === '/api/agent/crit-pc') return Promise.resolve(AGENT_DETAIL)
      if (path.startsWith('/api/agent/crit-pc/changes')) return Promise.resolve(CHANGES)
      if (path.startsWith('/api/agent/crit-pc/trends')) return Promise.resolve(TRENDS)
      return Promise.resolve({})
    })
  })

  it('states the machine in one sentence, counted off the server’s classification', async () => {
    renderAt('/fleet/crit-pc', null)
    expect(await screen.findByText('1 critical finding and 1 warning open.')).toBeInTheDocument()
  })

  it('puts the critical finding first, in the rule’s words, with the one primary action', async () => {
    renderAt('/fleet/crit-pc', null)

    const first = await screen.findByRole('region', { name: 'Disk & SMART' })
    expect(first).toHaveTextContent('C: 97% full (>=95%)')
    // The warning is listed after it, not beside it.
    expect(screen.getByRole('heading', { name: /Defender/ })).toBeInTheDocument()

    const primary = document.querySelectorAll('.ts-btn--primary')
    expect(primary).toHaveLength(1)
    fireEvent.click(primary[0])
    expect(await areaHeading('Storage & hardware')).toBeInTheDocument()
    expect(block('Disk & SMART')).toHaveAttribute('open')
  })

  it('draws the disk finding’s trend with the date the volume is full', async () => {
    renderAt('/fleet/crit-pc', null)
    expect(await screen.findByRole('img', { name: 'C: at 80 % and rising; full around 11 Aug' })).toBeInTheDocument()
  })

  it('lists what changed since yesterday’s snapshot', async () => {
    renderAt('/fleet/crit-pc', null)

    expect(await screen.findByText('AnyDesk')).toBeInTheDocument()
    expect(screen.getByText('Added · Installed software')).toBeInTheDocument()
    expect(apiGetMock).toHaveBeenCalledWith('/api/agent/crit-pc/changes?days=1')
  })

  it('lists a posture section as a standing fact with its age, not as a finding', async () => {
    renderAt('/fleet/crit-pc', null)

    expect(await screen.findByText('1 standing')).toBeInTheDocument()
    expect(screen.getByText('C: not BitLocker-protected · since 31 d')).toBeInTheDocument()
    // Not among the findings: neither the first one nor the "Also open" rows.
    expect(screen.queryByRole('heading', { name: /Encryption/ })).not.toBeInTheDocument()
  })
})

describe('areas tab', () => {
  it('groups the sections into areas, flagged areas first, and opens the worst one', async () => {
    renderAt('/fleet/crit-pc?tab=areas', null)

    expect(await areaHeading('Storage & hardware')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Areas' })
    const items = Array.from(nav.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(items).toEqual(['Storage & hardware, critical', 'Security, warning', 'Performance'])
    expect(screen.getByText('1 critical finding open.')).toBeInTheDocument()
  })

  it('expands findings and standing facts, and keeps a quiet section to one line until opened', async () => {
    renderAt('/fleet/crit-pc?tab=areas&area=security', null)

    expect(await areaHeading('Security')).toBeInTheDocument()
    expect(screen.getByText('1 warning open. 1 standing fact.')).toBeInTheDocument()
    expect(block('Defender')).toHaveAttribute('open')
    expect(block('Encryption')).toHaveAttribute('open')
    expect(screen.getByText('C: not BitLocker-protected · since 31 d')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Performance' }))
    expect(await areaHeading('Performance')).toBeInTheDocument()
    expect(screen.getByText('Nothing open.')).toBeInTheDocument()
    expect(block('CPU & thermals')).not.toHaveAttribute('open')
  })

  it('opens Areas for a link that still names the old Sections tab', async () => {
    renderAt('/fleet/crit-pc?tab=sections', null)
    expect(await screen.findByRole('tab', { name: 'Areas' })).toHaveAttribute('aria-selected', 'true')
  })

  it('switches tabs through the URL, so a tab is a link', async () => {
    renderAt('/fleet/crit-pc', null)

    fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }))
    expect(await screen.findByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('region', { name: 'Disk & SMART' })).not.toBeInTheDocument()
  })
})

describe('availability card', () => {
  it('draws the host’s availability band from its own endpoint, 30 days by default', async () => {
    renderAt('/fleet/crit-pc?tab=activity', null)

    expect(
      await screen.findByRole('img', { name: 'Availability over 30 days: 50.0 %, 1 outage, 1 reboot' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Availability · 30 days')).toBeInTheDocument()
    expect(apiGetMock).toHaveBeenCalledWith('/api/agent/crit-pc/availability?days=30')
  })

  it('asks for the 7-day window when it is chosen', async () => {
    renderAt('/fleet/crit-pc?tab=activity', null)
    await screen.findByText('Availability · 30 days')

    fireEvent.click(screen.getByRole('button', { name: '7 D' }))

    expect(await screen.findByText('Availability · 7 days')).toBeInTheDocument()
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith('/api/agent/crit-pc/availability?days=7'))
  })
})

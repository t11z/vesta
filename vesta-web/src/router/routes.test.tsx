import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

// Only the redirects are under test: every view is a stub that prints where it landed.
function Here() {
  const { pathname, search } = useLocation()
  return <p>at {pathname + search}</p>
}
vi.mock('../components/Shell/Shell', async () => {
  const { Outlet } = await import('react-router')
  return { default: () => <Outlet /> }
})
vi.mock('../views/Today', () => ({ default: Here }))
vi.mock('../views/Fleet', () => ({ default: Here }))
vi.mock('../views/FleetHost', () => ({ default: Here }))
vi.mock('../views/Inbox', () => ({ default: Here }))
vi.mock('../views/InboxTicket', () => ({ default: Here }))
vi.mock('../views/Log', () => ({ default: Here }))
vi.mock('../views/Admin', () => ({ default: Here }))
vi.mock('../views/Rules', () => ({ default: Here }))
vi.mock('../views/Profile', () => ({ default: Here }))
vi.mock('../views/rules/WebFilterEditor', () => ({ default: Here }))
vi.mock('../views/stewards/StewardsView', () => ({ default: Here }))

const { default: AppRoutes } = await import('./routes')

function at(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/*" element={<AppRoutes />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('the stewards moved out of Admin', () => {
  it('opens the stewards at #/stewards', async () => {
    at('/stewards')
    expect(await screen.findByText('at /stewards')).toBeInTheDocument()
  })

  it('sends an old #/admin/stewards bookmark to #/stewards', async () => {
    at('/admin/stewards')
    expect(await screen.findByText('at /stewards')).toBeInTheDocument()
  })

  it('keeps the steward and the query of an old deep link', async () => {
    at('/admin/stewards/patch')
    expect(await screen.findByText('at /stewards/patch')).toBeInTheDocument()
  })

  it('still opens a draft Ask vesta left under the old address', async () => {
    at('/admin/stewards/new?draft=1')
    expect(await screen.findByText('at /stewards/new?draft=1')).toBeInTheDocument()
  })
})

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SkillRecord, SkillsResponse, StewardsResponse } from '../admin/types'

const { apiGetMock, apiPostMock, apiPutMock, apiDeleteMock } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPostMock: vi.fn(),
  apiPutMock: vi.fn(),
  apiDeleteMock: vi.fn(),
}))
vi.mock('../../api/client', () => ({
  api: { get: apiGetMock, post: apiPostMock, put: apiPutMock, patch: vi.fn(), delete: apiDeleteMock },
  ApiError: class ApiError extends Error {
    status: number
    body?: unknown
    constructor(message: string, status = 0, _code?: string, body?: unknown) {
      super(message)
      this.status = status
      this.body = body
    }
  },
}))

const { ApiError } = await import('../../api/client')
const { default: SkillsView, SKILL_TEMPLATE, affectedNote } = await import('./SkillsView')

const SKILL_MD = '---\nname: printer-spooler\ndescription: Fix the print spooler.\n---\n\n# Printer spooler\n'

const RECORD: SkillRecord = {
  name: 'printer-spooler',
  description: 'Fix the print spooler.',
  files: ['SKILL.md', 'scripts/fix.ps1'],
  source: 'imported',
  content_hash: 'h1',
  created_at: '2026-12-01T00:00:00Z',
  created_by: 'admin',
  updated_at: '2026-12-01T00:00:00Z',
  updated_by: 'admin',
  used_by: ['custom_printer'],
  content: { 'SKILL.md': SKILL_MD, 'scripts/fix.ps1': 'Restart-Service Spooler' },
}

const STEWARDS = {
  enabled: true,
  stewards: [{ id: 'custom_printer', title: 'Printer doctor', tools: ['powershell_exec', 'skill_read'] }],
} as unknown as StewardsResponse

function mockApi(routes: Record<string, unknown> = {}) {
  const { content: _content, ...summary } = RECORD
  const table: Record<string, unknown> = {
    '/api/stewards': STEWARDS,
    '/api/skills': { skills: [summary], limits: {} } as unknown as SkillsResponse,
    '/api/skills/printer-spooler': RECORD,
    ...routes,
  }
  apiGetMock.mockImplementation((path: string) => {
    const hit = table[path]
    if (hit === undefined) return Promise.reject(new ApiError(`${path} -> 404`, 404))
    return Promise.resolve(hit)
  })
}

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/stewards/skills" element={<SkillsView />} />
          <Route path="/stewards/skills/:skill" element={<SkillsView />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  for (const m of [apiGetMock, apiPostMock, apiPutMock, apiDeleteMock]) m.mockReset()
})

describe('the skills list', () => {
  it('shows each skill with its files and the stewards that use it', async () => {
    mockApi()
    renderAt('/stewards/skills')
    expect(await screen.findByRole('link', { name: 'printer-spooler' })).toBeInTheDocument()
    expect(screen.getByText('Fix the print spooler.')).toBeInTheDocument()
    expect(await screen.findByText('Printer doctor')).toBeInTheDocument()
    expect(screen.getByText('Imported')).toBeInTheDocument()
  })

  it('imports a zip, and asks before it replaces a skill of the same name', async () => {
    mockApi()
    apiPostMock
      .mockRejectedValueOnce(new ApiError('a skill printer-spooler already exists', 409))
      .mockResolvedValueOnce({ ...RECORD, affected: [], skipped: ['logo.png'] })
    renderAt('/stewards/skills')
    await screen.findByRole('link', { name: 'printer-spooler' })

    const file = new File(['PK'], 'printer-spooler.zip', { type: 'application/zip' })
    fireEvent.change(screen.getByLabelText('Skill folder as .zip'), { target: { files: [file] } })
    await screen.findByText(/already exists\. Replace it/)
    expect(apiPostMock.mock.calls[0][1]).toEqual({ zip: btoa('PK'), overwrite: false })

    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(apiPostMock).toHaveBeenCalledTimes(2))
    expect(apiPostMock.mock.calls[1]).toEqual(['/api/skills/import', { zip: btoa('PK'), overwrite: true }])
    expect(await screen.findByText(/Left out \(links, binary files\): logo\.png/)).toBeInTheDocument()
  })
})

describe('one skill', () => {
  it('edits a file and saves every file, then says what it did to the stewards using it', async () => {
    mockApi()
    apiPutMock.mockResolvedValue({ ...RECORD, affected: ['custom_printer'] })
    renderAt('/stewards/skills/printer-spooler')
    expect(await screen.findByLabelText('Content of SKILL.md')).toHaveValue(SKILL_MD)
    expect(await screen.findByText('can run its scripts')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'scripts/fix.ps1' }))
    fireEvent.change(screen.getByLabelText('Content of scripts/fix.ps1'), { target: { value: 'Get-Printer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(apiPutMock).toHaveBeenCalledTimes(1))
    expect(apiPutMock).toHaveBeenCalledWith('/api/skills/printer-spooler', {
      files: { 'SKILL.md': SKILL_MD, 'scripts/fix.ps1': 'Get-Printer' },
    })
  })

  it('starts a new skill from the template and shows the field errors of a refused save', async () => {
    mockApi()
    apiPostMock.mockRejectedValue(
      new ApiError('the skill is not valid', 400, undefined, {
        errors: [{ field: 'name', error: 'new is reserved; choose another name' }],
      }),
    )
    renderAt('/stewards/skills/new')
    expect(await screen.findByLabelText('Content of SKILL.md')).toHaveValue(SKILL_TEMPLATE)
    fireEvent.change(screen.getByLabelText('New file path'), { target: { value: 'reference/notes.md' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByLabelText('Content of reference/notes.md')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('name: new is reserved; choose another name')).toBeInTheDocument()
    expect(apiPostMock).toHaveBeenCalledWith('/api/skills', {
      files: { 'SKILL.md': SKILL_TEMPLATE, 'reference/notes.md': '' },
    })
  })

  it('says in plain words what a save does to stewards that may make changes', () => {
    expect(affectedNote([], (id) => id)).toBeNull()
    expect(affectedNote(['a'], () => 'Printer doctor')).toMatch(/only reports what it would do/)
  })
})

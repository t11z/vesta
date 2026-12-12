import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadSnapshot } from '../../../test/contractFixtures'
import type { PowerSection } from '../types'

vi.mock('../../../api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const { default: PowerBody } = await import('./PowerBody')
const { default: SectionBody } = await import('../SectionBody')
const { api } = await import('../../../api/client')

const WINDOWS = loadSnapshot('telemetry_snapshot.json')
const LINUX = loadSnapshot('telemetry_snapshot_linux.json')
const POWER = WINDOWS.power as PowerSection

function asRole(role: 'user' | 'operator') {
  vi.mocked(api.get).mockImplementation((path: string) =>
    Promise.resolve(path === '/api/me' ? { user_id: 'u', username: 'x', role, hosts: [] } : {}),
  )
}

function show(power: PowerSection) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PowerBody agentId="pc-1" power={power} />
    </QueryClientProvider>,
  )
}

afterEach(() => vi.clearAllMocks())

describe('PowerBody', () => {
  it('draws hibernation on the idle timeline counted from entering sleep', () => {
    asRole('operator')
    show(POWER)
    const timeline = screen.getByRole('list', { name: 'After the last input' })
    // ac: screen 10 min, sleep 30 min, hibernate 60 min into sleep → 1 h 30 min after input.
    expect(timeline.textContent).toContain('Screen off10 min')
    expect(timeline.textContent).toContain('Sleep30 min')
    expect(timeline.textContent).toContain('Hibernate1 h 30 min')
    expect(timeline.textContent).toContain('1 h into sleep')
  })

  it('applies only the changed timer in one power_set', async () => {
    asRole('operator')
    vi.mocked(api.post).mockResolvedValue({ ok: true, result: { ok: true, power: POWER } })
    show(POWER)
    const apply = screen.getByRole('button', { name: 'Apply' })
    expect(apply).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Sleep after'), { target: { value: '3600' } })
    fireEvent.click(apply)
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/api/agent/pc-1/power/power_set', { ac: { sleep_s: 3600 } }),
    )
  })

  it('offers no sleep value under the agent’s floor', () => {
    asRole('operator')
    show(POWER)
    const values = Array.from((screen.getByLabelText('Sleep after') as HTMLSelectElement).options).map((o) =>
      Number(o.value),
    )
    expect(values.filter((v) => v > 0 && v < 600)).toEqual([])
  })

  it('asks before turning hibernation off and says it takes fast startup along', async () => {
    asRole('operator')
    vi.mocked(api.post).mockResolvedValue({ ok: true, result: { ok: true, power: POWER } })
    show(POWER)
    expect(screen.getByText(/also turns off fast startup/)).toBeInTheDocument()
    const hibernate = screen.getByRole('checkbox', { name: 'Hibernation' })
    await waitFor(() => expect(hibernate).toBeEnabled())
    fireEvent.click(hibernate)
    expect(api.post).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/api/agent/pc-1/power/power_features_set', { hibernate: false }),
    )
  })

  it('locks the switches for a scoped user, who may still change the timers', async () => {
    asRole('user')
    show(POWER)
    expect(await screen.findByText('Changing these needs the operator role.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Hibernation' })).toBeDisabled()
    expect(screen.getByLabelText('Sleep after')).toBeEnabled()
  })

  it('hides the hibernate timer on Modern Standby and says why', () => {
    asRole('operator')
    show({
      ...POWER,
      capabilities: { ...POWER.capabilities!, modern_standby: true, s3: false },
      unsupported: { hibernate_after_sleep: 'modern_standby' },
    })
    expect(screen.queryByLabelText('Hibernate after sleeping for')).toBeNull()
    expect(screen.getByText(/Modern Standby/)).toBeInTheDocument()
  })

  it('offers the battery side only with a battery', () => {
    asRole('operator')
    show(POWER)
    expect(screen.queryByRole('group', { name: 'Power source' })).toBeNull()
    show({ ...POWER, dc: { display_off_s: 300, sleep_s: 900, hibernate_after_sleep_s: 1800 } })
    expect(screen.getByRole('group', { name: 'Power source' })).toBeInTheDocument()
  })

  it('shows the Linux stub as unavailable, not as empty controls', () => {
    asRole('operator')
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SectionBody agentId="pc-1" name="power" snapshot={LINUX} />
      </QueryClientProvider>,
    )
    expect(screen.getByText('Not available on this operating system.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
  })
})

import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import Tabs, { tabPanelProps } from './Tabs'

const TABS = [
  { key: 'a', label: 'Alpha', count: 3, mark: 'open' as const },
  { key: 'b', label: 'Beta' },
  { key: 'c', label: 'Gamma', count: 0, mark: 'alert' as const },
] as const

function Harness() {
  const [value, setValue] = useState<'a' | 'b' | 'c'>('a')
  return (
    <>
      <Tabs tabs={TABS} value={value} onChange={setValue} label="Things" idBase="t" />
      <div {...tabPanelProps('t', value)}>panel {value}</div>
    </>
  )
}

describe('Tabs', () => {
  it('names each tab with its count and mark', () => {
    render(<Harness />)
    expect(screen.getByRole('tab', { name: 'Alpha · 3 · waiting on you' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Beta' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'Gamma · 0 · not in effect' })).toBeInTheDocument()
  })

  it('ties the panel to the selected tab', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('tab', { name: 'Beta' }))
    const panel = screen.getByRole('tabpanel')
    expect(panel).toHaveTextContent('panel b')
    expect(panel).toHaveAttribute('aria-labelledby', 't-tab-b')
  })

  it('moves with the arrow keys and wraps, Home and End jump', () => {
    render(<Harness />)
    const list = screen.getByRole('tablist', { name: 'Things' })
    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    expect(screen.getByRole('tab', { name: /Gamma/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /Gamma/ })).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: /Alpha/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(list, { key: 'End' })
    expect(screen.getByRole('tab', { name: /Gamma/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(list, { key: 'Home' })
    expect(screen.getByRole('tab', { name: /Alpha/ })).toHaveAttribute('aria-selected', 'true')
  })
})

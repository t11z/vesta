import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import Avatar, { gravatarUrl } from './Avatar'

const HASH = 'a'.repeat(64)

describe('Avatar', () => {
  it('asks Gravatar for the key at twice the size, with no Gravatar placeholder', () => {
    expect(gravatarUrl(HASH, 28)).toBe(`https://gravatar.com/avatar/${HASH}?s=56&d=404`)
  })

  it('shows the Gravatar over the initials', () => {
    const { container } = render(<Avatar username="thomas" gravatar={HASH} />)

    expect(container.querySelector('img')).toHaveAttribute('src', gravatarUrl(HASH, 28))
    expect(container).toHaveTextContent('TH')
  })

  it('keeps only the initials when Gravatar has no picture or cannot be reached', () => {
    const { container } = render(<Avatar username="thomas" gravatar={HASH} />)

    fireEvent.error(container.querySelector('img') as HTMLImageElement)

    expect(container.querySelector('img')).toBeNull()
    expect(container).toHaveTextContent('TH')
  })

  it('shows the initials alone for an account without an email', () => {
    const { container } = render(<Avatar username="thomas" gravatar={null} />)

    expect(container.querySelector('img')).toBeNull()
    expect(container).toHaveTextContent('TH')
  })
})

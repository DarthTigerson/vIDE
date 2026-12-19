import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ActivityBar, MAX_NESTED_ROWS } from '../ActivityBar'

afterEach(cleanup)

function renderBar(count: number, wide: boolean, onClick = vi.fn()) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: `s${i}`, icon: <i />, label: `Agent ${i}`, onClick }))
  render(
    <ActivityBar
      side="right"
      wide={wide}
      groups={[[{ id: 'p', icon: <i />, title: 'Claude Code', label: 'Parent', active: true, onClick: vi.fn(), nested: { color: '#D97757', rows } }]]}
    />,
  )
}

describe('nested rows', () => {
  it('follow their session and are clickable, wide and narrow', () => {
    for (const wide of [true, false]) {
      const onClick = vi.fn()
      renderBar(2, wide, onClick)
      expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Parent', 'Agent 0', 'Agent 1'])
      fireEvent.click(screen.getByRole('button', { name: 'Agent 1' }))
      expect(onClick).toHaveBeenCalledOnce()
      cleanup()
    }
  })

  it('collapse into a count past the limit', () => {
    renderBar(MAX_NESTED_ROWS + 3, true)
    expect(screen.getAllByRole('button')).toHaveLength(MAX_NESTED_ROWS + 1)
    expect(screen.getByText('+3')).toBeTruthy()
  })

  it('never fold a session away, and say when one needs an answer', () => {
    const subagents = Array.from({ length: MAX_NESTED_ROWS }, (_, i) => ({ id: `s${i}`, icon: <i />, label: `Agent ${i}`, onClick: vi.fn() }))
    const onContextMenu = vi.fn()
    const session = { id: 'codex-1', icon: <i />, label: 'Logo', keep: true, active: true, waiting: true, onClick: vi.fn(), onContextMenu }
    render(
      <ActivityBar
        side="right"
        wide
        groups={[[{ id: 'p', icon: <i />, title: 'Claude Code', label: 'Parent', active: false, onClick: vi.fn(), nested: { color: '#D97757', rows: [...subagents, session] } }]]}
      />,
    )
    const row = screen.getByRole('button', { name: 'Logo, needs your answer' })
    expect(row.getAttribute('aria-current')).toBe('true')
    fireEvent.contextMenu(row)
    expect(onContextMenu).toHaveBeenCalledOnce()
    expect(screen.getByText('+1')).toBeTruthy()
  })
})

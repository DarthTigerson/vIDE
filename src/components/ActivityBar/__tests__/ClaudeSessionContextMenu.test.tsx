import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ClaudeSessionContextMenu } from '../ClaudeSessionContextMenu'

vi.mock('@/lib/nativeViewCover', () => ({ useCoverNativeViews: () => {} }))

const noop = () => {}
const props = {
  x: 10, y: 10, onRename: noop, onContinuePreviousSession: noop, onResumeSession: noop, onRestorePrevious: noop,
  onCompact: noop, onClear: noop, onCloseSession: noop, onCloseAllSessions: noop, onClose: noop,
}

describe('ClaudeSessionContextMenu', () => {
  it('Claude sessions get Continue/Resume/Compact', () => {
    render(<ClaudeSessionContextMenu {...props} kind="claude" />)
    expect(screen.getByText('Continue Last Session')).toBeInTheDocument()
    expect(screen.getByText('Continue a Session…')).toBeInTheDocument()
    expect(screen.getByText('Compact')).toBeInTheDocument()
    expect(screen.queryByText('Restore Previous Conversation')).toBeNull()
  })

  it('a chat can continue the last session, but has no list to pick from', () => {
    render(<ClaudeSessionContextMenu {...props} kind="claude" view="chat" />)
    expect(screen.getByText('Continue Last Session')).toBeInTheDocument()
    expect(screen.queryByText('Continue a Session…')).toBeNull()
  })

  it('Bridge/llama sessions get Restore Previous Conversation and vIDE Compact', () => {
    render(<ClaudeSessionContextMenu {...props} kind="llama:q1" />)
    expect(screen.getByText('Restore Previous Conversation')).toBeInTheDocument()
    expect(screen.queryByText('Continue Last Session')).toBeNull()
    expect(screen.getByText('Compact')).toBeInTheDocument()
    expect(screen.getByText('Clear')).toBeInTheDocument()
  })

  it('terminal sessions get only Rename, Clear and the Close options', () => {
    render(<ClaudeSessionContextMenu {...props} kind="terminal" />)
    for (const gone of ['Continue Last Session', 'Continue a Session…', 'Restore Previous Conversation', 'Compact']) {
      expect(screen.queryByText(gone)).toBeNull()
    }
    expect(screen.getByText('Rename…')).toBeInTheDocument()
    expect(screen.getByText('Clear')).toBeInTheDocument()
    expect(screen.getByText('Close Session')).toBeInTheDocument()
  })
})

describe('ClaudeSessionContextMenu — Close Other Sessions', () => {
  it('shows the row when a handler is given and calls it', () => {
    const onCloseOtherSessions = vi.fn()
    render(<ClaudeSessionContextMenu {...props} kind="claude" onCloseOtherSessions={onCloseOtherSessions} />)
    fireEvent.click(screen.getByText('Close Other Sessions'))
    expect(onCloseOtherSessions).toHaveBeenCalled()
  })

  it('hides the row when there are no other sessions (no handler)', () => {
    render(<ClaudeSessionContextMenu {...props} kind="bridge" />)
    expect(screen.queryByText('Close Other Sessions')).toBeNull()
  })
})

describe('ClaudeSessionContextMenu — Close Sub-agents', () => {
  it('closes them when there are some', () => {
    const onCloseSubAgents = vi.fn()
    render(<ClaudeSessionContextMenu {...props} kind="claude" onCloseSubAgents={onCloseSubAgents} />)
    fireEvent.click(screen.getByText('Close Sub-agents'))
    expect(onCloseSubAgents).toHaveBeenCalledOnce()
  })

  it('stays visible but not clickable when there are none', () => {
    const onClose = vi.fn()
    render(<ClaudeSessionContextMenu {...props} kind="claude" onClose={onClose} onCloseSubAgents={null} />)
    expect(screen.getByText('Close Sub-agents')).toBeDisabled()
    fireEvent.click(screen.getByText('Close Sub-agents'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('is left out for sessions that cannot have any', () => {
    render(<ClaudeSessionContextMenu {...props} kind="codex" />)
    expect(screen.queryByText('Close Sub-agents')).toBeNull()
  })
})

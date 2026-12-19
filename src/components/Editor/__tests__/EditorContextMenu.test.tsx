import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { EditorContextMenu } from '../EditorContextMenu'
import { useClaudeStore } from '@/stores/claudeStore'
import { useInlineEditStore } from '@/stores/inlineEditStore'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'

function fakeEditor() {
  const run = vi.fn()
  const getAction = vi.fn().mockReturnValue({ run })
  const selection = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 5 }
  const getModel = () => ({ getValueLengthInRange: () => 4 })
  return { editor: { getAction, getSelection: () => selection, getModel } as any, run, getAction }
}

afterEach(() => {
  cleanup()
})

describe('EditorContextMenu', () => {
  it('always shows Change All Occurrences, with its ⌘F2 hint', () => {
    const { editor } = fakeEditor()
    render(<EditorContextMenu x={10} y={10} editor={editor} getText={() => 'code'} onClose={() => {}} />)
    expect(screen.getByText('Change All Occurrences')).toBeInTheDocument()
    // The exact hint text is platform-dependent (⌘F2 vs Ctrl+F2) - just
    // confirm it renders as a key chip, not bare unstyled text.
    const hint = screen.getByText(/F2$/).closest('kbd')
    expect(hint).not.toBeNull()
  })

  it('always shows Cut, Copy, and Paste', () => {
    const { editor } = fakeEditor()
    render(<EditorContextMenu x={10} y={10} editor={editor} getText={() => 'code'} onClose={() => {}} />)
    expect(screen.getByText('Cut')).toBeInTheDocument()
    expect(screen.getByText('Copy')).toBeInTheDocument()
    expect(screen.getByText('Paste')).toBeInTheDocument()
  })

  it('no longer shows Command Palette (superseded by the Action Palette, which now includes editor commands)', () => {
    const { editor } = fakeEditor()
    render(<EditorContextMenu x={10} y={10} editor={editor} getText={() => 'code'} onClose={() => {}} />)
    expect(screen.queryByText('Command Palette')).not.toBeInTheDocument()
  })

  it('runs the matching Monaco action and closes on click', () => {
    const { editor, getAction, run } = fakeEditor()
    const onClose = vi.fn()
    render(<EditorContextMenu x={10} y={10} editor={editor} getText={() => 'code'} onClose={onClose} />)

    fireEvent.click(screen.getByText('Copy'))

    expect(getAction).toHaveBeenCalledWith('editor.action.clipboardCopyAction')
    expect(run).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('closes on Escape and on an outside click', () => {
    const { editor } = fakeEditor()
    const onClose = vi.fn()
    render(<EditorContextMenu x={10} y={10} editor={editor} getText={() => 'code'} onClose={onClose} />)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.click(window)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('EditorContextMenu on highlighted code', () => {
  const sendSelection = vi.fn()
  const explainSelection = vi.fn()
  const setSession = (kind: string | null) => useClaudeStore.setState({
    instances: kind ? [{ id: 's', kind }] as any : [], activeInstanceId: kind ? 's' : null, busyByInstance: {}, waitingByInstance: {}, sendSelection, explainSelection,
  } as any)
  const open = (text: string | null = 'code') => {
    const onClose = vi.fn()
    const { editor } = fakeEditor()
    render(<EditorContextMenu x={10} y={10} editor={editor} getText={() => text} onClose={onClose} />)
    return { editor, onClose }
  }
  const row = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name })

  const greyed = (name: string) => row(name)!.getAttribute('aria-disabled') === 'true'

  beforeEach(() => {
    vi.clearAllMocks()
    useInlineEditStore.getState().reset()
    useInlineEditSettingsStore.setState({ enabled: true })
    setSession('claude')
  })

  it('has the three as icons first, and each does its job', () => {
    const { editor, onClose } = open()
    expect(screen.getAllByRole('button').slice(0, 3).map((b) => b.getAttribute('aria-label'))).toEqual(['Send to Claude Code', 'Inline Edit', 'Explain'])
    fireEvent.click(row('Send to Claude Code')!)
    expect(sendSelection).toHaveBeenCalledWith('code')
    fireEvent.click(row('Explain')!)
    expect(explainSelection).toHaveBeenCalledWith('code')
    fireEvent.click(row('Inline Edit')!)
    expect(useInlineEditStore.getState()).toMatchObject({ status: 'prompting', owner: editor })
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('greys out sending and explaining with nothing highlighted', () => {
    open(null)
    expect([greyed('Send to Claude Code'), greyed('Explain'), greyed('Inline Edit')]).toEqual([true, true, false])
  })

  it('greys out Explain while the model runs', () => {
    useClaudeStore.setState({ busyByInstance: { s: true } } as any)
    open()
    expect([greyed('Send to Claude Code'), greyed('Explain')]).toEqual([false, true])
  })

  it('leaves out what is not available', () => {
    setSession(null)
    useInlineEditSettingsStore.setState({ enabled: false })
    open()
    expect(screen.getAllByRole('button')[0].textContent).toContain('Change All Occurrences')
  })
})

/// <reference types="@testing-library/jest-dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SelectionBar } from '../SelectionBar'
import { attachSelectionBar, placeSelectionBar } from '../selectionBarAnchor'
import { useClaudeStore } from '@/stores/claudeStore'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { useBridgeStore } from '@/stores/bridgeStore'

const view = { left: 50, right: 600, height: 400 }
const anchor = { top: 100, bottom: 160, right: 300, view }

describe('placeSelectionBar', () => {
  it('sits above the code, ending where the longest line ends', () => {
    expect(placeSelectionBar(anchor, 75)).toEqual({ top: 60, right: 300 })
  })
  it('goes below without room above, and inside when there is none at all', () => {
    expect(placeSelectionBar({ ...anchor, top: 8, bottom: 30 }, 75).top).toBe(34)
    expect(placeSelectionBar({ ...anchor, top: -1, bottom: 400 }, 75).top).toBe(4)
  })
  it('stays within the code area', () => {
    expect(placeSelectionBar({ ...anchor, right: 900 }, 75).right).toBe(600)
    expect(placeSelectionBar({ ...anchor, right: 60 }, 75).right).toBe(125)
  })
})

describe('attachSelectionBar', () => {
  function fakeEditor(text: string) {
    const on: Record<string, (e?: any) => void> = {}
    const editor: any = new Proxy({
      getSelection: () => ({ startLineNumber: 2, endLineNumber: 4, endColumn: 1, getStartPosition: () => ({ lineNumber: 2, column: 1 }) }),
      getModel: () => ({ getValueInRange: () => text, getLineMaxColumn: (l: number) => l * 10 }),
      getLayoutInfo: () => ({ contentLeft: 50, contentWidth: 550, height: 400 }),
      getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: 20 }],
      getScrolledVisiblePosition: ({ lineNumber, column }: any) => ({ top: lineNumber * 20, left: 50 + column, height: 20 }),
    } as any, { get: (t, k: string) => t[k] ?? ((cb: any) => { on[k] = cb }) })
    const onChange = vi.fn()
    attachSelectionBar(editor, onChange)
    return { on, onChange }
  }
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows after the mouse is released, even outside the editor', () => {
    const { on, onChange } = fakeEditor('code')
    on.onMouseDown({ event: { leftButton: true } })
    on.onDidChangeCursorSelection()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.mouseUp(document.body)
    vi.runAllTimers()
    // Line 4 is only selected up to its start, so line 3 is the last one.
    expect(onChange).toHaveBeenLastCalledWith({ top: 40, bottom: 80, right: 80, view: { left: 50, right: 600, height: 400 } })
  })

  it.each(['onDidChangeCursorSelection', 'onDidScrollChange', 'onDidChangeModelContent', 'onDidBlurEditorWidget', 'onMouseDown'])('hides on %s', (event) => {
    const { on, onChange } = fakeEditor('code')
    on.onMouseDown({ event: { leftButton: true } })
    fireEvent.mouseUp(document.body)
    vi.runAllTimers()
    on[event]({ event: {} })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('does not show for an empty selection, a right click or the keyboard', () => {
    const empty = fakeEditor('  \n')
    empty.on.onMouseDown({ event: { leftButton: true } })
    fireEvent.mouseUp(document.body)
    const right = fakeEditor('code')
    right.on.onMouseDown({ event: { leftButton: false } })
    right.on.onDidChangeCursorSelection()
    fireEvent.mouseUp(document.body)
    vi.runAllTimers()
    expect(empty.onChange).not.toHaveBeenCalled()
    expect(right.onChange).not.toHaveBeenCalled()
  })
})

describe('SelectionBar', () => {
  const onDone = vi.fn()
  const onInlineEdit = vi.fn()
  const labels = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
  function setup(kind: string | null, state = {}, tooLong = false) {
    useClaudeStore.setState({
      instances: kind ? [{ id: 's1', kind, hue: '#D97757' } as any] : [], activeInstanceId: kind ? 's1' : '',
      pendingInjection: null, injectionFollowUp: null, busyByInstance: {}, waitingByInstance: {}, ...state,
    })
    render(<SelectionBar anchor={anchor} getText={() => 'In a.ts (line 1): x'} inlineEditTooLong={tooLong} onInlineEdit={onInlineEdit} onDone={onDone} />)
  }
  beforeEach(() => { onDone.mockClear(); onInlineEdit.mockClear(); useInlineEditSettingsStore.setState({ enabled: true }); useBridgeStore.setState({ conversations: {} }) })
  afterEach(cleanup)

  it('Send pastes the code for the active model without sending it', () => {
    setup('codex')
    fireEvent.click(screen.getByRole('button', { name: 'Send to Codex' }))
    expect(useClaudeStore.getState()).toMatchObject({ pendingInjection: 'In a.ts (line 1): x', injectionFollowUp: null, chatVisible: true })
    expect(onDone).toHaveBeenCalled()
  })

  it('Explain asks straight away', () => {
    setup('claude')
    fireEvent.click(screen.getByRole('button', { name: 'Explain' }))
    expect(useClaudeStore.getState()).toMatchObject({ pendingInjection: 'Explain this code. In a.ts (line 1): x', injectionFollowUp: { submit: true } })
  })

  it.each([
    ['Claude works', 'claude', () => ({ busyByInstance: { s1: true } })],
    ['Codex waits for approval', 'codex', () => ({ waitingByInstance: { s1: true } })],
    ['Bridge replies', 'bridge', () => { useBridgeStore.setState({ conversations: { s1: { streaming: true } as any } }); return {} }],
    ['llama replies', 'llama:m', () => { useBridgeStore.setState({ conversations: { s1: { streaming: true } as any } }); return {} }],
  ])('Explain is off while %s; Send stays on', (_n, kind, state) => {
    setup(kind, state())
    fireEvent.click(screen.getByRole('button', { name: 'Explain' }))
    expect(useClaudeStore.getState().pendingInjection).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Send to/ }))
    expect(useClaudeStore.getState().pendingInjection).not.toBeNull()
  })

  it('puts Inline Edit next to Send, also while the model works', () => {
    setup('claude', { busyByInstance: { s1: true } })
    expect(labels()).toEqual(['Send to Claude Code', 'Inline Edit', 'Explain'])
    fireEvent.click(screen.getByRole('button', { name: 'Inline Edit' }))
    expect(onInlineEdit).toHaveBeenCalledOnce()
    expect(onDone).toHaveBeenCalled()
    expect(useClaudeStore.getState().pendingInjection).toBeNull()
  })

  it('greys Inline Edit out for too much code', () => {
    setup('claude', {}, true)
    const button = screen.getByRole('button', { name: 'Inline Edit' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(button)
    expect(onInlineEdit).not.toHaveBeenCalled()
  })

  it('offers Inline Edit without a session, and nothing at all once that is off', () => {
    setup(null)
    expect(labels()).toEqual(['Inline Edit'])
    cleanup()
    useInlineEditSettingsStore.setState({ enabled: false })
    setup('claude')
    expect(labels()).toEqual(['Send to Claude Code', 'Explain'])
    cleanup()
    setup(null)
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  it('has no Explain for a plain terminal', () => {
    setup('terminal')
    expect(labels()).toEqual(['Send to Terminal', 'Inline Edit'])
  })
})

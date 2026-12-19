import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, waitFor, act, screen } from '@testing-library/react'
import { FitAddon } from '@xterm/addon-fit'
import { Chat } from '../Chat'

// The panels fetch usage over IPC; only whether Chat mounts them matters here.
vi.mock('@/components/UsagePanel/UsagePanel', () => ({ UsagePanel: () => <div>usage-panel</div> }))
import { useFileStore } from '@/stores/fileStore'
import { useClaudeStore } from '@/stores/claudeStore'
import { SHIFT_ENTER_SEQUENCE } from '../shiftEnterSequence'
import { BRACKETED_PASTE_START, BRACKETED_PASTE_END } from '@/lib/sendSelectionToAssistant'
import { useInstanceFontSizeStore } from '@/stores/instanceFontSizeStore'
import { useFontSizeStore } from '@/stores/fontSizeStore'
import { useBridgeStore } from '@/stores/bridgeStore'
import { useLlamaModelsStore, defaultLlamaModelConfig } from '@/stores/llamaModelsStore'

const TEST_INSTANCE_ID = 'test-instance-1'

// jsdom has no layout. Mimic the one fact the fit code relies on: an element
// has a width unless something above it is display:none.
let panelWidth = 400
beforeEach(() => {
  panelWidth = 400
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    for (let el: HTMLElement | null = this; el; el = el.parentElement) {
      if (el.style.display === 'none') return 0
    }
    return panelWidth
  })
  ;(global as any).window.api = {
    ...(global as any).window.api,
    claudeSpawn: vi.fn(),
    claudeWrite: vi.fn(),
    claudeResize: vi.fn(),
    claudeKill: vi.fn(),
    onClaudeData: vi.fn(() => () => {}),
    bridgeSend: vi.fn(),
    bridgeCancel: vi.fn(),
    onBridgeEvent: vi.fn(() => () => {}),
  }
  useFileStore.setState({ projectRoot: '/project' })
  useClaudeStore.setState({
    instances: [{ id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' }],
    activeInstanceId: TEST_INSTANCE_ID,
    restartToken: 0,
    pendingInjection: null,
    focusToken: 0,
    usageOpen: false,
    costOpen: false,
  })
  useInstanceFontSizeStore.getState().resetAll()
  useBridgeStore.setState({ conversations: {} })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useFileStore.setState({ projectRoot: null })
  useInstanceFontSizeStore.getState().resetAll()
})

describe('Chat (claude terminal)', () => {
  it('sends the ESC+CR sequence, not a plain CR, when Shift+Enter is pressed in the terminal', async () => {
    const { container } = render(<Chat />)

    const textarea = await waitFor(() => {
      const el = container.querySelector('.xterm-helper-textarea')
      if (!el) throw new Error('xterm helper textarea not mounted yet')
      return el as HTMLTextAreaElement
    })

    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })
    textarea.dispatchEvent(event)

    // Must be prevented: xterm's own _keyDown short-circuits before calling its
    // usual cancel()/preventDefault() once a custom handler returns false, so
    // without an explicit preventDefault() here the browser still inserts a
    // literal newline into xterm's textarea — which xterm's input handling then
    // forwards to the PTY as a stray extra keystroke, submitting anyway.
    expect(event.defaultPrevented).toBe(true)

    const writeMock = (window.api as any).claudeWrite as ReturnType<typeof vi.fn>
    expect(writeMock).toHaveBeenCalledWith(TEST_INSTANCE_ID, SHIFT_ENTER_SEQUENCE)
    expect(writeMock).not.toHaveBeenCalledWith(TEST_INSTANCE_ID, '\r')
    expect(writeMock).toHaveBeenCalledTimes(1)
  })

  it('lets plain Enter fall through to xterm instead of intercepting it', async () => {
    const { container } = render(<Chat />)

    const textarea = await waitFor(() => {
      const el = container.querySelector('.xterm-helper-textarea')
      if (!el) throw new Error('xterm helper textarea not mounted yet')
      return el as HTMLTextAreaElement
    })

    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: false, bubbles: true, cancelable: true })
    textarea.dispatchEvent(event)

    // Our handler must not have called preventDefault/stopped this event — that's
    // how it signals xterm to fall back to its own default Enter handling.
    expect(event.defaultPrevented).toBe(false)
    const writeMock = (window.api as any).claudeWrite as ReturnType<typeof vi.fn>
    expect(writeMock).not.toHaveBeenCalledWith(TEST_INSTANCE_ID, SHIFT_ENTER_SEQUENCE)
  })

  it('writes a bracketed-paste-wrapped injection to the active assistant and focuses the terminal', async () => {
    const { container } = render(<Chat />)
    await waitFor(() => {
      if (!container.querySelector('.xterm-helper-textarea')) throw new Error('xterm helper textarea not mounted yet')
    })

    act(() => {
      useClaudeStore.getState().sendSelection('In src/foo.ts (line 1):\n```ts\ncode\n```')
    })

    const writeMock = (window.api as any).claudeWrite as ReturnType<typeof vi.fn>
    expect(writeMock).toHaveBeenCalledWith(
      TEST_INSTANCE_ID,
      `${BRACKETED_PASTE_START}In src/foo.ts (line 1):\n\`\`\`ts\ncode\n\`\`\`${BRACKETED_PASTE_END}`
    )
    expect(useClaudeStore.getState().pendingInjection).toBeNull()
  })

  it('does not write anything for a bare focusChat() with no pending injection', async () => {
    const { container } = render(<Chat />)
    await waitFor(() => {
      if (!container.querySelector('.xterm-helper-textarea')) throw new Error('xterm helper textarea not mounted yet')
    })

    act(() => {
      useClaudeStore.getState().focusChat()
    })

    const writeMock = (window.api as any).claudeWrite as ReturnType<typeof vi.fn>
    expect(writeMock).not.toHaveBeenCalled()
  })

  it('zooms only the focused panel on unshifted CmdOrCtrl+=, leaving the global font size untouched', async () => {
    const { container } = render(<Chat />)
    const textarea = await waitFor(() => {
      const el = container.querySelector('.xterm-helper-textarea')
      if (!el) throw new Error('xterm helper textarea not mounted yet')
      return el as HTMLTextAreaElement
    })

    const globalSizeBefore = useFontSizeStore.getState().fontSize
    const event = new KeyboardEvent('keydown', { key: '=', metaKey: true, bubbles: true, cancelable: true })
    act(() => { textarea.dispatchEvent(event) })

    expect(useInstanceFontSizeStore.getState().overrides[TEST_INSTANCE_ID]).toBe(globalSizeBefore + 1)
    expect(useFontSizeStore.getState().fontSize).toBe(globalSizeBefore)
  })

  it('resets only the focused panel zoom on unshifted CmdOrCtrl+0', async () => {
    useInstanceFontSizeStore.setState({ overrides: { [TEST_INSTANCE_ID]: 20 } })
    const { container } = render(<Chat />)
    const textarea = await waitFor(() => {
      const el = container.querySelector('.xterm-helper-textarea')
      if (!el) throw new Error('xterm helper textarea not mounted yet')
      return el as HTMLTextAreaElement
    })

    const event = new KeyboardEvent('keydown', { key: '0', metaKey: true, bubbles: true, cancelable: true })
    act(() => { textarea.dispatchEvent(event) })

    expect(useInstanceFontSizeStore.getState().overrides[TEST_INSTANCE_ID]).toBeUndefined()
  })

  it('lets shifted CmdOrCtrl+Shift+= (the global zoom shortcut) pass through unhandled', async () => {
    const { container } = render(<Chat />)
    const textarea = await waitFor(() => {
      const el = container.querySelector('.xterm-helper-textarea')
      if (!el) throw new Error('xterm helper textarea not mounted yet')
      return el as HTMLTextAreaElement
    })

    const event = new KeyboardEvent('keydown', { key: '+', metaKey: true, shiftKey: true, bubbles: true, cancelable: true })
    act(() => { textarea.dispatchEvent(event) })

    expect(event.defaultPrevented).toBe(false)
    expect(useInstanceFontSizeStore.getState().overrides[TEST_INSTANCE_ID]).toBeUndefined()
  })

  it('relays a resize to the PTY when the global font size changes, so the CLI redraws for its actual grid', async () => {
    const { container } = render(<Chat />)
    await waitFor(() => {
      if (!container.querySelector('.xterm-helper-textarea')) throw new Error('xterm helper textarea not mounted yet')
    })

    const resizeMock = (window.api as any).claudeResize as ReturnType<typeof vi.fn>
    resizeMock.mockClear()

    act(() => { useFontSizeStore.getState().decrease() })

    expect(resizeMock).toHaveBeenCalledWith(TEST_INSTANCE_ID, expect.any(Number), expect.any(Number))
  })

  it('relays a resize to the PTY when a per-panel zoom override changes', async () => {
    const { container } = render(<Chat />)
    await waitFor(() => {
      if (!container.querySelector('.xterm-helper-textarea')) throw new Error('xterm helper textarea not mounted yet')
    })

    const resizeMock = (window.api as any).claudeResize as ReturnType<typeof vi.fn>
    resizeMock.mockClear()

    act(() => { useInstanceFontSizeStore.getState().decrease(TEST_INSTANCE_ID) })

    expect(resizeMock).toHaveBeenCalledWith(TEST_INSTANCE_ID, expect.any(Number), expect.any(Number))
  })

  it('measures a background session against the real panel, not its hidden host', async () => {
    useClaudeStore.setState({
      instances: [
        { id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' },
        { id: 'background', kind: 'claude', hue: '#D97757' },
      ],
    })
    const hiddenDuringFit: boolean[] = []
    vi.spyOn(FitAddon.prototype, 'fit').mockImplementation(function (this: any) {
      hiddenDuringFit.push(this._terminal.element.parentElement.style.display === 'none')
    })
    const { container } = render(<Chat />)
    act(() => useFontSizeStore.getState().increase())

    expect(hiddenDuringFit.length).toBeGreaterThan(0)
    expect(hiddenDuringFit).not.toContain(true)
    expect((window.api as any).claudeResize).toHaveBeenCalledWith('background', expect.any(Number), expect.any(Number))
    const hosts = [...container.querySelectorAll<HTMLElement>('.xterm')].map((el) => el.parentElement!.style.display)
    expect(hosts).toEqual(['block', 'none'])
  })

  it('never resizes the PTY while the panel is collapsed', async () => {
    panelWidth = 0
    render(<Chat />)
    act(() => useFontSizeStore.getState().increase())
    await new Promise((r) => requestAnimationFrame(r))
    expect((window.api as any).claudeResize).not.toHaveBeenCalled()
  })

  it('never resizes the PTY while a Bridge session hides the Claude terminals', async () => {
    useClaudeStore.setState({
      instances: [
        { id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' },
        { id: 'bridge-1', kind: 'bridge', hue: '#D97757' },
      ],
      activeInstanceId: 'bridge-1',
    })
    render(<Chat />)
    act(() => useFontSizeStore.getState().increase())
    expect((window.api as any).claudeResize).not.toHaveBeenCalled()
  })

  it('mounts and spawns a terminal for every instance in the list, not just the active one', async () => {
    const secondId = 'test-instance-2'
    useClaudeStore.setState({
      instances: [
        { id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' },
        { id: secondId, kind: 'claude', hue: '#5B9BD5' },
      ],
      activeInstanceId: TEST_INSTANCE_ID,
    })
    render(<Chat />)
    const spawnMock = (window.api as any).claudeSpawn as ReturnType<typeof vi.fn>
    await waitFor(() => {
      expect(spawnMock).toHaveBeenCalledWith('/project', TEST_INSTANCE_ID, undefined, 'claude', false)
      expect(spawnMock).toHaveBeenCalledWith('/project', secondId, undefined, 'claude', false)
    })
  })

  it('switches the visible terminal when activeInstanceId changes, without cross-writing to the inactive one', async () => {
    const secondId = 'test-instance-2'
    useClaudeStore.setState({
      instances: [
        { id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' },
        { id: secondId, kind: 'claude', hue: '#5B9BD5' },
      ],
      activeInstanceId: secondId,
    })
    const { container } = render(<Chat />)
    await waitFor(() => {
      if (!container.querySelector('.xterm-helper-textarea')) throw new Error('xterm helper textarea not mounted yet')
    })

    act(() => {
      useClaudeStore.getState().sendSelection('hello')
    })

    const writeMock = (window.api as any).claudeWrite as ReturnType<typeof vi.fn>
    expect(writeMock).toHaveBeenCalledWith(secondId, expect.stringContaining('hello'))
    expect(writeMock).not.toHaveBeenCalledWith(TEST_INSTANCE_ID, expect.anything())
  })

  it('tears down a terminal when its instance is removed from the list, and does not leave it covering the active one', async () => {
    const secondId = 'test-instance-2'
    useClaudeStore.setState({
      instances: [
        { id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' },
        { id: secondId, kind: 'claude', hue: '#5B9BD5' },
      ],
      activeInstanceId: TEST_INSTANCE_ID,
    })
    const { container } = render(<Chat />)
    const killMock = (window.api as any).claudeKill as ReturnType<typeof vi.fn>
    await waitFor(() => {
      // both terminals mounted (2 xterm helper textareas)
      expect(container.querySelectorAll('.xterm-helper-textarea').length).toBe(2)
    })

    // Close the ACTIVE instance and switch to the remaining one, exactly as
    // claudeStore.closeInstance() does in one atomic update.
    act(() => {
      useClaudeStore.setState({
        instances: [{ id: secondId, kind: 'claude', hue: '#5B9BD5' }],
        activeInstanceId: secondId,
      })
    })

    await waitFor(() => {
      // the closed instance's terminal is gone entirely, not just hidden
      expect(container.querySelectorAll('.xterm-helper-textarea').length).toBe(1)
    })
    expect(killMock).toHaveBeenCalledWith(TEST_INSTANCE_ID)
  })

  it('tears down the last terminal when every instance is closed, without crashing', async () => {
    const { container } = render(<Chat />)
    await waitFor(() => {
      expect(container.querySelectorAll('.xterm-helper-textarea').length).toBe(1)
    })

    // closeAllInstances() leaves nothing behind and no active id.
    act(() => {
      useClaudeStore.setState({ instances: [], activeInstanceId: '' })
    })

    await waitFor(() => {
      expect(container.querySelectorAll('.xterm-helper-textarea').length).toBe(0)
    })
    const killMock = (window.api as any).claudeKill as ReturnType<typeof vi.fn>
    expect(killMock).toHaveBeenCalledWith(TEST_INSTANCE_ID)
  })

  it('renders BridgeChat for an active Bridge session and keeps Claude terminals hidden', () => {
    useBridgeStore.getState().openConversation('b1', false)
    useClaudeStore.setState({
      instances: [{ id: TEST_INSTANCE_ID, kind: 'claude', hue: '#D97757' }, { id: 'b1', kind: 'bridge', hue: '#5B9BD5' }],
      activeInstanceId: 'b1',
    })
    render(<Chat />)
    expect(screen.getByPlaceholderText('Message Bridge…')).toBeInTheDocument()
  })

  it('shows model-unavailable for a missing llama model', () => {
    useLlamaModelsStore.setState({ models: [] })
    useBridgeStore.getState().openConversation('l1', false)
    useClaudeStore.setState({ instances: [{ id: 'l1', kind: 'llama:gone', hue: '#5B9BD5' }], activeInstanceId: 'l1' })
    render(<Chat />)
    expect(screen.getByText(/Model not available/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('shows model-unavailable (input disabled) for a saved llama session whose model was disabled', () => {
    useLlamaModelsStore.setState({ models: [{ ...defaultLlamaModelConfig(), id: 'off', displayName: 'Off model', enabled: false }] })
    useBridgeStore.getState().openConversation('l2', false)
    useClaudeStore.setState({ instances: [{ id: 'l2', kind: 'llama:off', hue: '#5B9BD5' }], activeInstanceId: 'l2' })
    render(<Chat />)
    expect(screen.getByText(/Model not available/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('shows Usage under a Bridge session too', () => {
    useBridgeStore.getState().openConversation('b1', false)
    useClaudeStore.setState({ instances: [{ id: 'b1', kind: 'bridge', hue: '#5B9BD5' }], activeInstanceId: 'b1', usageOpen: true })
    render(<Chat />)
    expect(screen.getByText('usage-panel')).toBeInTheDocument()
  })
})

describe('Chat session title capture', () => {
  it('records Claude Code\'s OSC terminal title as the instance title', async () => {
    let feed: (source: string, data: string) => void = () => {}
    ;(window.api as any).onClaudeData = vi.fn((cb: typeof feed) => { feed = cb; return () => {} })
    useClaudeStore.setState({ titleByInstance: {} })
    render(<Chat />)

    await waitFor(() => expect((window.api as any).onClaudeData).toHaveBeenCalled())
    act(() => feed(TEST_INSTANCE_ID, '\x1b]0;✳ Fix redis cache key\x07'))

    await waitFor(() =>
      expect(useClaudeStore.getState().titleByInstance[TEST_INSTANCE_ID]).toBe('Fix redis cache key'),
    )
  })
})

describe('Chat terminal sessions', () => {
  beforeEach(() => {
    ;(global as any).window.api = {
      ...(global as any).window.api,
      termSpawn: vi.fn(() => Promise.resolve()),
      termWrite: vi.fn(),
      termResize: vi.fn(),
      termKill: vi.fn(),
      onTermData: vi.fn(() => () => {}),
      onTermExit: vi.fn(() => () => {}),
    }
    useClaudeStore.setState({ instances: [{ id: 't1', kind: 'terminal', hue: '#5B9BD5' }], activeInstanceId: 't1' })
  })

  it('spawns a plain shell in the project folder and no Claude CLI', async () => {
    render(<Chat />)
    await waitFor(() => expect((window.api as any).termSpawn).toHaveBeenCalledWith('t1', '/project'))
    expect(window.api.claudeSpawn).not.toHaveBeenCalled()
  })

  it('pastes a sent selection at the prompt without running it', async () => {
    render(<Chat />)
    act(() => useClaudeStore.getState().sendSelection('ls -la'))
    await waitFor(() =>
      expect((window.api as any).termWrite).toHaveBeenCalledWith('t1', `${BRACKETED_PASTE_START}ls -la${BRACKETED_PASTE_END}`),
    )
    expect(useClaudeStore.getState().pendingInjection).toBeNull()
  })

  it('kills the shell once the session is closed', async () => {
    // A fresh id: TerminalTab keeps live xterms in a module-level map, so 't1'
    // would just be reattached from the tests above.
    useClaudeStore.setState({ instances: [{ id: 't-close', kind: 'terminal', hue: '#5B9BD5' }], activeInstanceId: 't-close' })
    const { unmount } = render(<Chat />)
    await waitFor(() => expect((window.api as any).termSpawn).toHaveBeenCalledWith('t-close', '/project'))
    useClaudeStore.setState({ instances: [] })
    unmount()
    expect((window.api as any).termKill).toHaveBeenCalledWith('t-close')
  })
})

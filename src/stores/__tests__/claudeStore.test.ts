import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { store } = vi.hoisted(() => {
  const store: Record<string, string> = {}
  ;(global as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
    removeItem: (k: string) => { delete store[k] },
  }
  return { store }
})

import { useClaudeStore } from '../claudeStore'
import { useBridgeStore } from '../bridgeStore'
import { useClaudeSettingsStore } from '../claudeSettingsStore'
import { groupSessions } from '@/lib/subSessions'
import { pendingTerminalCommands } from '@/lib/pendingTerminalCommands'

beforeEach(() => {
  vi.clearAllMocks()
  if (!(global as any).window) {
    (global as any).window = {}
  }
  ;(global as any).window.api = {
    ...(((global as any).window as any).api ?? {}),
    claudeSpawn: vi.fn(),
    claudeWrite: vi.fn(),
    claudeKill: vi.fn(),
    sessionSave: vi.fn(),
    bridgeSend: vi.fn(), bridgeCancel: vi.fn(), bridgeApprove: vi.fn(), bridgeReject: vi.fn(), onBridgeEvent: vi.fn(() => () => {}),
  }
})

describe('claudeStore selection hand-off', () => {
  beforeEach(() => {
    useClaudeStore.setState({ chatVisible: true, pendingInjection: null, focusToken: 0 })
  })

  it('sendSelection opens the panel, sets pendingInjection, and bumps focusToken', () => {
    useClaudeStore.setState({ chatVisible: false })
    useClaudeStore.getState().sendSelection('In src/foo.ts (line 1):\n```ts\ncode\n```')

    const state = useClaudeStore.getState()
    expect(state.chatVisible).toBe(true)
    expect(state.pendingInjection).toBe('In src/foo.ts (line 1):\n```ts\ncode\n```')
    expect(state.focusToken).toBe(1)
  })

  it('focusChat opens the panel and bumps focusToken without setting pendingInjection', () => {
    useClaudeStore.setState({ chatVisible: false })
    useClaudeStore.getState().focusChat()

    const state = useClaudeStore.getState()
    expect(state.chatVisible).toBe(true)
    expect(state.pendingInjection).toBeNull()
    expect(state.focusToken).toBe(1)
  })

  it('focusChat leaves an already-open panel open (never closes it)', () => {
    useClaudeStore.getState().focusChat()
    expect(useClaudeStore.getState().chatVisible).toBe(true)
  })

  it('consumeInjection clears pendingInjection', () => {
    useClaudeStore.getState().sendSelection('text')
    useClaudeStore.getState().consumeInjection()
    expect(useClaudeStore.getState().pendingInjection).toBeNull()
  })

  it('bumps focusToken further on each subsequent call', () => {
    useClaudeStore.getState().sendSelection('first')
    useClaudeStore.getState().sendSelection('second')

    const state = useClaudeStore.getState()
    expect(state.focusToken).toBe(2)
    expect(state.pendingInjection).toBe('second')
  })
})

describe('claudeStore.setChatVisible', () => {
  it('sets chatVisible directly, in either direction', () => {
    useClaudeStore.setState({ chatVisible: true })
    useClaudeStore.getState().setChatVisible(false)
    expect(useClaudeStore.getState().chatVisible).toBe(false)

    useClaudeStore.getState().setChatVisible(true)
    expect(useClaudeStore.getState().chatVisible).toBe(true)
  })
})

describe('claudeStore.usage / cost mutual exclusion', () => {
  beforeEach(() => {
    useClaudeStore.setState({ instances: [{ id: 'c', kind: 'claude', hue: '#D97757' }], activeInstanceId: 'c', usageOpen: false, costOpen: false })
  })

  it('opening Usage closes Cost', () => {
    useClaudeStore.setState({ costOpen: true })
    useClaudeStore.getState().usage()
    const state = useClaudeStore.getState()
    expect(state.usageOpen).toBe(true)
    expect(state.costOpen).toBe(false)
  })

  it('opening Cost closes Usage', () => {
    useClaudeStore.setState({ usageOpen: true })
    useClaudeStore.getState().cost()
    const state = useClaudeStore.getState()
    expect(state.costOpen).toBe(true)
    expect(state.usageOpen).toBe(false)
  })

  it('closing Usage leaves Cost as it was', () => {
    useClaudeStore.setState({ usageOpen: true, costOpen: false })
    useClaudeStore.getState().usage()
    const state = useClaudeStore.getState()
    expect(state.usageOpen).toBe(false)
    expect(state.costOpen).toBe(false)
  })

  it('closing Cost leaves Usage as it was', () => {
    useClaudeStore.setState({ costOpen: true, usageOpen: false })
    useClaudeStore.getState().cost()
    const state = useClaudeStore.getState()
    expect(state.costOpen).toBe(false)
    expect(state.usageOpen).toBe(false)
  })
})

describe('claudeStore.setBusy', () => {
  beforeEach(() => {
    useClaudeStore.setState({ busyByInstance: {} })
  })

  it('tracks busy state per instance independently', () => {
    useClaudeStore.getState().setBusy('instance-a', true)
    expect(useClaudeStore.getState().busyByInstance).toEqual({ 'instance-a': true })

    useClaudeStore.getState().setBusy('instance-b', true)
    expect(useClaudeStore.getState().busyByInstance).toEqual({ 'instance-a': true, 'instance-b': true })

    useClaudeStore.getState().setBusy('instance-a', false)
    expect(useClaudeStore.getState().busyByInstance).toEqual({ 'instance-a': false, 'instance-b': true })
  })
})

describe('claudeStore.loadInstancesFromSession', () => {
  it('seeds a single fresh instance when nothing was saved', () => {
    useClaudeStore.getState().loadInstancesFromSession(undefined)
    const { instances, activeInstanceId } = useClaudeStore.getState()
    expect(instances).toHaveLength(1)
    expect(instances[0].hue).toBe('#D97757')
    expect(activeInstanceId).toBe(instances[0].id)
  })

  it('restores a saved instance list verbatim and activates the first one', () => {
    const saved = [{ id: 'a', kind: 'claude', hue: '#111111' }, { id: 'b', kind: 'claude', hue: '#222222' }]
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: saved })
    const state = useClaudeStore.getState()
    expect(state.instances).toEqual(saved)
    expect(state.activeInstanceId).toBe('a')
  })

  it('restores the Rocky flag on bridge-like sessions only, and reopens their conversation with it', () => {
    useBridgeStore.setState({ conversations: {} })
    const saved = [
      { id: 'b', kind: 'bridge', hue: '#111111', rocky: true },
      { id: 'c', kind: 'claude', hue: '#222222', rocky: true },
    ]
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: saved })
    const [bridge, claude] = useClaudeStore.getState().instances
    expect(bridge.rocky).toBe(true)
    expect(claude.rocky).toBeUndefined()
    expect(useBridgeStore.getState().conversations.b.rocky).toBe(true)
  })

  it('falls back to a fresh instance for an empty saved list', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [] })
    expect(useClaudeStore.getState().instances).toHaveLength(1)
  })

  it('loads legacy claudeInstances as Claude sessions', () => {
    useClaudeStore.getState().loadInstancesFromSession({ claudeInstances: [{ id: 'old', hue: '#5B9BD5' }] })
    expect(useClaudeStore.getState().instances).toEqual([{ id: 'old', kind: 'claude', hue: '#5B9BD5' }])
  })

  it('prefers agentSessions over claudeInstances and opens Bridge conversations for bridge-like sessions', () => {
    useBridgeStore.setState({ conversations: {} })
    useClaudeStore.getState().loadInstancesFromSession({
      agentSessions: [{ id: 'c', kind: 'claude', hue: '#D97757' }, { id: 'l', kind: 'llama:q1', hue: '#5B9BD5' }],
      claudeInstances: [{ id: 'ignored', hue: '#000000' }],
    })
    expect(useClaudeStore.getState().instances.map((i) => i.id)).toEqual(['c', 'l'])
    expect(useBridgeStore.getState().conversations.l).toBeDefined()
    expect(useBridgeStore.getState().conversations.c).toBeUndefined()
  })

  it('drops malformed saved entries', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [{ id: 'ok', kind: 'bridge', hue: '#fff' }, { id: 3 }, null] })
    expect(useClaudeStore.getState().instances.map((i) => i.id)).toEqual(['ok'])
  })
})

describe('claudeStore.newSession', () => {
  beforeEach(() => {
    useClaudeStore.getState().loadInstancesFromSession(undefined)
  })

  it('appends a new instance, assigns the next hue, and makes it active', () => {
    const firstId = useClaudeStore.getState().instances[0].id
    useClaudeStore.getState().newSession('/project', 'claude')

    const state = useClaudeStore.getState()
    expect(state.instances).toHaveLength(2)
    expect(state.instances[0].id).toBe(firstId)
    expect(state.instances[1].hue).not.toBe(state.instances[0].hue)
    expect(state.activeInstanceId).toBe(state.instances[1].id)
  })

  it('persists the new instance list', () => {
    useClaudeStore.getState().newSession('/project', 'claude')
    const saveMock = (window.api as any).sessionSave as ReturnType<typeof vi.fn>
    expect(saveMock).toHaveBeenCalledWith('/project', { agentSessions: useClaudeStore.getState().instances })
  })

  // VIDE-85: opening 3 sessions (orange, blue, purple), closing the orange
  // and purple ones, and keeping blue used to always hand the next session
  // the 2nd palette color regardless — which is blue, an exact clash with
  // the one instance still open. It should pick a color nothing open is
  // already using instead of just counting how many instances remain.
  it("picks a color no currently-open instance is using, not just the count-based slot", () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [
      { id: 'a', kind: 'claude', hue: '#D97757' }, // orange
      { id: 'b', kind: 'claude', hue: '#5B9BD5' }, // blue
      { id: 'c', kind: 'claude', hue: '#9B7ED9' }, // purple
    ] })
    useClaudeStore.getState().closeInstance('/project', 'a')
    useClaudeStore.getState().closeInstance('/project', 'c')
    expect(useClaudeStore.getState().instances).toHaveLength(1) // just blue left

    useClaudeStore.getState().newSession('/project', 'claude')

    const instances = useClaudeStore.getState().instances
    expect(instances).toHaveLength(2)
    expect(instances[1].hue).not.toBe('#5B9BD5')
  })
})

describe('claudeStore.closeInstance', () => {
  beforeEach(() => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [
      { id: 'a', kind: 'claude', hue: '#111111' },
      { id: 'b', kind: 'claude', hue: '#222222' },
      { id: 'c', kind: 'claude', hue: '#333333' },
    ] })
    useClaudeStore.setState({ activeInstanceId: 'b' })
  })

  it('removes the instance and kills its PTY', () => {
    useClaudeStore.getState().closeInstance('/project', 'a')
    expect(useClaudeStore.getState().instances.map((i) => i.id)).toEqual(['b', 'c'])
    const killMock = (window.api as any).claudeKill as ReturnType<typeof vi.fn>
    expect(killMock).toHaveBeenCalledWith('a')
  })

  it('falls back active to the instance now at the same index when closing the active one', () => {
    useClaudeStore.getState().closeInstance('/project', 'b')
    const state = useClaudeStore.getState()
    expect(state.instances.map((i) => i.id)).toEqual(['a', 'c'])
    expect(state.activeInstanceId).toBe('c') // 'c' now sits at index 1, where 'b' was
  })

  it('falls back to the new last instance when closing the active last one', () => {
    useClaudeStore.setState({ activeInstanceId: 'c' })
    useClaudeStore.getState().closeInstance('/project', 'c')
    const state = useClaudeStore.getState()
    expect(state.instances.map((i) => i.id)).toEqual(['a', 'b'])
    expect(state.activeInstanceId).toBe('b')
  })

  it('keeps Usage/Cost open when another session takes the active slot, closing them only when none is left', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [
      { id: 'a', kind: 'claude', hue: '#111111' },
      { id: 'br', kind: 'bridge', hue: '#222222' },
    ] })
    useClaudeStore.setState({ activeInstanceId: 'a', usageOpen: true, costOpen: false })
    useClaudeStore.getState().closeInstance('/project', 'a')
    expect(useClaudeStore.getState().activeInstanceId).toBe('br')
    expect(useClaudeStore.getState().usageOpen).toBe(true)

    useClaudeStore.setState({ costOpen: true })
    useClaudeStore.getState().closeInstance('/project', 'br')
    expect(useClaudeStore.getState().activeInstanceId).toBe('')
    expect(useClaudeStore.getState().costOpen).toBe(false)
  })

  it('keeps Usage open when closing leaves a Claude session active', () => {
    useClaudeStore.setState({ usageOpen: true })
    useClaudeStore.getState().closeInstance('/project', 'b')
    expect(useClaudeStore.getState().usageOpen).toBe(true)
  })

  it('leaves activeInstanceId untouched when closing a non-active instance', () => {
    useClaudeStore.getState().closeInstance('/project', 'a')
    expect(useClaudeStore.getState().activeInstanceId).toBe('b')
  })

  // Closing the last remaining instance is allowed — the "+" button is the
  // way back in, same as before any session ever existed.
  it('closes the last remaining instance too, clearing activeInstanceId and collapsing the chat panel', () => {
    useClaudeStore.getState().closeInstance('/project', 'a')
    useClaudeStore.getState().closeInstance('/project', 'c')
    expect(useClaudeStore.getState().instances).toHaveLength(1)

    useClaudeStore.setState({ chatVisible: true })
    const killMock = (window.api as any).claudeKill as ReturnType<typeof vi.fn>
    killMock.mockClear()
    useClaudeStore.getState().closeInstance('/project', useClaudeStore.getState().instances[0].id)

    const state = useClaudeStore.getState()
    expect(state.instances).toHaveLength(0)
    expect(state.activeInstanceId).toBe('')
    expect(state.chatVisible).toBe(false)
    expect(killMock).toHaveBeenCalledWith('b')
  })

  it('leaves the chat panel alone when a close still leaves other instances open', () => {
    useClaudeStore.setState({ chatVisible: true })
    useClaudeStore.getState().closeInstance('/project', 'a')
    expect(useClaudeStore.getState().chatVisible).toBe(true)
  })
})

describe('claudeStore.closeOtherInstances', () => {
  beforeEach(() => {
    useBridgeStore.setState({ conversations: {} })
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [
      { id: 'a', kind: 'claude', hue: '#111111' },
      { id: 'b', kind: 'bridge', hue: '#222222' },
      { id: 'c', kind: 'claude', hue: '#333333' },
    ] })
    vi.clearAllMocks()
  })

  it('closes every other session by its kind and keeps only the given one', () => {
    useClaudeStore.getState().closeOtherInstances('/project', 'c')

    expect(useClaudeStore.getState().instances.map((i) => i.id)).toEqual(['c'])
    const killMock = (window.api as any).claudeKill as ReturnType<typeof vi.fn>
    expect(killMock).toHaveBeenCalledWith('a')
    expect(killMock).not.toHaveBeenCalledWith('b')
    expect(killMock).not.toHaveBeenCalledWith('c')
    expect(useBridgeStore.getState().conversations.b).toBeUndefined()
  })

  it('makes the kept session active and persists the one-item list', () => {
    useClaudeStore.getState().closeOtherInstances('/project', 'c')
    expect(useClaudeStore.getState().activeInstanceId).toBe('c')
    const saveMock = (window.api as any).sessionSave as ReturnType<typeof vi.fn>
    expect(saveMock).toHaveBeenCalledWith('/project', { agentSessions: [{ id: 'c', kind: 'claude', hue: '#333333' }] })
  })

  it('keeps Usage/Cost open when the kept session is not Claude', () => {
    useClaudeStore.setState({ activeInstanceId: 'a', usageOpen: true })
    useClaudeStore.getState().closeOtherInstances('/project', 'b')
    expect(useClaudeStore.getState().usageOpen).toBe(true)
    expect(useBridgeStore.getState().conversations.b).toBeDefined()
  })

  it('is a no-op for an unknown id', () => {
    useClaudeStore.getState().closeOtherInstances('/project', 'zz')
    expect(useClaudeStore.getState().instances).toHaveLength(3)
    expect((window.api as any).sessionSave).not.toHaveBeenCalled()
  })
})

describe('claudeStore.closeAllInstances', () => {
  it('kills every instance, clears the list and active id, and collapses the chat panel', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [
      { id: 'a', kind: 'claude', hue: '#111111' },
      { id: 'b', kind: 'claude', hue: '#222222' },
      { id: 'c', kind: 'claude', hue: '#333333' },
    ] })
    useClaudeStore.setState({ chatVisible: true })

    useClaudeStore.getState().closeAllInstances('/project')

    const state = useClaudeStore.getState()
    expect(state.instances).toHaveLength(0)
    expect(state.activeInstanceId).toBe('')
    expect(state.chatVisible).toBe(false)
    const killMock = (window.api as any).claudeKill as ReturnType<typeof vi.fn>
    expect(killMock).toHaveBeenCalledWith('a')
    expect(killMock).toHaveBeenCalledWith('b')
    expect(killMock).toHaveBeenCalledWith('c')
  })

  it('persists the now-empty instance list', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [{ id: 'a', kind: 'claude', hue: '#111111' }] })
    useClaudeStore.getState().closeAllInstances('/project')
    const saveMock = (window.api as any).sessionSave as ReturnType<typeof vi.fn>
    expect(saveMock).toHaveBeenCalledWith('/project', { agentSessions: [] })
  })
})

describe('claudeStore.setActiveInstance', () => {
  it('switches the active instance id', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [{ id: 'a', kind: 'claude', hue: '#111' }, { id: 'b', kind: 'claude', hue: '#222' }] })
    useClaudeStore.getState().setActiveInstance('b')
    expect(useClaudeStore.getState().activeInstanceId).toBe('b')
  })
})

describe('claudeStore session names', () => {
  beforeEach(() => {
    useClaudeStore.setState({
      instances: [{ id: 'a', kind: 'claude', hue: '#f00' }, { id: 'b', kind: 'claude', hue: '#0f0' }],
      activeInstanceId: 'a',
      titleByInstance: {},
    })
  })

  it('setTitle stores a cleaned live title per instance', () => {
    useClaudeStore.getState().setTitle('a', '✳ Fix redis')
    expect(useClaudeStore.getState().titleByInstance).toEqual({ a: 'Fix redis' })
  })

  it('renameInstance sets the name and persists it', () => {
    useClaudeStore.getState().renameInstance('/proj', 'b', '  Tests  ')
    const { instances } = useClaudeStore.getState()
    expect(instances[1]).toEqual({ id: 'b', kind: 'claude', hue: '#0f0', name: 'Tests' })
    expect(window.api.sessionSave).toHaveBeenCalledWith('/proj', { agentSessions: instances })
  })

  it('renaming to blank clears the custom name', () => {
    useClaudeStore.getState().renameInstance('/proj', 'a', 'Mine')
    useClaudeStore.getState().renameInstance('/proj', 'a', '   ')
    expect(useClaudeStore.getState().instances[0]).toEqual({ id: 'a', kind: 'claude', hue: '#f00' })
  })

  it('restores saved names from session data', () => {
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [{ id: 'x', kind: 'claude', hue: '#00f', name: 'Kept' }] })
    expect(useClaudeStore.getState().instances[0].name).toBe('Kept')
  })
})

describe('claudeStore agent bar collapse', () => {
  it('toggles and persists the collapsed state to localStorage', () => {
    useClaudeStore.setState({ agentBarCollapsed: false })
    useClaudeStore.getState().toggleAgentBarCollapsed()
    expect(useClaudeStore.getState().agentBarCollapsed).toBe(true)
    expect(store['vide-agent-bar-collapsed']).toBe('1')

    useClaudeStore.getState().toggleAgentBarCollapsed()
    expect(useClaudeStore.getState().agentBarCollapsed).toBe(false)
    expect(store['vide-agent-bar-collapsed']).toBe('0')
  })
})

describe('claudeStore mixed sessions', () => {
  beforeEach(() => {
    useClaudeStore.setState({ instances: [], activeInstanceId: '', usageOpen: false, costOpen: false })
    useBridgeStore.setState({ conversations: {} })
  })

  it('newSession with a bridge-like kind opens a conversation and spawns no PTY', () => {
    useClaudeStore.getState().newSession('/p', 'bridge')
    const [inst] = useClaudeStore.getState().instances
    expect(inst.kind).toBe('bridge')
    expect(useBridgeStore.getState().conversations[inst.id]).toBeDefined()
    expect(window.api.claudeSpawn).not.toHaveBeenCalled()
  })

  it('Rocky mode: Claude becomes Rocky Code, Bridge and llama keep their kind and get the flag', () => {
    useClaudeStore.getState().newSession('/p', 'claude', true)
    useClaudeStore.getState().newSession('/p', 'bridge', true)
    useClaudeStore.getState().newSession('/p', 'llama:q1', true)
    useClaudeStore.getState().newSession('/p', 'terminal', true)
    useClaudeStore.getState().newSession('/p', 'bridge')
    const [claude, bridge, llama, terminal, plain] = useClaudeStore.getState().instances
    expect(claude).toMatchObject({ kind: 'rocky' })
    expect(claude.rocky).toBeUndefined()
    expect(bridge).toMatchObject({ kind: 'bridge', rocky: true })
    expect(llama).toMatchObject({ kind: 'llama:q1', rocky: true })
    expect(terminal.rocky).toBeUndefined()
    expect(plain.rocky).toBeUndefined()
    expect(useBridgeStore.getState().conversations[bridge.id].rocky).toBe(true)
    expect(useBridgeStore.getState().conversations[plain.id].rocky).toBeUndefined()
  })

  it('a Rocky mode Bridge session sends rocky with every request', () => {
    useClaudeStore.getState().newSession('/p', 'bridge', true)
    const id = useClaudeStore.getState().instances[0].id
    useBridgeStore.getState().sendMessage(id, '/p', 'hi')
    const settings = vi.mocked(window.api.bridgeSend).mock.calls.at(-1)![3]
    expect(settings.rocky).toBe(true)
  })

  it('every session gets the next free hue regardless of kind', () => {
    useClaudeStore.getState().newSession('/p', 'claude')
    useClaudeStore.getState().newSession('/p', 'llama:q1')
    const [a, b] = useClaudeStore.getState().instances
    expect(a.hue).not.toBe(b.hue)
  })

  it('closeInstance on a Bridge session closes its conversation instead of killing a PTY', () => {
    useClaudeStore.getState().newSession('/p', 'bridge')
    const id = useClaudeStore.getState().instances[0].id
    useClaudeStore.getState().closeInstance('/p', id)
    expect(useBridgeStore.getState().conversations[id]).toBeUndefined()
    expect(window.api.claudeKill).not.toHaveBeenCalled()
  })

  it('clearContext on a Bridge session clears that conversation; compact is a no-op', () => {
    useClaudeStore.getState().newSession('/p', 'bridge')
    const id = useClaudeStore.getState().instances[0].id
    useBridgeStore.getState().sendMessage(id, '/p', 'hi')
    useBridgeStore.getState().cancel(id)
    useClaudeStore.getState().compact()
    expect(window.api.claudeWrite).not.toHaveBeenCalled()
    useClaudeStore.getState().clearContext()
    expect(useBridgeStore.getState().conversations[id].messages).toEqual([])
  })

  it('usage/cost open from a Bridge session too (they show account-wide Claude usage)', () => {
    useClaudeStore.getState().newSession('/p', 'bridge')
    useClaudeStore.getState().usage()
    expect(useClaudeStore.getState().usageOpen).toBe(true)
    useClaudeStore.getState().cost()
    expect(useClaudeStore.getState().costOpen).toBe(true)
    expect(useClaudeStore.getState().usageOpen).toBe(false)
  })

  it('switching to a terminal closes usage/cost', () => {
    useClaudeStore.getState().newSession('/p', 'claude')
    const claudeId = useClaudeStore.getState().instances[0].id
    useClaudeStore.getState().cost()
    useClaudeStore.getState().newSession('/p', 'terminal')
    expect(useClaudeStore.getState().costOpen).toBe(false)
    useClaudeStore.getState().setActiveInstance(claudeId)
    useClaudeStore.getState().usage()
    const termId = useClaudeStore.getState().instances[1].id
    useClaudeStore.getState().setActiveInstance(termId)
    expect(useClaudeStore.getState().usageOpen).toBe(false)
  })

  it('setActiveInstance keeps usage/cost open when switching to a non-Claude session', () => {
    useClaudeStore.getState().newSession('/p', 'claude')
    const claudeId = useClaudeStore.getState().instances[0].id
    useClaudeStore.getState().usage()
    useClaudeStore.getState().newSession('/p', 'bridge')
    const bridgeId = useClaudeStore.getState().instances[1].id
    expect(useClaudeStore.getState().usageOpen).toBe(true)
    useClaudeStore.getState().setActiveInstance(claudeId)
    expect(useClaudeStore.getState().usageOpen).toBe(true)
    useClaudeStore.getState().setActiveInstance(bridgeId)
    expect(useClaudeStore.getState().usageOpen).toBe(true)
  })

  it('previousSession/resumeSession only act on Claude sessions', () => {
    useClaudeStore.getState().newSession('/p', 'bridge')
    useClaudeStore.getState().previousSession('/p')
    useClaudeStore.getState().resumeSession('/p')
    expect(window.api.claudeSpawn).not.toHaveBeenCalled()
  })
})

describe('claudeStore.moveInstance', () => {
  const ids = () => useClaudeStore.getState().instances.map((i) => i.id)
  beforeEach(() => {
    useClaudeStore.setState({
      instances: ['a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'claude', hue: '#D97757' })),
      activeInstanceId: 'a',
    })
  })

  it('moves before a later target', () => {
    useClaudeStore.getState().moveInstance('/p', 'a', 'c', 'before')
    expect(ids()).toEqual(['b', 'a', 'c', 'd'])
  })

  it('moves after an earlier target', () => {
    useClaudeStore.getState().moveInstance('/p', 'd', 'a', 'after')
    expect(ids()).toEqual(['a', 'd', 'b', 'c'])
  })

  it('moves to the very end', () => {
    useClaudeStore.getState().moveInstance('/p', 'a', 'd', 'after')
    expect(ids()).toEqual(['b', 'c', 'd', 'a'])
  })

  it('is a no-op onto itself or an unknown id, and persists real moves', () => {
    useClaudeStore.getState().moveInstance('/p', 'b', 'b', 'before')
    useClaudeStore.getState().moveInstance('/p', 'zz', 'a', 'before')
    expect(ids()).toEqual(['a', 'b', 'c', 'd'])
    expect(window.api.sessionSave).not.toHaveBeenCalled()
    useClaudeStore.getState().moveInstance('/p', 'c', 'a', 'before')
    expect(window.api.sessionSave).toHaveBeenCalledWith('/p', { agentSessions: useClaudeStore.getState().instances })
  })
})

describe('claudeStore terminal sessions', () => {
  beforeEach(() => {
    useClaudeStore.setState({ instances: [], activeInstanceId: '', usageOpen: false, costOpen: false })
    ;(window.api as any).termKill = vi.fn()
  })

  it('are persisted alongside agent sessions, so a fresh shell comes back after relaunch', () => {
    useClaudeStore.getState().newSession('/p', 'claude')
    useClaudeStore.getState().newSession('/p', 'terminal')
    const [claude, term] = useClaudeStore.getState().instances
    expect(term.kind).toBe('terminal')
    expect(window.api.sessionSave).toHaveBeenLastCalledWith('/p', { agentSessions: [claude, term] })
    expect(window.api.claudeSpawn).not.toHaveBeenCalled()

    useClaudeStore.setState({ instances: [] })
    useClaudeStore.getState().loadInstancesFromSession({ agentSessions: [claude, term] })
    expect(useClaudeStore.getState().instances.map((i) => i.kind)).toEqual(['claude', 'terminal'])
  })

  it('closing one kills its shell, not a Claude PTY', () => {
    useClaudeStore.getState().newSession('/p', 'terminal')
    const id = useClaudeStore.getState().instances[0].id
    useClaudeStore.getState().closeInstance('/p', id)
    expect((window.api as any).termKill).toHaveBeenCalledWith(id)
    expect(window.api.claudeKill).not.toHaveBeenCalled()
  })

  it('Usage/Cost stay closed and Compact sends nothing', () => {
    useClaudeStore.getState().newSession('/p', 'terminal')
    useClaudeStore.getState().usage()
    useClaudeStore.getState().compact()
    expect(useClaudeStore.getState().usageOpen).toBe(false)
    expect(window.api.claudeWrite).not.toHaveBeenCalled()
  })
})

describe('sub-agents Claude starts as sessions', () => {
  const parent = { id: 'claude-1', kind: 'claude' as const, hue: '#D97757' }
  const other = { id: 'claude-2', kind: 'claude' as const, hue: '#5B9BD5' }
  const open = (over = {}) =>
    useClaudeStore.getState().openSubSession('/p', { id: 'codex-1', parentId: 'claude-1', kind: 'codex', name: 'Logo', ...over })

  beforeEach(() => {
    ;(window.api as any).termKill = vi.fn()
    useClaudeStore.setState({ instances: [parent, other], activeInstanceId: 'claude-2', waitingByInstance: {} })
  })

  it('joins the list under its parent without being shown', () => {
    open()
    const { instances, activeInstanceId } = useClaudeStore.getState()
    expect(instances[2]).toEqual({ id: 'codex-1', kind: 'codex', name: 'Logo', hue: '#D97757', parentId: 'claude-1' })
    expect(activeInstanceId).toBe('claude-2')
    expect(groupSessions(instances).top.map((s) => s.id)).toEqual(['claude-1', 'claude-2'])
    expect(groupSessions(instances).nested.get('claude-1')?.map((s) => s.id)).toEqual(['codex-1'])
  })

  it('queues a terminal\'s command and does not save the terminal', () => {
    open({ id: 'terminal-1', kind: 'terminal', command: 'npm test\n' })
    expect(pendingTerminalCommands.get('terminal-1')).toBe('npm test\n')
    expect(window.api.sessionSave).toHaveBeenLastCalledWith('/p', { agentSessions: [parent, other] })
  })

  it('ignores one whose parent is gone', () => {
    open({ parentId: 'nope' })
    expect(useClaudeStore.getState().instances).toHaveLength(2)
  })

  it('goes back to the parent when closed, and moves up when the parent is closed', () => {
    open()
    useClaudeStore.getState().setActiveInstance('codex-1')
    useClaudeStore.getState().closeInstance('/p', 'codex-1')
    expect(useClaudeStore.getState().activeInstanceId).toBe('claude-1')
    open()
    useClaudeStore.getState().closeInstance('/p', 'claude-1')
    expect(groupSessions(useClaudeStore.getState().instances).top.map((s) => s.id)).toEqual(['claude-2', 'codex-1'])
  })

  it('closes only the sub-agents of the given session', () => {
    open()
    open({ id: 'terminal-1', kind: 'terminal', command: 'ls\n' })
    open({ id: 'codex-2', parentId: 'claude-2' })
    useClaudeStore.getState().setActiveInstance('codex-1')
    useClaudeStore.getState().closeSubSessions('/p', 'claude-1')
    expect(useClaudeStore.getState().instances.map((s) => s.id)).toEqual(['claude-1', 'claude-2', 'codex-2'])
    expect(useClaudeStore.getState().activeInstanceId).toBe('claude-1')
    expect(window.api.claudeKill).toHaveBeenCalledWith('codex-1')
    expect(window.api.termKill).toHaveBeenCalledWith('terminal-1')
  })

  it('waits for the user until it gets going again', () => {
    useClaudeStore.getState().setWaiting('codex-1', true)
    useClaudeStore.getState().setBusy('codex-1', false)
    expect(useClaudeStore.getState().waitingByInstance['codex-1']).toBe(true)
    useClaudeStore.getState().setBusy('codex-1', true)
    expect(useClaudeStore.getState().waitingByInstance['codex-1']).toBe(false)
  })
})

describe('claudeStore chat view setting', () => {
  const views = () => useClaudeStore.getState().instances.map((i) => i.view)
  beforeEach(() => useClaudeStore.setState({ instances: [], activeInstanceId: '' }))
  afterEach(() => useClaudeSettingsStore.setState({ chatView: false }))

  const saved = () => vi.mocked(window.api.sessionSave).mock.calls.at(-1)![1] as { agentSessions: { view?: string }[] }

  it('opens new Claude sessions as a chat only while it is on', () => {
    const { newSession, setChatView } = useClaudeStore.getState()
    newSession('/proj', 'claude')
    expect(views()).toEqual([undefined])
    setChatView(null, true)
    newSession('/proj', 'claude', true)
    newSession('/proj', 'codex')
    newSession('/proj', 'terminal')
    expect(views()).toEqual([undefined, 'chat', undefined, undefined])
  })

  it('switches open Claude sessions both ways, but not one at work or waiting', () => {
    useClaudeStore.setState({
      instances: ['idle', 'busy', 'asking'].map((id) => ({ id, kind: 'claude' as const, hue: '#fff' })),
      busyByInstance: { busy: true },
      waitingByInstance: { asking: true },
    })
    useClaudeStore.getState().setChatView('/proj', true)
    expect(views()).toEqual(['chat', undefined, undefined])
    useClaudeStore.getState().setChatView('/proj', false)
    expect(views()).toEqual([undefined, undefined, undefined])
    useClaudeStore.setState({ busyByInstance: {}, waitingByInstance: {} })
  })

  it('applies to saved sessions, except ones switched on their own', () => {
    const { loadInstancesFromSession, setChatView, setSessionView } = useClaudeStore.getState()
    const session = (id: string) => ({ id, kind: 'claude', hue: '#fff' })
    setChatView(null, true)
    loadInstancesFromSession({ agentSessions: [session('a'), session('b')] })
    expect(views()).toEqual(['chat', 'chat'])

    setSessionView('/proj', 'b', 'terminal')
    expect(saved().agentSessions.map((s) => s.view)).toEqual([undefined, 'terminal'])
    loadInstancesFromSession(saved())
    expect(views()).toEqual(['chat', undefined])
  })

  it('follows a switch made from a session menu, leaving other open sessions as they are', () => {
    useClaudeStore.setState({ instances: ['a', 'b'].map((id) => ({ id, kind: 'claude' as const, hue: '#fff' })) })
    useClaudeStore.getState().switchSessionView('/proj', 'a', 'chat')
    expect(useClaudeSettingsStore.getState().chatView).toBe(true)
    expect(views()).toEqual(['chat', undefined])
    useClaudeStore.getState().loadInstancesFromSession(saved())
    expect(views()).toEqual(['chat', undefined])

    useClaudeStore.getState().switchSessionView('/proj', 'a', 'terminal')
    expect(useClaudeSettingsStore.getState().chatView).toBe(false)
    expect(views()).toEqual([undefined, undefined])
  })
})

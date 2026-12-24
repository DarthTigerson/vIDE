import { describe, it, expect } from 'vitest'
import { AgentTabs, CLAUDE_TAB_ID, HELD_TAB_MESSAGE, IDLE_TAB_MS, MAX_AGENT_TABS, subagentTabId } from '../agentTabs'

function setup() {
  let t = 1000
  const tabs = new AgentTabs(() => t)
  return { tabs, advance: (ms: number) => { t += ms } }
}

describe('AgentTabs.resolve', () => {
  it('gives every session its own agent tab, and a request with no session the shared Claude tab', () => {
    const { tabs } = setup()
    expect(tabs.resolve(1, 'inst', undefined)).toBe('agent:inst')
    expect(tabs.resolve(1, 'codex-ab12', undefined)).toBe('agent:codex-ab12')
    expect(tabs.resolve(1, undefined, undefined)).toBe(CLAUDE_TAB_ID)
  })

  it('prefers an explicit tabId, then the use_tab target, then the default', () => {
    const { tabs } = setup()
    const open = tabs.open(1, 'a', 'Login')
    tabs.use(1, 'a', 'user-tab')
    expect(tabs.resolve(1, 'a', undefined)).toBe('user-tab')
    expect(tabs.resolve(1, 'a', open.id)).toBe(open.id)
    tabs.release(1, 'a')
    expect(tabs.resolve(1, 'a', undefined)).toBe('agent:a')
  })

  it('passes an unknown non-agent tabId through for the caller to check', () => {
    const { tabs } = setup()
    expect(tabs.resolve(1, 'a', 'browser/xyz')).toBe('browser/xyz')
  })

  it('rejects an unknown agent tabId, but accepts the session\'s own default before it exists', () => {
    const { tabs } = setup()
    expect(() => tabs.resolve(1, 'a', 'agent:nope')).toThrow(/not found/)
    expect(tabs.resolve(1, 'sub', 'agent:sub')).toBe('agent:sub')
  })

  it('keeps use_tab per session, with a window-level key when there is no instance id', () => {
    const { tabs } = setup()
    tabs.use(1, 'a', 'tab-a')
    tabs.use(1, 'b', 'tab-b')
    tabs.use(1, undefined, 'tab-w')
    tabs.use(2, 'a', 'tab-other-window')
    expect(tabs.resolve(1, 'a', undefined)).toBe('tab-a')
    expect(tabs.resolve(1, 'b', undefined)).toBe('tab-b')
    expect(tabs.resolve(1, undefined, undefined)).toBe('tab-w')
    expect(tabs.resolve(1, 'c', undefined)).toBe('agent:c')
    tabs.release(1, 'a')
    expect(tabs.resolve(1, 'a', undefined)).toBe('agent:a')
    expect(tabs.resolve(1, 'b', undefined)).toBe('tab-b')
  })

  it('refuses a held tab and works again once it is given back', () => {
    const { tabs } = setup()
    const { id } = tabs.open(1, 'a', 'Checkout')
    tabs.setHeld(1, id, true)
    expect(() => tabs.resolve(1, 'a', id)).toThrow(HELD_TAB_MESSAGE)
    tabs.use(1, 'a', id)
    expect(() => tabs.resolve(1, 'a', undefined)).toThrow(HELD_TAB_MESSAGE)
    tabs.setHeld(1, id, false)
    expect(tabs.resolve(1, 'a', undefined)).toBe(id)
  })
})

describe('AgentTabs open/close', () => {
  it('opens tabs with generated agent: ids and records label, owner and isolation', () => {
    const { tabs } = setup()
    const tab = tabs.open(1, 'a', 'Login flow', true)
    expect(tab.id).toMatch(/^agent:[0-9a-f]+$/)
    expect(tab).toMatchObject({ ownerId: 'a', label: 'Login flow', isolated: true, held: false, opened: true })
    expect(tabs.open(1, 'a', 'Other').id).not.toBe(tab.id)
  })

  it('limits a main session to 6 agent tabs, counting its sub-agents\' default tabs but not claude-controlled', () => {
    const { tabs } = setup()
    tabs.ensureDefault(1, 'sub', 'Sub', 'a')
    for (let i = 0; i < MAX_AGENT_TABS - 1; i++) tabs.open(1, 'a', `t${i}`)
    expect(() => tabs.open(1, 'a', 'seventh')).toThrow(/6 agent browser tabs/)
    expect(() => tabs.ensureDefault(1, 'sub2', 'x', 'a')).toThrow(/6 agent browser tabs/)
    // another window has its own budget
    expect(() => tabs.open(2, 'a', 'fine')).not.toThrow()
  })

  it('frees a slot on close and forgets use_tab targets pointing at it', () => {
    const { tabs } = setup()
    const a = tabs.open(1, 'a', 'A')
    tabs.use(1, 'a', a.id)
    expect(tabs.close(1, a.id)).toBe(true)
    expect(tabs.close(1, a.id)).toBe(false)
    expect(tabs.resolve(1, 'a', undefined)).toBe('agent:a')
  })

  it('ensureDefault is idempotent', () => {
    const { tabs } = setup()
    expect(tabs.ensureDefault(1, 'sub', 'One')).toBe(tabs.ensureDefault(1, 'sub', 'Two'))
    expect(tabs.list(1)).toHaveLength(1)
  })

  it('closeAllOwnedBy closes only that session\'s tabs and clears its use_tab', () => {
    const { tabs } = setup()
    const mine = tabs.open(1, 'a', 'mine')
    const def = tabs.ensureDefault(1, 'a', 'default')
    const theirs = tabs.open(1, 'b', 'theirs')
    tabs.use(1, 'a', 'user-tab')
    expect(tabs.closeAllOwnedBy(1, 'a').sort()).toEqual([mine.id, def.id].sort())
    expect(tabs.list(1).map((t) => t.id)).toEqual([theirs.id])
    expect(tabs.resolve(1, 'a', undefined)).toBe('agent:a')
  })
})

describe('AgentTabs.sweepIdle', () => {
  it('returns open_tab tabs idle for 10 minutes and removes them', () => {
    const { tabs, advance } = setup()
    const idle = tabs.open(1, 'a', 'idle')
    const busy = tabs.open(1, 'a', 'busy')
    advance(IDLE_TAB_MS - 1)
    tabs.resolve(1, 'a', busy.id) // touch
    advance(2)
    expect(tabs.sweepIdle()).toEqual([{ windowId: 1, tabId: idle.id }])
    expect(tabs.list(1).map((t) => t.id)).toEqual([busy.id])
  })

  it('leaves session default tabs and held tabs alone', () => {
    const { tabs, advance } = setup()
    tabs.ensureDefault(1, 'sub', 'Sub')
    const held = tabs.open(1, 'a', 'held')
    tabs.setHeld(1, held.id, true)
    advance(IDLE_TAB_MS * 2)
    expect(tabs.sweepIdle()).toEqual([])
  })
})

describe('AgentTabs.disposeWindow', () => {
  it('drops a window\'s tabs and targets', () => {
    const { tabs } = setup()
    tabs.open(1, 'a', 'x')
    tabs.use(1, 'a', 'user-tab')
    tabs.disposeWindow(1)
    expect(tabs.list(1)).toEqual([])
    expect(tabs.resolve(1, 'a', undefined)).toBe('agent:a')
  })
})

describe('AgentTabs grouping by main session (VIDE-200)', () => {
  it('keeps two main sessions in separate groups with separate limits', () => {
    const { tabs } = setup()
    for (let i = 0; i < MAX_AGENT_TABS; i++) tabs.open(1, 'a', `a${i}`)
    expect(() => tabs.open(1, 'a', 'too many')).toThrow(/6 agent browser tabs/)
    expect(() => tabs.open(1, 'b', 'fine')).not.toThrow()
    expect(tabs.listByMainSession(1, 'a')).toHaveLength(MAX_AGENT_TABS)
    expect(tabs.listByMainSession(1, 'b')).toHaveLength(1)
    expect(tabs.listByMainSession(1, 'c')).toEqual([])
    expect(tabs.listByMainSession(2, 'a')).toEqual([])
  })

  it('groups a sub-agent\'s default tab and its tabs under the main session, not under itself', () => {
    const { tabs } = setup()
    const own = tabs.ensureDefault(1, 'codex-1', 'Sub-agent', 'main-1')
    const opened = tabs.open(1, 'codex-1', 'Checkout', false, 'main-1')
    expect(own.mainSessionId).toBe('main-1')
    expect(tabs.listByMainSession(1, 'main-1').map((t) => t.id)).toEqual([own.id, opened.id])
  })

  it('a top-level session is its own group by default, and a request with no instance has the ungrouped bucket', () => {
    const { tabs } = setup()
    expect(tabs.open(1, 'main-1', 'x').mainSessionId).toBe('main-1')
    expect(tabs.open(1, undefined, 'y').mainSessionId).toBeUndefined()
    expect(tabs.listByMainSession(1, undefined)).toHaveLength(1)
  })

  it('closing a main session closes its whole group, and only that group', () => {
    const { tabs } = setup()
    const sub = tabs.ensureDefault(1, 'codex-1', 'Sub-agent', 'main-1')
    const mine = tabs.open(1, 'main-1', 'mine')
    const other = tabs.open(1, 'main-2', 'other')
    tabs.use(1, 'main-1', mine.id)
    expect(tabs.closeAllOwnedBy(1, 'main-1').sort()).toEqual([sub.id, mine.id].sort())
    expect(tabs.list(1).map((t) => t.id)).toEqual([other.id])
    expect(tabs.target(1, 'main-1')).toBeUndefined()
  })

  it('a sub-agent ending closes only its own tabs', () => {
    const { tabs } = setup()
    const sub = tabs.ensureDefault(1, 'codex-1', 'Sub-agent', 'main-1')
    const mine = tabs.open(1, 'main-1', 'mine')
    expect(tabs.closeAllOwnedBy(1, 'codex-1')).toEqual([sub.id])
    expect(tabs.get(1, mine.id)).toBeDefined()
  })
})

describe('AgentTabs closed-tab reasons', () => {
  it('tells an agent why its tab is gone: session restart or idle timeout', () => {
    let t = 0
    const tabs = new AgentTabs(() => t)
    const a = tabs.open(1, 'main', 'Race A')
    const b = tabs.open(1, 'other', 'Race B')
    tabs.closeAllOwnedBy(1, 'main')
    expect(() => tabs.resolve(1, 'main', a.id)).toThrow(`Tab "${a.id}" was closed: the session that owned it ended or restarted.`)
    t = IDLE_TAB_MS + 1
    tabs.sweepIdle()
    expect(() => tabs.resolve(1, 'other', b.id)).toThrow('was closed: nobody used it for 10 minutes.')
    expect(() => tabs.resolve(1, 'other', 'agent:never')).toThrow('not found — it may have been closed.')
  })
})

describe('AgentTabs built-in subagent tabs', () => {
  it('gives each subagent of a session its own tab, owned by the session and idempotent', () => {
    const { tabs } = setup()
    const a = tabs.ensureSubagent(1, 'main', 'a1', 'Race: Boa')
    expect(a).toMatchObject({ id: subagentTabId('main', 'a1'), ownerId: 'main', mainSessionId: 'main', label: 'Race: Boa', subagentId: 'a1', opened: true })
    expect(tabs.ensureSubagent(1, 'main', 'a1', 'other')).toBe(a)
    expect(tabs.ensureSubagent(1, 'main', 'a2', 'x').id).not.toBe(a.id)
    expect(tabs.resolve(1, 'main', a.id)).toBe(a.id)
  })

  it('counts subagent tabs in the session\'s limit and closes them with the session', () => {
    const { tabs } = setup()
    for (let i = 0; i < MAX_AGENT_TABS; i++) tabs.ensureSubagent(1, 'main', `a${i}`, '')
    expect(() => tabs.ensureSubagent(1, 'main', 'seventh', '')).toThrow(/6 agent browser tabs/)
    expect(tabs.closeAllOwnedBy(1, 'main')).toHaveLength(MAX_AGENT_TABS)
  })

  it('sweeps an idle subagent tab', () => {
    const { tabs, advance } = setup()
    const a = tabs.ensureSubagent(1, 'main', 'a1', '')
    advance(IDLE_TAB_MS + 1)
    expect(tabs.sweepIdle()).toEqual([{ windowId: 1, tabId: a.id }])
  })
})

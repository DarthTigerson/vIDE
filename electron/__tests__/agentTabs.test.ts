import { describe, it, expect } from 'vitest'
import { AgentTabs, CLAUDE_TAB_ID, HELD_TAB_MESSAGE, IDLE_TAB_MS, MAX_AGENT_TABS } from '../agentTabs'

function setup() {
  let t = 1000
  const tabs = new AgentTabs(() => t)
  return { tabs, advance: (ms: number) => { t += ms } }
}

describe('AgentTabs.resolve', () => {
  it('defaults to the shared Claude tab for top-level sessions and requests without an instance id', () => {
    const { tabs } = setup()
    expect(tabs.resolve(1, 'inst', undefined, false)).toBe(CLAUDE_TAB_ID)
    expect(tabs.resolve(1, undefined, undefined, false)).toBe(CLAUDE_TAB_ID)
    expect(tabs.resolve(1, undefined, undefined, true)).toBe(CLAUDE_TAB_ID)
  })

  it('gives a sub-agent session its own default tab', () => {
    const { tabs } = setup()
    expect(tabs.resolve(1, 'codex-ab12', undefined, true)).toBe('agent:codex-ab12')
  })

  it('prefers an explicit tabId, then the use_tab target, then the default', () => {
    const { tabs } = setup()
    const open = tabs.open(1, 'a', 'Login')
    tabs.use(1, 'a', 'user-tab')
    expect(tabs.resolve(1, 'a', undefined, false)).toBe('user-tab')
    expect(tabs.resolve(1, 'a', open.id, false)).toBe(open.id)
    tabs.release(1, 'a')
    expect(tabs.resolve(1, 'a', undefined, false)).toBe(CLAUDE_TAB_ID)
  })

  it('passes an unknown non-agent tabId through for the caller to check', () => {
    const { tabs } = setup()
    expect(tabs.resolve(1, 'a', 'browser/xyz', false)).toBe('browser/xyz')
  })

  it('rejects an unknown agent tabId, but accepts the session\'s own default before it exists', () => {
    const { tabs } = setup()
    expect(() => tabs.resolve(1, 'a', 'agent:nope', false)).toThrow(/not found/)
    expect(tabs.resolve(1, 'sub', 'agent:sub', true)).toBe('agent:sub')
  })

  it('keeps use_tab per session, with a window-level key when there is no instance id', () => {
    const { tabs } = setup()
    tabs.use(1, 'a', 'tab-a')
    tabs.use(1, 'b', 'tab-b')
    tabs.use(1, undefined, 'tab-w')
    tabs.use(2, 'a', 'tab-other-window')
    expect(tabs.resolve(1, 'a', undefined, false)).toBe('tab-a')
    expect(tabs.resolve(1, 'b', undefined, false)).toBe('tab-b')
    expect(tabs.resolve(1, undefined, undefined, false)).toBe('tab-w')
    expect(tabs.resolve(1, 'c', undefined, false)).toBe(CLAUDE_TAB_ID)
    tabs.release(1, 'a')
    expect(tabs.resolve(1, 'a', undefined, false)).toBe(CLAUDE_TAB_ID)
    expect(tabs.resolve(1, 'b', undefined, false)).toBe('tab-b')
  })

  it('refuses a held tab and works again once it is given back', () => {
    const { tabs } = setup()
    const { id } = tabs.open(1, 'a', 'Checkout')
    tabs.setHeld(1, id, true)
    expect(() => tabs.resolve(1, 'a', id, false)).toThrow(HELD_TAB_MESSAGE)
    tabs.use(1, 'a', id)
    expect(() => tabs.resolve(1, 'a', undefined, false)).toThrow(HELD_TAB_MESSAGE)
    tabs.setHeld(1, id, false)
    expect(tabs.resolve(1, 'a', undefined, false)).toBe(id)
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

  it('limits a window to 6 agent tabs, counting default tabs but not claude-controlled', () => {
    const { tabs } = setup()
    tabs.ensureDefault(1, 'sub', 'Sub')
    for (let i = 0; i < MAX_AGENT_TABS - 1; i++) tabs.open(1, 'a', `t${i}`)
    expect(() => tabs.open(1, 'a', 'seventh')).toThrow(/6 agent browser tabs/)
    expect(() => tabs.ensureDefault(1, 'sub2', 'x')).toThrow(/6 agent browser tabs/)
    // another window has its own budget
    expect(() => tabs.open(2, 'a', 'fine')).not.toThrow()
  })

  it('frees a slot on close and forgets use_tab targets pointing at it', () => {
    const { tabs } = setup()
    const a = tabs.open(1, 'a', 'A')
    tabs.use(1, 'a', a.id)
    expect(tabs.close(1, a.id)).toBe(true)
    expect(tabs.close(1, a.id)).toBe(false)
    expect(tabs.resolve(1, 'a', undefined, false)).toBe(CLAUDE_TAB_ID)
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
    expect(tabs.resolve(1, 'a', undefined, false)).toBe(CLAUDE_TAB_ID)
  })
})

describe('AgentTabs.sweepIdle', () => {
  it('returns open_tab tabs idle for 10 minutes and removes them', () => {
    const { tabs, advance } = setup()
    const idle = tabs.open(1, 'a', 'idle')
    const busy = tabs.open(1, 'a', 'busy')
    advance(IDLE_TAB_MS - 1)
    tabs.resolve(1, 'a', busy.id, false) // touch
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
    expect(tabs.resolve(1, 'a', undefined, false)).toBe(CLAUDE_TAB_ID)
  })
})

import { randomBytes } from 'crypto'

// Which browser tab each vide-browser call goes to. Pure bookkeeping, no
// Electron: BrowserBridge calls it per request and BrowserViewManager owns the
// real views. See docs/superpowers/specs/2026-12-22-browser-grid-design.md.

// The tab a request with no session drives (Bridge/llama, VIDE-53); never
// counted as an agent tab. A session has an `agent:` tab of its own instead.
export const CLAUDE_TAB_ID = 'claude-controlled'
export const AGENT_TAB_PREFIX = 'agent:'
export const MAX_AGENT_TABS = 6
// A browser_open_tab tab nobody has used for this long is closed: the parent
// session cannot tell vIDE when a built-in subagent has finished.
export const IDLE_TAB_MS = 10 * 60 * 1000
// How many closed tabs keep the reason they closed.
const MAX_CLOSED_REASONS = 200

export function isAgentTabId(id: string): boolean {
  return id.startsWith(AGENT_TAB_PREFIX)
}

export function subagentTabId(instanceId: string, agentId: string): string {
  return `${AGENT_TAB_PREFIX}${instanceId}.${agentId}`
}

export interface AgentTab {
  id: string
  // The session (instance id) that opened it; undefined for a request that
  // carried none, which then belongs to the window alone.
  ownerId?: string
  label: string
  isolated: boolean
  // The user took the tab over: agent calls aimed at it fail.
  held: boolean
  lastUsed: number
  // Made by browser_open_tab (and so swept when idle), not a session's default tab.
  opened: boolean
  // The top-level session this tab belongs to (a sub-agent's parent chain
  // root, or the session that called browser_open_tab). Tabs are grouped, and
  // limited, by it; undefined is the window's ungrouped bucket (VIDE-200).
  mainSessionId?: string
  // A Claude session's built-in subagent (the Agent tool) that the tab is for:
  // the hooks' agent_id. Its PreToolUse hook points the subagent's browser
  // calls here, so it needs no tabId.
  subagentId?: string
}

// What the resolver says about a session (main.ts wires it from VideAgents).
export interface SessionInfo {
  isSubAgent: boolean
  mainSessionId: string
}

export const HELD_TAB_MESSAGE = 'The user has taken over this tab. Wait, or ask the user to give it back.'

export class AgentTabs {
  private readonly tabsByWindow = new Map<number, Map<string, AgentTab>>()
  // use_tab targets, keyed by session; a request with no instance id shares
  // one window-level key (how it behaved before there were sessions).
  private readonly targets = new Map<string, string>()
  // Why recently closed tabs went away, keyed like `targets` by window and tab.
  private readonly closedWhy = new Map<string, string>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  private targetKey(windowId: number, instanceId?: string): string {
    return `${windowId}\u0000${instanceId ?? ''}`
  }

  private tabsOf(windowId: number): Map<string, AgentTab> {
    let tabs = this.tabsByWindow.get(windowId)
    if (!tabs) {
      tabs = new Map()
      this.tabsByWindow.set(windowId, tabs)
    }
    return tabs
  }

  get(windowId: number, tabId: string): AgentTab | undefined {
    return this.tabsByWindow.get(windowId)?.get(tabId)
  }

  list(windowId: number): AgentTab[] {
    return [...(this.tabsByWindow.get(windowId)?.values() ?? [])]
  }

  // The tab id a request acts on: its `tabId` argument, else the tab the
  // session took over with use_tab, else the session's own default. A user tab
  // id comes back unchecked (the caller knows which exist). Touches an agent
  // tab it lands on, and refuses one the user holds.
  resolve(windowId: number, instanceId: string | undefined, tabId: string | undefined): string {
    let id: string
    if (tabId) {
      if (isAgentTabId(tabId) && !this.get(windowId, tabId) && tabId !== this.defaultTabId(instanceId)) {
        const why = this.closedWhy.get(this.targetKey(windowId, tabId))
        throw new Error(`Tab "${tabId}" ${why ? `was closed: ${why}.` : 'not found — it may have been closed.'} Call browser_open_tab to get a new one.`)
      }
      id = tabId
    } else {
      id = this.targets.get(this.targetKey(windowId, instanceId)) ?? this.defaultTabId(instanceId)
    }
    const tab = this.get(windowId, id)
    if (tab) {
      if (tab.held) throw new Error(HELD_TAB_MESSAGE)
      tab.lastUsed = this.now()
    }
    return id
  }

  // `agent:<instanceId>` for any session (so the Meet shows it), else the
  // shared Claude tab of a request with no session.
  defaultTabId(instanceId: string | undefined): string {
    return instanceId ? `${AGENT_TAB_PREFIX}${instanceId}` : CLAUDE_TAB_ID
  }

  use(windowId: number, instanceId: string | undefined, tabId: string): void {
    this.targets.set(this.targetKey(windowId, instanceId), tabId)
  }

  release(windowId: number, instanceId: string | undefined): void {
    this.targets.delete(this.targetKey(windowId, instanceId))
  }

  // The tab `use` pointed at, if any (for list_tabs).
  target(windowId: number, instanceId: string | undefined): string | undefined {
    return this.targets.get(this.targetKey(windowId, instanceId))
  }

  // The agent tabs of one main session; undefined lists the ungrouped ones.
  listByMainSession(windowId: number, mainSessionId: string | undefined): AgentTab[] {
    return this.list(windowId).filter((t) => t.mainSessionId === mainSessionId)
  }

  private add(windowId: number, tab: AgentTab): AgentTab {
    const tabs = this.tabsOf(windowId)
    if (this.listByMainSession(windowId, tab.mainSessionId).length >= MAX_AGENT_TABS) {
      throw new Error(
        `${MAX_AGENT_TABS} agent browser tabs are already open, the most vIDE allows. ` +
          'Close one with browser_close_tab, or reuse an existing tab.'
      )
    }
    tabs.set(tab.id, tab)
    return tab
  }

  // browser_open_tab: a new tab with a generated id.
  open(windowId: number, instanceId: string | undefined, label: string, isolated = false, mainSessionId: string | undefined = instanceId): AgentTab {
    let id: string
    do id = `${AGENT_TAB_PREFIX}${randomBytes(3).toString('hex')}`
    while (this.get(windowId, id))
    return this.add(windowId, { id, ownerId: instanceId, label, isolated, held: false, lastUsed: this.now(), opened: true, mainSessionId })
  }

  // A session's default tab, registered the first time it navigates there.
  // Idempotent: returns the existing tab.
  ensureDefault(windowId: number, instanceId: string, label: string, mainSessionId?: string): AgentTab {
    const id = `${AGENT_TAB_PREFIX}${instanceId}`
    const existing = this.get(windowId, id)
    if (existing) return existing
    return this.add(windowId, { id, ownerId: instanceId, label, isolated: false, held: false, lastUsed: this.now(), opened: false, mainSessionId })
  }

  // A built-in subagent's tab, registered by its first browser call (its
  // PreToolUse hook). Owned by the session it runs in, so it closes with it,
  // and swept when idle like an opened tab. Idempotent.
  ensureSubagent(windowId: number, instanceId: string, agentId: string, label: string, mainSessionId: string = instanceId): AgentTab {
    const id = subagentTabId(instanceId, agentId)
    const existing = this.get(windowId, id)
    if (existing) return existing
    return this.add(windowId, { id, ownerId: instanceId, label, isolated: false, held: false, lastUsed: this.now(), opened: true, mainSessionId, subagentId: agentId })
  }

  // `why` is told to an agent that later asks for the tab, so it can tell a
  // restart from an idle timeout instead of guessing.
  close(windowId: number, tabId: string, why?: string): boolean {
    const removed = this.tabsByWindow.get(windowId)?.delete(tabId) ?? false
    if (removed && why) {
      this.closedWhy.set(this.targetKey(windowId, tabId), why)
      if (this.closedWhy.size > MAX_CLOSED_REASONS) this.closedWhy.delete(this.closedWhy.keys().next().value!)
    }
    // A session pointed at it must not keep resolving to a tab that is gone.
    const prefix = `${windowId}\u0000`
    for (const [key, target] of this.targets) {
      if (key.startsWith(prefix) && target === tabId) this.targets.delete(key)
    }
    return removed
  }

  // A session ended: drop what it owns and its use_tab target, and, when it is
  // a main session, its whole group (a sub-agent's tab outlives nothing).
  // Returns the closed tab ids.
  closeAllOwnedBy(windowId: number, instanceId: string): string[] {
    const closed = this.list(windowId).filter((t) => t.ownerId === instanceId || t.mainSessionId === instanceId).map((t) => t.id)
    for (const id of closed) this.close(windowId, id, 'the session that owned it ended or restarted')
    this.release(windowId, instanceId)
    return closed
  }

  // Tabs from browser_open_tab not used for `maxIdleMs`, removed from the
  // registry and returned so the caller closes their views. A held tab is the
  // user's to give back, so it stays.
  sweepIdle(maxIdleMs: number = IDLE_TAB_MS): Array<{ windowId: number; tabId: string }> {
    const cutoff = this.now() - maxIdleMs
    const swept: Array<{ windowId: number; tabId: string }> = []
    for (const [windowId, tabs] of this.tabsByWindow) {
      for (const tab of tabs.values()) {
        if (tab.opened && !tab.held && tab.lastUsed <= cutoff) swept.push({ windowId, tabId: tab.id })
      }
    }
    for (const { windowId, tabId } of swept) this.close(windowId, tabId, `nobody used it for ${Math.round(maxIdleMs / 60000)} minutes`)
    return swept
  }

  setHeld(windowId: number, tabId: string, held: boolean): void {
    const tab = this.get(windowId, tabId)
    if (tab) tab.held = held
  }

  disposeWindow(windowId: number): void {
    this.tabsByWindow.delete(windowId)
    const prefix = `${windowId}\u0000`
    for (const key of [...this.targets.keys()]) if (key.startsWith(prefix)) this.targets.delete(key)
  }
}

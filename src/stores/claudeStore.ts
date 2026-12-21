import { noteCliBusy } from '@/lib/cliDrafts'
import type { InjectionFollowUp } from '@/lib/pasteIntoCli'
import { explainRequest } from '@/lib/sendSelectionToAssistant'
import { create } from 'zustand'
import type { AssistantKind, SubagentInfo, VideAgentRequest } from '@/types/api'
import { hueForInstanceIndex, nextHueForInstances } from '@/lib/claudeInstanceHues'
import { cleanSessionTitle } from '@/lib/claudeSessionName'
import { agentModeOnLaunchFor, isBridgeLike, isClaudeLike, isCliKind, isCodexKind, isTerminalKind, llamaConnectionFor } from '@/lib/agentKinds'
import { newSubSessions } from '@/lib/subSessions'
import { pendingTerminalCommands } from '@/lib/pendingTerminalCommands'
import { clearLiveTerminal } from '@/lib/liveTerminals'
import { useBridgeStore } from './bridgeStore'
import { useClaudeChatStore } from './claudeChatStore'
import { useClaudeSettingsStore } from './claudeSettingsStore'
import { codexAgentsEnabled } from './modelSettingsStore'

const AGENT_BAR_COLLAPSED_KEY = 'vide-agent-bar-collapsed'
function readStoredAgentBarCollapsed(): boolean {
  try {
    return localStorage.getItem(AGENT_BAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

// One activity-bar session. Every kind (Claude, Bridge, llama:<id>) lives in
// the same ordered list — there is no global "assistant mode" any more.
export interface AgentSession {
  id: string
  kind: AssistantKind
  hue: string
  // User-chosen label (right-click → Rename…). Persisted; overrides the
  // live terminal title in titleByInstance.
  name?: string
  // A Bridge or llama session started from the "+" menu's Rocky tab: its
  // replies use Rocky's voice. (Claude and Codex in Rocky mode are their own
  // kinds, ROCKY_CLI_KINDS.)
  rocky?: boolean
  // The Claude session that started this one as a sub-agent (Codex or a
  // terminal, electron/videAgent.ts): its row is nested under that session.
  parentId?: string
  // Claude only: shown as vIDE's own chat (ClaudeChat) instead of the CLI's
  // terminal. Starts as Settings › Claude says (claudeSettingsStore); saved
  // only when it differs from that.
  view?: 'chat'
}

// Older name, kept so existing imports keep compiling.
export type ClaudeInstance = AgentSession

const ROCKY_CLI_KINDS: Record<string, AssistantKind> = { claude: 'rocky', codex: 'rocky-codex' }

const defaultView = () => (useClaudeSettingsStore.getState().chatView ? 'chat' : 'terminal')

function createInstance(kind: AssistantKind, hue: string, rocky = false): AgentSession {
  const session: AgentSession = { id: crypto.randomUUID(), kind: (rocky && ROCKY_CLI_KINDS[kind]) || kind, hue }
  if (rocky && isBridgeLike(kind)) session.rocky = true
  if (isClaudeLike(session.kind) && defaultView() === 'chat') session.view = 'chat'
  return session
}

function parseSaved(raw: unknown, defaultKind?: AssistantKind): AgentSession[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((inst) => {
    if (typeof inst?.id !== 'string' || typeof inst?.hue !== 'string') return []
    const kind = typeof inst.kind === 'string' ? inst.kind : defaultKind
    if (!kind) return []
    const session: AgentSession = { id: inst.id, kind, hue: inst.hue }
    if (typeof inst.name === 'string' && inst.name) session.name = inst.name
    if (inst.rocky === true && isBridgeLike(kind)) session.rocky = true
    if (typeof inst.parentId === 'string') session.parentId = inst.parentId
    if ((inst.view ?? defaultView()) === 'chat' && isClaudeLike(kind)) session.view = 'chat'
    return [session]
  })
}

// Writes only the agentSessions slice — main merges it into the project's
// session file alongside the editor tabs and window bounds.
// Terminal sessions are saved too: a shell can't be resumed, but it comes
// back after a relaunch as a fresh one in the same place in the bar.
// Except a sub-agent's: without its command it would be an empty shell.
function persist(cwd: string, sessions: AgentSession[]) {
  const agentSessions = sessions
    .filter((inst) => !(inst.parentId && isTerminalKind(inst.kind)))
    .map(({ view = 'terminal', ...inst }) => (isClaudeLike(inst.kind) && view !== defaultView() ? { ...inst, view } : inst))
  window.api.sessionSave(cwd, { agentSessions })
}

function openIfBridgeLike(inst: AgentSession) {
  if (isBridgeLike(inst.kind)) useBridgeStore.getState().openConversation(inst.id, agentModeOnLaunchFor(inst.kind), inst.rocky)
}

interface ClaudeState {
  // The stacked Claude sessions. Starts empty — App.tsx populates it via
  // loadInstancesFromSession() once sessionLoad() resolves for the current
  // project, so no throwaway instance is ever created and then discarded.
  instances: AgentSession[]
  activeInstanceId: string
  restartToken: number
  usageOpen: boolean
  costOpen: boolean
  chatVisible: boolean
  pendingInjection: string | null
  // What follows the pending injection: a second paste, or sending it.
  injectionFollowUp: InjectionFollowUp | null
  focusToken: number
  // Whether that instance's CLI is actively generating (electron/claude.ts
  // infers this from PTY output timing, filtering out echoes of the user's
  // own keystrokes — see the ECHO_WINDOW_MS comment there). Keyed by
  // instance id. Bridge/llama sessions never appear here — their busy state
  // is `bridgeStore.conversations[id].streaming`.
  busyByInstance: Record<string, boolean>
  // Sessions with a question for the user, until they get going again.
  waitingByInstance: Record<string, boolean>
  // Subagents running inside each Claude session (electron/subagents.ts).
  subagentsByInstance: Record<string, SubagentInfo[]>
  // Claude Code's live terminal title per instance (see cleanSessionTitle).
  // Not persisted — the CLI re-emits it once the session is active again.
  titleByInstance: Record<string, string>
  // Agent activity bar shrunk back to icons only (names move to tooltips).
  // Plain localStorage, no notifySettingChanged — a UI toggle shouldn't
  // produce a vIDE Sync commit.
  agentBarCollapsed: boolean
  toggleAgentBarCollapsed: () => void
  loadInstancesFromSession: (data: { agentSessions?: unknown; claudeInstances?: unknown } | null | undefined) => void
  // Returns the new session's id (a terminal session's id is also its PTY id).
  // rocky (the "+" menu's Rocky tab): Claude becomes Rocky Code, Bridge and
  // llama sessions get Rocky's voice; a terminal ignores it.
  newSession: (cwd: string, kind: AssistantKind, rocky?: boolean) => string
  openSubSession: (cwd: string, request: VideAgentRequest) => void
  moveInstance: (cwd: string, dragId: string, targetId: string, placement: 'before' | 'after') => void
  previousSession: (cwd: string) => void
  resumeSession: (cwd: string) => void
  closeInstance: (cwd: string, id: string) => void
  closeAllInstances: (cwd: string) => void
  closeOtherInstances: (cwd: string, keepId: string) => void
  closeSubSessions: (cwd: string, parentId: string) => void
  setActiveInstance: (id: string) => void
  compact: () => void
  clearContext: () => void
  usage: () => void
  cost: () => void
  toggleChatVisible: () => void
  setChatVisible: (visible: boolean) => void
  // `then` is pasted separately, right after the text.
  sendSelection: (text: string, then?: string) => void
  // Asks the active model about the code straight away, without waiting for Enter.
  explainSelection: (text: string) => void
  focusChat: () => void
  consumeInjection: () => void
  setBusy: (instanceId: string, busy: boolean) => void
  setWaiting: (instanceId: string, waiting: boolean) => void
  setSubagents: (instanceId: string, agents: SubagentInfo[]) => void
  setTitle: (instanceId: string, rawTitle: string) => void
  renameInstance: (cwd: string, id: string, name: string) => void
  // Shows a Claude session as a chat or as its terminal. Chat.tsx then starts
  // the other view, which picks the conversation up where this one left it.
  setSessionView: (cwd: string, id: string, view: 'chat' | 'terminal') => void
  // The same, picked by the user from a menu: the Settings › Claude toggle
  // follows, so new sessions open this way too. Other open ones stay.
  switchSessionView: (cwd: string, id: string, view: 'chat' | 'terminal') => void
  // The Settings › Claude toggle: new sessions open this way, and open ones
  // switch too, except those at work or asking something, as switching
  // restarts Claude. cwd is null when no project is open.
  setChatView: (cwd: string | null, on: boolean) => void
}

export function selectActiveSession(s: Pick<ClaudeState, 'instances' | 'activeInstanceId'>): AgentSession | undefined {
  return s.instances.find((inst) => inst.id === s.activeInstanceId)
}

// Usage/Cost show account-wide Claude usage at the bottom of the chat panel,
// under any agent session (Claude, Bridge, llama). A plain terminal isn't an
// agent, so switching to one — or to no session — closes them.
// Shared by newSession, setActiveInstance and closeInstance.
function usagePanelsFor(next: AgentSession | undefined): Partial<Pick<ClaudeState, 'usageOpen' | 'costOpen'>> {
  return next && !isTerminalKind(next.kind) ? {} : { usageOpen: false, costOpen: false }
}

function canShowUsage(active: AgentSession | undefined): boolean {
  return !!active && !isTerminalKind(active.kind)
}

// Tears down one session's backing process/conversation: Claude and terminal
// sessions own a PTY, Bridge/llama a conversation that gets cancelled and
// archived to history.
function endSession(inst: AgentSession) {
  if (isBridgeLike(inst.kind)) useBridgeStore.getState().closeConversation(inst.id)
  else if (isTerminalKind(inst.kind)) window.api.termKill(inst.id)
  else {
    window.api.claudeKill(inst.id)
    useClaudeChatStore.getState().drop(inst.id)
  }
}

// Codex takes text and Enter arriving together for a paste and leaves the
// command unsent, so Enter follows once that has passed.
const CODEX_ENTER_DELAY_MS = 300

function runSlashCommand(session: AgentSession, command: string) {
  if (session.view === 'chat') return useClaudeChatStore.getState().send(session.id, command)
  if (!isCodexKind(session.kind)) return window.api.claudeWrite(session.id, `${command}\r`)
  window.api.claudeWrite(session.id, command)
  setTimeout(() => window.api.claudeWrite(session.id, '\r'), CODEX_ENTER_DELAY_MS)
}

export const useClaudeStore = create<ClaudeState>((set, get) => ({
  instances: [],
  activeInstanceId: '',
  restartToken: 0,
  usageOpen: false,
  costOpen: false,
  // Starts closed — App.tsx opens it automatically once a project resolves
  // (on launch restore or a fresh Open Folder), so there's no toggle to
  // click (or flash of an empty chat panel) before there's a project for it
  // to attach to.
  chatVisible: false,
  pendingInjection: null,
  injectionFollowUp: null,
  focusToken: 0,
  busyByInstance: {},
  waitingByInstance: {},
  subagentsByInstance: {},
  titleByInstance: {},
  agentBarCollapsed: readStoredAgentBarCollapsed(),

  toggleAgentBarCollapsed: () => {
    const agentBarCollapsed = !get().agentBarCollapsed
    try { localStorage.setItem(AGENT_BAR_COLLAPSED_KEY, agentBarCollapsed ? '1' : '0') } catch {}
    set({ agentBarCollapsed })
  },

  setBusy: (instanceId, busy) => {
    if (busy) noteCliBusy(instanceId)
    set((s) => ({
      busyByInstance: { ...s.busyByInstance, [instanceId]: busy },
      ...(busy && s.waitingByInstance[instanceId] ? { waitingByInstance: { ...s.waitingByInstance, [instanceId]: false } } : {}),
    }))
  },

  setWaiting: (instanceId, waiting) =>
    set((s) => (!!s.waitingByInstance[instanceId] === waiting ? s : { waitingByInstance: { ...s.waitingByInstance, [instanceId]: waiting } })),

  setSubagents: (instanceId, agents) =>
    set((s) => {
      const { [instanceId]: _old, ...rest } = s.subagentsByInstance
      return { subagentsByInstance: agents.length > 0 ? { ...rest, [instanceId]: agents } : rest }
    }),

  setTitle: (instanceId, rawTitle) => {
    const title = cleanSessionTitle(rawTitle)
    // The spinner glyph changes every frame but the cleaned text doesn't —
    // skip no-op updates so the activity bar isn't re-rendered per frame.
    if (get().titleByInstance[instanceId] === title) return
    set((s) => ({ titleByInstance: { ...s.titleByInstance, [instanceId]: title } }))
  },

  renameInstance: (cwd, id, name) => {
    const trimmed = name.trim()
    const nextInstances = get().instances.map((inst) => {
      if (inst.id !== id) return inst
      const { name: _old, ...rest } = inst
      return trimmed ? { ...rest, name: trimmed } : rest
    })
    set({ instances: nextInstances })
    persist(cwd, nextInstances)
  },

  setSessionView: (cwd, id, view) => {
    const current = get().instances.find((inst) => inst.id === id)
    if (!current || !isClaudeLike(current.kind) || (current.view ?? 'terminal') === view) return
    const nextInstances = get().instances.map((inst) => {
      if (inst.id !== id) return inst
      const { view: _old, ...rest } = inst
      return view === 'chat' ? { ...rest, view } : rest
    })
    if (view === 'terminal') useClaudeChatStore.getState().drop(id, true)
    get().setWaiting(id, false)
    set({ instances: nextInstances })
    persist(cwd, nextInstances)
  },

  switchSessionView: (cwd, id, view) => {
    // First, as what is saved for each session depends on it.
    useClaudeSettingsStore.getState().setChatView(view === 'chat')
    get().setSessionView(cwd, id, view)
  },

  setChatView: (cwd, on) => {
    useClaudeSettingsStore.getState().setChatView(on)
    if (!cwd) return
    const { instances, busyByInstance, waitingByInstance, setSessionView } = get()
    instances
      .filter(({ id }) => !busyByInstance[id] && !waitingByInstance[id])
      .forEach(({ id }) => setSessionView(cwd, id, on ? 'chat' : 'terminal'))
    persist(cwd, get().instances)
  },

  loadInstancesFromSession: (data) => {
    const fromAgent = parseSaved(data?.agentSessions)
    const saved = fromAgent.length > 0 ? fromAgent : parseSaved(data?.claudeInstances, 'claude')
    const instances = saved.length > 0 ? saved : [createInstance('claude', hueForInstanceIndex(0))]
    instances.forEach(openIfBridgeLike)
    set({ instances, activeInstanceId: instances[0].id })
  },

  toggleChatVisible: () => set((s) => ({ chatVisible: !s.chatVisible })),

  setChatVisible: (visible) => set({ chatVisible: visible }),

  sendSelection: (text, then) => {
    set((s) => ({ chatVisible: true, pendingInjection: text, injectionFollowUp: then ? { paste: then } : null, focusToken: s.focusToken + 1 }))
  },

  explainSelection: (text) => {
    set((s) => ({ chatVisible: true, pendingInjection: explainRequest(text), injectionFollowUp: { submit: true }, focusToken: s.focusToken + 1 }))
  },

  focusChat: () => {
    set((s) => ({ chatVisible: true, focusToken: s.focusToken + 1 }))
  },

  consumeInjection: () => set({ pendingInjection: null, injectionFollowUp: null }),

  newSession: (cwd, kind, rocky = false) => {
    const instances = get().instances
    const instance = createInstance(kind, nextHueForInstances(instances), rocky)
    openIfBridgeLike(instance)
    const nextInstances = [...instances, instance]
    set({ instances: nextInstances, activeInstanceId: instance.id, ...usagePanelsFor(instance) })
    persist(cwd, nextInstances)
    return instance.id
  },

  // Joins the list without being shown: the user is busy with something else.
  openSubSession: (cwd, { id, parentId, kind, name, command }) => {
    const instances = get().instances
    const parent = instances.find((inst) => inst.id === parentId)
    if (!parent || instances.some((inst) => inst.id === id)) return
    if (command) pendingTerminalCommands.set(id, command)
    newSubSessions.add(id)
    const nextInstances = [...instances, { id, kind, name, hue: parent.hue, parentId }]
    set({ instances: nextInstances })
    persist(cwd, nextInstances)
  },

  moveInstance: (cwd, dragId, targetId, placement) => {
    const instances = get().instances
    const dragged = instances.find((inst) => inst.id === dragId)
    if (!dragged || dragId === targetId || !instances.some((inst) => inst.id === targetId)) return
    const without = instances.filter((inst) => inst.id !== dragId)
    const targetIndex = without.findIndex((inst) => inst.id === targetId)
    const insertAt = placement === 'before' ? targetIndex : targetIndex + 1
    const nextInstances = [...without.slice(0, insertAt), dragged, ...without.slice(insertAt)]
    set({ instances: nextInstances })
    persist(cwd, nextInstances)
  },

  previousSession: (cwd) => {
    const active = selectActiveSession(get())
    if (!active || !isCliKind(active.kind)) return
    if (active.view === 'chat') {
      void useClaudeChatStore.getState().continueSession(cwd, active.id, active.kind)
      return
    }
    set((s) => ({ restartToken: s.restartToken + 1 }))
    window.api.claudeSpawn(cwd, get().activeInstanceId, 'continue', selectActiveSession(get())?.kind, codexAgentsEnabled())
  },

  resumeSession: (cwd) => {
    const active = selectActiveSession(get())
    if (!active || !isCliKind(active.kind)) return
    if (active.view === 'chat') {
      useClaudeChatStore.getState().pickSession(cwd, active.id, active.kind)
      return
    }
    set((s) => ({ restartToken: s.restartToken + 1 }))
    window.api.claudeSpawn(cwd, get().activeInstanceId, 'resume', active.kind, codexAgentsEnabled())
  },

  setActiveInstance: (id) => {
    const next = get().instances.find((inst) => inst.id === id)
    set({ activeInstanceId: id, ...usagePanelsFor(next) })
  },

  // Closing the last remaining instance is allowed — there's nothing left
  // to switch to, so the "+" in the activity bar becomes the only way back
  // in, same as before any session ever existed.
  closeInstance: (cwd: string, id: string) => {
    const { instances, activeInstanceId } = get()
    const closedIndex = instances.findIndex((inst) => inst.id === id)
    if (closedIndex === -1) return

    const nextInstances = instances.filter((inst) => inst.id !== id)
    endSession(instances[closedIndex])

    const nextActiveId =
      activeInstanceId !== id
        ? activeInstanceId
        // A sub-agent hands back to the session that started it.
        : (nextInstances.find((inst) => inst.id === instances[closedIndex].parentId) ?? nextInstances[Math.min(closedIndex, nextInstances.length - 1)])?.id ?? ''

    set({
      instances: nextInstances,
      activeInstanceId: nextActiveId,
      ...usagePanelsFor(nextInstances.find((inst) => inst.id === nextActiveId)),
      // Nothing left to show — collapse the chat panel instead of leaving
      // it open on an empty terminal. newSession()'s "+" click handler
      // already sets this back to true, so it reopens itself for free.
      ...(nextInstances.length === 0 ? { chatVisible: false } : {}),
    })
    persist(cwd, nextInstances)
  },

  closeAllInstances: (cwd) => {
    get().instances.forEach(endSession)
    set({ instances: [], activeInstanceId: '', chatVisible: false })
    persist(cwd, [])
  },

  closeSubSessions: (cwd, parentId) => {
    get().instances.filter((inst) => inst.parentId === parentId).forEach((inst) => get().closeInstance(cwd, inst.id))
  },

  closeOtherInstances: (cwd, keepId) => {
    const kept = get().instances.find((inst) => inst.id === keepId)
    if (!kept) return
    get().instances.filter((inst) => inst.id !== keepId).forEach(endSession)
    set({ instances: [kept], activeInstanceId: keepId, ...usagePanelsFor(kept) })
    persist(cwd, [kept])
  },

  compact: () => {
    const active = selectActiveSession(get())
    if (!active) return
    if (isCliKind(active.kind)) runSlashCommand(active, '/compact')
    // Bridge/llama: vIDE Compacting (summary written by the session's own model).
    else if (isBridgeLike(active.kind)) void useBridgeStore.getState().compact(active.id, llamaConnectionFor(active.kind))
  },
  clearContext: () => {
    const active = selectActiveSession(get())
    if (!active) return
    if (isCliKind(active.kind)) runSlashCommand(active, '/clear')
    else if (isTerminalKind(active.kind)) clearLiveTerminal(active.id)
    else useBridgeStore.getState().clearConversation(active.id)
  },
  usage: () => {
    if (!canShowUsage(selectActiveSession(get()))) return
    // Usage and Cost are mutually exclusive — opening one closes the other,
    // so at most one of these bottom panels is ever showing at a time.
    set((s) => {
      const usageOpen = !s.usageOpen
      return { usageOpen, costOpen: usageOpen ? false : s.costOpen }
    })
  },
  cost: () => {
    if (!canShowUsage(selectActiveSession(get()))) return
    set((s) => {
      const costOpen = !s.costOpen
      return { costOpen, usageOpen: costOpen ? false : s.usageOpen }
    })
  },
}))

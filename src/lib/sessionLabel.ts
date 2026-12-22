import { useCallback } from 'react'
import { useClaudeStore } from '@/stores/claudeStore'
import type { AgentSession } from '@/stores/claudeStore'
import { useFileStore } from '@/stores/fileStore'
import { isCodexKind, isTerminalKind } from '@/lib/agentKinds'
import { codexSessionTitle, sessionDisplayName, terminalSessionTitle } from '@/lib/claudeSessionName'
import { groupSessions } from '@/lib/subSessions'

// A session's name as the activity bar shows it (App.tsx autoTitleFor +
// sessionDisplayName), for places that name a session outside that bar.
export function sessionLabel(
  instances: AgentSession[],
  titleByInstance: Record<string, string>,
  projectRoot: string | null,
  id: string,
): string {
  const inst = instances.find((i) => i.id === id)
  if (!inst) return 'Session'
  const top = groupSessions(instances).top
  const terminalIds = top.filter((i) => isTerminalKind(i.kind)).map((i) => i.id)
  const codexIds = top.filter((i) => isCodexKind(i.kind)).map((i) => i.id)
  const auto = isTerminalKind(inst.kind) ? terminalSessionTitle(terminalIds.indexOf(id))
    : isCodexKind(inst.kind) ? codexSessionTitle(titleByInstance[id], projectRoot, codexIds.indexOf(id))
      : titleByInstance[id]
  return sessionDisplayName(inst, auto, Math.max(0, top.findIndex((i) => i.id === id)))
}

export function sessionLabelNow(id: string): string {
  const { instances, titleByInstance } = useClaudeStore.getState()
  return sessionLabel(instances, titleByInstance, useFileStore.getState().projectRoot, id)
}

export function useSessionLabel(id: string): string {
  const projectRoot = useFileStore((s) => s.projectRoot)
  return useClaudeStore((s) => sessionLabel(s.instances, s.titleByInstance, projectRoot, id))
}

// The Meet tab's name: "<session> · Meet".
function meetTitleFor(instances: AgentSession[], titleByInstance: Record<string, string>, projectRoot: string | null, sessionId: string): string {
  const known = instances.some((i) => i.id === sessionId)
  return `${known ? sessionLabel(instances, titleByInstance, projectRoot, sessionId) : 'Agents'} · Meet`
}

export function meetTitle(sessionId: string): string {
  const { instances, titleByInstance } = useClaudeStore.getState()
  return meetTitleFor(instances, titleByInstance, useFileStore.getState().projectRoot, sessionId)
}

// For a list of tabs: a function that re-renders its caller when a title changes.
export function useMeetTitler(): (sessionId: string) => string {
  const instances = useClaudeStore((s) => s.instances)
  const titleByInstance = useClaudeStore((s) => s.titleByInstance)
  const projectRoot = useFileStore((s) => s.projectRoot)
  return useCallback((id: string) => meetTitleFor(instances, titleByInstance, projectRoot, id), [instances, titleByInstance, projectRoot])
}

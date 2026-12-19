import type { AgentSession } from '@/stores/claudeStore'

// Sub-agents Claude started since the app opened. They run right away; one
// brought back after a relaunch waits until it is clicked, so a row of old
// ones costs no memory.
export const newSubSessions = new Set<string>()

// Sessions with a row of their own, and those nested under each of them. A
// sub-agent whose Claude session was closed moves up.
export function groupSessions(sessions: AgentSession[]): { top: AgentSession[]; nested: Map<string, AgentSession[]> } {
  const ids = new Set(sessions.map((session) => session.id))
  const top: AgentSession[] = []
  const nested = new Map<string, AgentSession[]>()
  for (const session of sessions) {
    if (!session.parentId || !ids.has(session.parentId)) top.push(session)
    else nested.set(session.parentId, [...(nested.get(session.parentId) ?? []), session])
  }
  return { top, nested }
}

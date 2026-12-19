import { selectActiveSession, useClaudeStore } from '@/stores/claudeStore'
import { useBridgeStore } from '@/stores/bridgeStore'
import { isBridgeLike } from './agentKinds'

// Whether the active session is working or waiting for an answer from the
// user, so a new message shouldn't be sent to it.
export function useActiveModelBusy(): boolean {
  const session = useClaudeStore(selectActiveSession)
  const id = session?.id ?? ''
  const cliBusy = useClaudeStore((s) => !!s.busyByInstance[id] || !!s.waitingByInstance[id])
  const chatBusy = useBridgeStore((s) => !!s.conversations[id]?.streaming || !!s.conversations[id]?.compacting)
  return session && isBridgeLike(session.kind) ? chatBusy : cliBusy
}

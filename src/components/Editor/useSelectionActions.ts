import { selectActiveSession, useClaudeStore } from '@/stores/claudeStore'
import { useLlamaModelsStore } from '@/stores/llamaModelsStore'
import { agentLabel, isTerminalKind } from '@/lib/agentKinds'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { useActiveModelBusy } from '@/lib/modelBusy'

// What can be done with highlighted code right now, for the selection bar and
// the right-click menu. Inline Edit is its own Claude request, so it works
// whatever the session does.
export function useSelectionActions() {
  const session = useClaudeStore(selectActiveSession)
  const llamaModels = useLlamaModelsStore((s) => s.models)
  const busy = useActiveModelBusy()
  const canInlineEdit = useInlineEditSettingsStore((s) => s.enabled)
  return {
    session,
    sendLabel: session ? `Send to ${agentLabel(session.kind, llamaModels)}` : null,
    canInlineEdit,
    canExplain: !!session && !isTerminalKind(session.kind),
    busy,
  }
}

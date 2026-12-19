import { useClaudeStore, type AgentSession } from '@/stores/claudeStore'
import { useBridgeStore } from '@/stores/bridgeStore'
import { isCodexKind, isLlamaKind, isRockyCliKind, isTerminalKind } from '@/lib/agentKinds'
import { pickRockyGif } from '@/assets/rockyGifs'
import { ClaudeStatusIcon } from './ClaudeStatusIcon'
import { BridgeIcon, CodexIcon, LlamaIcon, RockyIcon, TerminalIcon } from './ActivityBar'

// Shape says what kind of agent a session is; the hue tells sessions apart.
// Claude and Rocky busy state comes from the PTY (ClaudeStatusIcon, each with
// its own working gifs), and so does Codex's, whose icon pulses instead;
// Bridge/llama sessions are busy while their conversation is streaming.
export function SessionIcon({ session }: { session: AgentSession }) {
  const streaming = useBridgeStore((s) => s.conversations[session.id]?.streaming ?? false)
  const busy = useClaudeStore((s) => s.busyByInstance[session.id] ?? false)
  if (session.kind === 'claude') return <ClaudeStatusIcon instanceId={session.id} color={session.hue} />
  if (isRockyCliKind(session.kind)) {
    return (
      <ClaudeStatusIcon
        instanceId={session.id}
        color={session.hue}
        pickGif={pickRockyGif}
        idleIcon={<RockyIcon color={session.hue} />}
      />
    )
  }
  if (isCodexKind(session.kind)) {
    return <span className={['flex', busy ? 'animate-pulse' : ''].join(' ')} style={{ color: session.hue }}><CodexIcon /></span>
  }
  if (isTerminalKind(session.kind)) return <span className="flex" style={{ color: session.hue }}><TerminalIcon /></span>
  return (
    <span className={['flex', streaming ? 'animate-pulse' : ''].join(' ')} style={{ color: session.hue }}>
      {session.rocky ? <RockyIcon color={session.hue} /> : isLlamaKind(session.kind) ? <LlamaIcon /> : <BridgeIcon color={session.hue} />}
    </span>
  )
}

import type { AgentSession } from '@/stores/claudeStore'
import { useBridgeStore } from '@/stores/bridgeStore'
import { isCodexKind, isLlamaKind, isRockyCliKind, isTerminalKind } from '@/lib/agentKinds'
import { pickCodexGif } from '@/assets/codexGifs'
import { pickRockyGif } from '@/assets/rockyGifs'
import { ClaudeStatusIcon } from './ClaudeStatusIcon'
import { BridgeIcon, CodexIcon, LlamaIcon, RockyIcon, TerminalIcon } from './ActivityBar'

// Shape says what kind of agent a session is; the hue tells sessions apart.
// Claude, Rocky and Codex busy state comes from the PTY (ClaudeStatusIcon, each
// with its own working gifs); Bridge/llama sessions are busy while their
// conversation is streaming. `still` leaves the busy state out.
export function SessionIcon({ session, still = false }: { session: AgentSession; still?: boolean }) {
  const streaming = useBridgeStore((s) => s.conversations[session.id]?.streaming ?? false) && !still
  if (session.kind === 'claude') return <ClaudeStatusIcon instanceId={session.id} color={session.hue} still={still} />
  if (isRockyCliKind(session.kind)) {
    return (
      <ClaudeStatusIcon
        instanceId={session.id}
        color={session.hue}
        still={still}
        pickGif={pickRockyGif}
        idleIcon={<RockyIcon color={session.hue} />}
      />
    )
  }
  if (isCodexKind(session.kind)) {
    return (
      <ClaudeStatusIcon
        instanceId={session.id}
        color={session.hue}
        still={still}
        pickGif={pickCodexGif}
        idleIcon={<span className="flex" style={{ color: session.hue }}><CodexIcon /></span>}
        alt="Codex is working"
      />
    )
  }
  if (isTerminalKind(session.kind)) return <span className="flex" style={{ color: session.hue }}><TerminalIcon /></span>
  return (
    <span className={['flex', streaming ? 'animate-pulse' : ''].join(' ')} style={{ color: session.hue }}>
      {session.rocky ? <RockyIcon color={session.hue} /> : isLlamaKind(session.kind) ? <LlamaIcon /> : <BridgeIcon color={session.hue} />}
    </span>
  )
}

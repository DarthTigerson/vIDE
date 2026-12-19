import { useState } from 'react'
import type { AssistantKind, SubagentInfo } from '@/types/api'
import { pickClaudeGif } from '@/assets/claudeGifs'
import { pickRockyGif } from '@/assets/rockyGifs'
import { gifHueRotationDeg } from '@/lib/claudeInstanceHues'

// A smaller version of its session's working gif, in the session's color,
// then a check once the subagent has finished.
export function SubagentIcon({ agent, kind, color }: { agent: SubagentInfo; kind: AssistantKind; color: string }) {
  const [gif] = useState(kind === 'rocky' ? pickRockyGif : pickClaudeGif)
  if (agent.status === 'done') {
    return (
      <svg width="0.875rem" height="0.875rem" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <img
      src={gif}
      alt="Subagent is working"
      className="h-[1.125rem] w-[1.125rem] object-contain"
      style={{ filter: `hue-rotate(${gifHueRotationDeg(color)}deg)` }}
    />
  )
}

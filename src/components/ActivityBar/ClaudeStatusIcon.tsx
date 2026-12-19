import { useEffect, useState, type ReactNode } from 'react'
import { useClaudeStore } from '@/stores/claudeStore'
import { ClaudeIcon } from './ActivityBar'
import { pickClaudeGif } from '@/assets/claudeGifs'
import { gifHueRotationDeg } from '@/lib/claudeInstanceHues'

const CYCLE_INTERVAL_MS = 60_000

// Swaps the static Claude logo for a randomly-picked looping gif whenever
// electron/claude.ts reports this specific instance as busy (see its
// ECHO_WINDOW_MS comment for how "busy" is inferred from PTY output
// timing), re-rolling the pick every minute so a long-running turn doesn't
// just freeze on one animation. The gif pool has no color variety of its
// own — every gif's mascot body is the same brand orange — so it's tinted
// toward this instance's own color via a CSS hue-rotate filter rather than
// picked from a set of pre-colored variants. Rocky Code and Codex pass their
// own gif picker and idle icon; their art shares the same orange base hue.
export function ClaudeStatusIcon({ instanceId, color, pickGif = pickClaudeGif, idleIcon, alt = 'Claude is working', still = false }: {
  instanceId: string
  color: string
  pickGif?: () => string
  idleIcon?: ReactNode
  alt?: string
  still?: boolean
}) {
  const busy = useClaudeStore((s) => s.busyByInstance[instanceId] ?? false) && !still
  const [gif, setGif] = useState<string | null>(null)

  useEffect(() => {
    if (!busy) {
      setGif(null)
      return
    }
    setGif(pickGif())
    const interval = setInterval(() => setGif(pickGif()), CYCLE_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [busy, pickGif])

  if (busy && gif) {
    return (
      <img
        src={gif}
        alt={alt}
        className="w-[1.375rem] h-[1.375rem] object-contain"
        style={{ filter: `hue-rotate(${gifHueRotationDeg(color)}deg)` }}
      />
    )
  }
  return idleIcon ?? <ClaudeIcon color={color} />
}

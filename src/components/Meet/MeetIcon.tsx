import { useClaudeStore } from '@/stores/claudeStore'

// A 2x2 grid of pages: the Meet's tab icon.
export function MeetIcon({ color, size = 15 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="shrink-0" style={color ? { color } : undefined} aria-hidden="true">
      <rect x="1.7" y="2.5" width="5.3" height="4.6" rx="1" />
      <rect x="9" y="2.5" width="5.3" height="4.6" rx="1" />
      <rect x="1.7" y="9" width="5.3" height="4.6" rx="1" />
      <rect x="9" y="9" width="5.3" height="4.6" rx="1" />
    </svg>
  )
}

// In the Meet's tab, in its session's colour.
export function MeetTabIcon({ sessionId }: { sessionId: string }) {
  const hue = useClaudeStore((s) => s.instances.find((i) => i.id === sessionId)?.hue)
  return <MeetIcon color={hue} />
}

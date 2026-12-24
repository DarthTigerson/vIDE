import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useClaudeStore } from '@/stores/claudeStore'
import { useMeetStore, tabsOfGroup, currentIndex, viewMode } from '@/stores/meetStore'
import { GAP, layoutTiles } from '@/lib/meetLayout'
import type { MeetMode } from '@/lib/meetLayout'
import { useSessionLabel } from '@/lib/sessionLabel'
import { MEET_UNGROUPED } from '@/components/Settings/paths'
import { MeetTile } from './MeetTile'

const MODES: { id: MeetMode; label: string }[] = [
  { id: 'grid', label: 'Grid' },
  { id: 'single', label: 'One page' },
  { id: 'pin', label: 'Pin' },
]
const FALLBACK_HUE = '#D97757'

// All the pages one main session and its sub-agents have open, view only
// until the user takes control of one. Rendered in a browser panel tab, or
// filling the window when expanded.
export function Meet({ sessionId, expanded = false }: { sessionId: string; expanded?: boolean }) {
  const allTabs = useMeetStore((s) => s.tabs)
  const view = useMeetStore((s) => s.views[sessionId]) ?? { mode: 'grid' as MeetMode, current: null }
  const lastActive = useMeetStore((s) => s.lastActive[sessionId])
  const tiles = useMemo(() => tabsOfGroup(allTabs, sessionId), [allTabs, sessionId])
  const hue = useClaudeStore((s) => s.instances.find((i) => i.id === sessionId)?.hue ?? FALLBACK_HUE)
  const known = useClaudeStore((s) => s.instances.some((i) => i.id === sessionId))
  const label = useSessionLabel(sessionId)
  const title = known && sessionId !== MEET_UNGROUPED ? label : 'Agents'
  const { setMode, select, step, setExpanded, setHeld } = useMeetStore.getState()

  const stageRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ w: width, h: height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Esc leaves the expanded Meet.
  useEffect(() => {
    if (!expanded) return
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setExpanded(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, setExpanded])

  const current = currentIndex(view, tiles)
  const mode = viewMode(view, tiles.length)
  const rects = layoutTiles(mode, tiles.length, current, Math.max(0, size.w - 2 * GAP), Math.max(0, size.h - 2 * GAP))

  const onKeyDown = (e: KeyboardEvent) => {
    if (mode !== 'single' || tiles.length < 2) return
    if (e.key === 'ArrowRight') step(sessionId, 1)
    else if (e.key === 'ArrowLeft') step(sessionId, -1)
    else if (/^[1-6]$/.test(e.key) && +e.key <= tiles.length) select(sessionId, tiles[+e.key - 1].tabId)
    else return
    e.preventDefault()
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#17181b] text-[#e7e7e9] outline-none" tabIndex={0} onKeyDown={onKeyDown} data-meet={sessionId}>
      <div className="flex shrink-0 items-center gap-3 border-b border-[#2e3036] px-3 py-1.5 text-sm">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: hue }} />
        <span className="truncate font-medium">{title}</span>
        <span className="shrink-0 text-xs text-[#9a9ca3]">{tiles.length} page{tiles.length === 1 ? '' : 's'}</span>
        <div className="flex-1" />
        <div role="group" aria-label="View" className="flex shrink-0 rounded-md bg-[#23252a] p-0.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              onClick={() => setMode(sessionId, m.id)}
              className={`rounded px-2.5 py-0.5 text-xs ${mode === m.id ? 'bg-[#3a3d44] text-[#e7e7e9]' : 'text-[#9a9ca3] hover:text-[#e7e7e9]'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          title={expanded ? 'Back to the tab (Esc)' : 'Fill the whole vIDE window'}
          onClick={() => setExpanded(expanded ? null : sessionId)}
          className="shrink-0 rounded-md border border-[#2e3036] px-2.5 py-0.5 text-xs text-[#9a9ca3] hover:text-[#e7e7e9]"
        >
          {expanded ? 'Exit' : 'Expand'}
        </button>
      </div>
      <div ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden">
        <div className="absolute" style={{ inset: GAP }}>
          {size.w > 0 && tiles.map((tab, i) => (
            <MeetTile
              key={tab.tabId}
              tab={tab}
              rect={rects[i] ?? null}
              big={mode !== 'grid' && i === current}
              active={tab.tabId === lastActive}
              onSelect={() => { if (mode !== 'single' || i !== current) select(sessionId, tab.tabId) }}
              onHeld={(held) => setHeld(sessionId, tab.tabId, held)}
            />
          ))}
        </div>
        {size.w > 0 && mode === 'single' && tiles.length > 1 && (
          <div className="absolute bottom-[18px] left-1/2 z-[5] flex -translate-x-1/2 gap-1.5 rounded-[10px] bg-[rgba(18,18,20,.86)] p-1.5" role="group" aria-label="Jump to page">
            {tiles.map((tab, i) => (
              <JumpButton key={tab.tabId} index={i} tab={tab} current={i === current} onClick={() => select(sessionId, tab.tabId)} />
            ))}
          </div>
        )}
        {tiles.length === 0 && (
          <div className="absolute inset-0 grid place-items-center text-sm text-[#9a9ca3]">No agent pages are open.</div>
        )}
      </div>
    </div>
  )
}

function JumpButton({ index, tab, current, onClick }: { index: number; tab: { ownerInstanceId: string; mainSessionId: string; tabId: string }; current: boolean; onClick: () => void }) {
  const hue = useClaudeStore((s) => (s.instances.find((i) => i.id === (tab.ownerInstanceId || tab.mainSessionId)) ?? s.instances.find((i) => i.id === tab.mainSessionId))?.hue ?? FALLBACK_HUE)
  return (
    <button
      type="button"
      aria-current={current}
      aria-label={`Page ${index + 1}`}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-md px-[9px] py-1 text-[0.78rem] font-medium ${current ? 'bg-[#3a3d44] text-[#e7e7e9]' : 'text-[#9a9ca3] hover:text-[#e7e7e9]'}`}
    >
      <span className="h-2 w-2 rounded-full" style={{ background: hue }} />
      {index + 1}
    </button>
  )
}

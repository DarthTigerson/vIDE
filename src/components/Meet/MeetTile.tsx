import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, WheelEvent } from 'react'
import type { MeetTab } from '@/types/api'
import { useClaudeStore } from '@/stores/claudeStore'
import { useFileStore } from '@/stores/fileStore'
import { useMeetStore, RING_MS } from '@/stores/meetStore'
import { isCodexKind, isRockyCliKind } from '@/lib/agentKinds'
import { sessionLabel } from '@/lib/sessionLabel'
import { pageScale } from '@/lib/meetLayout'
import type { Rect } from '@/lib/meetLayout'
import { pickClaudeGif } from '@/assets/claudeGifs'
import { pickRockyGif } from '@/assets/rockyGifs'
import { pickCodexGif } from '@/assets/codexGifs'
import { gifHueRotationDeg } from '@/lib/claudeInstanceHues'
import { keyInputs, modifiersOf } from '@/lib/meetInput'
import { isMac } from '@/lib/platform'

// Tiles narrower than this drop the caption, URL and tag.
const SMALL_TILE_PX = 260
const FALLBACK_HUE = '#D97757'
// The name a sub-agent's first page has until it is given another.
const DEFAULT_LABEL = 'Sub-agent'
const MOUSE_BUTTONS = ['left', 'middle', 'right'] as const

// What a tile shows about the session behind it: its colour, name, logo kind,
// and whether it has finished. A page opened by a built-in subagent belongs to
// the main session itself; a session's own page is named after the session.
function useTileOwner(tab: MeetTab) {
  const projectRoot = useFileStore((s) => s.projectRoot)
  const ownerId = tab.ownerInstanceId || tab.mainSessionId
  const hue = useClaudeStore((s) => (s.instances.find((i) => i.id === ownerId) ?? s.instances.find((i) => i.id === tab.mainSessionId))?.hue ?? FALLBACK_HUE)
  const kind = useClaudeStore((s) => s.instances.find((i) => i.id === ownerId)?.kind ?? 'claude')
  const isSub = useClaudeStore((s) => !!s.instances.find((i) => i.id === ownerId)?.parentId)
  const name = useClaudeStore((s) =>
    !tab.label || tab.label === DEFAULT_LABEL
      ? sessionLabel(s.instances, s.titleByInstance, projectRoot, ownerId)
      : tab.label)
  // A session is done once it stops working; a built-in subagent's page, once
  // that subagent is (a page from browser_open_tab: once all of them are).
  const done = useClaudeStore((s) => {
    if (tab.subagentId) return (s.subagentsByInstance[tab.mainSessionId] ?? []).find((a) => a.id === tab.subagentId)?.status === 'done'
    if (isSub || !tab.label) return !(s.busyByInstance[ownerId] ?? false)
    const subagents = s.subagentsByInstance[tab.mainSessionId] ?? []
    return subagents.length > 0 && subagents.every((a) => a.status === 'done')
  })
  return { hue, kind, name, done }
}

function TileLogo({ kind, hue, done, small }: { kind: string; hue: string; done: boolean; small: boolean }) {
  const [gif] = useState(() => (isCodexKind(kind) ? pickCodexGif() : isRockyCliKind(kind) ? pickRockyGif() : pickClaudeGif()))
  return (
    <div
      className={`absolute grid place-items-center border bg-[rgba(18,18,20,.84)] ${small ? 'bottom-[5px] right-[5px] h-[26px] w-[26px] rounded-[7px]' : 'bottom-2 right-2 h-[38px] w-[38px] rounded-[9px]'}`}
      style={{ borderColor: `color-mix(in srgb, ${hue} 55%, transparent)`, color: hue }}
    >
      {done ? (
        <svg className={small ? 'h-4 w-4' : 'h-[22px] w-[22px]'} viewBox="0 0 24 24" fill="none" aria-label="Finished">
          <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <img src={gif} alt="" className={`object-contain ${small ? 'h-[19px] w-[19px]' : 'h-7 w-7'}`} style={{ filter: `hue-rotate(${gifHueRotationDeg(hue)}deg)` }} />
      )}
    </div>
  )
}

// One agent's page: a title bar and the latest frame. View only until the
// user takes control: then their mouse and keys go to the page (agents wait),
// until they give it back.
export function MeetTile({ tab, rect, big, active, onSelect, onHeld }: {
  tab: MeetTab
  rect: Rect | null
  big: boolean
  active: boolean
  onSelect: () => void
  onHeld: (held: boolean) => void
}) {
  const owner = useTileOwner(tab)
  const frame = useMeetStore((s) => s.frames[tab.tabId])
  const activity = useMeetStore((s) => s.activity[tab.tabId])
  const [ringOn, setRingOn] = useState(false)
  useEffect(() => {
    if (!activity?.point) return
    setRingOn(true)
    const timer = setTimeout(() => setRingOn(false), RING_MS)
    return () => clearTimeout(timer)
  }, [activity])

  const pageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tab.held) pageRef.current?.focus()
  }, [tab.held])

  const small = !!rect && rect.w < SMALL_TILE_PX
  const scale = rect ? pageScale(rect.w) : 1
  const send = (input: Parameters<typeof window.api.meetInput>[1]) => window.api.meetInput(tab.tabId, input)
  // Tile pixels to page pixels.
  const at = (e: MouseEvent | WheelEvent) => {
    const box = pageRef.current!.getBoundingClientRect()
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale }
  }
  const mouse = (type: 'mouseDown' | 'mouseUp' | 'mouseMove') => (e: MouseEvent) => {
    if (type === 'mouseDown') pageRef.current?.focus()
    e.preventDefault()
    send({ type, ...at(e), button: MOUSE_BUTTONS[e.button] ?? 'left', clickCount: Math.max(1, e.detail), modifiers: modifiersOf(e) })
  }
  const key = (phase: 'down' | 'up') => (e: KeyboardEvent) => {
    // Every key is the page's, not vIDE's (Esc too: Give back is the way out).
    e.preventDefault()
    e.stopPropagation()
    for (const input of keyInputs(e, phase, isMac)) send(input)
  }
  const controls = tab.held
    ? {
        tabIndex: 0,
        onMouseDown: mouse('mouseDown'),
        onMouseUp: mouse('mouseUp'),
        onMouseMove: mouse('mouseMove'),
        onContextMenu: (e: MouseEvent) => e.preventDefault(),
        onWheel: (e: WheelEvent) => send({ type: 'mouseWheel', ...at(e), deltaX: e.deltaX, deltaY: e.deltaY, modifiers: modifiersOf(e) }),
        onKeyDown: key('down'),
        onKeyUp: key('up'),
        onClick: (e: MouseEvent) => e.stopPropagation(),
      }
    : {}
  const style = {
    '--hue': owner.hue,
    ...(rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : {}),
  } as CSSProperties

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={`${owner.name} page, ${tab.held ? 'you are in control' : 'view only'}`}
      data-meet-tile={tab.tabId}
      hidden={!rect}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onSelect() }}
      className={[
        'absolute overflow-hidden rounded-[9px] border-2 bg-[#2b2d31] outline-none transition-[left,top,width,height,border-color,box-shadow] duration-[350ms] ease-out motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-accent',
        big || tab.held ? 'cursor-default' : 'cursor-zoom-in',
        tab.held ? 'border-accent ring-[3px] ring-accent/30' : active ? 'border-[var(--hue)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--hue)_28%,transparent)]' : 'border-[#2e3036]',
      ].join(' ')}
      style={style}
    >
      <div className="flex h-[26px] items-center gap-[7px] whitespace-nowrap bg-[#202226] px-2 text-[0.72rem] text-[#e7e7e9]">
        <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: owner.hue }} />
        <span className="truncate font-semibold">{owner.name}</span>
        {!small && (
          <>
            <span className="min-w-0 flex-1 truncate font-mono text-[0.68rem] text-[#9a9ca3]">{tab.url}</span>
            {tab.held
              ? <span className="shrink-0 rounded bg-accent/20 px-[5px] text-[0.66rem] text-accent">You're in control</span>
              : <span className="shrink-0 rounded border border-[#2e3036] px-[5px] text-[0.66rem] text-[#9a9ca3]">View only</span>}
          </>
        )}
        {small && <span className="flex-1" />}
        <button
          type="button"
          title={tab.held ? 'Give the page back to the agent' : 'Take control of this page: the agent waits until you give it back'}
          onClick={(e) => { e.stopPropagation(); onHeld(!tab.held) }}
          className={`shrink-0 rounded px-[6px] text-[0.66rem] font-medium ${tab.held ? 'bg-accent text-on-accent hover:opacity-90' : 'border border-[#2e3036] text-[#e7e7e9] hover:bg-white/10'}`}
        >
          {tab.held ? 'Give back' : small ? 'Take' : 'Take control'}
        </button>
        <button
          type="button"
          title="Open a copy in vIDE browser"
          aria-label="Open a copy in vIDE browser"
          onClick={(e) => { e.stopPropagation(); void window.api.meetOpenCopy(tab.tabId) }}
          className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded text-[#9a9ca3] hover:bg-white/10 hover:text-[#e7e7e9]"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 4h6v6" />
            <path d="M20 4l-9 9" />
            <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
          </svg>
        </button>
      </div>
      <div ref={pageRef} {...controls} className="absolute inset-x-0 bottom-0 top-[26px] overflow-hidden bg-white outline-none">
        {frame ? (
          <img src={frame} alt="" draggable={false} className="pointer-events-none h-full w-full select-none object-fill" />
        ) : (
          <div className="grid h-full place-items-center bg-[#2b2d31] px-3 text-center text-xs text-[#9a9ca3]">Waiting for the page…</div>
        )}
        {activity?.point && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--hue)] bg-[color-mix(in_srgb,var(--hue)_25%,transparent)] transition-[left,top,opacity] duration-500 motion-reduce:transition-none ${ringOn ? 'opacity-100' : 'opacity-0'}`}
            style={{ left: activity.point.x * scale, top: activity.point.y * scale }}
          />
        )}
        {activity && !small && !tab.held && (
          <div className="absolute bottom-2 left-2 max-w-[calc(100%-70px)] truncate rounded-md bg-[rgba(18,18,20,.84)] px-[9px] py-1 text-[0.72rem] text-white">
            <b className="font-semibold" style={{ color: owner.hue }}>{activity.action}</b> {activity.detail}
          </div>
        )}
        <TileLogo kind={owner.kind} hue={owner.hue} done={owner.done} small={small} />
      </div>
    </div>
  )
}

import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { PreviousSessionIcon, ResumeSessionIcon, CompactIcon, ClearIcon, RenameIcon } from './ActivityBar'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import type { AssistantKind } from '@/types/api'
import { isCliKind, isTerminalKind } from '@/lib/agentKinds'

interface Props {
  x: number
  y: number
  kind: AssistantKind
  // Omitted for a nested sub-agent, whose row has no name field.
  onRename?: () => void
  onContinuePreviousSession: () => void
  onResumeSession: () => void
  onRestorePrevious: () => void
  // Claude sessions only: the view it is in now, and how to show the other one.
  view?: 'chat' | 'terminal'
  onSwitchView?: () => void
  onCompact: () => void
  onClear: () => void
  onCloseSession: () => void
  onCloseAllSessions: () => void
  // Omitted when this is the only session — the row is hidden, since there
  // would be nothing to close.
  onCloseOtherSessions?: () => void
  // Closes the sessions Claude started from this one. Only Claude sessions have
  // the row; null greys it out, as there are none open.
  onCloseSubAgents?: (() => void) | null
  // The session's color, for the line that also joins its nested rows.
  color?: string
  onClose: () => void
}

function SwitchViewIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4" />
    </svg>
  )
}

export function ClaudeSessionContextMenu({
  x,
  y,
  kind,
  onRename,
  onContinuePreviousSession,
  onResumeSession,
  onRestorePrevious,
  view,
  onSwitchView,
  onCompact,
  onClear,
  onCloseSession,
  onCloseAllSessions,
  onCloseOtherSessions,
  onCloseSubAgents,
  color,
  onClose,
}: Props) {
  useCoverNativeViews()
  const isCli = isCliKind(kind)
  const isTerminal = isTerminalKind(kind)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = () => onClose()
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [onClose])

  // Measure the actual rendered menu and clamp for real, before paint —
  // matches RefContextMenu / CommitContextMenu.
  useLayoutEffect(() => {
    if (!menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(x, y, rect.width, rect.height)
    menuRef.current.style.left = `${clamped.x}px`
    menuRef.current.style.top = `${clamped.y}px`
  }, [x, y])

  return createPortal(
    <div
      ref={menuRef}
      className="fixed z-[200] w-52 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
    >
      {onRename && <><button
        type="button"
        onClick={() => { onRename(); onClose() }}
        className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
      >
        <RenameIcon />
        Rename…
      </button>
      <div className="my-1 h-px bg-border" /></>}
      {onSwitchView && (
        <button
          type="button"
          onClick={() => { onSwitchView(); onClose() }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
        >
          <SwitchViewIcon />
          {view === 'chat' ? 'Switch to Terminal' : 'Switch to Chat (Beta)'}
        </button>
      )}
      {/* Both end in the CLI's own screen, which a chat doesn't have. */}
      {isCli && view === 'chat' ? null : isCli ? (
        <>
          <button
            type="button"
            onClick={() => { onContinuePreviousSession(); onClose() }}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
          >
            <PreviousSessionIcon />
            Continue Previous Session
          </button>
          <button
            type="button"
            onClick={() => { onResumeSession(); onClose() }}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
          >
            <ResumeSessionIcon />
            Resume Session…
          </button>
        </>
      ) : !isTerminal && (
        <button
          type="button"
          onClick={() => { onRestorePrevious(); onClose() }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
        >
          <PreviousSessionIcon />
          Restore Previous Conversation
        </button>
      )}
      {!isTerminal && <div className="my-1 h-px bg-border" />}
      {!isTerminal && (
        <button
          type="button"
          onClick={() => { onCompact(); onClose() }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
        >
          <CompactIcon />
          Compact
        </button>
      )}
      <button
        type="button"
        onClick={() => { onClear(); onClose() }}
        className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
      >
        <ClearIcon />
        Clear
      </button>
      <div className="my-1 h-px bg-border" />
      <button
        type="button"
        onClick={() => { onCloseSession(); onClose() }}
        className="w-full rounded-sm px-2 py-1.5 text-left text-xs text-red-300 transition-colors hover:bg-red-500/15 hover:text-red-200"
      >
        Close Session
      </button>
      {onCloseSubAgents !== undefined && (
        <button
          type="button"
          disabled={!onCloseSubAgents}
          onClick={() => { onCloseSubAgents?.(); onClose() }}
          className="relative w-full rounded-sm py-1.5 pl-5 pr-2 text-left text-xs text-red-300 transition-colors hover:bg-red-500/15 hover:text-red-200 disabled:cursor-not-allowed disabled:text-fg-muted disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <span aria-hidden="true" className="absolute inset-y-0 left-2.5 w-px opacity-45" style={{ background: color ?? 'currentColor' }} />
          Close Sub-agents
        </button>
      )}
      {onCloseOtherSessions && (
        <button
          type="button"
          onClick={() => { onCloseOtherSessions(); onClose() }}
          className="w-full rounded-sm px-2 py-1.5 text-left text-xs text-red-300 transition-colors hover:bg-red-500/15 hover:text-red-200"
        >
          Close Other Sessions
        </button>
      )}
      <button
        type="button"
        onClick={() => { onCloseAllSessions(); onClose() }}
        className="w-full rounded-sm px-2 py-1.5 text-left text-xs text-red-300 transition-colors hover:bg-red-500/15 hover:text-red-200"
      >
        Close All Sessions
      </button>
    </div>,
    document.body
  )
}

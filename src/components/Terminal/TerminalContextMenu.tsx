import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { ShortcutKeys } from '@/components/ui/ShortcutKeys'
import { isMac } from '@/lib/platform'
import { copyText } from '@/lib/copyText'
import { formatTerminalSelectionForAssistant } from '@/lib/sendSelectionToAssistant'
import { useClaudeStore } from '@/stores/claudeStore'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { ScriptsSubmenu } from '@/components/Scripts/ScriptsSubmenu'
import { runScriptInTerminal } from '@/lib/runScript'

const SEND_HINT = isMac ? '⌘L' : 'Ctrl+L'

function MenuButton({ children, hint, disabled, onClick }: {
  children: ReactNode
  hint?: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center justify-between gap-4 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted transition-colors hover:bg-white/5 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted"
    >
      <span>{children}</span>
      {hint && <ShortcutKeys shortcut={hint} />}
    </button>
  )
}

// Right-click menu for a terminal tab. `selection` is read by the caller at
// the moment the menu opens, so the actions act on what was highlighted then.
// `onPaste` is set only for terminals that take input (not the Docker log
// view); it receives the clipboard text, which the caller hands to
// `xterm.paste()` so bracketed paste works like a keyboard paste.
// `terminalId` is set only for real shells — it adds the Scripts submenu,
// which types the picked script into this terminal (not the Docker log view).
// `copyPasteOnly` drops Send to Claude and Scripts (the Claude panel itself).
// `onCopy` replaces the default Copy action and keeps the row enabled with no
// xterm selection: the Claude panel uses it when Claude Code owns the mouse
// (fullscreen TUI), where Claude Code has already copied the highlight itself.
// `switchView` adds a row that shows a Claude session in its other view.
export function TerminalContextMenu({ x, y, selection, terminalId, onPaste, onCopy, copyPasteOnly, switchView, onClose }: {
  x: number
  y: number
  selection: string
  terminalId?: string
  onPaste?: (text: string) => void
  onCopy?: () => void
  copyPasteOnly?: boolean
  switchView?: { label: string; onClick: () => void }
  onClose: () => void
}) {
  useCoverNativeViews()
  const menuRef = useRef<HTMLDivElement>(null)
  const hasSelection = selection.length > 0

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
      <MenuButton
        disabled={!hasSelection && !onCopy}
        onClick={() => {
          if (onCopy) onCopy()
          else copyText(selection)
          onClose()
        }}
      >
        Copy
      </MenuButton>
      {onPaste && (
        <MenuButton
          onClick={() => {
            onClose()
            navigator.clipboard.readText()
              .then((text) => { if (text) onPaste(text) })
              .catch((error) => console.error('Paste from clipboard failed', error))
          }}
        >
          Paste
        </MenuButton>
      )}
      {!copyPasteOnly && <MenuButton
        disabled={!hasSelection}
        hint={SEND_HINT}
        onClick={() => {
          useClaudeStore.getState().sendSelection(formatTerminalSelectionForAssistant(selection))
          onClose()
        }}
      >
        Send to Claude
      </MenuButton>}
      {switchView && (
        <>
          <div className="my-1 h-px bg-border" />
          <MenuButton onClick={() => { onClose(); switchView.onClick() }}>{switchView.label}</MenuButton>
        </>
      )}
      {terminalId && !copyPasteOnly && (
        <>
          <div className="my-1 h-px bg-border" />
          <ScriptsSubmenu
            onPick={(script) => {
              runScriptInTerminal(script, terminalId)
              onClose()
            }}
          />
        </>
      )}
    </div>,
    document.body
  )
}

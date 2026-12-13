import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { BrowserTabIcon } from '@/components/Sidebar/FileIcon'

export type NewTabChoice = 'blank' | 'browser'

const CHOICES: { value: NewTabChoice; label: string }[] = [
  { value: 'blank', label: 'Blank file' },
  { value: 'browser', label: 'Browser' },
]

function BlankFileIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true" className="shrink-0">
      <path d="M4 1.5h5l3.5 3.5v9.5H4z" />
      <path d="M9 1.5V5h3.5" />
    </svg>
  )
}

// The tab bar's "+" menu for Settings > General > "New tab button" set to
// "Choose each time". Anchored under the button's right edge; closes on an
// outside click or Escape, and arrow keys move between the two rows.
export function NewTabMenu({ x, y, onPick, onClose }: {
  // Right edge and top of the menu, in viewport coordinates.
  x: number
  y: number
  onPick: (choice: NewTabChoice) => void
  onClose: () => void
}) {
  useCoverNativeViews()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
      if (items.length === 0) return
      e.preventDefault()
      const index = items.indexOf(document.activeElement as HTMLButtonElement)
      const step = e.key === 'ArrowDown' ? 1 : -1
      items[(index + step + items.length) % items.length].focus()
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const rect = menu.getBoundingClientRect()
    const clamped = clampToViewport(x - rect.width, y, rect.width, rect.height)
    menu.style.left = `${clamped.x}px`
    menu.style.top = `${clamped.y}px`
    menu.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }, [x, y])

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="New tab"
      className="fixed z-[200] w-40 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
    >
      {CHOICES.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          role="menuitem"
          onClick={() => { onPick(value); onClose() }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted outline-none transition-colors hover:bg-white/5 hover:text-fg focus-visible:bg-white/5 focus-visible:text-fg"
        >
          {value === 'browser' ? <BrowserTabIcon /> : <BlankFileIcon />}
          {label}
        </button>
      ))}
    </div>,
    document.body,
  )
}

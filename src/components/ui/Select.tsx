import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clampToViewport } from './clampToViewport'
import { useCoverNativeViews } from '@/lib/nativeViewCover'

export interface SelectOption {
  value: string
  label: string
  style?: React.CSSProperties
  // Drawn before the label, in the menu and on the button.
  icon?: React.ReactNode
  // Muted text after the label, e.g. a count.
  hint?: string
}

// Custom replacement for a native <select> — the browser's own dropdown
// list can't be themed, so this portals a menu styled like the app's other
// popups (TabContextMenu, the assistant switcher in App.tsx) instead.
export function Select({ id, value, onChange, options, disabled, compact, chip, field, ariaLabel }: {
  id?: string
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  disabled?: boolean
  compact?: boolean
  // Small enough for a toolbar; its menu is as wide as its longest option.
  chip?: boolean
  // Sized like a sidebar search box (h-7, small corners), to sit under one.
  field?: boolean
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  useCoverNativeViews(open && !disabled)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuStyle, setMenuStyle] = useState<{ left: number; top: number; width: number }>({ left: 0, top: 0, width: 0 })

  const selected = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    // Capture, as another Select's button keeps its click to itself.
    const close = (e: MouseEvent) => {
      const at = e.target as Node
      if (!triggerRef.current?.contains(at) && !menuRef.current?.contains(at)) setOpen(false)
    }
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('click', close, true)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close, true)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const rect = triggerRef.current.getBoundingClientRect()
    const menuHeight = menuRef.current?.getBoundingClientRect().height ?? 0
    const menuWidth = chip ? menuRef.current?.getBoundingClientRect().width ?? 0 : rect.width
    // Above the trigger when there is no room below, so it never covers it.
    const above = rect.bottom + 4 + menuHeight > window.innerHeight && rect.top - 4 - menuHeight >= 0
    const clamped = clampToViewport(rect.left, above ? rect.top - 4 - menuHeight : rect.bottom + 4, menuWidth, menuHeight)
    setMenuStyle({ left: clamped.x, top: clamped.y, width: rect.width })
    menuRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [open, chip])

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') triggerRef.current?.focus()
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }

  const padding = chip || field ? 'h-7 px-2' : compact ? 'px-2 py-1.5' : 'px-3 py-2.5 pr-9'
  const textSize = chip || compact || field ? 'text-xs' : 'text-sm'

  return (
    <div className="relative">
      <button
        id={id}
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        className={[
          'w-full flex items-center justify-between gap-2 border border-border bg-bg text-left transition-colors focus:outline-hidden focus:border-accent/60',
          chip ? 'rounded-md text-fg-muted hover:text-fg' : field ? 'rounded-sm text-fg' : 'rounded-lg text-fg',
          padding, textSize,
          disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
        ].join(' ')}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.icon}
          <span className="truncate" style={selected?.style}>{selected?.label ?? ''}</span>
          {selected?.hint && <span className="shrink-0 text-fg-subtle">{selected.hint}</span>}
        </span>
        {!compact && (
          <span className="pointer-events-none shrink-0 text-fg-subtle text-xs">▾</span>
        )}
      </button>

      {open && !disabled && createPortal(
        <div
          ref={menuRef}
          role="listbox"
          aria-label={ariaLabel}
          className="fixed z-[200] max-h-64 overflow-y-auto rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
          style={{ left: menuStyle.left, top: menuStyle.top, ...(chip ? { minWidth: menuStyle.width, maxWidth: '20rem' } : { width: menuStyle.width }) }}
          onKeyDown={onMenuKeyDown}
          onClick={(e) => e.stopPropagation()}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  // First, so onChange may move the focus elsewhere.
                  triggerRef.current?.focus()
                  onChange(opt.value)
                  setOpen(false)
                }}
                className={[
                  'flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left transition-colors focus:outline-hidden',
                  chip || field ? 'text-xs' : 'text-sm',
                  isSelected ? 'bg-accent/10 text-fg' : 'text-fg-muted hover:bg-white/5 hover:text-fg focus-visible:bg-white/5 focus-visible:text-fg',
                ].join(' ')}
                style={opt.style}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  {opt.icon}
                  <span className="truncate">{opt.label}</span>
                  {opt.hint && <span className="ml-auto shrink-0 text-fg-subtle">{opt.hint}</span>}
                </span>
                {isSelected ? <CheckIcon /> : opt.hint !== undefined && <span className="w-3.5 shrink-0" />}
              </button>
            )
          })}
        </div>,
        document.body
      )}
    </div>
  )
}

function CheckIcon() {
  return (
    <svg
      className="shrink-0 text-accent"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M5 12.5L10 17.5L19 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

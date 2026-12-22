import type { ReactNode } from 'react'

// Pieces of the browser tab's chrome (BrowserTab's Device menu), shared with
// the canvas toolbar so its version picker looks the same.

export function DropdownItem({
  checked,
  hint,
  onClick,
  children,
}: {
  checked?: boolean
  hint?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      onClick={onClick}
      className="flex w-full items-center gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-left text-xs text-fg-muted hover:bg-white/5 hover:text-fg"
    >
      {checked !== undefined && <span className="w-3 shrink-0 text-center text-accent">{checked ? '✓' : ''}</span>}
      <span>{children}</span>
      {hint && <span className="ml-auto pl-4 tabular-nums text-fg-subtle">{hint}</span>}
    </button>
  )
}

export function CaretIcon() {
  return (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="opacity-70">
      <path d="M5 9l7 7 7-7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

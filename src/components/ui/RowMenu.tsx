import { useCallback, useState } from 'react'

// Open state for a row or card menu reached two ways: right-click (opens at the
// pointer) or its ⋯ button (opens under the button).
export function useRowMenu(available: boolean) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null)
  const close = useCallback(() => setOpen(null), [])
  return {
    available,
    // Null once nothing is left to offer, even if the menu was open.
    position: available ? open : null,
    close,
    onContextMenu: available
      ? (e: React.MouseEvent) => { e.preventDefault(); setOpen({ x: e.clientX, y: e.clientY }) }
      : undefined,
    onButtonClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      // The menu closes on any window click, including this one.
      e.stopPropagation()
      const rect = e.currentTarget.getBoundingClientRect()
      setOpen(open ? null : { x: rect.left, y: rect.bottom + 2 })
    },
  }
}

export function MoreButton({ label, expanded, onClick, className = '' }: {
  label: string
  expanded: boolean
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={expanded}
      onClick={onClick}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-fg-muted transition-colors hover:bg-white/10 hover:text-fg ${className}`}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="12" r="1.75" />
        <circle cx="12" cy="12" r="1.75" />
        <circle cx="19" cy="12" r="1.75" />
      </svg>
    </button>
  )
}

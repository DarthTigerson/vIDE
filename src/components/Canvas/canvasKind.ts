import type { CanvasListItem } from '@/types/api'

// The kind badge shown on canvas rows, cards and chat previews.
export const KIND_BADGE: Record<CanvasListItem['kind'], { label: string; className: string }> = {
  board: { label: 'Board', className: 'bg-accent/15 text-accent' },
  page: { label: 'Page', className: 'bg-blue-500/15 text-blue-500' },
  deck: { label: 'Deck', className: 'bg-purple-500/15 text-purple-500' },
}

// The kind's colour on its own, for icons and dots.
export const KIND_TEXT: Record<CanvasListItem['kind'] | 'all', string> = {
  all: 'text-fg-muted',
  board: 'text-accent',
  page: 'text-blue-500',
  deck: 'text-purple-500',
}

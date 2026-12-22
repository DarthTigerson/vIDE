import type { CanvasToolbarAction } from './canvasToolbarActions'
import { useCanvasStore } from '@/stores/canvasStore'
import { usePeekEventStore } from '@/stores/peekEventStore'
import { toolbarIcon } from './canvasToolbarIcon'

// Window event the toolbar's share modal (CanvasShareModal) listens for.
export const CANVAS_SHARE_EVENT = 'vide:canvas-share'

// LAN sharing is switched off for now (the share server and CanvasShareModal
// stay, unused): every Share button says it is coming instead.
export function showShareComingSoon(): void {
  usePeekEventStore.getState().show('Sharing canvases is coming soon', 'browser')
}

export const PIN_ACTION: CanvasToolbarAction = {
  id: 'pin',
  label: 'Pin canvas',
  labelFor: (ctx) => (ctx.pinned ? 'Unpin canvas' : 'Pin canvas'),
  icon: toolbarIcon(<path key="p" d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z" />),
  // Pinned canvases come first in Open Canvas… and on top of the Canvas panel.
  active: (ctx) => !!ctx.pinned,
  run: (ctx) => useCanvasStore.getState().pin(ctx.canvasId, !ctx.pinned),
}

export const SHARE_ACTION: CanvasToolbarAction = {
  id: 'share',
  label: 'Share (coming soon)',
  icon: toolbarIcon(
    <circle key="a" cx="18" cy="5" r="2.5" />, <circle key="b" cx="6" cy="12" r="2.5" />, <circle key="c" cx="18" cy="19" r="2.5" />,
    <path key="d" d="M8.2 13.3l7.6 4.4M15.8 6.3l-7.6 4.4" />
  ),
  run: () => showShareComingSoon(),
}
